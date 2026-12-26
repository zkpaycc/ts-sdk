import { schemeConstants } from '@zkpay/sdk/evm';
import { buildDeployFactoryTx } from '@zkpay/sdk/evm/sweep';
import { deliver, describeFailure } from '../../broadcast.js';
import { CliError, EXIT_CODES } from '../../errors.js';
import type { Report } from '../../output.js';
import type { DeployOutput } from '../family.js';
import { estimateGas } from './gas.js';
import { parseKey } from './key.js';
import { signCall, type EvmNode } from './transaction.js';

async function areDeployed({ reader }: EvmNode): Promise<boolean> {
  const { factory, implementation } = schemeConstants();
  const codes = await Promise.all([factory, implementation].map((each) => reader.getCode(each)));
  return codes.every((code) => code.length > 0);
}

function report(alreadyDeployed: boolean, txHashes: readonly string[]): Report {
  const { factory, implementation } = schemeConstants();
  return {
    data: { family: 'eip155', alreadyDeployed, factory, implementation, txHashes },
    lines: [
      alreadyDeployed ? 'The contracts are on this chain already.' : 'Deployed the contracts.',
      `Factory:        ${factory}`,
      `Implementation: ${implementation}`,
      ...txHashes.map((hash) => `Transaction:    ${hash}`),
    ],
  };
}

/**
 * Deploys the factory in one transaction through Nick's proxy, which gives it the same address on
 * every chain. The factory deploys the implementation itself.
 */
export async function deployAnchors(
  node: EvmNode,
  readKey: () => Promise<string>,
  { clock, stderr }: DeployOutput,
): Promise<Report> {
  if (await areDeployed(node)) return report(true, []);
  const { nickProxy } = schemeConstants();
  if ((await node.reader.getCode(nickProxy)).length === 0) {
    throw new CliError(
      EXIT_CODES.unsupported,
      `Nick's proxy ${nickProxy} is not on this chain, so the factory cannot get its address here`,
    );
  }

  const account = parseKey(await readKey());
  const call = buildDeployFactoryTx(account.address);
  const gas = await estimateGas(call, node.reader);
  const transaction = await signCall({ ...call, gas }, account, node, () => areDeployed(node));
  stderr(`Sending ${transaction.id}`);
  const delivery = await deliver(transaction, clock);
  if (delivery.kind === 'landed' && delivery.result) return report(false, [transaction.id]);
  const problem =
    delivery.kind === 'landed'
      ? `The transaction ${transaction.id} landed, but the contracts are not on this chain`
      : describeFailure(transaction.id, delivery);
  throw new CliError(EXIT_CODES.notConfirmed, problem, { txHashes: [transaction.id] });
}
