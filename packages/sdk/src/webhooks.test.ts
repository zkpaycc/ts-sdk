import path from 'node:path';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { getPublicKey, signAsync } from '@noble/secp256k1';
import { build as esbuild } from 'esbuild';
import { describe, expect, it } from 'vitest';
import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  encodeId,
} from '@zkpay/core';
import { AmountError, SdkConfigError } from './errors.js';
import {
  WEBHOOK_DOMAIN_SEPARATOR,
  WEBHOOK_TYPEHASH,
  WebhookVerificationError,
  computeWebhookDigest,
  recoverWebhookSigner,
  verifyWebhook,
  type VerifiedWebhook,
  type VerifyWebhookExpectedTerms,
} from './webhooks.js';

const SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

// Anvil account #0 (default test key from docs/05-backend/webhooks.md)
const ANVIL0_PRIV = hexToBytes(
  'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
);
const ANVIL0_ADDR = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

// Anvil account #1 (unpinned attacker key)
const ANVIL1_PRIV = hexToBytes(
  '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
);

// Exact 1,944-byte example body from docs/05-backend/webhooks.md line 157
const GOLDEN_BODY =
  '{"object":"event","id":"evt_01KDSYWEJRNZNVM0JSY01JJQXD","type":"payment.confirmed","version":2,"created_at":"2025-12-31T10:22:31Z","data":{"payment":{"id":"zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c","digest":"3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437","ref":"7W301-Z651K","scheme":"eip155/1","network":"eip155:8453","anchor":"eip155:8453:0xA1A1a1a1A1A1A1A1A1a1a1a1a1a1A1A1a1A1a1a1","destination":"eip155:8453:0x1111111111111111111111111111111111111111","deposit_address":"0x3333333333333333333333333333333333333333","asset":"eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","amount":"100000000","quote_expiry":"2026-01-01T00:00:00Z","kind":"single","livemode":true,"status":"paid","amount_status":"paid","settlement_status":"none","destination_retired_at":null,"tolerance_bps":100,"received":{"confirmed":"100000000","pending":"0"},"transfers":[{"network":"eip155:8453","tx_hash":"0x5e1d3a76fbf824220eafc8c79ad578ad2b67d01b0c2425e2ac88d8e1ab5e6e2c","source":"log:12","asset":"eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","amount":"100000000","from":"eip155:8453:0x2222222222222222222222222222222222222222","status":"confirmed","block_number":"40211455","block_time":"2025-12-31T10:22:07Z","match":"expected"}],"settlements":[],"exceptions":[],"metadata":{"cart":"4411"},"redirect_url":"https://shop.example/thanks/4411","created_at":"2025-12-31T10:00:00Z","sequence":3},"transfer":{"network":"eip155:8453","tx_hash":"0x5e1d3a76fbf824220eafc8c79ad578ad2b67d01b0c2425e2ac88d8e1ab5e6e2c","source":"log:12","asset":"eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913","amount":"100000000","from":"eip155:8453:0x2222222222222222222222222222222222222222","status":"confirmed","block_number":"40211455","block_time":"2025-12-31T10:22:07Z","match":"expected"}}}';
const GOLDEN_EVENT_ID = 'evt_01KDSYWEJRNZNVM0JSY01JJQXD';
const GOLDEN_TIMESTAMP = 1767176551;
const GOLDEN_SIG_HEADER =
  'eip712v1,0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266,0x3f41d4a0996897e0acb16c52c23a39492b884876ecf27f45150d941fbfbb9fa27518dcc152d630dd696a995f1cbd9d2e832e3c84502489d005ee541c8514da361b';
const GOLDEN_PAYMENT_ID =
  'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c';
const isGoldenPayment = (id: string): boolean => id === GOLDEN_PAYMENT_ID;
const PINNED_DEST_11 = new Uint8Array(20).fill(0x11);
const FOREIGN_DEST_99 = new Uint8Array(20).fill(0x99);

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

function addressFromPriv(privKey: Uint8Array): string {
  const pub = getPublicKey(privKey, false);
  const addr20 = keccak_256(pub.subarray(1)).subarray(12);
  return bytesToHex(addr20);
}

async function signEip712Webhook(
  id: string,
  timestamp: number,
  rawBody: string | Uint8Array,
  privKey: Uint8Array,
  opts?: { readonly malleableHighS?: boolean; readonly keyHintOverride?: string },
): Promise<{ readonly sigHex: string; readonly header: string }> {
  const rawBytes = typeof rawBody === 'string' ? new TextEncoder().encode(rawBody) : rawBody;
  const { digest } = computeWebhookDigest(id, BigInt(timestamp), rawBytes);
  const recovered = await signAsync(digest, privKey, {
    prehash: false,
    format: 'recovered',
  });
  let recoveryBit = recovered[0] ?? 0;
  const rBytes = recovered.subarray(1, 33);
  let sBytes: Uint8Array = recovered.subarray(33, 65);

  if (opts?.malleableHighS === true) {
    const sVal = BigInt(bytesToHex(sBytes));
    const highS = SECP256K1_N - sVal;
    sBytes = hexToBytes(highS.toString(16).padStart(64, '0'));
    recoveryBit = recoveryBit ^ 1;
  }

  const vHex = (recoveryBit + 27).toString(16).padStart(2, '0');
  const sigHex = `0x${Buffer.from(rBytes).toString('hex')}${Buffer.from(sBytes).toString('hex')}${vHex}`;
  const keyHint = opts?.keyHintOverride ?? addressFromPriv(privKey);
  return { sigHex, header: `eip712v1,${keyHint},${sigHex}` };
}

async function expectWebhookError(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await promise;
    expect.fail(`Expected WebhookVerificationError("${code}"), but verification succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(WebhookVerificationError);
    expect((err as WebhookVerificationError).code).toBe(code);
  }
}

describe('SDK-10 @zkpay/sdk/webhooks (zero-viem EIP-712 verifier)', () => {
  it('matches the exact 1,944-byte Anvil #0 golden vector from docs/05-backend/webhooks.md', async () => {
    const rawBytes = new TextEncoder().encode(GOLDEN_BODY);
    expect(rawBytes.length).toBe(1944);

    expect(bytesToHex(WEBHOOK_DOMAIN_SEPARATOR)).toBe(
      '0xbf227c9881f9d52bc197962a733e1795629da224771d47d03ff76c1dda29bd98',
    );
    expect(bytesToHex(WEBHOOK_TYPEHASH)).toBe(
      '0xf1fdc98c6f62a8b986f32c48eb79d1f46456119dbb3c094d15b1114996334d36',
    );

    const { bodyHash, structHash, digest } = computeWebhookDigest(
      GOLDEN_EVENT_ID,
      BigInt(GOLDEN_TIMESTAMP),
      rawBytes,
    );
    expect(bytesToHex(bodyHash)).toBe(
      '0xd8e041a018d84df241c382f83d958b02cadc5695c824b65f4af37ec22a23a08c',
    );
    expect(bytesToHex(structHash)).toBe(
      '0x69fb0140839ebff209e675d6d6bc84a6a0d6b3539ceb16eef28ea40b20822495',
    );
    expect(bytesToHex(digest)).toBe(
      '0x47a5b43153196ac5511401c61079eb24c9e9d167309af9dccfa25e7d0265a863',
    );

    const sigOnly = GOLDEN_SIG_HEADER.split(',')[2] ?? '';
    expect(recoverWebhookSigner(digest, sigOnly)).toBe(ANVIL0_ADDR);

    // Verify with plain string + Headers instance
    const headers = new Headers({
      'Webhook-Id': GOLDEN_EVENT_ID,
      'Webhook-Timestamp': String(GOLDEN_TIMESTAMP),
      'Webhook-Signature': GOLDEN_SIG_HEADER,
    });
    const res = await verifyWebhook(GOLDEN_BODY, headers, {
      isMyPayment: isGoldenPayment,
      pinnedDestinations: { eip155: PINNED_DEST_11 },
      signers: [ANVIL0_ADDR],
      nowSeconds: GOLDEN_TIMESTAMP + 10,
      expected: {
        amount: 100_000_000n,
        network: 'eip155:8453',
        asset: 'eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      },
    });
    expect(res.webhookId).toBe(GOLDEN_EVENT_ID);
    expect(res.signer).toBe(ANVIL0_ADDR);
    expect(res.timestamp).toBe(GOLDEN_TIMESTAMP);
    expect(res.event.data.payment?.sequence).toBe(3);

    // Also verify with Uint8Array rawBody + an async isMyPayment lookup
    const resBytes = await verifyWebhook(
      rawBytes,
      {
        'webhook-id': GOLDEN_EVENT_ID,
        'webhook-timestamp': String(GOLDEN_TIMESTAMP),
        'webhook-signature': GOLDEN_SIG_HEADER,
      },
      {
        isMyPayment: (pid) => Promise.resolve(pid === GOLDEN_PAYMENT_ID),
        pinnedDestinations: { eip155: [PINNED_DEST_11] },
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP,
      },
    );
    expect(resBytes.webhookId).toBe(GOLDEN_EVENT_ID);
  });

  it('rejects missing or malformed headers with missing_header', async () => {
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'missing_header',
    );

    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': '1767176551.5',
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'missing_header',
    );
  });

  it('rejects stale or far-future timestamps with stale_timestamp', async () => {
    const baseHeaders = {
      'webhook-id': GOLDEN_EVENT_ID,
      'webhook-timestamp': String(GOLDEN_TIMESTAMP),
      'webhook-signature': GOLDEN_SIG_HEADER,
    };
    await expectWebhookError(
      verifyWebhook(GOLDEN_BODY, baseHeaders, {
        isMyPayment: isGoldenPayment,
        pinnedDestinations: { eip155: PINNED_DEST_11 },
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP + 301,
      }),
      'stale_timestamp',
    );
    await expectWebhookError(
      verifyWebhook(GOLDEN_BODY, baseHeaders, {
        isMyPayment: isGoldenPayment,
        pinnedDestinations: { eip155: PINNED_DEST_11 },
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP - 301,
      }),
      'stale_timestamp',
    );
  });

  it('rejects a 1-byte tampered body and a re-serialized body with bad_signature', async () => {
    const baseHeaders = {
      'webhook-id': GOLDEN_EVENT_ID,
      'webhook-timestamp': String(GOLDEN_TIMESTAMP),
      'webhook-signature': GOLDEN_SIG_HEADER,
    };

    // 1-byte change in body
    const tampered = GOLDEN_BODY.replace('"cart":"4411"', '"cart":"4412"');
    await expectWebhookError(
      verifyWebhook(tampered, baseHeaders, {
        isMyPayment: isGoldenPayment,
        pinnedDestinations: { eip155: PINNED_DEST_11 },
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP,
      }),
      'bad_signature',
    );

    // Re-serialized body with integer-like metadata keys (the 0.1.x bug)
    const wireBody = GOLDEN_BODY.replace(
      '"metadata":{"cart":"4411"}',
      '"metadata":{"10":"x","2":"y"}',
    );
    const signed = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      wireBody,
      ANVIL0_PRIV,
    );
    const reserialized = JSON.stringify(JSON.parse(wireBody));
    expect(reserialized).not.toBe(wireBody);

    await expectWebhookError(
      verifyWebhook(
        reserialized,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': signed.header,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'bad_signature',
    );
  });

  it('refuses high-s malleable signatures with bad_signature', async () => {
    const highS = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      GOLDEN_BODY,
      ANVIL0_PRIV,
      { malleableHighS: true },
    );
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': highS.header,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'bad_signature',
    );
  });

  it('refuses an unpinned signer even when the entry key-id hint spoofs the pinned address', async () => {
    const spoofed = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      GOLDEN_BODY,
      ANVIL1_PRIV,
      { keyHintOverride: ANVIL0_ADDR },
    );
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': spoofed.header,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'bad_signature',
    );
  });

  it('rejects unknown scheme only and accepts unknown scheme before a valid eip712v1 entry', async () => {
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': `eip712v2,${ANVIL0_ADDR},0x${'11'.repeat(65)}`,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'bad_signature',
    );

    const res = await verifyWebhook(
      GOLDEN_BODY,
      {
        'webhook-id': GOLDEN_EVENT_ID,
        'webhook-timestamp': String(GOLDEN_TIMESTAMP),
        'webhook-signature': `eip712v2,${ANVIL0_ADDR},0x${'11'.repeat(65)} ${GOLDEN_SIG_HEADER}`,
      },
      {
        isMyPayment: isGoldenPayment,
        pinnedDestinations: { eip155: PINNED_DEST_11 },
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP,
      },
    );
    expect(res.signer).toBe(ANVIL0_ADDR);
  });

  it('checks id_mismatch, payment_id_mismatch, destination_not_pinned, body_mismatch, and terms_mismatch', async () => {
    // 1. id_mismatch (signed for header id, body carries different id)
    const wrongIdBody = GOLDEN_BODY.replace(GOLDEN_EVENT_ID, 'evt_DIFFERENT');
    const sigWrongId = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      wrongIdBody,
      ANVIL0_PRIV,
    );
    await expectWebhookError(
      verifyWebhook(
        wrongIdBody,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': sigWrongId.header,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'id_mismatch',
    );

    // 2. payment_id_mismatch (another payment id, sync and async lookup)
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: (id) => id === 'zkpay1_another_payment',
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'payment_id_mismatch',
    );
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: () => Promise.resolve(false),
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'payment_id_mismatch',
    );

    // 3. destination_not_pinned (id has foreign destination)
    const foreignId = encodeId({
      family: FAMILY_CODES.eip155,
      scheme: 1,
      networkRef: new Uint8Array([0x21, 0x05]),
      anchor: new Uint8Array(20).fill(0xa1),
      destination: FOREIGN_DEST_99,
      nonce: new Uint8Array(16).fill(0x22),
      terms: [
        {
          tag: CORE_TERM_TAGS.asset,
          value: hexToBytes('833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'),
        },
      ],
    });
    const foreignDestBody = GOLDEN_BODY.replace(GOLDEN_PAYMENT_ID, foreignId);
    const sigForeign = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      foreignDestBody,
      ANVIL0_PRIV,
    );
    await expectWebhookError(
      verifyWebhook(
        foreignDestBody,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': sigForeign.header,
        },
        {
          isMyPayment: (id) => id === foreignId,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'destination_not_pinned',
    );

    // 4. body_mismatch (body claims eip155:1 while id says eip155:8453)
    const wrongNetBody = GOLDEN_BODY.replace('"network":"eip155:8453"', '"network":"eip155:1"');
    const sigWrongNet = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      wrongNetBody,
      ANVIL0_PRIV,
    );
    await expectWebhookError(
      verifyWebhook(
        wrongNetBody,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': sigWrongNet.header,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'body_mismatch',
    );

    // 5. body_mismatch (body asset disagrees with id asset)
    const wrongAssetBody = GOLDEN_BODY.replace(
      '"asset":"eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"',
      '"asset":"eip155:8453/slip44:60"',
    );
    const sigWrongAsset = await signEip712Webhook(
      GOLDEN_EVENT_ID,
      GOLDEN_TIMESTAMP,
      wrongAssetBody,
      ANVIL0_PRIV,
    );
    await expectWebhookError(
      verifyWebhook(
        wrongAssetBody,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': sigWrongAsset.header,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
      'body_mismatch',
    );

    // 6. terms_mismatch (expected amount disagrees)
    await expectWebhookError(
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
          expected: { amount: 999_999n },
        },
      ),
      'terms_mismatch',
    );
  });

  it.each([[[]], [{}], ['yes'], [1], [Promise.resolve([])]])(
    'refuses a payment when isMyPayment answers %j instead of true',
    async (answer) => {
      await expectWebhookError(
        verifyWebhook(
          GOLDEN_BODY,
          {
            'webhook-id': GOLDEN_EVENT_ID,
            'webhook-timestamp': String(GOLDEN_TIMESTAMP),
            'webhook-signature': GOLDEN_SIG_HEADER,
          },
          {
            isMyPayment: () => answer as unknown as boolean,
            pinnedDestinations: { eip155: PINNED_DEST_11 },
            signers: [ANVIL0_ADDR],
            nowSeconds: GOLDEN_TIMESTAMP,
          },
        ),
        'payment_id_mismatch',
      );
    },
  );

  describe('expected terms', () => {
    const verifyWith = (expected: VerifyWebhookExpectedTerms): Promise<VerifiedWebhook> =>
      verifyWebhook(
        GOLDEN_BODY,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
          expected,
        },
      );

    it.each(['100.00', '1e8', '0'])('refuses the amount %s, which is not in the smallest unit', async (amount) => {
      await expect(verifyWith({ asset: 'USDC', amount })).rejects.toBeInstanceOf(AmountError);
    });

    it.each(['100000000', 100_000_000n])('takes the same words as createPayment', async (amount) => {
      const { webhookId } = await verifyWith({ network: 'base', asset: 'USDC', amount });
      expect(webhookId).toBe(GOLDEN_EVENT_ID);
    });

    it.each<[string, VerifyWebhookExpectedTerms]>([
      ['network', { network: 'base-sepolia' }],
      ['asset', { asset: 'USDT' }],
      ['asset id', { asset: 'eip155:8453/slip44:60' }],
      ['native coin', { asset: 'ETH' }],
      ['amount', { asset: 'USDC', amount: '100000001' }],
      ['amount without an asset', { amount: '100' }],
    ])('refuses another %s', async (_label, expected) => {
      await expect(verifyWith(expected)).rejects.toMatchObject({ code: 'terms_mismatch' });
    });

    it.each<[VerifyWebhookExpectedTerms, string]>([
      [{ network: 'bsae' }, 'Unknown network "bsae"'],
      [{ asset: 'USDX' }, 'Unknown asset "USDX"'],
      [{ network: 'base', asset: 'USDT' }, 'Unknown asset "USDT" on Base. Use one of: USDC, ETH'],
    ])('treats the unknown name in %j as a config mistake', async (expected, message) => {
      const verified = verifyWith(expected);

      await expect(verified).rejects.toBeInstanceOf(SdkConfigError);
      await expect(verified).rejects.toThrow(message);
    });
  });

  it('verifies non-payment events (webhook.ping) via expectedMerchantId and rejects mismatch', async () => {
    const pingBody = JSON.stringify({
      object: 'event',
      id: 'evt_ping_1',
      type: 'webhook.ping',
      version: 2,
      created_at: '2025-12-31T10:22:31Z',
      data: {
        merchant_id: 'merch_123',
        endpoint_id: 'ep_456',
      },
    });
    const signed = await signEip712Webhook('evt_ping_1', GOLDEN_TIMESTAMP, pingBody, ANVIL0_PRIV);
    const headers = {
      'webhook-id': 'evt_ping_1',
      'webhook-timestamp': String(GOLDEN_TIMESTAMP),
      'webhook-signature': signed.header,
    };

    const ok = await verifyWebhook(pingBody, headers, {
      expectedMerchantId: 'merch_123',
      pinnedDestinations: {},
      signers: [ANVIL0_ADDR],
      nowSeconds: GOLDEN_TIMESTAMP,
    });
    expect(ok.event.type).toBe('webhook.ping');

    await expectWebhookError(
      verifyWebhook(pingBody, headers, {
        expectedMerchantId: 'merch_other',
        pinnedDestinations: {},
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP,
      }),
      'merchant_mismatch',
    );
  });

  it('verifies a Sui payment webhook without any chain adapter', async () => {
    const suiDest = new Uint8Array(32).fill(0x44);
    const suiId = encodeId({
      family: FAMILY_CODES.sui,
      scheme: 1,
      networkRef: hexToBytes('35834a8a'), // sui:mainnet
      anchor: new Uint8Array(32).fill(0xaa),
      destination: suiDest,
      nonce: new Uint8Array(16).fill(0x77),
      terms: [],
    });
    const suiBody = JSON.stringify({
      object: 'event',
      id: 'evt_sui_1',
      type: 'payment.confirmed',
      version: 2,
      created_at: '2025-12-31T10:22:31Z',
      data: {
        payment: {
          id: suiId,
          network: 'sui:mainnet',
          asset: 'sui:mainnet/slip44:784',
          amount: null,
          sequence: 1,
        },
      },
    });
    const signed = await signEip712Webhook('evt_sui_1', GOLDEN_TIMESTAMP, suiBody, ANVIL0_PRIV);
    const res = await verifyWebhook(
      suiBody,
      {
        'webhook-id': 'evt_sui_1',
        'webhook-timestamp': String(GOLDEN_TIMESTAMP),
        'webhook-signature': signed.header,
      },
      {
        isMyPayment: (id) => id === suiId,
        pinnedDestinations: { sui: suiDest },
        signers: [ANVIL0_ADDR],
        nowSeconds: GOLDEN_TIMESTAMP,
      },
    );
    expect(res.decodedId?.fields.family).toBe(FAMILY_CODES.sui);
  });

  it('rejects a parsed JSON object passed as rawBody at runtime', async () => {
    const parsedObj: unknown = JSON.parse(GOLDEN_BODY);
    await expect(
      verifyWebhook(
        parsedObj as string,
        {
          'webhook-id': GOLDEN_EVENT_ID,
          'webhook-timestamp': String(GOLDEN_TIMESTAMP),
          'webhook-signature': GOLDEN_SIG_HEADER,
        },
        {
          isMyPayment: isGoldenPayment,
          pinnedDestinations: { eip155: PINNED_DEST_11 },
          signers: [ANVIL0_ADDR],
          nowSeconds: GOLDEN_TIMESTAMP,
        },
      ),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it('keeps @zkpay/sdk/webhooks isolated from viem, chain adapters, and HTTP transport', async () => {
    const result = await esbuild({
      entryPoints: [path.resolve(import.meta.dirname, 'webhooks.ts')],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      metafile: true,
      write: false,
      mainFields: ['module', 'main'],
    });
    const inputs = Object.keys(result.metafile.inputs);
    for (const forbidden of [
      'viem',
      '@solana/kit',
      '@mysten/sui',
      'src/evm/',
      'src/solana/',
      'src/sui/',
      'api/client',
    ]) {
      expect(inputs.some((p) => p.includes(forbidden))).toBe(false);
    }
  });

  it('rejects body_mismatch when payment.digest, payment.ref, or payment.amount disagrees with decoded id', async () => {
    const baseEvent = JSON.parse(GOLDEN_BODY) as { data: { payment: Record<string, unknown> } };
    const mutations: Array<{ label: string; mutate: (p: Record<string, unknown>) => void }> = [
      { label: 'digest', mutate: (p) => { p['digest'] = '0'.repeat(64); } },
      { label: 'ref', mutate: (p) => { p['ref'] = 'AAAAA-AAAAA'; } },
      { label: 'amount', mutate: (p) => { p['amount'] = '999999999'; } },
    ];
    for (const { mutate } of mutations) {
      const cloned = structuredClone(baseEvent);
      mutate(cloned.data.payment);
      const raw = JSON.stringify(cloned);
      const signed = await signEip712Webhook(GOLDEN_EVENT_ID, GOLDEN_TIMESTAMP, raw, ANVIL0_PRIV);
      await expectWebhookError(
        verifyWebhook(
          raw,
          {
            'webhook-id': GOLDEN_EVENT_ID,
            'webhook-timestamp': String(GOLDEN_TIMESTAMP),
            'webhook-signature': signed.header,
          },
          {
            isMyPayment: isGoldenPayment,
            pinnedDestinations: { eip155: PINNED_DEST_11 },
            signers: [ANVIL0_ADDR],
            nowSeconds: GOLDEN_TIMESTAMP,
          },
        ),
        'body_mismatch',
      );
    }
  });
});
