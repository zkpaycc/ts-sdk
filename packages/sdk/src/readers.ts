import type { FamilyReaderMap } from '@zkpay/chains';
import type { AnyFamilyAdapter, ReaderFinality } from '@zkpay/core';
import { parseRpcEndpoint } from '@zkpay/core/adapter-internal';
import { hexToBytes } from '@zkpay/core/bytes';
import type { Network, RegistryClient } from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { parseByNetwork, type ByNetwork } from './by-network.js';
import { SdkConfigError } from './errors.js';

export type RpcSource = string | readonly string[] | FamilyReaderMap[keyof FamilyReaderMap];

export interface ChainReadersOptions {
  readonly timeoutMs?: number | undefined;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

type Reader = Exclude<RpcSource, string | readonly string[]>;
type ParsedSource = { readonly urls: readonly string[] } | { readonly reader: Reader };

export interface ChainReaders {
  isConfigured(network: Network): boolean;
  readerOn(network: Network, adapter: AnyFamilyAdapter): unknown;
  /** Counts only what the registry calls confirmed. Throws when this version doesn't know that rule. */
  finalReaderOn(network: Network, adapter: AnyFamilyAdapter): unknown;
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

function toReaderFinality({ finality: { kind, value } }: Network): ReaderFinality | undefined {
  if (kind === 'checkpoint') return 'finalized';
  if (kind === 'depth' && typeof value === 'number') return { depth: value };
  if (value === 'confirmed' || value === 'safe' || value === 'finalized') return value;
  return undefined;
}

export function createChainReaders(
  rpcs: ByNetwork<RpcSource> | undefined,
  registry: RegistryClient,
  options: ChainReadersOptions = {},
): ChainReaders {
  const sources = parseByNetwork('rpcs', rpcs, registry, parseSource);
  const readers = new Map<string, unknown>();

  function createReader(network: Network, adapter: AnyFamilyAdapter): unknown {
    const source = sources.get(network.caip2) ?? { urls: getPublicRpcs(network.caip2) };
    if ('reader' in source) return source.reader;
    if (source.urls.length === 0) return undefined;
    const finality = toReaderFinality(network);
    return adapter.createReader(source.urls, {
      network: hexToBytes(network.networkRef),
      ...(finality === undefined ? {} : { finality }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  function readerOn(network: Network, adapter: AnyFamilyAdapter): unknown {
    const reader = readers.get(network.caip2) ?? createReader(network, adapter);
    readers.set(network.caip2, reader);
    return reader;
  }

  return {
    isConfigured: ({ caip2 }) => sources.has(caip2),
    readerOn,
    finalReaderOn(network, adapter) {
      const source = sources.get(network.caip2);
      const isOwnReader = source !== undefined && 'reader' in source;
      if (!isOwnReader && toReaderFinality(network) === undefined) {
        throw new SdkConfigError(
          `This version of @zkpay/sdk does not know when a payment on ${network.name} counts as confirmed. Update it to the latest version`,
        );
      }
      return readerOn(network, adapter);
    },
  };
}
