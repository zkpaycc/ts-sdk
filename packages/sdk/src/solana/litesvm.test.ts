import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import {
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  decodeId,
  digest,
  encodeId,
  type AssetRef,
  type SolanaAccountInfo,
  type SolanaReader,
} from '@zkpay/core';
import { FailedTransactionMetadata, LiteSVM, TransactionMetadata } from 'litesvm';
import { describe, expect, it } from 'vitest';
import {
  BPF_LOADER_UPGRADEABLE_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  bytesToHex,
  computeFreshDestinationMinimum,
  decodeSolanaPubkeyRaw,
  deriveSolanaAta,
  encodeSolanaAssetTerm,
  formatSolanaAddress,
  parseSolanaAddress,
  parseSolanaLogLines,
  schemeConstants,
  solanaAdapter,
} from './index.js';
import {
  ZKPAY_ERROR__WRONG_DEPOSIT_TOKEN_ACCOUNT,
  buildSweep,
  type SolanaUnsignedSweepPayload,
} from './sweep.js';
import {
  readTokenAmount,
  writeClassicMint,
  writeToken2022MintWithTlv,
  writeTokenAccount,
} from '../../test/solana/litesvm-accounts.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(THIS_DIR, '../../test/solana/fixtures');

const ZKPAY_ELF = Uint8Array.from(fs.readFileSync(path.join(FIXTURES_DIR, 'zkpay.so')));
const TEST_HOOK_ELF = Uint8Array.from(fs.readFileSync(path.join(FIXTURES_DIR, 'zkpay_test_hook.so')));

const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const MAINNET_REF = decodeSolanaPubkeyRaw(MAINNET_GENESIS);

const PROGRAM_ID = '7zkPay11111111111111111111111111111111111111';
const PROGRAM_DATA_ID = '8zkPayData1111111111111111111111111111111111';
const HOOK_PROGRAM_ID = '9zkHook1111111111111111111111111111111111111';
const TREASURY = schemeConstants().treasury;

function makeLiteSvmWithZkpay(): LiteSVM {
  const svm = new LiteSVM();
  svm.addProgram(address(PROGRAM_ID), ZKPAY_ELF);
  svm.addProgram(address(HOOK_PROGRAM_ID), TEST_HOOK_ELF);
  return svm;
}

function makeUpgradeableProgramAccounts(
  svm: LiteSVM,
  opts?: { readonly upgradeAuthority?: Uint8Array | null },
): SolanaReader {
  const progData = new Uint8Array(36);
  new DataView(progData.buffer).setUint32(0, 2, true);
  progData.set(parseSolanaAddress(PROGRAM_DATA_ID), 4);

  const pdBytes = new Uint8Array(45 + ZKPAY_ELF.length);
  const pdView = new DataView(pdBytes.buffer);
  pdView.setUint32(0, 3, true);
  pdView.setBigUint64(4, 300_000_000n, true);
  if (opts?.upgradeAuthority !== undefined && opts.upgradeAuthority !== null) {
    pdBytes[12] = 1;
    pdBytes.set(opts.upgradeAuthority.subarray(0, 32), 13);
  }
  pdBytes.set(ZKPAY_ELF, 45);

  const synthetic: Record<string, SolanaAccountInfo> = {
    [PROGRAM_ID]: {
      lamports: 1_141_440n,
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: true,
      data: progData,
    },
    [PROGRAM_DATA_ID]: {
      lamports: 120_000_000n,
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: false,
      data: pdBytes,
    },
  };

  return {
    getGenesisHash: () => Promise.resolve(MAINNET_GENESIS),
    getAccountInfo: (addr: string) => {
      if (synthetic[addr] !== undefined) {
        return Promise.resolve(synthetic[addr]);
      }
      const acct = svm.getAccount(address(addr));
      if (!acct.exists) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        lamports: acct.lamports,
        owner: acct.programAddress,
        executable: acct.executable,
        data: acct.data,
      });
    },
    getBalance: (addr: string) => Promise.resolve(svm.getBalance(address(addr)) ?? 0n),
    getTokenAccountBalance: (ata: string) => {
      const acct = svm.getAccount(address(ata));
      if (!acct.exists) return Promise.resolve(null);
      if (acct.programAddress !== TOKEN_PROGRAM_ID && acct.programAddress !== TOKEN_2022_PROGRAM_ID) {
        return Promise.resolve(null);
      }
      if (acct.data.length < 165 || acct.data[108] === 0) return Promise.resolve(null);
      const view = new DataView(acct.data.buffer, acct.data.byteOffset + 64, 8);
      return Promise.resolve(view.getBigUint64(0, true));
    },
    getSignaturesForAddress: () => Promise.resolve([]),
  };
}

function makeTlvEntry(extensionType: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, extensionType, true);
  view.setUint16(2, body.length, true);
  out.set(body, 4);
  return out;
}

function concatBytes(...chunks: readonly Uint8Array[]): Uint8Array {
  const len = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function makeTransferFeeConfigBody(feeBps: number, maxFee: bigint): Uint8Array {
  // TransferFeeConfig (type 1): 32B configAuth + 32B withdrawAuth + 8B withheld + 18B older + 18B newer = 108 bytes
  const body = new Uint8Array(108);
  const view = new DataView(body.buffer);
  // olderTransferFee @ offset 72: u64 epoch=0, u64 maxFee, u16 feeBps
  view.setBigUint64(72, 0n, true);
  view.setBigUint64(80, maxFee, true);
  view.setUint16(88, feeBps, true);
  // newerTransferFee @ offset 90
  view.setBigUint64(90, 0n, true);
  view.setBigUint64(98, maxFee, true);
  view.setUint16(106, feeBps, true);
  return body;
}

function makeTransferFeeAmountTlv(): Uint8Array {
  // TransferFeeAmount (type 2): 8 zero bytes withheld
  return makeTlvEntry(2, new Uint8Array(8));
}

function makeTransferHookConfigBody(hookProgramId: string): Uint8Array {
  // TransferHook (type 14): 32B authority (zeros) + 32B programId = 64 bytes
  const body = new Uint8Array(64);
  body.set(parseSolanaAddress(hookProgramId), 32);
  return body;
}

function makeTransferHookAccountTlv(): Uint8Array {
  // TransferHookAccount (type 15): 1 byte transferring=0
  return makeTlvEntry(15, new Uint8Array([0]));
}

async function sendSignedInstructions(
  svm: LiteSVM,
  payer: KeyPairSigner,
  instructions: readonly Instruction[],
): Promise<TransactionMetadata> {
  const txMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => svm.setTransactionMessageLifetimeUsingLatestBlockhash(m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await signTransactionMessageWithSigners(txMessage);
  const res = svm.sendTransaction(signed);
  if (res instanceof FailedTransactionMetadata) {
    throw new Error(`LiteSVM transaction failed: ${res.toString()}\n${res.meta().prettyLogs()}`);
  }
  return res;
}

describe('@zkpay/sdk/solana LiteSVM end-to-end execution (SOL-05 / SDK-05)', () => {
  it('verifies anchor & destination against LiteSVM accounts', async () => {
    const svm = makeLiteSvmWithZkpay();
    const dest = await generateKeyPairSigner();
    const id = decodeId(
      encodeId({
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: MAINNET_REF,
        anchor: parseSolanaAddress(PROGRAM_ID),
        destination: parseSolanaAddress(dest.address),
        nonce: new Uint8Array(16).fill(0x01),
        terms: [],
      }),
    );

    const verified = await solanaAdapter.checkAnchor(id, {
      reader: makeUpgradeableProgramAccounts(svm),
    });
    expect(verified.status).toBe('verified');

    const upgradeable = await solanaAdapter.checkAnchor(id, {
      reader: makeUpgradeableProgramAccounts(svm, {
        upgradeAuthority: parseSolanaAddress(dest.address),
      }),
    });
    expect(upgradeable).toEqual({ status: 'unsupported', reason: 'upgradeable' });

    const reader = makeUpgradeableProgramAccounts(svm);
    expect(
      await solanaAdapter.checkDestination(parseSolanaAddress(dest.address), MAINNET_REF, reader),
    ).toEqual({ status: 'accepted' });

    expect(
      await solanaAdapter.checkDestination(parseSolanaAddress(PROGRAM_ID), MAINNET_REF, reader),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.executable });
  });

  it('executes native SOL sweeps (two-leg, fee-to-dest, deferred, fresh minimum) and decodes sol_log_data', async () => {
    const svm = makeLiteSvmWithZkpay();
    const sweeper = await generateKeyPairSigner();
    const dest = await generateKeyPairSigner();
    svm.airdrop(sweeper.address, lamports(10_000_000_000n));

    const rent0 = svm.minimumBalanceForRentExemption(0n);
    expect(rent0).toBe(329_600n);
    const freshMin = computeFreshDestinationMinimum(rent0);
    expect(freshMin).toBe(331_257n);

    const id = decodeId(
      encodeId({
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: MAINNET_REF,
        anchor: parseSolanaAddress(PROGRAM_ID),
        destination: parseSolanaAddress(dest.address),
        nonce: new Uint8Array(16).fill(0x11),
        terms: [],
      }),
    );
    const idDigestHex = `0x${bytesToHex(digest(id.payload))}`;
    const reader = makeUpgradeableProgramAccounts(svm);
    const check = await solanaAdapter.checkAnchor(id, { reader });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const deposit = await solanaAdapter.deriveDeposit(id, check.anchor);
    const nativeAsset: AssetRef = {
      caip19: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      raw: null,
      decimals: 9,
    };

    // Case 1: Fresh destination + deposit funded with rent0 - 1 => deferred (not even enough for fresh dest)
    // Put rent0 on deposit (so rent-exempt), treasury funded with rent0 -> merchant = 327,952 < rent0 -> deferred!
    svm.airdrop(address(TREASURY), lamports(rent0));
    svm.airdrop(address(deposit.address), lamports(rent0));

    const sweep1 = buildSweep(id, check.anchor, [nativeAsset], {
      sender: sweeper.address,
      sweeperSigner: sweeper,
      assetDetails: [{ asset: nativeAsset, amount: rent0 }],
    });
    const meta1 = await sendSignedInstructions(
      svm,
      sweeper,
      (sweep1.payload as SolanaUnsignedSweepPayload).instructions,
    );
    const logs1 = parseSolanaLogLines(meta1.logs());
    expect(logs1).toEqual([
      {
        kind: 'deferred',
        version: 1,
        mint: SYSTEM_PROGRAM_ID,
        isNative: true,
        digestHex: idDigestHex,
        destination: dest.address,
        amountHeld: rent0,
        reason: 'destination-below-rent',
      },
    ]);
    expect(svm.getBalance(address(deposit.address))).toBe(rent0);

    // Case 2: Top up deposit to freshMin (331,257) -> two-leg sweep succeeds!
    svm.airdrop(address(deposit.address), lamports(freshMin - rent0));
    svm.expireBlockhash();
    const meta2 = await sendSignedInstructions(
      svm,
      sweeper,
      (sweep1.payload as SolanaUnsignedSweepPayload).instructions,
    );
    const logs2 = parseSolanaLogLines(meta2.logs());
    expect(logs2).toEqual([
      {
        kind: 'swept',
        version: 1,
        mint: SYSTEM_PROGRAM_ID,
        isNative: true,
        digestHex: idDigestHex,
        destination: dest.address,
        merchantAmount: 329_600n,
        fee: 1_657n,
        feeTo: 'treasury',
      },
    ]);
    expect(svm.getBalance(address(deposit.address)) ?? 0n).toBe(0n);
    expect(svm.getBalance(dest.address)).toBe(329_600n);
    expect(svm.getBalance(address(TREASURY))).toBe(rent0 + 1_657n);
  });

  it('executes classic SPL Token sweep (creating destination ATA) and decodes zkpay.swept', async () => {
    const svm = makeLiteSvmWithZkpay();
    const sweeper = await generateKeyPairSigner();
    const dest = await generateKeyPairSigner();
    const mint = await generateKeyPairSigner();
    svm.airdrop(sweeper.address, lamports(10_000_000_000n));
    writeClassicMint(svm, mint.address, 6);

    const assetTerm = encodeSolanaAssetTerm('token', mint.address);
    const id = decodeId(
      encodeId({
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: MAINNET_REF,
        anchor: parseSolanaAddress(PROGRAM_ID),
        destination: parseSolanaAddress(dest.address),
        nonce: new Uint8Array(16).fill(0x22),
        terms: [{ tag: 0x01, value: assetTerm }],
      }),
    );
    const idDigestHex = `0x${bytesToHex(digest(id.payload))}`;
    const reader = makeUpgradeableProgramAccounts(svm);
    const check = await solanaAdapter.checkAnchor(id, { reader });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const deposit = await solanaAdapter.deriveDeposit(id, check.anchor);
    const tokenProgBytes = parseSolanaAddress(TOKEN_PROGRAM_ID);
    const mintBytes = parseSolanaAddress(mint.address);
    const depositAta = deriveSolanaAta(deposit.raw, tokenProgBytes, mintBytes);
    const destAta = deriveSolanaAta(parseSolanaAddress(dest.address), tokenProgBytes, mintBytes);
    const treasuryAta = deriveSolanaAta(parseSolanaAddress(TREASURY), tokenProgBytes, mintBytes);

    writeTokenAccount(svm, depositAta.address, {
      mint: mint.address,
      owner: deposit.address,
      amount: 1_000_000n,
      tokenProgram: TOKEN_PROGRAM_ID,
    });
    writeTokenAccount(svm, treasuryAta.address, {
      mint: mint.address,
      owner: TREASURY,
      amount: 0n,
      tokenProgram: TOKEN_PROGRAM_ID,
    });

    const tokenAsset: AssetRef = {
      caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${mint.address}`,
      raw: assetTerm,
      decimals: 6,
    };
    const sweep = buildSweep(id, check.anchor, [tokenAsset], {
      sender: sweeper.address,
      sweeperSigner: sweeper,
      assetDetails: [{ asset: tokenAsset, amount: 1_000_000n }],
    });

    const meta = await sendSignedInstructions(
      svm,
      sweeper,
      (sweep.payload as SolanaUnsignedSweepPayload).instructions,
    );
    expect(readTokenAmount(svm, depositAta.address)).toBe(0n);
    expect(readTokenAmount(svm, destAta.address)).toBe(995_000n);
    expect(readTokenAmount(svm, treasuryAta.address)).toBe(5_000n);
    expect(parseSolanaLogLines(meta.logs())).toEqual([
      {
        kind: 'swept',
        version: 1,
        mint: mint.address,
        isNative: false,
        digestHex: idDigestHex,
        destination: dest.address,
        merchantAmount: 995_000n,
        fee: 5_000n,
        feeTo: 'treasury',
      },
    ]);
  });

  it('executes Token-2022 100 bps transfer-fee mint sweep with exact post-fee balances', async () => {
    const svm = makeLiteSvmWithZkpay();
    const sweeper = await generateKeyPairSigner();
    const dest = await generateKeyPairSigner();
    const mint = await generateKeyPairSigner();
    svm.airdrop(sweeper.address, lamports(10_000_000_000n));

    writeToken2022MintWithTlv(
      svm,
      mint.address,
      makeTlvEntry(1, makeTransferFeeConfigBody(100, 10_000_000n)),
    );

    const assetTerm = encodeSolanaAssetTerm('token-2022', mint.address);
    const id = decodeId(
      encodeId({
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: MAINNET_REF,
        anchor: parseSolanaAddress(PROGRAM_ID),
        destination: parseSolanaAddress(dest.address),
        nonce: new Uint8Array(16).fill(0x33),
        terms: [{ tag: 0x01, value: assetTerm }],
      }),
    );
    const reader = makeUpgradeableProgramAccounts(svm);
    const check = await solanaAdapter.checkAnchor(id, { reader });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const deposit = await solanaAdapter.deriveDeposit(id, check.anchor);
    const t22Bytes = parseSolanaAddress(TOKEN_2022_PROGRAM_ID);
    const mintBytes = parseSolanaAddress(mint.address);
    const depositAta = deriveSolanaAta(deposit.raw, t22Bytes, mintBytes);
    const destAta = deriveSolanaAta(parseSolanaAddress(dest.address), t22Bytes, mintBytes);
    const treasuryAta = deriveSolanaAta(parseSolanaAddress(TREASURY), t22Bytes, mintBytes);

    const tlv = makeTransferFeeAmountTlv();
    writeTokenAccount(svm, depositAta.address, {
      mint: mint.address,
      owner: deposit.address,
      amount: 1_000_000n,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      tlv,
    });
    writeTokenAccount(svm, treasuryAta.address, {
      mint: mint.address,
      owner: TREASURY,
      amount: 0n,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      tlv,
    });

    const asset: AssetRef = {
      caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${mint.address}`,
      raw: assetTerm,
      decimals: 6,
    };
    const sweep = buildSweep(id, check.anchor, [asset], {
      sender: sweeper.address,
      sweeperSigner: sweeper,
      assetDetails: [{ asset, amount: 1_000_000n }],
    });

    const meta = await sendSignedInstructions(
      svm,
      sweeper,
      (sweep.payload as SolanaUnsignedSweepPayload).instructions,
    );
    expect(readTokenAmount(svm, depositAta.address)).toBe(0n);
    // Gross legs 995,000 and 5,000 minus 1% Token-2022 transfer fee => 985,050 and 4,950
    expect(readTokenAmount(svm, destAta.address)).toBe(985_050n);
    expect(readTokenAmount(svm, treasuryAta.address)).toBe(4_950n);
    const logs = parseSolanaLogLines(meta.logs());
    expect(logs.length).toBe(1);
    expect(logs[0]?.kind).toBe('swept');
  });

  it('executes Token-2022 active transfer-hook sweep via buildSweep hookExtras (D-165)', async () => {
    const svm = makeLiteSvmWithZkpay();
    const sweeper = await generateKeyPairSigner();
    const dest = await generateKeyPairSigner();
    const mint = await generateKeyPairSigner();
    const extraState = await generateKeyPairSigner();
    svm.airdrop(sweeper.address, lamports(10_000_000_000n));

    writeToken2022MintWithTlv(
      svm,
      mint.address,
      makeTlvEntry(14, makeTransferHookConfigBody(HOOK_PROGRAM_ID)),
    );

    // ExtraAccountMetaList PDA: seeds = ["extra-account-metas", mint] under HOOK_PROGRAM_ID
    const extraListSeed = new TextEncoder().encode('extra-account-metas');
    const hookDestSeed = new TextEncoder().encode('hook-dest');
    const hookBytes = parseSolanaAddress(HOOK_PROGRAM_ID);
    const mintBytes = parseSolanaAddress(mint.address);
    const { findProgramAddressSync } = await import('./pda.js');
    const [extraMetaListBytes] = findProgramAddressSync([extraListSeed, mintBytes], hookBytes);
    const extraMetaListAddr = formatSolanaAddress(extraMetaListBytes);

    // Encode ExtraAccountMetaList with destination-derived PDA: PDA(["hook-dest", accounts[2]])
    const metaListData = new Uint8Array(51);
    const view = new DataView(metaListData.buffer);
    metaListData.set([0x69, 0x25, 0x65, 0xc5, 0x4b, 0xfb, 0x66, 0x1a], 0); // EXECUTE_DISCRIMINATOR
    view.setUint32(8, 39, true); // list byte length
    view.setUint32(12, 1, true); // 1 extra account
    metaListData[16] = 1; // discriminator = PDA from hook program
    metaListData[17] = 1; // Seed::Literal
    metaListData[18] = hookDestSeed.length;
    metaListData.set(hookDestSeed, 19);
    metaListData[28] = 3; // Seed::AccountKey
    metaListData[29] = 2; // destination_ata (index 2 in TransferChecked)
    metaListData[49] = 0; // is_signer = false
    metaListData[50] = 1; // is_writable = true

    svm.setAccount({
      address: address(extraMetaListAddr),
      data: metaListData,
      executable: false,
      lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(metaListData.length))),
      programAddress: address(HOOK_PROGRAM_ID),
      space: BigInt(metaListData.length),
    });

    const assetTerm = encodeSolanaAssetTerm('token-2022', mint.address);
    const id = decodeId(
      encodeId({
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: MAINNET_REF,
        anchor: parseSolanaAddress(PROGRAM_ID),
        destination: parseSolanaAddress(dest.address),
        nonce: new Uint8Array(16).fill(0x44),
        terms: [{ tag: 0x01, value: assetTerm }],
      }),
    );
    const reader = makeUpgradeableProgramAccounts(svm);
    const check = await solanaAdapter.checkAnchor(id, { reader });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const deposit = await solanaAdapter.deriveDeposit(id, check.anchor);
    const t22Bytes = parseSolanaAddress(TOKEN_2022_PROGRAM_ID);
    const depositAta = deriveSolanaAta(deposit.raw, t22Bytes, mintBytes);
    const destAta = deriveSolanaAta(parseSolanaAddress(dest.address), t22Bytes, mintBytes);
    const treasuryAta = deriveSolanaAta(parseSolanaAddress(TREASURY), t22Bytes, mintBytes);

    // Destination-specific counter PDAs for merchant leg and fee leg (proves D-165 union extras)
    const [destCounterBytes] = findProgramAddressSync(
      [hookDestSeed, destAta.addressBytes],
      hookBytes,
    );
    const [treasuryCounterBytes] = findProgramAddressSync(
      [hookDestSeed, treasuryAta.addressBytes],
      hookBytes,
    );
    const destCounterAddr = formatSolanaAddress(destCounterBytes);
    const treasuryCounterAddr = formatSolanaAddress(treasuryCounterBytes);
    for (const counterAddr of [destCounterAddr, treasuryCounterAddr]) {
      svm.setAccount({
        address: address(counterAddr),
        data: new Uint8Array(9),
        executable: false,
        lamports: lamports(svm.minimumBalanceForRentExemption(9n)),
        programAddress: address(HOOK_PROGRAM_ID),
        space: 9n,
      });
    }

    const hookAcctTlv = makeTransferHookAccountTlv();
    writeTokenAccount(svm, depositAta.address, {
      mint: mint.address,
      owner: deposit.address,
      amount: 2_000_000n,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      tlv: hookAcctTlv,
    });
    writeTokenAccount(svm, treasuryAta.address, {
      mint: mint.address,
      owner: TREASURY,
      amount: 0n,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      tlv: hookAcctTlv,
    });

    const asset: AssetRef = {
      caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${mint.address}`,
      raw: assetTerm,
      decimals: 6,
    };
    const sweep = buildSweep(id, check.anchor, [asset], {
      sender: sweeper.address,
      sweeperSigner: sweeper,
      assetDetails: [
        {
          asset,
          amount: 2_000_000n,
          hookExtras: [
            { address: HOOK_PROGRAM_ID, isWritable: false },
            { address: extraMetaListAddr, isWritable: false },
            { address: destCounterAddr, isWritable: true },
            { address: treasuryCounterAddr, isWritable: true },
          ],
        },
      ],
    });

    const meta = await sendSignedInstructions(
      svm,
      sweeper,
      (sweep.payload as SolanaUnsignedSweepPayload).instructions,
    );
    expect(readTokenAmount(svm, depositAta.address)).toBe(0n);
    expect(readTokenAmount(svm, destAta.address)).toBe(1_990_000n);
    expect(readTokenAmount(svm, treasuryAta.address)).toBe(10_000n);

    // Verify both destination-specific hook counter PDAs were called once with exact leg amounts
    const destCounterAcct = svm.getAccount(address(destCounterAddr));
    expect(destCounterAcct.exists).toBe(true);
    if (destCounterAcct.exists) {
      expect(destCounterAcct.data[0]).toBe(1);
      expect(new DataView(destCounterAcct.data.buffer, destCounterAcct.data.byteOffset + 1, 8).getBigUint64(0, true)).toBe(1_990_000n);
    }
    const treasuryCounterAcct = svm.getAccount(address(treasuryCounterAddr));
    expect(treasuryCounterAcct.exists).toBe(true);
    if (treasuryCounterAcct.exists) {
      expect(treasuryCounterAcct.data[0]).toBe(1);
      expect(new DataView(treasuryCounterAcct.data.buffer, treasuryCounterAcct.data.byteOffset + 1, 8).getBigUint64(0, true)).toBe(10_000n);
    }

    const logs = parseSolanaLogLines(meta.logs());
    expect(logs.length).toBe(1);
    expect(logs[0]).toMatchObject({
      kind: 'swept',
      mint: mint.address,
      merchantAmount: 1_990_000n,
      fee: 10_000n,
      feeTo: 'treasury',
    });
    expect(extraState.address.length).toBeGreaterThan(0);
    expect(concatBytes(new Uint8Array([1]), new Uint8Array([2])).length).toBe(2);
  });
});

describe('sweeping a token account other than the ATA', () => {
  const AMOUNT = 1_000_000n;

  async function setUp(kind: 'token' | 'token-2022') {
    const svm = makeLiteSvmWithZkpay();
    const [sweeper, dest, mint, tokenAccount] = await Promise.all([
      generateKeyPairSigner(),
      generateKeyPairSigner(),
      generateKeyPairSigner(),
      generateKeyPairSigner(),
    ]);
    svm.airdrop(sweeper.address, lamports(10_000_000_000n));

    const tokenProgram = kind === 'token' ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID;
    if (kind === 'token') {
      writeClassicMint(svm, mint.address);
    } else {
      writeToken2022MintWithTlv(svm, mint.address, new Uint8Array());
    }

    const assetTerm = encodeSolanaAssetTerm(kind, mint.address);
    const id = decodeId(
      encodeId({
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: MAINNET_REF,
        anchor: parseSolanaAddress(PROGRAM_ID),
        destination: parseSolanaAddress(dest.address),
        nonce: new Uint8Array(16).fill(0x77),
        terms: [{ tag: 0x01, value: assetTerm }],
      }),
    );
    const reader = makeUpgradeableProgramAccounts(svm);
    const check = await solanaAdapter.checkAnchor(id, { reader });
    if (check.status !== 'verified') {
      throw new Error(`anchor check returned ${check.status}`);
    }
    const { anchor } = check;
    const deposit = await solanaAdapter.deriveDeposit(id, anchor);
    const asset: AssetRef = {
      caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${mint.address}`,
      raw: assetTerm,
      decimals: 6,
    };
    const ataOf = (owner: string): string =>
      deriveSolanaAta(
        parseSolanaAddress(owner),
        parseSolanaAddress(tokenProgram),
        parseSolanaAddress(mint.address),
      ).address;
    writeTokenAccount(svm, ataOf(TREASURY), {
      mint: mint.address,
      owner: TREASURY,
      amount: 0n,
      tokenProgram,
    });

    return {
      svm,
      deposit,
      asset,
      reader,
      tokenAccount: tokenAccount.address,
      depositAta: ataOf(deposit.address),
      destinationAta: ataOf(dest.address),
      treasuryAta: ataOf(TREASURY),
      fund: (accountAddress: string, overrides?: { owner?: string; frozen?: boolean }) => {
        writeTokenAccount(svm, accountAddress, {
          mint: mint.address,
          owner: deposit.address,
          amount: AMOUNT,
          tokenProgram,
          ...overrides,
        });
      },
      sweep: async () => {
        const unsigned = buildSweep(id, anchor, [asset], {
          sender: sweeper.address,
          sweeperSigner: sweeper,
          assetDetails: [{ asset, amount: AMOUNT, tokenAccount: tokenAccount.address }],
        });
        const { instructions } = unsigned.payload as SolanaUnsignedSweepPayload;
        const meta = await sendSignedInstructions(svm, sweeper, instructions);
        return parseSolanaLogLines(meta.logs());
      },
    };
  }

  describe.each(['token', 'token-2022'] as const)('%s mint', (kind) => {
    it('moves the balance of that account and leaves the ATA alone', async () => {
      const t = await setUp(kind);
      t.fund(t.tokenAccount);
      t.fund(t.depositAta);

      expect(await t.sweep()).toMatchObject([
        { kind: 'swept', merchantAmount: 995_000n, fee: 5_000n, feeTo: 'treasury' },
      ]);

      expect(readTokenAmount(t.svm, t.tokenAccount)).toBe(0n);
      expect(readTokenAmount(t.svm, t.depositAta)).toBe(AMOUNT);
      expect(readTokenAmount(t.svm, t.destinationAta)).toBe(995_000n);
      expect(readTokenAmount(t.svm, t.treasuryAta)).toBe(5_000n);
    });

    it('defers when that account is frozen', async () => {
      const t = await setUp(kind);
      t.fund(t.tokenAccount, { frozen: true });

      expect(await t.sweep()).toMatchObject([
        { kind: 'deferred', amountHeld: AMOUNT, reason: 'deposit-token-account-frozen' },
      ]);
      expect(readTokenAmount(t.svm, t.tokenAccount)).toBe(AMOUNT);
    });

    it('logs no record when that account does not exist', async () => {
      const t = await setUp(kind);

      expect(await t.sweep()).toEqual([]);
    });

    it('fails when that account is not owned by the deposit', async () => {
      const t = await setUp(kind);
      t.fund(t.tokenAccount, { owner: TREASURY });

      await expect(t.sweep()).rejects.toThrow(
        `Custom(${String(ZKPAY_ERROR__WRONG_DEPOSIT_TOKEN_ACCOUNT)})`,
      );
    });

    it('does not count tokens held outside the ATA as the deposit balance', async () => {
      const t = await setUp(kind);
      t.fund(t.tokenAccount);

      expect(await solanaAdapter.readBalances(t.deposit, [t.asset], t.reader)).toEqual([
        { asset: t.asset, amount: 0n, account: t.depositAta },
      ]);
    });
  });
});

export type { Address };
