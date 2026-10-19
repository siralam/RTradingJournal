// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import noDecimalToString from './eslint-rules/no-decimal-to-string.mjs';

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    plugins: { rtj: { rules: { 'no-decimal-to-string': noDecimalToString } } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      'prettier/prettier': ['error', { endOfLine: 'auto' }],
      'rtj/no-decimal-to-string': 'error',
    },
  },
  // Tests compare values with toString(); that text never reaches the wire.
  {
    files: ['**/*.spec.ts', '**/*.int-spec.ts', 'test/**/*.ts'],
    rules: { 'rtj/no-decimal-to-string': 'off' },
  },
  // ONE Decimal for all general maths: decimal.js through src/common/decimal.ts,
  // which owns the precision setting. Prisma's Decimal is its own private copy
  // of decimal.js; mixing the two lets the left-hand number silently decide
  // the precision. Only src/common/decimal.ts may import decimal.js, and only
  // src/prisma/prisma-decimal.ts may touch Prisma's copy (to give it the same
  // setting); test/support/db-decimal.ts makes DB-like values for test doubles.
  {
    files: ['**/*.ts'],
    ignores: ['src/common/decimal.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            'decimal.js',
            'decimal.js/decimal',
            'decimal.js/decimal.mjs',
          ].map((name) => ({
            name,
            message:
              'Import { Decimal } from src/common/decimal so the shared precision setting is always applied.',
          })),
          patterns: [
            {
              group: ['@prisma/client/runtime/*'],
              importNames: ['Decimal'],
              message:
                "Use { Decimal } from src/common/decimal, not Prisma's copy.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.ts'],
    ignores: ['src/prisma/prisma-decimal.ts', 'test/support/db-decimal.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[object.name='Prisma'][property.name='Decimal']",
          message:
            'Use { Decimal } from src/common/decimal, not Prisma.Decimal.',
        },
        {
          selector: "TSQualifiedName[left.name='Prisma'][right.name='Decimal']",
          message:
            'Use { Decimal } from src/common/decimal, not Prisma.Decimal.',
        },
        {
          selector:
            "VariableDeclarator[init.name='Prisma'] > ObjectPattern > Property[key.name='Decimal']",
          message:
            'Use { Decimal } from src/common/decimal, not Prisma.Decimal.',
        },
        {
          selector:
            "CallExpression[callee.name='require'] > Literal[value=/^decimal\\.js/]",
          message:
            'Import { Decimal } from src/common/decimal so the shared precision setting is always applied.',
        },
      ],
    },
  },
);
