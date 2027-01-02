import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildInstantSportsbookFeed,
  SPORT_CATEGORIES,
} from '../sportsbookFeed'
import {
  buildReplayCardPath,
  CHAT_ROOMS,
  computeDeterministicRainDrop,
  getRainCooldownRemainingMs,
  RAIN_COOLDOWN_MS,
  RAIN_MAX_GC,
  RAIN_MIN_GC,
  rollRainDropAmountGc,
  type ChatRoomId,
} from '../../ui/ChatDock'
import {
  computeLiveStatsCurve,
  computeSessionStreak,
  computeWinRatePct,
  findNearestCurveIndex,
} from '../../ui/LiveStatsModal'
import type { SessionPnlPoint } from '../walletStore'

const FIXED_NOW = Date.parse('2026-12-01T18:00:00.000Z')

describe('Stream F — Instant 0ms Sportsbook Hydration', () => {
  it('buildInstantSportsbookFeed() returns ranked Sports + Esports fixtures synchronously with fallbackReason=null and populated sourceCounts', () => {
    const feed = buildInstantSportsbookFeed(FIXED_NOW)

    expect(feed.fallbackReason).toBeNull()
    expect(feed.generatedAt).toBe(new Date(FIXED_NOW).toISOString())
    expect(feed.fixtures.length).toBeGreaterThanOrEqual(15)
    expect(feed.sourceCounts.simFallback).toBe(feed.fixtures.length)
    expect(feed.estimatedOddsCount).toBe(feed.fixtures.length)
    expect(feed.marqueeCount).toBeGreaterThan(0)

    // Covers every single sport category synchronously at 0ms
    const coveredSports = new Set(feed.fixtures.map((f) => f.sport))
    for (const sport of SPORT_CATEGORIES) {
      expect(coveredSports.has(sport), `Missing instant sport category: ${sport}`).toBe(true)
    }

    // Populates all 6 authentic Esports matchups (CS2, LoL, Valorant)
    const esports = feed.fixtures.filter((f) => f.sport === 'Esports')
    expect(esports).toHaveLength(6)
    expect(esports.some((f) => f.status === 'live')).toBe(true)

    // Ranked by marquee score (highest marquee first within instant tier)
    for (let i = 1; i < feed.fixtures.length; i += 1) {
      expect(feed.fixtures[i - 1].marqueeScore).toBeGreaterThanOrEqual(feed.fixtures[i].marqueeScore)
    }

    // Every fixture ships complete bettable markets
    for (const fixture of feed.fixtures) {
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

  it('SportsbookPage initializes feed and liveSims synchronously at 0ms with loadingFeed=false and non-blocking LIVE SYNC indicator', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/SportsbookPage.tsx'), 'utf8')
    expect(src).toContain('buildInstantSportsbookFeed')
    expect(src).toMatch(/useState<SportsbookFeedResult>\(\(\)\s*=>\s*buildInstantSportsbookFeed\(\)\)/)
    expect(src).toMatch(/const\s*\[loadingFeed\]\s*=\s*useState\(false\)/)
    expect(src).toContain('LIVE SYNC')
  })
})

describe('Stream F — Interactive Chat Rooms, Replay Cards & Virtual GC Rain Drop', () => {
  it('exposes the 4 required chat rooms and builds clean slot replay routes', () => {
    expect(CHAT_ROOMS.map((r) => r.label)).toEqual([
      'Global VIP',
      'Slots & Hunts',
      'CS2 Arena',
      'Sports',
    ])

    expect(buildReplayCardPath('gates-ascent', 'rep-gates-ascent-12-abc123')).toBe(
      '/gates-ascent?replay=rep-gates-ascent-12-abc123',
    )
    expect(buildReplayCardPath('/wanted-revelation', 'rep-1')).toBe(
      '/wanted-revelation?replay=rep-1',
    )
  })

  it('generates deterministic Virtual GC Rain Drops strictly bounded within 25–150 GC via rng.ts', () => {
    expect(RAIN_MIN_GC).toBe(25)
    expect(RAIN_MAX_GC).toBe(150)

    const rooms: ChatRoomId[] = ['global-vip', 'slots-hunts', 'cs2-arena', 'sports']
    const observed = new Set<number>()

    for (const room of rooms) {
      for (let bucket = 0; bucket < 125; bucket += 1) {
        const dropA = computeDeterministicRainDrop(room, bucket)
        const dropB = computeDeterministicRainDrop(room, bucket)

        // Strict determinism
        expect(dropA).toEqual(dropB)
        // Strict inclusive [25, 150] bounds
        expect(dropA.amountGc).toBeGreaterThanOrEqual(RAIN_MIN_GC)
        expect(dropA.amountGc).toBeLessThanOrEqual(RAIN_MAX_GC)
        expect(Number.isInteger(dropA.amountGc)).toBe(true)
        observed.add(dropA.amountGc)
      }
    }

    // Healthy spread across [25, 150]
    expect(observed.size).toBeGreaterThan(80)

    // Stateful rng.ts stream rollRainDropAmountGc also stays strictly within [25, 150]
    for (let i = 0; i < 200; i += 1) {
      const amount = rollRainDropAmountGc(`test:rain:${i}`)
      expect(amount).toBeGreaterThanOrEqual(RAIN_MIN_GC)
      expect(amount).toBeLessThanOrEqual(RAIN_MAX_GC)
      expect(Number.isInteger(amount)).toBe(true)
    }
  })

  it('enforces fair rain cooldown timing cleanly', () => {
    expect(getRainCooldownRemainingMs(0, FIXED_NOW)).toBe(0)
    expect(getRainCooldownRemainingMs(FIXED_NOW - RAIN_COOLDOWN_MS, FIXED_NOW)).toBe(0)
    expect(getRainCooldownRemainingMs(FIXED_NOW - RAIN_COOLDOWN_MS - 5000, FIXED_NOW)).toBe(0)
    expect(getRainCooldownRemainingMs(FIXED_NOW - 10_000, FIXED_NOW)).toBe(RAIN_COOLDOWN_MS - 10_000)
  })
})

describe('Stream F — LiveStats HTML5 Canvas Curve, Win Rate & Streak Math', () => {
  it('computes Win Rate % accurately across edge and normal counts', () => {
    expect(computeWinRatePct(0, 0)).toBe(0)
    expect(computeWinRatePct(5, 0)).toBe(100)
    expect(computeWinRatePct(0, 4)).toBe(0)
    expect(computeWinRatePct(3, 1)).toBe(75)
    expect(computeWinRatePct(2, 1)).toBe(66.7)
  })

  it('computes Hot / Cold / Neutral session streaks accurately', () => {
    expect(computeSessionStreak([]).kind).toBe('neutral')

    const hotPts: SessionPnlPoint[] = [
      { t: 1, pnl: -10, staked: 10, won: false },
      { t: 2, pnl: 15, staked: 20, won: true },
      { t: 3, pnl: 40, staked: 30, won: true },
      { t: 4, pnl: 75, staked: 40, won: true },
    ]
    const hot = computeSessionStreak(hotPts)
    expect(hot.kind).toBe('hot')
    expect(hot.count).toBe(3)
    expect(hot.label).toContain('Hot')

    const coldPts: SessionPnlPoint[] = [
      { t: 1, pnl: 25, staked: 10, won: true },
      { t: 2, pnl: 15, staked: 20, won: false },
      { t: 3, pnl: 5, staked: 30, won: false },
      { t: 4, pnl: -5, staked: 40, won: false },
    ]
    const cold = computeSessionStreak(coldPts)
    expect(cold.kind).toBe('cold')
    expect(cold.count).toBe(3)
    expect(cold.label).toContain('Cold')
  })

  it('computes green/red curve geometry with accurate zero baseline, peak/trough markers, and nearest crosshair snap', () => {
    const samplePoints: SessionPnlPoint[] = [
      { t: 1000, pnl: 40, staked: 50, won: true },
      { t: 2000, pnl: 120, staked: 100, won: true },
      { t: 3000, pnl: 20, staked: 200, won: false },
      { t: 4000, pnl: -60, staked: 280, won: false },
      { t: 5000, pnl: 30, staked: 330, won: true },
    ]

    const geom = computeLiveStatsCurve(samplePoints, 320, 140, 12, 16)

    // Includes starting 0 anchor + 5 session points
    expect(geom.points).toHaveLength(6)
    expect(geom.points[0].pnl).toBe(0)
    expect(geom.points[0].y).toBeCloseTo(geom.zeroY, 6)

    // Peak at index 2 (+120), trough at index 4 (-60)
    expect(geom.maxPnl).toBe(120)
    expect(geom.minPnl).toBe(-60)
    expect(geom.peakIndex).toBe(2)
    expect(geom.troughIndex).toBe(4)

    // Positive PnL plots strictly above zeroY (smaller canvas Y); negative plots below zeroY
    expect(geom.points[2].y).toBeLessThan(geom.zeroY)
    expect(geom.points[4].y).toBeGreaterThan(geom.zeroY)
    expect(geom.zeroY).toBeGreaterThan(geom.padY)
    expect(geom.zeroY).toBeLessThan(geom.height - geom.padY)

    // Nearest crosshair snap maps cleanly to exact point indices
    expect(findNearestCurveIndex(geom, geom.points[0].x)).toBe(0)
    expect(findNearestCurveIndex(geom, geom.points[2].x + 2)).toBe(2)
    expect(findNearestCurveIndex(geom, geom.points[4].x - 2)).toBe(4)
    expect(findNearestCurveIndex(geom, geom.width)).toBe(5)
  })
})
