import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

export interface SuiSchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly frameworkRev: string;
  readonly packageDigestHex: string;
  readonly registryModule: string;
  readonly registryStruct: string;
  readonly freezeListObjectId: string;
  readonly accumulatorRootObjectId: string;
  readonly treasury: string;
}

/** The package that every `sui/1` anchor has to come from, and where its fees go. */
export function schemeConstants(): SuiSchemeConstants {
  const {
    status,
    contractsCommit,
    frameworkRev,
    packageDigestHex,
    registryModule,
    registryStruct,
    freezeListObjectId,
    accumulatorRootObjectId,
    treasury,
  } = SUI_1_SCHEME;
  return {
    scheme: 1,
    status,
    contractsCommit,
    frameworkRev,
    packageDigestHex,
    registryModule,
    registryStruct,
    freezeListObjectId,
    accumulatorRootObjectId,
    treasury,
  };
}
