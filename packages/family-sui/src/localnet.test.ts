import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import {
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  decodeId,
  encodeId,
  type AssetRef,
  type DecodedId,
} from '@zkpay/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSuiGrpcReader } from './grpc.js';
import {
  SUI_NATIVE_COIN_TYPE,
  chainIdentifierToNetworkRef,
  parseSuiAddress,
  schemeConstants,
  suiAdapter,
  verifyPublishedSuiPackage,
} from './index.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';
import {
  buildCreateRegistryTx,
  buildImmutablePublishTx,
  buildSweep,
  simulateSweep,
  type SuiUnsignedSweepPayload,
} from './sweep.js';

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

const suiBin = findSuiBinary();
const requireSui = process.env['ZKPAY_REQUIRE_SUI'] === '1';

if (suiBin === null && requireSui) {
  throw new Error('ZKPAY_REQUIRE_SUI=1 was set, but Sui CLI was not found in PATH or SUI_BIN.');
}

describe.skipIf(suiBin === null)('@zkpay/family-sui local Sui 1.86.1 validator end-to-end (SDK-07)', () => {
  let tmpDir = '';
  let proc: ChildProcess | undefined;
  let rpcUrl = '';
  let signer: Ed25519Keypair;

  beforeAll(async () => {
    if (suiBin === null) return;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-sui-localnet-'));
    const port = 19_200 + Math.floor(Math.random() * 500);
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
      { stdio: ['ignore', 'ignore', 'ignore'] },
    );

    await waitForGrpcReady(rpcUrl);
  }, 60_000);

  afterAll(() => {
    proc?.kill('SIGTERM');
    if (tmpDir.length > 0) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  async function executeAndListCreated(
    reader: ReturnType<typeof createSuiGrpcReader>,
    transaction: Transaction,
    isWanted: (objectType: string) => boolean,
  ): Promise<readonly string[]> {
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
    return effects.changedObjects
      .filter(
        (change) =>
          change.idOperation === 'Created' && isWanted(objectTypes[change.objectId] ?? ''),
      )
      .map((change) => change.objectId);
  }

  async function executeAndFindCreated(
    ...args: Parameters<typeof executeAndListCreated>
  ): Promise<string> {
    const created = await executeAndListCreated(...args);
    const [objectId] = created;
    if (objectId === undefined || created.length > 1) {
      throw new Error(`Expected one created object, got ${JSON.stringify(created)}`);
    }
    return objectId;
  }

  function publishCommittedModule(tx: Transaction): TransactionObjectArgument {
    return tx.publish({
      modules: [...SUI_1_SCHEME.modulesBase64],
      dependencies: [...SUI_1_SCHEME.dependencies],
    });
  }

  function storeInBag(tx: Transaction, cap: TransactionObjectArgument): void {
    const bag = tx.moveCall({ target: '0x2::bag::new' });
    tx.moveCall({
      target: '0x2::bag::add',
      typeArguments: ['bool', '0x2::package::UpgradeCap'],
      arguments: [bag, tx.pure.bool(true), cap],
    });
    tx.transferObjects([bag], signer.toSuiAddress());
  }

  function makeId(networkRef: Uint8Array, registryId: string, destination: string): DecodedId {
    return decodeId(
      encodeId({
        family: FAMILY_CODES.sui,
        scheme: 1,
        networkRef,
        anchor: parseSuiAddress(registryId),
        destination: parseSuiAddress(destination),
        nonce: new Uint8Array(16).fill(0x77),
        terms: [],
      }),
    );
  }

  it.each<[string, (tx: Transaction) => void]>([
    [
      'transfers the UpgradeCap',
      (tx) => {
        tx.transferObjects([publishCommittedModule(tx)], signer.toSuiAddress());
      },
    ],
    [
      'stores the UpgradeCap in another object',
      (tx) => {
        storeInBag(tx, publishCommittedModule(tx));
      },
    ],
    [
      'publishes two packages and makes one immutable',
      (tx) => {
        const cap = publishCommittedModule(tx);
        storeInBag(tx, publishCommittedModule(tx));
        tx.moveCall({ target: '0x2::package::make_immutable', arguments: [cap] });
      },
    ],
  ])('refuses the anchor when the publish transaction %s', async (_case, addCommands) => {
    const reader = createSuiGrpcReader(rpcUrl, { network: 'localnet' });
    const sender = signer.toSuiAddress();
    const networkRef = chainIdentifierToNetworkRef(await reader.chainIdentifier());
    const publishTx = new Transaction();
    publishTx.setSender(sender);
    addCommands(publishTx);

    const packageIds = await executeAndListCreated(reader, publishTx, (type) => type === 'package');

    expect(packageIds).not.toHaveLength(0);
    for (const packageId of packageIds) {
      const registryId = await executeAndFindCreated(
        reader,
        buildCreateRegistryTx(sender, packageId),
        (type) => type === `${packageId}::deposit::Registry`,
      );
      expect(
        await suiAdapter.checkAnchor(makeId(networkRef, registryId, sender), { reader }),
      ).toEqual({ status: 'unsupported', reason: 'not-immutable' });
    }
  }, 60_000);

  it('publishes immutable sui/1, creates its Registry, verifies anchor & 1-byte tamper, refuses another treasury, checks destinations, sweeps coins + address balance, and no-ops on dust', async () => {
    const reader = createSuiGrpcReader(rpcUrl, { network: 'localnet' });
    const sender = signer.toSuiAddress();

    // 1. Immutable publish, then the Registry in its own transaction
    const publishTx = buildImmutablePublishTx(sender);
    publishTx.setGasBudget(2_000_000_000n);
    const packageId = await executeAndFindCreated(reader, publishTx, (type) => type === 'package');
    const isRegistry = (type: string): boolean => type === `${packageId}::deposit::Registry`;
    const registryId = await executeAndFindCreated(
      reader,
      buildCreateRegistryTx(sender, packageId),
      isRegistry,
    );

    // 2. Verify checkAnchor against the REAL published package on localnet
    const liveChainId = await reader.chainIdentifier();
    const networkRef = chainIdentifierToNetworkRef(liveChainId);
    // Note: 0xd is Sui's system DisplayRegistry object (correctly refused by checkDestination!), so use a fresh keypair address
    const destAddr = Ed25519Keypair.generate().toSuiAddress();
    const id = makeId(networkRef, registryId, destAddr);

    const anchorCheck = await suiAdapter.checkAnchor(id, { reader });
    if (anchorCheck.status !== 'verified') {
      const regObj = await reader.getObject(registryId);
      const pkg = await reader.getPackage(packageId);
      throw new Error(
        `checkAnchor failed: ${JSON.stringify(anchorCheck)} regObj=${JSON.stringify(regObj)} pkgKeys=${JSON.stringify(pkg ? Object.keys(pkg.modules) : null)} immutable=${String(pkg?.immutable)}`,
      );
    }
    expect(anchorCheck.status).toBe('verified');
    expect(anchorCheck.anchor.constants['packageId']).toBe(packageId);

    const otherTreasuryTx = new Transaction();
    otherTreasuryTx.setSender(sender);
    otherTreasuryTx.moveCall({
      target: `${packageId}::deposit::create_registry`,
      arguments: [otherTreasuryTx.pure.address(sender)],
    });
    const otherRegistryId = await executeAndFindCreated(reader, otherTreasuryTx, isRegistry);
    expect(await suiAdapter.checkAnchor(makeId(networkRef, otherRegistryId, destAddr), { reader })).toEqual({
      status: 'unsupported',
      reason: 'anchor-mismatch',
    });

    // 3. Flip 1 byte in real fetched on-chain module -> must fail with code-mismatch
    const livePkg = await reader.getPackage(packageId);
    expect(livePkg).not.toBeNull();
    if (livePkg === null) return;
    const origMod = livePkg.modules['deposit'];
    expect(origMod).toBeDefined();
    if (origMod === undefined) return;
    const mutated = origMod.slice();
    mutated[mutated.length - 8] = (mutated[mutated.length - 8] ?? 0) ^ 0x01;
    expect(
      verifyPublishedSuiPackage({
        packageId: livePkg.packageId,
        modules: { deposit: mutated },
        immutable: livePkg.immutable,
      }),
    ).toEqual({ ok: false, reason: 'code-mismatch' });

    // 4. checkDestination: fresh address accepted, existing Registry object refused
    expect(
      await suiAdapter.checkDestination(parseSuiAddress(destAddr), networkRef, reader),
    ).toEqual({ status: 'accepted' });
    expect(
      await suiAdapter.checkDestination(parseSuiAddress(registryId), networkRef, reader),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.sui.isObject });

    // 5. Fund derived deposit with Coin<SUI> objects (6,000 + 4,001 = 10,001) AND address balance (20,001)
    const deposit = await suiAdapter.deriveDeposit(id, anchorCheck.anchor);
    const fundTx = new Transaction();
    fundTx.setSender(sender);
    fundTx.setGasBudget(200_000_000n);
    const [c1, c2, cBal] = fundTx.splitCoins(fundTx.gas, [6_000n, 4_001n, 20_001n]);
    fundTx.transferObjects([c1, c2], deposit.address);
    const bal = fundTx.moveCall({
      target: '0x2::coin::into_balance',
      typeArguments: [SUI_NATIVE_COIN_TYPE],
      arguments: [cBal],
    });
    fundTx.moveCall({
      target: '0x2::balance::send_funds',
      typeArguments: [SUI_NATIVE_COIN_TYPE],
      arguments: [bal, fundTx.pure.address(deposit.address)],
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

    // Wait briefly for checkpoint settlement of SIP-58 address balance
    let split = await reader.getBalance(deposit.address, SUI_NATIVE_COIN_TYPE);
    for (let i = 0; i < 20 && split.addressBalance < 20_001n; i += 1) {
      await new Promise((r) => setTimeout(r, 300));
      split = await reader.getBalance(deposit.address, SUI_NATIVE_COIN_TYPE);
    }

    const suiAsset: AssetRef = { caip19: 'sui:localnet/slip44:784', raw: null, decimals: 9 };
    const balances = await suiAdapter.readBalances(deposit, [suiAsset], reader);
    expect(balances).toEqual([
      { asset: suiAsset, amount: 10_001n, form: 'coin-objects' },
      { asset: suiAsset, amount: 20_001n, form: 'address-balance' },
    ]);

    // 6. Build, simulate, and execute the ./sweep PTB (both sweep_coins + root-reading sweep_balance)
    const unsigned = await buildSweep(id, anchorCheck.anchor, [suiAsset], {
      sender,
      reader,
      feeLimits: { gasBudget: 200_000_000n },
    });
    const payload = unsigned.payload as SuiUnsignedSweepPayload;
    expect(payload.sweepCoinsCalls).toBe(1);
    expect(payload.sweepBalanceCalls).toBe(1);
    expect(unsigned.summary.assets[0]).toEqual({
      asset: suiAsset,
      amount: 30_002n,
      merchant: 9_950n + 19_900n,
      fee: 51n + 101n,
    });

    const sim = await simulateSweep(unsigned, reader.client);
    expect(sim).toEqual({ ok: true });

    const sweepRes = await reader.client.signAndExecuteTransaction({
      signer,
      transaction: payload.transaction,
      include: { effects: true, events: true },
    });
    if (sweepRes.$kind !== 'Transaction') {
      throw new Error(`Sweep tx failed: ${JSON.stringify(sweepRes)}`);
    }
    await reader.client.waitForTransaction({ digest: sweepRes.Transaction.digest });

    // DEST receives Coin<SUI> objects (9,950 + 19,900); the treasury's address balance receives 51 + 101
    expect(await reader.getBalance(destAddr, SUI_NATIVE_COIN_TYPE)).toEqual({
      totalBalance: 29_850n,
      coinObjectsBalance: 29_850n,
      addressBalance: 0n,
    });
    expect(await reader.getBalance(schemeConstants().treasury, SUI_NATIVE_COIN_TYPE)).toEqual({
      totalBalance: 152n,
      coinObjectsBalance: 0n,
      addressBalance: 152n,
    });

    // 7. 1-unit dust clean no-op (D-166): send 1 MIST address balance, run sweep_balance -> succeeds with 0 events
    const dustTx = new Transaction();
    dustTx.setSender(sender);
    dustTx.setGasBudget(100_000_000n);
    const [dustCoin] = dustTx.splitCoins(dustTx.gas, [1n]);
    const dustBal = dustTx.moveCall({
      target: '0x2::coin::into_balance',
      typeArguments: [SUI_NATIVE_COIN_TYPE],
      arguments: [dustCoin],
    });
    dustTx.moveCall({
      target: '0x2::balance::send_funds',
      typeArguments: [SUI_NATIVE_COIN_TYPE],
      arguments: [dustBal, dustTx.pure.address(deposit.address)],
    });
    const dustFundRes = await reader.client.signAndExecuteTransaction({
      signer,
      transaction: dustTx,
      include: { effects: true },
    });
    if (dustFundRes.$kind !== 'Transaction') throw new Error('dust funding failed');
    await reader.client.waitForTransaction({ digest: dustFundRes.Transaction.digest });

    const dustSweep = await buildSweep(id, anchorCheck.anchor, [suiAsset], {
      sender,
      addressBalancesByAsset: { [suiAsset.caip19]: 1n },
      includeEmptyBalanceCall: true,
      feeLimits: { gasBudget: 100_000_000n },
    });
    const dustSweepRes = await reader.client.signAndExecuteTransaction({
      signer,
      transaction: (dustSweep.payload as SuiUnsignedSweepPayload).transaction,
      include: { effects: true, events: true },
    });
    expect(dustSweepRes.$kind).toBe('Transaction');
    if (dustSweepRes.$kind === 'Transaction') {
      expect(dustSweepRes.Transaction.events.length).toBe(0);
    }
  }, 90_000);
});
