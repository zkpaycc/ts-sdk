import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

export interface SuiSchemeConstants {
  readonly scheme: 1;
  readonly status: 'draft' | 'frozen';
  readonly contractsCommit: string;
  readonly frameworkRev: string;
  readonly packageDigestHex: string;
  readonly registryModule: string;
  readonly registryStruct: string;
  readonly accumulatorRootObjectId: string;
}

export function schemeConstants(): SuiSchemeConstants {
  const {
    status,
    contractsCommit,
    frameworkRev,
    packageDigestHex,
    registryModule,
    registryStruct,
    accumulatorRootObjectId,
  } = SUI_1_SCHEME;
  return {
    scheme: 1,
    status,
    contractsCommit,
    frameworkRev,
    packageDigestHex,
    registryModule,
    registryStruct,
    accumulatorRootObjectId,
  };
}
