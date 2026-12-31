import { Transaction } from '@mysten/sui/transactions';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

/** Creates the `Registry` too, and gives `sender` the `FeeCollectorCap`. */
export function buildImmutablePublishTx(sender: string): Transaction {
  const transaction = Transaction.fromKind(SUI_1_SCHEME.publishKindBase64);
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  return transaction;
}
