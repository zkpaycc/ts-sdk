import type { SuiCoinObject, SuiReader } from '@zkpay/core';
import { normalizeSuiAddress } from './address.js';
import { balanceQuery, coinsQuery, type CoinPage } from './graphql-coins.js';
import { objectQuery, packageQuery } from './graphql-objects.js';
import { chainIdentifierQuery, createGraphqlClient, type SuiGraphqlOptions } from './graphql.js';

/**
 * Reads over `fetch` from a Sui GraphQL endpoint, without a chain library. Several URLs are asked in
 * turn until one answers.
 */
export function createSuiGraphqlReader(
  endpoint: string | readonly string[],
  options?: SuiGraphqlOptions,
): SuiReader {
  const { ask } = createGraphqlClient(endpoint, options);

  async function listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]> {
    const coins: SuiCoinObject[] = [];
    let cursor: string | null = null;
    do {
      const page: CoinPage = await ask(coinsQuery(owner, coinType, cursor));
      coins.push(...page.coins);
      cursor = page.nextCursor;
    } while (cursor !== null);
    return coins;
  }

  return {
    chainIdentifier: () => ask(chainIdentifierQuery),
    getObject: async (id) => ask(objectQuery(normalizeSuiAddress(id))),
    getPackage: async (id) => ask(packageQuery(normalizeSuiAddress(id))),
    getBalance: async (owner, coinType) => ask(balanceQuery(normalizeSuiAddress(owner), coinType)),
    listCoins: async (owner, coinType) => listCoins(normalizeSuiAddress(owner), coinType),
  };
}
