import { hexToBytes } from '../src/bytes.js';
import { CORE_TERM_TAGS } from '../src/index.js';
import { paymentFields } from './payment-fields.js';

export const USDC = hexToBytes('833589fcd6edb6e08f4c7c32d4f71b54bda02913');

/** The worked example of the spec, `id/SPEC.md`: 100 USDC on Base. */
export const EXAMPLE = {
  fields: paymentFields('eip155', {
    terms: [
      { tag: CORE_TERM_TAGS.asset, value: USDC },
      { tag: CORE_TERM_TAGS.amount, value: hexToBytes('05f5e100') },
      { tag: CORE_TERM_TAGS.quoteExpiry, value: hexToBytes('6955b900') },
    ],
  }),
  payload: hexToBytes(
    '02010102210514a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a11411111111111111111111111111111111111111119f3a6c1e5b7d2048aa61c3f09e4d7b120114833589fcd6edb6e08f4c7c32d4f71b54bda02913020405f5e10003046955b900',
  ),
  id: 'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c',
  digest: '3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437',
  ref: '7W301-Z651K',
} as const;
