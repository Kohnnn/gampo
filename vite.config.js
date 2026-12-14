import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from "path"
import { sportsbookProviderProxy } from './server/sportsbookProviderProxy.js'
import { plinkoOutcomesStaticPlugin } from './scripts/plinkoOutcomesStaticPlugin.js'
import { resolveZrokDevAllowedHosts } from './src/config/devAllowedHosts.js'

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '')

    return {
        plugins: [react(), plinkoOutcomesStaticPlugin(), sportsbookProviderProxy(env)],
        resolve: {
            alias: {
                "@": path.resolve(__dirname, "./src"),
            },
        },
        server: {
            host: '0.0.0.0',
            allowedHosts: resolveZrokDevAllowedHosts(mode, env.GAMPO_ZROK_DEV_HOST),
            port: 5173,
            open: false,
            watch: {
                ignored: ['**/example/**'],
            },
        },
        // example/ holds vendored legacy casino dumps (gitignored, zero tracked
        // files). The watcher already skips it, but esbuild's dependency scan is
        // separate and was crawling bower_components HTML in there, which failed
        // the scan and disabled dep pre-bundling for the whole dev server.
        optimizeDeps: {
            entries: ['index.html', 'src/**/*.{js,jsx}'],
        },
        build: {
            outDir: 'dist',
            // Plinko outcome tables are emitted as static JSON assets rather than
            // transformed JavaScript chunks; keep warnings focused on app chunks.
            chunkSizeWarningLimit: 2100,
            cssCodeSplit: true,
            rollupOptions: {
                output: {
                    // Keep Rollup's automatic sharing for all unlisted modules.
                    onlyExplicitManualChunks: true,
                    manualChunks(id) {
                        // React already needs Vite's CommonJS interop helper at startup.
                        if (id === '\0commonjsHelpers.js') return 'react-vendor'

                        const marker = '/node_modules/'
                        const offset = id.lastIndexOf(marker)
                        if (offset === -1) return
                        const vendorPath = id.slice(offset + marker.length)

                        if (/^(react|react-dom|react-router|react-router-dom|scheduler|@remix-run\/router)\//.test(vendorPath)) {
                            return 'react-vendor'
                        }
                        // Share the icon renderer without loading icons used only by lazy pages.
                        if (/^lucide-react\/dist\/esm\/(?:Icon\.js$|createLucideIcon\.js$|defaultAttributes\.js$|shared\/)/.test(vendorPath)) {
                            return 'react-vendor'
                        }
                        // StatsPanel imports Chart.js on demand; keep its registration and color helper together.
                        if (/^(chart\.js|@kurkle\/color)\//.test(vendorPath)) {
                            return 'chart'
                        }
                    },
                },
            },
        },
        test: {
            include: ['src/**/*.test.{js,jsx,ts,tsx}'],
            environment: 'node',
            // slotRtp.test.js runs Monte Carlo sims (~20s); vitest 4 default is 5s
            testTimeout: 60000,
        }
    }
})
