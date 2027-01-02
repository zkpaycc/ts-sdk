import { encodeId } from '@zkpay/core';
import { getSnapshot } from '@zkpay/registry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startEvmNode } from '../../chains/test/evm/fake-node.js';
import { makeEvmId } from '../../chains/test/evm/payment.js';
import type { JsonRpcServer } from '../test/json-rpc-server.js';
import { WALLETS, withAnvil } from '../test/merchant.js';
import { SolanaCluster } from '../../chains/test/solana/cluster.js';
import { createZkpay, type AssetInput, type ReadDepositResult, type ZkpayClient } from './index.js';

const USDC = 'eip155:84532/erc20:0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const ETH = 'eip155:84532/slip44:60';
const TOKEN = '0x4200000000000000000000000000000000000042';
const MEME: AssetInput = { address: TOKEN, decimals: 18 };

function toRows({ balances }: ReadDepositResult): readonly unknown[] {
  return balances.map(({ asset, amount }) => [asset.caip19, asset.decimals, amount]);
}

describe('readDeposit', () => {
  let node: JsonRpcServer;
  let zkpay: ZkpayClient;

  beforeEach(async () => {
    const balances = { native: 7n, [USDC.split(':').at(-1) ?? '']: 25_000_000n, [TOKEN]: 42n };
    node = await startEvmNode({ balances });
    zkpay = createZkpay({ rpcs: { 'base-sepolia': node.url } });
  });
  afterEach(() => {
    node.close();
  });

  const mint = async (asset: AssetInput): Promise<string> =>
    (await zkpay.createPaymentId({ network: 'base-sepolia', asset, destination: WALLETS.evm })).id;

  it('reads every asset that zkpay lists on the network', async () => {
    const { id, deposit } = await zkpay.createPaymentId({
      network: 'base-sepolia',
      asset: 'USDC',
      destination: WALLETS.evm,
    });

    const read = await zkpay.readDeposit(id);

    expect(read.deposit).toEqual(deposit);
    expect(read.anchor.status).toBe('verified');
    expect(toRows(read)).toEqual([
      [USDC, 6, 25_000_000n],
      [ETH, 18, 7n],
    ]);
  });

  it("always reads the payment's own token too", async () => {
    const id = await mint(MEME);

    expect(toRows(await zkpay.readDeposit(id, { assets: ['ETH'] }))).toEqual([
      [ETH, 18, 7n],
      [`eip155:84532/erc20:${TOKEN}`, undefined, 42n],
    ]);
  });

  it('reads only the assets it is asked for, and each of them once', async () => {
    const id = await mint('USDC');
    const assets = ['USDC', USDC, 'usdc', MEME, { address: TOKEN }];

    expect(toRows(await zkpay.readDeposit(id, { assets }))).toEqual([
      [USDC, 6, 25_000_000n],
      [`eip155:84532/erc20:${TOKEN}`, 18, 42n],
    ]);
  });

  it('counts only what the network can no longer drop', async () => {
    await zkpay.readDeposit(await mint('USDC'));

    const tags = node.calls
      .filter(({ method }) => ['eth_getBalance', 'eth_call'].includes(method))
      .map(({ params }) => params[1]);
    expect(new Set(tags)).toEqual(new Set(['0x384']));
  });

  it('refuses a network whose rule for a final payment it does not know', async () => {
    const snapshot = getSnapshot();
    const networks = snapshot.networks.map((network) => ({
      ...network,
      finality: { ...network.finality, kind: 'votes', value: 7 },
    }));
    const outdated = createZkpay({
      rpcs: { 'base-sepolia': node.url },
      snapshot: { ...snapshot, networks },
    });

    await expect(outdated.readDeposit(await mint('USDC'))).rejects.toThrow(
      'does not know when a payment on Base Sepolia counts as confirmed',
    );
    expect(node.calls).toEqual([]);
  });

  it('never reports an empty deposit when the RPC does not answer', async () => {
    const id = await mint('USDC');
    node.close();

    await expect(zkpay.readDeposit(id)).rejects.toMatchObject({ name: 'TransportError' });
  });

  it('refuses a payment that does not go through a zkpay contract', async () => {
    const anchor = new Uint8Array(20).fill(0xdd);
    const { payload } = makeEvmId({ chainId: 84_532n, destination: WALLETS.evm, anchor });

    await expect(zkpay.readDeposit(encodeId(payload))).rejects.toMatchObject({
      code: 'ANCHOR_NOT_VERIFIED',
      message: 'This payment does not go through a zkpay contract (anchor-mismatch)',
    });
  });

  it('needs the network to be in the registry', async () => {
    const { payload } = makeEvmId({ chainId: 31_337n });

    await expect(zkpay.readDeposit(encodeId(payload))).rejects.toThrow(
      'This payment is on a network that zkpay does not list',
    );
  });

  it('says which RPC to set where there is no public one', async () => {
    const local = createZkpay({ snapshot: withAnvil() });
    const { id } = await local.createPaymentId({
      network: 'eip155:31337',
      asset: { address: TOKEN },
      destination: WALLETS.evm,
    });

    await expect(local.readDeposit(id)).rejects.toThrow(
      "No RPC for Anvil. Set rpcs['anvil'] in createZkpay",
    );
  });

  it('refuses a misspelled option', async () => {
    await expect(zkpay.readDeposit(await mint('USDC'), { asset: ['USDC'] } as object)).rejects.toThrow(
      'readDeposit has no option "asset"',
    );
  });

  it('says why the contract could not be read on Solana', async () => {
    const cluster = await SolanaCluster.start();
    const { url } = cluster;
    cluster.close();
    const onSolana = createZkpay({ rpcs: { 'solana-devnet': url } });
    const { id } = await onSolana.createPaymentId({
      network: 'solana-devnet',
      asset: 'SOL',
      destination: WALLETS.solana,
    });

    await expect(onSolana.readDeposit(id)).rejects.toMatchObject({
      code: 'ANCHOR_NOT_VERIFIED',
      message: 'The contract of this payment could not be read',
      cause: { name: 'TransportError' },
    });
  });
});
