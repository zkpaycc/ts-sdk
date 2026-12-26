import { startJsonRpcServer, type JsonRpcServer } from '../json-rpc-server.js';

const DESTINATION_PROBE = '0x00000000000000000000000000000000007a6b70';

export interface FakeEvmNodeOptions {
  /** Defaults to Base Sepolia. */
  readonly chainId?: number;
  /** What every account holds, by token address in lower case. `native` is the chain's own coin. */
  readonly balances?: Readonly<Record<string, bigint>>;
  /** Whether an account takes the chain's own coin. */
  readonly takesNative?: boolean;
  /** The accounts that are contracts. */
  readonly contracts?: readonly string[];
}

function toWord(value: bigint): string {
  return `0x${value.toString(16).padStart(64, '0')}`;
}

/** A node without Multicall3, over a real HTTP connection. */
export function startEvmNode({
  chainId = 84_532,
  balances = {},
  takesNative = true,
  contracts = [],
}: FakeEvmNodeOptions = {}): Promise<JsonRpcServer> {
  return startJsonRpcServer(({ method, params }) => {
    switch (method) {
      case 'eth_chainId':
        return { result: `0x${chainId.toString(16)}` };
      case 'eth_getCode':
        return { result: contracts.includes(params[0] as string) ? '0x00' : '0x' };
      case 'eth_getBalance':
        return { result: `0x${(balances['native'] ?? 0n).toString(16)}` };
      case 'eth_call': {
        const { to } = params[0] as { readonly to: string };
        if (to === DESTINATION_PROBE) return { result: takesNative ? '0x01' : '0x00' };
        return { result: toWord(balances[to.toLowerCase()] ?? 0n) };
      }
      default:
        return { error: { code: -32_601, message: `${method} is not available` } };
    }
  });
}
