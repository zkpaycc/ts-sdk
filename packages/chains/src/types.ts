export interface Eip155StateOverrideEntry {
  readonly balance?: bigint;
  readonly code?: Uint8Array;
}

export interface Eip155Call {
  readonly to: string;
  readonly data: Uint8Array;
  readonly gas?: bigint;
  readonly stateOverride?: Readonly<Record<string, Eip155StateOverrideEntry>>;
}

export interface Eip155Reader {
  getBalance(address: string): Promise<bigint>;
  getCode(address: string): Promise<Uint8Array>;
  call(params: Eip155Call): Promise<Uint8Array>;
}

export interface SolanaAccountInfo {
  readonly lamports: bigint;
  readonly owner: string;
  readonly executable: boolean;
  readonly data: Uint8Array;
}

export interface SolanaReader {
  getGenesisHash(): Promise<string>;
  getAccountInfo(address: string): Promise<SolanaAccountInfo | null>;
  getBalance(address: string): Promise<bigint>;
  getTokenAccountBalance(ata: string): Promise<bigint | null>;
  getSignaturesForAddress(
    address: string,
    opts?: { readonly limit?: number },
  ): Promise<readonly string[]>;
}

export interface SuiCoinObject {
  readonly coinObjectId: string;
  readonly version: string;
  readonly digest: string;
  readonly balance: bigint;
}

export interface SuiObjectInfo {
  readonly objectId: string;
  readonly type?: string;
  readonly content?: unknown;
}

export interface SuiBalanceBreakdown {
  readonly totalBalance: bigint;
  readonly coinObjectsBalance: bigint;
  readonly addressBalance: bigint;
}

export interface SuiCoinMetadata {
  readonly decimals: number;
  readonly symbol?: string;
  readonly name?: string;
}

export interface SuiReader {
  chainIdentifier(): Promise<string>;
  getObject(id: string): Promise<SuiObjectInfo | null>;
  /** The BCS of the transaction that published a package, `null` when nothing has this id. */
  getPublishTransaction(packageId: string): Promise<Uint8Array | null>;
  listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]>;
  getBalance(owner: string, coinType: string): Promise<SuiBalanceBreakdown>;
  getCoinMetadata?(coinType: string): Promise<SuiCoinMetadata | null>;
}

export interface FamilyReaderMap {
  eip155: Eip155Reader;
  solana: SolanaReader;
  sui: SuiReader;
}

export type FamilyReader<F extends string> = F extends keyof FamilyReaderMap
  ? FamilyReaderMap[F]
  : unknown;
