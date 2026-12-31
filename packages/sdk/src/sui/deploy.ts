import { Transaction } from '@mysten/sui/transactions';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

/** Creates the `Registry` too, and gives `sender` the `FeeCollectorCap`. */
export function buildImmutablePublishTx(sender: string): Transaction {
  const { modulesBase64, dependencies } = SUI_1_SCHEME;
  const transaction = new Transaction();
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  const upgradeCap = transaction.publish({
    modules: [...modulesBase64],
    dependencies: [...dependencies],
  });
  transaction.moveCall({ target: '0x2::package::make_immutable', arguments: [upgradeCap] });
  return transaction;
}
