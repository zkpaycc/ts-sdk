import type { SuiCoinObject, SuiReader } from '../types.js';
import { normalizeSuiAddress } from './address.js';
import { balanceQuery, coinsQuery, type CoinPage } from './graphql-coins.js';
import { coinMetadataQuery, objectQuery, publishQuery } from './graphql-objects.js';
import { chainIdentifierQuery, createGraphqlClient, type SuiGraphqlOptions } from './graphql.js';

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
    getPublishTransaction: async (id) => ask(publishQuery(normalizeSuiAddress(id))),
    getBalance: async (owner, coinType) => ask(balanceQuery(normalizeSuiAddress(owner), coinType)),
    listCoins: async (owner, coinType) => listCoins(normalizeSuiAddress(owner), coinType),
    getCoinMetadata: async (coinType) => ask(coinMetadataQuery(coinType)),
  };
}
