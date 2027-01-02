import type { Balance } from '@zkpay/core';
import type { CommandArgs } from '../args.js';
import { selectAssets } from '../assets.js';
import { EXIT_CODES, messageOf } from '../errors.js';
import { readHoldings, type Holdings } from '../holdings.js';
import { describeAsset, type Report } from '../output.js';
import { openPayment, toAssetSource, type OpenPayment } from '../payment.js';

interface Section {
  readonly data: Readonly<Record<string, unknown>>;
  readonly lines: readonly string[];
}

const NOTHING: Section = { data: {}, lines: [] };

async function readActivity({ connection, deposit }: OpenPayment): Promise<Section> {
  if (connection.listSignatures === undefined) return NOTHING;
  try {
    const recentSignatures = await connection.listSignatures(deposit.address);
    const heading = 'Recent transactions, which can also be about a token that is missing above:';
    return {
      data: { recentSignatures },
      lines:
        recentSignatures.length === 0
          ? []
          : [heading, ...recentSignatures.map((signature) => `  ${signature}`)],
    };
  } catch (err: unknown) {
    const problem = messageOf(err);
    return {
      data: { recentSignatures: null },
      lines: [`The recent transactions could not be read: ${problem}`],
    };
  }
}

function toLine({ asset, amount, parts, account }: Balance, address: string): string {
  const breakdown =
    parts === undefined
      ? ''
      : ` [${Object.entries(parts)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(', ')}]`;
  const holder = account === undefined || account === address ? '' : ` (${account})`;
  return `  ${asset.caip19}${breakdown}: ${String(amount)}${holder}`;
}

function toRow({ asset, amount, parts, account }: Balance) {
  const formattedParts =
    parts === undefined
      ? undefined
      : Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, String(v)]));
  return {
    ...describeAsset(asset),
    amount: String(amount),
    ...(formattedParts === undefined ? {} : { parts: formattedParts }),
    account,
  };
}

function describeHoldings({ held, unread }: Holdings, address: string): Section {
  const balances = held.flatMap((holding) => holding.balances);
  return {
    data: {
      balances: balances.map(toRow),
      unread: unread.map(({ asset, problem }) => ({ asset: asset.caip19, problem })),
    },
    lines: [
      ...balances.map((balance) => toLine(balance, address)),
      ...unread.map(({ asset, problem }) => `  ${asset.caip19}: could not be read: ${problem}`),
    ],
  };
}

export async function balances(args: CommandArgs): Promise<Report> {
  const payment = await openPayment(args);
  const { deposit, destination, network, id } = payment;
  const [holdings, activity] = await Promise.all([
    selectAssets(toAssetSource(payment), args.assets).then((assets) => readHoldings(payment, assets)),
    readActivity(payment),
  ]);
  const { data, lines } = describeHoldings(holdings, deposit.address);
  const message = 'Not every balance could be read.';
  return {
    data: {
      scheme: `${deposit.family}/${String(id.fields.scheme)}`,
      network: network.caip2,
      depositAddress: deposit.address,
      destination,
      ...data,
      ...activity.data,
    },
    lines: [
      `Network:     ${network.caip2}`,
      `Deposit:     ${deposit.address}`,
      `Destination: ${destination}`,
      ...lines,
      ...activity.lines,
    ],
    ...(holdings.unread.length === 0
      ? {}
      : { failure: { exitCode: EXIT_CODES.unreadable, message } }),
  };
}
