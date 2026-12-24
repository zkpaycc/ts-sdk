export interface RpcEndpoint {
  readonly url: string;
  /** Safe to print, unlike `url`, which can hold an API key. */
  readonly origin: string;
}

function parseLikeFetch(url: string): URL | undefined {
  const { location } = globalThis as { readonly location?: { readonly href: string } };
  try {
    return new URL(url, location?.href);
  } catch {
    return undefined;
  }
}

/**
 * Refuses a URL that `fetch` cannot request, because the error `fetch` throws repeats the whole URL.
 * A relative URL is accepted only where there is a page to resolve it against.
 */
export function parseRpcEndpoint(url: string): RpcEndpoint {
  const parsed = parseLikeFetch(url);
  const isHttp = parsed?.protocol === 'http:' || parsed?.protocol === 'https:';
  if (!isHttp || parsed.username !== '' || parsed.password !== '') {
    throw new RangeError(
      'RPC URL must be an http:// or https:// URL without a username or password',
    );
  }
  return { url, origin: parsed.origin };
}
