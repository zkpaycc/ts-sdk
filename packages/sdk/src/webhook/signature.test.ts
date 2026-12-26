import { bytesToHex, hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { GOLDEN, GOLDEN_ID, OTHER_KEY, signDelivery } from '../../test/webhook-delivery.js';
import { recoverSigner, webhookDigest } from './signature.js';

const CURVE_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const signatureOf = (header = ''): string => header.split(',')[2] ?? '';
const GOLDEN_DIGEST = webhookDigest(GOLDEN_ID, GOLDEN.nowSeconds, utf8ToBytes(GOLDEN.rawBody));
const GOLDEN_SIGNATURE = signatureOf(GOLDEN.headers['webhook-signature']);

/** The second signature that anyone can make out of a valid one. */
function mirror(signature: string): string {
  const s = BigInt(`0x${signature.slice(66, 130)}`);
  const v = signature.endsWith('1b') ? '1c' : '1b';
  return `${signature.slice(0, 66)}${(CURVE_ORDER - s).toString(16).padStart(64, '0')}${v}`;
}

describe('webhookDigest', () => {
  it('is the hash that the documented example was signed with', () => {
    expect(bytesToHex(GOLDEN_DIGEST)).toBe(
      '47a5b43153196ac5511401c61079eb24c9e9d167309af9dccfa25e7d0265a863',
    );
  });
});

describe('recoverSigner', () => {
  it('finds the signer of the documented example', () => {
    expect(recoverSigner(GOLDEN_DIGEST, GOLDEN_SIGNATURE)).toBe(GOLDEN.signers[0]);
  });

  it('agrees with viem on other bodies, ids, times and keys', async () => {
    for (let i = 0; i < 20; i += 1) {
      const body = new Uint8Array(i * 7).fill(i);
      const sent = { id: `evt_${String(i)}`, timestamp: 1_800_000_000 + i, key: OTHER_KEY } as const;
      const { headers } = await signDelivery(body, sent);

      const digest = webhookDigest(sent.id, sent.timestamp, body);
      const signature = signatureOf(headers['webhook-signature']);
      expect(recoverSigner(digest, signature)).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    }
  });

  it('refuses the mirrored form of a valid signature', () => {
    expect(recoverSigner(GOLDEN_DIGEST, mirror(GOLDEN_SIGNATURE))).toBeUndefined();
    expect(mirror(mirror(GOLDEN_SIGNATURE))).toBe(GOLDEN_SIGNATURE);
  });

  it.each([
    ['nothing', ''],
    ['no 0x', GOLDEN_SIGNATURE.slice(2)],
    ['a byte less', GOLDEN_SIGNATURE.slice(0, -2)],
    ['a byte more', `${GOLDEN_SIGNATURE}00`],
    ['letters that are no hex', `0x${'zz'.repeat(65)}`],
    ['a recovery id of 0', `${GOLDEN_SIGNATURE.slice(0, -2)}00`],
    ['a recovery id of 29', `${GOLDEN_SIGNATURE.slice(0, -2)}1d`],
    ['only zeros', `0x${'00'.repeat(64)}1b`],
  ])('returns no signer for a signature with %s', (_label, signature) => {
    expect(recoverSigner(GOLDEN_DIGEST, signature)).toBeUndefined();
  });

  it('finds somebody else when the digest is another one', () => {
    const other = hexToBytes('11'.repeat(32));

    expect(recoverSigner(other, GOLDEN_SIGNATURE)).not.toBe(GOLDEN.signers[0]);
  });
});
