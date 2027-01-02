import { describe, expect, it } from 'vitest'
import {
  applyPartialCashoutToTicket,
  buildEsportsTheaterTelemetry,
  buildOpenTicketsFromSlip,
  computePartialCashoutOffer,
  createInitialLiveSim,
  settleTicket,
  simulateMatchHighlights,
  type SlipPick,
} from '../sportsbookEngine'
import {
  buildEsportsFixtures,
  buildFallbackFixtures,
  SPORT_CATEGORIES,
} from '../sportsbookFeed'
import {
  SL_PRESETS,
  TP_PRESETS,
  TRAIL_STOP_PRESETS,
  computeStopLossPrice,
  computeTakeProfitPrice,
  computeTrailingStopPrice,
  evaluatePositionBrackets,
} from '../../games/curves/LeverageArenaGame'
import {
  MULTI_PULSE_BASE_LEG_MULT,
  MULTI_PULSE_MAX_COMBINED_MULT,
  MULTI_PULSE_MAX_LEGS,
  MULTI_PULSE_MIN_LEGS,
  MULTI_PULSE_STRICT_EV_CAP,
  computeMultiPulseParlay,
  settleMultiPulseParlay,
} from '../../games/curves/PulseMarketsGame'
import type { MultiAssetParlayTicket } from '../pulseMarkets'

const FIXED_NOW = Date.parse('2026-11-10T18:00:00.000Z')

describe('Wave 3D — Sportsbook Esports Arena Fixtures, Markets & Kickoff Kill-Feed', () => {
  it('exposes Esports category with 6 authentic CS2, LoL, and Valorant fixtures and Esports-specific markets', () => {
    expect(SPORT_CATEGORIES).toContain('Esports')

    const esportsFixtures = buildEsportsFixtures(FIXED_NOW)
    expect(esportsFixtures).toHaveLength(6)
    expect(esportsFixtures.every((f) => f.sport === 'Esports')).toBe(true)

    const matchups = esportsFixtures.map((f) => `${f.homeTeam} vs ${f.awayTeam}`)
    expect(matchups).toEqual(
      expect.arrayContaining([
        'NAVI vs Vitality',
        'FaZe vs Spirit',
        'T1 vs Gen.G',
        'BLG vs G2',
        'Sentinels vs Fnatic',
        'Paper Rex vs Heretics',
      ]),
    )

    // Verify CS2 Majors, LoL LCK/Worlds, and Valorant VCT leagues
    expect(esportsFixtures.some((f) => /CS2 Majors/i.test(f.league))).toBe(true)
    expect(esportsFixtures.some((f) => /LoL LCK/i.test(f.league))).toBe(true)
    expect(esportsFixtures.some((f) => /Valorant VCT/i.test(f.league))).toBe(true)

    // Verify Esports-specific markets on every fixture
    for (const fix of esportsFixtures) {
      expect(fix.markets.moneyline).toHaveLength(2)
      expect(fix.markets.moneyline[0].marketTitle).toBe('Match Winner')

      expect(fix.markets.spread).toHaveLength(2)
      expect(fix.markets.spread[0].marketTitle).toBe('Map Handicap')
      expect(fix.markets.spread.map((s) => s.line).sort((a, b) => Number(a) - Number(b))).toEqual([
        -1.5,
        1.5,
      ])

      expect(fix.markets.total).toHaveLength(2)
      expect(fix.markets.total[0].marketTitle).toBe('Total Rounds')
      expect(fix.markets.total[0].line).toBe(21.5)
      expect(fix.markets.total[0].shortLabel).toBe('O 21.5')
      expect(fix.markets.total[1].shortLabel).toBe('U 21.5')

      const propCategories = new Set(fix.markets.sgpProps.map((p) => p.sgpCategory))
      expect(propCategories.has('Pistol Round Winner')).toBe(true)
      expect(propCategories.has('First Blood')).toBe(true)
    }

    // Fallback slate includes all 6 authentic Esports matchups
    const fallback = buildFallbackFixtures(FIXED_NOW)
    expect(fallback.filter((f) => f.sport === 'Esports').length).toBe(6)
  })

  it('generates deterministic Esports Kill-Feed and Map/Round Scoreboard telemetry for Kickoff Theater', () => {
    const esports = buildEsportsFixtures(FIXED_NOW)
    const cs2 = esports.find((f) => f.homeTeam === 'NAVI')!
    const lol = esports.find((f) => f.homeTeam === 'T1')!
    const val = esports.find((f) => f.homeTeam === 'Sentinels')!

    const cs2Sim = createInitialLiveSim(cs2)
    const cs2Kickoff = simulateMatchHighlights(cs2, 'esports-seed-1')
    const telA = buildEsportsTheaterTelemetry(cs2, cs2Sim, cs2Kickoff, 4)
    const telB = buildEsportsTheaterTelemetry(cs2, cs2Sim, cs2Kickoff, 4)

    expect(telA).toEqual(telB)
    expect(telA.title).toBe('CS2')
    expect(telA.mapName.length).toBeGreaterThan(0)
    expect(telA.killFeed.length).toBeGreaterThanOrEqual(4)
    expect(telA.killFeed.every((k) => k.killer.length > 0 && k.victim.length > 0 && k.weapon.length > 0)).toBe(true)

    const lolTel = buildEsportsTheaterTelemetry(lol, createInitialLiveSim(lol))
    expect(lolTel.title).toBe('LoL')
    expect(lolTel.mapName).toBe("Summoner's Rift")

    const valTel = buildEsportsTheaterTelemetry(val, createInitialLiveSim(val))
    expect(valTel.title).toBe('Valorant')
    expect(valTel.killFeed.length).toBe(4)
  })
})

describe('Wave 3D — Sportsbook 50% Partial Cash-Out Math & Invariants', () => {
  const pick: SlipPick = {
    selectionId: 'sim-esp-cs2-1:moneyline:home',
    fixtureId: 'sim-esp-cs2-1',
    sport: 'Esports',
    league: 'CS2 Majors · PGL Major',
    fixtureLabel: 'NAVI vs Vitality',
    marketKind: 'moneyline',
    marketTitle: 'Match Winner',
    side: 'home',
    label: 'NAVI',
    shortLabel: '1',
    lockedOdds: 2.2,
    isEstimated: true,
  }

  it('computes 50% partial cash-out accurately and clamps edge inputs safely', () => {
    expect(computePartialCashoutOffer(160)).toBe(80)
    expect(computePartialCashoutOffer(160, 0.5)).toBe(80)
    expect(computePartialCashoutOffer(153.33, 0.5)).toBe(76.67)
    expect(computePartialCashoutOffer(200, 0.01)).toBe(20) // clamped to 0.1 min
    expect(computePartialCashoutOffer(200, 0.99)).toBe(180) // clamped to 0.9 max
    expect(computePartialCashoutOffer(0)).toBe(0)
    expect(computePartialCashoutOffer(-50)).toBe(0)
    expect(computePartialCashoutOffer(Number.NaN)).toBe(0)
  })

  it('locks 50% immediately while keeping remaining 50% stake active through full-time settlement', () => {
    const [ticket] = buildOpenTicketsFromSlip([pick], 'singles', 100, { [pick.selectionId]: 100 }, FIXED_NOW)
    expect(ticket.stake).toBe(100)
    expect(ticket.potentialPayout).toBe(220)

    const partial = applyPartialCashoutToTicket(ticket, 160, 0.5)
    expect(partial.valid).toBe(true)
    expect(partial.lockedAmount).toBe(80)
    expect(partial.updatedTicket.outcome).toBe('open')
    expect(partial.updatedTicket.partialCashedOut).toBe(true)
    expect(partial.updatedTicket.partialCashoutAmount).toBe(80)
    expect(partial.updatedTicket.originalStake).toBe(100)
    expect(partial.updatedTicket.remainingStake).toBe(50)
    expect(partial.updatedTicket.stake).toBe(50)
    expect(partial.updatedTicket.potentialPayout).toBe(110)

    // Cannot apply a second partial cash-out on the same ticket
    const secondAttempt = applyPartialCashoutToTicket(partial.updatedTicket, 80, 0.5)
    expect(secondAttempt.valid).toBe(false)
    expect(secondAttempt.lockedAmount).toBe(0)

    // Full-time settlement pays strictly on the remaining 50% stake (110 GC when won)
    const settledWin = settleTicket(partial.updatedTicket, {
      nowMs: FIXED_NOW + 5000,
      rng: () => 0.01,
    })
    expect(settledWin.ticket.outcome).toBe('won')
    expect(settledWin.ticket.payout).toBe(110)

    // Full-time loss still leaves the 80 GC partial cash-out already locked in wallet
    const settledLoss = settleTicket(partial.updatedTicket, {
      nowMs: FIXED_NOW + 5000,
      rng: () => 0.99,
    })
    expect(settledLoss.ticket.outcome).toBe('lost')
    expect(settledLoss.ticket.payout).toBe(0)
  })
})

describe('Wave 3D — Leverage Arena TP / SL & Trailing Stop Bracket Logic', () => {
  it('exposes requested TP, SL, and Trailing Stop presets', () => {
    expect(TP_PRESETS).toEqual([null, 25, 50, 100, 250])
    expect(SL_PRESETS).toEqual([null, 20, 35, 50, 75])
    expect(TRAIL_STOP_PRESETS).toEqual([null, 10, 20, 35])
  })

  it('triggers TP HIT and SL HIT deterministically for both LONG and SHORT positions', () => {
    const entry = 100_000
    const lev = 100
    const edge = 0.04
    const liqMove = (1 - edge) / lev

    const tpLong = computeTakeProfitPrice(entry, 'LONG', lev, edge, 50)!
    const slLong = computeStopLossPrice(entry, 'LONG', lev, edge, 35)!
    expect(tpLong).toBeGreaterThan(entry)
    expect(slLong).toBeLessThan(entry)

    const baseLong = {
      direction: 'LONG' as const,
      entryPrice: entry,
      liquidationPrice: entry * (1 - liqMove),
      leverage: lev,
      houseEdge: edge,
      takeProfitPrice: tpLong,
      stopLossPrice: slLong,
      trailingStopPct: null,
      peakRoiPct: 0,
      trailingStopRoiPct: null,
      trailingStopPrice: null,
    }

    expect(evaluatePositionBrackets(baseLong, tpLong + 1).triggeredReason).toBe('tp')
    expect(evaluatePositionBrackets(baseLong, slLong - 1).triggeredReason).toBe('sl')
    expect(evaluatePositionBrackets(baseLong, entry).triggeredReason).toBeNull()
    expect(evaluatePositionBrackets(baseLong, baseLong.liquidationPrice - 1).triggeredReason).toBe(
      'liquidated',
    )

    // SHORT direction mirrors cleanly
    const tpShort = computeTakeProfitPrice(entry, 'SHORT', lev, edge, 50)!
    const slShort = computeStopLossPrice(entry, 'SHORT', lev, edge, 35)!
    expect(tpShort).toBeLessThan(entry)
    expect(slShort).toBeGreaterThan(entry)

    const baseShort = {
      direction: 'SHORT' as const,
      entryPrice: entry,
      liquidationPrice: entry * (1 + liqMove),
      leverage: lev,
      houseEdge: edge,
      takeProfitPrice: tpShort,
      stopLossPrice: slShort,
      trailingStopPct: null,
      peakRoiPct: 0,
      trailingStopRoiPct: null,
      trailingStopPrice: null,
    }
    expect(evaluatePositionBrackets(baseShort, tpShort - 1).triggeredReason).toBe('tp')
    expect(evaluatePositionBrackets(baseShort, slShort + 1).triggeredReason).toBe('sl')
  })

  it('tracks peak PnL %, ratchets Trailing Stop monotonically upward, and triggers TRAILING STOP on pullback', () => {
    const entry = 50_000
    const lev = 100
    const edge = 0.04
    const liqPrice = entry * (1 - (1 - edge) / lev)

    let state = {
      direction: 'LONG' as const,
      entryPrice: entry,
      liquidationPrice: liqPrice,
      leverage: lev,
      houseEdge: edge,
      takeProfitPrice: null,
      stopLossPrice: null,
      trailingStopPct: 20,
      peakRoiPct: 0,
      trailingStopRoiPct: -20 as number | null,
      trailingStopPrice: computeTrailingStopPrice(entry, 'LONG', lev, edge, -20) as number | null,
    }

    // Step 1: Surge to +80% ROI -> peak becomes ~80%, trail ratchets to ~+60% ROI
    const surgePrice = computeTakeProfitPrice(entry, 'LONG', lev, edge, 80)!
    const step1 = evaluatePositionBrackets(state, surgePrice)
    expect(step1.triggeredReason).toBeNull()
    expect(step1.trailRatcheted).toBe(true)
    expect(step1.nextPeakRoiPct).toBeCloseTo(80, 0)
    expect(step1.nextTrailingStopRoiPct).toBeCloseTo(60, 0)
    expect(step1.nextTrailingStopPrice!).toBeGreaterThan(entry)

    state = {
      ...state,
      peakRoiPct: step1.nextPeakRoiPct,
      trailingStopRoiPct: step1.nextTrailingStopRoiPct,
      trailingStopPrice: step1.nextTrailingStopPrice,
    }

    // Step 2: Small pullback to +68% ROI -> does NOT trigger and does NOT lower trail stop
    const smallPullback = computeTakeProfitPrice(entry, 'LONG', lev, edge, 68)!
    const step2 = evaluatePositionBrackets(state, smallPullback)
    expect(step2.triggeredReason).toBeNull()
    expect(step2.trailRatcheted).toBe(false)
    expect(step2.nextTrailingStopRoiPct).toBe(state.trailingStopRoiPct)

    // Step 3: Pullback crosses +60% ROI trailing stop (to +55% ROI) -> triggers TRAILING STOP
    const hitTrailPrice = computeTakeProfitPrice(entry, 'LONG', lev, edge, 55)!
    const step3 = evaluatePositionBrackets(state, hitTrailPrice)
    expect(step3.triggeredReason).toBe('trail-tp')
    expect(step3.roiPct).toBeGreaterThan(50)
  })
})

describe('Wave 3D — Pulse Markets Multi-Pulse 2–4 Leg Parlay Combos', () => {
  it('enforces 2–4 distinct legs, 1.9^n boosted math, strict EV <= 0.96 clamp, and clean max cap', () => {
    expect(MULTI_PULSE_MIN_LEGS).toBe(2)
    expect(MULTI_PULSE_MAX_LEGS).toBe(4)
    expect(MULTI_PULSE_BASE_LEG_MULT).toBe(1.9)

    // Rejects 1 leg
    const oneLeg = computeMultiPulseParlay([{ assetId: 'BTC', direction: 'UP' }])
    expect(oneLeg.valid).toBe(false)
    expect(oneLeg.combinedMultiplier).toBe(0)

    // 2 legs: 1.9^2 = 3.61 -> +4% boost = 3.75x (EV = 0.25 * 3.75 = 0.9375 <= 0.96)
    const twoLeg = computeMultiPulseParlay([
      { assetId: 'BTC', direction: 'UP' },
      { assetId: 'ETH', direction: 'UP' },
    ])
    expect(twoLeg.valid).toBe(true)
    expect(twoLeg.rawFormulaMultiplier).toBe(3.61)
    expect(twoLeg.boostPct).toBe(4)
    expect(twoLeg.combinedMultiplier).toBe(3.75)
    expect(twoLeg.expectedEv).toBeLessThanOrEqual(MULTI_PULSE_STRICT_EV_CAP)

    // 3 legs (BTC UP + ETH UP + GOLD DOWN): 1.9^3 = 6.86 -> +8% boost = 7.41x
    const threeLeg = computeMultiPulseParlay([
      { assetId: 'BTC', direction: 'UP' },
      { assetId: 'ETH', direction: 'UP' },
      { assetId: 'GOLD', direction: 'DOWN' },
    ])
    expect(threeLeg.valid).toBe(true)
    expect(threeLeg.summaryLabel).toBe('BTC UP + ETH UP + GOLD DOWN')
    expect(threeLeg.rawFormulaMultiplier).toBe(6.86)
    expect(threeLeg.boostPct).toBe(8)
    expect(threeLeg.combinedMultiplier).toBe(7.41)
    expect(threeLeg.expectedEv).toBeLessThanOrEqual(MULTI_PULSE_STRICT_EV_CAP)

    // 4 legs: 1.9^4 = 13.03 -> +13% boost capped cleanly at MULTI_PULSE_MAX_COMBINED_MULT (14.5x)
    const fourLeg = computeMultiPulseParlay([
      { assetId: 'BTC', direction: 'UP' },
      { assetId: 'ETH', direction: 'UP' },
      { assetId: 'GOLD', direction: 'DOWN' },
      { assetId: 'SOL', direction: 'UP' },
      { assetId: 'DOGE', direction: 'DOWN' }, // 5th leg truncated at max 4
    ])
    expect(fourLeg.valid).toBe(true)
    expect(fourLeg.legCount).toBe(4)
    expect(fourLeg.combinedMultiplier).toBeLessThanOrEqual(MULTI_PULSE_MAX_COMBINED_MULT)
    expect(fourLeg.expectedEv).toBeLessThanOrEqual(MULTI_PULSE_STRICT_EV_CAP)

    // Deduplicates duplicate assetId
    const dupes = computeMultiPulseParlay([
      { assetId: 'BTC', direction: 'UP' },
      { assetId: 'BTC', direction: 'DOWN' },
    ])
    expect(dupes.valid).toBe(false)
    expect(dupes.legCount).toBe(1)
  })

  it('settles Multi-Pulse Parlay tickets deterministically as all legs resolve', () => {
    const quote = computeMultiPulseParlay([
      { assetId: 'BTC', direction: 'UP', strikePrice: 90_000, currentPrice: 90_000 },
      { assetId: 'ETH', direction: 'UP', strikePrice: 3_000, currentPrice: 3_000 },
      { assetId: 'GOLD', direction: 'DOWN', strikePrice: 3_000, currentPrice: 3_000 },
    ])

    const ticket: MultiAssetParlayTicket = {
      id: 'mp-test-1',
      roundId: 1,
      windowId: '5m',
      stake: 100,
      legs: quote.legs.map((l) => ({
        assetId: l.assetId,
        side: l.side,
        strikePrice: l.strikePrice,
        currentPrice: l.currentPrice,
        impliedProb: l.impliedProb,
        cents: Math.round(l.impliedProb * 100),
        legMultiplier: l.legMultiplier,
      })),
      baseMultiplier: quote.rawFormulaMultiplier,
      boostPct: quote.boostPct,
      combinedMultiplier: quote.combinedMultiplier,
      createdAt: FIXED_NOW,
    }

    // All 3 legs hit -> full boosted payout (741 GC)
    const winRes = settleMultiPulseParlay(ticket, {
      BTC: 90_120,
      ETH: 3_015,
      GOLD: 2_990,
    })
    expect(winRes.outcome).toBe('win')
    expect(winRes.payout).toBe(741)
    expect(winRes.pnl).toBe(641)

    // Any single leg misses -> full loss (0 GC)
    const lossRes = settleMultiPulseParlay(ticket, {
      BTC: 90_120,
      ETH: 3_015,
      GOLD: 3_010, // GOLD went UP instead of DOWN
    })
    expect(lossRes.outcome).toBe('loss')
    expect(lossRes.payout).toBe(0)
    expect(lossRes.pnl).toBe(-100)

    // All legs exact strike tie -> 1.00x push
    const pushRes = settleMultiPulseParlay(ticket, {
      BTC: 90_000,
      ETH: 3_000,
      GOLD: 3_000,
    })
    expect(pushRes.outcome).toBe('push')
    expect(pushRes.payout).toBe(100)
    expect(pushRes.pnl).toBe(0)
  })
})
