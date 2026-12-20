import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface VectorTerm {
  readonly tag: number;
  readonly value: string;
}

export interface VectorFields {
  readonly family: number;
  readonly scheme: number;
  readonly networkRef: string;
  readonly anchor: string;
  readonly destination: string;
  readonly nonce: string;
  readonly terms: readonly VectorTerm[];
}

export interface ValidVectorCase {
  readonly name: string;
  readonly fields: VectorFields;
  readonly payloadHex: string;
  readonly id: string;
  readonly digest: string;
  readonly paymentRef: string;
  readonly payable: boolean;
  readonly expect: 'ok';
}

export interface RejectPayloadVectorCase {
  readonly name: string;
  readonly payloadHex: string;
  readonly id?: string;
  readonly expect: { readonly code: string; readonly rule: string };
}

export interface RejectTextVectorCase {
  readonly name: string;
  readonly id: string;
  readonly expect: { readonly code: string; readonly rule: string };
}

export interface MistypeVectorCase {
  readonly name: string;
  readonly id: string;
  readonly substitutions: number;
  readonly expect: { readonly code: string; readonly rule: string };
}

export interface PaymentRefVectorCase {
  readonly name: string;
  readonly digest?: string;
  readonly input?: string;
  readonly paymentRef: string;
}

export interface MarkedGroupVectorCase {
  readonly name: string;
  readonly address: string;
  readonly groups: readonly string[];
  readonly index: number;
}

export interface HmacNonceVectorCase {
  readonly name: string;
  readonly secretHex: string;
  readonly orderId: string;
  readonly nonce: string;
}

export interface VectorFile<T> {
  readonly fileVersion: number;
  readonly cases: readonly T[];
}

export interface FormatVectorBundle {
  readonly valid: VectorFile<ValidVectorCase>;
  readonly rejectPayload: VectorFile<RejectPayloadVectorCase>;
  readonly rejectFamily: VectorFile<RejectPayloadVectorCase>;
  readonly rejectText: VectorFile<RejectTextVectorCase>;
  readonly mistype: VectorFile<MistypeVectorCase>;
  readonly paymentRef: VectorFile<PaymentRefVectorCase>;
  readonly markedGroup: VectorFile<MarkedGroupVectorCase>;
  readonly hmacNonce: VectorFile<HmacNonceVectorCase>;
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(THIS_DIR, '..', '..', '..', '..');

export function resolveFormatVectorsDir(): string {
  const envDir = process.env['ZKPAY_SPEC_VECTORS_DIR'];
  if (envDir !== undefined && envDir.length > 0) {
    return path.join(envDir, 'format');
  }
  const submoduleFormat = path.join(WORKSPACE_ROOT, 'spec', 'vectors', 'format');
  if (fs.existsSync(submoduleFormat)) {
    return submoduleFormat;
  }
  return path.join(WORKSPACE_ROOT, 'spec-vectors', 'format');
}

function readJsonFile(dir: string, name: string): unknown {
  const fullPath = path.join(dir, name);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as unknown;
}

export function verifyFormatVectorsChecksums(dir: string): void {
  const sumsPath = path.join(dir, 'SHA256SUMS');
  if (!fs.existsSync(sumsPath)) {
    return;
  }
  const lines = fs
    .readFileSync(sumsPath, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of lines) {
    const match = /^([0-9a-f]{64})\s+(.+)$/.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) {
      throw new Error(`Malformed SHA256SUMS line in ${sumsPath}: "${line}"`);
    }
    const expected = match[1];
    const rel = match[2];
    const actual = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(dir, rel)))
      .digest('hex');
    if (actual !== expected) {
      throw new Error(`SHA-256 mismatch for ${rel}: expected ${expected}, got ${actual}`);
    }
  }
}

export function loadFormatVectors(): FormatVectorBundle {
  const dir = resolveFormatVectorsDir();
  verifyFormatVectorsChecksums(dir);
  return {
    valid: readJsonFile(dir, 'valid.json') as VectorFile<ValidVectorCase>,
    rejectPayload: readJsonFile(dir, 'reject-payload.json') as VectorFile<RejectPayloadVectorCase>,
    rejectFamily: readJsonFile(dir, 'reject-family.json') as VectorFile<RejectPayloadVectorCase>,
    rejectText: readJsonFile(dir, 'reject-text.json') as VectorFile<RejectTextVectorCase>,
    mistype: readJsonFile(dir, 'mistype.json') as VectorFile<MistypeVectorCase>,
    paymentRef: readJsonFile(dir, 'payment-ref.json') as VectorFile<PaymentRefVectorCase>,
    markedGroup: readJsonFile(dir, 'marked-group.json') as VectorFile<MarkedGroupVectorCase>,
    hmacNonce: readJsonFile(dir, 'hmac-nonce.json') as VectorFile<HmacNonceVectorCase>,
  };
}
