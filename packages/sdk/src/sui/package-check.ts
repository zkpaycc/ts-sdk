import { base64 } from '@scure/base';
import type { AnchorFailure, SuiPackageInfo } from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import { SUI_ADDRESS_LENGTH, normalizeSuiAddress, parseSuiAddress } from './address.js';
import { patchMoveModuleSelfAddress } from './move-module.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const { modulesBase64, registryModule, registryStruct } = SUI_1_SCHEME;
const COMPILED_MODULE = base64.decode(modulesBase64[0] ?? '');
const REGISTRY_TYPE = `::${registryModule}::${registryStruct}`;

/** `null` when the object is of another type than a `Registry`. */
export function parseRegistryPackageId(type: string): string | null {
  const packageId = type.slice(0, -REGISTRY_TYPE.length);
  return type.endsWith(REGISTRY_TYPE) && /^0x[0-9a-f]{1,64}$/i.test(packageId)
    ? normalizeSuiAddress(packageId)
    : null;
}

const ALLOWED_LINKAGE = new Set([
  normalizeSuiAddress('0x1'),
  normalizeSuiAddress('0x2'),
]);

export function findPackageFailure(
  packageId: string,
  { modules, immutable, linkage }: SuiPackageInfo,
): AnchorFailure | undefined {
  if (!immutable) return 'not-immutable';
  if (linkage !== undefined) {
    const self = normalizeSuiAddress(packageId);
    const hasUnexpectedLink = linkage.some((entry) => {
      const normalized = normalizeSuiAddress(entry);
      return normalized !== self && !ALLOWED_LINKAGE.has(normalized);
    });
    if (hasUnexpectedLink) return 'code-mismatch';
  }
  const expected = patchMoveModuleSelfAddress(COMPILED_MODULE, parseSuiAddress(packageId));
  const { [registryModule]: actual, ...others } = modules;
  return actual !== undefined && Object.keys(others).length === 0 && bytesEqual(actual, expected)
    ? undefined
    : 'code-mismatch';
}

/** The BCS bytes of a `Registry` are its object id and its treasury. */
export function decodeRegistryTreasury(
  contents: Uint8Array | undefined,
  registryId: Uint8Array,
): Uint8Array {
  if (
    contents?.length !== 2 * SUI_ADDRESS_LENGTH ||
    !bytesEqual(contents.subarray(0, SUI_ADDRESS_LENGTH), registryId)
  ) {
    throw new RangeError('The contents of the Registry are missing or belong to another object');
  }
  return contents.slice(SUI_ADDRESS_LENGTH);
}
