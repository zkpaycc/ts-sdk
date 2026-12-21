import { utf8ToBytes } from '../bytes.js';
import { IdError } from '../errors.js';
import { parsePaymentRef } from './digest.js';
import { isValidNearAccountId } from './families/near.js';
import { decodeId } from './text.js';
import type { Candidate, DecodedId, ParseResult } from './types.js';

export const MAX_PARSE_INPUT_BYTES = 8_192;

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;
const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const HEX_64_PREFIXED_RE = /^0x[0-9a-fA-F]{64}$/;
const HEX_64_BARE_RE = /^[0-9a-fA-F]{64}$/;
const TRON_ADDR_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const TON_FRIENDLY_ADDR_RE = /^(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/;
const TON_RAW_ADDR_RE = /^-?[0-9]+:[0-9a-fA-F]{64}$/;
const NEAR_UNIVERSAL_RE = /^0u[0-9a-f]{40}$/;
const PAYMENT_REF_SHAPE_RE = /^[0-9A-Za-z]{5}[- ]?[0-9A-Za-z]{5}$/;
const DIGEST_SHORT_PATH_RE = /^\/r\/([0-9a-fA-F]{64})\/?$/;
const ORDER_HANDLE_PATH_RE = /^\/o\/([A-Za-z0-9_-]{3,128})\/?$/;

function decodeSingleIdCandidate(rawId: string, from: 'text' | 'url'): ParseResult {
  const cleaned = rawId.replace(/[ \t\r\n]+/g, '');
  try {
    const id = decodeId(cleaned);
    return { kind: 'id', id, from };
  } catch (err: unknown) {
    if (err instanceof IdError) {
      return { kind: 'error', error: err };
    }
    throw err;
  }
}

function decodeOrderList(rawList: string): ParseResult {
  const parts = rawList
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    return { kind: 'unknown' };
  }
  const results: Array<DecodedId | IdError> = [];
  for (const part of parts) {
    const cleaned = part.replace(/[ \t\r\n]+/g, '');
    try {
      results.push(decodeId(cleaned));
    } catch (err: unknown) {
      if (err instanceof IdError) {
        results.push(err);
      } else {
        throw err;
      }
    }
  }
  return { kind: 'order', ids: results };
}

function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function tryParseUrl(trimmed: string): ParseResult | null {
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const pathname = url.pathname;
  const hash = url.hash;

  // Hash routes: /#/p/<id>, /#/P/<ID>, /#/x/<id>, /#/o/<id>,<id>, /o#<id>,<id>
  if (pathname === '/o' && hash.length > 1) {
    const decodedHash = safeDecodeUriComponent(hash.slice(1));
    if (decodedHash === null) return { kind: 'unknown' };
    return decodeOrderList(decodedHash);
  }

  const hashPath = hash.startsWith('#/') ? hash.slice(1) : null;
  const route = hashPath ?? pathname;

  const singleMatch = /^\/(?:[pPxX])\/([^/]+)\/?$/.exec(route);
  if (singleMatch !== null && singleMatch[1] !== undefined) {
    const decodedSegment = safeDecodeUriComponent(singleMatch[1]);
    if (decodedSegment === null) return { kind: 'unknown' };
    const candidate = decodedSegment.trim();
    // Step 2 runs step 1 once — never recursively parses nested URLs or unrelated path segments.
    if (!/^zkpay1/i.test(candidate)) {
      return { kind: 'unknown' };
    }
    return decodeSingleIdCandidate(candidate, 'url');
  }

  if (hashPath !== null) {
    const hashOrderMatch = /^\/o\/(.+?)\/?$/.exec(hashPath);
    if (hashOrderMatch !== null && hashOrderMatch[1] !== undefined) {
      const decodedOrder = safeDecodeUriComponent(hashOrderMatch[1]);
      if (decodedOrder === null) return { kind: 'unknown' };
      return decodeOrderList(decodedOrder);
    }
  }

  // Server-lookup short links: /r/<digest> and /o/<handle>.
  if (DIGEST_SHORT_PATH_RE.test(pathname) || ORDER_HANDLE_PATH_RE.test(pathname)) {
    return {
      kind: 'candidates',
      items: [{ kind: 'shortLink', url: url.toString(), needsServer: true }],
    };
  }

  return null;
}

function tryParseChainRequest(trimmed: string): Candidate | null {
  // ERC-681: ethereum:[pay-]<addr>[@chainId][/transfer?address=<deposit>...]
  const ethMatch = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@\d+)?(\/transfer\?([^#]*))?/i.exec(
    trimmed,
  );
  if (ethMatch !== null) {
    const targetAddr = ethMatch[1] ?? '';
    const query = ethMatch[3];
    let address = targetAddr;
    if (query !== undefined) {
      const params = new URLSearchParams(query);
      const depositParam = params.get('address');
      if (depositParam !== null && EVM_ADDR_RE.test(depositParam)) {
        address = depositParam;
      }
    }
    return { kind: 'chainRequest', family: 'eip155', address, raw: trimmed };
  }

  // Solana Pay: solana:<address>[?...]
  const solMatch = /^solana:([1-9A-HJ-NP-Za-km-z]{32,44})(?:\?|$)/i.exec(trimmed);
  if (solMatch !== null && solMatch[1] !== undefined) {
    return { kind: 'chainRequest', family: 'solana', address: solMatch[1], raw: trimmed };
  }

  // TON transfer URI: ton://transfer/<address>[?...]
  const tonMatch = /^ton:\/\/transfer\/([A-Za-z0-9_-]{48})(?:\?|$)/i.exec(trimmed);
  if (tonMatch !== null && tonMatch[1] !== undefined) {
    return { kind: 'chainRequest', family: 'tvm', address: tonMatch[1], raw: trimmed };
  }

  // TRON URI: tron:<T-address>[?...]
  const tronMatch = /^tron:(T[1-9A-HJ-NP-Za-km-z]{33})(?:\?|$)/i.exec(trimmed);
  if (tronMatch !== null && tronMatch[1] !== undefined) {
    return { kind: 'chainRequest', family: 'tron', address: tronMatch[1], raw: trimmed };
  }

  // Sui Pay URI: sui:pay?receiver=<0x64hex>... or sui:<0x64hex>
  if (/^sui:/i.test(trimmed)) {
    const queryIdx = trimmed.indexOf('?');
    if (queryIdx >= 0) {
      const params = new URLSearchParams(trimmed.slice(queryIdx + 1));
      const receiver = params.get('receiver') ?? params.get('recipient') ?? params.get('address');
      if (receiver !== null && HEX_64_PREFIXED_RE.test(receiver)) {
        return { kind: 'chainRequest', family: 'sui', address: receiver, raw: trimmed };
      }
    }
    const directSui = /^sui:(0x[0-9a-fA-F]{64})(?:\?|$)/i.exec(trimmed);
    if (directSui !== null && directSui[1] !== undefined) {
      return { kind: 'chainRequest', family: 'sui', address: directSui[1], raw: trimmed };
    }
  }

  // NEAR URI: near:<accountId>[?...]
  const nearMatch = /^near:([a-z0-9._-]{2,64})(?:\?|$)/i.exec(trimmed);
  if (nearMatch !== null && nearMatch[1] !== undefined) {
    return { kind: 'chainRequest', family: 'near', address: nearMatch[1], raw: trimmed };
  }

  return null;
}

/**
 * Pure, synchronous input classifier powering every paste box (`SPEC.md` Appendix A.1, `ID-03`).
 * Never touches the network; returns all matching candidates in deterministic step order when shapes overlap.
 */
export function parse(input: string): ParseResult {
  const trimmed = input.trim();
  if (utf8ToBytes(trimmed).length > MAX_PARSE_INPUT_BYTES) {
    return {
      kind: 'error',
      error: new IdError(
        'PARSE_INPUT_TOO_LONG',
        `Input exceeds ${String(MAX_PARSE_INPUT_BYTES)}-byte UTF-8 cap`,
      ),
    };
  }
  if (trimmed.length === 0) {
    return { kind: 'unknown' };
  }

  // Step 1: starts with zkpay1 (case-insensitive) -> strip internal ASCII whitespace & strict decodeId.
  if (/^zkpay1/i.test(trimmed)) {
    return decodeSingleIdCandidate(trimmed, 'text');
  }

  // Step 2: http(s) URL extraction.
  const urlResult = tryParseUrl(trimmed);
  if (urlResult !== null) {
    return urlResult;
  }

  const candidates: Candidate[] = [];

  // Step 3: chain-native payment URI.
  const chainReq = tryParseChainRequest(trimmed);
  if (chainReq !== null) {
    return { kind: 'candidates', items: [chainReq] };
  }

  // Step 4: transaction hash candidates.
  if (HEX_64_PREFIXED_RE.test(trimmed)) {
    candidates.push({ kind: 'txHash', families: ['eip155'], hash: trimmed.toLowerCase() });
  } else if (HEX_64_BARE_RE.test(trimmed)) {
    candidates.push({ kind: 'txHash', families: ['tron', 'tvm'], hash: trimmed.toLowerCase() });
  } else if (BASE58_RE.test(trimmed) && trimmed.length >= 86 && trimmed.length <= 90) {
    candidates.push({ kind: 'txHash', families: ['solana'], hash: trimmed });
  } else if (BASE58_RE.test(trimmed) && trimmed.length >= 43 && trimmed.length <= 44) {
    candidates.push({ kind: 'txHash', families: ['sui', 'near'], hash: trimmed });
  }

  // Step 5: bare address candidates across known families.
  if (EVM_ADDR_RE.test(trimmed)) {
    candidates.push({ kind: 'address', family: 'eip155', address: trimmed });
    if (/^0x[0-9a-f]{40}$/.test(trimmed)) {
      candidates.push({ kind: 'address', family: 'near', address: trimmed });
    }
  } else if (TRON_ADDR_RE.test(trimmed)) {
    candidates.push({ kind: 'address', family: 'tron', address: trimmed });
  } else if (HEX_64_PREFIXED_RE.test(trimmed)) {
    candidates.push({ kind: 'address', family: 'sui', address: trimmed.toLowerCase() });
  } else if (TON_FRIENDLY_ADDR_RE.test(trimmed) || TON_RAW_ADDR_RE.test(trimmed)) {
    candidates.push({ kind: 'address', family: 'tvm', address: trimmed });
  } else if (NEAR_UNIVERSAL_RE.test(trimmed)) {
    candidates.push({ kind: 'address', family: 'near', address: trimmed });
  } else if (HEX_64_BARE_RE.test(trimmed) && /^[0-9a-f]{64}$/.test(trimmed)) {
    candidates.push({ kind: 'address', family: 'near', address: trimmed });
  } else if (BASE58_RE.test(trimmed) && trimmed.length >= 32 && trimmed.length <= 44) {
    candidates.push({ kind: 'address', family: 'solana', address: trimmed });
  } else if (trimmed.includes('.') && isValidNearAccountId(trimmed)) {
    candidates.push({ kind: 'address', family: 'near', address: trimmed });
  }

  // Step 6: payment ref (XXXXX-XXXXX) or 64-hex digest (needsServer).
  if (PAYMENT_REF_SHAPE_RE.test(trimmed)) {
    try {
      const normalizedRef = parsePaymentRef(trimmed);
      candidates.push({ kind: 'paymentRef', ref: normalizedRef, needsServer: true });
    } catch {
      // Not a valid Crockford payment ref.
    }
  }
  if (HEX_64_PREFIXED_RE.test(trimmed)) {
    candidates.push({ kind: 'digest', digest: trimmed.slice(2).toLowerCase(), needsServer: true });
  } else if (HEX_64_BARE_RE.test(trimmed)) {
    candidates.push({ kind: 'digest', digest: trimmed.toLowerCase(), needsServer: true });
  }

  if (candidates.length > 0) {
    return { kind: 'candidates', items: candidates };
  }

  // Step 7: unknown (ENS digest names intentionally unsupported per Q-13).
  return { kind: 'unknown' };
}
