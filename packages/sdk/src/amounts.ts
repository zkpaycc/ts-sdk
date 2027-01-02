import { formatDecimalUnits, parseDecimalUnits } from '@zkpay/core';
import { bundledRegistry, type Asset, type RegistryClient } from '@zkpay/registry';
import { findListedAsset, unknownAssetError } from './assets.js';
import { AmountError } from './errors.js';
import { resolveNetwork, type NetworkInput } from './networks.js';

/** In the asset's smallest unit: `'25000000'` is 25 USDC on Base. */
export type AmountInput = string | bigint;

const WHOLE_NUMBER_RE = /^[1-9][0-9]*$/;
const NON_NEGATIVE_INT_RE = /^(?:0|[1-9][0-9]*)$/;
const MAX_AMOUNT = 2n ** 256n - 1n;
const USD_STABLECOINS = new Set(['USDC', 'USDT']);
const UNIT_HELP =
  "a whole number in the asset's smallest unit, as a string or bigint. 25 USDC on Base is '25000000', because USDC has 6 decimals there";

export function toAtomicAmount(amount: AmountInput): bigint {
  const isDigits = typeof amount === 'string' && WHOLE_NUMBER_RE.test(amount);
  if (typeof amount !== 'bigint' && !isDigits) {
    throw new AmountError(`Invalid amount ${JSON.stringify(amount)}. Use ${UNIT_HELP}`);
  }
  const atomic = BigInt(amount);
  if (atomic <= 0n || atomic > MAX_AMOUNT) {
    throw new AmountError(`Amount ${String(atomic)} is out of range. Use ${UNIT_HELP}`);
  }
  return atomic;
}

function findUnit(networkInput: NetworkInput, asset: string, registry: RegistryClient): Asset {
  const network = resolveNetwork(registry, networkInput);
  const listed = findListedAsset(asset, network, registry);
  if (listed === undefined) throw unknownAssetError(asset, registry, network);
  return listed;
}

export function parseAssetAmount(
  decimal: string,
  network: NetworkInput,
  asset: string,
  registry: RegistryClient = bundledRegistry,
): string {
  const { decimals, symbol } = findUnit(network, asset, registry);
  let scaled: bigint;
  try {
    scaled = parseDecimalUnits(decimal, decimals);
  } catch (err: unknown) {
    if (err instanceof AmountError && err.message.startsWith('Amount supports at most')) {
      const fraction = decimal.split('.')[1] ?? '';
      throw new AmountError(
        `${symbol} on ${network} supports at most ${String(decimals)} decimal places, got ${String(fraction.length)}`,
      );
    }
    throw err;
  }
  if (scaled === 0n) throw new AmountError(`Amount "${decimal}" must be greater than zero`);
  if (scaled > MAX_AMOUNT) throw new AmountError(`Amount "${decimal}" is too large`);
  return scaled.toString(10);
}

export function formatAssetAmount(
  smallestUnits: string | bigint,
  network: NetworkInput,
  asset: string,
  registry: RegistryClient = bundledRegistry,
): string {
  const isDigits = typeof smallestUnits === 'string' && NON_NEGATIVE_INT_RE.test(smallestUnits);
  if (typeof smallestUnits !== 'bigint' && !isDigits) {
    throw new AmountError(`Invalid smallest-unit amount ${JSON.stringify(smallestUnits)}`);
  }
  const value = BigInt(smallestUnits);
  const { decimals, symbol } = findUnit(network, asset, registry);
  const minFractionDigits = USD_STABLECOINS.has(symbol.toUpperCase()) ? Math.min(2, decimals) : 0;
  return formatDecimalUnits(value, decimals, { minFractionDigits });
}
