import { Transaction } from '@mysten/sui/transactions';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { SUI_1_PUBLISH_KIND_BASE64 } from './schemes/sui-1.publish.gen.js';

/**
 * Creates the `Registry` too, and gives `sender` the `FeeCollectorCap`. The gas payment must not
 * start with a reservation of an address balance, or `checkAnchor` refuses the contract for good.
 */
export function buildImmutablePublishTx(sender: string): Transaction {
  const transaction = Transaction.fromKind(SUI_1_PUBLISH_KIND_BASE64);
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  return transaction;
}
