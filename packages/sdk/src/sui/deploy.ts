import { Transaction } from '@mysten/sui/transactions';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';
import { SUI_1_PUBLISH_KIND_BASE64 } from './schemes/sui-1.publish.gen.js';

export interface CreateRegistryParams {
  readonly packageId: string;
  readonly rootId: string;
  readonly feeCollectorCapId: string;
  readonly sender: string;
}

/**
 * Creates the cold shared `Root`, derives `Registry #0`, and gives `sender` the `FeeCollectorCap`.
 * The gas payment must not start with a reservation of an address balance, or `checkAnchor` refuses
 * the contract for good.
 */
export function buildImmutablePublishTx(sender: string): Transaction {
  const transaction = Transaction.fromKind(SUI_1_PUBLISH_KIND_BASE64);
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  return transaction;
}

/** Calls `create_registry(root, cap)` to derive and share the next `Registry` shard under `rootId`. */
export function buildCreateRegistryTx({
  packageId,
  rootId,
  feeCollectorCapId,
  sender,
}: CreateRegistryParams): Transaction {
  const transaction = new Transaction();
  transaction.moveCall({
    target: `${formatSuiAddress(parseSuiAddress(packageId))}::${SUI_1_SCHEME.registryModule}::create_registry`,
    arguments: [
      transaction.object(formatSuiAddress(parseSuiAddress(rootId))),
      transaction.object(formatSuiAddress(parseSuiAddress(feeCollectorCapId))),
    ],
  });
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  return transaction;
}
