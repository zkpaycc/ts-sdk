import { keccak_256 } from '@noble/hashes/sha3.js';
import type { AssetRef } from '@zkpay/core';
import { bytesToHex, concatBytes, hexToBytes, toPrefixedHex, utf8ToBytes } from '@zkpay/core/bytes';
import type { Eip155Reader } from '../types.js';
import { formatEip55Address } from './address.js';
import { decodeUint256, encodeUint256 } from './uint256.js';

export const EVM_ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
const EIP7702_PREFIX_BYTE_0 = 0xef;
const EIP7702_PREFIX_BYTE_1 = 0x01;
const EIP7702_PREFIX_BYTE_2 = 0x00;
const EIP7702_DELEGATION_LENGTH = 23;

/** Pure JSON ABI (no `viem` runtime import) usable both in light readers and `viem` builders. */
export const ZKPAY_DEPOSIT_FACTORY_ABI = [
  {
    type: 'function',
    name: 'SCHEME_ID',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'TREASURY',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'IMPLEMENTATION',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'depositAddress',
    stateMutability: 'view',
    inputs: [
      { name: 'destination', type: 'address' },
      { name: 'digest', type: 'bytes32' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'sweep',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'destination', type: 'address' },
      { name: 'digest', type: 'bytes32' },
      { name: 'assets', type: 'address[]' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'payNative',
    stateMutability: 'payable',
    inputs: [
      { name: 'destination', type: 'address' },
      { name: 'digest', type: 'bytes32' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'sweepMany',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'items',
        type: 'tuple[]',
        components: [
          { name: 'destination', type: 'address' },
          { name: 'digest', type: 'bytes32' },
          { name: 'assets', type: 'address[]' },
          { name: 'gasLimit', type: 'uint256' },
        ],
      },
    ],
    outputs: [],
  },
  {
    type: 'event',
    name: 'DepositDeployed',
    anonymous: false,
    inputs: [
      { name: 'deposit', type: 'address', indexed: true },
      { name: 'destination', type: 'address', indexed: true },
      { name: 'digest', type: 'bytes32', indexed: true },
    ],
  },
  {
    type: 'event',
    name: 'Received',
    anonymous: false,
    inputs: [
      { name: 'deposit', type: 'address', indexed: true },
      { name: 'from', type: 'address', indexed: true },
      { name: 'asset', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'SweepFailed',
    anonymous: false,
    inputs: [
      { name: 'index', type: 'uint256', indexed: true },
      { name: 'deposit', type: 'address', indexed: true },
      { name: 'reason', type: 'bytes', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'Swept',
    anonymous: false,
    inputs: [
      { name: 'deposit', type: 'address', indexed: true },
      { name: 'asset', type: 'address', indexed: true },
      { name: 'destination', type: 'address', indexed: true },
      { name: 'digest', type: 'bytes32', indexed: false },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'fee', type: 'uint256', indexed: false },
      { name: 'feeToTreasury', type: 'bool', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'PayoutDeferred',
    anonymous: false,
    inputs: [
      { name: 'deposit', type: 'address', indexed: true },
      { name: 'asset', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
    ],
  },
  { type: 'error', name: 'ZeroDestination', inputs: [] },
  { type: 'error', name: 'ZeroTreasury', inputs: [] },
  { type: 'error', name: 'ZeroFactory', inputs: [] },
  { type: 'error', name: 'OnlyFactory', inputs: [] },
  { type: 'error', name: 'Reentrancy', inputs: [] },
  { type: 'error', name: 'DeployFailed', inputs: [] },
  { type: 'error', name: 'RanOutOfGas', inputs: [] },
  { type: 'error', name: 'PaymentTooSmall', inputs: [] },
  { type: 'error', name: 'DirectPayoutFailed', inputs: [] },
] as const;

function topicOf(signature: string): `0x${string}` {
  return toPrefixedHex(keccak_256(utf8ToBytes(signature)));
}

function selectorOf(signature: string): Uint8Array {
  return keccak_256(utf8ToBytes(signature)).subarray(0, 4);
}

const DEPOSIT_ADDRESS_SELECTOR = selectorOf('depositAddress(address,bytes32)');

export const EVM_EVENT_TOPICS = Object.freeze({
  erc20Transfer: topicOf('Transfer(address,address,uint256)'),
  depositDeployed: topicOf('DepositDeployed(address,address,bytes32)'),
  received: topicOf('Received(address,address,address,uint256)'),
  sweepFailed: topicOf('SweepFailed(uint256,address,bytes)'),
  swept: topicOf('Swept(address,address,address,bytes32,uint256,uint256,bool)'),
  payoutDeferred: topicOf('PayoutDeferred(address,address,uint256)'),
});

export function isEip7702Delegation(code: Uint8Array): boolean {
  return (
    code.length === EIP7702_DELEGATION_LENGTH &&
    code[0] === EIP7702_PREFIX_BYTE_0 &&
    code[1] === EIP7702_PREFIX_BYTE_1 &&
    code[2] === EIP7702_PREFIX_BYTE_2
  );
}

export function isSmartContractCode(code: Uint8Array): boolean {
  return code.length > 0 && !isEip7702Delegation(code);
}

export function toTokenAddress({ raw }: AssetRef): `0x${string}` {
  return raw === null ? EVM_ZERO_ADDRESS : formatEip55Address(raw);
}

export async function readFactoryDepositAddress(
  reader: Pick<Eip155Reader, 'call'>,
  factory: string,
  destination: Uint8Array,
  digest: Uint8Array,
): Promise<`0x${string}`> {
  if (destination.length !== 20) throw new RangeError('EVM destination must be 20 bytes');
  if (digest.length !== 32) throw new RangeError('digest must be 32 bytes');
  const data = concatBytes([
    DEPOSIT_ADDRESS_SELECTOR,
    new Uint8Array(12),
    destination,
    digest,
  ]);
  const returnData = await reader.call({ to: factory, data });
  if (returnData.length < 32) {
    throw new Error(`Factory ${factory} did not return a deposit address`);
  }
  return formatEip55Address(returnData.subarray(12, 32));
}

export interface EvmRawLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export function readSweptTotal(
  logs: readonly EvmRawLog[],
  context: {
    readonly factory: string;
    readonly deposit: string;
    readonly asset: string | null;
    readonly digest?: string;
  },
): bigint {
  const factoryLower = context.factory.toLowerCase();
  const depositLower = context.deposit.toLowerCase();
  const assetLower = (context.asset ?? EVM_ZERO_ADDRESS).toLowerCase();
  const digestLower = context.digest?.toLowerCase();
  let total = 0n;
  for (const log of logs) {
    if (log.address.toLowerCase() !== factoryLower) continue;
    if (log.topics[0]?.toLowerCase() !== EVM_EVENT_TOPICS.swept) continue;
    if (log.topics.length < 4) continue;
    const logDeposit = `0x${(log.topics[1] ?? '').slice(-40)}`.toLowerCase();
    const logAsset = `0x${(log.topics[2] ?? '').slice(-40)}`.toLowerCase();
    if (logDeposit !== depositLower || logAsset !== assetLower) continue;
    const data = hexToBytes(log.data);
    if (data.length < 128) continue;
    if (digestLower !== undefined && `0x${bytesToHex(data.subarray(0, 32))}` !== digestLower) {
      continue;
    }
    const merchantAmount = decodeUint256(data, 32);
    const feeAmount = decodeUint256(data, 64);
    total += merchantAmount + feeAmount;
  }
  return total;
}

export { encodeUint256 };
