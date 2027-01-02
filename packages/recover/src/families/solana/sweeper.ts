import type { FetchSolanaReader } from '@zkpay/chains/solana';
import { buildSweep, simulateSweep } from '@zkpay/chains/solana/sweep';
import type { Holding, Sweeper, VerifiedPayment } from '../family.js';
import { parseKey } from './key.js';
import { exportSweep, signSweep } from './transaction.js';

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
