import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import canonicalize from 'canonicalize';

const readPackageFile = (name: string): string =>
  readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

const snapshot = readPackageFile('snapshot.json');
const { sha256 } = JSON.parse(readPackageFile('spec-ref.json')) as { readonly sha256: string };

if (canonicalize(JSON.parse(snapshot)) !== snapshot) {
  throw new Error('snapshot.json is not canonical JSON (RFC 8785)');
}
if (hash('sha256', snapshot) !== sha256) {
  throw new Error(`snapshot.json does not have the sha256 that spec-ref.json names (${sha256})`);
}
console.log(`OK: snapshot.json is canonical and has sha256 ${sha256}`);
