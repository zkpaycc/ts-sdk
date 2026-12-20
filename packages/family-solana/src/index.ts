import { sha256 } from '@noble/hashes/sha2.js';
import {
  type AnchorCheck,
  type AssetRef,
  type Balance,
  type DecodedId,
  type Deposit,
  type DestinationCheck,
  type FamilyAdapter,
  type PaymentRequest,
  type SolanaAccountInfo,
  type SolanaReader,
  type VerifiedAnchor,
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  digest,
  toCaip19,
} from '@zkpay/core';
import { assertVerifiedAnchorForId, issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  BPF_LOADER_UPGRADEABLE_ID,
  DEPOSIT_SEED_PREFIX,
  FAMILY_SOLANA_FAMILY,
  FAMILY_SOLANA_PACKAGE_NAME,
  FAMILY_SOLANA_SCHEMES,
  FEE_BPS,
  MAX_HOOK_EXTRAS,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  computeFreshDestinationMinimum,
  computeSolanaFee,
} from './constants.js';
import {
  type DecodedPayoutDeferredLog,
  type DecodedSolanaLog,
  type DecodedSweptLog,
  type SolanaDeferReason,
  type SolanaFeeTo,
  parseSolanaLogLine,
  parseSolanaLogLines,
} from './logs.js';
import {
  type DecodedSolanaAssetTerm,
  bytesEqual,
  bytesToHex,
  createProgramAddressSync,
  decodeSolanaAssetTerm,
  decodeSolanaPubkeyRaw,
  deriveSolanaAta,
  deriveSolanaDepositPda,
  encodeSolanaAssetTerm,
  findProgramAddressSync,
  formatSolanaAddress,
  isOnEd25519Curve,
  parseSolanaAddress,
} from './pda.js';
import { type SolanaRpcReaderOptions, createSolanaRpcReader } from './reader.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';

export const FAMILY_SOLANA_CODE = FAMILY_CODES.solana;

export {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  BPF_LOADER_UPGRADEABLE_ID,
  DEPOSIT_SEED_PREFIX,
  FAMILY_SOLANA_FAMILY,
  FAMILY_SOLANA_PACKAGE_NAME,
  FAMILY_SOLANA_SCHEMES,
  FEE_BPS,
  MAX_HOOK_EXTRAS,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  bytesEqual,
  bytesToHex,
  computeFreshDestinationMinimum,
  computeSolanaFee,
  createProgramAddressSync,
  createSolanaRpcReader,
  decodeSolanaAssetTerm,
  decodeSolanaPubkeyRaw,
  deriveSolanaAta,
  deriveSolanaDepositPda,
  encodeSolanaAssetTerm,
  findProgramAddressSync,
  formatSolanaAddress,
  isOnEd25519Curve,
  parseSolanaAddress,
  parseSolanaLogLine,
  parseSolanaLogLines,
  type DecodedPayoutDeferredLog,
  type DecodedSolanaAssetTerm,
  type DecodedSolanaLog,
  type DecodedSweptLog,
  type SolanaDeferReason,
  type SolanaFeeTo,
  type SolanaRpcReaderOptions,
};

export interface SolanaSchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly treasury: string;
  readonly programHash: string;
  readonly elfLength: number;
  readonly elfSha256: string;
  readonly sbpfVersion: string;
}

/** Returns committed `solana/1` scheme constants (`SDK-05`). */
export function schemeConstants(): SolanaSchemeConstants {
  return {
    scheme: 1,
    status: SOLANA_1_SCHEME.status,
    contractsCommit: SOLANA_1_SCHEME.contractsCommit,
    treasury: SOLANA_1_SCHEME.treasury,
    programHash: SOLANA_1_SCHEME.programHash,
    elfLength: SOLANA_1_SCHEME.elfLength,
    elfSha256: SOLANA_1_SCHEME.elfSha256,
    sbpfVersion: SOLANA_1_SCHEME.sbpfVersion,
  };
}

/**
 * Computes the `solana-verify` program hash of an ELF slice (SHA-256 after stripping
 * trailing `0x00` padding bytes).
 */
export function computeSolanaProgramHash(elfBytes: Uint8Array): {
  readonly programHash: string;
  readonly strippedLength: number;
} {
  let end = elfBytes.length;
  while (end > 0 && elfBytes[end - 1] === 0) {
    end -= 1;
  }
  const hash = sha256(elfBytes.subarray(0, end));
  return {
    programHash: bytesToHex(hash),
    strippedLength: end,
  };
}

function readU32Le(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  return view.getUint32(0, true);
}

function readU64Le(bytes: Uint8Array, offset: number): bigint {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return view.getBigUint64(0, true);
}

export interface VerifiedProgramDataResult {
  readonly ok: true;
  readonly programDataAddress: string;
  readonly deploySlot: bigint;
  readonly programHash: string;
}

export interface FailedProgramDataResult {
  readonly ok: false;
  readonly reason: 'not-deployed' | 'anchor-mismatch' | 'upgradeable' | 'code-mismatch';
}

/**
 * Pure verification of a BPFLoaderUpgradeable program account + its ProgramData account
 * against a target program hash and minimum ELF length (`04-contracts/solana.md` "Anchor check").
 */
export function verifyUpgradeableProgramAccounts(
  programAccount: SolanaAccountInfo | null,
  programDataAccount: SolanaAccountInfo | null,
  expectedProgramHash: string = SOLANA_1_SCHEME.programHash,
  expectedMinElfLength: number = SOLANA_1_SCHEME.elfLength,
): VerifiedProgramDataResult | FailedProgramDataResult {
  if (programAccount === null) {
    return { ok: false, reason: 'not-deployed' };
  }
  if (
    programAccount.owner !== BPF_LOADER_UPGRADEABLE_ID ||
    programAccount.data.length < 36 ||
    readU32Le(programAccount.data, 0) !== 2
  ) {
    return { ok: false, reason: 'anchor-mismatch' };
  }

  const programDataBytes = programAccount.data.subarray(4, 36);
  const programDataAddress = formatSolanaAddress(programDataBytes);

  if (programDataAccount === null) {
    return { ok: false, reason: 'not-deployed' };
  }
  if (
    programDataAccount.owner !== BPF_LOADER_UPGRADEABLE_ID ||
    programDataAccount.data.length < 45 ||
    readU32Le(programDataAccount.data, 0) !== 3
  ) {
    return { ok: false, reason: 'anchor-mismatch' };
  }

  const deploySlot = readU64Le(programDataAccount.data, 4);
  const authorityOption = programDataAccount.data[12];
  if (authorityOption !== 0) {
    return { ok: false, reason: 'upgradeable' };
  }

  const elfSlice = programDataAccount.data.subarray(45);
  if (elfSlice.length < expectedMinElfLength) {
    return { ok: false, reason: 'code-mismatch' };
  }

  const { programHash } = computeSolanaProgramHash(elfSlice);
  if (programHash.toLowerCase() !== expectedProgramHash.toLowerCase()) {
    return { ok: false, reason: 'code-mismatch' };
  }

  return {
    ok: true,
    programDataAddress,
    deploySlot,
    programHash,
  };
}

export interface SolanaPaymentRequestOptions {
  /** Use hosted Transaction Request endpoint `/api/solana/tx/<digestHex>` (`D-172`). */
  readonly mode?: 'server' | 'address' | 'uri';
  /** Caller-attested flag required before emitting a Solana Pay Transfer Request URI (`WAL-05`). */
  readonly ataExists?: boolean;
  /** Caller-attested flag confirming the wallet passed `WAL-05` for off-curve PDAs. */
  readonly walletSupportsOffCurveTransferRequest?: boolean;
  /** Human-readable decimal amount string when emitting a Transfer Request URI. */
  readonly displayAmount?: string;
}

const NATIVE_RENT_NOTE =
  'When empty, a Solana deposit needs at least the 0-byte rent minimum (about 0.00033 SOL) to receive native SOL.';

/**
 * Builds a Solana payment request (`D-172`): defaults to the own-origin Transaction Request
 * (`/api/solana/tx/<digestHex>`), with explicit opt-ins for raw address display (`mode: 'address'`)
 * or WAL-05 gated Solana Pay Transfer Request URI (`mode: 'uri'`).
 */
export function buildSolanaPaymentRequest(
  id: DecodedId,
  deposit: Deposit,
  options?: SolanaPaymentRequestOptions,
): PaymentRequest {
  const opts = options ?? {};
  const idDigest = digest(id.payload);
  const digestHex = bytesToHex(idDigest);
  const isNative = id.terms.asset === undefined;

  if (opts.mode === 'uri') {
    if (opts.ataExists === true && opts.walletSupportsOffCurveTransferRequest === true) {
      const params = new URLSearchParams();
      if (opts.displayAmount !== undefined && opts.displayAmount.length > 0) {
        params.set('amount', opts.displayAmount);
      }
      if (id.terms.asset !== undefined) {
        const decoded = decodeSolanaAssetTerm(id.terms.asset);
        params.set('spl-token', decoded.mint);
      }
      params.set('reference', formatSolanaAddress(idDigest));
      const qs = params.toString();
      return {
        kind: 'uri',
        uri: qs.length > 0 ? `solana:${deposit.address}?${qs}` : `solana:${deposit.address}`,
        address: deposit.address,
      };
    }
  }

  if (opts.mode === 'address') {
    return isNative
      ? { kind: 'address', address: deposit.address, note: NATIVE_RENT_NOTE }
      : { kind: 'address', address: deposit.address };
  }

  return {
    kind: 'server',
    endpointPath: `/api/solana/tx/${digestHex}`,
    address: deposit.address,
  };
}

/**
 * Pure-JS `FamilyAdapter<'solana'>` (`SDK-05`, `D-174`). Zero `@solana/kit` imports in root entry.
 */
export const solanaAdapter: FamilyAdapter<'solana', SolanaReader> = {
  family: FAMILY_SOLANA_FAMILY,
  code: FAMILY_SOLANA_CODE,
  schemes: FAMILY_SOLANA_SCHEMES,

  parseAddress(text: string): Uint8Array {
    return parseSolanaAddress(text);
  },

  formatAddress(bytes: Uint8Array): string {
    return formatSolanaAddress(bytes);
  },

  async checkAnchor(
    id: DecodedId,
    ctx?: { readonly reader?: SolanaReader },
  ): Promise<AnchorCheck> {
    if (id.fields.family !== FAMILY_SOLANA_CODE) {
      return { status: 'unsupported', reason: 'anchor-mismatch' };
    }
    if (id.fields.scheme !== 1) {
      return { status: 'unsupported', reason: 'unknown-scheme' };
    }
    if (id.fields.networkRef.length !== 32 || id.fields.anchor.length !== 32) {
      return { status: 'unsupported', reason: 'anchor-mismatch' };
    }
    const reader = ctx?.reader;
    if (reader === undefined) {
      return { status: 'unchecked', reason: 'no-reader' };
    }

    try {
      const genesisHashText = await reader.getGenesisHash();
      let genesisBytes: Uint8Array;
      try {
        genesisBytes = decodeSolanaPubkeyRaw(genesisHashText);
      } catch {
        return { status: 'unsupported', reason: 'network-mismatch' };
      }
      if (!bytesEqual(genesisBytes, id.fields.networkRef)) {
        return { status: 'unsupported', reason: 'network-mismatch' };
      }

      const programId = formatSolanaAddress(id.fields.anchor);
      const programAccount = await reader.getAccountInfo(programId);
      if (programAccount === null) {
        return { status: 'unsupported', reason: 'not-deployed' };
      }
      if (
        programAccount.owner !== BPF_LOADER_UPGRADEABLE_ID ||
        programAccount.data.length < 36 ||
        readU32Le(programAccount.data, 0) !== 2
      ) {
        return { status: 'unsupported', reason: 'anchor-mismatch' };
      }

      const programDataAddress = formatSolanaAddress(programAccount.data.subarray(4, 36));
      const programDataAccount = await reader.getAccountInfo(programDataAddress);
      const verdict = verifyUpgradeableProgramAccounts(
        programAccount,
        programDataAccount,
        SOLANA_1_SCHEME.programHash,
        SOLANA_1_SCHEME.elfLength,
      );
      if (!verdict.ok) {
        return { status: 'unsupported', reason: verdict.reason };
      }

      const verified = issueVerifiedAnchor({
        family: FAMILY_SOLANA_FAMILY,
        scheme: 1,
        anchor: id.fields.anchor.slice(),
        network: id.fields.networkRef.slice(),
        source: 'chain',
        constants: {
          programId,
          programData: verdict.programDataAddress,
          deploySlot: verdict.deploySlot.toString(10),
          treasury: SOLANA_1_SCHEME.treasury,
          programHash: verdict.programHash,
          elfLength: SOLANA_1_SCHEME.elfLength,
          status: SOLANA_1_SCHEME.status,
        },
      });
      return { status: 'verified', anchor: verified };
    } catch {
      return { status: 'unchecked', reason: 'reader-failed' };
    }
  },

  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit> {
    return Promise.resolve().then(() => {
      assertVerifiedAnchorForId(id, anchor, FAMILY_SOLANA_FAMILY);
      const idDigest = digest(id.payload);
      const derived = deriveSolanaDepositPda(id.fields.anchor, id.fields.destination, idDigest);

      const tokenAccounts: Record<string, string> = {};
      const extras: Record<string, unknown> = {
        bump: derived.bump,
        programId: formatSolanaAddress(id.fields.anchor),
      };

      if (id.terms.asset !== undefined) {
        const decodedAsset = decodeSolanaAssetTerm(id.terms.asset);
        const ata = deriveSolanaAta(
          derived.addressBytes,
          decodedAsset.tokenProgramBytes,
          decodedAsset.mintBytes,
        );
        const caip19 = toCaip19(id.fields.family, id.fields.networkRef, id.terms.asset);
        if (caip19 !== undefined) {
          tokenAccounts[caip19] = ata.address;
        }
        extras['tokenAccounts'] = tokenAccounts;
        extras['mint'] = decodedAsset.mint;
        extras['tokenProgram'] = decodedAsset.tokenProgramId;
        extras['depositAta'] = ata.address;
        extras['depositAtaBump'] = ata.bump;
      } else {
        extras['tokenAccounts'] = tokenAccounts;
      }

      return {
        family: FAMILY_SOLANA_FAMILY,
        scheme: id.fields.scheme,
        address: derived.address,
        raw: derived.addressBytes,
        extras,
      };
    });
  },

  paymentRequest(id: DecodedId, deposit: Deposit): PaymentRequest {
    return buildSolanaPaymentRequest(id, deposit);
  },

  async checkDestination(
    destination: Uint8Array,
    _network: Uint8Array,
    reader: SolanaReader,
  ): Promise<DestinationCheck> {
    try {
      const address = formatSolanaAddress(destination);
      const info = await reader.getAccountInfo(address);
      if (info === null) {
        // Unfunded plain keypair account: valid destination (`04-contracts/solana.md`).
        return { status: 'accepted' };
      }
      if (info.executable) {
        return { status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.executable };
      }
      if (info.owner === TOKEN_PROGRAM_ID || info.owner === TOKEN_2022_PROGRAM_ID) {
        return { status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.tokenAccount };
      }
      if (info.owner !== SYSTEM_PROGRAM_ID) {
        return { status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.programOwned };
      }
      return { status: 'accepted' };
    } catch {
      return { status: 'unchecked', reason: 'reader-failed' };
    }
  },

  async readBalances(
    deposit: Deposit,
    assets: readonly AssetRef[],
    reader: SolanaReader,
  ): Promise<readonly Balance[]> {
    const results: Balance[] = [];
    const depositBytes = deposit.raw;

    for (const asset of assets) {
      if (asset.raw === null) {
        const lamports = await reader.getBalance(deposit.address);
        results.push({
          asset,
          amount: lamports,
          account: deposit.address,
        });
        continue;
      }

      if (asset.raw.length === 33) {
        const decoded = decodeSolanaAssetTerm(asset.raw);
        const ata = deriveSolanaAta(depositBytes, decoded.tokenProgramBytes, decoded.mintBytes);
        const balance = await reader.getTokenAccountBalance(ata.address);
        results.push({
          asset,
          amount: balance ?? 0n,
          account: ata.address,
        });
        continue;
      }

      if (asset.raw.length === 32) {
        // Mint without token-program byte: derive ATA under BOTH Token and Token-2022 directly
        // without using deprecated account-scan RPC methods (D-89).
        const classicAta = deriveSolanaAta(
          depositBytes,
          decodeSolanaPubkeyRaw(TOKEN_PROGRAM_ID),
          asset.raw,
        );
        const t22Ata = deriveSolanaAta(
          depositBytes,
          decodeSolanaPubkeyRaw(TOKEN_2022_PROGRAM_ID),
          asset.raw,
        );
        const [classicBal, t22Bal] = await Promise.all([
          reader.getTokenAccountBalance(classicAta.address),
          reader.getTokenAccountBalance(t22Ata.address),
        ]);
        if (t22Bal !== null && (classicBal === null || t22Bal > 0n)) {
          results.push({ asset, amount: t22Bal, account: t22Ata.address });
        } else {
          results.push({ asset, amount: classicBal ?? 0n, account: classicAta.address });
        }
        continue;
      }

      throw new RangeError(
        `Unsupported Solana AssetRef raw length (${String(asset.raw.length)}; expected null, 32, or 33)`,
      );
    }

    return results;
  },

  createReader(endpoint: string | readonly string[]): SolanaReader {
    return createSolanaRpcReader(endpoint);
  },
};

/**
 * Unknown-mint discovery fallback using `getSignaturesForAddress` on the deposit PDA (`D-89`).
 */
export async function listDepositSignatures(
  depositAddress: string,
  reader: SolanaReader,
  limit = 50,
): Promise<readonly string[]> {
  return await reader.getSignaturesForAddress(depositAddress, { limit });
}
