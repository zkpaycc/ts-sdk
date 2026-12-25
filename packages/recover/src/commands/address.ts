import type { CommandArgs } from '../args.js';
import { familyOf } from '../families/index.js';
import { networkOfPayment } from '../network.js';
import type { Report } from '../output.js';
import { decodePayment, formatDestination, openPayment, requireFamilyOptions, verifyPayment } from '../payment.js';

/** On EVM the contract proves itself without an RPC, because its address is the same everywhere. */
export async function address(args: CommandArgs): Promise<Report> {
  const id = decodePayment(args.id);
  const family = familyOf(id);
  requireFamilyOptions(args, family);
  const { anchor, deposit } =
    args.rpc === undefined ? await verifyPayment(id, family) : await openPayment(args);
  const { fields } = id;
  const destination = formatDestination(id, family);
  const { tokenAccounts = {}, registryId } = deposit.extras;
  return {
    data: {
      scheme: `${deposit.family}/${String(fields.scheme)}`,
      network: networkOfPayment(id).caip2,
      anchor: family.adapter.formatAddress(fields.anchor, fields.networkRef),
      anchorSource: anchor.source,
      destination,
      depositAddress: deposit.address,
      extras: deposit.extras,
    },
    lines: [
      `Anchor:      verified (${anchor.source})`,
      `Deposit:     ${deposit.address}`,
      `Destination: ${destination}`,
      ...Object.entries(tokenAccounts).map(([asset, account]) => `Token account (${asset}): ${account}`),
      ...(registryId === undefined ? [] : [`Registry ID: ${registryId}`]),
    ],
  };
}
