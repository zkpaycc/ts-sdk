import { readFileSync } from 'node:fs';
import { keccak256, stringToBytes, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** Public test keys of Anvil. */
export const ZKPAY_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
export const OTHER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

export interface Delivery {
  readonly rawBody: string | Uint8Array;
  readonly headers: Readonly<Record<string, string>>;
}

interface GoldenCase {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signers: readonly string[];
  readonly nowSeconds: number;
  readonly expectedPaymentId: string;
}

const { cases } = JSON.parse(
  readFileSync(
    new URL('../../../spec-vectors/webhooks/conformance.json', import.meta.url),
    'utf8',
  ),
) as { readonly cases: readonly [GoldenCase] };

/** The signed delivery that the docs and the spec show: 100 USDC on Base were paid. */
export const [GOLDEN] = cases;
export const GOLDEN_ID = GOLDEN.headers['webhook-id'] ?? '';

/** Signs a body as the backend does, with viem in place of the code under test. */
export async function signDelivery(
  rawBody: string | Uint8Array,
  {
    id = GOLDEN_ID,
    timestamp = GOLDEN.nowSeconds,
    key = ZKPAY_KEY,
  }: { readonly id?: string; readonly timestamp?: number; readonly key?: Hex } = {},
): Promise<Delivery> {
  const account = privateKeyToAccount(key);
  const body = typeof rawBody === 'string' ? stringToBytes(rawBody) : rawBody;
  const signature = await account.signTypedData({
    domain: { name: 'zkpay-webhook', version: '1' },
    types: {
      Webhook: [
        { name: 'id', type: 'string' },
        { name: 'timestamp', type: 'uint64' },
        { name: 'bodyHash', type: 'bytes32' },
      ],
    },
    primaryType: 'Webhook',
    message: { id, timestamp: BigInt(timestamp), bodyHash: keccak256(body) },
  });
  return {
    rawBody,
    headers: {
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': `eip712v1,${account.address},${signature}`,
    },
  };
}
