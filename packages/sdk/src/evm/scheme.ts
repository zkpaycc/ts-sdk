import { hexToBytes } from '@zkpay/core/bytes';
import { formatEip55Address } from './address.js';
import { computeCreate2Address } from './create2.js';
import { EIP155_1_SCHEME } from './schemes/eip155-1.gen.js';

export interface Eip155SchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly factory: string;
  readonly factoryBytes: Uint8Array;
  readonly implementation: string;
  readonly implementationBytes: Uint8Array;
  readonly treasury: string;
  readonly nickProxy: string;
  readonly saltFactory: string;
  readonly factoryInitcodeHash: string;
  readonly implementationInitcodeHash: string;
  /** Gas that the contract keeps back for the fee transfer. */
  readonly feeGas: number;
  readonly feeOverhead: number;
}

const IMPLEMENTATION_SALT = new Uint8Array(32);

const factoryBytes = computeCreate2Address(
  hexToBytes(EIP155_1_SCHEME.nickProxy),
  hexToBytes(EIP155_1_SCHEME.saltFactory),
  hexToBytes(EIP155_1_SCHEME.factoryInitcodeHash),
);
const implementationBytes = computeCreate2Address(
  factoryBytes,
  IMPLEMENTATION_SALT,
  hexToBytes(EIP155_1_SCHEME.implementationInitcodeHash),
);

/** The addresses come from the initcode hashes, so they are the same on every EVM chain. */
export function schemeConstants(): Eip155SchemeConstants {
  return {
    scheme: 1,
    status: EIP155_1_SCHEME.status,
    contractsCommit: EIP155_1_SCHEME.contractsCommit,
    factory: formatEip55Address(factoryBytes),
    factoryBytes: factoryBytes.slice(),
    implementation: formatEip55Address(implementationBytes),
    implementationBytes: implementationBytes.slice(),
    treasury: EIP155_1_SCHEME.treasury,
    nickProxy: EIP155_1_SCHEME.nickProxy,
    saltFactory: EIP155_1_SCHEME.saltFactory,
    factoryInitcodeHash: EIP155_1_SCHEME.factoryInitcodeHash,
    implementationInitcodeHash: EIP155_1_SCHEME.implementationInitcodeHash,
    feeGas: EIP155_1_SCHEME.feeGas,
    feeOverhead: EIP155_1_SCHEME.feeOverhead,
  };
}
