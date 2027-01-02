import { decodeMinimalUint, hexToBytes } from '@zkpay/core/bytes';
import { createEip155Reader, eip155Adapter } from '@zkpay/chains/evm';
import type { Family } from '../family.js';
import { deployAnchors } from './deploy.js';
import { ANY_SENDER, openSweeper } from './sweeper.js';

export const eip155: Family = {
  adapter: eip155Adapter,
  anySender: ANY_SENDER,
  connect({ networkRef }, { rpc }) {
    const chainId = decodeMinimalUint(hexToBytes(networkRef));
    const reader = createEip155Reader(rpc, { chainId });
    const node = { reader, chainId };
    return {
      reader,
      /** The reader itself compares the chain before the first answer counts. */
      requireNetwork: async () => {
        await reader.request({ method: 'eth_chainId' });
      },
      openSweeper: (payment) => openSweeper(payment, node),
      deployAnchors: (readKey, output) => deployAnchors(node, readKey, output),
    };
  },
};
