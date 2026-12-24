import {
  type AnchorCheck,
  type AssetRef,
  type Balance,
  type DecodedId,
  type Deposit,
  type DestinationCheck,
  type FamilyAdapter,
  type PaymentRequest,
  type SuiPackageInfo,
  type SuiReader,
  type VerifiedAnchor,
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  digest,
} from '@zkpay/core';
import { assertVerifiedAnchorForId, issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import {
  SUI_NATIVE_COIN_TYPE,
  bytesEqual,
  chainIdentifierToNetworkRef,
  decodeBase64Bytes,
  decodeRegistryTreasury,
  decodeSuiAssetCoinType,
  deriveSuiDepositRaw,
  formatSuiAddress,
  formatSuiPayNonce,
  normalizeSuiAddress,
  parseSuiAddress,
  patchMoveModuleSelfAddress,
} from './crypto.js';
import { createSuiGraphqlReader, type SuiObjectMetadata } from './reader.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

export const FAMILY_SUI_PACKAGE_NAME = '@zkpay/family-sui' as const;
export const FAMILY_SUI_FAMILY = 'sui' as const;
export const FAMILY_SUI_CODE = FAMILY_CODES.sui;
export const FAMILY_SUI_SCHEMES = [1] as const;

export {
  SUI_NATIVE_COIN_TYPE,
  chainIdentifierToNetworkRef,
  createSuiGraphqlReader,
  deriveSuiDepositRaw,
  formatSuiAddress,
  formatSuiPayNonce,
  normalizeSuiAddress,
  parseSuiAddress,
  patchMoveModuleSelfAddress,
  type SuiObjectMetadata,
};

const COMMITTED_DEPOSIT_MODULE_BYTES = decodeBase64Bytes(SUI_1_SCHEME.modulesBase64[0] ?? '');
const SCHEME_TREASURY_BYTES = parseSuiAddress(SUI_1_SCHEME.treasury);

export interface SuiSchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly frameworkRev: string;
  readonly packageDigestHex: string;
  readonly registryModule: string;
  readonly registryStruct: string;
  readonly freezeListObjectId: string;
  readonly accumulatorRootObjectId: string;
  readonly treasury: string;
}

/** Returns committed `sui/1` scheme constants (`SDK-07`). */
export function schemeConstants(): SuiSchemeConstants {
  return {
    scheme: 1,
    status: SUI_1_SCHEME.status,
    contractsCommit: SUI_1_SCHEME.contractsCommit,
    frameworkRev: SUI_1_SCHEME.frameworkRev,
    packageDigestHex: SUI_1_SCHEME.packageDigestHex,
    registryModule: SUI_1_SCHEME.registryModule,
    registryStruct: SUI_1_SCHEME.registryStruct,
    freezeListObjectId: SUI_1_SCHEME.freezeListObjectId,
    accumulatorRootObjectId: SUI_1_SCHEME.accumulatorRootObjectId,
    treasury: SUI_1_SCHEME.treasury,
  };
}

/**
 * Extracts the normalized 32-byte package ID from a `Registry` struct type string
 * (`<packageId>::deposit::Registry`). Returns `null` if the type does not match.
 */
export function parseRegistryPackageId(typeRepr: string): string | null {
  const suffix = `::${SUI_1_SCHEME.registryModule}::${SUI_1_SCHEME.registryStruct}`;
  if (!typeRepr.endsWith(suffix)) {
    return null;
  }
  const pkgPart = typeRepr.slice(0, -suffix.length);
  try {
    return normalizeSuiAddress(pkgPart);
  } catch {
    return null;
  }
}

/**
 * Compares a published on-chain Sui package against the committed `sui/1` Move module bytecode
 * after exact Move binary `ADDRESS_IDENTIFIERS[self]` substitution (`04-contracts/sui.md`, `SDK-07`).
 */
export function verifyPublishedSuiPackage(
  pkg: SuiPackageInfo,
): { readonly ok: true } | { readonly ok: false; readonly reason: 'not-immutable' | 'code-mismatch' } {
  if (!pkg.immutable) {
    return { ok: false, reason: 'not-immutable' };
  }

  const moduleNames = Object.keys(pkg.modules);
  if (moduleNames.length !== 1 || moduleNames[0] !== SUI_1_SCHEME.registryModule) {
    return { ok: false, reason: 'code-mismatch' };
  }
  const onchainBytes = pkg.modules[SUI_1_SCHEME.registryModule];
  if (onchainBytes === undefined) {
    return { ok: false, reason: 'code-mismatch' };
  }

  let pkgBytes32: Uint8Array;
  try {
    pkgBytes32 = parseSuiAddress(pkg.packageId);
  } catch {
    return { ok: false, reason: 'code-mismatch' };
  }

  const expectedBytes = patchMoveModuleSelfAddress(COMMITTED_DEPOSIT_MODULE_BYTES, pkgBytes32);
  if (!bytesEqual(onchainBytes, expectedBytes)) {
    return { ok: false, reason: 'code-mismatch' };
  }
  return { ok: true };
}

/**
 * Pure-JS `FamilyAdapter<'sui'>` (`SDK-07`, `D-174`). Zero `@mysten/sui` imports in root entry.
 */
export const suiAdapter: FamilyAdapter<'sui', SuiReader> = {
  family: FAMILY_SUI_FAMILY,
  code: FAMILY_SUI_CODE,
  schemes: FAMILY_SUI_SCHEMES,

  parseAddress(text: string): Uint8Array {
    return parseSuiAddress(text);
  },

  formatAddress(bytes: Uint8Array): string {
    return formatSuiAddress(bytes);
  },

  async checkAnchor(id: DecodedId, ctx?: { readonly reader?: SuiReader }): Promise<AnchorCheck> {
    if (id.fields.family !== FAMILY_SUI_CODE) {
      return { status: 'unsupported', reason: 'anchor-mismatch' };
    }
    if (id.fields.scheme !== 1) {
      return { status: 'unsupported', reason: 'unknown-scheme' };
    }
    if (id.fields.anchor.length !== 32 || id.fields.networkRef.length !== 4) {
      return { status: 'unsupported', reason: 'anchor-mismatch' };
    }

    const reader = ctx?.reader;
    if (reader === undefined) {
      return { status: 'unchecked', reason: 'no-reader' };
    }

    try {
      // 1. Confirm network chain identifier matches the 4-byte network ref
      const liveChainId = await reader.chainIdentifier();
      const liveRef = chainIdentifierToNetworkRef(liveChainId);
      if (!bytesEqual(liveRef, id.fields.networkRef)) {
        return { status: 'unsupported', reason: 'network-mismatch' };
      }

      // 2. Confirm anchor object exists, is shared (when owner metadata is present), and is <P>::deposit::Registry
      const registryId = formatSuiAddress(id.fields.anchor);
      const regObj = await reader.getObject(registryId);
      if (regObj === null) {
        return { status: 'unsupported', reason: 'not-deployed' };
      }
      const meta = regObj.content as SuiObjectMetadata | undefined;
      if (meta?.ownerType !== undefined && meta.ownerType !== 'Shared') {
        return { status: 'unsupported', reason: 'anchor-mismatch' };
      }
      if (regObj.type === undefined) {
        return { status: 'unsupported', reason: 'anchor-mismatch' };
      }
      const packageId = parseRegistryPackageId(regObj.type);
      if (packageId === null) {
        return { status: 'unsupported', reason: 'anchor-mismatch' };
      }

      // 3. Confirm package exists, is proven immutable, and matches committed Move module bytecode
      const pkg = await reader.getPackage(packageId);
      if (pkg === null) {
        return { status: 'unsupported', reason: 'not-deployed' };
      }
      const pkgCheck = verifyPublishedSuiPackage(pkg);
      if (!pkgCheck.ok) {
        return { status: 'unsupported', reason: pkgCheck.reason };
      }

      // 4. Confirm the Registry pays its fees to the scheme treasury
      const treasury = decodeRegistryTreasury(meta?.contents, id.fields.anchor);
      if (!bytesEqual(treasury, SCHEME_TREASURY_BYTES)) {
        return { status: 'unsupported', reason: 'anchor-mismatch' };
      }

      const verified = issueVerifiedAnchor({
        family: FAMILY_SUI_FAMILY,
        scheme: 1,
        anchor: id.fields.anchor.slice(),
        network: id.fields.networkRef.slice(),
        source: 'chain',
        constants: {
          packageId,
          registryId,
          freezeListObjectId: SUI_1_SCHEME.freezeListObjectId,
          accumulatorRootObjectId: SUI_1_SCHEME.accumulatorRootObjectId,
          packageDigestHex: SUI_1_SCHEME.packageDigestHex,
          status: SUI_1_SCHEME.status,
        },
      });
      return { status: 'verified', anchor: verified };
    } catch (cause: unknown) {
      return { status: 'unchecked', reason: 'reader-failed', cause };
    }
  },

  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit> {
    return Promise.resolve().then(() => {
      assertVerifiedAnchorForId(id, anchor, FAMILY_SUI_FAMILY);
      const idDigest = digest(id.payload);
      const raw = deriveSuiDepositRaw(anchor.anchor, id.fields.destination, idDigest);
      const registryId = formatSuiAddress(anchor.anchor);
      return {
        family: FAMILY_SUI_FAMILY,
        scheme: id.fields.scheme,
        address: formatSuiAddress(raw),
        raw,
        extras: { registryId },
      };
    });
  },

  paymentRequest(id: DecodedId, deposit: Deposit): PaymentRequest {
    const amount = id.terms.amount;
    if (amount === undefined) {
      return { kind: 'address', address: deposit.address };
    }
    const coinType = decodeSuiAssetCoinType(id.terms.asset);
    const nonce = formatSuiPayNonce(digest(id.payload));
    // Never include `registry` parameter on sui:pay (D-91) and never include the payment ID (D-24).
    const uri = `sui:pay?receiver=${deposit.address}&amount=${amount.toString(10)}&coinType=${encodeURIComponent(coinType)}&nonce=${nonce}`;
    return { kind: 'uri', uri, address: deposit.address };
  },

  async readBalances(
    deposit: Deposit,
    assets: readonly AssetRef[],
    reader: SuiReader,
  ): Promise<readonly Balance[]> {
    const out: Balance[] = [];
    for (const asset of assets) {
      const coinType = asset.raw === null ? SUI_NATIVE_COIN_TYPE : decodeSuiAssetCoinType(asset.raw);
      const breakdown = await reader.getBalance(deposit.address, coinType);
      out.push({ asset, amount: breakdown.coinObjectsBalance, form: 'coin-objects' });
      out.push({ asset, amount: breakdown.addressBalance, form: 'address-balance' });
    }
    return out;
  },

  async checkDestination(
    destination: Uint8Array,
    _network: Uint8Array,
    reader: SuiReader,
  ): Promise<DestinationCheck> {
    if (destination.length !== 32) {
      return { status: 'refused', code: DESTINATION_REFUSAL_CODES.sui.isObject };
    }
    try {
      const existing = await reader.getObject(formatSuiAddress(destination));
      if (existing !== null) {
        return { status: 'refused', code: DESTINATION_REFUSAL_CODES.sui.isObject };
      }
      return { status: 'accepted' };
    } catch {
      return { status: 'unchecked', reason: 'reader-failed' };
    }
  },

  createReader(endpoint: string | readonly string[]): SuiReader {
    return createSuiGraphqlReader(endpoint);
  },
};
