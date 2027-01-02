import { describe, expect, it } from 'vitest'
import {
  BREAKOUT_BAND_PCT,
  BREAKOUT_BASE_MULTIPLIER,
  BULLSEYE_BAND_PCT,
  BULLSEYE_BASE_MULTIPLIER,
  FLASH_LOCKOUT_SECONDS,
  LOCKOUT_SECONDS,
  MAX_IMPLIED_PROB,
  MIN_IMPLIED_PROB,
  PARLAY_STRICT_MAX_EV,
  PULSE_BASE_RTP_PCT,
  PULSE_WINDOW_MAP,
  PULSE_WINDOWS,
  computeBinaryPricing,
  computeCrowdPoolSnapshot,
  computeEarlyCashOut,
  computeMultiAssetParlayQuote,
  computeSideBetQuotes,
  findHitLightningZone,
  formatMarketClock,
  generateCrowdOrder,
  generateLightningZones,
  getAssetVolScale,
  getParlayBoostPct,
  getStreakParlayBonus,
  getWindowLockoutSeconds,
  settleMultiAssetParlay,
  settleRound,
  stepHybridPrice,
  stepSimTurboPrice,
  type LightningZone,
  type MultiAssetParlayTicket,
  type PulseTicket,
} from '../pulseMarkets'

function createSeededRng(seedStart = 0.137): (scope: string) => number {
  let acc = seedStart
  return (scope: string) => {
    let hash = 2166136261
    for (let i = 0; i < scope.length; i += 1) {
      hash ^= scope.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    acc = (acc * 9301 + 49297 + (hash >>> 0)) % 233280
    return (acc % 100_000) / 100_000
  }
}

describe('pulseMarkets pricing & odds engine', () => {
  it('defines 10s Flash (2s lockout) plus 30s Blitz, 1m Sprint, and 5m Pulse windows (3s lockout)', () => {
    expect(PULSE_WINDOWS.map((w) => w.id)).toEqual(['10s', '30s', '1m', '5m'])
    expect(PULSE_WINDOW_MAP['10s'].label).toBe('10s Flash')
    expect(PULSE_WINDOW_MAP['10s'].durationSec).toBe(10)
    expect(PULSE_WINDOW_MAP['10s'].durationMs).toBe(10_000)
    expect(PULSE_WINDOW_MAP['10s'].lockoutSec).toBe(FLASH_LOCKOUT_SECONDS)
    expect(getWindowLockoutSeconds('10s')).toBe(2)

    expect(PULSE_WINDOW_MAP['30s'].durationSec).toBe(30)
    expect(PULSE_WINDOW_MAP['1m'].durationSec).toBe(60)
    expect(PULSE_WINDOW_MAP['5m'].durationSec).toBe(300)
    for (const id of ['30s', '1m', '5m'] as const) {
      expect(PULSE_WINDOW_MAP[id].lockoutSec).toBe(LOCKOUT_SECONDS)
      expect(getWindowLockoutSeconds(id)).toBe(3)
    }
  })

  it('prices 10s Flash rounds cleanly and enforces its 2s final lockout on early cash-out', () => {
    const atStrike = computeBinaryPricing({
      currentPrice: 90_000,
      strikePrice: 90_000,
      remainingSec: 10,
      durationSec: 10,
      assetId: 'BTC',
      oddsMode: 'strict',
    })
    expect(atStrike.yesCents).toBe(50)
    expect(atStrike.noCents).toBe(50)
    expect(atStrike.yesMultiplier).toBe(1.92)

    const surge = computeBinaryPricing({
      currentPrice: 90_045,
      strikePrice: 90_000,
      remainingSec: 2.5,
      durationSec: 10,
      assetId: 'BTC',
      oddsMode: 'strict',
    })
    expect(surge.pYes).toBeGreaterThan(0.6)

    const flashTicket: PulseTicket = {
      id: 't-flash-10s',
      roundId: 1,
      assetId: 'BTC',
      kind: 'YES',
      stake: 100,
      entryPrice: 90_000,
      entryProb: 0.5,
      entryCents: 50,
      entryMultiplier: 1.92,
      createdAt: 1000,
      elapsedSec: 2,
    }

    // At 2.5s remaining (> 2s flash lockout), early cash-out is still open for 10s Flash!
    const openQuote = computeEarlyCashOut({
      ticket: flashTicket,
      pricing: surge,
      remainingSec: 2.5,
      lockoutSec: PULSE_WINDOW_MAP['10s'].lockoutSec,
    })
    expect(openQuote.canCashOut).toBe(true)

    // At <= 2s remaining, 10s Flash locks cleanly
    const lockedAtBoundary = computeEarlyCashOut({
      ticket: flashTicket,
      pricing: surge,
      remainingSec: 2.0,
      lockoutSec: PULSE_WINDOW_MAP['10s'].lockoutSec,
    })
    const lockedLate = computeEarlyCashOut({
      ticket: flashTicket,
      pricing: surge,
      remainingSec: 1.4,
      lockoutSec: PULSE_WINDOW_MAP['10s'].lockoutSec,
    })
    expect(lockedAtBoundary.canCashOut).toBe(false)
    expect(lockedLate.canCashOut).toBe(false)
  })

  it('prices exact at-strike markets cleanly at 50¢ / 50¢ with symmetric multipliers', () => {
    const pricing = computeBinaryPricing({
      currentPrice: 90_000,
      strikePrice: 90_000,
      remainingSec: 30,
      durationSec: 30,
      assetId: 'BTC',
      oddsMode: 'strict',
    })

    expect(pricing.pYes).toBe(0.5)
    expect(pricing.pNo).toBe(0.5)
    expect(pricing.yesCents).toBe(50)
    expect(pricing.noCents).toBe(50)
    expect(pricing.yesCents + pricing.noCents).toBe(100)
    expect(pricing.yesMultiplier).toBe(1.92)
    expect(pricing.noMultiplier).toBe(1.92)
    expect(pricing.effectiveRtpPct).toBe(PULSE_BASE_RTP_PCT)
    expect(PULSE_BASE_RTP_PCT).toBe(96.0)
  })

  it('increases YES probability monotonically with price above strike and shrinking time', () => {
    const below = computeBinaryPricing({
      currentPrice: 89_920,
      strikePrice: 90_000,
      remainingSec: 20,
      durationSec: 30,
      oddsMode: 'strict',
    })
    const aboveEarly = computeBinaryPricing({
      currentPrice: 90_060,
      strikePrice: 90_000,
      remainingSec: 25,
      durationSec: 30,
      oddsMode: 'strict',
    })
    const aboveLate = computeBinaryPricing({
      currentPrice: 90_060,
      strikePrice: 90_000,
      remainingSec: 4,
      durationSec: 30,
      oddsMode: 'strict',
    })

    expect(below.pYes).toBeLessThan(0.5)
    expect(below.yesMultiplier).toBeGreaterThan(below.noMultiplier)
    expect(aboveEarly.pYes).toBeGreaterThan(0.5)
    expect(aboveLate.pYes).toBeGreaterThan(aboveEarly.pYes)
    expect(aboveLate.yesMultiplier).toBeLessThan(aboveEarly.yesMultiplier)
    expect(aboveLate.noMultiplier).toBeGreaterThan(aboveEarly.noMultiplier)
  })

  it('clamps extreme moves cleanly inside [0.05, 0.95] and keeps cents summing to 100', () => {
    const moon = computeBinaryPricing({
      currentPrice: 95_000,
      strikePrice: 90_000,
      remainingSec: 2,
      durationSec: 30,
      oddsMode: 'strict',
    })
    const crash = computeBinaryPricing({
      currentPrice: 85_000,
      strikePrice: 90_000,
      remainingSec: 2,
      durationSec: 30,
      oddsMode: 'strict',
    })

    expect(moon.pYes).toBe(MAX_IMPLIED_PROB)
    expect(moon.pNo).toBe(MIN_IMPLIED_PROB)
    expect(moon.yesCents).toBe(95)
    expect(moon.noCents).toBe(5)
    expect(crash.pYes).toBe(MIN_IMPLIED_PROB)
    expect(crash.pNo).toBe(MAX_IMPLIED_PROB)
    expect(crash.yesCents + crash.noCents).toBe(100)
  })

  it('respects oddsBoostedRtp(96.0, oddsMode) across strict < balanced < lucky', () => {
    const strict = computeBinaryPricing({
      currentPrice: 90_030,
      strikePrice: 90_000,
      remainingSec: 20,
      durationSec: 30,
      oddsMode: 'strict',
    })
    const balanced = computeBinaryPricing({
      currentPrice: 90_030,
      strikePrice: 90_000,
      remainingSec: 20,
      durationSec: 30,
      oddsMode: 'balanced',
    })
    const lucky = computeBinaryPricing({
      currentPrice: 90_030,
      strikePrice: 90_000,
      remainingSec: 20,
      durationSec: 30,
      oddsMode: 'lucky',
    })

    expect(strict.effectiveRtpPct).toBe(96.0)
    expect(balanced.effectiveRtpPct).toBeGreaterThan(strict.effectiveRtpPct)
    expect(lucky.effectiveRtpPct).toBeGreaterThan(balanced.effectiveRtpPct)
    expect(lucky.yesMultiplier).toBeGreaterThanOrEqual(balanced.yesMultiplier)
    expect(balanced.yesMultiplier).toBeGreaterThanOrEqual(strict.yesMultiplier)
  })

  it('enforces strict 96.0% base RTP (<= 96.5% EV with rounding) across the full [0.05, 0.95] binary curve', () => {
    const strike = 90_000
    for (let delta = -400; delta <= 400; delta += 20) {
      const snap = computeBinaryPricing({
        currentPrice: strike + delta,
        strikePrice: strike,
        remainingSec: 15,
        durationSec: 30,
        assetId: 'BTC',
        oddsMode: 'strict',
      })
      expect(snap.effectiveRtpPct).toBe(96.0)
      expect(snap.pYes * snap.yesMultiplier).toBeLessThanOrEqual(0.965)
      expect(snap.pNo * snap.noMultiplier).toBeLessThanOrEqual(0.965)
    }
  })

  it('scales volatility cleanly across low-vol GOLD and high-vol DOGE', () => {
    expect(getAssetVolScale('GOLD')).toBeLessThan(getAssetVolScale('BTC'))
    expect(getAssetVolScale('DOGE')).toBeGreaterThan(getAssetVolScale('BTC'))
  })

  it('quotes Bullseye Pin (5.8×) and Breakout Surge (7.2×) respecting oddsMode', () => {
    const strict = computeSideBetQuotes('strict')
    const lucky = computeSideBetQuotes('lucky')
    expect(strict.bullseyeMultiplier).toBe(BULLSEYE_BASE_MULTIPLIER)
    expect(strict.breakoutMultiplier).toBe(BREAKOUT_BASE_MULTIPLIER)
    expect(strict.bullseyeMultiplier).toBe(5.8)
    expect(strict.breakoutMultiplier).toBe(7.2)
    expect(strict.bullseyeBandPct).toBe(BULLSEYE_BAND_PCT)
    expect(strict.breakoutBandPct).toBe(BREAKOUT_BAND_PCT)
    expect(lucky.bullseyeMultiplier).toBeGreaterThan(strict.bullseyeMultiplier)
    expect(lucky.breakoutMultiplier).toBeGreaterThan(strict.breakoutMultiplier)
  })
})

describe('pulseMarkets early cash-out mark-to-market', () => {
  it('prevents instant buy-and-cashout arbitrage across all odds modes', () => {
    for (const mode of ['strict', 'balanced', 'lucky'] as const) {
      const pricing = computeBinaryPricing({
        currentPrice: 90_020,
        strikePrice: 90_000,
        remainingSec: 20,
        durationSec: 30,
        oddsMode: mode,
      })
      const ticket: PulseTicket = {
        id: 't-arb',
        roundId: 1,
        assetId: 'BTC',
        kind: 'YES',
        stake: 100,
        entryPrice: 90_020,
        entryProb: pricing.pYes,
        entryCents: pricing.yesCents,
        entryMultiplier: pricing.yesMultiplier,
        createdAt: 1000,
        elapsedSec: 10,
      }
      const quote = computeEarlyCashOut({ ticket, pricing, remainingSec: 20 })
      expect(quote.canCashOut).toBe(true)
      expect(quote.cashOutValue).toBeLessThan(ticket.stake)
      expect(quote.pnl).toBeLessThan(0)
    }
  })

  it('delivers strong mark-to-market profit when YES surges from 40¢ to ~79¢', () => {
    const ticket: PulseTicket = {
      id: 't-surge',
      roundId: 1,
      assetId: 'BTC',
      kind: 'YES',
      stake: 100,
      entryPrice: 89_960,
      entryProb: 0.4,
      entryCents: 40,
      entryMultiplier: 2.41,
      createdAt: 1000,
      elapsedSec: 5,
    }
    const surgedPricing = {
      ...computeBinaryPricing({
        currentPrice: 90_080,
        strikePrice: 90_000,
        remainingSec: 10,
        durationSec: 30,
        oddsMode: 'strict',
      }),
      pYes: 0.79,
      pNo: 0.21,
      yesCents: 79,
      noCents: 21,
    }
    const quote = computeEarlyCashOut({ ticket, pricing: surgedPricing, remainingSec: 10 })

    expect(quote.canCashOut).toBe(true)
    expect(quote.cashOutValue).toBeGreaterThan(180)
    expect(quote.cashOutValue).toBeLessThan(241)
    expect(quote.roiPct).toBeGreaterThan(80)
  })

  it('locks early cash-out during final 3 seconds and disables it for side-bets', () => {
    const pricing = computeBinaryPricing({
      currentPrice: 90_050,
      strikePrice: 90_000,
      remainingSec: 2.5,
      durationSec: 30,
      oddsMode: 'strict',
    })
    const yesTicket: PulseTicket = {
      id: 't-lock',
      roundId: 1,
      assetId: 'BTC',
      kind: 'YES',
      stake: 100,
      entryPrice: 90_000,
      entryProb: 0.5,
      entryCents: 50,
      entryMultiplier: 1.92,
      createdAt: 1000,
      elapsedSec: 2,
    }
    const sideTicket: PulseTicket = {
      id: 't-side',
      roundId: 1,
      assetId: 'BTC',
      kind: 'BULLSEYE',
      stake: 50,
      entryPrice: 90_000,
      entryProb: null,
      entryCents: null,
      entryMultiplier: 6.5,
      createdAt: 1000,
      elapsedSec: 2,
    }

    expect(computeEarlyCashOut({ ticket: yesTicket, pricing, remainingSec: 3 }).canCashOut).toBe(false)
    expect(computeEarlyCashOut({ ticket: yesTicket, pricing, remainingSec: 2.5 }).canCashOut).toBe(false)
    expect(computeEarlyCashOut({ ticket: sideTicket, pricing, remainingSec: 20 }).canCashOut).toBe(false)
  })
})

describe('pulseMarkets lightning zones, streak parlay, and settlement', () => {
  it('spawns deterministic MOON and CRASH lightning zones with multipliers in {2,3,5,10}', () => {
    const validMultipliers = new Set([2, 3, 5, 10])
    const strike = 100_000

    const [moonA, crashA] = generateLightningZones({
      roundId: 7,
      assetId: 'BTC',
      strikePrice: strike,
      rngFn: createSeededRng(0.25),
    })
    const [moonB, crashB] = generateLightningZones({
      roundId: 7,
      assetId: 'BTC',
      strikePrice: strike,
      rngFn: createSeededRng(0.25),
    })

    expect(moonA).toEqual(moonB)
    expect(crashA).toEqual(crashB)
    expect(moonA.side).toBe('MOON')
    expect(crashA.side).toBe('CRASH')
    expect(moonA.triggerPrice).toBeGreaterThan(strike)
    expect(crashA.triggerPrice).toBeLessThan(strike)
    expect(validMultipliers.has(moonA.multiplier)).toBe(true)
    expect(validMultipliers.has(crashA.multiplier)).toBe(true)

    expect(findHitLightningZone(moonA.triggerPrice + 1, strike, [moonA, crashA])?.side).toBe('MOON')
    expect(findHitLightningZone(crashA.triggerPrice - 1, strike, [moonA, crashA])?.side).toBe('CRASH')
    expect(findHitLightningZone(strike, strike, [moonA, crashA])).toBeNull()
  })

  it('computes exact Hot-Hand Parlay streak tiers (2W +10%, 3W +25%, 4W +50%, 5W+ +100%)', () => {
    expect(getStreakParlayBonus(0).bonusPct).toBe(0)
    expect(getStreakParlayBonus(1).bonusPct).toBe(0)
    expect(getStreakParlayBonus(2)).toMatchObject({ bonusPct: 10, multiplier: 1.1 })
    expect(getStreakParlayBonus(3)).toMatchObject({ bonusPct: 25, multiplier: 1.25 })
    expect(getStreakParlayBonus(4)).toMatchObject({ bonusPct: 50, multiplier: 1.5 })
    expect(getStreakParlayBonus(5)).toMatchObject({ bonusPct: 100, multiplier: 2.0 })
    expect(getStreakParlayBonus(9)).toMatchObject({ bonusPct: 100, multiplier: 2.0 })
  })

  it('stacks Lightning Zone boost with Streak Parlay on winning binary tickets', () => {
    const strike = 100_000
    const zones: LightningZone[] = [
      {
        id: 'lz-m',
        side: 'MOON',
        thresholdPct: 0.0008,
        signedThresholdPct: 0.0008,
        triggerPrice: 100_080,
        multiplier: 3,
        label: 'MOON ZONE +0.08% · 3×',
      },
      {
        id: 'lz-c',
        side: 'CRASH',
        thresholdPct: 0.0008,
        signedThresholdPct: -0.0008,
        triggerPrice: 99_920,
        multiplier: 5,
        label: 'CRASH ZONE -0.08% · 5×',
      },
    ]

    const yesTicket: PulseTicket = {
      id: 't-yes',
      roundId: 10,
      assetId: 'BTC',
      kind: 'YES',
      stake: 100,
      entryPrice: 100_000,
      entryProb: 0.5,
      entryCents: 50,
      entryMultiplier: 1.93,
      createdAt: 1000,
      elapsedSec: 4,
    }

    // Previous streak = 2W -> winning this round makes streak 3W (+25% parlay = 1.25x)
    // Close = 100_100 (+0.10%) -> hits 3x MOON lightning zone!
    // Effective mult = 1.93 * 3 * 1.25 = 7.24x -> Payout = 724 GC
    const result = settleRound({
      roundId: 10,
      strikePrice: strike,
      closePrice: 100_100,
      zones,
      tickets: [yesTicket],
      previousStreak: 2,
    })

    expect(result.winningSide).toBe('YES')
    expect(result.hitLightningZone?.side).toBe('MOON')
    expect(result.nextStreak).toBe(3)
    expect(result.appliedParlay.bonusPct).toBe(25)
    expect(result.ticketOutcomes[0].lightningMultiplier).toBe(3)
    expect(result.ticketOutcomes[0].parlayMultiplier).toBe(1.25)
    expect(result.ticketOutcomes[0].effectiveMultiplier).toBe(7.24)
    expect(result.totalPayout).toBe(724)
    expect(result.totalPnl).toBe(624)
  })

  it('settles exact ties as 1.00× push for YES/NO while awarding BULLSEYE side-bets', () => {
    const strike = 50_000
    const zones = generateLightningZones({
      roundId: 12,
      assetId: 'BTC',
      strikePrice: strike,
      rngFn: createSeededRng(0.41),
    })

    const tickets: PulseTicket[] = [
      {
        id: 't-yes',
        roundId: 12,
        assetId: 'BTC',
        kind: 'YES',
        stake: 100,
        entryPrice: strike,
        entryProb: 0.5,
        entryCents: 50,
        entryMultiplier: 1.93,
        createdAt: 1000,
        elapsedSec: 5,
      },
      {
        id: 't-bull',
        roundId: 12,
        assetId: 'BTC',
        kind: 'BULLSEYE',
        stake: 50,
        entryPrice: strike,
        entryProb: null,
        entryCents: null,
        entryMultiplier: 6.5,
        createdAt: 1001,
        elapsedSec: 6,
      },
    ]

    const result = settleRound({
      roundId: 12,
      strikePrice: strike,
      closePrice: strike,
      zones,
      tickets,
      previousStreak: 1,
    })

    expect(result.winningSide).toBe('TIE')
    expect(result.bullseyeHit).toBe(true)
    expect(result.breakoutHit).toBe(false)
    expect(result.ticketOutcomes[0].outcome).toBe('push')
    expect(result.ticketOutcomes[0].payout).toBe(100)
    expect(result.ticketOutcomes[1].outcome).toBe('win')
    // Total stake = 150, prelim payout = 100 + 325 = 425 > 150 -> streak becomes 2W (+10%)
    expect(result.nextStreak).toBe(2)
    expect(result.ticketOutcomes[1].effectiveMultiplier).toBe(7.15)
    expect(result.ticketOutcomes[1].payout).toBe(357.5)
  })

  it('prevents streak-parlay farming by hedging equal YES and NO stakes', () => {
    const strike = 100_000
    const zones = generateLightningZones({
      roundId: 15,
      assetId: 'BTC',
      strikePrice: strike,
      rngFn: createSeededRng(0.11),
    })

    const hedgeTickets: PulseTicket[] = [
      {
        id: 'h-yes',
        roundId: 15,
        assetId: 'BTC',
        kind: 'YES',
        stake: 100,
        entryPrice: strike,
        entryProb: 0.5,
        entryCents: 50,
        entryMultiplier: 1.93,
        createdAt: 1000,
        elapsedSec: 3,
      },
      {
        id: 'h-no',
        roundId: 15,
        assetId: 'BTC',
        kind: 'NO',
        stake: 100,
        entryPrice: strike,
        entryProb: 0.5,
        entryCents: 50,
        entryMultiplier: 1.93,
        createdAt: 1001,
        elapsedSec: 4,
      },
    ]

    // Close slightly above strike (outside Lightning zone) -> YES pays 193, NO pays 0, total 193 < 200 stake
    const res = settleRound({
      roundId: 15,
      strikePrice: strike,
      closePrice: 100_020,
      zones,
      tickets: hedgeTickets,
      previousStreak: 3,
    })

    expect(res.totalStake).toBe(200)
    expect(res.totalPayout).toBe(193)
    expect(res.totalPnl).toBe(-7)
    expect(res.nextStreak).toBe(0)
    expect(res.appliedParlay.bonusPct).toBe(0)
  })

  it('resolves BREAKOUT SURGE side-bets on ±0.12%+ moves and resets streak on losses', () => {
    const strike = 100_000
    const zones = generateLightningZones({
      roundId: 19,
      assetId: 'BTC',
      strikePrice: strike,
      rngFn: createSeededRng(0.62),
    })

    const breakoutWin = settleRound({
      roundId: 19,
      strikePrice: strike,
      closePrice: 99_860, // -0.14%
      zones,
      tickets: [
        {
          id: 't-br',
          roundId: 19,
          assetId: 'BTC',
          kind: 'BREAKOUT',
          stake: 40,
          entryPrice: strike,
          entryProb: null,
          entryCents: null,
          entryMultiplier: 8.5,
          createdAt: 1000,
          elapsedSec: 2,
        },
      ],
      previousStreak: 0,
    })

    expect(breakoutWin.breakoutHit).toBe(true)
    expect(breakoutWin.totalPayout).toBe(340)
    expect(breakoutWin.nextStreak).toBe(1)

    const lossRound = settleRound({
      roundId: 20,
      strikePrice: strike,
      closePrice: 100_010, // +0.01%
      zones,
      tickets: [
        {
          id: 't-br-loss',
          roundId: 20,
          assetId: 'BTC',
          kind: 'BREAKOUT',
          stake: 40,
          entryPrice: strike,
          entryProb: null,
          entryCents: null,
          entryMultiplier: 8.5,
          createdAt: 1000,
          elapsedSec: 2,
        },
      ],
      previousStreak: 4,
    })

    expect(lossRound.breakoutHit).toBe(false)
    expect(lossRound.totalPayout).toBe(0)
    expect(lossRound.nextStreak).toBe(0)
  })
})

describe('pulseMarkets hybrid/sim price engine, crowd tape & clock', () => {
  it('anchors hybrid live micro-ticks tightly around the real Binance price', () => {
    const rng = createSeededRng(0.77)
    const realAnchor = 92_500
    let price = realAnchor
    let momentum = 0

    for (let i = 1; i <= 400; i += 1) {
      const step = stepHybridPrice({
        currentPrice: price,
        realAnchorPrice: realAnchor,
        assetId: 'BTC',
        tickSeq: i,
        prevMomentum: momentum,
        rngFn: rng,
      })
      price = step.nextPrice
      momentum = step.nextMomentum
      expect(Number.isFinite(price)).toBe(true)
      expect(price).toBeGreaterThanOrEqual(realAnchor * 0.995)
      expect(price).toBeLessThanOrEqual(realAnchor * 1.005)
    }
  })

  it('produces lively bounded deterministic steps in SIM TURBO mode', () => {
    const rng = createSeededRng(0.31)
    const anchor = 180
    let price = anchor
    let momentum = 0
    let minSeen = anchor
    let maxSeen = anchor

    for (let i = 1; i <= 250; i += 1) {
      const step = stepSimTurboPrice({
        currentPrice: price,
        anchorPrice: anchor,
        assetId: 'SOL',
        tickSeq: i,
        prevMomentum: momentum,
        rngFn: rng,
      })
      price = step.nextPrice
      momentum = step.nextMomentum
      minSeen = Math.min(minSeen, price)
      maxSeen = Math.max(maxSeen, price)
    }

    expect(maxSeen).toBeGreaterThan(anchor)
    expect(minSeen).toBeLessThan(anchor)
    expect(price).toBeGreaterThan(anchor * 0.85)
    expect(price).toBeLessThan(anchor * 1.15)
  })

  it('generates deterministic crowd liquidity pools and whale orders', () => {
    const rng = createSeededRng(0.55)
    const pricing = computeBinaryPricing({
      currentPrice: 90_040,
      strikePrice: 90_000,
      remainingSec: 18,
      durationSec: 30,
      oddsMode: 'strict',
    })
    const sideBets = computeSideBetQuotes('strict')

    const pool = computeCrowdPoolSnapshot({
      pYes: pricing.pYes,
      roundId: 4,
      elapsedSec: 12,
      playerYesGc: 500,
      playerNoGc: 0,
      rngFn: rng,
    })
    expect(pool.yesSharePct + pool.noSharePct).toBe(100)
    expect(pool.yesPoolGc).toBeGreaterThan(500)

    const order = generateCrowdOrder({
      roundId: 4,
      orderSeq: 9,
      pricing,
      sideBets,
      nowMs: 1_700_000_000_000,
      rngFn: rng,
    })
    expect(order.handle.startsWith('@')).toBe(true)
    expect(order.stakeGc).toBeGreaterThan(0)
    expect(order.multiplier).toBeGreaterThan(1)
  })

  it('formats countdown clocks with tenths below 10s and MM:SS above', () => {
    expect(formatMarketClock(300)).toBe('05:00')
    expect(formatMarketClock(65)).toBe('01:05')
    expect(formatMarketClock(10)).toBe('00:10')
    expect(formatMarketClock(9.4)).toBe('00:09.4')
    expect(formatMarketClock(0)).toBe('00:00.0')
  })
})

describe('pulseMarkets Multi-Asset Parlay Slip pricing & settlement', () => {
  it('computes Parlay Boost ladder (2L +4%, 3L +8%, 4L +13%) and never exceeds 97.5% EV in Strict mode', () => {
    expect(getParlayBoostPct(1)).toBe(0)
    expect(getParlayBoostPct(2)).toBe(4)
    expect(getParlayBoostPct(3)).toBe(8)
    expect(getParlayBoostPct(4)).toBe(13)

    const single = computeMultiAssetParlayQuote({
      legs: [{ assetId: 'BTC', side: 'YES', strikePrice: 90_000, currentPrice: 90_000 }],
      remainingSec: 25,
      durationSec: 30,
      oddsMode: 'strict',
    })
    expect(single.valid).toBe(false)
    expect(single.boostPct).toBe(0)

    // 3 at-strike legs: 1.92^3 = 7.077888 -> * 1.08 boost = 7.64x (EV = 0.125 * 7.64 = 95.5% <= 97.5%)
    const threeLeg = computeMultiAssetParlayQuote({
      legs: [
        { assetId: 'BTC', side: 'YES', strikePrice: 90_000, currentPrice: 90_000 },
        { assetId: 'ETH', side: 'NO', strikePrice: 3_000, currentPrice: 3_000 },
        { assetId: 'SOL', side: 'YES', strikePrice: 180, currentPrice: 180 },
      ],
      remainingSec: 25,
      durationSec: 30,
      oddsMode: 'strict',
    })
    expect(threeLeg.valid).toBe(true)
    expect(threeLeg.legCount).toBe(3)
    expect(threeLeg.boostPct).toBe(8)
    expect(threeLeg.baseMultiplier).toBe(7.08)
    expect(threeLeg.combinedMultiplier).toBe(7.64)
    expect(threeLeg.label).toContain('3-Leg Parlay')
    expect(threeLeg.label).toContain('+ 8% Parlay Boost!')

    // Deduplicates repeated assetId and caps at 4 distinct assets
    const fiveInput = computeMultiAssetParlayQuote({
      legs: [
        { assetId: 'BTC', side: 'YES', strikePrice: 90_000, currentPrice: 90_000 },
        { assetId: 'BTC', side: 'NO', strikePrice: 90_000, currentPrice: 90_000 },
        { assetId: 'ETH', side: 'YES', strikePrice: 3_000, currentPrice: 3_000 },
        { assetId: 'SOL', side: 'YES', strikePrice: 180, currentPrice: 180 },
        { assetId: 'GOLD', side: 'NO', strikePrice: 3_040, currentPrice: 3_040 },
        { assetId: 'DOGE', side: 'YES', strikePrice: 0.25, currentPrice: 0.25 },
      ],
      remainingSec: 10,
      durationSec: 10,
      oddsMode: 'strict',
    })
    expect(fiveInput.valid).toBe(true)
    expect(fiveInput.legCount).toBe(4)
    expect(fiveInput.boostPct).toBe(13)
    expect(fiveInput.legs.map((l) => l.assetId)).toEqual(['BTC', 'ETH', 'SOL', 'GOLD'])

    // Sweep 2, 3, and 4 legs across at-strike, favorite, and underdog prices: Strict EV MUST stay <= 97.5%
    const scenarios = [
      [1.0, 1.0, 1.0, 1.0],
      [1.001, 0.999, 1.0015, 0.9985],
      [1.005, 1.005, 1.005, 1.005],
      [0.997, 1.003, 0.996, 1.004],
    ] as const
    const assets = ['BTC', 'ETH', 'SOL', 'GOLD'] as const
    for (const ratios of scenarios) {
      for (const legCount of [2, 3, 4]) {
        const q = computeMultiAssetParlayQuote({
          legs: assets.slice(0, legCount).map((assetId, idx) => ({
            assetId,
            side: idx % 2 === 0 ? 'YES' : 'NO',
            strikePrice: 100,
            currentPrice: 100 * ratios[idx],
          })),
          remainingSec: 15,
          durationSec: 30,
          oddsMode: 'strict',
        })
        const jointProb = q.legs.reduce((acc, l) => acc * l.impliedProb, 1)
        const expectedValue = jointProb * q.combinedMultiplier
        expect(expectedValue).toBeLessThanOrEqual(PARLAY_STRICT_MAX_EV + 1e-6)
        expect(expectedValue).toBeGreaterThanOrEqual(0.84)
      }
    }
  })

  it('settles Multi-Asset Parlays accurately across full win, single-leg loss, partial tie void, and full tie push', () => {
    const quote = computeMultiAssetParlayQuote({
      legs: [
        { assetId: 'BTC', side: 'YES', strikePrice: 90_000, currentPrice: 90_000 },
        { assetId: 'ETH', side: 'NO', strikePrice: 3_000, currentPrice: 3_000 },
        { assetId: 'SOL', side: 'YES', strikePrice: 180, currentPrice: 180 },
      ],
      remainingSec: 8,
      durationSec: 10,
      oddsMode: 'strict',
    })

    const ticket: MultiAssetParlayTicket = {
      id: 'parlay-1',
      roundId: 42,
      windowId: '10s',
      stake: 100,
      legs: quote.legs,
      baseMultiplier: quote.baseMultiplier,
      boostPct: quote.boostPct,
      combinedMultiplier: quote.combinedMultiplier,
      createdAt: 1000,
    }

    // 1. All 3 legs hit -> full combined multiplier payout
    const fullWin = settleMultiAssetParlay({
      ticket,
      closePrices: { BTC: 90_050, ETH: 2_990, SOL: 180.5 },
    })
    expect(fullWin.outcome).toBe('win')
    expect(fullWin.effectiveMultiplier).toBe(quote.combinedMultiplier)
    expect(fullWin.payout).toBe(764)
    expect(fullWin.pnl).toBe(664)
    expect(fullWin.legOutcomes.every((l) => l.outcome === 'win')).toBe(true)

    // 2. One leg misses (SOL drops) -> parlay loses completely
    const oneLoss = settleMultiAssetParlay({
      ticket,
      closePrices: { BTC: 90_050, ETH: 2_990, SOL: 179.4 },
    })
    expect(oneLoss.outcome).toBe('loss')
    expect(oneLoss.payout).toBe(0)
    expect(oneLoss.pnl).toBe(-100)
    expect(oneLoss.legOutcomes[2].outcome).toBe('loss')

    // 3. One leg ties (SOL flat), other 2 win -> voids tied leg and pays 2-leg (+4% boost)
    const partialPush = settleMultiAssetParlay({
      ticket,
      closePrices: { BTC: 90_050, ETH: 2_990, SOL: 180 },
    })
    expect(partialPush.outcome).toBe('win')
    expect(partialPush.legOutcomes[2].outcome).toBe('push')
    // 1.92 * 1.92 * 1.04 = 3.833856 -> 3.83x
    expect(partialPush.effectiveMultiplier).toBe(3.83)
    expect(partialPush.payout).toBe(383)

    // 4. All legs tie -> 1.00x stake refund push
    const allPush = settleMultiAssetParlay({
      ticket,
      closePrices: { BTC: 90_000, ETH: 3_000, SOL: 180 },
    })
    expect(allPush.outcome).toBe('push')
    expect(allPush.effectiveMultiplier).toBe(1)
    expect(allPush.payout).toBe(100)
    expect(allPush.pnl).toBe(0)
  })
})
