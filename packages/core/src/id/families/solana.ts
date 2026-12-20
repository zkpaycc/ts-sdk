import { IdError } from '../../errors.js';

export function validateSolanaNetworkRef(bytes: Uint8Array): void {
  if (bytes.length !== 32) {
    throw new IdError(
      'ID_NETWORK',
      `solana network ref must be the 32-byte genesis hash (got ${String(bytes.length)})`,
      'F-solana-1',
    );
  }
}

export function validateSolanaScheme1Anchor(bytes: Uint8Array): void {
  if (bytes.length !== 32) {
    throw new IdError(
      'ID_ANCHOR',
      `solana/1 anchor must be the 32-byte program ID (got ${String(bytes.length)})`,
      'F-solana-2',
    );
  }
}

export function validateSolanaScheme1Destination(bytes: Uint8Array): void {
  if (bytes.length !== 32) {
    throw new IdError(
      'ID_DESTINATION',
      `solana/1 destination must be a 32-byte owner pubkey (got ${String(bytes.length)})`,
      'F-solana-3',
    );
  }
}

export function validateSolanaScheme1Asset(bytes: Uint8Array): void {
  if (bytes.length !== 33 || (bytes[0] !== 0x00 && bytes[0] !== 0x01)) {
    throw new IdError(
      'ID_TERM_VALUE',
      'solana/1 asset term must be 33 bytes: 0x00 (SPL Token) or 0x01 (Token-2022) + 32-byte mint',
      'F-solana-4',
    );
  }
}
