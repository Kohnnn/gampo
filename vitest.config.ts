import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const rootDir = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(rootDir, 'src'),
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: [
      'scripts/**',
      '.agents/**',
      '.claude/**',
      'dist/**',
      'node_modules/**',
    ],
  },
})
