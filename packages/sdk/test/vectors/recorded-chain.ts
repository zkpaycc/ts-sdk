import type { SolanaReader } from '@zkpay/chains/solana';
import type { SuiObjectMetadata, SuiReader } from '@zkpay/chains/sui';

export interface ChainRead {
  readonly getGenesisHash?: string;
  readonly getAccountInfo?: Recorded<{
    readonly lamports: string;
    readonly owner: string;
    readonly executable: boolean;
    readonly dataBase64: string;
  }>;
  readonly chainIdentifier?: string;
  readonly getObject?: Recorded<{
    readonly objectId: string;
    readonly type: string;
    readonly ownerType: string;
    readonly bcs?: string;
  }>;
  /** As base64, by package id. */
  readonly getPublishTransaction?: Recorded<string>;
}

type Recorded<T> = Readonly<Record<string, T | null>>;

function notRecorded(call: string): Promise<never> {
  return Promise.reject(new Error(`The vectors hold no answer to ${call}`));
}

function replay<R extends object>(answers: Partial<R>): R {
  return new Proxy(answers, {
    get: (target, method): unknown =>
      Reflect.get(target, method) ?? (() => notRecorded(String(method))),
  }) as R;
}

function recall<T, A>(recorded: Recorded<T> = {}, key: string, read: (entry: T) => A): Promise<A | null> {
  const entry = recorded[key];
  if (entry === undefined) return notRecorded(key);
  return Promise.resolve(entry === null ? null : read(entry));
}

function fromBase64(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'base64'));
}

export function replaySolana({ getGenesisHash, getAccountInfo }: ChainRead): SolanaReader {
  return replay<SolanaReader>({
    getGenesisHash: () =>
      getGenesisHash === undefined ? notRecorded('getGenesisHash') : Promise.resolve(getGenesisHash),
    getAccountInfo: (address) =>
      recall(getAccountInfo, address, ({ lamports, owner, executable, dataBase64 }) => ({
        lamports: BigInt(lamports),
        owner,
        executable,
        data: fromBase64(dataBase64),
      })),
  });
}

export function replaySui({
  chainIdentifier,
  getObject,
  getPublishTransaction,
}: ChainRead): SuiReader {
  return replay<SuiReader>({
    chainIdentifier: () =>
      chainIdentifier === undefined
        ? notRecorded('chainIdentifier')
        : Promise.resolve(chainIdentifier),
    getObject: (id) =>
      recall(getObject, id, ({ objectId, type, ownerType, bcs }) => {
        const content: SuiObjectMetadata = {
          ownerType,
          ...(bcs === undefined ? {} : { bcs: fromBase64(bcs) }),
        };
        return { objectId, type, content };
      }),
    getPublishTransaction: (id) => recall(getPublishTransaction, id, fromBase64),
  });
}
