import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { digest as paymentDigest, type DecodedId } from '@zkpay/core';
import {
  SUI_NATIVE_COIN_TYPE,
  chainIdentifierToNetworkRef,
  formatSuiAddress,
} from '../../src/sui/index.js';
import { createSweepCalls, type SweepCalls } from '../../src/sui/sweep-calls.js';
import { buildImmutablePublishTx } from '../../src/sui/sweep.js';
import { startNode, stopNode } from '../child-process.js';

const DAY_MS = 24 * 60 * 60 * 1_000;
const GENESIS_WITHIN_MS = 30_000;
const READY_WITHIN_MS = 45_000;
const LISTED_WITHIN_MS = 10_000;
const MOST_ARGUMENTS = 500;
const WORKER_BANK_FUNDING = 1_000_000_000_000n;

export const START_TIMEOUT_MS = 120_000;

export interface Money {
  readonly to: string;
  readonly coins?: readonly bigint[];
  readonly partyCoins?: readonly bigint[];
  readonly balance?: bigint;
  readonly coin?: { readonly type: string; readonly supply: string } | undefined;
}

function findSui(): string | undefined {
  const candidates = [process.env['SUI_BIN'], 'sui', path.join(homedir(), '.local/bin/sui')];
  const found = candidates.find(
    (binary) => binary !== undefined && spawnSync(binary, ['--version']).status === 0,
  );
  if (found === undefined && process.env['ZKPAY_REQUIRE_SUI'] === '1') {
    throw new Error('ZKPAY_REQUIRE_SUI=1 needs the Sui CLI in PATH or in SUI_BIN');
  }
  return found;
}

const SUI_CLI = findSui();
export const HAS_SUI = SUI_CLI !== undefined;

async function findFreePort(): Promise<number> {
  const server = createServer();
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { port } = server.address() as AddressInfo;
  await once(server.close(), 'close');
  return port;
}

async function readFirstKey(directory: string): Promise<Ed25519Keypair> {
  const keystore = await readFile(path.join(directory, 'sui.keystore'), 'utf8');
  const [first = ''] = JSON.parse(keystore) as string[];
  return Ed25519Keypair.fromSecretKey(Buffer.from(first, 'base64').subarray(1));
}

export interface SharedSuiNetwork {
  readonly url: string;
  readonly bankSecretKeys: readonly string[];
}

export class SuiNetwork {
  readonly url: string;
  readonly client: SuiGrpcClient;
  readonly bank: Ed25519Keypair;
  networkRef: Uint8Array = new Uint8Array();
  packageId = '';
  registryId = '';
  feeCollectorCapId = '';
  private resources = new AsyncDisposableStack();

  private constructor(url: string, bank: Ed25519Keypair) {
    this.url = url;
    this.bank = bank;
    this.client = new SuiGrpcClient({ baseUrl: url, network: 'localnet' });
  }

  static async connectOrStart(): Promise<SuiNetwork> {
    const shared = process.env['ZKPAY_SUI_LOCALNET'];
    if (shared === undefined) return SuiNetwork.start();
    const { url, bankSecretKeys } = JSON.parse(shared) as SharedSuiNetwork;
    const worker = Number(process.env['VITEST_POOL_ID'] ?? '1') - 1;
    const secretKey = bankSecretKeys[worker % bankSecretKeys.length];
    if (secretKey === undefined) throw new Error(`There is no bank for worker ${String(worker)}`);
    const network = new SuiNetwork(url, Ed25519Keypair.fromSecretKey(secretKey));
    await network.deployContract();
    return network;
  }

  static async start({ epochMs = DAY_MS } = {}): Promise<SuiNetwork> {
    if (SUI_CLI === undefined) throw new Error('The Sui CLI is not installed');
    await using resources = new AsyncDisposableStack();
    const directory = await mkdtemp(path.join(tmpdir(), 'zkpay-sui-'));
    resources.defer(() => rm(directory, { recursive: true, force: true }));
    const genesis = [
      ...['genesis', '--force', '--working-dir', directory],
      ...['--committee-size', '1', '--epoch-duration-ms', String(epochMs)],
    ];
    await promisify(execFile)(SUI_CLI, genesis, { timeout: GENESIS_WITHIN_MS });
    const port = String(await findFreePort());
    const start = ['start', '--network.config', directory, '--fullnode-rpc-port', port];
    const node = resources.adopt(startNode(SUI_CLI, start, 'ignore'), stopNode);
    node.stdout.resume();
    const network = new SuiNetwork(`http://127.0.0.1:${port}`, await readFirstKey(directory));
    await network.waitUntilReady();
    await network.deployContract();
    network.resources = resources.move();
    return network;
  }

  async createWorkerBanks(count: number): Promise<readonly string[]> {
    const banks = Array.from({ length: count }, () => Ed25519Keypair.generate());
    await this.pay(...banks.map((bank) => ({ to: bank.toSuiAddress(), coins: [WORKER_BANK_FUNDING] })));
    return banks.map((bank) => bank.getSecretKey());
  }

  async stop(): Promise<void> {
    await this.resources.disposeAsync();
  }

  async run(transaction: Transaction, signer = this.bank) {
    const result = await this.client.signAndExecuteTransaction({
      signer,
      transaction,
      include: { events: true, objectTypes: true },
    });
    const { digest, status, events, objectTypes } = result.Transaction ?? result.FailedTransaction;
    if (!status.success) throw new Error(`The transaction failed: ${status.error.message}`);
    await this.waitFor(digest);
    const listChanged = (type: RegExp): string[] =>
      Object.keys(objectTypes).filter((id) => type.test(objectTypes[id] ?? ''));
    const findChanged = (type: RegExp): string => {
      const [id] = listChanged(type);
      if (id === undefined) throw new Error(`The transaction changed no object like ${type.source}`);
      return id;
    };
    return { events, listChanged, findChanged };
  }

  async waitFor(digest: string): Promise<void> {
    await this.client.waitForTransaction({ digest, pollSchedule: [0, 50], timeout: LISTED_WITHIN_MS });
  }

  sweepCallsFor(transaction: Transaction, { fields, payload }: DecodedId): SweepCalls {
    return createSweepCalls(transaction, {
      packageId: this.packageId,
      registryId: this.registryId,
      destination: formatSuiAddress(fields.destination),
      digest: paymentDigest(payload),
    });
  }

  async collectFees(signer: Ed25519Keypair, coinType: string, to = signer.toSuiAddress()) {
    const transaction = new Transaction();
    const fees = transaction.moveCall({
      target: `${this.packageId}::deposit::collect_fees`,
      typeArguments: [coinType],
      arguments: [transaction.object(this.registryId), transaction.object(this.feeCollectorCapId)],
    });
    transaction.transferObjects([fees], to);
    await this.run(transaction, signer);
  }

  async pay(...payments: readonly Money[]): Promise<void> {
    const transaction = new Transaction();
    for (const { to, coins = [], partyCoins = [], balance = 0n, coin } of payments) {
      const source = coin === undefined ? transaction.gas : transaction.object(coin.supply);
      const coinType = coin?.type ?? SUI_NATIVE_COIN_TYPE;
      for (let start = 0; start < coins.length; start += MOST_ARGUMENTS) {
        const amounts = coins.slice(start, start + MOST_ARGUMENTS);
        const made = transaction.splitCoins(source, amounts);
        transaction.transferObjects(
          amounts.map((_, index) => made[index] ?? made),
          to,
        );
      }
      for (let start = 0; start < partyCoins.length; start += MOST_ARGUMENTS) {
        const amounts = partyCoins.slice(start, start + MOST_ARGUMENTS);
        const made = transaction.splitCoins(source, amounts);
        for (let index = 0; index < amounts.length; index += 1) {
          const party = transaction.moveCall({
            target: '0x2::party::single_owner',
            arguments: [transaction.pure.address(to)],
          });
          transaction.moveCall({
            target: '0x2::transfer::public_party_transfer',
            typeArguments: [`0x2::coin::Coin<${coinType}>`],
            arguments: [made[index] ?? made, party],
          });
        }
      }
      if (balance > 0n) {
        transaction.moveCall({
          target: '0x2::coin::send_funds',
          typeArguments: [coinType],
          arguments: [transaction.splitCoins(source, [balance]), transaction.pure.address(to)],
        });
      }
    }
    await this.run(transaction);
  }

  async createWallet(): Promise<Ed25519Keypair> {
    const wallet = Ed25519Keypair.generate();
    await this.pay({ to: wallet.toSuiAddress(), coins: [10_000_000_000n] });
    return wallet;
  }

  async readBalance(owner: string, coinType: string = SUI_NATIVE_COIN_TYPE): Promise<bigint> {
    return BigInt((await this.client.getBalance({ owner, coinType })).balance.balance);
  }

  async waitForNextEpoch(): Promise<void> {
    const epoch = await this.readEpoch();
    while ((await this.readEpoch()) === epoch) await wait(200);
  }

  private async readEpoch(): Promise<bigint | undefined> {
    return (await this.client.ledgerService.getServiceInfo({})).response.epoch;
  }

  private async waitUntilReady(): Promise<void> {
    const deadline = Date.now() + READY_WITHIN_MS;
    while (!(await this.canPay())) {
      if (Date.now() > deadline) throw new Error('The Sui node did not start in time');
      await wait(50);
    }
  }

  private async canPay(): Promise<boolean> {
    try {
      return (await this.readBalance(this.bank.toSuiAddress())) > 0n;
    } catch {
      return false;
    }
  }

  private async deployContract(): Promise<void> {
    const { chainIdentifier } = await this.client.getChainIdentifier();
    this.networkRef = chainIdentifierToNetworkRef(chainIdentifier);
    const publish = buildImmutablePublishTx(this.bank.toSuiAddress());
    const { findChanged } = await this.run(publish);
    this.packageId = findChanged(/^package$/);
    this.registryId = findChanged(/::deposit::Registry$/);
    this.feeCollectorCapId = findChanged(/::deposit::FeeCollectorCap$/);
  }
}
