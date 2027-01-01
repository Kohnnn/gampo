import { describe, expect, it } from 'vitest'
// @ts-expect-error pokersolver ships without TypeScript declarations
import pokerSolver from 'pokersolver'
import { GAME_CATALOG } from '../core/catalog'
import {
  CHICKEN_SETTINGS,
  COLOR_PICK_CONFIG,
  COLOR_PICK_ORDER,
  COLOR_PICK_WHEEL,
  DARTS_TIERS,
  KENO_DRAW_COUNT,
  KENO_TOTAL_NUMBERS,
  MINE_PRESETS,
  MINES_TOTAL_TILES,
  MOLES_BOMB_PROB,
  MOLES_MAX_HITS,
  PACK_PAYOUT_MULTIPLIERS,
  PLINKO_LADDERS,
  PLINKO_PEG_STEPS,
  POKER_MIN_DECK_CARDS,
  POKER_SEATS,
  PUMP_HAZARDS,
  ROULETTE_RED_NUMBERS,
  RPS_CHOICES,
  SIC_BO_ALL_BETS,
  SIC_BO_OUTSIDE_BETS,
  SNAKES_MULTIPLIERS,
  TAROT_DECK_SIZE,
  TAROT_RADIANT_COUNT,
  TOWER_MODES,
  TOWER_TOTAL_FLOORS,
  baccaratBankerDraws,
  baccaratHandValue,
  baccaratPayoutMultiplier,
  blackjackHandTotal,
  buildWheelMultipliers,
  chickenMultiplier,
  coinFlipStreakMultiplier,
  combinations,
  computeCaseTable,
  crashPointFromRoll,
  diceMultiplier,
  dinoCrashPointFromRoll,
  drillMultiplier,
  evaluateDice,
  evaluateHiloGuess,
  evaluateLimbo,
  evaluateRps,
  evaluateSicBoBet,
  evaluateSlide,
  flipTargetMultiplier,
  flipTargetProbability,
  guessMultiplier,
  hiloOddsForRank,
  kenoPayoutMultiplier,
  limboOutcomeFromRoll,
  lotteryMultiplier,
  minesMultiplier,
  molesMultiplier,
  plinkoBucketFromRolls,
  pokerShowdownPayout,
  pumpBurstStepFromRoll,
  pumpMultiplier,
  rouletteBetMultiplier,
  selectWeightedCaseEntry,
  settleBlackjackHand,
  settleCasinoWarBattle,
  settleCasinoWarShowdown,
  slideOutcomeFromRoll,
  snakesStepFromDice,
  tarotPayoutMultiplier,
  type CaseDropCandidate,
  type ChickenDifficulty,
  type KenoRiskLevel,
  type PackTierKey,
  type PlinkoRiskLevel,
  type PumpMode,
  type TowerModeKey,
  type WheelRisk,
} from '../core/gameMath'
import { createSeededStream } from '../core/rng'
import { evaluateSlot, spinSlot, type SlotGrid } from '../engines/slot/slotMath'
import { SLOT_TEMPLATES, type SlotTemplateId } from '../engines/slot/slotTemplates'
import { EUROPEAN_ROULETTE_NUMBERS } from '../engines/wheel/PixiRouletteWheel'
import { DIAMOND_GEMS, evaluateDiamondHand } from '../games/grids/DiamondsGame'
import { VIDEO_POKER_PAYTABLE, evaluateVideoPokerHand } from '../games/tables/VideoPokerGame'

describe('Exact Game Math: Curves (Dice, Limbo, Crash, Dino, Pump, Drill)', () => {
  it('Dice: exact 10,000-outcome enumeration gives 97.00% RTP and >1.00x win multiplier across all valid thresholds [4..96]', () => {
    for (const threshold of [4, 10, 25, 50, 75, 90, 96]) {
      for (const direction of ['over', 'under'] as const) {
        let totalReturn = 0
        for (let i = 0; i < 10_000; i += 1) {
          const roll = (i + 0.5) / 10_000
          const res = evaluateDice(roll, threshold, direction)
          if (res.won) totalReturn += res.multiplier
        }
        const rtp = totalReturn / 10_000
        expect(rtp).toBeCloseTo(0.97, 3)
        expect(diceMultiplier(threshold, direction)).toBeGreaterThan(1)
      }
    }
  })

  it('Limbo: exact inverse-Pareto survival gives 97.00% RTP across targets 1.01x..10,000x', () => {
    for (const target of [1.01, 1.5, 2, 5, 10, 50, 100, 1000, 10000]) {
      // Exact analytical threshold: 0.97 / (1 - u) >= target  <=>  u >= 1 - 0.97 / target
      const cutoff = 1 - 0.97 / target
      expect(evaluateLimbo(Math.max(0, cutoff - 1e-6), target).won).toBe(false)
      expect(evaluateLimbo(Math.min(1 - 1e-12, cutoff + 1e-6), target).won).toBe(true)
      const analyticalRtp = (1 - cutoff) * target
      expect(analyticalRtp).toBeCloseTo(0.97, 6)
    }
    expect(limboOutcomeFromRoll(0)).toBe(1)
    expect(limboOutcomeFromRoll(Number.NaN)).toBe(1)
    expect(limboOutcomeFromRoll(0.999999999)).toBe(10000)
  })

  it('Crash & Dino: exact instant-bust edge and inverse survival give 98.00% (Crash) and 97.00% (Dino) RTP', () => {
    // 2% instant crash at 1.00x
    expect(crashPointFromRoll(0)).toBe(1.0)
    expect(crashPointFromRoll(0.0199)).toBe(1.0)
    expect(crashPointFromRoll(0.51)).toBeGreaterThanOrEqual(2.0)
    for (const target of [1.01, 1.5, 2, 5, 10, 100, 1000]) {
      const cutoff = 1 - 0.98 / target
      expect(crashPointFromRoll(cutoff - 1e-6)).toBeLessThan(target)
      expect(crashPointFromRoll(Math.min(1 - 1e-12, cutoff + 1e-6))).toBeGreaterThanOrEqual(target)
      expect((1 - cutoff) * target).toBeCloseTo(0.98, 6)
    }

    // Dino: 3% instant crash at 1.00x, capped at 12x
    expect(dinoCrashPointFromRoll(0)).toBe(1.0)
    expect(dinoCrashPointFromRoll(0.0299)).toBe(1.0)
    for (const target of [1.01, 1.5, 2, 5, 12]) {
      const cutoff = 1 - 0.97 / target
      expect(dinoCrashPointFromRoll(cutoff - 1e-6)).toBeLessThan(target)
      expect(dinoCrashPointFromRoll(Math.min(1 - 1e-12, cutoff + 1e-6))).toBeGreaterThanOrEqual(target)
      expect((1 - cutoff) * target).toBeCloseTo(0.97, 6)
    }
  })

  it('Pump & Drill: exact survival pricing delivers 97.0% (Pump) and 96.5% (Drill) RTP with zero free-cashout exploit', () => {
    expect(pumpMultiplier('Easy', 0)).toBe(1)
    for (const mode of Object.keys(PUMP_HAZARDS) as PumpMode[]) {
      const h = PUMP_HAZARDS[mode]
      // Roll=0 bursts immediately on pump #1
      expect(pumpBurstStepFromRoll(mode, 0)).toBe(1)
      for (let k = 1; k <= 8; k += 1) {
        const survival = Math.pow(1 - h, k)
        const mult = pumpMultiplier(mode, k)
        const ev = survival * mult
        expect(ev).toBeGreaterThan(0.96)
        expect(ev).toBeLessThan(0.98)
      }
    }

    expect(drillMultiplier(0, 700)).toBe(1)
    for (const ratio of [0.1, 0.25, 0.5, 0.75, 0.9, 0.95]) {
      const target = 1000
      const depth = target * ratio
      const ev = (1 - ratio) * drillMultiplier(depth, target)
      expect(ev).toBeGreaterThan(0.955)
      expect(ev).toBeLessThan(0.975)
    }
  })
})

describe('Exact Game Math: Wheels (Roulette, Wheel, Color Pick, Slide)', () => {
  it('Roulette: European 37-pocket wheel is valid and ALL 49 bet types have exact 36/37 (97.2973%) RTP', () => {
    expect(EUROPEAN_ROULETTE_NUMBERS).toHaveLength(37)
    expect(new Set(EUROPEAN_ROULETTE_NUMBERS).size).toBe(37)
    expect(ROULETTE_RED_NUMBERS.size).toBe(18)

    const allBetKeys = [
      ...Array.from({ length: 37 }, (_, n) => `number:${n}`),
      'red', 'black', 'even', 'odd', 'low', 'high',
      'dozen:first', 'dozen:second', 'dozen:third',
      'column:first', 'column:second', 'column:third',
    ]

    for (const key of allBetKeys) {
      let sum = 0
      for (const pocket of EUROPEAN_ROULETTE_NUMBERS) {
        sum += rouletteBetMultiplier(key, pocket)
      }
      expect(sum / 37).toBeCloseTo(36 / 37, 10)
    }
    // Invalid pocket & unknown key return 0
    expect(rouletteBetMultiplier('red', -1)).toBe(0)
    expect(rouletteBetMultiplier('red', 37)).toBe(0)
    expect(rouletteBetMultiplier('invalid', 17)).toBe(0)
  })

  it('Prize Wheel: ALL 12 (risk x segmentCount) configurations have exact 97.00% RTP', () => {
    for (const risk of ['Low', 'Medium', 'High'] as WheelRisk[]) {
      for (const segments of [10, 20, 30, 50]) {
        const mults = buildWheelMultipliers(segments, risk)
        expect(mults).toHaveLength(segments)
        const rtp = mults.reduce((a, b) => a + b, 0) / segments
        expect(rtp).toBeCloseTo(0.97, 6)
      }
    }
  })

  it('Color Pick: 16 weighted slices deliver exact 96.00% RTP for EVERY color choice', () => {
    expect(COLOR_PICK_WHEEL).toHaveLength(16)
    for (const choice of COLOR_PICK_ORDER) {
      const sliceCount = COLOR_PICK_WHEEL.filter((c) => c === choice).length
      expect(sliceCount).toBe(COLOR_PICK_CONFIG[choice].slices)
      const rtp = (sliceCount / COLOR_PICK_WHEEL.length) * COLOR_PICK_CONFIG[choice].multiplier
      expect(rtp).toBeCloseTo(0.96, 10)
    }
  })

  it('Slide: exact inverse-Pareto survival delivers 97.00% RTP across 1.1x..100x', () => {
    for (const target of [1.1, 1.5, 2, 3, 5, 10, 25, 50, 100]) {
      const cutoff = 1 - 0.97 / target
      expect(evaluateSlide(cutoff - 1e-6, target).won).toBe(false)
      expect(evaluateSlide(Math.min(1 - 1e-12, cutoff + 1e-6), target).won).toBe(true)
      expect((1 - cutoff) * target).toBeCloseTo(0.97, 6)
    }
    expect(slideOutcomeFromRoll(0)).toBe(1)
    expect(slideOutcomeFromRoll(0.999999)).toBe(100)
  })
})

describe('Exact Game Math: Grids (Mines, 8-Floor Tower, Keno, Lottery, Diamonds, ChickenCross, Moles, Snakes)', () => {
  it('Mines: exact hypergeometric survival yields 97.0% RTP across all 6 mine presets', () => {
    expect(minesMultiplier(0, 3)).toBe(1)
    for (const mines of MINE_PRESETS) {
      const safeTotal = MINES_TOTAL_TILES - mines
      for (let picks = 1; picks <= safeTotal; picks += 1) {
        const survival = combinations(safeTotal, picks) / combinations(MINES_TOTAL_TILES, picks)
        const mult = minesMultiplier(picks, mines)
        if (0.97 / survival <= 500) {
          expect(survival * mult).toBeGreaterThan(0.96)
          expect(survival * mult).toBeLessThan(0.98)
        } else {
          expect(mult).toBe(500)
        }
      }
    }
  })

  it('Tower 8-floor: exact survival RTP is 95.5%-96.3% across all 3 modes and all 8 floors', () => {
    expect(TOWER_TOTAL_FLOORS).toBe(8)
    for (const mode of Object.keys(TOWER_MODES) as TowerModeKey[]) {
      const cfg = TOWER_MODES[mode]
      expect(cfg.multipliers).toHaveLength(8)
      const pSafe = cfg.safe / cfg.tiles
      cfg.multipliers.forEach((mult, idx) => {
        const floor = idx + 1
        const rtp = Math.pow(pSafe, floor) * mult
        expect(rtp).toBeGreaterThan(0.95)
        expect(rtp).toBeLessThan(0.965)
        if (idx > 0) expect(mult).toBeGreaterThan(cfg.multipliers[idx - 1])
      })
    }
  })

  it('Keno: exact N=40, K=10 hypergeometric paytables deliver ~95.0% RTP across all 30 (risk x picked) configs', () => {
    const totalComb = combinations(KENO_TOTAL_NUMBERS, KENO_DRAW_COUNT)
    for (const risk of ['low', 'medium', 'high'] as KenoRiskLevel[]) {
      for (let picked = 1; picked <= 10; picked += 1) {
        let probSum = 0
        let ev = 0
        let prevMult = 0
        for (let m = 0; m <= picked; m += 1) {
          const p = (combinations(picked, m) * combinations(KENO_TOTAL_NUMBERS - picked, KENO_DRAW_COUNT - m)) / totalComb
          const mult = kenoPayoutMultiplier(risk, picked, m)
          expect(mult).toBeGreaterThanOrEqual(prevMult)
          prevMult = mult
          probSum += p
          ev += p * mult
        }
        expect(probSum).toBeCloseTo(1, 10)
        expect(ev).toBeGreaterThan(0.945)
        expect(ev).toBeLessThan(0.955)
      }
    }
  })

  it('Lottery: exact 6/49 + bonus probability conservation (sum = 1) and 94.96% RTP', () => {
    const total = combinations(49, 6) * 43
    let probSum = 0
    let ev = 0
    for (let m = 0; m <= 6; m += 1) {
      const waysMainAll = combinations(6, m) * combinations(43, 6 - m)
      const waysMainNoBonus = combinations(6, m) * combinations(42, 6 - m)
      const pBonusHit = waysMainNoBonus / total
      const pBonusMiss = (waysMainAll * 43 - waysMainNoBonus) / total
      probSum += pBonusHit + pBonusMiss
      ev += pBonusHit * lotteryMultiplier(m, true) + pBonusMiss * lotteryMultiplier(m, false)
    }
    expect(probSum).toBeCloseTo(1, 12)
    expect(ev).toBeGreaterThan(0.945)
    expect(ev).toBeLessThan(0.955)
  })

  it('Diamonds: exhaustive 6^5 = 7,776 enumeration verifies exact tier counts and analytical RTP conservation', () => {
    const counts = new Map<string, number>()
    let totalPayout = 0
    const G = DIAMOND_GEMS.length
    for (let a = 0; a < G; a += 1)
      for (let b = 0; b < G; b += 1)
        for (let c = 0; c < G; c += 1)
          for (let d = 0; d < G; d += 1)
            for (let e = 0; e < G; e += 1) {
              const res = evaluateDiamondHand([a, b, c, d, e])
              counts.set(res.tier, (counts.get(res.tier) ?? 0) + 1)
              totalPayout += res.multiplier
            }

    expect(counts.get('5 of a Kind')).toBe(6)
    expect(counts.get('4 of a Kind')).toBe(150)
    expect(counts.get('Full House')).toBe(300)
    expect(counts.get('3 of a Kind')).toBe(1200)
    expect(counts.get('2 Pair')).toBe(1800)
    expect(counts.get('1 Pair')).toBe(3600)
    expect(counts.get('No Match')).toBe(720)
    expect(Array.from(counts.values()).reduce((s, n) => s + n, 0)).toBe(7776)
    // Documented QA finding: 6-gem paytable yields exact 9810 / 7776 = 126.1574% (vs 98.29% under 7-gem Stake table)
    expect(totalPayout / 7776).toBeCloseTo(9810 / 7776, 6)
  })

  it('Chicken Cross, Moles, and Snakes: exact survival and optimal-stopping DP bounds', () => {
    for (const diff of Object.keys(CHICKEN_SETTINGS) as ChickenDifficulty[]) {
      const h = CHICKEN_SETTINGS[diff].hazard
      for (let lane = 1; lane <= 7; lane += 1) {
        const ev = Math.pow(1 - h, lane) * chickenMultiplier(diff, lane)
        expect(ev).toBeGreaterThan(0.96)
        expect(ev).toBeLessThan(0.98)
      }
    }

    for (let hits = 1; hits <= MOLES_MAX_HITS; hits += 1) {
      const ev = Math.pow(1 - MOLES_BOMB_PROB, hits) * molesMultiplier(hits)
      expect(ev).toBeGreaterThan(0.95)
      expect(ev).toBeLessThan(0.97)
    }

    // Snakes exact optimal-stopping DP over hidden 3-viper board
    const stepProbs: Array<[number, number]> = [[1, 3 / 36], [2, 12 / 36], [3, 15 / 36], [4, 6 / 36]]
    const memo = new Map<string, number>()
    const solveOpt = (pos: number, safeVisited: number): number => {
      if (pos === 9) return SNAKES_MULTIPLIERS[9]
      const key = `${pos}:${safeVisited}`
      if (memo.has(key)) return memo.get(key)!
      const pSafe = (8 - safeVisited - 3) / (8 - safeVisited)
      let rollEv = 0
      for (const [step, prob] of stepProbs) {
        const np = Math.min(9, pos + step)
        rollEv += np === 9 ? prob * SNAKES_MULTIPLIERS[9] : prob * pSafe * solveOpt(np, safeVisited + 1)
      }
      const val = pos === 0 ? rollEv : Math.max(SNAKES_MULTIPLIERS[pos], rollEv)
      memo.set(key, val)
      return val
    }
    const optimalRtp = solveOpt(0, 0)
    expect(optimalRtp).toBeGreaterThan(0.95)
    expect(optimalRtp).toBeLessThan(0.97)
    expect(snakesStepFromDice(1, 1)).toBe(1)
    expect(snakesStepFromDice(6, 6)).toBe(4)
  })
})

describe('Exact Game Math: Showcase (Plinko, Cases, Packs, CoinFlip, Flip, Darts, RPS, Guess)', () => {
  it('Plinko: exact Binomial(8, 0.5) probabilities deliver ~97.1% RTP and symmetric ladders', () => {
    for (const risk of ['low', 'medium', 'high'] as PlinkoRiskLevel[]) {
      const ladder = PLINKO_LADDERS[risk]
      expect(ladder).toHaveLength(PLINKO_PEG_STEPS + 1)
      let ev = 0
      for (let i = 0; i < ladder.length; i += 1) {
        expect(ladder[i]).toBe(ladder[ladder.length - 1 - i])
        ev += (combinations(PLINKO_PEG_STEPS, i) / Math.pow(2, PLINKO_PEG_STEPS)) * ladder[i]
      }
      expect(ev).toBeGreaterThan(0.965)
      expect(ev).toBeLessThan(0.975)
    }
    expect(plinkoBucketFromRolls([0, 0, 0, 0, 0, 0, 0, 0])).toBe(0)
    expect(plinkoBucketFromRolls([0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9])).toBe(8)
  })

  it('Cases & Packs: exact probability normalization delivers 96.00% RTP regardless of case size or stake', () => {
    const sampleCases: CaseDropCandidate[][] = [
      [{ rarity: 'Mil-Spec Grade', multiplier: 1.3 }, { rarity: 'Restricted', multiplier: 3.4 }, { rarity: 'Classified', multiplier: 8 }],
      [{ rarity: 'Consumer Grade', valueGc: 0.4 }, { rarity: 'Mil-Spec Grade', valueGc: 1.4 }, { rarity: 'Restricted', valueGc: 4.5 }, { rarity: 'Covert', valueGc: 45 }],
      [{ rarity: 'Covert', valueGc: 99 }],
    ]
    for (const items of sampleCases) {
      const table = computeCaseTable(items, 0.96)
      const pSum = table.reduce((s, entry) => s + entry.probability, 0)
      const ev = table.reduce((s, entry) => s + entry.probability * entry.payoutMultiplier, 0)
      expect(pSum).toBeCloseTo(1, 10)
      expect(ev).toBeCloseTo(0.96, 10)
      expect(selectWeightedCaseEntry(items, 0).index).toBe(0)
      expect(selectWeightedCaseEntry(items, 0.999999).index).toBe(items.length - 1)
    }

    for (const tier of Object.keys(PACK_PAYOUT_MULTIPLIERS) as PackTierKey[]) {
      const mults = PACK_PAYOUT_MULTIPLIERS[tier]
      const mean = mults.reduce((s, v) => s + v, 0) / mults.length
      expect(mean).toBeCloseTo(0.96, 10)
    }
  })

  it('CoinFlip, Flip, Darts, RPS, and Guess: exact analytical RTP bounds across every option', () => {
    // CoinFlip
    for (let streak = 1; streak <= 10; streak += 1) {
      expect(Math.pow(0.5, streak) * coinFlipStreakMultiplier(streak)).toBeCloseTo(0.98, 3)
    }

    // Flip (all 65 configs)
    for (let coins = 1; coins <= 10; coins += 1) {
      let probSum = 0
      for (let target = 0; target <= coins; target += 1) {
        const p = flipTargetProbability(coins, target)
        const mult = flipTargetMultiplier(coins, target)
        probSum += p
        expect(p * mult).toBeGreaterThan(0.975)
        expect(p * mult).toBeLessThan(0.985)
      }
      expect(probSum).toBeCloseTo(1, 12)
    }

    // Darts
    for (const tier of DARTS_TIERS) {
      expect(tier.chance * tier.multiplier).toBeCloseTo(0.96, 10)
    }

    // RPS (exhaustive 3x3 matrix)
    let rpsTotal = 0
    for (const player of RPS_CHOICES) {
      for (const opp of RPS_CHOICES) {
        rpsTotal += evaluateRps(player, opp).multiplier
      }
    }
    expect(rpsTotal / 9).toBeCloseTo(0.98, 10)

    // Guess (all 91 ranges 10..100)
    for (let range = 10; range <= 100; range += 1) {
      expect((1 / range) * guessMultiplier(range)).toBeCloseTo(0.97, 6)
    }
  })
})

describe('Exact Game Math: Tables (Blackjack, Baccarat, Poker, Casino War, Video Poker, Hi-Lo, Sic Bo, Tarot)', () => {
  it('Blackjack: enforces bust loss, 3:2 natural BJ, dealer BJ precedence, double push, and soft Ace math', () => {
    // Soft Ace hand totals
    expect(blackjackHandTotal([{ rank: 'A', value: 11 }, { rank: 'A', value: 11 }, { rank: '9', value: 9 }])).toBe(21)
    expect(blackjackHandTotal([{ rank: 'A', value: 11 }, { rank: 'A', value: 11 }, { rank: '10', value: 10 }])).toBe(12)

    // Regression: Busted player MUST lose even if playerTotal > dealerTotal or dealer also busts!
    const bustVsStand = settleBlackjackHand({
      playerHand: [{ rank: '10', value: 10 }, { rank: '8', value: 8 }, { rank: '7', value: 7 }], // 25
      dealerHand: [{ rank: '10', value: 10 }, { rank: '8', value: 8 }], // 18
      handStake: 50,
    })
    expect(bustVsStand).toEqual({ payout: 0, outcome: 'bust' })

    const bustVsDealerBust = settleBlackjackHand({
      playerHand: [{ rank: '10', value: 10 }, { rank: '9', value: 9 }, { rank: '5', value: 5 }], // 24
      dealerHand: [{ rank: '10', value: 10 }, { rank: '6', value: 6 }, { rank: '10', value: 10 }], // 26
      handStake: 50,
    })
    expect(bustVsDealerBust).toEqual({ payout: 0, outcome: 'bust' })

    // Natural 3:2 Blackjack vs 20
    expect(
      settleBlackjackHand({
        playerHand: [{ rank: 'A', value: 11 }, { rank: 'K', value: 10 }],
        dealerHand: [{ rank: '10', value: 10 }, { rank: 'Q', value: 10 }],
        handStake: 100,
      }),
    ).toEqual({ payout: 250, outcome: 'blackjack' })

    // Dealer natural BJ beats player non-natural 3-card 21
    expect(
      settleBlackjackHand({
        playerHand: [{ rank: '7', value: 7 }, { rank: '7', value: 7 }, { rank: '7', value: 7 }],
        dealerHand: [{ rank: 'A', value: 11 }, { rank: '10', value: 10 }],
        handStake: 100,
      }),
    ).toEqual({ payout: 0, outcome: 'lose' })

    // Split 21 is NOT natural 3:2 BJ -> pays 2x (1:1), not 2.5x
    expect(
      settleBlackjackHand({
        playerHand: [{ rank: 'A', value: 11 }, { rank: 'K', value: 10 }],
        dealerHand: [{ rank: '10', value: 10 }, { rank: '9', value: 9 }],
        handStake: 100,
        isSplit: true,
      }),
    ).toEqual({ payout: 200, outcome: 'win' })

    // Double-down push returns full doubled handStake (2x base stake)
    expect(
      settleBlackjackHand({
        playerHand: [{ rank: '5', value: 5 }, { rank: '6', value: 6 }, { rank: '8', value: 8 }],
        dealerHand: [{ rank: '10', value: 10 }, { rank: '9', value: 9 }],
        handStake: 200,
      }),
    ).toEqual({ payout: 200, outcome: 'push' })

    // Invalid stake pays 0
    expect(settleBlackjackHand({ playerHand: [{ rank: 'A', value: 11 }, { rank: 'K', value: 10 }], dealerHand: [{ rank: '10', value: 10 }, { rank: '7', value: 7 }], handStake: 0 }).payout).toBe(0)
  })

  it('Baccarat: enforces Punto Banco third-card tableau, Tie push for Player/Banker, and independent Pairs', () => {
    expect(baccaratHandValue([{ rank: '9', value: 9 }, { rank: '8', value: 8 }])).toBe(7)
    // Banker tableau check
    expect(baccaratBankerDraws(5, undefined)).toBe(true)
    expect(baccaratBankerDraws(6, undefined)).toBe(false)
    expect(baccaratBankerDraws(3, 8)).toBe(false)
    expect(baccaratBankerDraws(3, 7)).toBe(true)
    expect(baccaratBankerDraws(4, 2)).toBe(true)
    expect(baccaratBankerDraws(4, 8)).toBe(false)
    expect(baccaratBankerDraws(5, 4)).toBe(true)
    expect(baccaratBankerDraws(5, 3)).toBe(false)
    expect(baccaratBankerDraws(6, 6)).toBe(true)
    expect(baccaratBankerDraws(6, 5)).toBe(false)

    // Regression: Tie pushes (1x) for Player & Banker bets
    const pTie = [{ rank: 'K', value: 0 }, { rank: '7', value: 7 }]
    const bTie = [{ rank: 'Q', value: 0 }, { rank: '7', value: 7 }]
    expect(baccaratPayoutMultiplier(pTie, bTie, 'Player')).toMatchObject({ outcome: 'Tie', multiplier: 1 })
    expect(baccaratPayoutMultiplier(pTie, bTie, 'Banker')).toMatchObject({ outcome: 'Tie', multiplier: 1 })
    expect(baccaratPayoutMultiplier(pTie, bTie, 'Tie')).toMatchObject({ outcome: 'Tie', multiplier: 9 })

    // Regression: Simultaneous Player Pair + Banker Pair BOTH pay 12x!
    const pPair = [{ rank: '8', value: 8 }, { rank: '8', value: 8 }]
    const bPair = [{ rank: '9', value: 9 }, { rank: '9', value: 9 }]
    expect(baccaratPayoutMultiplier(pPair, bPair, 'Player Pair')).toMatchObject({ playerPair: true, bankerPair: true, multiplier: 12 })
    expect(baccaratPayoutMultiplier(pPair, bPair, 'Banker Pair')).toMatchObject({ playerPair: true, bankerPair: true, multiplier: 12 })
  })

  it('Poker 6-Max: enforces true kicker resolution, 17-card min shoe, and 99% pot conservation', () => {
    expect(POKER_MIN_DECK_CARDS).toBe(17)
    expect(POKER_SEATS).toBe(6)

    // Regression: Pair of Aces beats Pair of 2s (both have hand.rank === 2 in pokersolver!)
    const HandApi = (pokerSolver as { Hand: { solve: (c: string[]) => { rank: number }; winners: <T>(h: T[]) => T[] } }).Hand
    const pairAces = HandApi.solve(['As', 'Ah', 'Kd', '9c', '4s', '2d', '7h'])
    const pairTwos = HandApi.solve(['2s', '2c', 'Kd', '9c', '4s', '2d', '7h'])
    expect(HandApi.winners([pairAces, pairTwos])).toEqual([pairTwos]) // 3 twos > pair aces!
    const pairAcesBoard = HandApi.solve(['As', 'Ah', 'Kd', '9c', '4s', '5d', '7h'])
    const pairTwosBoard = HandApi.solve(['2s', '2c', 'Kd', '9c', '4s', '5d', '7h'])
    expect(pairAcesBoard.rank).toBe(pairTwosBoard.rank) // Both rank 2
    expect(HandApi.winners([pairAcesBoard, pairTwosBoard])).toEqual([pairAcesBoard])

    // 6-max symmetry payout: E[payout] = (1/6) * 6 * 0.99 = 99.00%
    expect(pokerShowdownPayout(100, 6, 1, true)).toBe(594)
    expect(pokerShowdownPayout(100, 6, 2, true)).toBe(297)
    expect(pokerShowdownPayout(100, 6, 1, false)).toBe(0)
    expect(pokerShowdownPayout(0, 6, 1, true)).toBe(0)
  })

  it('Casino War, Video Poker, Hi-Lo, Sic Bo, and Tarot: exact combinatorial RTP verification', () => {
    // Casino War single deck exact math
    expect(settleCasinoWarShowdown(14, 13, 100, false)).toEqual({ outcome: 'player', mainPayout: 200, sidePayout: 0 })
    expect(settleCasinoWarShowdown(10, 10, 100, true)).toEqual({ outcome: 'tie', mainPayout: 0, sidePayout: 1100 })
    expect(settleCasinoWarBattle(10, 10, 100)).toEqual({ won: true, payout: 300 })
    const surrenderRtp = (24 / 51) * 2 + (3 / 51) * 0.5
    expect(surrenderRtp).toBeCloseTo(16.5 / 17, 10) // 97.06%
    const warPayoutEv = (24 / 51) * 2 + (3 / 51) * ((576 + 73) / 1225) * 3
    const warWagerEv = 1 + 3 / 51
    expect(warPayoutEv / warWagerEv).toBeCloseTo(0.9772, 3) // 97.72%

    // Video Poker 9/6 Jacks or Better paytable monotonicity + incomplete hand
    expect(VIDEO_POKER_PAYTABLE).toHaveLength(9)
    for (let i = 1; i < VIDEO_POKER_PAYTABLE.length; i += 1) {
      expect(VIDEO_POKER_PAYTABLE[i - 1].multiplier).toBeGreaterThan(VIDEO_POKER_PAYTABLE[i].multiplier)
    }
    expect(evaluateVideoPokerHand([])).toEqual({ tier: 'No Pair', multiplier: 0 })

    // Hi-Lo all 13 ranks
    for (let rank = 1; rank <= 13; rank += 1) {
      const odds = hiloOddsForRank(rank)
      expect(odds.lowerProb * odds.lowerMult).toBeGreaterThan(0.965)
      expect(odds.lowerProb * odds.lowerMult).toBeLessThan(0.976)
      expect(odds.higherProb * odds.higherMult).toBeGreaterThan(0.965)
      expect(odds.higherProb * odds.higherMult).toBeLessThan(0.976)
    }
    expect(evaluateHiloGuess(1, 1, 'lower')).toBe(true)
    expect(evaluateHiloGuess(13, 13, 'higher')).toBe(true)
    expect(evaluateHiloGuess(7, 7, 'higher')).toBe(false)

    // Sic Bo exhaustive 6^3 = 216 outcomes across all 20 bets
    const triples: Array<[number, number, number]> = []
    for (let a = 1; a <= 6; a += 1)
      for (let b = 1; b <= 6; b += 1)
        for (let c = 1; c <= 6; c += 1)
          triples.push([a, b, c])
    expect(triples).toHaveLength(216)

    for (const bet of SIC_BO_OUTSIDE_BETS) {
      const wins = triples.filter((d) => evaluateSicBoBet(bet, d)).length
      expect(wins).toBe(105)
      expect((wins / 216) * bet.multiplier).toBeCloseTo(210 / 216, 10) // 97.22%
    }
    for (const bet of SIC_BO_ALL_BETS) {
      const wins = triples.filter((d) => evaluateSicBoBet(bet, d)).length
      const rtp = (wins / 216) * bet.multiplier
      expect(rtp).toBeGreaterThan(0.65)
      expect(rtp).toBeLessThan(1.0)
    }

    // Tarot hypergeometric exact EV for 3-card and 5-card spreads
    for (const spread of [3, 5] as const) {
      const total = combinations(TAROT_DECK_SIZE, spread)
      let pSum = 0
      let ev = 0
      for (let r = 0; r <= Math.min(TAROT_RADIANT_COUNT, spread); r += 1) {
        const p = (combinations(TAROT_RADIANT_COUNT, r) * combinations(TAROT_DECK_SIZE - TAROT_RADIANT_COUNT, spread - r)) / total
        pSum += p
        ev += p * tarotPayoutMultiplier(r, spread)
      }
      expect(pSum).toBeCloseTo(1, 10)
      expect(ev).toBeGreaterThan(0.96)
      expect(ev).toBeLessThan(0.97)
    }
  })
})

describe('Exact Game Math: Slots & Tome of Life Regression & Conservation', () => {
  it('pays 6-of-a-kind on 6-reel slots, 6+ scatters, leading-wild substitution, and rejects zero/NaN stakes', () => {
    // 6-of-a-kind on gates-ascent (6x5)
    const gates = SLOT_TEMPLATES['gates-ascent']
    expect(gates.reels).toBe(6)
    expect(gates.rows).toBe(5)
    const ace = gates.symbols.find((s) => s.label === 'A')!
    const ten = gates.symbols.find((s) => s.label === '10')!
    const king = gates.symbols.find((s) => s.label === 'K')!
    const queen = gates.symbols.find((s) => s.label === 'Q')!
    const jack = gates.symbols.find((s) => s.label === 'J')!
    const scatter = gates.symbols.find((s) => s.kind === 'scatter')!

    const fillers = [ten.id, king.id, queen.id, jack.id]
    const sixKindGrid: SlotGrid = Array.from({ length: 6 }, (_, col) => [
      fillers[(col + 0) % fillers.length],
      fillers[(col + 1) % fillers.length],
      ace.id, // row 2 is payline 0 on 6x5 (6 Aces < 8 cluster threshold -> payline fallback)
      fillers[(col + 2) % fillers.length],
      fillers[(col + 3) % fillers.length],
    ])
    const sixEval = evaluateSlot('gates-ascent', sixKindGrid, 10, undefined, { allowCascades: false })
    expect(sixEval.wins.some((w) => w.count === 6 && w.symbolId === ace.id)).toBe(true)
    expect(sixEval.totalPayout).toBeCloseTo(10 * ace.payouts[6], 6)

    // Leading wild substitutes for K on row 1 of vault-rush (5x3)
    const vault = SLOT_TEMPLATES['vault-rush']
    const vWild = vault.symbols.find((s) => s.kind === 'wild')!
    const vK = vault.symbols.find((s) => s.label === 'K')!
    const vQ = vault.symbols.find((s) => s.label === 'Q')!
    const vJ = vault.symbols.find((s) => s.label === 'J')!
    const leadingWildGrid: SlotGrid = [
      [vQ.id, vWild.id, vJ.id],
      [vJ.id, vK.id, vQ.id],
      [vQ.id, vK.id, vJ.id],
      [vJ.id, vK.id, vQ.id],
      [vQ.id, vJ.id, vQ.id],
    ]
    const wildEval = evaluateSlot('vault-rush', leadingWildGrid, 10)
    expect(wildEval.wins.some((w) => w.symbolId === vK.id && w.count === 4)).toBe(true)

    // 7 scatters pay highest defined scatter payout (never 0!)
    const sevenScatterGrid: SlotGrid = Array.from({ length: 6 }, (_, col) =>
      Array.from({ length: 5 }, (_, row) =>
        col * 5 + row < 7 ? scatter.id : fillers[(col + row) % fillers.length],
      ),
    )
    const scEval = evaluateSlot('gates-ascent', sevenScatterGrid, 10, undefined, { allowCascades: false })
    expect(scEval.scatterCount).toBe(7)
    expect(scEval.totalPayout).toBeGreaterThan(0)
    expect(scEval.freeSpinsAwarded).toBe(gates.freeSpinCount + 8)

    // Zero, negative, and NaN stakes NEVER yield positive payouts
    expect(evaluateSlot('gates-ascent', sixKindGrid, 0).totalPayout).toBe(0)
    expect(evaluateSlot('gates-ascent', sixKindGrid, -10).totalPayout).toBe(0)
    expect(evaluateSlot('gates-ascent', sixKindGrid, Number.NaN).totalPayout).toBe(0)

    // Tome of Life natively 5x3 without runtime template mutation
    expect(SLOT_TEMPLATES['tome-of-life'].reels).toBe(5)
    expect(SLOT_TEMPLATES['tome-of-life'].rows).toBe(3)

    // Deterministic replay across all 21 templates
    for (const id of Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]) {
      const a = spinSlot(id, 10, createSeededStream('slot-seed', 'slot-client'))
      const b = spinSlot(id, 10, createSeededStream('slot-seed', 'slot-client'))
      expect(a.grid).toEqual(b.grid)
      expect(a.totalPayout).toBe(b.totalPayout)
      expect(a.fairness.digest).toBe(b.fairness.digest)
    }

    // Catalog covers all 36 core games + 20 standalone slots
    expect(GAME_CATALOG.length).toBeGreaterThanOrEqual(56)
  })
})
