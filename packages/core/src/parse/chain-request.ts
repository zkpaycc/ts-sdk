import { isValidNearAccountId } from '../id/families/near.js';
import {
  isEvmAddress,
  isSolanaAddress,
  isSuiAddress,
  isTonFriendlyAddress,
  isTronAddress,
} from './address-shapes.js';
import type { Candidate } from './types.js';

type ChainRequest = Extract<Candidate, { readonly kind: 'chainRequest' }>;
type Payee = Pick<ChainRequest, 'family' | 'address' | 'network'>;

interface LinkBody {
  readonly path: string;
  readonly query: URLSearchParams;
}

type PayeeReader = (body: LinkBody) => Payee | undefined;

/** `undefined` when the parameter is missing, repeated or no address. */
function addressParameter(
  query: URLSearchParams,
  name: string,
  isAddress: (text: string) => boolean,
): string | undefined {
  const [address, ...others] = query.getAll(name);
  return address !== undefined && others.length === 0 && isAddress(address) ? address : undefined;
}

/** ERC-681: `[pay-]<address>[@<chain id>]`, then `/<function>` to call a contract. */
function readEvmPayee({ path, query }: LinkBody): Payee | undefined {
  const link = /^(?:pay-)?(?<target>[^@/]+)(?:@(?<chainId>[1-9]\d*))?(?:\/(?<call>.*))?$/.exec(path);
  const { target = '', chainId, call } = link?.groups ?? {};
  if (!isEvmAddress(target) || (call !== undefined && call !== 'transfer')) return undefined;
  const address =
    call === undefined ? target : addressParameter(query, 'address', isEvmAddress);
  if (address === undefined) return undefined;
  return {
    family: 'eip155',
    address,
    ...(chainId === undefined ? {} : { network: `eip155:${chainId}` }),
  };
}

/** `pay?receiver=<address>`, or only an address. */
function readSuiPayee({ path, query }: LinkBody): Payee | undefined {
  const namesAnother = ['receiver', 'recipient', 'address'].some((name) => query.has(name));
  if (isSuiAddress(path) && !namesAnother) return { family: 'sui', address: path };
  const address = addressParameter(query, 'receiver', isSuiAddress);
  return path === 'pay' && address !== undefined ? { family: 'sui', address } : undefined;
}

/** `//transfer/<address>` */
function readTonPayee({ path }: LinkBody): Payee | undefined {
  const address = path.replace(/^\/\/transfer\//, '');
  return address !== path && isTonFriendlyAddress(address) ? { family: 'tvm', address } : undefined;
}

function pathPayee(family: string, isAddress: (text: string) => boolean): PayeeReader {
  return ({ path }) => (isAddress(path) ? { family, address: path } : undefined);
}

const PAYEE_READERS: ReadonlyMap<string, PayeeReader> = new Map([
  ['ethereum', readEvmPayee],
  ['solana', pathPayee('solana', isSolanaAddress)],
  ['ton', readTonPayee],
  ['tron', pathPayee('tron', isTronAddress)],
  ['sui', readSuiPayee],
  ['near', pathPayee('near', isValidNearAccountId)],
]);

/** Reads who a payment link of another wallet pays. `undefined` unless exactly one payee is named. */
export function readChainRequest(text: string): ChainRequest | undefined {
  const link = /^(?<scheme>[a-z]+):(?<path>[^?#]*)(?:\?(?<query>[^#]*))?/i.exec(text);
  const { scheme = '', path = '', query = '' } = link?.groups ?? {};
  const payee = PAYEE_READERS.get(scheme.toLowerCase())?.({
    path,
    query: new URLSearchParams(query),
  });
  return payee === undefined ? undefined : { kind: 'chainRequest', ...payee, raw: text };
}
