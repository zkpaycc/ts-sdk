import {
  FAMILY_CODES,
  type AssetMetadata,
  type AssetRef,
  type FamilyAdapter,
} from '@zkpay/core';
import { bytesEqual, bytesToUtf8Strict, decodeMinimalUint, hexToBytes } from '@zkpay/core/bytes';
import type { Eip155Reader } from '../types.js';
import {
  EVM_EVENT_TOPICS,
  EVM_ZERO_ADDRESS,
  ZKPAY_DEPOSIT_FACTORY_ABI,
  isEip7702Delegation,
  isSmartContractCode,
  readFactoryDepositAddress,
  readSweptTotal,
  type EvmRawLog,
} from './abi.js';
import { formatEip55Address, parseEip55Address } from './address.js';
import { checkAnchor, deploymentConstants } from './anchor.js';
import { encodeBalanceOf, readBalances } from './balances.js';
import { deriveDeposit } from './deposit.js';
import { checkDestination } from './destination.js';
import { toPaymentRequest } from './payment-request.js';
import {
  createEip155Reader,
  type Eip155ReaderOptions,
  type FetchEip155Reader,
} from './reader.js';
import { schemeConstants, type Eip155SchemeConstants } from './scheme.js';
import { WORD_LENGTH, decodeUint256 } from './uint256.js';

export type {
  Eip155Call,
  Eip155Reader,
  Eip155StateOverrideEntry,
} from '../types.js';
export {
  EVM_EVENT_TOPICS,
  EVM_ZERO_ADDRESS,
  ZKPAY_DEPOSIT_FACTORY_ABI,
  createEip155Reader,
  encodeBalanceOf,
  formatEip55Address,
  isEip7702Delegation,
  isSmartContractCode,
  parseEip55Address,
  readFactoryDepositAddress,
  readSweptTotal,
  schemeConstants,
  type Eip155ReaderOptions,
  type Eip155SchemeConstants,
  type EvmRawLog,
  type FetchEip155Reader,
};

export { EIP7708_SYSTEM_ADDRESS } from './system-address.js';

const DECIMALS_SELECTOR = hexToBytes('0x313ce567');
const SYMBOL_SELECTOR = hexToBytes('0x95d89b41');
const NAME_SELECTOR = hexToBytes('0x06fdde03');

function decodeAbiString(bytes: Uint8Array): string | undefined {
  if (bytes.length === WORD_LENGTH) {
    const end = bytes.indexOf(0);
    return bytesToUtf8Strict(end === -1 ? bytes : bytes.subarray(0, end))?.trim() || undefined;
  }
  if (bytes.length < 2 * WORD_LENGTH) return undefined;
  const offset = Number(decodeUint256(bytes, 0));
  if (offset + WORD_LENGTH > bytes.length) return undefined;
  const length = Number(decodeUint256(bytes, offset));
  const start = offset + WORD_LENGTH;
  if (start + length > bytes.length) return undefined;
  return bytesToUtf8Strict(bytes.subarray(start, start + length)) || undefined;
}

async function inspectAsset(asset: AssetRef, reader: Eip155Reader): Promise<AssetMetadata | null> {
  if (asset.raw === null) {
    return { caip19: asset.caip19, standard: 'native', decimals: 18 };
  }
  const to = formatEip55Address(asset.raw);
  try {
    const decimalsData = await reader.call({ to, data: DECIMALS_SELECTOR });
    if (decimalsData.length < WORD_LENGTH) return null;
    const decimals = Number(decodeUint256(decimalsData, 0));
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;
    const [symbolData, nameData] = await Promise.all([
      reader.call({ to, data: SYMBOL_SELECTOR }).catch(() => new Uint8Array()),
      reader.call({ to, data: NAME_SELECTOR }).catch(() => new Uint8Array()),
    ]);
    const symbol = decodeAbiString(symbolData);
    const name = decodeAbiString(nameData);
    return {
      caip19: asset.caip19,
      standard: 'erc20',
      decimals,
      ...(symbol === undefined ? {} : { symbol }),
      ...(name === undefined ? {} : { name }),
    };
  } catch {
    return null;
  }
}

export const eip155Adapter: FamilyAdapter<'eip155', Eip155Reader> = {
  family: 'eip155',
  code: FAMILY_CODES.eip155,
  schemes: [1],
  tokenStandards: { erc20: 'erc20' },
  nativeDecimals: 18,
  addressCaseSensitive: false,
  parseAddress: parseEip55Address,
  formatAddress: (bytes) => formatEip55Address(bytes),
  parseAnchor: parseEip55Address,
  formatAnchor: (bytes) => formatEip55Address(bytes),
  encodeToken: (address) => parseEip55Address(address),
  formatToken: (bytes) => formatEip55Address(bytes),
  deploymentConstants,
  matchesDeployment: (anchor, deployment) => bytesEqual(anchor, parseEip55Address(deployment.anchor)),
  checkAnchor: (id) => Promise.resolve(checkAnchor(id)),
  // eslint-disable-next-line @typescript-eslint/require-await -- a wrong anchor has to reject
  deriveDeposit: async (id, anchor) => deriveDeposit(id, anchor),
  paymentRequest: toPaymentRequest,
  readBalances,
  checkDestination: (destination, _network, reader) => checkDestination(destination, reader),
  inspectAsset,
  createReader: (endpoint, { network, ...options } = {}) =>
    createEip155Reader(endpoint, {
      ...options,
      ...(network === undefined ? {} : { chainId: decodeMinimalUint(network) }),
    }),
};
