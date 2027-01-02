import { describe, expect, it } from 'vitest';
import { hexToBytes } from '@zkpay/core/bytes';
import { startJsonRpcServer } from '../../test/json-rpc-server.js';
import { MERCHANT } from '../../test/evm/payment.js';
import { readFactoryDepositAddress } from './abi.js';
import { createEip155Reader } from './reader.js';

describe('readFactoryDepositAddress', () => {
  it('encodes depositAddress(destination, digest) and decodes the returned 20-byte address', async () => {
    const server = await startJsonRpcServer(() => ({
      result: `0x${'0'.repeat(24)}${MERCHANT.slice(2).toLowerCase()}`,
    }));
    try {
      const reader = createEip155Reader(server.url);
      const addr = await readFactoryDepositAddress(
        reader,
        MERCHANT,
        hexToBytes(MERCHANT),
        new Uint8Array(32).fill(0xab),
      );
      expect(addr).toBe(MERCHANT);
      expect(server.calls[0]?.method).toBe('eth_call');
    } finally {
      server.close();
    }
  });
});
