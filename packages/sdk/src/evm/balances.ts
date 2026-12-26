import type { AssetRef, Balance, Deposit, Eip155Reader } from '@zkpay/core';
import { concatBytes, hexToBytes } from '@zkpay/core/bytes';
import { BalanceUnreadableError } from '../errors.js';
import { formatEip55Address } from './address.js';
import {
  MULTICALL3_ADDRESS,
  callInOrder,
  hasMulticall3,
  type CallResult,
  type ContractCall,
} from './multicall.js';
import { WORD_LENGTH, decodeUint256 } from './uint256.js';

const BALANCE_OF_SELECTOR = hexToBytes('0x70a08231');
const GET_ETH_BALANCE_SELECTOR = hexToBytes('0x4d2301cc');
const MULTICALL3 = hexToBytes(MULTICALL3_ADDRESS);
const ADDRESS_PADDING = new Uint8Array(12);

function encodeBalanceOf(holder: Uint8Array): Uint8Array {
  return concatBytes([BALANCE_OF_SELECTOR, ADDRESS_PADDING, holder]);
}

/** Multicall3 itself reads the native coin, and each token reads its own balance. */
export function toBalanceCall({ raw }: AssetRef, holder: Uint8Array): ContractCall {
  if (raw !== null) return { target: raw, data: encodeBalanceOf(holder) };
  return {
    target: MULTICALL3,
    data: concatBytes([GET_ETH_BALANCE_SELECTOR, ADDRESS_PADDING, holder]),
  };
}

/** `undefined` when the call failed or the answer is no number. */
export function toBalance(result: CallResult | undefined): bigint | undefined {
  if (result?.success !== true || result.returnData.length < WORD_LENGTH) return undefined;
  return decodeUint256(result.returnData);
}

function requireBalance(asset: AssetRef, result: CallResult | undefined): Balance {
  const amount = toBalance(result);
  if (amount === undefined) throw new BalanceUnreadableError(asset.caip19);
  return { asset, amount };
}

async function readBalance(
  asset: AssetRef,
  { address, raw }: Deposit,
  reader: Eip155Reader,
): Promise<Balance> {
  if (asset.raw === null) return { asset, amount: await reader.getBalance(address) };
  const returnData = await reader.call({
    to: formatEip55Address(asset.raw),
    data: encodeBalanceOf(raw),
  });
  return requireBalance(asset, { success: true, returnData });
}

/** Throws when one balance cannot be read, because a failed read must not look like an empty deposit. */
export async function readBalances(
  deposit: Deposit,
  assets: readonly AssetRef[],
  reader: Eip155Reader,
): Promise<readonly Balance[]> {
  if (assets.length > 1 && (await hasMulticall3(reader))) {
    const calls = assets.map((asset) => toBalanceCall(asset, deposit.raw));
    const results = await callInOrder(reader, calls);
    return assets.map((asset, index) => requireBalance(asset, results[index]));
  }
  return await Promise.all(assets.map((asset) => readBalance(asset, deposit, reader)));
}
