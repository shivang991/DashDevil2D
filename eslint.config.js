import { styles, textParser } from './apps/client/scripts/eslint/eslint-styles.mjs'
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['**/dist/**', '**/test-results/**', '**/.turbo/**', '**/storybook-static/**']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    files: ['apps/client/src/**/*.html'],
    languageOptions: { parser: textParser },
  },
  {
    files: ['apps/client/src/**/*.jsx'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  },
  {
    files: ['apps/client/src/**/*.{ts,tsx,js,jsx,html}'],
    plugins: { styles },
    rules: { 'styles/tailwind-values': 'error' },
  },
  {
    files: ['apps/client/scripts/eslint/legacy-values.json'],
    languageOptions: { parser: textParser },
    plugins: { styles },
    rules: { 'styles/style-files': 'error' },
  },
  {
    files: ['packages/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['react', 'react/*', 'react-dom', 'react-dom/*', '@dashdevil/client', '@dashdevil/client/*', '@dashdevil/server', '@dashdevil/server/*', '**/apps/**', '**/client/**', '**/server/**'], message: 'Headless packages cannot import application or React code.' }],
      }],
    },
  },
])
