import js from '@eslint/js'
import globals from 'globals'

export const rngIntentExemptFiles = []

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'public/**',
      'scripts/**',
      'docs/**',
      '**/*.test.*',
    ],
  },
  {
    files: ['src/**/*.{js,jsx}'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'Math',
          property: 'random',
          message: 'Use the deterministic RNG helpers from src/core/rng.ts.',
        },
      ],
    },
  },
]
