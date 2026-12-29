export type FamilyName = string;

/** From `id/families.csv` of the spec. */
export const FAMILY_CODES = {
  eip155: 0x01,
  tron: 0x02,
  solana: 0x03,
  tvm: 0x04,
  sui: 0x05,
  near: 0x08,
} as const;

const CODES_WITHOUT_RULES = {
  aptos: 0x06,
  starknet: 0x07,
  stellar: 0x09,
  cosmwasm: 0x0a,
  cardano: 0x0b,
  algorand: 0x0c,
  bip122: 0x0d,
} as const;

export type KnownFamilyName = keyof typeof FAMILY_CODES;

const NAMES_BY_CODE: ReadonlyMap<number, FamilyName> = new Map(
  Object.entries({ ...FAMILY_CODES, ...CODES_WITHOUT_RULES }).map(([name, code]) => [code, name]),
);

export function familyNameByCode(code: number): FamilyName | undefined {
  return NAMES_BY_CODE.get(code);
}
