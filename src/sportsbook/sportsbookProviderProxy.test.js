import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const env = { SPORTSGAMEODDS_TOKEN: 'fixture-token' }
const START = Date.parse('2026-07-14T00:00:00.000Z')
const FIVE_MINUTES = 5 * 60 * 1000
const providerEnvNames = [
    'SPORTSGAMEODDS_TOKEN', 'SportsGameOdds_token', 'sportsGameOdds_token',
    'PANDASCORE_TOKEN', 'pandascore_token',
    'ODDS_API_IO_TOKEN', 'odds-api_token', 'ODDS_API_TOKEN',
    'API_FOOTBALL_TOKEN', 'api-football_token',
]

function providerResponse(event) {
    return Response.json({ data: [event] })
}

function deferProviderResponse(fetchMock) {
    const { promise, resolve } = Promise.withResolvers()
    fetchMock.mockImplementation(async () => providerResponse(await promise))
    return resolve
}

describe('loadProviderFeed', () => {
    beforeEach(() => {
        for (const name of providerEnvNames) vi.stubEnv(name, undefined)
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(START)
    })

    afterEach(() => {
        vi.resetModules()
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
        vi.useRealTimers()
    })

    it('shares each in-flight refresh and expires the cache five minutes after refresh start', async () => {
        const fetchMock = vi.fn()
        const finishColdRefresh = deferProviderResponse(fetchMock)
        vi.stubGlobal('fetch', fetchMock)
        const { loadProviderFeed } = await import('../../server/sportsbookProviderProxy.js')

        const first = loadProviderFeed(env)
        vi.setSystemTime(START + 1_000)
        const followers = [loadProviderFeed(env), loadProviderFeed(env)]
        vi.setSystemTime(START + 2_000)
        finishColdRefresh({ eventID: 'first-fixture', sportID: 'BASKETBALL' })

        const [fresh, ...joined] = await Promise.all([first, ...followers])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fresh).toMatchObject({
            cached: false,
            generatedAt: '2026-07-14T00:00:02.000Z',
            sources: { sportsGameOdds: { configured: true, primary: true, eventCount: 1 } },
            sportsGameOdds: { events: [{ eventID: 'first-fixture' }] },
            errors: [],
        })
        expect(joined).toEqual([fresh, fresh])

        vi.setSystemTime(START + FIVE_MINUTES - 1)
        expect(await loadProviderFeed(env)).toEqual({ ...fresh, cached: true })
        expect(fetchMock).toHaveBeenCalledTimes(1)

        vi.setSystemTime(START + FIVE_MINUTES)
        const finishExpiredRefresh = deferProviderResponse(fetchMock)
        const expiredRequests = [loadProviderFeed(env), loadProviderFeed(env)]
        vi.setSystemTime(START + FIVE_MINUTES + 2_000)
        finishExpiredRefresh({ eventID: 'next-fixture', sportID: 'BASKETBALL' })

        const [refreshed, joinedRefresh] = await Promise.all(expiredRequests)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(refreshed).toMatchObject({
            cached: false,
            generatedAt: '2026-07-14T00:05:02.000Z',
            sources: { sportsGameOdds: { configured: true, primary: true, eventCount: 1 } },
            sportsGameOdds: { events: [{ eventID: 'next-fixture' }] },
            errors: [],
        })
        expect(joinedRefresh).toEqual(refreshed)
    })

    it('discards upstream error bodies that can contain credentials', async () => {
        const fetchMock = vi.fn(async () => Response.json({ message: 'authorization=fixture-token' }, { status: 500 }))
        vi.stubGlobal('fetch', fetchMock)
        const { loadProviderFeed } = await import('../../server/sportsbookProviderProxy.js')

        expect((await loadProviderFeed(env)).errors).toEqual(['sportsGameOdds returned 500'])
    })

    it('bounds stalled response bodies and stops rotating keys at the refresh deadline', async () => {
        vi.useRealTimers()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
        const fetchMock = vi.fn(async (_url, { signal }) => new Response(new ReadableStream({
            start(controller) {
                signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
            },
        })))
        vi.stubGlobal('fetch', fetchMock)
        const { loadProviderFeed } = await import('../../server/sportsbookProviderProxy.js')
        const feed = loadProviderFeed({ PANDASCORE_TOKEN: 'first,second,third,fourth' })

        await vi.advanceTimersByTimeAsync(6_999)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(13_000)
        expect(fetchMock).toHaveBeenCalledTimes(3)
        await expect(feed).resolves.toMatchObject({ errors: ['pandascore timed out'] })
    })

    it('allows another refresh immediately after an aggregation rejection', async () => {
        // This is valid JSON, but curation cannot convert this malformed sport ID to a string.
        const fetchMock = vi.fn()
            .mockImplementationOnce(async () => providerResponse({ eventID: 'bad-fixture', sportID: { toString: null } }))
            .mockImplementationOnce(async () => providerResponse({ eventID: 'retry-fixture', sportID: 'BASKETBALL' }))
        vi.stubGlobal('fetch', fetchMock)
        const { loadProviderFeed } = await import('../../server/sportsbookProviderProxy.js')

        await expect(loadProviderFeed(env)).rejects.toThrow(TypeError)
        await expect(loadProviderFeed(env)).resolves.toMatchObject({
            cached: false,
            sportsGameOdds: { events: [{ eventID: 'retry-fixture' }] },
            errors: [],
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('short-circuits oddsApiIo after a single 401 and suppresses top-level noise when primary events load', async () => {
        const fetchMock = vi.fn(async (url) => {
            const href = String(url)
            if (href.includes('api.odds-api.io')) {
                return Response.json({ error: 'invalid key' }, { status: 401 })
            }
            return providerResponse({ eventID: 'primary-ok', sportID: 'BASKETBALL' })
        })
        vi.stubGlobal('fetch', fetchMock)
        const { loadProviderFeed } = await import('../../server/sportsbookProviderProxy.js')

        const feed = await loadProviderFeed({
            SPORTSGAMEODDS_TOKEN: 'fixture-token',
            ODDS_API_IO_TOKEN: 'expired-token',
        })
        const oddsApiCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('api.odds-api.io'))
        expect(oddsApiCalls).toHaveLength(1)
        expect(feed.sources.oddsApiIo).toMatchObject({ configured: true, authRejected: true, eventCount: 0 })
        expect(feed.errors).toEqual([])
        expect(feed.sportsGameOdds.events).toHaveLength(1)
    })

    it('slims heavy provider metadata and unmatched odds while preserving adapter normalization', async () => {
        const fetchMock = vi.fn(async (url) => {
            const href = String(url)
            if (href.includes('sportsgameodds.com')) {
                return Response.json({
                    data: [{
                        eventID: 'sgo-slim-1',
                        sportID: 'BASKETBALL',
                        leagueID: 'NBA',
                        teams: {
                            home: { names: { long: 'Boston Celtics' }, logo: 'https://cdn.example/bos.png', roster: Array(20).fill({ name: 'heavy' }) },
                            away: { names: { long: 'Denver Nuggets' }, logo: 'https://cdn.example/den.png', roster: Array(20).fill({ name: 'heavy' }) },
                        },
                        status: { startsAt: '2026-07-14T02:00:00.000Z', started: false, ended: false },
                        players: { p1: { blob: 'x'.repeat(2000) } },
                        odds: {
                            'points-home-game-ml-home': {
                                byBookmaker: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`bm${i}`, { odds: '-115', available: true, lastUpdated: '2026-07-14T00:00:00.000Z', deeplink: 'https://long.example/' + i }])),
                            },
                            'points-away-game-ml-away': {
                                byBookmaker: { bm0: { odds: '+105', available: true, lastUpdated: '2026-07-14T00:00:00.000Z' } },
                            },
                        },
                    }],
                })
            }
            if (href.includes('pandascore.co')) {
                return Response.json([{
                    id: 555,
                    status: 'not_started',
                    begin_at: '2026-07-14T03:00:00.000Z',
                    videogame: { slug: 'valorant', name: 'Valorant' },
                    league: { name: 'VCT' },
                    games: Array(5).fill({ big: 'g'.repeat(500) }),
                    streams_list: Array(5).fill({ url: 'https://stream.example' }),
                    opponents: [
                        { opponent: { name: 'Alpha', image_url: 'https://cdn.example/a.png', extra: 'drop' } },
                        { opponent: { name: 'Beta', image_url: 'https://cdn.example/b.png', extra: 'drop' } },
                    ],
                }])
            }
            if (href.includes('v3.football.api-sports.io/fixtures')) {
                return Response.json({
                    response: [{
                        fixture: { id: 901, date: '2026-07-14T04:00:00.000Z', timestamp: 1783996800, status: { short: 'NS' }, venue: { name: 'Huge Stadium' } },
                        league: { name: 'Premier League', country: 'England', flag: 'https://cdn.example/flag.svg' },
                        teams: {
                            home: { name: 'Arsenal', logo: 'https://cdn.example/ars.png' },
                            away: { name: 'Chelsea', logo: 'https://cdn.example/che.png' },
                        },
                        goals: { home: null, away: null },
                    }],
                })
            }
            if (href.includes('v3.football.api-sports.io/odds')) {
                return Response.json({
                    response: [
                        {
                            fixture: { id: 901 },
                            update: '2026-07-14T00:00:00.000Z',
                            bookmakers: [{ name: 'Bet365', bets: [{ id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '1.90' }, { value: 'Draw', odd: '3.40' }, { value: 'Away', odd: '4.10' }] }, { id: 5, name: 'Goals Over/Under', values: [{ value: 'Over 2.5', odd: '1.80' }] }] }],
                        },
                        {
                            fixture: { id: 999999 },
                            bookmakers: [{ name: 'Bet365', bets: [{ id: 1, name: 'Match Winner', values: [{ value: 'Home', odd: '2.00' }] }] }],
                        },
                    ],
                })
            }
            return Response.json({ response: [] })
        })
        vi.stubGlobal('fetch', fetchMock)
        const { loadProviderFeed } = await import('../../server/sportsbookProviderProxy.js')
        const { normalizeFreeProviderPayload } = await import('./freeFeedAdapters.js')

        const feed = await loadProviderFeed({
            SPORTSGAMEODDS_TOKEN: 'sgo-tok',
            PANDASCORE_TOKEN: 'ps-tok',
            API_FOOTBALL_TOKEN: 'af-tok',
        })

        expect(feed.sportsGameOdds.events[0]).not.toHaveProperty('players')
        expect(Object.keys(feed.sportsGameOdds.events[0].odds['points-home-game-ml-home'].byBookmaker).length).toBeLessThanOrEqual(4)
        expect(feed.pandascore.matches[0]).not.toHaveProperty('games')
        expect(feed.pandascore.matches[0]).not.toHaveProperty('streams_list')
        expect(feed.apiFootball.odds.every(entry => entry.fixture.id === 901)).toBe(true)
        expect(feed.apiFootball.odds[0].bookmakers[0].bets).toHaveLength(1)

        const normalized = normalizeFreeProviderPayload(feed)
        expect(normalized.events.length).toBeGreaterThanOrEqual(3)
        const soccer = normalized.events.find(e => e.home === 'Arsenal')
        expect(soccer?.oddsMode).toBe('real')
    })
})
