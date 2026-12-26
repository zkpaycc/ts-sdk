import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { usageError, type CliError } from './errors.js';

export function parseRpcUrl(option: 'rpc' | 'history-rpc', value: string): string {
  const text = value.trim();
  const url = URL.parse(text);
  const isHttp = url?.protocol === 'http:' || url?.protocol === 'https:';
  if (!isHttp || url.username !== '' || url.password !== '') {
    throw usageError(
      `Option --${option} must be an http:// or https:// URL without a username or password`,
    );
  }
  return text;
}

export function isSuiGraphqlUrl(url: string): boolean {
  return /\/graphql\/?$/.test(new URL(url).pathname);
}

/** Leaves out the GraphQL URLs of Sui, because a gRPC one serves every command. */
export function suggestRpcs(network: string): readonly string[] {
  const urls = getPublicRpcs(network).filter((url) => !isSuiGraphqlUrl(url));
  return urls.length === 0
    ? []
    : ['Public ones that need no account:', ...urls.map((url) => `  --rpc ${url}`)];
}

/** Names public endpoints but never picks one, because it would see the payment address. */
export function missingRpcError(network: string): CliError {
  return usageError([`Pass --rpc with an RPC URL of ${network}.`, ...suggestRpcs(network)].join('\n'));
}
