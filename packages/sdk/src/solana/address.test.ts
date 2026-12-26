import { describe, expect, it } from 'vitest';
import { decodeSolanaPubkeyRaw, formatSolanaAddress, parseSolanaAddress } from './address.js';
import { SYSTEM_PROGRAM_ID } from './programs.js';

const WALLET = 'GthHv5Dkk15SvJVU1uPhChJDwSEQKpqkqzkgNouJQC2m';

describe('Solana addresses', () => {
  it('survive a round trip', () => {
    expect(formatSolanaAddress(parseSolanaAddress(WALLET))).toBe(WALLET);
  });

  it.each([
    ['no text', ''],
    ['a letter that base58 leaves out', `${WALLET.slice(0, -1)}0`],
    ['31 bytes', '1'.repeat(31)],
    ['too many letters', '1'.repeat(45)],
  ])('refuses %s', (_name, text) => {
    expect(() => parseSolanaAddress(text)).toThrow(
      expect.objectContaining({ code: 'ADDRESS_SHAPE' }) as Error,
    );
  });

  it('are no wallet when every byte is zero', () => {
    expect(() => parseSolanaAddress(SYSTEM_PROGRAM_ID)).toThrow(
      expect.objectContaining({ code: 'ADDRESS_ZERO' }) as Error,
    );
    expect(decodeSolanaPubkeyRaw(SYSTEM_PROGRAM_ID)).toEqual(new Uint8Array(32));
  });

  it('refuses to format anything but 32 bytes', () => {
    expect(() => formatSolanaAddress(new Uint8Array(33))).toThrow(
      expect.objectContaining({ code: 'ADDRESS_SHAPE' }) as Error,
    );
  });
});
