import { Transaction } from '@mysten/sui/transactions';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { SUI_1_PUBLISH_KIND_BASE64 } from './schemes/sui-1.publish.gen.js';

/** Creates the `Registry` too, and gives `sender` the `FeeCollectorCap`. */
export function buildImmutablePublishTx(sender: string): Transaction {
  const transaction = Transaction.fromKind(SUI_1_PUBLISH_KIND_BASE64);
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  return transaction;
}
