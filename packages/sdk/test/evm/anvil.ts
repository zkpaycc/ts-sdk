import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { encodeFunctionData, numberToHex, parseAbi, type Address, type Hex } from 'viem';
import { MULTICALL3_ADDRESS } from '../../src/evm/multicall.js';
import { buildDeployFactoryTx } from '../../src/evm/sweep.js';
import { stopProcess } from '../child-process.js';
import { MULTICALL3_RUNTIME, TOKEN_INITCODE } from './contract-code.js';

/** The first two accounts that every Anvil starts with. Their keys are public. */
export const FUNDED_ACCOUNT: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
export const FUNDED_WALLET = {
  address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  key: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
} as const;

export const TOKEN_ABI = parseAbi([
  'function mint(address to, uint256 amount)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
]);

const GAS_LIMIT = 5_000_000;

export interface Receipt {
  readonly status: Hex;
  readonly transactionHash: Hex;
  readonly contractAddress: Address | null;
  readonly logs: readonly {
    readonly address: Address;
    readonly topics: readonly Hex[];
    readonly data: Hex;
  }[];
}

export interface TransactionRequest {
  readonly from?: Address;
  readonly to?: string;
  readonly data?: Hex;
  readonly value?: bigint;
}

function findAnvil(): string | undefined {
  const binary = process.env['ANVIL_BIN'] ?? 'anvil';
  const isInstalled = spawnSync(binary, ['--version']).status === 0;
  if (!isInstalled && process.env['ZKPAY_REQUIRE_ANVIL'] === '1') {
    throw new Error('ZKPAY_REQUIRE_ANVIL=1 needs Foundry anvil in PATH or in ANVIL_BIN');
  }
  return isInstalled ? binary : undefined;
}

const ANVIL = findAnvil();
export const HAS_ANVIL = ANVIL !== undefined;

async function readListeningUrl(output: Readable): Promise<string> {
  for await (const line of createInterface({ input: output })) {
    const address = /^Listening on (\S+)/.exec(line)?.[1];
    if (address !== undefined) return `http://${address}`;
  }
  throw new Error('Anvil stopped before it was ready');
}

export class Anvil {
  readonly url: string;
  private readonly process: ChildProcess;

  private constructor(url: string, process: ChildProcess) {
    this.url = url;
    this.process = process;
  }

  static async start(chainId = 31_337): Promise<Anvil> {
    if (ANVIL === undefined) throw new Error('Anvil is not installed');
    const options = ['--port', '0', '--chain-id', String(chainId)];
    const rules = ['--hardfork', 'osaka', '--enable-tx-gas-limit'];
    const child = spawn(ANVIL, [...options, ...rules], { stdio: ['ignore', 'pipe', 'inherit'] });
    const url = await readListeningUrl(child.stdout);
    child.stdout.resume();
    return new Anvil(url, child);
  }

  async stop(): Promise<void> {
    await stopProcess(this.process);
  }

  async request<T>(method: string, params: readonly unknown[] = []): Promise<T> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const { result, error } = (await response.json()) as { result: T; error?: { message: string } };
    if (error !== undefined) throw new Error(`${method}: ${error.message}`);
    return result;
  }

  /** Anvil signs for its own accounts and answers when the transaction is mined. */
  async transact({ from = FUNDED_ACCOUNT, value = 0n, ...rest }: TransactionRequest): Promise<Receipt> {
    const receipt = await this.request<Receipt>('eth_sendTransactionSync', [
      { from, gas: numberToHex(GAS_LIMIT), value: numberToHex(value), ...rest },
    ]);
    if (receipt.status !== '0x1') throw new Error(`${receipt.transactionHash} failed`);
    return receipt;
  }

  async deployFactory(): Promise<void> {
    const { to, data } = buildDeployFactoryTx(FUNDED_ACCOUNT);
    await this.transact({ to, data });
  }

  async installMulticall3(): Promise<void> {
    await this.request('anvil_setCode', [MULTICALL3_ADDRESS, MULTICALL3_RUNTIME]);
  }

  async deployToken(): Promise<Address> {
    const { contractAddress } = await this.transact({ data: TOKEN_INITCODE });
    if (contractAddress === null) throw new Error('The token was not deployed');
    return contractAddress;
  }

  async mint(token: Address, to: string, amount: bigint): Promise<void> {
    const data = encodeFunctionData({
      abi: TOKEN_ABI,
      functionName: 'mint',
      args: [to as Address, amount],
    });
    await this.transact({ to: token, data });
  }

  async coinBalance(owner: string): Promise<bigint> {
    return BigInt(await this.request<Hex>('eth_getBalance', [owner, 'latest']));
  }

  async tokenBalance(token: Address, owner: string): Promise<bigint> {
    const data = encodeFunctionData({
      abi: TOKEN_ABI,
      functionName: 'balanceOf',
      args: [owner as Address],
    });
    return BigInt(await this.request<Hex>('eth_call', [{ to: token, data }, 'latest']));
  }
}
