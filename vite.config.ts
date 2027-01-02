import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const rootDir = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': resolve(rootDir, 'src') } },
  server: { host: '0.0.0.0', port: 5173, open: false },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return undefined
          if (id.includes('/pixi.js/')) return 'pixi'
          if (id.includes('/framer-motion/')) return 'motion'
          if (id.includes('/lucide-react/')) return 'icons-vendor'
          if (id.includes('/zustand/')) return 'state-vendor'
          if (/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run\/router)/.test(id)) return 'react-vendor'
          return undefined
        },
      },
    },
  },
})
