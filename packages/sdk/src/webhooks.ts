import { keccak_256 } from '@noble/hashes/sha3.js';
import { Signature, recoverPublicKey } from '@noble/secp256k1';
import {
  decodeId,
  digest as computeIdDigest,
  digestHex as computeIdDigestHex,
  familyNameByCode,
  paymentRef as computeIdPaymentRef,
  toCaip19,
  toCaip2,
  type DecodedId,
} from '@zkpay/core';
import {
  SUI_NETWORK_REF_MAP,
  createRegistryClient,
  getSnapshot,
  listWebhookSigners,
  type Asset,
  type Snapshot,
} from '@zkpay/registry';
import { parseAmount, type AmountInput } from './amounts.js';
import { bytesEqual, bytesToHex, hexToBytes } from './bytes.js';
import {
  AmountError,
  SdkConfigError,
  WebhookVerificationError,
  type WebhookVerificationErrorCode } from './errors.js';
import { toNetworkId, type NetworkInput } from './networks.js';

export { WebhookVerificationError, type WebhookVerificationErrorCode };

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });

/** EIP-712 domain: `{ name: "zkpay-webhook", version: "1" }` (`05-backend/webhooks.md`). */
export const WEBHOOK_DOMAIN = Object.freeze({
  name: 'zkpay-webhook',
  version: '1',
} as const);

const DOMAIN_TYPEHASH = keccak_256(
  TEXT_ENCODER.encode('EIP712Domain(string name,string version)'),
);

/** `DOMAIN_SEPARATOR = 0xbf227c9881f9d52bc197962a733e1795629da224771d47d03ff76c1dda29bd98` */
export const WEBHOOK_DOMAIN_SEPARATOR: Uint8Array = keccak_256(
  concatBytes(
    DOMAIN_TYPEHASH,
    keccak_256(TEXT_ENCODER.encode(WEBHOOK_DOMAIN.name)),
    keccak_256(TEXT_ENCODER.encode(WEBHOOK_DOMAIN.version)),
  ),
);

/** `WEBHOOK_TYPEHASH = 0xf1fdc98c6f62a8b986f32c48eb79d1f46456119dbb3c094d15b1114996334d36` */
export const WEBHOOK_TYPEHASH: Uint8Array = keccak_256(
  TEXT_ENCODER.encode('Webhook(string id,uint64 timestamp,bytes32 bodyHash)'),
);

const TIMESTAMP_RE = /^[0-9]{1,12}$/;
const SIG_HEX_RE = /^0x([0-9a-fA-F]{130})$/;
const ADDRESS_HEX_RE = /^0x[0-9a-fA-F]{40}$/;

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) {
    len += p.length;
  }
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function encodeUint256Be(value: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = value;
  for (let i = 31; i >= 0; i -= 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function normalizeEvmAddressLower(addr: string): string {
  if (!ADDRESS_HEX_RE.test(addr)) {
    throw new RangeError(`Invalid EVM signer address: "${addr}"`);
  }
  return addr.toLowerCase();
}

function toEip55Address(addrBytes: Uint8Array): string {
  const lower = bytesToHex(addrBytes);
  const hashHex = bytesToHex(keccak_256(TEXT_ENCODER.encode(lower)));
  let out = '0x';
  for (let i = 0; i < lower.length; i += 1) {
    const ch = lower[i] ?? '';
    const nib = Number.parseInt(hashHex[i] ?? '0', 16);
    out += nib >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

/**
 * Computes the EIP-712 webhook digest components (`bodyHash`, `structHash`, `digest`)
 * per `05-backend/webhooks.md` "Signing".
 */
export function computeWebhookDigest(
  id: string,
  timestamp: bigint,
  rawBodyBytes: Uint8Array,
): {
  readonly bodyHash: Uint8Array;
  readonly structHash: Uint8Array;
  readonly digest: Uint8Array;
} {
  const bodyHash = keccak_256(rawBodyBytes);
  const idHash = keccak_256(TEXT_ENCODER.encode(id));
  const structHash = keccak_256(
    concatBytes(WEBHOOK_TYPEHASH, idHash, encodeUint256Be(timestamp), bodyHash),
  );
  const digest = keccak_256(
    concatBytes(new Uint8Array([0x19, 0x01]), WEBHOOK_DOMAIN_SEPARATOR, structHash),
  );
  return { bodyHash, structHash, digest };
}

/**
 * Recovers the EIP-55 Ethereum signer address from a 65-byte `r || s || v` EIP-712 webhook
 * signature, strictly refusing malleable high-`s` signatures (`s > n/2`, `SDK-10`).
 * Returns `null` if malformed or non-canonical.
 */
export function recoverWebhookSigner(digestBytes: Uint8Array, signatureHex: string): string | null {
  const match = SIG_HEX_RE.exec(signatureHex);
  if (match === null || match[1] === undefined) {
    return null;
  }
  const raw = hexToBytes(match[1]);
  const r = BigInt(`0x${bytesToHex(raw.subarray(0, 32))}`);
  const s = BigInt(`0x${bytesToHex(raw.subarray(32, 64))}`);
  const v = raw[64];
  if (v !== 27 && v !== 28) {
    return null;
  }
  const recoveryBit = v - 27;

  try {
    const sig = new Signature(r, s, recoveryBit);
    if (sig.hasHighS()) {
      return null;
    }
    const pubUncompressed = recoverPublicKey(sig.toBytes('recovered'), digestBytes, {
      prehash: false,
      isCompressed: false,
    });
    const addrBytes = keccak_256(pubUncompressed.subarray(1)).subarray(12);
    return toEip55Address(addrBytes);
  } catch {
    return null;
  }
}

export interface WebhookPaymentPayload {
  readonly id: string;
  readonly digest: string;
  readonly ref: string;
  readonly scheme: string;
  readonly network: string;
  readonly anchor: string;
  readonly destination: string;
  readonly deposit_address: string;
  readonly asset: string;
  readonly amount: string | null;
  readonly quote_expiry?: string | null;
  readonly kind: string;
  readonly livemode: boolean;
  readonly status: string;
  readonly amount_status?: string;
  readonly settlement_status?: string;
  readonly sequence: number;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly [key: string]: unknown;
}

export interface WebhookEvent {
  readonly object: 'event';
  readonly id: string;
  readonly type: string;
  readonly version: number;
  readonly created_at: string;
  readonly data: {
    readonly payment?: WebhookPaymentPayload;
    readonly merchant_id?: string;
    readonly [key: string]: unknown;
  };
}

/** What your order asked for. A term you leave out is not checked. */
export interface VerifyWebhookExpectedTerms {
  /** A decimal string needs `asset` too, because its value depends on the asset. */
  readonly amount?: AmountInput;
  readonly network?: NetworkInput;
  /** A symbol such as `'USDC'`, or a CAIP-19 id. */
  readonly asset?: string;
}

export interface VerifyWebhookOptions {
  /**
   * Required for `payment.*` events: either the exact payment ID string returned by your own
   * create/mint call, or a lookup callback returning `true` only for IDs present in your order DB.
   */
  readonly expectedPaymentId?: string | ((paymentId: string) => boolean | Promise<boolean>);
  /** Required for non-payment events (`destination.*`, `webhook.ping`). */
  readonly expectedMerchantId?: string;
  /**
   * Map of family name (e.g. `'eip155'`, `'solana'`, `'sui'`) to pinned raw destination bytes.
   * Accepts a single `Uint8Array` or an array of allowed destination byte arrays per family.
   */
  readonly pinnedDestinations: Readonly<Record<string, Uint8Array | readonly Uint8Array[]>>;
  /** Optional explicit EIP-712 signer addresses (replaces bundled `@zkpay/registry` signers). */
  readonly signers?: readonly string[];
  /** Optional environment filter when reading signers from `@zkpay/registry` (defaults to `'production'`). */
  readonly environment?: string;
  /** The registry snapshot that names assets, for local chains. Defaults to the bundled one. */
  readonly snapshot?: Snapshot;
  /** Maximum clock skew in seconds (default `300`). */
  readonly maxAgeSeconds?: number;
  /** Override current Unix epoch seconds (for deterministic tests). */
  readonly nowSeconds?: number;
  /** Optional additional order-level term checks (`amount`, `network`, `asset`). */
  readonly expected?: VerifyWebhookExpectedTerms;
}

export interface VerifiedWebhook {
  readonly event: WebhookEvent;
  readonly webhookId: string;
  readonly timestamp: number;
  readonly signer: string;
  readonly decodedId?: DecodedId;
}

function getHeaderCaseInsensitive(
  headers: Headers | Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | undefined {
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const target = name.toLowerCase();
  const record = headers as Readonly<Record<string, string | string[] | undefined>>;
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) {
        return v[0];
      }
      return v;
    }
  }
  return undefined;
}

function normalizeCaip19(value: string): string {
  const m = /^(eip155:[0-9]+\/erc20:)(0x[0-9a-fA-F]{40})$/.exec(value);
  if (m !== null && m[1] !== undefined && m[2] !== undefined) {
    return `${m[1]}${m[2].toLowerCase()}`;
  }
  return value;
}

function resolveAllowedSigners(opts: VerifyWebhookOptions): Set<string> {
  const out = new Set<string>();
  if (opts.signers !== undefined) {
    for (const addr of opts.signers) {
      out.add(normalizeEvmAddressLower(addr));
    }
    return out;
  }
  const env = opts.environment ?? 'production';
  const registrySigners = listWebhookSigners({ environment: env });
  for (const entry of registrySigners) {
    if (entry.status === 'active' || entry.status === 'retiring') {
      out.add(normalizeEvmAddressLower(entry.address));
    }
  }
  return out;
}

function matchesPinnedDestination(
  familyName: string,
  destBytes: Uint8Array,
  pinned: Readonly<Record<string, Uint8Array | readonly Uint8Array[]>>,
): boolean {
  const entry = pinned[familyName];
  if (entry === undefined) {
    return false;
  }
  if (entry instanceof Uint8Array) {
    return bytesEqual(entry, destBytes);
  }
  return entry.some((candidate) => bytesEqual(candidate, destBytes));
}

function assertExpectedTerms(
  expected: VerifyWebhookExpectedTerms,
  payment: WebhookPaymentPayload,
  snapshot: Snapshot,
): void {
  if (typeof expected.amount === 'string' && expected.asset === undefined) {
    throw new SdkConfigError('expected.amount as a decimal string needs expected.asset');
  }
  const listed = createRegistryClient(snapshot).getAsset(payment.asset);
  if (expected.network !== undefined && payment.network !== toNetworkId(expected.network)) {
    throw new WebhookVerificationError(
      'terms_mismatch',
      `Expected network "${expected.network}" disagrees with "${payment.network}"`,
    );
  }
  if (expected.asset !== undefined && !isAsset(payment, listed, expected.asset)) {
    throw new WebhookVerificationError(
      'terms_mismatch',
      `Expected asset "${expected.asset}" disagrees with "${payment.asset}"`,
    );
  }
  if (expected.amount !== undefined) {
    if (payment.amount !== atomicText(expected.amount, listed?.decimals)) {
      throw new WebhookVerificationError(
        'terms_mismatch',
        `Expected amount ${String(expected.amount)} disagrees with "${String(payment.amount)}"`,
      );
    }
  }
}

/** `undefined` when no payment in this asset can have the amount. */
function atomicText(amount: AmountInput, decimals: number | undefined): string | undefined {
  try {
    return parseAmount(amount, decimals).toString(10);
  } catch (err) {
    if (err instanceof AmountError) return undefined;
    throw err;
  }
}

function isAsset(
  payment: WebhookPaymentPayload,
  listed: Asset | undefined,
  expected: string,
): boolean {
  return (
    listed?.symbol.toUpperCase() === expected.toUpperCase() ||
    normalizeCaip19(payment.asset) === normalizeCaip19(expected)
  );
}

/**
 * Verifies a zkpay v2 webhook delivery in exact 7-step order (`06-sdk.md` / `05-backend/webhooks.md`):
 * 1. Header presence & timestamp format (`missing_header`)
 * 2. Timestamp freshness window (`stale_timestamp`)
 * 3. Pure `@noble/hashes` + `@noble/secp256k1` EIP-712 signature recovery with low-`s` (`bad_signature`)
 * 4. JSON parse & `body.id === webhook-id` (`id_mismatch`)
 * 5. Payment ID or merchant ID binding (`payment_id_mismatch` / `merchant_mismatch`)
 * 6. Strict `decodeId`, pinned destination check (`destination_not_pinned`), and body vs ID consistency (`body_mismatch`)
 * 7. Optional `expected` term checks (`terms_mismatch`)
 *
 * Zero `viem`, zero chain adapters, zero network calls (`D-169`).
 */
export async function verifyWebhook(
  rawBody: string | Uint8Array,
  headers: Headers | Readonly<Record<string, string | string[] | undefined>>,
  opts: VerifyWebhookOptions,
): Promise<VerifiedWebhook> {
  if (typeof rawBody !== 'string' && !(rawBody instanceof Uint8Array)) {
    throw new TypeError(
      'rawBody must be the exact raw string or Uint8Array bytes received on the wire (never a parsed object)',
    );
  }

  // Step 1: Headers present and well-formed
  const webhookId = getHeaderCaseInsensitive(headers, 'webhook-id')?.trim();
  const webhookTimestamp = getHeaderCaseInsensitive(headers, 'webhook-timestamp')?.trim();
  const webhookSignature = getHeaderCaseInsensitive(headers, 'webhook-signature')?.trim();

  if (
    webhookId === undefined ||
    webhookId.length === 0 ||
    webhookTimestamp === undefined ||
    !TIMESTAMP_RE.test(webhookTimestamp) ||
    webhookSignature === undefined ||
    webhookSignature.length === 0
  ) {
    throw new WebhookVerificationError(
      'missing_header',
      'Missing or malformed webhook-id, webhook-timestamp, or webhook-signature header',
    );
  }

  // Step 2: Timestamp freshness
  const maxAge = opts.maxAgeSeconds ?? 300;
  const nowSec = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tsNum = Number(webhookTimestamp);
  if (!Number.isSafeInteger(tsNum) || Math.abs(nowSec - tsNum) > maxAge) {
    throw new WebhookVerificationError(
      'stale_timestamp',
      `Webhook timestamp ${webhookTimestamp} is outside the ${String(maxAge)}s window`,
    );
  }

  // Step 3: Recover signer from any eip712v1 entry and verify against pinned signers
  const allowedSigners = resolveAllowedSigners(opts);
  const rawBodyBytes =
    typeof rawBody === 'string' ? TEXT_ENCODER.encode(rawBody) : rawBody;
  const { digest } = computeWebhookDigest(webhookId, BigInt(webhookTimestamp), rawBodyBytes);

  let matchedSigner: string | null = null;
  const entries = webhookSignature.split(/\s+/).filter((s) => s.length > 0);
  for (const entry of entries) {
    const parts = entry.split(',');
    if (parts.length !== 3) {
      continue;
    }
    const scheme = parts[0];
    const sigHex = parts[2];
    if (scheme !== 'eip712v1' || sigHex === undefined) {
      continue;
    }
    const recovered = recoverWebhookSigner(digest, sigHex);
    if (recovered !== null && allowedSigners.has(recovered.toLowerCase())) {
      matchedSigner = recovered;
      break;
    }
  }

  if (matchedSigner === null) {
    throw new WebhookVerificationError(
      'bad_signature',
      'No eip712v1 signature recovered to a pinned webhook signer',
    );
  }

  // Step 4: Parse JSON body and check id === webhook-id
  let parsed: unknown;
  try {
    const text = typeof rawBody === 'string' ? rawBody : TEXT_DECODER.decode(rawBody);
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new WebhookVerificationError('id_mismatch', 'Webhook body is not valid UTF-8 JSON');
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    throw new WebhookVerificationError('id_mismatch', 'Webhook body must be a JSON object');
  }

  const event = parsed as WebhookEvent;
  if (typeof event.id !== 'string' || event.id !== webhookId) {
    throw new WebhookVerificationError(
      'id_mismatch',
      `Webhook body id ("${typeof event.id === 'string' ? event.id : 'invalid'}") does not equal webhook-id header ("${webhookId}")`,
    );
  }

  // Step 5 & 6: Binding checks
  const isPaymentEvent = typeof event.type === 'string' && event.type.startsWith('payment.');
  const rawData: unknown = event.data;
  const eventData =
    typeof rawData === 'object' && rawData !== null && !Array.isArray(rawData)
      ? (rawData as WebhookEvent['data'])
      : undefined;

  if (isPaymentEvent) {
    const payment = eventData?.payment;
    if (payment === undefined || typeof payment.id !== 'string') {
      throw new WebhookVerificationError(
        'payment_id_mismatch',
        'Payment event is missing data.payment.id',
      );
    }

    const expectedPaymentId = opts.expectedPaymentId;
    if (expectedPaymentId === undefined) {
      throw new WebhookVerificationError(
        'payment_id_mismatch',
        'expectedPaymentId is required to verify payment.* webhook events',
      );
    }

    const paymentIdMatches =
      typeof expectedPaymentId === 'string'
        ? payment.id === expectedPaymentId
        : await expectedPaymentId(payment.id);
    if (!paymentIdMatches) {
      throw new WebhookVerificationError(
        'payment_id_mismatch',
        'Event data.payment.id does not match expectedPaymentId',
      );
    }

    // Step 6: Strict decodeId + pinned destination + body consistency
    let decoded: DecodedId;
    try {
      decoded = decodeId(payment.id);
    } catch {
      throw new WebhookVerificationError(
        'body_mismatch',
        'Event data.payment.id failed strict v2 decodeId verification',
      );
    }

    const familyName = familyNameByCode(decoded.fields.family);
    if (familyName === undefined) {
      throw new WebhookVerificationError(
        'destination_not_pinned',
        `Unknown family code 0x${decoded.fields.family.toString(16)} in payment id`,
      );
    }

    if (!matchesPinnedDestination(familyName, decoded.fields.destination, opts.pinnedDestinations)) {
      throw new WebhookVerificationError(
        'destination_not_pinned',
        `Payment id destination for family "${familyName}" is not in pinnedDestinations`,
      );
    }

    const expectedDigestHex = computeIdDigestHex(decoded.payload);
    if (
      typeof payment.digest === 'string' &&
      payment.digest.length > 0 &&
      payment.digest.toLowerCase() !== expectedDigestHex
    ) {
      throw new WebhookVerificationError(
        'body_mismatch',
        `Event data.payment.digest ("${payment.digest}") disagrees with decoded id digest ("${expectedDigestHex}")`,
      );
    }

    const expectedRef = computeIdPaymentRef(computeIdDigest(decoded.payload));
    if (
      typeof payment.ref === 'string' &&
      payment.ref.length > 0 &&
      payment.ref.toUpperCase() !== expectedRef
    ) {
      throw new WebhookVerificationError(
        'body_mismatch',
        `Event data.payment.ref ("${payment.ref}") disagrees with decoded id payment ref ("${expectedRef}")`,
      );
    }

    const expectedAmountStr =
      decoded.terms.amount !== undefined ? decoded.terms.amount.toString(10) : null;
    if (Object.hasOwn(payment, 'amount') && payment.amount !== expectedAmountStr) {
      throw new WebhookVerificationError(
        'body_mismatch',
        `Event data.payment.amount ("${String(payment.amount)}") disagrees with decoded id amount ("${String(expectedAmountStr)}")`,
      );
    }

    const expectedCaip2 = toCaip2(
      decoded.fields.family,
      decoded.fields.networkRef,
      SUI_NETWORK_REF_MAP,
    );
    if (expectedCaip2 === undefined || payment.network !== expectedCaip2) {
      throw new WebhookVerificationError(
        'body_mismatch',
        `Event data.payment.network ("${payment.network}") disagrees with decoded id network ("${String(expectedCaip2)}")`,
      );
    }

    const expectedCaip19 = toCaip19(
      decoded.fields.family,
      decoded.fields.networkRef,
      decoded.terms.asset,
      SUI_NETWORK_REF_MAP,
    );
    if (
      expectedCaip19 === undefined ||
      normalizeCaip19(payment.asset) !== normalizeCaip19(expectedCaip19)
    ) {
      throw new WebhookVerificationError(
        'body_mismatch',
        `Event data.payment.asset ("${payment.asset}") disagrees with decoded id asset ("${String(expectedCaip19)}")`,
      );
    }

    // Step 7: Optional expected terms check
    if (opts.expected !== undefined) {
      assertExpectedTerms(opts.expected, payment, opts.snapshot ?? getSnapshot());
    }

    return {
      event,
      webhookId,
      timestamp: tsNum,
      signer: matchedSigner,
      decodedId: decoded,
    };
  }

  // Non-payment event (`destination.*`, `webhook.ping`)
  const merchantId = eventData?.merchant_id;
  if (
    opts.expectedMerchantId === undefined ||
    typeof merchantId !== 'string' ||
    merchantId !== opts.expectedMerchantId
  ) {
    throw new WebhookVerificationError(
      'merchant_mismatch',
      'Event data.merchant_id does not match expectedMerchantId',
    );
  }

  return {
    event,
    webhookId,
    timestamp: tsNum,
    signer: matchedSigner,
  };
}
