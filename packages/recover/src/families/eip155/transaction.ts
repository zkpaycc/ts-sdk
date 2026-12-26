import { ZkpayError } from '@zkpay/core';
import type { FetchEip155Reader } from '@zkpay/sdk/evm';
import {
  BaseError,
  Eip1559FeesNotSupportedError,
  createClient,
  custom,
  defineChain,
  keccak256,
  type Hex,
  type RpcLog,
  type RpcTransactionReceipt,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { estimateFeesPerGas, getTransactionCount } from 'viem/actions';
import type { SignedTransaction, TransactionStatus } from '../../broadcast.js';

export interface EvmNode {
  /** Refuses an endpoint of another chain. */
  readonly reader: FetchEip155Reader;
  readonly chainId: bigint;
}

export interface EvmCall {
  readonly to: Hex;
  readonly data: Hex;
  readonly value: bigint;
  readonly gas: bigint;
}

const WAIT_MS = 5 * 60_000;
/** Keeps the transaction valid while the base fee doubles. Only the real base fee is paid. */
const BASE_FEE_MULTIPLIER = 2;

function createViemClient({ reader, chainId }: EvmNode) {
  const chain = defineChain({
    id: Number(chainId),
    name: `eip155:${String(chainId)}`,
    nativeCurrency: { name: 'Native coin', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [] } },
    fees: { baseFeeMultiplier: BASE_FEE_MULTIPLIER },
  });
  return createClient({ chain, transport: custom(reader, { retryCount: 0 }) });
}

type ViemClient = ReturnType<typeof createViemClient>;

async function readFees(client: ViemClient) {
  try {
    return await estimateFeesPerGas(client);
  } catch (err: unknown) {
    if (!(err instanceof Eip1559FeesNotSupportedError)) throw err;
    return await estimateFeesPerGas(client, { type: 'legacy' });
  }
}

/** viem wraps the error of the RPC client in its own, whose message holds the whole request. */
function unwrap(err: unknown): unknown {
  if (!(err instanceof BaseError)) return err;
  return err.walk((cause) => cause instanceof ZkpayError) ?? new Error(err.shortMessage, { cause: err });
}

async function readTerms(client: ViemClient, sender: Hex) {
  try {
    return await Promise.all([
      getTransactionCount(client, { address: sender, blockTag: 'pending' }),
      readFees(client),
    ]);
  } catch (err: unknown) {
    throw unwrap(err);
  }
}

/** `readResult` tells from the logs of the mined transaction what it did. */
export async function signCall<T>(
  call: EvmCall,
  account: PrivateKeyAccount,
  node: EvmNode,
  readResult: (logs: readonly RpcLog[]) => T | Promise<T>,
): Promise<SignedTransaction<T>> {
  const { reader, chainId } = node;
  const [nonce, fees] = await readTerms(createViemClient(node), account.address);
  const bytes = await account.signTransaction({ ...call, ...fees, nonce, chainId: Number(chainId) });
  const id = keccak256(bytes);
  const ask = (method: string, ...params: readonly unknown[]) => reader.request({ method, params });

  async function readStatus(): Promise<TransactionStatus<T>> {
    const receipt = (await ask('eth_getTransactionReceipt', id)) as RpcTransactionReceipt | null;
    if (receipt !== null) {
      return receipt.status === '0x1'
        ? { state: 'landed', result: await readResult(receipt.logs) }
        : { state: 'failed', reason: 'it reverted' };
    }
    if ((await ask('eth_getTransactionByHash', id)) !== null) return { state: 'pending' };
    const next = BigInt((await ask('eth_getTransactionCount', account.address, 'latest')) as Hex);
    return next > BigInt(nonce)
      ? { state: 'lost', reason: 'another transaction of the same wallet took its place' }
      : { state: 'unknown' };
  }

  return {
    id,
    waitMs: WAIT_MS,
    send: async () => {
      await ask('eth_sendRawTransaction', bytes);
    },
    readStatus,
  };
}
