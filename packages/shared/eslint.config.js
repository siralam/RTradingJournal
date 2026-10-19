import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  // Type-aware, like the backend that runs this code: catches unsafe `any`,
  // floating promises and `${decimal}` in templates.
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['*.js', 'scripts/*.mjs'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Plain JS build scripts: no TypeScript types to check against.
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // The build scripts run in Node.
    files: ['scripts/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', URL: 'readonly' },
    },
  },
  prettier,
  {
    rules: {
      // The one Decimal setting lives in src/decimal.ts. Importing decimal.js
      // anywhere else could skip that setting.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'decimal.js',
              message: "Import { Decimal } from './decimal.js' instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/decimal.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
