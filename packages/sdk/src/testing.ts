import { keccak_256 } from '@noble/hashes/sha3.js';
import { getPublicKey, signAsync } from '@noble/secp256k1';
import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  decodeId,
  digest as computeIdDigest,
  digestHex as computeIdDigestHex,
  encodeId,
  paymentRef as computeIdPaymentRef,
} from '@zkpay/core';
import { computeWebhookDigest, type WebhookEvent, type WebhookPaymentPayload } from './webhooks.js';

const TEXT_ENCODER = new TextEncoder();

export const TEST_WEBHOOK_SIGNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
export const TEST_WEBHOOK_SIGNER_ROTATION = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const DEFAULT_TEST_PRIVKEY_HEX =
  'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function toEip55Address(addrBytes: Uint8Array): string {
  const lower = bytesToHex(addrBytes);
  const hashHex = bytesToHex(keccak_256(TEXT_ENCODER.encode(lower)));
  let out = '0x';
  for (let i = 0; i < lower.length; i += 1) {
    const ch = lower.charAt(i);
    const nib = Number.parseInt(hashHex.charAt(i), 16);
    out += nib >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

function encodeMinimalUint(value: bigint): Uint8Array {
  let hex = value.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  return hexToBytes(hex);
}

export interface SignTestEventOptions {
  readonly privateKeyHex?: string;
  readonly timestamp?: number;
  readonly extraSigners?: readonly string[];
}

export interface SignedTestWebhook {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signer: string;
  readonly timestamp: number;
  readonly event: WebhookEvent;
}

export async function signTestEvent(
  event: WebhookEvent,
  options: SignTestEventOptions = {},
): Promise<SignedTestWebhook> {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify(event);
  const rawBytes = TEXT_ENCODER.encode(rawBody);
  const { digest } = computeWebhookDigest(event.id, BigInt(timestamp), rawBytes);

  const keyHexes = [
    options.privateKeyHex ?? DEFAULT_TEST_PRIVKEY_HEX,
    ...(options.extraSigners ?? []),
  ];
  const entries: string[] = [];
  let primarySigner = TEST_WEBHOOK_SIGNER;

  for (let i = 0; i < keyHexes.length; i += 1) {
    const priv = hexToBytes(keyHexes[i] ?? DEFAULT_TEST_PRIVKEY_HEX);
    const pub = getPublicKey(priv, false);
    const signer = toEip55Address(keccak_256(pub.subarray(1)).subarray(12));
    if (i === 0) primarySigner = signer;

    const sigBytes = await signAsync(digest, priv, {
      prehash: false,
      format: 'recovered',
    });
    const v = (sigBytes[0] ?? 0) + 27;
    const rsv = `0x${bytesToHex(sigBytes.subarray(1, 65))}${v.toString(16).padStart(2, '0')}`;
    entries.push(`eip712v1,${signer},${rsv}`);
  }

  return {
    rawBody,
    headers: {
      'content-type': 'application/json',
      'webhook-id': event.id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': entries.join(' '),
    },
    signer: primarySigner,
    timestamp,
    event,
  };
}

export interface CreateWebhookFixturesOptions {
  readonly destinationHex?: string;
  readonly anchorHex?: string;
  readonly timestamp?: number;
  readonly privateKeyHex?: string;
}

export interface WebhookFixtureSuite {
  readonly paymentId: string;
  readonly pinnedDestination: Uint8Array;
  readonly timestamp: number;
  readonly replay: readonly [SignedTestWebhook, SignedTestWebhook];
  readonly outOfOrderSequence: {
    readonly newer: SignedTestWebhook;
    readonly older: SignedTestWebhook;
  };
  readonly underpaid: SignedTestWebhook;
  readonly twoTransfersInOneTx: SignedTestWebhook;
  readonly wrongAsset: SignedTestWebhook;
  readonly wrongNetwork: SignedTestWebhook;
  readonly foreignDestination: SignedTestWebhook;
  readonly foreignAnchor: SignedTestWebhook;
}

const BASE_USDC_ADDR = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE_USDC_CAIP19 = `eip155:8453/erc20:${BASE_USDC_ADDR}`;
const BASE_WETH_CAIP19 = 'eip155:8453/erc20:0x4200000000000000000000000000000000000006';

function mintBaseUsdcId(anchorBytes: Uint8Array, destBytes: Uint8Array, nonceByte: number): {
  readonly id: string;
  readonly digestHex: string;
  readonly ref: string;
} {
  const id = encodeId({
    family: FAMILY_CODES.eip155,
    scheme: 1,
    networkRef: encodeMinimalUint(8453n),
    anchor: anchorBytes,
    destination: destBytes,
    nonce: new Uint8Array(16).fill(nonceByte),
    terms: [
      { tag: CORE_TERM_TAGS.asset, value: hexToBytes(BASE_USDC_ADDR) },
      { tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(100_000_000n) },
    ],
  });
  const decoded = decodeId(id);
  return {
    id,
    digestHex: computeIdDigestHex(decoded.payload),
    ref: computeIdPaymentRef(computeIdDigest(decoded.payload)),
  };
}

function buildPaymentObject(
  minted: { readonly id: string; readonly digestHex: string; readonly ref: string },
  anchorHex: string,
  destHex: string,
  overrides: Partial<WebhookPaymentPayload>,
): WebhookPaymentPayload {
  return {
    id: minted.id,
    digest: minted.digestHex,
    ref: minted.ref,
    scheme: 'eip155/1',
    network: 'eip155:8453',
    anchor: `eip155:8453:0x${anchorHex}`,
    destination: `eip155:8453:0x${destHex}`,
    deposit_address: '0x3333333333333333333333333333333333333333',
    asset: BASE_USDC_CAIP19,
    amount: '100000000',
    kind: 'single',
    livemode: false,
    status: 'paid',
    amount_status: 'paid',
    settlement_status: 'none',
    sequence: 3,
    ...overrides,
  };
}

export async function createWebhookFixtures(
  options: CreateWebhookFixturesOptions = {},
): Promise<WebhookFixtureSuite> {
  const destHex = (options.destinationHex ?? '1111111111111111111111111111111111111111').replace(
    /^0x/i,
    '',
  );
  const anchorHex = (options.anchorHex ?? 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1').replace(
    /^0x/i,
    '',
  );
  const timestamp = options.timestamp ?? 1767176551;
  const signOpts: SignTestEventOptions =
    options.privateKeyHex !== undefined
      ? { timestamp, privateKeyHex: options.privateKeyHex }
      : { timestamp };

  const pinnedDestination = hexToBytes(destHex);
  const primary = mintBaseUsdcId(hexToBytes(anchorHex), pinnedDestination, 0x01);

  const confirmedEvent: WebhookEvent = {
    object: 'event',
    id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ01',
    type: 'payment.confirmed',
    version: 2,
    created_at: '2025-12-31T10:22:31Z',
    data: {
      payment: buildPaymentObject(primary, anchorHex, destHex, {
        status: 'paid',
        amount_status: 'paid',
        sequence: 3,
      }),
    },
  };
  const replayFirst = await signTestEvent(confirmedEvent, signOpts);
  const replaySecond = await signTestEvent(confirmedEvent, { ...signOpts, timestamp: timestamp + 30 });

  const newer = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ02',
      type: 'payment.settled',
      data: {
        payment: buildPaymentObject(primary, anchorHex, destHex, {
          status: 'forwarded',
          settlement_status: 'settled',
          sequence: 4,
        }),
      },
    },
    signOpts,
  );
  const older = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ03',
      type: 'payment.partial',
      data: {
        payment: buildPaymentObject(primary, anchorHex, destHex, {
          status: 'partial',
          amount_status: 'partial',
          sequence: 2,
        }),
      },
    },
    signOpts,
  );

  const underpaid = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ04',
      type: 'payment.partial',
      data: {
        payment: buildPaymentObject(primary, anchorHex, destHex, {
          status: 'partial',
          amount_status: 'partial',
          received: { confirmed: '40000000', pending: '0' },
          sequence: 2,
        }),
      },
    },
    signOpts,
  );

  const sharedTxHash = `0x${'aa'.repeat(32)}`;
  const twoTransfersInOneTx = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ05',
      data: {
        payment: buildPaymentObject(primary, anchorHex, destHex, {
          received: { confirmed: '100000000', pending: '0' },
          transfers: [
            {
              network: 'eip155:8453',
              tx_hash: sharedTxHash,
              source: 'log:4',
              asset: BASE_USDC_CAIP19,
              amount: '60000000',
              status: 'confirmed',
              match: 'expected',
            },
            {
              network: 'eip155:8453',
              tx_hash: sharedTxHash,
              source: 'log:9',
              asset: BASE_USDC_CAIP19,
              amount: '40000000',
              status: 'confirmed',
              match: 'expected',
            },
          ],
        }),
      },
    },
    signOpts,
  );

  const wrongAsset = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ06',
      type: 'payment.exception',
      data: {
        payment: buildPaymentObject(primary, anchorHex, destHex, {
          status: 'waiting',
          amount_status: 'unpaid',
          exceptions: ['wrong_asset'],
          transfers: [
            {
              network: 'eip155:8453',
              tx_hash: `0x${'bb'.repeat(32)}`,
              source: 'log:2',
              asset: BASE_WETH_CAIP19,
              amount: '10000000000000000',
              status: 'confirmed',
              match: 'wrong_asset',
            },
          ],
        }),
      },
    },
    signOpts,
  );

  const wrongNetwork = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ07',
      type: 'payment.exception',
      data: {
        payment: buildPaymentObject(primary, anchorHex, destHex, {
          status: 'waiting',
          amount_status: 'unpaid',
          exceptions: ['wrong_network'],
          transfers: [
            {
              network: 'eip155:1',
              tx_hash: `0x${'cc'.repeat(32)}`,
              source: 'log:7',
              asset: 'eip155:1/erc20:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
              amount: '100000000',
              status: 'confirmed',
              match: 'wrong_network',
            },
          ],
        }),
      },
    },
    signOpts,
  );

  const foreignDestHex = '9999999999999999999999999999999999999999';
  const foreignDestMinted = mintBaseUsdcId(hexToBytes(anchorHex), hexToBytes(foreignDestHex), 0x02);
  const foreignDestination = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ08',
      data: {
        payment: buildPaymentObject(foreignDestMinted, anchorHex, foreignDestHex, {}),
      },
    },
    signOpts,
  );

  const foreignAnchorHex = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
  const foreignAnchorMinted = mintBaseUsdcId(hexToBytes(foreignAnchorHex), pinnedDestination, 0x03);
  const foreignAnchor = await signTestEvent(
    {
      ...confirmedEvent,
      id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ09',
      data: {
        payment: buildPaymentObject(foreignAnchorMinted, foreignAnchorHex, destHex, {}),
      },
    },
    signOpts,
  );

  return {
    paymentId: primary.id,
    pinnedDestination,
    timestamp,
    replay: [replayFirst, replaySecond],
    outOfOrderSequence: { newer, older },
    underpaid,
    twoTransfersInOneTx,
    wrongAsset,
    wrongNetwork,
    foreignDestination,
    foreignAnchor,
  };
}
