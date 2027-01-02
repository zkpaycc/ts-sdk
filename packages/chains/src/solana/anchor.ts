import {
  FAMILY_CODES,
  UnsupportedAnchorError,
  type AnchorCheck,
  type AnchorFailure,
  type DecodedId,
  type ListedDeployment,
  type SchemeConstants,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import type { SolanaReader } from '../types.js';
import { formatSolanaAddress } from './address.js';
import { checkProgramCode, readProgramDataAddress } from './program-check.js';
import { schemeConstants } from './scheme.js';

export function deploymentConstants({ anchor, treasury }: ListedDeployment): SchemeConstants {
  const constants = schemeConstants();
  if (treasury !== constants.treasury) {
    throw new UnsupportedAnchorError(
      `This version of @zkpay/chains does not know the program ${anchor}. Update @zkpay/chains to the latest version.`,
      'anchor-mismatch',
    );
  }
  return { ...constants, programId: anchor };
}

function unsupported(reason: AnchorFailure): AnchorCheck {
  return { status: 'unsupported', reason };
}

async function checkOnChain({ fields }: DecodedId, reader: SolanaReader): Promise<AnchorCheck> {
  if ((await reader.getGenesisHash()) !== formatSolanaAddress(fields.networkRef)) {
    return unsupported('network-mismatch');
  }
  const programId = formatSolanaAddress(fields.anchor);
  const program = await reader.getAccountInfo(programId);
  if (program === null) return unsupported('not-deployed');
  const programData = readProgramDataAddress(program);
  if (programData === null) return unsupported('anchor-mismatch');
  const code = checkProgramCode(await reader.getAccountInfo(programData));
  if (!code.ok) return unsupported(code.reason);

  const anchor = issueVerifiedAnchor({
    family: 'solana',
    scheme: 1,
    anchor: fields.anchor,
    network: fields.networkRef,
    source: 'chain',
    constants: {
      ...schemeConstants(),
      programId,
      programData,
      deploySlot: code.deploySlot.toString(10),
    },
  });
  return { status: 'verified', anchor };
}

export async function checkAnchor(id: DecodedId, reader?: SolanaReader): Promise<AnchorCheck> {
  if (id.fields.family !== FAMILY_CODES.solana) return unsupported('anchor-mismatch');
  if (id.fields.scheme !== 1) return unsupported('unknown-scheme');
  if (reader === undefined) return { status: 'unchecked', reason: 'no-reader' };
  try {
    return await checkOnChain(id, reader);
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
