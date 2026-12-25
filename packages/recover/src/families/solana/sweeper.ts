import type { FetchSolanaReader } from '@zkpay/sdk/solana';
import { buildSweep, simulateSweep } from '@zkpay/sdk/solana/sweep';
import type { Holding, Sweeper, VerifiedPayment } from '../family.js';
import { parseKey } from './key.js';
import { exportSweep, signSweep } from './transaction.js';

/** One transaction for each asset, so that one which cannot be paid out does not stop the others. */
export function createSweeper(
  { id, anchor }: VerifiedPayment,
  { request }: FetchSolanaReader,
): Sweeper {
  function toSweep({ asset, balances: [balance] }: Holding, sender: string) {
    const { amount = 0n, account } = balance ?? {};
    const isToken = asset.raw !== null && account !== undefined;
    const detail = { asset, amount, ...(isToken ? { tokenAccount: account } : {}) };
    return buildSweep(id, anchor, [asset], { sender, assetDetails: [detail] });
  }

  return {
    plan: (holdings, sender) =>
      Promise.resolve(holdings.map((holding) => toSweep(holding, sender))),
    simulate: (sweep) => simulateSweep(sweep, { request }),
    exportUnsigned: (sweeps) => Promise.all(sweeps.map((sweep) => exportSweep(sweep, request))),
    parseKey: async (secret) => {
      const signer = await parseKey(secret);
      return { address: signer.address, sign: (sweep) => signSweep(sweep, signer, request) };
    },
  };
}
