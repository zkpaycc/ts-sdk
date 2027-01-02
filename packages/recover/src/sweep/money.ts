import { MIN_SWEEPABLE_AMOUNT, type AssetRef } from '@zkpay/core';
import type { CommandArgs } from '../args.js';
import { selectAssets, selectToken, type TokenRef } from '../assets.js';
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
  return balances.some((balance) =>
    balance.parts !== undefined
      ? Object.values(balance.parts).some((part) => part >= MIN_SWEEPABLE_AMOUNT)
      : balance.amount >= MIN_SWEEPABLE_AMOUNT,
  );
}

function isToken(asset: AssetRef): asset is TokenRef {
  return asset.raw !== null;
}

async function chooseAssets(
  payment: OpenPayment,
  { tokenAccount, assets }: CommandArgs,
): Promise<readonly AssetRef[]> {
  const source = toAssetSource(payment);
  return tokenAccount === undefined
    ? await selectAssets(source, assets)
    : [await selectToken(source, assets)];
}

async function readFrom(
  payment: OpenPayment,
  { tokenAccount }: CommandArgs,
  assets: readonly AssetRef[],
): Promise<Holdings> {
  const { connection, deposit } = payment;
  const { readTokenAccount } = connection;
  if (tokenAccount === undefined || readTokenAccount === undefined) {
    return await readHoldings(payment, assets);
  }
  const readToken = async (asset: TokenRef): Promise<Holding> => ({
    asset,
    balances: [await readTokenAccount(tokenAccount, asset, deposit)],
  });
  return { held: await Promise.all(assets.filter(isToken).map(readToken)), unread: [] };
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
  args: CommandArgs,
  assets: readonly AssetRef[],
): Promise<Money> {
  return toMoney(await readFrom(payment, args, assets));
}

export async function findMoney(payment: OpenPayment, args: CommandArgs): Promise<Money> {
  const money = await readMoney(payment, args, await chooseAssets(payment, args));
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
