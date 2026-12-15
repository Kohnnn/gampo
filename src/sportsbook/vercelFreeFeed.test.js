import { describe, expect, it, vi } from 'vitest'
import { createFreeFeedHandler } from '../../api/sportsbook/free-feed.js'

function expectSafeHeaders(response, cacheControl = 'no-store') {
    expect(response.headers.get('cache-control')).toBe(cacheControl)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
}

const request = options => new Request('https://gampo.example/api/sportsbook/free-feed', options)

describe('Vercel Edge free feed', () => {
    it('returns 405 and allows only GET without loading providers', async () => {
        const loadFeed = vi.fn()
        const response = await createFreeFeedHandler({ loadFeed, env: {} })(request({ method: 'POST' }))

        expect(response.status).toBe(405)
        expect(response.headers.get('allow')).toBe('GET')
        expectSafeHeaders(response)
        expect(loadFeed).not.toHaveBeenCalled()
    })

    it('returns the feed without internal provider errors or quota details', async () => {
        const sources = { pandascore: { configured: true, eventCount: 1 } }
        const pandascore = { matches: [{ id: 123 }] }
        const loadFeed = async () => ({
            sources,
            pandascore,
            errors: ['upstream error containing internal details'],
            quotas: { pandascore: { remaining: 42 } },
        })
        const response = await createFreeFeedHandler({ loadFeed, env: {} })(request())

        expect(response.status).toBe(200)
        expectSafeHeaders(response, 'public, s-maxage=60, stale-while-revalidate=300')
        expect(await response.json()).toEqual({ sources, pandascore, errors: [], quotas: {} })
    })

    it('returns a generic 502 without the upstream error or credentials', async () => {
        const secret = 'fixture-provider-credential'
        const loadFeed = async () => { throw new Error(`GET https://provider.example/feed?apiKey=${secret}`) }
        const response = await createFreeFeedHandler({ loadFeed, env: {} })(request())

        expect(response.status).toBe(502)
        expectSafeHeaders(response)
        const body = await response.text()
        expect(body).not.toContain(secret)
        expect(JSON.parse(body)).toEqual({ errors: ['sportsbook provider proxy failed'] })
    })
})
