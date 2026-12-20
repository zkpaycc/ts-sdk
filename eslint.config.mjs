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
      'spec/**',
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
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@zkpay/core/adapter-internal',
              message:
                'Only @zkpay/family-* adapters and @zkpay/sdk/src/mint.ts may import @zkpay/core/adapter-internal.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'packages/core/src/**/*.ts',
      'packages/family-*/src/**/*.ts',
      'packages/sdk/src/mint.ts',
    ],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
);
