import { describe, expect, it } from 'vitest';
import { normalizeSuiAddress } from './address.js';
import { buildImmutablePublishTx } from './deploy.js';

const SENDER = '0xbeef';

describe('buildImmutablePublishTx', () => {
  it('publishes the package and gives up its UpgradeCap', () => {
    const { commands, sender } = buildImmutablePublishTx(SENDER).getData();
    expect(sender).toBe(normalizeSuiAddress(SENDER));
    expect(commands).toEqual([
      expect.objectContaining({ $kind: 'Publish' }),
      expect.objectContaining({
        MoveCall: expect.objectContaining({
          package: normalizeSuiAddress('0x2'),
          module: 'package',
          function: 'make_immutable',
          arguments: [expect.objectContaining({ Result: 0 })],
        }) as unknown,
      }),
    ]);
  });
});
