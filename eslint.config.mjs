import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/coverage/**',
      '**/dist/**',
      '**/node_modules/**',
      '**/test/browser/.out/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/*.gen.ts',
      'packages/chains/src/solana/generated/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
          minimumDescriptionLength: 10,
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "Literal[value='getTokenAccountsByOwner']",
          message:
            'getTokenAccountsByOwner is deprecated in Agave 4.5. Derive the token accounts and read them with getMultipleAccounts.',
        },
        {
          selector: "TemplateElement[value.raw*='getTokenAccountsByOwner']",
          message:
            'getTokenAccountsByOwner is deprecated in Agave 4.5. Derive the token accounts and read them with getMultipleAccounts.',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@zkpay/core/adapter-internal',
              allowImportNames: [
                'parseRpcEndpoint',
                'RpcEndpoint',
                'sendRequest',
                'HttpAnswer',
                'HttpOptions',
                'parseJson',
                'isRecord',
                'assertKnownOptions',
                'assertOptions',
                'OptionNames',
              ],
              message:
                'Only @zkpay/core, @zkpay/chains, and packages/sdk/src/anchors.ts may import internal anchor primitives from @zkpay/core/adapter-internal.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'packages/core/src/**/*.ts',
      'packages/chains/src/**/*.ts',
      'packages/sdk/src/anchors.ts',
    ],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
);
