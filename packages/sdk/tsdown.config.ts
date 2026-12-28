import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    'index': 'src/index.ts',
    'mint': 'src/mint.ts',
    'webhooks': 'src/webhooks.ts',
    'testing': 'src/testing.ts',
    'pay': 'src/pay.ts',
    'evm/index': 'src/evm/index.ts',
    'evm/pay': 'src/evm/pay.ts',
    'evm/sweep': 'src/evm/sweep.ts',
    'solana/index': 'src/solana/index.ts',
    'solana/pay': 'src/solana/pay.ts',
    'solana/sweep': 'src/solana/sweep.ts',
    'sui/index': 'src/sui/index.ts',
    'sui/pay': 'src/sui/pay.ts',
    'sui/sweep': 'src/sui/sweep.ts',
    'sui/grpc': 'src/sui/grpc.ts',
  },
  format: ['esm'],
  dts: false,
  clean: true,
  sourcemap: true,
  target: 'node26',
  platform: 'neutral',
  fixedExtension: false,
});
