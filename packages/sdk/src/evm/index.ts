import {
  FAMILY_CODES,
  type Eip155Reader,
  type FamilyAdapter,
  type ReaderOptions,
} from '@zkpay/core';
import { decodeMinimalUint } from '@zkpay/core/bytes';
import { formatEip55Address, parseEip55Address } from './address.js';
import { checkAnchor, deploymentConstants } from './anchor.js';
import { readBalances } from './balances.js';
import { deriveDeposit } from './deposit.js';
import { checkDestination } from './destination.js';
import { toPaymentRequest } from './payment-request.js';
import {
  createEip155Reader,
  type Eip155ReaderOptions,
  type FetchEip155Reader,
} from './reader.js';
import { schemeConstants, type Eip155SchemeConstants } from './scheme.js';

export {
  createEip155Reader,
  formatEip55Address,
  parseEip55Address,
  schemeConstants,
  type Eip155ReaderOptions,
  type Eip155SchemeConstants,
  type FetchEip155Reader,
};

/** Sends the transfer logs of EIP-7708. In lower case, as nodes return it. */
export const EIP7708_SYSTEM_ADDRESS = '0xfffffffffffffffffffffffffffffffffffffffe';

function toReaderOptions({ network, finality }: ReaderOptions): Eip155ReaderOptions {
  if (typeof finality === 'object') {
    return {
      blockDepth: finality.depth,
      ...(network === undefined ? {} : { chainId: decodeMinimalUint(network) }),
    };
  }
  return {
    blockTag: finality === 'safe' || finality === 'finalized' ? finality : 'latest',
    ...(network === undefined ? {} : { chainId: decodeMinimalUint(network) }),
  };
}

export const eip155Adapter: FamilyAdapter<'eip155', Eip155Reader> = {
  family: 'eip155',
  code: FAMILY_CODES.eip155,
  schemes: [1],
  tokenStandards: { erc20: 'erc20' },
  parseAddress: parseEip55Address,
  formatAddress: (bytes) => formatEip55Address(bytes),
  encodeToken: (address) => parseEip55Address(address),
  deploymentConstants,
  checkAnchor: (id) => Promise.resolve(checkAnchor(id)),
  // eslint-disable-next-line @typescript-eslint/require-await -- a wrong anchor has to reject
  deriveDeposit: async (id, anchor) => deriveDeposit(id, anchor),
  paymentRequest: toPaymentRequest,
  readBalances,
  checkDestination: (destination, _network, reader) => checkDestination(destination, reader),
  createReader: (endpoint, options = {}) => createEip155Reader(endpoint, toReaderOptions(options)),
};
