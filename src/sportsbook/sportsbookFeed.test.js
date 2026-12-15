import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchFreeProviderFeed, loadSportsbookFeed, sportIdFromTitle } from './sportsbookFeed'

const shellSource = readFileSync(new URL('./SportsbookShell.jsx', import.meta.url), 'utf8')
const netlifyToml = readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8')
const netlifyFunction = readFileSync(new URL('../../netlify/functions/sportsbook-free-feed.mjs', import.meta.url), 'utf8')
const sportsHomeSource = readFileSync(new URL('./components/SportsHome.jsx', import.meta.url), 'utf8')
const sportsbookFeedSource = readFileSync(new URL('./sportsbookFeed.js', import.meta.url), 'utf8')

afterEach(() => {
    vi.restoreAllMocks()
    delete globalThis.fetch
    delete globalThis.location
})

describe('fetchFreeProviderFeed', () => {
    it('treats the local free-feed proxy as optional in static preview', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: false,
            status: 404,
        }))

        const result = await fetchFreeProviderFeed()

        expect(result.events).toEqual([])
        expect(result.errors).toEqual([])
    })

    it('keeps non-404 proxy failures visible', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: false,
            status: 500,
        }))

        const result = await fetchFreeProviderFeed()

        expect(result.events).toEqual([])
        expect(result.errors).toEqual(['free feed proxy 500'])
    })

    it('skips the optional proxy request under Vite static preview but fetches on remote hosts', async () => {
        globalThis.location = { hostname: 'localhost', port: '5199' }
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }))

        const localResult = await fetchFreeProviderFeed()

        expect(localResult.events).toEqual([])
        expect(localResult.errors).toEqual([])
        expect(globalThis.fetch).not.toHaveBeenCalled()

        globalThis.location = { hostname: 'gampo.example', port: '' }

        const remoteResult = await fetchFreeProviderFeed()

        expect(remoteResult.events).toEqual([])
        expect(remoteResult.errors).toEqual([])
        expect(globalThis.fetch).toHaveBeenCalledWith('/api/sportsbook/free-feed', {
            method: 'GET',
            headers: { accept: 'application/json' },
        })
    })

    it('labels synthetic fallback and exposes the Netlify free-feed endpoint', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }))

        const feed = await loadSportsbookFeed()

        expect(feed.feedSource).toBe('fallback')
        expect(shellSource).toContain('data-sportsbook-feed-source')
        expect(shellSource).toContain('presentFeedCondition')
        expect(netlifyToml).toContain('from = "/api/sportsbook/free-feed"')
        expect(netlifyFunction).toContain('loadProviderFeed(process.env)')
        expect(netlifyFunction).toContain("console.error('sportsbook upstream failure', sanitizeUpstreamFailure(error, process.env))")
    })

    it('reports deterministic current, stale, empty, partial, and error feed truth', async () => {
        const payloads = [
            {
                generatedAt: '2026-05-26T20:00:00.000Z',
                errors: [],
                oddsApiIo: {
                    events: [{ id: 'current', sport: 'basketball', league: 'NBA', home: 'Alpha', away: 'Beta', startTime: '2026-05-27T20:00:00.000Z' }],
                    odds: [{ eventId: 'current', bookmakers: [{ name: 'Book A', updatedAt: '2026-05-26T19:58:00.000Z', markets: [{ name: 'Moneyline', outcomes: [{ name: 'Alpha', price: 1.9 }, { name: 'Beta', price: 2.1 }] }] }] }],
                },
            },
            {
                generatedAt: '2026-05-26T20:00:00.000Z',
                errors: ['one provider failed'],
                oddsApiIo: {
                    events: [{ id: 'partial', sport: 'basketball', league: 'NBA', home: 'Gamma', away: 'Delta', startTime: '2026-05-27T20:00:00.000Z' }],
                    odds: [{ eventId: 'partial', bookmakers: [{ name: 'Book B', updatedAt: '2026-05-26T19:58:00.000Z', markets: [{ name: 'Moneyline', outcomes: [{ name: 'Gamma', price: 1.8 }, { name: 'Delta', price: 2.2 }] }] }] }],
                },
            },
            { generatedAt: '2026-05-26T20:00:00.000Z', errors: [], oddsApiIo: { events: [], odds: [] } },
            { generatedAt: '2026-05-26T20:00:00.000Z', errors: ['all providers failed'], oddsApiIo: { events: [], odds: [] } },
        ]
        globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => payloads.shift() }))

        expect((await loadSportsbookFeed()).feedState.status).toBe('current')
        expect((await loadSportsbookFeed()).feedState.status).toBe('partial')
        expect((await loadSportsbookFeed()).feedState.status).toBe('empty')
        expect((await loadSportsbookFeed()).feedState.status).toBe('error')
        expect(globalThis.fetch).toHaveBeenCalledTimes(4)
    })

    it('uses blended real-event feed events with estimated odds when a feed is available', async () => {
        const payload = {
            generatedAt: new Date().toISOString(),
            sources: { pandascore: { configured: true, eventCount: 2 } },
            quotas: {},
            marquee: { candidateCount: 2, shownCount: 1, skippedCount: 1, marqueeCount: 1, bigMatchOnly: true },
            errors: [],
            pandascore: {
                matches: [
                    {
                        id: 9001,
                        status: 'running',
                        begin_at: new Date().toISOString(),
                        videogame: { slug: 'cs-go', name: 'CS2' },
                        league: { name: 'Real Major League' },
                        opponents: [
                            { opponent: { name: 'Team Falcon' } },
                            { opponent: { name: 'Team Spirit Real' } },
                        ],
                    },
                    {
                        id: 9002,
                        status: 'not_started',
                        begin_at: new Date(Date.now() + 3600_000).toISOString(),
                        videogame: { slug: 'dota2', name: 'Dota 2' },
                        league: { name: 'Real Arena' },
                        opponents: [
                            { opponent: { name: 'Squad Alpha' } },
                            { opponent: { name: 'Squad Omega' } },
                        ],
                    },
                ],
            },
        }
        globalThis.fetch = vi.fn(async (url) => {
            if (String(url).includes('/api/sportsbook/free-feed')) {
                return { ok: true, status: 200, json: async () => payload }
            }
            // odds-api + in-season calls return empty.
            return { ok: true, status: 200, json: async () => [] }
        })

        const feed = await loadSportsbookFeed()

        expect(feed.feedSource).toBe('blended')
        expect(feed.events.length).toBeGreaterThan(0)
        // No synthetic source and no "Practice" teams should survive.
        expect(feed.events.every(event => event.source !== 'synthetic')).toBe(true)
        expect(feed.events.some(event => event.tags?.includes('estimated-odds'))).toBe(true)
        const blob = feed.events.map(e => `${e.home} ${e.away}`).join(' ')
        expect(blob).not.toMatch(/Practice|Harbor United|River City/i)
        // Live events get curation tags so the home shelves render real teams.
        expect(feed.events.some(event => event.tags?.includes('top'))).toBe(true)
        expect(feed.events.some(event => event.tags?.includes('popular'))).toBe(true)
        expect(feed.marquee).toMatchObject({ candidateCount: 2, shownCount: 1, skippedCount: 1, marqueeCount: 1 })
        // Single-rail structure: the global app sidebar is the only sportsbook nav rail.
        // The redundant in-shell SportsRail was removed to kill the double-sidebar layout.
        expect(shellSource).not.toContain('<SportsRail')
        expect(sportsbookFeedSource).toContain('perSport: 12, minimumVisible: 60, maximumVisible: 120')
        expect(sportsbookFeedSource).toContain('feedEvents = filtered.items.slice(0, 120)')
        expect(sportsHomeSource).toContain('Real-event feed guard active')
        expect(sportsHomeSource).not.toMatch(/MatchdaySpotlight|Big Match Only/)
    })

    it('infers sport IDs from titles without throwing on alias lookup', () => {
        expect(sportIdFromTitle('NBA Playoffs')).toBe('basketball')
        expect(sportIdFromTitle('CS2 Major')).toBe('cs2')
        expect(sportIdFromTitle('UFC Fight Night')).toBe('mma')
        expect(sportIdFromTitle('Formula 1 Grand Prix')).toBe('formula-1')
        expect(sportIdFromTitle('NHL Stanley Cup')).toBe('ice-hockey')
        expect(sportIdFromTitle('Unknown Exhibition')).toBe('soccer')
    })
})
