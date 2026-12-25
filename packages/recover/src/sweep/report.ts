import type { CommandArgs } from '../args.js';
import type { UnsignedTransaction } from '../families/family.js';
import type { Report } from '../output.js';
import type { OpenPayment } from '../payment.js';
import { toJson, toLines, type SweepResult } from './result.js';

export type SweepReporter = (
  result: SweepResult,
  more?: {
    readonly data?: object;
    readonly lines?: readonly string[];
    readonly failure?: Report['failure'];
  },
) => Report;

/** Every report of one sweep names the same things, however the sweep ended. */
export function createSweepReporter(
  { family, network, deposit, destination, isNetworkOfPayment }: OpenPayment,
  { tokenAccount }: CommandArgs,
): SweepReporter {
  const where = {
    family: family.adapter.family,
    network: network.caip2,
    depositAddress: deposit.address,
    destination,
    ...(tokenAccount === undefined ? {} : { tokenAccount }),
  };
  const heading = [
    `Network:     ${network.caip2}`,
    `Deposit:     ${deposit.address}`,
    ...(tokenAccount === undefined ? [] : [`From:        ${tokenAccount}`]),
    `Destination: ${destination}`,
    ...(isNetworkOfPayment
      ? []
      : ['The payment is for another network. Make sure that the merchant controls the destination here too.']),
  ];
  return (result, { data = {}, lines = [], failure } = {}) => ({
    data: { ...where, ...toJson(result), txHashes: [], ...data },
    lines: [...heading, ...toLines(result), ...lines],
    ...(failure === undefined ? {} : { failure }),
  });
}

function describeUnsigned(transaction: UnsignedTransaction): readonly string[] {
  if (typeof transaction === 'string') return [`Unsigned transaction (base64): ${transaction}`];
  const fields = Object.entries(transaction).map(([name, value]) => `  ${name}: ${value}`);
  return ['Unsigned transaction:', ...fields];
}

/** `remaining` is what has to wait until these landed. */
export function describeUnsignedSweeps(
  unsigned: readonly UnsignedTransaction[],
  remaining: number,
): { readonly data: object; readonly lines: readonly string[] } {
  const rest = `Run the command again when it landed: ${String(remaining)} more to sign.`;
  return {
    data: { unsigned, remaining },
    lines: [...unsigned.flatMap(describeUnsigned), ...(remaining === 0 ? [] : [rest])],
  };
}
