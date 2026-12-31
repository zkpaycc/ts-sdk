import type { AnyFamilyAdapter, FamilyReaderMap, ReaderFinality } from '@zkpay/core';
import { parseRpcEndpoint } from '@zkpay/core/adapter-internal';
import { hexToBytes } from '@zkpay/core/bytes';
import type { Network, RegistryClient } from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { parseByNetwork, type ByNetwork } from './by-network.js';
import { SdkConfigError } from './errors.js';

export type RpcSource = string | readonly string[] | FamilyReaderMap[keyof FamilyReaderMap];

type Reader = Exclude<RpcSource, string | readonly string[]>;
type ParsedSource = { readonly urls: readonly string[] } | { readonly reader: Reader };

export interface ChainReaders {
  isConfigured(network: Network): boolean;
  readerOn(network: Network, adapter: AnyFamilyAdapter): unknown;
}

function isUrl(url: unknown): url is string {
  try {
    parseRpcEndpoint(url as string);
    return true;
  } catch {
    return false;
  }
}

function parseSource(source: RpcSource, _network: Network, entry: string): ParsedSource {
  const urls: unknown = typeof source === 'string' ? [source] : source;
  if (Array.isArray(urls)) {
    if (urls.length > 0 && urls.every(isUrl)) return { urls };
  } else if (typeof urls === 'object' && urls !== null) {
    return { reader: urls as Reader };
  }
  throw new SdkConfigError(`${entry} must be an http(s) URL, a list of them, or a reader`);
}

/** A network without a value, such as Sui, never drops what its nodes show. */
function readFinality({ name, finality: { kind, value } }: Network): ReaderFinality | undefined {
  if (value === null) return undefined;
  if (kind === 'depth' && typeof value === 'number') return { depth: value };
  if (value === 'confirmed' || value === 'safe' || value === 'finalized') return value;
  throw new SdkConfigError(
    `This version of @zkpay/sdk cannot tell when a payment on ${name} is final. Update it to the latest version`,
  );
}

export function createChainReaders(
  rpcs: ByNetwork<RpcSource> | undefined,
  registry: RegistryClient,
): ChainReaders {
  const sources = parseByNetwork('rpcs', rpcs, registry, parseSource);
  const readers = new Map<string, unknown>();

  function createReader(network: Network, adapter: AnyFamilyAdapter): unknown {
    const source = sources.get(network.caip2) ?? { urls: getPublicRpcs(network.caip2) };
    if ('reader' in source) return source.reader;
    if (source.urls.length === 0) return undefined;
    const finality = readFinality(network);
    return adapter.createReader(source.urls, {
      network: hexToBytes(network.networkRef),
      ...(finality === undefined ? {} : { finality }),
    });
  }

  return {
    isConfigured: ({ caip2 }) => sources.has(caip2),
    readerOn(network, adapter) {
      const reader = readers.get(network.caip2) ?? createReader(network, adapter);
      readers.set(network.caip2, reader);
      return reader;
    },
  };
}
