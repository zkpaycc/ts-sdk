import type { SuiBalanceBreakdown, SuiCoinObject } from '@zkpay/core';
import { BalanceUnreadableError } from '../errors.js';
import { normalizeSuiAddress } from './address.js';
import type { SuiGrpcNode } from './grpc-node.js';

const COINS_PER_PAGE = 1_000;

export async function listCoins(
  { call }: SuiGrpcNode,
  owner: string,
  coinType: string,
): Promise<readonly SuiCoinObject[]> {
  const readPage = (cursor: string | null) =>
    call((client) => client.listCoins({ owner, coinType, cursor, limit: COINS_PER_PAGE }));

  const coins: SuiCoinObject[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof readPage>> = await readPage(cursor);
    for (const { objectId, version, digest, balance, owner } of page.objects) {
      if (owner.$kind !== 'AddressOwner') continue;
      coins.push({
        coinObjectId: normalizeSuiAddress(objectId),
        version,
        digest,
        balance: BigInt(balance),
      });
    }
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor !== null);
  return coins;
}

/** Asks the service itself, because the client turns a missing balance into 0. */
export async function readBalance(
  { call }: SuiGrpcNode,
  owner: string,
  coinType: string,
): Promise<SuiBalanceBreakdown> {
  const { response } = await call(({ stateService }) =>
    stateService.getBalance({ owner, coinType }),
  );
  const { balance, coinBalance = 0n, addressBalance = 0n } = response.balance ?? {};
  if (balance === undefined || balance !== coinBalance + addressBalance) {
    throw new BalanceUnreadableError(coinType);
  }
  return { totalBalance: balance, coinObjectsBalance: coinBalance, addressBalance };
}
