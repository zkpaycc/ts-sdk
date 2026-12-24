import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { FAMILY_CODES, encodeId } from '@zkpay/core';
import {
  SUI_NATIVE_COIN_TYPE,
  chainIdentifierToNetworkRef,
  parseSuiAddress,
  schemeConstants,
} from '@zkpay/family-sui';
import { createSuiGrpcReader } from '@zkpay/family-sui/grpc';
import { buildCreateRegistryTx, buildImmutablePublishTx } from '@zkpay/family-sui/sweep';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RECOVER_EXIT_CODES, runRecoverCli } from './index.js';

function findSuiBinary(): string | null {
  const candidates = [process.env['SUI_BIN'], '/opt/homebrew/bin/sui', 'sui'].filter(
    (c): c is string => typeof c === 'string' && c.length > 0,
  );
  for (const bin of candidates) {
    if (bin.includes('/') && !fs.existsSync(bin)) continue;
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.includes('sui ')) {
      return bin;
    }
  }
  return null;
}

function loadFirstEd25519Keypair(keystorePath: string): Ed25519Keypair {
  const entries = JSON.parse(fs.readFileSync(keystorePath, 'utf8')) as string[];
  for (const b64 of entries) {
    const raw = Buffer.from(b64, 'base64');
    if (raw.length === 33 && raw[0] === 0) {
      return Ed25519Keypair.fromSecretKey(raw.subarray(1));
    }
  }
  throw new Error(`No Ed25519 key found in ${keystorePath}`);
}

async function waitForGrpcReady(rpcUrl: string, timeoutMs = 45_000): Promise<void> {
  const reader = createSuiGrpcReader(rpcUrl, { network: 'localnet' });
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const id = await reader.chainIdentifier();
      if (id.length > 0) return;
    } catch (err: unknown) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for local Sui gRPC at ${rpcUrl}: ${String(lastErr)}`);
}

const HISTORY_URL = 'http://history.localnet.test/graphql';
const GRPC_HEADER_BYTES = 5;

/**
 * Makes the fullnode answer for the package's publish transaction as if it had pruned it, and
 * serves that transaction at `HISTORY_URL`. Every other request reaches the fullnode.
 */
async function prunePublishTransaction(
  reader: ReturnType<typeof createSuiGrpcReader>,
  packageId: string,
): Promise<void> {
  const { response: found } = await reader.client.ledgerService.getObject({
    objectId: packageId,
    readMask: { paths: ['previous_transaction'] },
  });
  const digest = found.object?.previousTransaction ?? '';
  const { response: published } = await reader.client.ledgerService.getTransaction({
    digest,
    readMask: { paths: ['transaction.bcs'] },
  });
  const transactionBcs = Buffer.from(published.transaction?.transaction?.bcs?.value ?? []);
  const fullnodeFetch = globalThis.fetch;

  vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit) => {
    if (String(url) === HISTORY_URL) {
      const { variables } = (await new Response(init.body).json()) as {
        variables: { digest?: string };
      };
      const found = { transactionBcs: transactionBcs.toString('base64') };
      return Response.json({ data: { transaction: variables.digest === digest ? found : null } });
    }
    if (!String(url).endsWith('/BatchGetTransactions')) return await fullnodeFetch(url, init);
    const body = await new Response(init.body).bytes();
    const { digests } = GrpcTypes.BatchGetTransactionsRequest.fromBinary(
      body.subarray(GRPC_HEADER_BYTES),
    );
    if (!digests.includes(digest)) return await fullnodeFetch(url, init);
    const error = { code: GrpcStatusCode.NOT_FOUND, message: `${digest} not found`, details: [] };
    const payload = GrpcTypes.BatchGetTransactionsResponse.toBinary({
      transactions: [{ result: { oneofKind: 'error', error } }],
    });
    const header = Buffer.alloc(GRPC_HEADER_BYTES);
    header.writeUInt32BE(payload.length, 1);
    const trailer = Buffer.from('\x80\0\0\0\x10grpc-status: 0\r\n', 'latin1');
    return new Response(Buffer.concat([header, payload, trailer]), {
      headers: { 'content-type': 'application/grpc-web+proto' },
    });
  });
}

const requireSui = process.env['ZKPAY_REQUIRE_SUI'] === '1';
const suiBin = requireSui ? findSuiBinary() : null;

if (requireSui && suiBin === null) {
  throw new Error('ZKPAY_REQUIRE_SUI=1 was set, but Sui CLI was not found');
}

describe.skipIf(suiBin === null)('zkpay-recover sui/1 local Sui 1.86.1 E2E drill (SDK-15)', () => {
  let tmpDir = '';
  let proc: ChildProcess | undefined;
  let rpcUrl = '';
  let signer: Ed25519Keypair;

  beforeAll(async () => {
    if (suiBin === null) return;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-recover-sui-'));
    const port = 19_700 + Math.floor(Math.random() * 400);
    rpcUrl = `http://127.0.0.1:${String(port)}`;

    const gen = spawnSync(
      suiBin,
      ['genesis', '-f', '--working-dir', tmpDir, '--epoch-duration-ms', '60000'],
      { encoding: 'utf8' },
    );
    if (gen.status !== 0) {
      throw new Error(`sui genesis failed: ${gen.stderr || gen.stdout}`);
    }
    signer = loadFirstEd25519Keypair(path.join(tmpDir, 'sui.keystore'));
    proc = spawn(
      suiBin,
      ['start', '--network.config', tmpDir, '--fullnode-rpc-port', String(port)],
      { stdio: 'ignore' },
    );
    await waitForGrpcReady(rpcUrl);
  }, 60_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    proc?.kill('SIGTERM');
    if (tmpDir.length > 0) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  async function executeAndFindCreated(
    reader: ReturnType<typeof createSuiGrpcReader>,
    transaction: Transaction,
    isWanted: (objectType: string) => boolean,
  ): Promise<string> {
    const res = await reader.client.signAndExecuteTransaction({
      signer,
      transaction,
      include: { effects: true, objectTypes: true },
    });
    if (res.$kind !== 'Transaction') {
      throw new Error(`Transaction failed: ${JSON.stringify(res)}`);
    }
    const { digest, effects, objectTypes } = res.Transaction;
    await reader.client.waitForTransaction({ digest });
    const created = effects.changedObjects.find(
      (change) => change.idOperation === 'Created' && isWanted(objectTypes[change.objectId] ?? ''),
    );
    if (created === undefined) {
      throw new Error(`Expected object was not created: ${JSON.stringify(objectTypes)}`);
    }
    return created.objectId;
  }

  it('lists coin-objects and address-balance separately and sweeps BOTH forms in one CLI invocation', async () => {
    const reader = createSuiGrpcReader(rpcUrl, { network: 'localnet' });
    const sender = signer.toSuiAddress();

    // 1. Publish committed sui/1 immutable, then create its Registry in a second transaction
    const publishTx = buildImmutablePublishTx(sender);
    publishTx.setGasBudget(2_000_000_000n);
    const packageId = await executeAndFindCreated(reader, publishTx, (type) => type === 'package');
    const registryId = await executeAndFindCreated(
      reader,
      buildCreateRegistryTx(sender, packageId),
      (type) => type === `${packageId}::deposit::Registry`,
    );

    // 2. Encode payment ID for fresh merchant destination
    const liveChainId = await reader.chainIdentifier();
    const networkRef = chainIdentifierToNetworkRef(liveChainId);
    const destAddr = Ed25519Keypair.generate().toSuiAddress();
    const idText = encodeId({
      family: FAMILY_CODES.sui,
      scheme: 1,
      networkRef,
      anchor: parseSuiAddress(registryId),
      destination: parseSuiAddress(destAddr),
      nonce: new Uint8Array(16).fill(0x51),
      terms: [],
    });

    // 3. `address` verifies anchor on chain and derives deposit
    const addrOut: string[] = [];
    const addrRes = await runRecoverCli(['address', idText, '--rpc', rpcUrl, '--json'], {
      stdout: (l) => { addrOut.push(l); },
      stderr: () => {},
    });
    expect(addrRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const depositAddr = (JSON.parse(addrOut.join('\n')) as { depositAddress: string }).depositAddress;

    // 4. Fund deposit with BOTH a Coin<SUI> object (2_000_000) AND an address balance (3_000_000)
    const coinAmount = 2_000_000n;
    const addrBalAmount = 3_000_000n;
    const fundTx = new Transaction();
    fundTx.setSender(sender);
    const [coinObj, coinForBal] = fundTx.splitCoins(fundTx.gas, [coinAmount, addrBalAmount]);
    fundTx.transferObjects([coinObj], depositAddr);
    fundTx.moveCall({
      target: '0x2::coin::send_funds',
      typeArguments: [SUI_NATIVE_COIN_TYPE],
      arguments: [coinForBal, fundTx.pure.address(depositAddr)],
    });
    const fundRes = await reader.client.signAndExecuteTransaction({
      signer,
      transaction: fundTx,
      include: { effects: true },
    });
    if (fundRes.$kind !== 'Transaction') {
      throw new Error(`Funding tx failed: ${JSON.stringify(fundRes)}`);
    }
    await reader.client.waitForTransaction({ digest: fundRes.Transaction.digest });

    // 5. `balances` lists coin-objects and address-balance separately!
    const balOut: string[] = [];
    const balRes = await runRecoverCli(['balances', idText, '--rpc', rpcUrl, '--json'], {
      stdout: (l) => { balOut.push(l); },
      stderr: () => {},
    });
    expect(balRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const balJson = JSON.parse(balOut.join('\n')) as {
      balances: Array<{ form?: string; amount: string }>;
    };
    const coinEntry = balJson.balances.find((b) => b.form === 'coin-objects');
    const addrEntry = balJson.balances.find((b) => b.form === 'address-balance');
    expect(coinEntry?.amount).toBe(coinAmount.toString(10));
    expect(addrEntry?.amount).toBe(addrBalAmount.toString(10));

    // 6. `sweep --print-unsigned` emits base64 PTB bytes
    const unsOut: string[] = [];
    const unsRes = await runRecoverCli(
      ['sweep', idText, '--rpc', rpcUrl, '--sender', sender, '--print-unsigned', '--json'],
      { stdout: (l) => { unsOut.push(l); }, stderr: () => {} },
    );
    expect(unsRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const unsJson = JSON.parse(unsOut.join('\n')) as { unsignedBase64: string[] };
    expect(unsJson.unsignedBase64.length).toBe(1);
    expect(Buffer.from(unsJson.unsignedBase64[0] ?? '', 'base64').length).toBeGreaterThan(20);

    // 7. Once the fullnode has pruned the publish transaction, a sweep without its history sends nothing
    await prunePublishTransaction(reader, packageId);
    const sweepArgs = ['sweep', idText, '--rpc', rpcUrl, '--key', 'env:SUI_KEY', '--yes', '--json'];
    const prunedRes = await runRecoverCli(sweepArgs, {
      stdout: () => {},
      stderr: () => {},
      env: { SUI_KEY: signer.getSecretKey() },
    });
    expect(prunedRes.exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect((await reader.getBalance(destAddr, SUI_NATIVE_COIN_TYPE)).totalBalance).toBe(0n);

    // 8. With --history-rpc, `sweep` runs with Bech32 `suiprivkey1...` via env: SUI_KEY
    const sweepOut: string[] = [];
    const sweepRes = await runRecoverCli([...sweepArgs, '--history-rpc', HISTORY_URL], {
      stdout: (l) => { sweepOut.push(l); },
      stderr: () => {},
      env: { SUI_KEY: signer.getSecretKey() },
    });
    expect(sweepRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);

    // 9. Verify destination received exact merchant shares for BOTH forms (99.5% of 2M + 99.5% of 3M = 4_975_000)
    const destBal = await reader.getBalance(destAddr, SUI_NATIVE_COIN_TYPE);
    expect(destBal.totalBalance).toBe(4_975_000n);
    const depBalAfter = await reader.getBalance(depositAddr, SUI_NATIVE_COIN_TYPE);
    expect(depBalAfter.totalBalance).toBe(0n);
    const treasuryBal = await reader.getBalance(schemeConstants().treasury, SUI_NATIVE_COIN_TYPE);
    expect(treasuryBal.addressBalance).toBe(25_000n);

    // 10. Running `sweep` again returns NOTHING_TO_SWEEP (exit 4)
    const againRes = await runRecoverCli(
      [...sweepArgs, '--history-rpc', HISTORY_URL],
      { stdout: () => {}, stderr: () => {}, env: { SUI_KEY: signer.getSecretKey() } },
    );
    expect(againRes.exitCode).toBe(RECOVER_EXIT_CODES.NOTHING_TO_SWEEP);
  }, 60_000);
});
