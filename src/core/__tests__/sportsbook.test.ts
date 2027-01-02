/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildOpenTicketsFromSlip,
  calculateEarlyCashout,
  composeSgpSelection,
  computeLiveSimCashoutOffer,
  computeParlayBoost,
  createInitialLiveSim,
  evaluateOddsPolicy,
  parlayBoostPercent,
  quoteSlip,
  settleTicket,
  simulateMatchHighlights,
  SPORTSBOOK_STORAGE_KEY,
  stepLiveSim,
  STRICT_SPORTSBOOK_RTP,
  strictLegWinProbabilities,
  system2ComboCount,
  useSportsbookStore,
  type SlipPick,
} from '../sportsbookEngine'
import {
  americanOrDecimalToDecimal,
  fetchSportsbookFeed,
  normalizeFreeFeedPayload,
  SPORT_CATEGORIES,
  SPORT_CREST_MAP,
  type FreeFeedPayload,
} from '../sportsbookFeed'
import { readStorage } from '../../utils/storage.js'

const FIXED_NOW = Date.parse('2026-10-15T18:00:00.000Z')

function buildRealisticFreeFeedPayload(): FreeFeedPayload {
  return {
    generatedAt: '2026-10-15T17:58:00.000Z',
    cached: true,
    sources: {
      sportsGameOdds: { configured: true, eventCount: 2, primary: true },
      pandascore: { configured: true, eventCount: 3 },
      apiFootball: { configured: true, eventCount: 3, multiSportCount: 4, oddsCount: 1 },
    },
    sportsGameOdds: {
      events: [
        {
          eventID: 'nba-lal-bos-001',
          sportID: 'BASKETBALL',
          leagueID: 'NBA',
          status: { startsAt: '2026-10-15T17:15:00.000Z', started: true, ended: false, finalized: false },
          teams: {
            home: { names: { long: 'Boston Celtics' }, logo: 'https://cdn.example.com/celtics.png' },
            away: { names: { long: 'Los Angeles Lakers' }, logo: 'https://cdn.example.com/lakers.png' },
          },
          score: { home: 72, away: 68 },
          odds: {
            'points-home-game-ml-home': { byBookmaker: { draftkings: { odds: '-150' }, fanduel: { odds: '-145' } } },
            'points-away-game-ml-away': { byBookmaker: { draftkings: { odds: '+130' }, fanduel: { odds: '+125' } } },
            'points-home-game-sp-home': { byBookmaker: { draftkings: { odds: '-110', spread: -3.5 } } },
            'points-away-game-sp-away': { byBookmaker: { draftkings: { odds: '-110', spread: 3.5 } } },
            'points-all-game-ou-over': { byBookmaker: { draftkings: { odds: '-108', overUnder: 224.5 } } },
            'points-all-game-ou-under': { byBookmaker: { draftkings: { odds: '-112', overUnder: 224.5 } } },
          },
          marquee: { score: 92 },
        },
        {
          eventID: 'nfl-kc-phi-002',
          sportID: 'FOOTBALL',
          leagueID: 'NFL',
          status: { startsAt: '2026-10-15T20:30:00.000Z', started: false, ended: false, finalized: false },
          teams: {
            home: { names: { long: 'Kansas City Chiefs' } },
            away: { names: { long: 'Philadelphia Eagles' } },
          },
          odds: {
            'points-home-game-ml-home': { byBookmaker: { betmgm: { odds: '-135' } } },
            'points-away-game-ml-away': { byBookmaker: { betmgm: { odds: '+115' } } },
          },
          marquee: { score: 88 },
        },
      ],
    },
    pandascore: {
      matches: [
        {
          id: 991001,
          name: 'Natus Vincere vs FaZe Clan',
          status: 'running',
          begin_at: '2026-10-15T17:30:00.000Z',
          videogame: { slug: 'cs-go', name: 'Counter-Strike 2' },
          league: { name: 'IEM Cologne' },
          opponents: [
            { opponent: { name: 'Natus Vincere', image_url: 'https://cdn.example.com/navi.png' } },
            { opponent: { name: 'FaZe Clan', image_url: 'https://cdn.example.com/faze.png' } },
          ],
        },
        {
          id: 991002,
          name: 'T1 vs Gen.G',
          status: 'not_started',
          begin_at: '2026-10-15T21:00:00.000Z',
          videogame: { slug: 'league-of-legends', name: 'League of Legends' },
          league: { name: 'LCK Finals' },
          opponents: [
            { opponent: { name: 'T1' } },
            { opponent: { name: 'Gen.G' } },
          ],
        },
        {
          id: 991003,
          name: 'Team Spirit vs Team Liquid',
          status: 'not_started',
          begin_at: '2026-10-16T14:00:00.000Z',
          videogame: { slug: 'dota-2', name: 'Dota 2' },
          league: { name: 'The International' },
          opponents: [
            { opponent: { name: 'Team Spirit' } },
            { opponent: { name: 'Team Liquid' } },
          ],
        },
      ],
    },
    apiFootball: {
      fixtures: [
        {
          fixture: { id: 77001, date: '2026-10-15T19:45:00.000Z', status: { short: 'NS' } },
          league: { name: 'UEFA Champions League', country: 'Europe' },
          teams: {
            home: { name: 'Real Madrid', logo: 'https://cdn.example.com/rm.png' },
            away: { name: 'Arsenal', logo: 'https://cdn.example.com/ars.png' },
          },
          goals: { home: 0, away: 0 },
          marquee: { score: 96 },
        },
        {
          fixture: { id: 77002, date: '2026-10-15T17:10:00.000Z', status: { short: '2H' } },
          league: { name: 'Premier League', country: 'England' },
          teams: {
            home: { name: 'Liverpool' },
            away: { name: 'Chelsea' },
          },
          goals: { home: 2, away: 1 },
        },
        {
          // Finished fixture must be filtered out of the active betting board
          fixture: { id: 77003, date: '2026-10-15T12:00:00.000Z', status: { short: 'FT' } },
          league: { name: 'La Liga', country: 'Spain' },
          teams: {
            home: { name: 'Sevilla' },
            away: { name: 'Valencia' },
          },
          goals: { home: 1, away: 0 },
        },
      ],
      odds: [
        {
          fixture: { id: 77001 },
          bookmakers: [
            {
              name: 'Bet365',
              bets: [
                {
                  id: 1,
                  name: 'Match Winner',
                  values: [
                    { value: 'Home', odd: '1.95' },
                    { value: 'Draw', odd: '3.60' },
                    { value: 'Away', odd: '3.90' },
                  ],
                },
              ],
            },
          ],
        },
      ],
      multiSport: [
        {
          // Duplicate of SportsGameOdds NBA Celtics vs Lakers -> should dedupe & keep SportsGameOdds real odds!
          _gampoApiSport: 'basketball',
          id: 55101,
          date: '2026-10-15T17:15:00.000Z',
          status: { short: 'Q3' },
          league: { name: 'NBA', country: 'USA' },
          teams: { home: { name: 'Boston Celtics' }, away: { name: 'Los Angeles Lakers' } },
          scores: { home: 72, away: 68 },
        },
        {
          _gampoApiSport: 'hockey',
          id: 55102,
          date: '2026-10-15T23:00:00.000Z',
          status: { short: 'NS' },
          league: { name: 'NHL', country: 'USA' },
          teams: { home: { name: 'New York Rangers' }, away: { name: 'Toronto Maple Leafs' } },
        },
        {
          _gampoApiSport: 'baseball',
          id: 55103,
          date: '2026-10-16T01:00:00.000Z',
          status: { short: 'NS' },
          league: { name: 'MLB', country: 'USA' },
          teams: { home: { name: 'New York Yankees' }, away: { name: 'Los Angeles Dodgers' } },
        },
        {
          _gampoApiSport: 'mma',
          id: 55104,
          date: '2026-10-17T02:00:00.000Z',
          status: { short: 'NS' },
          league: { name: 'UFC 315', country: 'USA' },
          fighters: { first: { name: 'Alex Pereira' }, second: { name: 'Magomed Ankalaev' } },
        },
      ],
    },
  }
}

describe('core/sportsbookFeed — Live Real-World Blended Feed Adapter', () => {
  it('converts American and Decimal odds cleanly', () => {
    expect(americanOrDecimalToDecimal('-110')).toBe(1.91)
    expect(americanOrDecimalToDecimal('+150')).toBe(2.5)
    expect(americanOrDecimalToDecimal('-200')).toBe(1.5)
    expect(americanOrDecimalToDecimal('2.35')).toBe(2.35)
    expect(americanOrDecimalToDecimal(0)).toBe(0)
  })

  it('normalizes SportsGameOdds, PandaScore, and API-Football payloads, deduplicates, and ranks real bookmaker live/marquee events first', () => {
    const result = normalizeFreeFeedPayload(buildRealisticFreeFeedPayload(), { nowMs: FIXED_NOW })

    expect(result.isLiveFeed).toBe(true)
    expect(result.fallbackReason).toBeNull()
    expect(result.sourceCounts.simFallback).toBe(0)
    expect(result.sourceCounts.sportsGameOdds).toBe(2)
    expect(result.sourceCounts.pandascore).toBe(3)
    // 2 active soccer fixtures (FT Sevilla vs Valencia excluded) + 3 unique multiSport (duplicate Celtics/Lakers merged)
    expect(result.sourceCounts.apiFootball).toBe(5)
    expect(result.fixtures).toHaveLength(10)

    // #1 MUST be the real bookmaker-priced LIVE NBA game (Celtics vs Lakers)
    const first = result.fixtures[0]
    expect(first.homeTeam).toBe('Boston Celtics')
    expect(first.awayTeam).toBe('Los Angeles Lakers')
    expect(first.source).toBe('sportsGameOdds')
    expect(first.status).toBe('live')
    expect(first.isRealEvent).toBe(true)
    expect(first.isEstimatedOdds).toBe(false)
    expect(first.bookmakerTitle).toContain('DraftKings')
    expect(first.markets.spread[0].line).toBe(-3.5)
    expect(first.markets.total[0].line).toBe(224.5)

    // Next real bookmaker-priced marquee events (Real Madrid vs Arsenal from API-Football & Chiefs vs Eagles from SportsGameOdds)
    const secondAndThird = result.fixtures.slice(1, 3)
    expect(secondAndThird.every((f) => f.isRealEvent && !f.isEstimatedOdds)).toBe(true)
    expect(secondAndThird[0].homeTeam).toBe('Real Madrid')
    expect(secondAndThird[0].bookmakerTitle).toBe('Bet365')
    expect(secondAndThird[0].markets.moneyline).toHaveLength(3) // 1X2 for Soccer

    // Real estimated-odds LIVE fixtures follow real bookmaker-priced events (Liverpool vs Chelsea & NaVi vs FaZe)
    const estLive = result.fixtures.slice(3, 5)
    expect(estLive.every((f) => f.isRealEvent && f.isEstimatedOdds && f.status === 'live')).toBe(true)
    expect(estLive.every((f) => f.bookmakerTitle === 'GamPo Est.')).toBe(true)

    // Every normalized match has deterministic SGP props and valid odds > 1.02
    for (const fixture of result.fixtures) {
      expect(fixture.markets.moneyline.length).toBeGreaterThanOrEqual(2)
      expect(fixture.markets.spread).toHaveLength(2)
      expect(fixture.markets.total).toHaveLength(2)
      expect(fixture.markets.sgpProps.length).toBeGreaterThanOrEqual(4)
      for (const sel of [
        ...fixture.markets.moneyline,
        ...fixture.markets.spread,
        ...fixture.markets.total,
        ...fixture.markets.sgpProps,
      ]) {
        expect(sel.odds).toBeGreaterThan(1.02)
      }
    }
  })

  it('falls back cleanly to synthetic fixtures ONLY when /api/sportsbook/free-feed returns 0 events or fails offline', async () => {
    const emptyResult = normalizeFreeFeedPayload({
      sportsGameOdds: { events: [] },
      pandascore: { matches: [] },
      apiFootball: { fixtures: [], odds: [], multiSport: [] },
    }, { nowMs: FIXED_NOW })

    expect(emptyResult.isLiveFeed).toBe(false)
    expect(emptyResult.realEventCount).toBe(0)
    expect(emptyResult.sourceCounts.simFallback).toBeGreaterThan(8)
    expect(emptyResult.fixtures.every((f) => f.source === 'sim-fallback' && !f.isRealEvent)).toBe(true)

    // All 9 sports represented in offline fallback
    const coveredSports = new Set(emptyResult.fixtures.map((f) => f.sport))
    for (const sport of SPORT_CATEGORIES) {
      expect(coveredSports.has(sport)).toBe(true)
    }

    // Network failure graceful fallback
    const offlineResult = await fetchSportsbookFeed({
      nowMs: FIXED_NOW,
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED')
      }) as unknown as typeof fetch,
    })
    expect(offlineResult.isLiveFeed).toBe(false)
    expect(offlineResult.fallbackReason).toContain('ECONNREFUSED')
    expect(offlineResult.fixtures.length).toBeGreaterThan(8)

    // Live HTTP 200 payload fetch
    const liveResult = await fetchSportsbookFeed({
      nowMs: FIXED_NOW,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => buildRealisticFreeFeedPayload(),
      })) as unknown as typeof fetch,
    })
    expect(liveResult.isLiveFeed).toBe(true)
    expect(liveResult.realEventCount).toBe(10)
  })

  it('verifies all painted sport crest assets exist on disk and App.tsx mounts both /sports and /sportsbook', () => {
    const publicDir = resolve(process.cwd(), 'public')
    for (const [, relPath] of Object.entries(SPORT_CREST_MAP)) {
      if (!relPath) continue
      const fullPath = resolve(publicDir, relPath.replace(/^\//, ''))
      expect(existsSync(fullPath), `Missing painted sport crest: ${relPath}`).toBe(true)
    }

    const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8')
    expect(appSource).toContain('path="/sports"')
    expect(appSource).toContain('path="/sportsbook"')
  })
})

describe('core/sportsbookEngine — Math, Tickets, Cashout & Strict ~96% RTP Calibration', () => {
  const samplePicks: SlipPick[] = [
    {
      selectionId: 'f1:moneyline:home',
      fixtureId: 'f1',
      sport: 'Basketball',
      league: 'NBA',
      fixtureLabel: 'Boston Celtics vs LA Lakers',
      marketKind: 'moneyline',
      marketTitle: 'Moneyline',
      side: 'home',
      label: 'Boston Celtics',
      shortLabel: '1',
      lockedOdds: 1.8,
      isEstimated: false,
    },
    {
      selectionId: 'f2:moneyline:home',
      fixtureId: 'f2',
      sport: 'Soccer',
      league: 'UEFA Champions League',
      fixtureLabel: 'Real Madrid vs Arsenal',
      marketKind: 'moneyline',
      marketTitle: '1X2',
      side: 'home',
      label: 'Real Madrid',
      shortLabel: '1',
      lockedOdds: 2.0,
      isEstimated: false,
    },
    {
      selectionId: 'f3:moneyline:away',
      fixtureId: 'f3',
      sport: 'Esports',
      league: 'IEM Cologne',
      fixtureLabel: 'NaVi vs FaZe',
      marketKind: 'moneyline',
      marketTitle: 'Moneyline',
      side: 'away',
      label: 'FaZe Clan',
      shortLabel: '2',
      lockedOdds: 2.25,
      isEstimated: true,
    },
    {
      selectionId: 'f4:total:over',
      fixtureId: 'f4',
      sport: 'Football',
      league: 'NFL',
      fixtureLabel: 'Chiefs vs Eagles',
      marketKind: 'total',
      marketTitle: 'Total Points',
      side: 'over',
      label: 'Over 48.5',
      shortLabel: 'O 48.5',
      lockedOdds: 1.9,
      isEstimated: false,
    },
  ]

  it('quotes Singles, Parlay (with tiered boost up to +30%), and System 2-of-N accurately', () => {
    // Singles
    const singlesQuote = quoteSlip(samplePicks.slice(0, 2), 'singles', 100, {
      'f1:moneyline:home': 100,
      'f2:moneyline:home': 50,
    })
    expect(singlesQuote.valid).toBe(true)
    expect(singlesQuote.stake).toBe(150)
    expect(singlesQuote.potentialPayout).toBe(280) // 100*1.8 + 50*2.0

    // Parlay boost tiers
    expect(parlayBoostPercent(1)).toBe(0)
    expect(parlayBoostPercent(2)).toBe(5)
    expect(parlayBoostPercent(3)).toBe(12)
    expect(parlayBoostPercent(4)).toBe(20)
    expect(parlayBoostPercent(5)).toBe(25)
    expect(parlayBoostPercent(6)).toBe(30)
    expect(parlayBoostPercent(8)).toBe(30)

    // 4-leg Parlay with +20% boost & strict RTP cap <= 0.96
    const parlay4 = quoteSlip(samplePicks, 'parlay', 100)
    expect(parlay4.valid).toBe(true)
    expect(parlay4.boostPct).toBe(20)
    expect(parlay4.baseOdds).toBe(15.39) // 1.8 * 2.0 * 2.25 * 1.9
    expect(parlay4.effectiveOdds).toBe(18.47) // 15.39 * 1.2
    expect(parlay4.potentialPayout).toBe(1847)
    expect(parlay4.strictExpectedRtp).toBeLessThanOrEqual(STRICT_SPORTSBOOK_RTP + 0.001)

    // System 2-of-4 -> C(4,2) = 6 doubles
    expect(system2ComboCount(3)).toBe(3)
    expect(system2ComboCount(4)).toBe(6)
    expect(system2ComboCount(5)).toBe(10)

    const sys4 = quoteSlip(samplePicks, 'system-2', 120)
    expect(sys4.valid).toBe(true)
    expect(sys4.comboCount).toBe(6)
    expect(sys4.stakePerCombo).toBe(20)
    expect(sys4.strictExpectedRtp).toBeLessThanOrEqual(STRICT_SPORTSBOOK_RTP)
  })

  it('settles System (2-of-N) partial hits accurately when 2 of 3 legs win', () => {
    const [ticket] = buildOpenTicketsFromSlip(samplePicks.slice(0, 3), 'system-2', 90, {}, FIXED_NOW)
    expect(ticket.comboCount).toBe(3) // 30 GC per double

    // Deterministic mock draw: legs 0 and 1 win (roll 0.01), leg 2 misses (roll 0.99)
    let call = 0
    const rolls = [0.01, 0.01, 0.99]
    const res = settleTicket(ticket, {
      nowMs: FIXED_NOW + 1000,
      rng: () => rolls[call++] ?? 0.99,
    })

    expect(res.wonCount).toBe(2)
    expect(res.winningCombos).toBe(1) // pair (0, 1) wins!
    expect(res.ticket.outcome).toBe('partial')
    // 30 * (1.8 * 2.0) = 108 GC
    expect(res.ticket.payout).toBe(108)
  })

  it('enforces Accept Higher Odds policy cleanly', () => {
    const liveUp = { 'f1:moneyline:home': 2.05 }
    const autoUp = evaluateOddsPolicy([samplePicks[0]], liveUp, true)
    expect(autoUp.status).toBe('auto-upgraded')
    expect(autoUp.updatedPicks[0].lockedOdds).toBe(2.05)

    const blockedUp = evaluateOddsPolicy([samplePicks[0]], liveUp, false)
    expect(blockedUp.status).toBe('needs-confirmation')

    // Shortened odds ALWAYS require confirmation even when acceptHigherOdds is ON
    const liveDown = { 'f1:moneyline:home': 1.55 }
    const shortened = evaluateOddsPolicy([samplePicks[0]], liveDown, true)
    expect(shortened.status).toBe('needs-confirmation')
  })

  it('calculates Early Cashout responsively based on live odds drift & match progress', () => {
    const [ticket] = buildOpenTicketsFromSlip([samplePicks[0]], 'singles', 100, { 'f1:moneyline:home': 100 }, FIXED_NOW)
    // Locked at 1.80 -> potential 180 GC

    // Scenario A: Home team surges ahead -> live odds shorten to 1.25
    const favorableSim = {
      f1: {
        fixtureId: 'f1',
        progress: 0.72,
        homeScore: 98,
        awayScore: 86,
        clockDisplay: 'Q4 04:12',
        possessionHome: 58,
        ballX: 74,
        ballY: 48,
        attackingSide: 'home' as const,
        playByPlay: 'Fast break dunk',
        momentumBars: [10, 20, 30],
        quotes: { 'f1:moneyline:home': { odds: 1.25, prevOdds: 1.8, drift: 'down' as const } },
      },
    }
    const favorableCashout = calculateEarlyCashout(ticket, favorableSim)
    expect(favorableCashout.available).toBe(true)
    expect(favorableCashout.cashoutValue).toBeGreaterThan(ticket.stake)
    expect(favorableCashout.profitDelta).toBeGreaterThan(0)
    expect(favorableCashout.cashoutValue).toBeLessThanOrEqual(ticket.potentialPayout * 0.94)

    // Scenario B: Home team trails -> live odds lengthen to 3.40
    const unfavorableSim = {
      f1: {
        ...favorableSim.f1,
        homeScore: 78,
        awayScore: 94,
        quotes: { 'f1:moneyline:home': { odds: 3.4, prevOdds: 1.8, drift: 'up' as const } },
      },
    }
    const rescueCashout = calculateEarlyCashout(ticket, unfavorableSim)
    expect(rescueCashout.available).toBe(true)
    expect(rescueCashout.cashoutValue).toBeLessThan(ticket.stake)
    expect(rescueCashout.profitDelta).toBeLessThan(0)
    expect(rescueCashout.cashoutValue).toBeGreaterThanOrEqual(ticket.stake * 0.1)
  })

  it('composes Same-Game Parlay (SGP) picks and rejects mutually exclusive props', () => {
    const feed = normalizeFreeFeedPayload(buildRealisticFreeFeedPayload(), { nowMs: FIXED_NOW })
    const soccerFixture = feed.fixtures.find((f) => f.sport === 'Soccer')!
    const props = soccerFixture.markets.sgpProps

    // Conflicting pair (BTTS Yes + BTTS No share exclusive group 'btts') -> rejected
    const bttsYes = props.find((p) => p.side === 'btts-yes')!
    const bttsNo = props.find((p) => p.side === 'btts-no')!
    expect(composeSgpSelection(soccerFixture, [bttsYes, bttsNo])).toBeNull()

    // Compatible pair (BTTS Yes + Corners O9.5) -> valid correlated SGP
    const corners = props.find((p) => p.side === 'corners-o95')!
    const sgp = composeSgpSelection(soccerFixture, [bttsYes, corners])
    expect(sgp).not.toBeNull()
    expect(sgp!.isSgp).toBe(true)
    expect(sgp!.sgpLegs).toHaveLength(2)
    expect(sgp!.lockedOdds).toBeGreaterThan(1.5)
    expect(sgp!.lockedOdds).toBeLessThan(bttsYes.odds * corners.odds) // correlation dampener applied
  })

  it('calibrates Strict ~96.0% RTP analytically and via deterministic nextFloat Monte Carlo simulation', () => {
    // 1. Exact analytical EV checks across singles and boosted parlays
    for (const odds of [1.4, 1.91, 2.5, 4.2, 8.5]) {
      const [p] = strictLegWinProbabilities([odds], 0, STRICT_SPORTSBOOK_RTP)
      expect(p * odds).toBeCloseTo(STRICT_SPORTSBOOK_RTP, 3)
    }

    for (const legCount of [2, 3, 4, 5, 6]) {
      const legs = Array.from({ length: legCount }, () => 1.91)
      const boost = parlayBoostPercent(legCount)
      const probs = strictLegWinProbabilities(legs, boost, STRICT_SPORTSBOOK_RTP)
      const jointProb = probs.reduce((a, b) => a * b, 1)
      const boostedOdds = Math.round(legs.reduce((a, b) => a * b, 1) * (1 + boost / 100) * 100) / 100
      expect(jointProb * boostedOdds).toBeLessThanOrEqual(STRICT_SPORTSBOOK_RTP + 0.002)
    }

    // 2. Deterministic nextFloat Monte Carlo (10,000 singles at 2.00x -> ~96% RTP)
    const [template] = buildOpenTicketsFromSlip([samplePicks[1]], 'singles', 10, { 'f2:moneyline:home': 10 }, FIXED_NOW)
    const trials = 10_000
    let totalStaked = 0
    let totalReturned = 0
    for (let i = 0; i < trials; i += 1) {
      totalStaked += template.stake
      const res = settleTicket({ ...template, id: `mc-${i}` })
      totalReturned += res.ticket.payout
    }
    const empiricalRtp = totalReturned / totalStaked
    expect(empiricalRtp).toBeGreaterThan(0.925)
    expect(empiricalRtp).toBeLessThan(0.995)
  })

  it('persists slip state via readStorage/writeStorage and steps live simulation cleanly', () => {
    const prevStorage = globalThis.localStorage
    const backing = new Map<string, string>()
    const memoryStorage: Storage = {
      get length() {
        return backing.size
      },
      clear() {
        backing.clear()
      },
      getItem(key: string) {
        return backing.has(key) ? backing.get(key)! : null
      },
      key(index: number) {
        return [...backing.keys()][index] ?? null
      },
      removeItem(key: string) {
        backing.delete(key)
      },
      setItem(key: string, value: string) {
        backing.set(key, String(value))
      },
    }
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage,
      configurable: true,
      writable: true,
    })

    try {
      useSportsbookStore.getState().resetStore()
      useSportsbookStore.getState().togglePick(samplePicks[0])
      useSportsbookStore.getState().togglePick(samplePicks[1])
      useSportsbookStore.getState().setAcceptHigherOdds(false)

      expect(useSportsbookStore.getState().picks).toHaveLength(2)
      expect(useSportsbookStore.getState().slipMode).toBe('parlay')
      expect(useSportsbookStore.getState().acceptHigherOdds).toBe(false)

      const persisted = readStorage<Record<string, unknown> | null>(SPORTSBOOK_STORAGE_KEY, null)
      expect(persisted).not.toBeNull()
      expect(persisted?.acceptHigherOdds).toBe(false)
      expect(Array.isArray(persisted?.picks) && persisted.picks.length).toBe(2)

      // Live simulation step produces valid radar coordinates and quotes
      const feed = normalizeFreeFeedPayload(buildRealisticFreeFeedPayload(), { nowMs: FIXED_NOW })
      const initial = createInitialLiveSim(feed.fixtures[0])
      const stepped = stepLiveSim(feed.fixtures[0], initial, 5)
      expect(stepped.ballX).toBeGreaterThanOrEqual(5)
      expect(stepped.ballX).toBeLessThanOrEqual(95)
      expect(stepped.momentumBars).toHaveLength(12)

      useSportsbookStore.getState().resetStore()
    } finally {
      if (prevStorage === undefined) {
        // @ts-expect-error restoring undefined localStorage in Node test runtime
        delete globalThis.localStorage
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: prevStorage,
          configurable: true,
          writable: true,
        })
      }
    }
  })
})

describe('core/sportsbookEngine — simulateMatchHighlights (8-beat Kickoff Sim)', () => {
  it('is 100% deterministic for the same (fixture, seed) and produces 8 monotonic sport-aware beats', () => {
    const feed = normalizeFreeFeedPayload(buildRealisticFreeFeedPayload(), { nowMs: FIXED_NOW })
    const nbaFixture = feed.fixtures.find((f) => f.sport === 'Basketball')!
    const soccerFixture = feed.fixtures.find((f) => f.sport === 'Soccer' && f.status !== 'live')!

    const runA = simulateMatchHighlights(soccerFixture, 'kickoff-seed-42')
    const runB = simulateMatchHighlights(soccerFixture, 'kickoff-seed-42')
    expect(runA).toEqual(runB)
    expect(runA.beats).toHaveLength(8)
    expect(runA.beats[7].highlightTone).toBe('whistle')
    expect(runA.beats[7].homeScore).toBe(runA.finalHomeScore)
    expect(runA.beats[7].awayScore).toBe(runA.finalAwayScore)

    // Verify strict monotonicity across all 8 beats for both Soccer (starting 0-0) and live NBA (starting 72-68)
    for (const fixture of [soccerFixture, nbaFixture]) {
      const sim = simulateMatchHighlights(fixture, 'mono-check-77')
      expect(sim.beats).toHaveLength(8)

      let prevHome = fixture.status === 'live' ? fixture.homeScore : 0
      let prevAway = fixture.status === 'live' ? fixture.awayScore : 0
      for (const beat of sim.beats) {
        expect(beat.homeScore).toBeGreaterThanOrEqual(prevHome)
        expect(beat.awayScore).toBeGreaterThanOrEqual(prevAway)
        expect(beat.minute.length).toBeGreaterThan(0)
        expect(beat.eventLabel.length).toBeGreaterThan(0)
        prevHome = beat.homeScore
        prevAway = beat.awayScore
      }

      if (sim.winnerSide === 'home') {
        expect(sim.finalHomeScore).toBeGreaterThan(sim.finalAwayScore)
      } else if (sim.winnerSide === 'away') {
        expect(sim.finalAwayScore).toBeGreaterThan(sim.finalHomeScore)
      } else {
        expect(sim.finalHomeScore).toBe(sim.finalAwayScore)
      }
    }
  })

  it('calibrates simulated winners cleanly to Strict ~96% odds across 2,000 deterministic seeds', () => {
    const feed = normalizeFreeFeedPayload(buildRealisticFreeFeedPayload(), { nowMs: FIXED_NOW })
    // Real Madrid vs Arsenal: Home 1.95, Draw 3.60, Away 3.90 (bookmaker overround ~4.7%)
    const soccerFixture = feed.fixtures.find((f) => f.homeTeam === 'Real Madrid')!
    const homeOdds = soccerFixture.markets.moneyline.find((m) => m.side === 'home')!.odds
    const drawOdds = soccerFixture.markets.moneyline.find((m) => m.side === 'draw')!.odds
    const awayOdds = soccerFixture.markets.moneyline.find((m) => m.side === 'away')!.odds

    const sample = simulateMatchHighlights(soccerFixture, 'cal-probe')
    expect(sample.calibratedProbs.home + sample.calibratedProbs.draw + sample.calibratedProbs.away).toBeCloseTo(1, 3)
    expect(sample.strictExpectedRtp).toBeLessThanOrEqual(STRICT_SPORTSBOOK_RTP + 0.001)
    expect(sample.strictExpectedRtp).toBeGreaterThan(0.92)

    const trials = 2000
    let homeWins = 0
    let draws = 0
    let awayWins = 0
    for (let i = 0; i < trials; i += 1) {
      const res = simulateMatchHighlights(soccerFixture, `strict-mc-${i}`)
      if (res.winnerSide === 'home') homeWins += 1
      else if (res.winnerSide === 'draw') draws += 1
      else awayWins += 1
    }

    // Favorite (1.95) wins strictly more often than underdog (3.90)
    expect(homeWins).toBeGreaterThan(awayWins)

    // Empirical RTP on each moneyline outcome aligns cleanly around ~95-96% Strict calibration
    const homeEmpiricalRtp = (homeWins / trials) * homeOdds
    const drawEmpiricalRtp = (draws / trials) * drawOdds
    const awayEmpiricalRtp = (awayWins / trials) * awayOdds
    expect(homeEmpiricalRtp).toBeGreaterThan(0.88)
    expect(homeEmpiricalRtp).toBeLessThan(1.03)
    expect(drawEmpiricalRtp).toBeGreaterThan(0.86)
    expect(drawEmpiricalRtp).toBeLessThan(1.05)
    expect(awayEmpiricalRtp).toBeGreaterThan(0.86)
    expect(awayEmpiricalRtp).toBeLessThan(1.05)
  })
})

describe('core/sportsbookEngine — v2.10 Parlay Booster & Live Mid-Sim Cash Out', () => {
  it('computes exact Parlay Boost tiers across 1..10 legs', () => {
    expect(computeParlayBoost(0)).toEqual({ multiplier: 1, boostPct: 0, label: null })
    expect(computeParlayBoost(1)).toEqual({ multiplier: 1, boostPct: 0, label: null })
    expect(computeParlayBoost(2)).toEqual({ multiplier: 1, boostPct: 0, label: null })
    expect(computeParlayBoost(3)).toEqual({ multiplier: 1.05, boostPct: 5, label: '+5% PARLAY BOOST' })
    expect(computeParlayBoost(4)).toEqual({ multiplier: 1.1, boostPct: 10, label: '+10% PARLAY BOOST' })
    expect(computeParlayBoost(5)).toEqual({ multiplier: 1.15, boostPct: 15, label: '+15% PARLAY BOOST' })
    expect(computeParlayBoost(6)).toEqual({ multiplier: 1.2, boostPct: 20, label: '+20% PARLAY BOOST' })
    expect(computeParlayBoost(7)).toEqual({ multiplier: 1.25, boostPct: 25, label: '+25% PARLAY BOOST' })
    expect(computeParlayBoost(8)).toEqual({ multiplier: 1.3, boostPct: 30, label: '+30% PARLAY BOOST' })
    expect(computeParlayBoost(9)).toEqual({ multiplier: 1.3, boostPct: 30, label: '+30% PARLAY BOOST' })
    expect(computeParlayBoost(10)).toEqual({ multiplier: 1.3, boostPct: 30, label: '+30% PARLAY BOOST' })
  })

  it('computes deterministic, monotonic, strictly capped Live Mid-Sim Cash Out offers', () => {
    const stake = 100
    const potential = 260
    const totalBeats = 8

    // Finished or out-of-bounds beats return 0
    expect(computeLiveSimCashoutOffer(stake, potential, -1, totalBeats, true, false)).toBe(0)
    expect(computeLiveSimCashoutOffer(stake, potential, 7, totalBeats, true, false)).toBe(0)
    expect(computeLiveSimCashoutOffer(stake, potential, 8, totalBeats, true, false)).toBe(0)
    expect(computeLiveSimCashoutOffer(0, potential, 2, totalBeats, true, false)).toBe(0)
    expect(computeLiveSimCashoutOffer(stake, 0, 2, totalBeats, true, false)).toBe(0)

    // Determinism & strict monotonicity across active beats 0..6
    let prevWin = 0
    let prevTie = Infinity
    let prevTrail = Infinity
    for (let beat = 0; beat < totalBeats - 1; beat += 1) {
      const winOffer = computeLiveSimCashoutOffer(stake, potential, beat, totalBeats, true, false)
      const tieOffer = computeLiveSimCashoutOffer(stake, potential, beat, totalBeats, false, true)
      const trailOffer = computeLiveSimCashoutOffer(stake, potential, beat, totalBeats, false, false)

      // Deterministic repeat call
      expect(computeLiveSimCashoutOffer(stake, potential, beat, totalBeats, true, false)).toBe(winOffer)

      // Strict cap below potentialPayoutGc * 0.94
      expect(winOffer).toBeLessThan(potential * 0.94)
      expect(tieOffer).toBeLessThan(potential * 0.94)
      expect(trailOffer).toBeLessThan(potential * 0.94)

      // Winning pays partial profit lock (62%..88% of potential)
      expect(winOffer).toBeGreaterThanOrEqual(potential * 0.62 - 0.01)
      expect(winOffer).toBeLessThanOrEqual(potential * 0.88 + 0.01)

      // Tied & trailing stay inside 25%..55% of stake salvage range
      expect(tieOffer).toBeGreaterThanOrEqual(stake * 0.45 - 0.01)
      expect(tieOffer).toBeLessThanOrEqual(stake * 0.55 + 0.01)
      expect(trailOffer).toBeGreaterThanOrEqual(stake * 0.25 - 0.01)
      expect(trailOffer).toBeLessThanOrEqual(stake * 0.4 + 0.01)

      // Winning > Tied > Trailing at every active beat
      expect(winOffer).toBeGreaterThan(tieOffer)
      expect(tieOffer).toBeGreaterThan(trailOffer)

      // Monotonic progression
      expect(winOffer).toBeGreaterThan(prevWin)
      expect(tieOffer).toBeLessThan(prevTie)
      expect(trailOffer).toBeLessThan(prevTrail)

      prevWin = winOffer
      prevTie = tieOffer
      prevTrail = trailOffer
    }
  })
})
