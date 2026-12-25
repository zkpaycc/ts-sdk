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
import { SUI_NATIVE_COIN_TYPE, chainIdentifierToNetworkRef } from '../../src/sui/index.js';
import { buildCreateRegistryTx, buildImmutablePublishTx } from '../../src/sui/sweep.js';
import { startNode, stopNode } from '../child-process.js';

const DAY_MS = 24 * 60 * 60 * 1_000;
const GENESIS_WITHIN_MS = 30_000;
const READY_WITHIN_MS = 45_000;
const LISTED_WITHIN_MS = 10_000;
const MOST_ARGUMENTS = 500;

/** Longer than all the limits above together, so that a network that cannot start cleans up. */
export const START_TIMEOUT_MS = 120_000;

export interface Money {
  readonly to: string;
  readonly coins?: readonly bigint[];
  readonly balance?: bigint;
  /** SUI when it is left out. */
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

/** Every account that genesis makes holds plenty of SUI. */
async function readFirstKey(directory: string): Promise<Ed25519Keypair> {
  const keystore = await readFile(path.join(directory, 'sui.keystore'), 'utf8');
  const [first = ''] = JSON.parse(keystore) as string[];
  return Ed25519Keypair.fromSecretKey(Buffer.from(first, 'base64').subarray(1));
}

/** A real Sui node with one validator, on which the zkpay package and its Registry exist. */
export class SuiNetwork {
  readonly url: string;
  readonly client: SuiGrpcClient;
  readonly bank: Ed25519Keypair;
  networkRef: Uint8Array = new Uint8Array();
  packageId = '';
  registryId = '';
  private resources = new AsyncDisposableStack();

  private constructor(url: string, bank: Ed25519Keypair) {
    this.url = url;
    this.bank = bank;
    this.client = new SuiGrpcClient({ baseUrl: url, network: 'localnet' });
  }

  static async start(): Promise<SuiNetwork> {
    if (SUI_CLI === undefined) throw new Error('The Sui CLI is not installed');
    await using resources = new AsyncDisposableStack();
    const directory = await mkdtemp(path.join(tmpdir(), 'zkpay-sui-'));
    resources.defer(() => rm(directory, { recursive: true, force: true }));
    const genesis = [
      ...['genesis', '--force', '--working-dir', directory],
      ...['--committee-size', '1', '--epoch-duration-ms', String(DAY_MS)],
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

  /** Ends the node and removes its folder. */
  async stop(): Promise<void> {
    await this.resources.disposeAsync();
  }

  /** Signs and sends the transaction, and waits until the node lists what it did. */
  async run(transaction: Transaction, signer = this.bank) {
    const result = await this.client.signAndExecuteTransaction({
      signer,
      transaction,
      include: { effects: true, events: true, objectTypes: true },
    });
    const { digest, status, effects, events, objectTypes } =
      result.Transaction ?? result.FailedTransaction;
    if (!status.success) throw new Error(`The transaction failed: ${status.error.message}`);
    await this.waitFor(digest);
    const listChanged = (type: RegExp): string[] =>
      Object.keys(objectTypes).filter((id) => type.test(objectTypes[id] ?? ''));
    const packageIds = effects.changedObjects
      .filter(({ outputState }) => outputState === 'PackageWrite')
      .map(({ objectId }) => objectId);
    return { digest, events, packageIds, listChanged };
  }

  async waitFor(digest: string): Promise<void> {
    await this.client.waitForTransaction({ digest, pollSchedule: [0, 50], timeout: LISTED_WITHIN_MS });
  }

  async createRegistry(transaction: Transaction): Promise<string> {
    const [registryId] = (await this.run(transaction)).listChanged(/::deposit::Registry$/);
    if (registryId === undefined) throw new Error('No Registry was created');
    return registryId;
  }

  async pay(...payments: readonly Money[]): Promise<void> {
    const transaction = new Transaction();
    for (const { to, coins = [], balance = 0n, coin } of payments) {
      const source = coin === undefined ? transaction.gas : transaction.object(coin.supply);
      for (let start = 0; start < coins.length; start += MOST_ARGUMENTS) {
        const amounts = coins.slice(start, start + MOST_ARGUMENTS);
        const made = transaction.splitCoins(source, amounts);
        transaction.transferObjects(
          amounts.map((_, index) => made[index] ?? made),
          to,
        );
      }
      if (balance > 0n) {
        transaction.moveCall({
          target: '0x2::coin::send_funds',
          typeArguments: [coin?.type ?? SUI_NATIVE_COIN_TYPE],
          arguments: [transaction.splitCoins(source, [balance]), transaction.pure.address(to)],
        });
      }
    }
    await this.run(transaction);
  }

  /** A new account that can pay for gas. */
  async createWallet(): Promise<Ed25519Keypair> {
    const wallet = Ed25519Keypair.generate();
    await this.pay({ to: wallet.toSuiAddress(), coins: [10_000_000_000n] });
    return wallet;
  }

  async readBalance(owner: string, coinType: string = SUI_NATIVE_COIN_TYPE): Promise<bigint> {
    return BigInt((await this.client.getBalance({ owner, coinType })).balance.balance);
  }

  /** The node answers a little earlier than it knows who owns what. */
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
    const deployer = this.bank.toSuiAddress();
    const { chainIdentifier } = await this.client.getChainIdentifier();
    this.networkRef = chainIdentifierToNetworkRef(chainIdentifier);
    const { packageIds } = await this.run(buildImmutablePublishTx(deployer));
    this.packageId = packageIds[0] ?? '';
    this.registryId = await this.createRegistry(buildCreateRegistryTx(deployer, this.packageId));
  }
}
