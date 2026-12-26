import { getPublicKey, signAsync } from '@noble/secp256k1';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import type { WebhookEvent } from '../webhook/event.js';
import { toSignerAddress, webhookDigest } from '../webhook/signature.js';

/**
 * The address of the key that signs test events. Set it as `webhookSigners` in tests only, because
 * everyone knows the key.
 */
export const TEST_WEBHOOK_SIGNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TEST_KEY = 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

const FIRST_RECOVERY_ID = 27;

export interface SignTestEventOptions {
  /** Signs with this key instead of the one of `TEST_WEBHOOK_SIGNER`. */
  readonly privateKeyHex?: string;
  /** Unix seconds. Defaults to now. */
  readonly timestamp?: number;
  /** Private keys that sign the event too, as zkpay does while it changes its key. */
  readonly extraSigners?: readonly string[];
}

export interface SignedTestWebhook {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signer: string;
  readonly timestamp: number;
  readonly event: WebhookEvent;
}

function toAddress(privateKeyHex: string): string {
  return toSignerAddress(getPublicKey(hexToBytes(privateKeyHex), false));
}

async function signDigest(digest: Uint8Array, privateKeyHex: string): Promise<string> {
  const options = { prehash: false, format: 'recovered' } as const;
  const signed = await signAsync(digest, hexToBytes(privateKeyHex), options);
  const recovery = Uint8Array.of(FIRST_RECOVERY_ID + (signed[0] ?? 0));
  const signature = `0x${bytesToHex(signed.subarray(1))}${bytesToHex(recovery)}`;
  return `eip712v1,${toAddress(privateKeyHex)},${signature}`;
}

/** Signs an event the way zkpay does, so that a test can send it to your webhook handler. */
export async function signTestEvent(
  event: WebhookEvent,
  options: SignTestEventOptions = {},
): Promise<SignedTestWebhook> {
  const {
    privateKeyHex = TEST_KEY,
    timestamp = Math.floor(Date.now() / 1000),
    extraSigners = [],
  } = options;
  const rawBody = JSON.stringify(event);
  const digest = webhookDigest(event.id, timestamp, utf8ToBytes(rawBody));
  const signatures = await Promise.all(
    [privateKeyHex, ...extraSigners].map((key) => signDigest(digest, key)),
  );
  return {
    rawBody,
    headers: {
      'content-type': 'application/json',
      'webhook-id': event.id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signatures.join(' '),
    },
    signer: toAddress(privateKeyHex),
    timestamp,
    event,
  };
}
