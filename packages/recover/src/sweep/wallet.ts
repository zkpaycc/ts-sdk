import type { AnyFamilyAdapter } from '@zkpay/core';
import type { CommandArgs } from '../args.js';
import { usageError } from '../errors.js';
import type { Family } from '../families/family.js';
import type { Io } from '../io.js';
import type { KeySource } from '../keys.js';

export type Wallet = { readonly key: KeySource } | { readonly sender: string };

function isAddress(text: string, adapter: AnyFamilyAdapter): boolean {
  try {
    adapter.parseAddress(text);
    return true;
  } catch {
    return false;
  }
}

function chooseSender({ key, sender }: CommandArgs, { adapter, anySender }: Family): string {
  if (key !== undefined) throw usageError('Pass either --key or --print-unsigned');
  const wallet = sender ?? anySender;
  if (wallet === undefined) {
    throw usageError('Here --print-unsigned needs --sender: the wallet that will sign and pay the fee');
  }
  if (!isAddress(wallet, adapter)) throw usageError('--sender is not an address on this network');
  return wallet;
}

export function chooseWallet(args: CommandArgs, family: Family, { ask }: Io): Wallet {
  const { key, sender, printUnsigned, yes } = args;
  if (printUnsigned) return { sender: chooseSender(args, family) };
  if (sender !== undefined) throw usageError('--sender works only with --print-unsigned');
  if (key === undefined) {
    throw usageError('Pass --key file:<path>, env:<VAR> or prompt, or --print-unsigned to sign elsewhere');
  }
  if (!yes && ask === undefined) {
    throw usageError('There is no terminal to confirm in. Pass --yes to send without asking, or --print-unsigned to only see the transaction');
  }
  return { key };
}
