import { DESTINATION_REFUSAL_CODES } from '@zkpay/core';
import { afterEach, describe, expect, it } from 'vitest';
import { MERCHANT } from '../../test/evm/payment.js';
import {
  startJsonRpcServer,
  type JsonRpcReply,
  type JsonRpcServer,
} from '../../test/json-rpc-server.js';
import { parseEip55Address } from './address.js';
import { checkDestination } from './destination.js';
import { createEip155Reader } from './reader.js';

describe('checkDestination', () => {
  let server: JsonRpcServer;

  afterEach(() => {
    server.close();
  });

  async function check(reply: JsonRpcReply) {
    server = await startJsonRpcServer(() => reply);
    return checkDestination(parseEip55Address(MERCHANT), createEip155Reader(server.url));
  }

  it('accepts a destination that took the coin', async () => {
    await expect(check({ result: '0x01' })).resolves.toEqual({
      status: 'accepted',
      accountKind: 'eoa',
    });
    await expect(check({ result: '0x05' })).resolves.toEqual({
      status: 'accepted',
      accountKind: 'contract',
    });
  });

  it.each([
    ['did not take the coin (delegated)', '0x00', DESTINATION_REFUSAL_CODES.rejectsNative, 'delegated'],
    ['did not take the coin (contract)', '0x04', DESTINATION_REFUSAL_CODES.rejectsNative, 'contract'],
    ['is a token that did not take the coin', '0x02', DESTINATION_REFUSAL_CODES.isToken, 'delegated'],
    ['is a token, although it took the coin', '0x03', DESTINATION_REFUSAL_CODES.isToken, 'delegated'],
    ['is a token contract', '0x06', DESTINATION_REFUSAL_CODES.isToken, 'contract'],
    ['is a payable token contract', '0x07', DESTINATION_REFUSAL_CODES.isToken, 'contract'],
  ])('refuses a destination that %s', async (_label, result, code, accountKind) => {
    await expect(check({ result })).resolves.toEqual({ status: 'refused', code, accountKind });
  });

  it.each([
    ['ignores the state override', '0x'],
    ['answers something else', '0x08'],
    ['answers with more than one byte', '0x0001'],
  ])('does not say accepted when the node %s', async (_label, result) => {
    await expect(check({ result })).resolves.toEqual({
      status: 'unchecked',
      reason: 'reader-failed',
    });
  });

  it.each<[string, JsonRpcReply, string]>([
    ['refuses the state override', { error: { message: 'too many arguments' } }, 'RpcError'],
    ['does not answer', { status: 503 }, 'TransportError'],
  ])('does not say accepted when the node %s, and says why', async (_label, reply, name) => {
    await expect(check(reply)).resolves.toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: { name },
    });
  });
});
