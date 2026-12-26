import { toPrefixedHex } from '../../bytes.js';
import { chainNumberRules } from './chain-number.js';
import { fieldRule, nonZeroOfLength, ofLength, type FamilyRules } from './rules.js';

export const eip155: FamilyRules = {
  ...chainNumberRules('eip155'),
  schemes: {
    1: {
      anchor: fieldRule('F-eip155-2', 'ID_ANCHOR', 'eip155/1 anchor must be 20 bytes', ofLength(20)),
      destination: fieldRule(
        'F-eip155-3',
        'ID_DESTINATION',
        'eip155/1 destination must be a non-zero 20-byte EVM address',
        nonZeroOfLength(20),
      ),
      asset: fieldRule(
        'F-eip155-4',
        'ID_TERM_VALUE',
        'eip155/1 asset term must be a non-zero 20-byte ERC-20 address',
        nonZeroOfLength(20),
      ),
    },
  },
  slip44: 60,
  tokenToCaip19: (asset) => `erc20:${toPrefixedHex(asset)}`,
};
