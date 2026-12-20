import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  type AnchorCheck,
  type AssetRef,
  type Balance,
  type DecodedId,
  type Deposit,
  type DestinationCheck,
  type Eip155Reader,
  type FamilyAdapter,
  type PaymentRequest,
  type VerifiedAnchor,
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  UnsupportedAnchorError,
  digest,
  toCaip2,
} from '@zkpay/core';
import {
  assertVerifiedAnchorForId,
  isVerifiedAnchor,
  issueVerifiedAnchor,
} from '@zkpay/core/adapter-internal';
import {
  MULTICALL3_ADDRESS,
  buildNativeDestinationProbeCode,
  bytesEqual,
  computeCreate2Address,
  concatBytes,
  decodeMulticall3Aggregate3,
  decodeUint256Word,
  encodeBalanceOfCalldata,
  encodeGetEthBalanceCalldata,
  encodeMulticall3Aggregate3,
  formatEip55Address,
  hexToBytes,
  parseEip55Address,
  type Multicall3Call,
} from './crypto.js';
import { createEip155Reader, type FetchEip155Reader } from './reader.js';
import { EIP155_1_SCHEME } from './schemes/eip155-1.gen.js';

export const FAMILY_EVM_PACKAGE_NAME = '@zkpay/family-evm' as const;
export const FAMILY_EVM_FAMILY = 'eip155' as const;
export const FAMILY_EVM_CODE = FAMILY_CODES.eip155;
export const FAMILY_EVM_SCHEMES = [1] as const;

export {
  MULTICALL3_ADDRESS,
  computeCreate2Address,
  formatEip55Address,
  parseEip55Address,
  createEip155Reader,
  type FetchEip155Reader,
};

const DEPOSIT_CREATION_PREFIX_BYTES = hexToBytes(EIP155_1_SCHEME.depositCreationPrefix);
const RUNTIME_HEAD_BYTES = hexToBytes(EIP155_1_SCHEME.runtimeHead);
const RUNTIME_MID_BYTES = hexToBytes(EIP155_1_SCHEME.runtimeMid);
const NICK_PROXY_BYTES = hexToBytes(EIP155_1_SCHEME.nickProxy);
const SALT_FACTORY_BYTES = hexToBytes(EIP155_1_SCHEME.saltFactory);
const FACTORY_INITCODE_HASH_BYTES = hexToBytes(EIP155_1_SCHEME.factoryInitcodeHash);
const IMPL_INITCODE_HASH_BYTES = hexToBytes(EIP155_1_SCHEME.implementationInitcodeHash);
const ZERO_SALT_32 = new Uint8Array(32);

// Scratch probe address for D-111 state-override eth_call (never touches real chain state).
const DESTINATION_PROBE_ADDRESS = '0x00000000000000000000000000000000007a6b70';

// Derived once at load from committed initcode hashes — never stored as address literals (06-sdk.md).
const COMPUTED_FACTORY_BYTES = computeCreate2Address(
  NICK_PROXY_BYTES,
  SALT_FACTORY_BYTES,
  FACTORY_INITCODE_HASH_BYTES,
);
const COMPUTED_IMPL_BYTES = computeCreate2Address(
  COMPUTED_FACTORY_BYTES,
  ZERO_SALT_32,
  IMPL_INITCODE_HASH_BYTES,
);
const COMPUTED_FACTORY_ADDRESS = formatEip55Address(COMPUTED_FACTORY_BYTES);
const COMPUTED_IMPL_ADDRESS = formatEip55Address(COMPUTED_IMPL_BYTES);

export interface Eip155SchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly factory: string;
  readonly factoryBytes: Uint8Array;
  readonly implementation: string;
  readonly implementationBytes: Uint8Array;
  readonly treasury: string;
  readonly nickProxy: string;
  readonly saltFactory: string;
  readonly factoryInitcodeHash: string;
  readonly implementationInitcodeHash: string;
  readonly feeGas: number;
  readonly feeOverhead: number;
}

/**
 * Returns the computed `eip155/1` scheme constants (factory, implementation, initcode hashes,
 * `saltFactory`, `feeGas`, `feeOverhead`, `status`) so the explorer and sweeper read them without recomputing (`SDK-03`).
 */
export function schemeConstants(network?: Uint8Array): Eip155SchemeConstants {
  // eip155/1 anchors are identical across every EVM chain via Nick's proxy (D-32, D-163).
  if (network !== undefined && network.length === 0) {
    throw new RangeError('network ref must be non-empty when provided');
  }
  return {
    scheme: 1,
    status: EIP155_1_SCHEME.status,
    contractsCommit: EIP155_1_SCHEME.contractsCommit,
    factory: COMPUTED_FACTORY_ADDRESS,
    factoryBytes: COMPUTED_FACTORY_BYTES.slice(),
    implementation: COMPUTED_IMPL_ADDRESS,
    implementationBytes: COMPUTED_IMPL_BYTES.slice(),
    treasury: EIP155_1_SCHEME.treasury,
    nickProxy: EIP155_1_SCHEME.nickProxy,
    saltFactory: EIP155_1_SCHEME.saltFactory,
    factoryInitcodeHash: EIP155_1_SCHEME.factoryInitcodeHash,
    implementationInitcodeHash: EIP155_1_SCHEME.implementationInitcodeHash,
    feeGas: EIP155_1_SCHEME.feeGas,
    feeOverhead: EIP155_1_SCHEME.feeOverhead,
  };
}

/**
 * Low-level pure-JS `eip155/1` deposit address formula from `04-contracts/evm.md` ("Address derivation").
 * Exposed for differential testing against `viem` `getContractAddress` and Foundry `DepositRuntime.predict`.
 */
export function deriveEip155DepositRaw(
  factory20: Uint8Array,
  implementation20: Uint8Array,
  destination20: Uint8Array,
  digest32: Uint8Array,
): Uint8Array {
  const initcode = concatBytes([
    DEPOSIT_CREATION_PREFIX_BYTES,
    RUNTIME_HEAD_BYTES,
    implementation20,
    RUNTIME_MID_BYTES,
    destination20,
  ]);
  const initcodeHash = keccak_256(initcode);
  return computeCreate2Address(factory20, digest32, initcodeHash);
}

/**
 * Returns the exact 71-byte expected deposit runtime (`RUNTIME_HEAD || impl || RUNTIME_MID || dest`)
 * for a verified `eip155/1` anchor and 20-byte destination (`SDK-03`).
 */
export function expectedDepositRuntime(
  anchor: VerifiedAnchor,
  destination: Uint8Array,
): Uint8Array {
  if (!isVerifiedAnchor(anchor) || anchor.family !== FAMILY_EVM_FAMILY || anchor.scheme !== 1) {
    throw new UnsupportedAnchorError(
      'expectedDepositRuntime requires a VerifiedAnchor for eip155/1',
      'anchor-mismatch',
    );
  }
  if (destination.length !== 20) {
    throw new RangeError(`Expected 20-byte destination (got ${String(destination.length)})`);
  }
  const implBytes = anchor.constants['implementationBytes'];
  if (!(implBytes instanceof Uint8Array) || implBytes.length !== 20) {
    throw new UnsupportedAnchorError(
      'VerifiedAnchor missing 20-byte implementationBytes constant',
      'anchor-mismatch',
    );
  }
  return concatBytes([RUNTIME_HEAD_BYTES, implBytes, RUNTIME_MID_BYTES, destination]);
}

// Per-reader WeakMap fallback cache when callers pass a custom Eip155Reader (not created by createEip155Reader).
const customReaderMulticallCache = new WeakMap<Eip155Reader, boolean>();

async function readerHasMulticall3(reader: Eip155Reader): Promise<boolean> {
  if ('hasMulticall3' in reader && typeof (reader as FetchEip155Reader).hasMulticall3 === 'function') {
    return (reader as FetchEip155Reader).hasMulticall3(MULTICALL3_ADDRESS);
  }
  const cached = customReaderMulticallCache.get(reader);
  if (cached !== undefined) return cached;
  const code = await reader.getCode(MULTICALL3_ADDRESS);
  const present = code.length > 0;
  customReaderMulticallCache.set(reader, present);
  return present;
}

/**
 * Pure-JS `FamilyAdapter<'eip155'>` (`SDK-03`, `D-174`). Zero `viem` imports in root entry.
 */
export const eip155Adapter: FamilyAdapter<'eip155', Eip155Reader> = {
  family: FAMILY_EVM_FAMILY,
  code: FAMILY_EVM_CODE,
  schemes: FAMILY_EVM_SCHEMES,

  parseAddress(text: string): Uint8Array {
    return parseEip55Address(text);
  },

  formatAddress(bytes: Uint8Array): string {
    return formatEip55Address(bytes);
  },

  checkAnchor(id: DecodedId): Promise<AnchorCheck> {
    if (id.fields.family !== FAMILY_EVM_CODE) {
      return Promise.resolve({ status: 'unsupported', reason: 'anchor-mismatch' });
    }
    if (id.fields.scheme !== 1) {
      return Promise.resolve({ status: 'unsupported', reason: 'unknown-scheme' });
    }
    if (!bytesEqual(id.fields.anchor, COMPUTED_FACTORY_BYTES)) {
      return Promise.resolve({ status: 'unsupported', reason: 'anchor-mismatch' });
    }

    const verified = issueVerifiedAnchor({
      family: FAMILY_EVM_FAMILY,
      scheme: 1,
      anchor: COMPUTED_FACTORY_BYTES,
      network: id.fields.networkRef,
      source: 'offline',
      constants: {
        factory: COMPUTED_FACTORY_ADDRESS,
        implementation: COMPUTED_IMPL_ADDRESS,
        implementationBytes: COMPUTED_IMPL_BYTES.slice(),
        treasury: EIP155_1_SCHEME.treasury,
        feeGas: EIP155_1_SCHEME.feeGas,
        feeOverhead: EIP155_1_SCHEME.feeOverhead,
        status: EIP155_1_SCHEME.status,
      },
    });
    return Promise.resolve({ status: 'verified', anchor: verified });
  },

  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit> {
    return Promise.resolve().then(() => {
      assertVerifiedAnchorForId(id, anchor, FAMILY_EVM_FAMILY);
      const implBytes = anchor.constants['implementationBytes'];
      if (!(implBytes instanceof Uint8Array) || implBytes.length !== 20) {
        throw new UnsupportedAnchorError(
          'VerifiedAnchor missing implementationBytes constant',
          'anchor-mismatch',
        );
      }
      const idDigest = digest(id.payload);
      const raw = deriveEip155DepositRaw(
        anchor.anchor,
        implBytes,
        id.fields.destination,
        idDigest,
      );
      return {
        family: FAMILY_EVM_FAMILY,
        scheme: id.fields.scheme,
        address: formatEip55Address(raw),
        raw,
        extras: {},
      };
    });
  },

  paymentRequest(id: DecodedId, deposit: Deposit): PaymentRequest {
    const caip2 = toCaip2(FAMILY_EVM_FAMILY, id.fields.networkRef);
    if (caip2 === undefined || !caip2.startsWith('eip155:')) {
      return { kind: 'address', address: deposit.address };
    }
    const chainId = caip2.slice('eip155:'.length);
    const amount = id.terms.amount;
    const assetBytes = id.terms.asset;

    if (assetBytes === undefined) {
      // Native ETH/coin ERC-681
      const uri =
        amount !== undefined
          ? `ethereum:${deposit.address}@${chainId}?value=${amount.toString(10)}`
          : `ethereum:${deposit.address}@${chainId}`;
      return { kind: 'uri', uri, address: deposit.address };
    }

    // ERC-20 transfer ERC-681 (URI targets token contract; PaymentRequest.address is ALWAYS deposit)
    const tokenAddress = formatEip55Address(assetBytes);
    const uri =
      amount !== undefined
        ? `ethereum:${tokenAddress}@${chainId}/transfer?address=${deposit.address}&uint256=${amount.toString(10)}`
        : `ethereum:${tokenAddress}@${chainId}/transfer?address=${deposit.address}`;
    return { kind: 'uri', uri, address: deposit.address };
  },

  async readBalances(
    deposit: Deposit,
    assets: readonly AssetRef[],
    reader: Eip155Reader,
  ): Promise<readonly Balance[]> {
    if (assets.length === 0) return [];
    const depositBytes = deposit.raw;

    const useMulticall = assets.length > 1 && (await readerHasMulticall3(reader));
    if (useMulticall) {
      const multicall3Bytes = hexToBytes(MULTICALL3_ADDRESS);
      const calls: Multicall3Call[] = assets.map((asset) =>
        asset.raw === null
          ? {
              target20: multicall3Bytes,
              allowFailure: true,
              callData: encodeGetEthBalanceCalldata(depositBytes),
            }
          : {
              target20: asset.raw,
              allowFailure: true,
              callData: encodeBalanceOfCalldata(depositBytes),
            },
      );
      const output = await reader.call({
        to: MULTICALL3_ADDRESS,
        data: encodeMulticall3Aggregate3(calls),
      });
      const decoded = decodeMulticall3Aggregate3(output);
      return assets.map((asset, i) => {
        const res = decoded[i];
        const amount =
          res !== undefined && res.success && res.returnData.length >= 32
            ? decodeUint256Word(res.returnData, 0)
            : 0n;
        return { asset, amount };
      });
    }

    const balances: Balance[] = [];
    for (const asset of assets) {
      if (asset.raw === null) {
        const amount = await reader.getBalance(deposit.address);
        balances.push({ asset, amount });
      } else {
        try {
          const out = await reader.call({
            to: formatEip55Address(asset.raw),
            data: encodeBalanceOfCalldata(depositBytes),
          });
          const amount = out.length >= 32 ? decodeUint256Word(out, 0) : 0n;
          balances.push({ asset, amount });
        } catch {
          balances.push({ asset, amount: 0n });
        }
      }
    }
    return balances;
  },

  async checkDestination(
    destination: Uint8Array,
    _network: Uint8Array,
    reader: Eip155Reader,
  ): Promise<DestinationCheck> {
    if (destination.length !== 20) {
      return { status: 'refused', code: DESTINATION_REFUSAL_CODES.eip155.rejectsNative };
    }
    try {
      const probeCode = buildNativeDestinationProbeCode(destination);
      const result = await reader.call({
        to: DESTINATION_PROBE_ADDRESS,
        data: new Uint8Array(0),
        stateOverride: {
          [DESTINATION_PROBE_ADDRESS]: {
            balance: 1_000_000n,
            code: probeCode,
          },
        },
      });
      if (result.length === 1 && result[0] === 0x01) {
        return { status: 'accepted' };
      }
      if (result.length === 1 && result[0] === 0x00) {
        return { status: 'refused', code: DESTINATION_REFUSAL_CODES.eip155.rejectsNative };
      }
      return { status: 'unchecked', reason: 'reader-failed' };
    } catch {
      return { status: 'unchecked', reason: 'reader-failed' };
    }
  },

  createReader(endpoint: string | readonly string[]): FetchEip155Reader {
    return createEip155Reader(endpoint);
  },
};
