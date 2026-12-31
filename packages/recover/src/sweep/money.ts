import type { AssetRef } from '@zkpay/core';
import type { CommandArgs } from '../args.js';
import { selectAssets, selectToken } from '../assets.js';
import { CliError, EXIT_CODES } from '../errors.js';
import type { Holding } from '../families/family.js';
import { readHoldings, type Holdings } from '../holdings.js';
import { toAssetSource, type OpenPayment } from '../payment.js';
import { toJson, toLines, type OpenAsset } from './result.js';

export interface Money {
  readonly holdings: readonly Holding[];
  readonly unread: readonly OpenAsset[];
}

/** The contract leaves a single unit alone, because its fee would take it. */
function isWorthSweeping({ balances }: Holding): boolean {
  return balances.some(({ amount }) => amount > 1n);
}

async function readChosen(
  payment: OpenPayment,
  { tokenAccount, assets }: CommandArgs,
): Promise<Holdings> {
  const { connection, deposit } = payment;
  const source = toAssetSource(payment);
  if (tokenAccount === undefined || connection.readTokenAccount === undefined) {
    return await readHoldings(payment, await selectAssets(source, assets));
  }
  const asset = await selectToken(source, assets);
  const balance = await connection.readTokenAccount(tokenAccount, asset, deposit);
  return { held: [{ asset, balances: [balance] }], unread: [] };
}

function toMoney({ held, unread }: Holdings): Money {
  return {
    holdings: held.filter(isWorthSweeping),
    unread: unread.map(({ asset, problem }) => {
      return { asset, reason: 'balance-unreadable', detail: problem };
    }),
  };
}

export async function readMoney(
  payment: OpenPayment,
  assets: readonly AssetRef[],
): Promise<Money> {
  return toMoney(await readHoldings(payment, assets));
}

export async function findMoney(payment: OpenPayment, args: CommandArgs): Promise<Money> {
  const money = toMoney(await readChosen(payment, args));
  const { holdings, unread: open } = money;
  if (holdings.length > 0) return money;
  if (open.length === 0) {
    throw new CliError(
      EXIT_CODES.nothingToSweep,
      'Nothing to sweep: no asset holds more than one unit',
    );
  }
  const result = { swept: [], open };
  throw new CliError(
    EXIT_CODES.unreadable,
    ['Nothing was sent, because not every balance could be read:', ...toLines(result)].join('\n'),
    { unconfirmed: toJson(result).unconfirmed },
  );
}
