import type { CommandArgs } from '../args.js';
import { usageError } from '../errors.js';
import { familyOf } from '../families/index.js';
import type { Io } from '../io.js';
import { readSecret } from '../keys.js';
import type { Report } from '../output.js';
import { decodePayment, openPayment } from '../payment.js';

export async function deployAnchors(args: CommandArgs, io: Io): Promise<Report> {
  const { noDeployReason } = familyOf(decodePayment(args.id));
  if (noDeployReason !== undefined) throw usageError(noDeployReason);
  const { key } = args;
  if (key === undefined) throw usageError('Pass --key file:<path>, env:<VAR> or prompt');
  const { connection } = await openPayment(args);
  if (connection.deployAnchors === undefined) throw usageError('Nothing can be deployed here');
  return await connection.deployAnchors(() => readSecret(key, io), io);
}
