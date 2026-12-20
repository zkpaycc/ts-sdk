import { SuiGrpcClient, type SuiGrpcClientOptions } from '@mysten/sui/grpc';
import type {
  SuiBalanceBreakdown,
  SuiCoinObject,
  SuiObjectInfo,
  SuiPackageInfo,
  SuiReader,
} from '@zkpay/core';
import { normalizeSuiAddress, type SuiObjectMetadata } from './index.js';

export interface SuiGrpcReaderOptions {
  readonly network?: SuiGrpcClientOptions['network'];
}

/**
 * Optional `@mysten/sui` gRPC-backed `SuiReader` (`SDK-07`, `D-91`).
 * Lives behind `@zkpay/family-sui/grpc` so the root entry carries zero `@mysten/sui` dependency.
 */
export function createSuiGrpcReader(
  baseUrl: string,
  opts?: SuiGrpcReaderOptions,
): SuiReader & { readonly client: SuiGrpcClient } {
  const client = new SuiGrpcClient({
    baseUrl,
    network: opts?.network ?? 'mainnet',
  });

  return {
    client,

    async chainIdentifier(): Promise<string> {
      const res = await client.getChainIdentifier();
      return res.chainIdentifier;
    },

    async getObject(id: string): Promise<SuiObjectInfo | null> {
      const normalized = normalizeSuiAddress(id);
      try {
        const res = await client.getObject({ objectId: normalized });
        const obj = res.object;
        const ownerKind = obj.owner.$kind;
        const meta: SuiObjectMetadata = {
          ownerType: ownerKind,
        };
        return {
          objectId: normalizeSuiAddress(obj.objectId),
          type: obj.type,
          content: meta,
        };
      } catch {
        return null;
      }
    },

    async getPackage(id: string): Promise<SuiPackageInfo | null> {
      const normalized = normalizeSuiAddress(id);
      try {
        const call = await client.ledgerService.getObject({
          objectId: normalized,
          readMask: {
            paths: ['object_id', 'previous_transaction', 'package.storage_id', 'package.modules'],
          },
        });
        const obj = call.response.object;
        const pkg = obj?.package;
        if (pkg === undefined) return null;

        const modules: Record<string, Uint8Array> = {};
        for (const mod of pkg.modules) {
          if (mod.name !== undefined && mod.contents !== undefined) {
            modules[mod.name] = mod.contents;
          }
        }

        // Check package's publish transaction for any surviving UpgradeCap
        let upgradeCapId: string | null = null;
        const prevTx = obj?.previousTransaction;
        if (typeof prevTx === 'string' && prevTx.length > 0) {
          const txRes = await client.getTransaction({
            digest: prevTx,
            include: { effects: true, objectTypes: true },
          });
          const txRecord = txRes.$kind === 'Transaction' ? txRes.Transaction : txRes.FailedTransaction;
          const changed = txRecord.effects.changedObjects;
          const typesMap = txRecord.objectTypes;
          for (const ch of changed) {
            const typeStr = typesMap[ch.objectId] ?? '';
            if (typeStr.endsWith('::package::UpgradeCap') && ch.idOperation === 'Created') {
              const liveCap = await this.getObject(ch.objectId);
              if (liveCap !== null) {
                upgradeCapId = liveCap.objectId;
                break;
              }
            }
          }
        }

        return {
          packageId: normalizeSuiAddress(pkg.storageId ?? normalized),
          modules,
          upgradeCapId,
        };
      } catch {
        return null;
      }
    },

    async listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const out: SuiCoinObject[] = [];
      let cursor: string | null | undefined = null;
      for (;;) {
        const page = await client.listCoins({
          owner: normalizedOwner,
          coinType,
          cursor,
        });
        for (const coin of page.objects) {
          out.push({
            coinObjectId: normalizeSuiAddress(coin.objectId),
            version: coin.version,
            digest: coin.digest,
            balance: BigInt(coin.balance),
          });
        }
        if (!page.hasNextPage || page.cursor === null) {
          break;
        }
        cursor = page.cursor;
      }
      return out;
    },

    async getBalance(owner: string, coinType: string): Promise<SuiBalanceBreakdown> {
      const normalizedOwner = normalizeSuiAddress(owner);
      const res = await client.getBalance({ owner: normalizedOwner, coinType });
      return {
        totalBalance: BigInt(res.balance.balance),
        coinObjectsBalance: BigInt(res.balance.coinBalance),
        addressBalance: BigInt(res.balance.addressBalance),
      };
    },
  };
}
