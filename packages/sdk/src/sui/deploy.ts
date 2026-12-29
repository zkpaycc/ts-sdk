import { Transaction } from '@mysten/sui/transactions';
import { formatSuiAddress, parseSuiAddress } from './address.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

function startTransaction(sender: string): Transaction {
  const transaction = new Transaction();
  transaction.setSender(formatSuiAddress(parseSuiAddress(sender)));
  return transaction;
}

export function buildImmutablePublishTx(sender: string): Transaction {
  const { modulesBase64, dependencies } = SUI_1_SCHEME;
  const transaction = startTransaction(sender);
  const upgradeCap = transaction.publish({
    modules: [...modulesBase64],
    dependencies: [...dependencies],
  });
  transaction.moveCall({ target: '0x2::package::make_immutable', arguments: [upgradeCap] });
  return transaction;
}

/** Needs its own transaction, because the package has to be on chain already. */
export function buildCreateRegistryTx(sender: string, packageId: string): Transaction {
  const { registryModule, treasury } = SUI_1_SCHEME;
  const transaction = startTransaction(sender);
  transaction.moveCall({
    target: `${formatSuiAddress(parseSuiAddress(packageId))}::${registryModule}::create_registry`,
    arguments: [transaction.pure.address(treasury)],
  });
  return transaction;
}
