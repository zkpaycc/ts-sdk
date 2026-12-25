import {
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  createAdapterSet,
  type AnyFamilyAdapter,
  type DecodedId,
} from '@zkpay/core';
import { CliError, EXIT_CODES } from '../errors.js';
import { eip155 } from './eip155/index.js';
import type { Family } from './family.js';
import { solana } from './solana/index.js';
import { sui } from './sui/index.js';

const FAMILIES: readonly Family[] = [eip155, solana, sui];
const ADAPTERS = createAdapterSet(FAMILIES.map(({ adapter }) => adapter));

export function findAdapter(familyCode: number): AnyFamilyAdapter | undefined {
  return ADAPTERS.getByCode(familyCode);
}

export function familyOf(id: DecodedId): Family {
  try {
    const adapter = ADAPTERS.forId(id);
    return FAMILIES.find((family) => family.adapter === adapter) as Family;
  } catch (err: unknown) {
    if (err instanceof UnsupportedFamilyError || err instanceof UnsupportedSchemeError) {
      throw new CliError(EXIT_CODES.unsupported, `This version cannot handle the payment. ${err.message}`);
    }
    throw err;
  }
}
