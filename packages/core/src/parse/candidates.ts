import { parsePaymentRef } from '../id/digest.js';
import { familiesOfAddress } from './address-shapes.js';
import type { Candidate } from './types.js';

const HEX_HASH = /^(0x)?([0-9a-f]{64})$/i;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const PAYMENT_REF = /^[0-9A-Za-z]{5}[- ]?[0-9A-Za-z]{5}$/;

function familiesOfTxHash(text: string): readonly string[] {
  const hex = HEX_HASH.exec(text);
  if (hex !== null) return hex[1] === undefined ? ['tron', 'tvm'] : ['eip155'];
  if (!BASE58.test(text)) return [];
  if (text.length >= 86 && text.length <= 90) return ['solana'];
  return text.length === 43 || text.length === 44 ? ['sui', 'near'] : [];
}

function txHashes(text: string): readonly Candidate[] {
  const families = familiesOfTxHash(text);
  if (families.length === 0) return [];
  return [{ kind: 'txHash', families, hash: HEX_HASH.test(text) ? text.toLowerCase() : text }];
}

function addresses(text: string): readonly Candidate[] {
  return familiesOfAddress(text).map((family) => ({
    kind: 'address',
    family,
    address: family === 'sui' ? text.toLowerCase() : text,
  }));
}

function paymentRefs(text: string): readonly Candidate[] {
  if (!PAYMENT_REF.test(text)) return [];
  try {
    return [{ kind: 'paymentRef', ref: parsePaymentRef(text), needsServer: true }];
  } catch {
    return [];
  }
}

function digests(text: string): readonly Candidate[] {
  const digest = HEX_HASH.exec(text)?.[2]?.toLowerCase();
  return digest === undefined ? [] : [{ kind: 'digest', digest, needsServer: true }];
}

/** Everything the text can be by its shape. Those that need the zkpay API come last. */
export function findCandidates(text: string): readonly Candidate[] {
  return [...txHashes(text), ...addresses(text), ...paymentRefs(text), ...digests(text)];
}
