import type { UnsignedSweep } from '@zkpay/core';
import { formatEip55Address } from '@zkpay/chains/evm';
import {
  buildSweep,
  readSweepOutcome,
  type EvmUnsignedSweepPayload,
} from '@zkpay/chains/evm/sweep';
import { CliError, EXIT_CODES } from '../../errors.js';
import type { Holding, Sweeper, UnsignedTransaction, VerifiedPayment } from '../family.js';
import { dryRun, findGasLimit } from './gas.js';
import { parseKey } from './key.js';
import { signCall, type EvmNode } from './transaction.js';

/** Everybody may sweep, so the dry run can name any sender. */
export const ANY_SENDER = '0x0000000000000000000000000000000000000001';

function toBalances(holdings: readonly Holding[]): Readonly<Record<string, bigint>> {
  return Object.fromEntries(
    holdings.map(({ asset, balances }) => [asset.caip19, balances[0]?.amount ?? 0n]),
  );
}

export async function openSweeper({ id, anchor }: VerifiedPayment, node: EvmNode): Promise<Sweeper> {
  const { reader } = node;
  const factory = formatEip55Address(anchor.anchor);
  if ((await reader.getCode(factory)).length === 0) {
    throw new CliError(
      EXIT_CODES.unsupported,
      `The zkpay factory ${factory} is not on this chain yet. Deploy it first:\n  zkpay-recover deploy-anchors <id> --rpc <url> --key <source>`,
    );
  }

  async function exportOne(sweep: UnsignedSweep): Promise<UnsignedTransaction> {
    const { to, data, value, from } = sweep.payload as EvmUnsignedSweepPayload;
    const gas = await findGasLimit(sweep, reader);
    return {
      ...(from === ANY_SENDER ? {} : { from }),
      ...{ to, data, value: String(value), gas: String(gas) },
    };
  }

  return {
    plan: async (holdings, sender) => {
      const assets = holdings.map(({ asset }) => asset);
      return [await buildSweep(id, anchor, assets, { sender, balances: toBalances(holdings) })];
    },
    simulate: (sweep) => dryRun(sweep, reader),
    exportUnsigned: (sweeps) => Promise.all(sweeps.map(exportOne)),
    parseKey: (secret) => {
      const account = parseKey(secret);
      return {
        address: account.address,
        sign: async (sweep) => {
          const call = sweep.payload as EvmUnsignedSweepPayload;
          const gas = await findGasLimit(sweep, reader);
          return signCall({ ...call, gas }, account, node, (logs) => readSweepOutcome(sweep, logs));
        },
      };
    },
  };
}
