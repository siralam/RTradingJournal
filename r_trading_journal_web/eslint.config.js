import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import requireMaskingAnnotation from './eslint-rules/require-masking-annotation.mjs';

export default tseslint.config(
  { ignores: ['dist', 'build', 'build-admin', 'node_modules', 'coverage'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    // Amount-masking invariant guard: every money/quantity formatter output
    // must carry an explicit mask(...) / keepVisible(...) decision. Excluded:
    // the formatter definitions themselves (they compose each other) and
    // tests (no privacy surface).
    files: ['src/**/*.{ts,tsx}', 'admin/src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.test.{ts,tsx}',
      'src/utils/decimal.ts',
      'src/utils/calculations/numberDisplay.ts',
    ],
    plugins: {
      rtj: {
        rules: { 'require-masking-annotation': requireMaskingAnnotation },
      },
    },
    rules: {
      'rtj/require-masking-annotation': 'error',
    },
  },
  {
    // ONE Decimal: the shared package's (via src/utils/decimal.ts). The web's
    // node_modules also holds a decimal.js copy for jsdom; importing it would
    // give a second class without the precision setting.
    files: ['src/**/*.{ts,tsx}', 'admin/src/**/*.{ts,tsx}'],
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
              "Import { Decimal } from src/utils/decimal (the shared package's class and setting).",
          })),
        },
      ],
    },
  },
  prettier,
);
