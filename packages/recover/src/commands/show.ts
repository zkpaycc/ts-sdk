import {
  digest,
  digestHex,
  familyNameByCode,
  paymentRef,
  toCaip19,
  type AnchorCheck,
  type AnyFamilyAdapter,
  type DecodedId,
} from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import { SUI_NETWORK_REF_MAP } from '@zkpay/registry';
import type { CommandArgs } from '../args.js';
import { findAdapter } from '../families/index.js';
import { networkOfPayment } from '../network.js';
import type { Report } from '../output.js';
import { decodePayment } from '../payment.js';

/** RFC 3339 has no later second than 9999-12-31T23:59:59Z. */
const LAST_DATE_SECONDS = 253_402_300_799n;

/** Shows the bytes themselves for a contract that this version does not know. */
function formatAddress(bytes: Uint8Array, { fields }: DecodedId, adapter?: AnyFamilyAdapter): string {
  return adapter === undefined ? toPrefixedHex(bytes) : adapter.formatAddress(bytes, fields.networkRef);
}

function describeAsset({ fields, terms }: DecodedId): string {
  const caip19 = toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP);
  return caip19 ?? (terms.asset === undefined ? 'native' : toPrefixedHex(terms.asset));
}

function describeExpiry({ terms }: DecodedId) {
  const { quoteExpiry } = terms;
  if (quoteExpiry === undefined) return { date: null, seconds: null, text: 'none' };
  const seconds = String(quoteExpiry);
  if (quoteExpiry > LAST_DATE_SECONDS) return { date: null, seconds, text: `${seconds}s` };
  const date = new Date(Number(quoteExpiry) * 1_000).toISOString();
  return { date, seconds, text: date };
}

async function checkOffline(id: DecodedId): Promise<AnchorCheck> {
  const adapter = findAdapter(id.fields.family);
  if (adapter === undefined) return { status: 'unsupported', reason: 'anchor-mismatch' };
  return await adapter.checkAnchor(id);
}

function describeUnknownTerm({ tag, value, mustUnderstand }: DecodedId['unknownTerms'][number]): string {
  const name = `0x${tag.toString(16).padStart(2, '0')}${mustUnderstand ? ' (must-understand)' : ''}`;
  return `${name}=${toPrefixedHex(value)}`;
}

/** Works for a family or a contract that this version does not know, and never asks a server. */
export async function show({ id: text }: CommandArgs): Promise<Report> {
  const id = decodePayment(text);
  const { fields, terms, unknownTerms } = id;
  const { family, scheme, networkRef } = fields;
  const adapter = findAdapter(family);
  const knownScheme = adapter?.schemes.includes(scheme) === true ? adapter : undefined;
  const familyName = familyNameByCode(family) ?? `0x${family.toString(16)}`;
  const expiry = describeExpiry(id);
  const amount = terms.amount === undefined ? null : String(terms.amount);
  const check = await checkOffline(id);
  const anchorResult = check.status === 'verified' ? check.anchor.source : check.reason;

  const data = {
    format: id.format,
    scheme: `${familyName}/${String(scheme)}`,
    family: familyName,
    familyCode: family,
    familyKnown: id.familyKnown,
    schemeKnown: id.schemeKnown,
    payable: id.payable,
    network: networkOfPayment(id).caip2,
    networkRef: toPrefixedHex(networkRef),
    anchor: formatAddress(fields.anchor, id, knownScheme),
    destination: formatAddress(fields.destination, id, knownScheme),
    nonce: toPrefixedHex(fields.nonce),
    digest: digestHex(id.payload),
    ref: paymentRef(digest(id.payload)),
    terms: {
      asset: describeAsset(id),
      amount,
      quoteExpiry: expiry.date,
      quoteExpirySeconds: expiry.seconds,
    },
    unknownTerms: unknownTerms.map(({ tag, value, mustUnderstand }) => ({
      tag,
      valueHex: toPrefixedHex(value),
      mustUnderstand,
    })),
    offlineAnchor:
      check.status === 'verified'
        ? { status: check.status, source: check.anchor.source }
        : { status: check.status, reason: check.reason },
  };
  return {
    data,
    lines: [
      `Scheme:      ${data.scheme}`,
      `Network:     ${data.network}`,
      `Anchor:      ${data.anchor}`,
      `Destination: ${data.destination}`,
      `Digest:      ${data.digest}`,
      `Payment Ref: ${data.ref}`,
      `Payable:     ${String(data.payable)}`,
      `Asset:       ${data.terms.asset}`,
      `Amount:      ${amount ?? 'open'}`,
      `Quote Exp:   ${expiry.text}`,
      ...(unknownTerms.length === 0
        ? []
        : [`Unknown Terms: ${unknownTerms.map(describeUnknownTerm).join(', ')}`]),
      `Anchor (offline): ${check.status} (${anchorResult})`,
    ],
  };
}
