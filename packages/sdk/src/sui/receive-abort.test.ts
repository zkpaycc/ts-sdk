import type { SuiClientTypes } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { describe, expect, it } from 'vitest';
import { RpcError, TransportError } from '../errors.js';
import { isSuiReceiveAbort, isSuiReceiveRefConflict, isSuiSweepConflict } from './receive-abort.js';

const moveAbort = (pkg: string, module: string, abortCode: string): SuiClientTypes.ExecutionError => ({
  $kind: 'MoveAbort',
  message: 'abort',
  MoveAbort: {
    abortCode,
    location: { package: pkg, module, functionName: 'receive_impl', instruction: 0 },
  },
});

const RECEIVING_COIN_ID = `0x${'ab'.padStart(64, '0')}`;
const OTHER_OBJECT_ID = `0x${'cd'.padStart(64, '0')}`;
const VALID_DIGEST = '11111111111111111111111111111111';

function txWithReceiving(objectId = RECEIVING_COIN_ID): Transaction {
  const tx = new Transaction();
  tx.receivingRef({ objectId, version: '5', digest: VALID_DIGEST });
  tx.object(OTHER_OBJECT_ID);
  return tx;
}

describe('isSuiReceiveAbort', () => {
  it.each(['0x2', `0x${'2'.padStart(64, '0')}`])(
    'matches abort 3 of %s::transfer',
    (pkg) => {
      expect(isSuiReceiveAbort(moveAbort(pkg, 'transfer', '3'))).toBe(true);
    },
  );

  it.each<[string, SuiClientTypes.ExecutionError | null | undefined]>([
    ['undefined', undefined],
    ['null', null],
    ['another error kind', { $kind: 'Unknown', message: 'boom', Unknown: null }],
    ['another package', moveAbort('0x3', 'transfer', '3')],
    ['invalid package address', moveAbort('not-an-address', 'transfer', '3')],
    ['another module', moveAbort('0x2', 'coin', '3')],
    ['another abort code', moveAbort('0x2', 'transfer', '2')],
  ])('rejects %s', (_case, error) => {
    expect(isSuiReceiveAbort(error)).toBe(false);
  });
});

describe('isSuiSweepConflict', () => {
  it.each([
    ['a coin that somebody else received', 'transfer', '3', true],
    ['an address balance that somebody else emptied', 'funds_accumulator', '5', true],
    ['another abort of the module for address balances', 'funds_accumulator', '1', false],
    ['the same code in another module', 'coin', '5', false],
  ])('tells about %s', (_case, module, code, expected) => {
    expect(isSuiSweepConflict(moveAbort('0x2', module, code))).toBe(expected);
  });
});

describe('isSuiReceiveRefConflict', () => {
  const tx = txWithReceiving();

  it.each([
    ['deleted receiving coin (full id)', `Object ${RECEIVING_COIN_ID} not found`],
    ['deleted receiving coin (short id)', 'Object 0xab not found'],
    [
      'version mismatch on receiving coin',
      `provided version doesn't match for object ${RECEIVING_COIN_ID}, provided: 6 actual: 0x7`,
    ],
  ])('matches RpcError for %s', (_case, message) => {
    expect(isSuiReceiveRefConflict(new RpcError('http://127.0.0.1:9000', { message }), tx)).toBe(
      true,
    );
  });

  it.each<[string, unknown]>([
    [
      'non-receiving object not found',
      new RpcError('http://127.0.0.1:9000', { message: `Object ${OTHER_OBJECT_ID} not found` }),
    ],
    [
      'version mismatch on non-receiving object',
      new RpcError('http://127.0.0.1:9000', {
        message: `provided version doesn't match for object ${OTHER_OBJECT_ID}, provided: 1 actual: 0x2`,
      }),
    ],
    [
      'party object refusal',
      new RpcError('http://127.0.0.1:9000', {
        message: `object ${RECEIVING_COIN_ID} is not Immutable or AddressOwned`,
      }),
    ],
    ['plain Error', new Error(`Object ${RECEIVING_COIN_ID} not found`)],
    ['TransportError', new TransportError(`Object ${RECEIVING_COIN_ID} not found`)],
    ['non-Error value', `Object ${RECEIVING_COIN_ID} not found`],
  ])('rejects %s', (_case, error) => {
    expect(isSuiReceiveRefConflict(error, tx)).toBe(false);
  });
});
