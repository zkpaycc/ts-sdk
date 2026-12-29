import { getSnapshot, createRegistryClient, type RegistryClient } from '@zkpay/registry';
import { AmountError } from './errors.js';
import { resolveNetwork, type NetworkInput } from './networks.js';

/** A whole number of the asset's smallest unit, as digits or a `bigint`: `'25000000'` is 25 USDC on Base. */
export type AmountInput = string | bigint;

const WHOLE_NUMBER_RE = /^[1-9][0-9]*$/;
const NON_NEGATIVE_INT_RE = /^(?:0|[1-9][0-9]*)$/;
const DECIMAL_RE = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const MAX_AMOUNT = 2n ** 256n - 1n;
const USD_STABLECOINS = new Set(['USDC', 'USDT']);
const UNIT_HELP =
  "a whole number in the asset's smallest unit, as a string or bigint. 25 USDC on Base is '25000000', because USDC has 6 decimals there";

/** Reads an amount without converting it. A JavaScript number is refused, because it can lose digits. */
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

function findListedDecimals(
  networkInput: NetworkInput,
  assetInput: string,
  registry: RegistryClient,
): { readonly decimals: number; readonly symbol: string } {
  const network = resolveNetwork(registry, networkInput);
  const byId = registry.getAsset(assetInput);
  if (byId !== undefined && byId.network === network.caip2) {
    return { decimals: byId.decimals, symbol: byId.symbol };
  }
  const listed = registry
    .getSnapshot()
    .assets.find(
      (asset) =>
        asset.network === network.caip2 &&
        (asset.id === assetInput || asset.symbol.toUpperCase() === assetInput.toUpperCase()),
    );
  if (listed === undefined) {
    throw new AmountError(`Unknown asset "${assetInput}" on ${network.name}`);
  }
  return { decimals: listed.decimals, symbol: listed.symbol };
}

/** Converts a human decimal string (e.g. `'25.00'`) into exact smallest-unit integer digits for a registry asset. */
export function parseAssetAmount(
  decimal: string,
  network: NetworkInput,
  asset: string,
  registry: RegistryClient = createRegistryClient(getSnapshot()),
): string {
  if (typeof decimal !== 'string' || !DECIMAL_RE.test(decimal)) {
    throw new AmountError(
      `Invalid decimal amount ${JSON.stringify(decimal)}. Pass a plain positive string like "25.00" with no commas, signs, or whitespace`,
    );
  }
  const { decimals, symbol } = findListedDecimals(network, asset, registry);
  const [whole = '0', fraction = ''] = decimal.split('.');
  if (fraction.length > decimals) {
    throw new AmountError(
      `${symbol} on ${network} supports at most ${String(decimals)} decimal places, got ${String(fraction.length)}`,
    );
  }
  const scaled = BigInt(`${whole}${fraction.padEnd(decimals, '0')}`);
  if (scaled <= 0n || scaled > MAX_AMOUNT) {
    throw new AmountError(`Amount "${decimal}" must be greater than zero`);
  }
  return scaled.toString(10);
}

/** Formats smallest-unit integer digits or `bigint` into an exact decimal string for a registry asset. */
export function formatAssetAmount(
  smallestUnits: string | bigint,
  network: NetworkInput,
  asset: string,
  registry: RegistryClient = createRegistryClient(getSnapshot()),
): string {
  const isDigits = typeof smallestUnits === 'string' && NON_NEGATIVE_INT_RE.test(smallestUnits);
  if (typeof smallestUnits !== 'bigint' && !isDigits) {
    throw new AmountError(`Invalid smallest-unit amount ${JSON.stringify(smallestUnits)}`);
  }
  const value = BigInt(smallestUnits);
  if (value < 0n) {
    throw new AmountError(`Amount ${String(value)} must not be negative`);
  }
  const { decimals, symbol } = findListedDecimals(network, asset, registry);
  if (decimals === 0) return value.toString(10);
  const digits = value.toString(10).padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals);
  const minFraction = USD_STABLECOINS.has(symbol.toUpperCase()) ? Math.min(2, decimals) : 0;
  const trimmed = fraction.replace(/0+$/, '').padEnd(minFraction, '0');
  return trimmed === '' ? whole : `${whole}.${trimmed}`;
}
