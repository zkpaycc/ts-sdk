import { readFileSync } from 'node:fs';
import {
  address,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  lamports,
  type Signature,
  type Transaction,
} from '@solana/kit';
import { NETWORKS, getSchemeDeployment } from '@zkpay/registry';
import { FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from 'litesvm';
import {
  BPF_LOADER_UPGRADEABLE_ID,
  formatSolanaAddress,
  parseSolanaAddress,
} from '../../src/solana/index.js';
import {
  startJsonRpcServer,
  type JsonRpcCall,
  type JsonRpcReply,
  type JsonRpcServer,
} from '../json-rpc-server.js';
import { writeAccount } from './litesvm-accounts.js';

export const GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const PROGRAM_ID = readProgramId();
export const PROGRAM_DATA_ID = formatSolanaAddress(new Uint8Array(32).fill(0x98));
export const DEPLOY_SLOT = 300_000_000n;

const FIXTURES = new URL('fixtures/', import.meta.url);
export const PROGRAM_ELF = Uint8Array.from(readFileSync(new URL('zkpay.so', FIXTURES)));

const PREFLIGHT_FAILED = -32_002;
const INVALID_PARAMS = -32_602;
const BLOCKHASH_LIFETIME = 150;

type RpcMethod = (...params: readonly never[]) => unknown;

interface SendConfig {
  readonly encoding?: string;
  readonly skipPreflight?: boolean;
}

interface SimulationConfig {
  readonly encoding?: string;
  readonly sigVerify?: boolean;
  readonly replaceRecentBlockhash?: boolean;
}

function readProgramId(): string {
  const deployment = getSchemeDeployment(NETWORKS.SOLANA_DEVNET, 'solana/1');
  if (deployment === undefined) throw new Error('The registry has no program on Solana devnet');
  return deployment.anchor;
}

export function encodeProgram(programData: string): Uint8Array {
  const data = new Uint8Array(36);
  new DataView(data.buffer).setUint32(0, 2, true);
  data.set(parseSolanaAddress(programData), 4);
  return data;
}

function encodeProgramData(elf: Uint8Array, upgradeAuthority?: string): Uint8Array {
  const data = new Uint8Array(45 + elf.length);
  const view = new DataView(data.buffer);
  view.setUint32(0, 3, true);
  view.setBigUint64(4, DEPLOY_SLOT, true);
  if (upgradeAuthority !== undefined) {
    data[12] = 1;
    data.set(parseSolanaAddress(upgradeAuthority), 13);
  }
  data.set(elf, 45);
  return data;
}

/** A node reads base58 unless the call names another encoding. */
function decodeTransaction(wire: string, encoding = 'base58'): Transaction {
  if (encoding !== 'base64') {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the JSON-RPC error itself
    throw { code: INVALID_PARAMS, message: `invalid ${encoding} encoding` };
  }
  return getTransactionDecoder().decode(getBase64Encoder().encode(wire));
}

function metaOf(result: TransactionMetadata | FailedTransactionMetadata): TransactionMetadata {
  return result instanceof FailedTransactionMetadata ? result.meta() : result;
}

/** LiteSVM prints an error like `InstructionError(0, Custom(7))`, and a node answers with JSON. */
function errorOf(result: unknown): unknown {
  if (!(result instanceof FailedTransactionMetadata)) return null;
  const printed = result.toString();
  const [, account] = /err: InsufficientFundsForRent \{ account_index: (\d+)/.exec(printed) ?? [];
  if (account !== undefined) return { InsufficientFundsForRent: { account_index: Number(account) } };
  const [, name, index, inner, code] =
    /err: (\w+)(?:\((\d+), (\w+)(?:\((\d+)\))?\))?/.exec(printed) ?? [];
  if (index === undefined) return name;
  const reason = code === undefined ? inner : { [inner ?? '']: Number(code) };
  return { InstructionError: [Number(index), reason] };
}

export class SolanaCluster {
  readonly svm = new LiteSVM();
  blockHeight = 1_000;
  readonly slot = 1_200;
  confirmationStatus: 'processed' | 'confirmed' | 'finalized' = 'confirmed';
  transactionVersion = 0;
  private areStatusesOld = false;
  beforeLanding: (() => void) | undefined;
  intercept: ((call: JsonRpcCall) => JsonRpcReply | undefined) | undefined;
  keepLogs: (logs: readonly string[]) => readonly string[] | null = (logs) => logs;
  private server!: JsonRpcServer;

  static async start(): Promise<SolanaCluster> {
    const cluster = new SolanaCluster();
    cluster.writeProgram(PROGRAM_ELF);
    cluster.server = await startJsonRpcServer((call) => cluster.answer(call));
    return cluster;
  }

  get url(): string {
    return this.server.url;
  }

  get calls(): readonly JsonRpcCall[] {
    return this.server.calls;
  }

  get sent(): readonly unknown[] {
    return this.calls
      .filter(({ method }) => method === 'sendTransaction')
      .map(({ params: [wire] }) => wire);
  }

  close(): void {
    this.server.close();
  }

  writeProgramData(elf: Uint8Array, upgradeAuthority?: string): void {
    const data = encodeProgramData(elf, upgradeAuthority);
    writeAccount(this.svm, PROGRAM_DATA_ID, BPF_LOADER_UPGRADEABLE_ID, data);
  }

  writeProgram(elf: Uint8Array, upgradeAuthority?: string): void {
    this.writeProgramData(elf, upgradeAuthority);
    const data = encodeProgram(PROGRAM_DATA_ID);
    writeAccount(this.svm, PROGRAM_ID, BPF_LOADER_UPGRADEABLE_ID, data, true);
  }

  give(account: string, amount: bigint): void {
    this.svm.airdrop(address(account), lamports(amount));
  }

  coinBalance(account: string): bigint {
    return this.svm.getBalance(address(account)) ?? 0n;
  }

  /** A node then finds what has landed only in its history. */
  expireBlockhash(): void {
    this.svm.expireBlockhash();
    this.areStatusesOld = true;
  }

  private answer(call: JsonRpcCall): JsonRpcReply {
    const intercepted = this.intercept?.(call);
    if (intercepted !== undefined) return intercepted;
    const method = this.methods[call.method];
    if (method === undefined) return { error: { code: -32_601, message: 'Method not found' } };
    try {
      return { result: method(...(call.params as readonly never[])) };
    } catch (err: unknown) {
      return { error: err as { readonly code: number; readonly message: string } };
    }
  }

  private readonly methods: Readonly<Record<string, RpcMethod>> = {
    getGenesisHash: () => GENESIS_HASH,
    getBlockHeight: () => this.blockHeight,
    getBalance: (account: string) => ({ value: Number(this.coinBalance(account)) }),
    getAccountInfo: (account: string) => ({ value: this.readAccount(account) }),
    getMultipleAccounts: (accounts: readonly string[]) => ({
      value: accounts.map((account) => this.readAccount(account)),
    }),
    getMinimumBalanceForRentExemption: (length: number) =>
      Number(this.svm.minimumBalanceForRentExemption(BigInt(length))),
    getLatestBlockhash: () => ({
      context: { slot: this.slot },
      value: {
        blockhash: this.svm.latestBlockhash(),
        lastValidBlockHeight: this.blockHeight + BLOCKHASH_LIFETIME,
      },
    }),
    simulateTransaction: (
      wire: string,
      { encoding, sigVerify = false, replaceRecentBlockhash = false }: SimulationConfig = {},
    ) => {
      const transaction = decodeTransaction(wire, encoding);
      this.svm.withSigverify(sigVerify).withBlockhashCheck(!replaceRecentBlockhash);
      const result = this.svm.simulateTransaction(transaction);
      this.svm.withSigverify(true).withBlockhashCheck(true);
      const meta = result.meta();
      const unitsConsumed = Number(meta.computeUnitsConsumed());
      return { value: { err: errorOf(result), logs: meta.logs(), unitsConsumed } };
    },
    sendTransaction: (wire: string, { encoding, skipPreflight = false }: SendConfig = {}) =>
      this.send(decodeTransaction(wire, encoding), skipPreflight),
    getSignatureStatuses: (
      signatures: readonly Signature[],
      { searchTransactionHistory = false }: { readonly searchTransactionHistory?: boolean } = {},
    ) => ({
      value: signatures.map((signature) => {
        if (this.areStatusesOld && !searchTransactionHistory) return null;
        const result = this.svm.getTransaction(signature);
        const { confirmationStatus } = this;
        return result && { err: errorOf(result), confirmationStatus };
      }),
    }),
    getSignaturesForAddress: () => [],
    getTransaction: (
      signature: Signature,
      config?: { readonly maxSupportedTransactionVersion?: number },
    ) => {
      const result = this.svm.getTransaction(signature);
      if (result === null) return null;
      const maxVersion = config?.maxSupportedTransactionVersion;
      if (maxVersion === undefined || maxVersion < this.transactionVersion) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the JSON-RPC error itself
        throw {
          code: -32_015,
          message: `Transaction version (${String(this.transactionVersion)}) is not supported by the requesting client.`,
        };
      }
      const meta = metaOf(result);
      return {
        meta: {
          err: errorOf(result),
          logMessages: this.keepLogs(meta.logs()),
          computeUnitsConsumed: Number(meta.computeUnitsConsumed()),
        },
      };
    },
  };

  private readAccount(account: string): unknown {
    const info = this.svm.getAccount(address(account));
    if (!info.exists) return null;
    return {
      lamports: Number(info.lamports),
      owner: info.programAddress,
      executable: info.executable,
      data: [Buffer.from(info.data).toString('base64'), 'base64'],
    };
  }

  private requirePreflight(transaction: Transaction): void {
    const preflight = this.svm.simulateTransaction(transaction);
    if (!(preflight instanceof FailedTransactionMetadata)) return;
    const err = errorOf(preflight);
    const message = `Transaction simulation failed: ${JSON.stringify(err)}`;
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the JSON-RPC error itself
    throw { code: PREFLIGHT_FAILED, message, data: { err, logs: preflight.meta().logs() } };
  }

  private send(transaction: Transaction, skipPreflight: boolean): string {
    if (!skipPreflight) this.requirePreflight(transaction);
    this.beforeLanding?.();
    this.svm.sendTransaction(transaction);
    return getSignatureFromTransaction(transaction);
  }
}
