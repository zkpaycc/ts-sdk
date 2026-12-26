import type { AssetRef } from '@zkpay/core';

export function requireDistinctAssets(assets: readonly AssetRef[], role = 'asset'): void {
  const ids = assets.map(({ caip19 }) => caip19);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) throw new RangeError(`Duplicate ${role} ${repeated}`);
}
