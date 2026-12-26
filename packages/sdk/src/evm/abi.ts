import type { AssetRef } from '@zkpay/core';
import { parseAbi, zeroAddress, type Address } from 'viem';
import { formatEip55Address } from './address.js';

/** The factory, and the events that a deposit writes. The zero address stands for the native coin. */
export const ZKPAY_DEPOSIT_FACTORY_ABI = parseAbi([
  'function SCHEME_ID() view returns (uint8)',
  'function IMPLEMENTATION() view returns (address)',
  'function depositAddress(address destination, bytes32 digest) view returns (address)',
  'function sweep(address destination, bytes32 digest, address[] assets) returns (address)',
  'function sweepMany((address destination, bytes32 digest, address[] assets, uint256 gasLimit)[] items)',
  'event DepositDeployed(address indexed deposit, address indexed destination, bytes32 indexed digest)',
  'event SweepFailed(uint256 indexed index, address indexed deposit, bytes reason)',
  'event Swept(address indexed asset, address indexed destination, uint256 amount, uint256 fee, bool feeToTreasury)',
  'event PayoutDeferred(address indexed asset, uint256 amount)',
  'error ZeroDestination()',
  'error ZeroTreasury()',
  'error ZeroFactory()',
  'error OnlyFactory()',
  'error Reentrancy()',
  'error DeployFailed()',
  'error RanOutOfGas()',
]);

export function toTokenAddress({ raw }: AssetRef): Address {
  return raw === null ? zeroAddress : formatEip55Address(raw);
}
