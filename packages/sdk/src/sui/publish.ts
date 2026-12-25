import { normalizeSuiAddress } from './address.js';

const MAKE_IMMUTABLE = `${normalizeSuiAddress('0x2')}::package::make_immutable`;

export type TransactionCommand =
  | { readonly kind: 'publish' }
  | {
      readonly kind: 'move-call';
      /** `<package>::<module>::<function>` with the full 32-byte package address. */
      readonly target: string;
      /** Per argument, the index of the command that returned it. `undefined` for any other argument. */
      readonly argumentCommands: readonly (number | undefined)[];
    }
  | { readonly kind: 'other' };

/**
 * A package is immutable when the transaction that published it has exactly two commands: `Publish`,
 * and `0x2::package::make_immutable` on the `UpgradeCap` that `Publish` returned. Any other
 * transaction is no proof. Throws when the commands could not be read.
 */
export function isImmutablePublish(commands: readonly TransactionCommand[] | undefined): boolean {
  if (commands === undefined) {
    throw new Error('The transaction that published the package could not be read');
  }
  const [publish, call] = commands;
  return (
    commands.length === 2 &&
    publish?.kind === 'publish' &&
    call?.kind === 'move-call' &&
    call.target === MAKE_IMMUTABLE &&
    call.argumentCommands[0] === 0
  );
}
