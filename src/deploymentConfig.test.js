import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const root = new URL('../', import.meta.url)
const read = name => readFileSync(new URL(name, root), 'utf8')
const config = JSON.parse(read('vercel.json'))

function headersFor(source) {
    const rule = config.headers.find(rule => rule.source === source)
    return Object.fromEntries(rule.headers.map(({ key, value }) => [key.toLowerCase(), value]))
}

describe('Vercel deployment configuration', () => {
    it('serves SPA routes without rewriting API or static asset requests', () => {
        const rewrite = config.rewrites.find(rule => rule.destination === '/index.html')
        const matches = new RegExp(`^(?:${rewrite.source})$`)
        expect(matches.test('/')).toBe(true)
        expect(matches.test('/casino/slots')).toBe(true)
        for (const path of ['/api/sportsbook/free-feed', '/assets/app.js', '/data/odds.json', '/audio/chime.mp3']) {
            expect(matches.test(path), path).toBe(false)
        }
    })

    it('applies production security headers to every route', () => {
        expect(headersFor('/(.*)')).toMatchObject({
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'referrer-policy': 'strict-origin-when-cross-origin',
            'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
            'strict-transport-security': 'max-age=63072000; includeSubDomains',
        })
    })

    it('caches fingerprinted assets, revalidates the app shell, and does not cache API responses', () => {
        expect(headersFor('/assets/(.*)')['cache-control']).toBe('public, max-age=31536000, immutable')
        for (const path of ['/', '/index.html']) {
            expect(headersFor(path)['cache-control']).toBe('public, max-age=0, must-revalidate')
        }
        expect(headersFor('/api/(.*)')['cache-control']).toBe('no-store')
        expect(headersFor('/api/sportsbook/free-feed')['cache-control']).toBe('public, s-maxage=60, stale-while-revalidate=300')
        const apiIdx = config.headers.findIndex(rule => rule.source === '/api/(.*)')
        const feedIdx = config.headers.findIndex(rule => rule.source === '/api/sportsbook/free-feed')
        expect(feedIdx).toBeGreaterThan(apiIdx)
    })

    it('does not deploy the debug probe, historical docs, planning store, or alternate hosting files', () => {
        expect(existsSync(new URL('qa23-d1-probe.html', root))).toBe(false)
        const ignores = read('.vercelignore').split(/\r?\n/).map(line => line.trim())
        expect(ignores).toEqual(expect.arrayContaining(['docs', 'process', 'netlify']))
    })
})
