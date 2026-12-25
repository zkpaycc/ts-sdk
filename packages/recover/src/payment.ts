import { parse, type AnchorCheck, type DecodedId } from '@zkpay/core';
import { WrongNetworkError } from '@zkpay/sdk';
import type { AssetNetwork } from '@zkpay/sdk/mint';
import type { AssetSource } from './assets.js';
import type { CommandArgs } from './args.js';
import { CliError, EXIT_CODES, messageOf, usageError } from './errors.js';
import { familyOf } from './families/index.js';
import type { Connection, Family, VerifiedPayment } from './families/family.js';
import { networkOfPayment, parseEvmNetwork } from './network.js';
import { missingRpcError } from './rpc.js';

/** A payment on the network where its money is. */
export interface OpenPayment extends VerifiedPayment {
  readonly family: Family;
  readonly connection: Connection;
  readonly network: AssetNetwork;
  readonly isNetworkOfPayment: boolean;
  readonly destination: string;
}

export function decodePayment(text: string): DecodedId {
  const parsed = parse(text);
  if (parsed.kind === 'id') return parsed.id;
  if (parsed.kind === 'error') {
    const { message, code, rule } = parsed.error;
    throw new CliError(EXIT_CODES.invalidId, `The payment id is invalid: ${message}`, { code, rule });
  }
  throw new CliError(
    EXIT_CODES.invalidId,
    'This is no payment id. It starts with zkpay1, or it is a link that ends in /p/<id> or /x/<id>',
  );
}

function wrongNetworkError({ actual }: WrongNetworkError, network: AssetNetwork): CliError {
  const hint = actual.startsWith('eip155:')
    ? `\nIf the money was sent on ${actual} by mistake, add --network ${actual}.`
    : '';
  return new CliError(
    EXIT_CODES.unsupported,
    `The RPC serves ${actual}, not ${network.caip2}. Nothing was sent.${hint}`,
  );
}

async function connect(
  family: Family,
  network: AssetNetwork,
  rpc: string,
  historyRpc: string | undefined,
): Promise<Connection> {
  const connection = family.connect(network, { rpc, historyRpc });
  try {
    await connection.requireNetwork();
    return connection;
  } catch (err: unknown) {
    throw err instanceof WrongNetworkError ? wrongNetworkError(err, network) : err;
  }
}

function anchorError(
  check: Exclude<AnchorCheck, { readonly status: 'verified' }>,
  family: Family,
  network: AssetNetwork,
): CliError {
  if (check.reason === 'no-reader') return missingRpcError(network.caip2);
  if (check.status === 'unchecked') {
    return new CliError(
      EXIT_CODES.unreadable,
      `The contract of this payment could not be checked: ${messageOf(check.cause)}\nNothing was sent.`,
    );
  }
  const why = check.reason === 'not-deployed' ? family.noDeployReason : undefined;
  return new CliError(
    EXIT_CODES.unsupported,
    [`This is not a zkpay contract that this version knows (${check.reason}). Nothing was sent.`, why]
      .filter((line) => line !== undefined)
      .join('\n'),
    { reason: check.reason },
  );
}

/** Derives the payment address, but only for a contract that proved to be the zkpay one. */
export async function verifyPayment(
  id: DecodedId,
  family: Family,
  connection?: Connection,
): Promise<VerifiedPayment> {
  const { adapter } = family;
  const context = connection === undefined ? {} : { reader: connection.reader };
  const check = await adapter.checkAnchor(id, context);
  if (check.status !== 'verified') throw anchorError(check, family, networkOfPayment(id));
  return { id, anchor: check.anchor, deposit: await adapter.deriveDeposit(id, check.anchor) };
}

export function formatDestination({ fields }: DecodedId, { adapter }: Family): string {
  return adapter.formatAddress(fields.destination, fields.networkRef);
}

/** Refuses options that this family has no use for, instead of ignoring them. */
export function requireFamilyOptions(
  { network, historyRpc, tokenAccount }: CommandArgs,
  { adapter }: Family,
): void {
  if (network !== undefined && adapter.family !== 'eip155') {
    throw usageError('--network works only for payments on EVM networks');
  }
  if (historyRpc !== undefined && adapter.family !== 'sui') {
    throw usageError('--history-rpc works only for payments on Sui');
  }
  if (tokenAccount !== undefined && adapter.family !== 'solana') {
    throw usageError('--token-account works only for payments on Solana');
  }
}

export async function openPayment(args: CommandArgs): Promise<OpenPayment> {
  const id = decodePayment(args.id);
  const family = familyOf(id);
  requireFamilyOptions(args, family);
  const home = networkOfPayment(id);
  const network = args.network === undefined ? home : parseEvmNetwork(args.network);
  if (args.rpc === undefined) throw missingRpcError(network.caip2);
  const connection = await connect(family, network, args.rpc, args.historyRpc);
  return {
    ...(await verifyPayment(id, family, connection)),
    ...{ family, connection, network },
    isNetworkOfPayment: network.caip2 === home.caip2,
    destination: formatDestination(id, family),
  };
}

export function toAssetSource(payment: OpenPayment): AssetSource {
  const { id, family, connection, network, isNetworkOfPayment } = payment;
  return {
    ...{ id, network, isNetworkOfPayment },
    adapter: family.adapter,
    readTokenStandard: connection.readTokenStandard,
  };
}
