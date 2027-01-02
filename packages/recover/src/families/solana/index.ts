import { AddressError } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import {
  createSolanaRpcReader,
  formatSolanaAddress,
  parseSolanaAddress,
  readSolanaTokenStandard,
  solanaAdapter,
} from '@zkpay/chains/solana';
import type { Family } from '../family.js';
import { createSweeper } from './sweeper.js';
import { readTokenAccount } from './token-account.js';

const MOST_SIGNATURES = 10;

function isAddress(text: string): boolean {
  try {
    parseSolanaAddress(text);
    return true;
  } catch (err: unknown) {
    if (err instanceof AddressError) return false;
    throw err;
  }
}

export const solana: Family = {
  adapter: solanaAdapter,
  noDeployReason:
    'The zkpay program of a Solana payment belongs to one address, and only the key of that address could deploy it there. That key is destroyed when a deployment is final, so nobody can deploy it on another cluster.',
  connect({ networkRef }, { rpc }) {
    const genesisHash = formatSolanaAddress(hexToBytes(networkRef));
    const reader = createSolanaRpcReader(rpc, { genesisHash });
    return {
      reader,
      /** The reader itself compares the cluster before the first answer counts. */
      requireNetwork: async () => {
        await reader.getGenesisHash();
      },
      openSweeper: (payment) => Promise.resolve(createSweeper(payment, reader)),
      readTokenStandard: async (token) =>
        isAddress(token) ? await readSolanaTokenStandard(token, reader) : null,
      readTokenAccount: (account, token, deposit) =>
        readTokenAccount(account, token, deposit, reader),
      listSignatures: (address) =>
        reader.getSignaturesForAddress(address, { limit: MOST_SIGNATURES }),
    };
  },
};
