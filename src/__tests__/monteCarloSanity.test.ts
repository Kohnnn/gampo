import { describe, expect, it } from 'vitest'
// @ts-expect-error pokersolver ships without TypeScript declarations
import pokerSolver from 'pokersolver'
import {
  CHICKEN_SETTINGS,
  COLOR_PICK_CONFIG,
  COLOR_PICK_WHEEL,
  DARTS_TIERS,
  MOLES_BOMB_PROB,
  PACK_PAYOUT_MULTIPLIERS,
  PLINKO_LADDERS,
  PLINKO_PEG_STEPS,
  POKER_SEATS,
  PUMP_HAZARDS,
  RPS_CHOICES,
  SIC_BO_OUTSIDE_BETS,
  SNAKES_MULTIPLIERS,
  TAROT_DECK_SIZE,
  TAROT_RADIANT_COUNT,
  TOWER_MODES,
  baccaratBankerDraws,
  baccaratHandValue,
  baccaratPayoutMultiplier,
  blackjackHandTotal,
  buildWheelMultipliers,
  chickenMultiplier,
  coinFlipOutcome,
  coinFlipStreakMultiplier,
  combinations,
  crashPointFromRoll,
  dinoCrashPointFromRoll,
  drillCollapseDepthFromRoll,
  drillMultiplier,
  evaluateDice,
  evaluateHiloGuess,
  evaluateLimbo,
  evaluateRps,
  evaluateSicBoBet,
  evaluateSlide,
  flipTargetMultiplier,
  guessMultiplier,
  hiloOddsForRank,
  kenoPayoutMultiplier,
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
  snakesStepFromDice,
  tarotPayoutMultiplier,
  type ChickenDifficulty,
  type KenoRiskLevel,
  type PackTierKey,
  type PlinkoRiskLevel,
  type PumpMode,
  type TowerModeKey,
  type WheelRisk,
} from '../core/gameMath'
import { createSeededStream } from '../core/rng'
import { spinSlot } from '../engines/slot/slotMath'
import { SLOT_TEMPLATES, type SlotTemplateId } from '../engines/slot/slotTemplates'
import { EUROPEAN_ROULETTE_NUMBERS } from '../engines/wheel/PixiRouletteWheel'
import { DIAMOND_GEMS, evaluateDiamondHand } from '../games/grids/DiamondsGame'
import {
  evaluateVideoPokerHand,
  type VideoPokerCard,
  type VideoPokerRank,
  type VideoPokerSuit,
} from '../games/tables/VideoPokerGame'

const SERVER_SEED = 'gampo-mc-v220-fixed-server-seed-0123456789abcdef0123456789abcdef'
const CLIENT_SEED = 'gampo-mc-v220-fixed-client-seed'

function assertRtpWithinZ(returns: readonly number[], expectedRtp: number, maxZ = 4.0) {
  const n = returns.length
  const mean = returns.reduce((s, v) => s + v, 0) / n
  const variance = returns.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1)
  const se = Math.sqrt(Math.max(1e-9, variance) / n)
  const z = Math.abs(mean - expectedRtp) / se
  expect(z).toBeLessThan(maxZ)
}

function chiSquare(observed: readonly number[], expected: readonly number[]): number {
  return observed.reduce((acc, obs, i) => acc + ((obs - expected[i]) ** 2) / expected[i], 0)
}

describe('Deterministic Fixed-Seed Monte Carlo Sanity: Curves & Wheels', () => {
  it('Roulette (7,400 spins): uniform 37-pocket chi-square + Red/Straight empirical RTP', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:roulette`)
    const N = 7_400
    const counts = new Array<number>(37).fill(0)
    const redReturns: number[] = []
    const straightReturns: number[] = []

    for (let i = 0; i < N; i += 1) {
      const idx = stream.nextInt('roulette', 37)
      const pocket = EUROPEAN_ROULETTE_NUMBERS[idx]
      counts[pocket] += 1
      redReturns.push(rouletteBetMultiplier('red', pocket))
      straightReturns.push(rouletteBetMultiplier('number:17', pocket))
    }

    // df = 36, alpha = 0.001 critical = 67.99
    expect(chiSquare(counts, new Array(37).fill(N / 37))).toBeLessThan(67.99)
    assertRtpWithinZ(redReturns, 36 / 37)
    assertRtpWithinZ(straightReturns, 36 / 37)
  })

  it('Wheel, Color Pick, and Slide: empirical RTP and weighted-wheel chi-square sanity', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:wheels`)

    for (const risk of ['Low', 'Medium', 'High'] as WheelRisk[]) {
      const segs = buildWheelMultipliers(20, risk)
      const returns = Array.from({ length: 4_000 }, () => segs[stream.nextInt(`wheel:${risk}`, segs.length)])
      assertRtpWithinZ(returns, 0.97)
    }

    const colorObs = [0, 0, 0, 0]
    const colorOrder = ['Emerald', 'Sapphire', 'Ruby', 'Gold'] as const
    const emeraldReturns: number[] = []
    const NColor = 6_400
    for (let i = 0; i < NColor; i += 1) {
      const landed = COLOR_PICK_WHEEL[stream.nextInt('color', COLOR_PICK_WHEEL.length)]
      colorObs[colorOrder.indexOf(landed)] += 1
      emeraldReturns.push(landed === 'Emerald' ? COLOR_PICK_CONFIG.Emerald.multiplier : 0)
    }
    expect(chiSquare(colorObs, [3200, 1600, 1200, 400])).toBeLessThan(16.27)
    assertRtpWithinZ(emeraldReturns, 0.96)

    for (const target of [2, 5]) {
      const slideReturns = Array.from({ length: 5_000 }, () => evaluateSlide(stream.nextFloat('slide'), target).multiplier)
      assertRtpWithinZ(slideReturns, 0.97)
    }
  })

  it('Dice, Limbo, Crash, Dino, Pump, and Drill: empirical RTP matches theoretical target', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:curves`)

    const diceOver = Array.from({ length: 5_000 }, () => {
      const r = evaluateDice(stream.nextFloat('dice:over'), 50, 'over')
      return r.won ? r.multiplier : 0
    })
    assertRtpWithinZ(diceOver, 0.97)

    const diceUnder = Array.from({ length: 5_000 }, () => {
      const r = evaluateDice(stream.nextFloat('dice:under'), 25, 'under')
      return r.won ? r.multiplier : 0
    })
    assertRtpWithinZ(diceUnder, 0.97)

    const limbo2x = Array.from({ length: 5_000 }, () => evaluateLimbo(stream.nextFloat('limbo:2'), 2).multiplier)
    assertRtpWithinZ(limbo2x, 0.97)

    const crash2x = Array.from({ length: 5_000 }, () => (crashPointFromRoll(stream.nextFloat('crash:2')) >= 2 ? 2 : 0))
    assertRtpWithinZ(crash2x, 0.98)

    const dino2x = Array.from({ length: 5_000 }, () => (dinoCrashPointFromRoll(stream.nextFloat('dino:2')) >= 2 ? 2 : 0))
    assertRtpWithinZ(dino2x, 0.97)

    for (const mode of Object.keys(PUMP_HAZARDS) as PumpMode[]) {
      const targetStep = 2
      const mult = pumpMultiplier(mode, targetStep)
      const returns = Array.from({ length: 4_000 }, () =>
        pumpBurstStepFromRoll(mode, stream.nextFloat(`pump:${mode}`)) > targetStep ? mult : 0,
      )
      assertRtpWithinZ(returns, 0.97)
    }

    const drillTarget = 1000
    const stopDepth = 500
    const drillMult = drillMultiplier(stopDepth, drillTarget)
    const drillReturns = Array.from({ length: 4_000 }, () =>
      drillCollapseDepthFromRoll(stream.nextFloat('drill'), drillTarget) > stopDepth ? drillMult : 0,
    )
    assertRtpWithinZ(drillReturns, 0.965)
  })
})

describe('Deterministic Fixed-Seed Monte Carlo Sanity: Grids & Showcase', () => {
  it('Plinko (6,400 drops): Binomial(8, 0.5) chi-square and Low/Medium/High empirical RTP', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:plinko`)
    const N = 6_400
    const obs = new Array<number>(9).fill(0)
    const lowR: number[] = []
    const medR: number[] = []
    const highR: number[] = []

    for (let i = 0; i < N; i += 1) {
      const steps = Array.from({ length: PLINKO_PEG_STEPS }, (_, s) => stream.nextFloat(`plinko:${s}`))
      const bucket = plinkoBucketFromRolls(steps)
      obs[bucket] += 1
      lowR.push(PLINKO_LADDERS.low[bucket])
      medR.push(PLINKO_LADDERS.medium[bucket])
      highR.push(PLINKO_LADDERS.high[bucket])
    }

    const exp = Array.from({ length: 9 }, (_, i) => (combinations(8, i) / 256) * N)
    expect(chiSquare(obs, exp)).toBeLessThan(26.12)
    for (const [risk, arr] of [['low', lowR], ['medium', medR], ['high', highR]] as Array<[PlinkoRiskLevel, number[]]>) {
      const expected = PLINKO_LADDERS[risk].reduce((s, m, idx) => s + (combinations(8, idx) / 256) * m, 0)
      assertRtpWithinZ(arr, expected)
    }
  })

  it('Tower 8-floor & Mines: empirical RTP matches exact survival formulas', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:tower-mines`)

    for (const mode of Object.keys(TOWER_MODES) as TowerModeKey[]) {
      const cfg = TOWER_MODES[mode]
      const targetFloor = 3
      const returns = Array.from({ length: 3_000 }, () => {
        for (let f = 0; f < targetFloor; f += 1) {
          const hazardCount = cfg.tiles - cfg.safe
          const order = stream.shuffle(`tower:${mode}:${f}`, Array.from({ length: cfg.tiles }, (_, idx) => idx))
          if (order.slice(0, hazardCount).includes(0)) return 0
        }
        return cfg.multipliers[targetFloor - 1]
      })
      assertRtpWithinZ(returns, Math.pow(cfg.safe / cfg.tiles, targetFloor) * cfg.multipliers[targetFloor - 1])
    }

    const pool25 = Array.from({ length: 25 }, (_, i) => i)
    const mines3Mult = minesMultiplier(3, 3)
    const minesReturns = Array.from({ length: 2_500 }, () => {
      const bombs = new Set(stream.shuffle('mines', pool25).slice(0, 3))
      return bombs.has(0) || bombs.has(1) || bombs.has(2) ? 0 : mines3Mult
    })
    assertRtpWithinZ(minesReturns, 0.97)
  })

  it('Keno & Lottery: empirical hypergeometric RTP and draw hit-rate sanity', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:keno-lotto`)

    const pool40 = Array.from({ length: 40 }, (_, i) => i + 1)
    const ticket5 = new Set([1, 2, 3, 4, 5])
    for (const risk of ['low', 'medium', 'high'] as KenoRiskLevel[]) {
      const returns = Array.from({ length: 1_500 }, () => {
        const draw = stream.shuffle('keno', pool40).slice(0, 10)
        const hits = draw.filter((n) => ticket5.has(n)).length
        return kenoPayoutMultiplier(risk, 5, hits)
      })
      assertRtpWithinZ(returns, 0.95)
    }

    const pool49 = Array.from({ length: 49 }, (_, i) => i + 1)
    let bonusHits = 0
    let match3Plus = 0
    const NLotto = 2_500
    for (let i = 0; i < NLotto; i += 1) {
      const draw = stream.shuffle('lotto', pool49).slice(0, 7)
      const main = draw.slice(0, 6)
      const matches = main.filter((n) => n <= 6).length
      const bonusHit = draw[6] === 7
      if (matches >= 3) match3Plus += 1
      if (bonusHit) bonusHits += 1
      expect(lotteryMultiplier(matches, bonusHit)).toBeGreaterThanOrEqual(0)
    }
    expect(Math.abs(bonusHits / NLotto - 1 / 49)).toBeLessThan(0.015)
    expect(Math.abs(match3Plus / NLotto - 0.01864)).toBeLessThan(0.015)
  })

  it('ChickenCross, Moles, Snakes, and Diamonds: empirical RTP & 7-tier chi-square sanity', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:arcade-grids`)

    for (const diff of Object.keys(CHICKEN_SETTINGS) as ChickenDifficulty[]) {
      const h = CHICKEN_SETTINGS[diff].hazard
      const mult = chickenMultiplier(diff, 2)
      const returns = Array.from({ length: 4_000 }, () =>
        stream.nextFloat('cc:1') >= h && stream.nextFloat('cc:2') >= h ? mult : 0,
      )
      assertRtpWithinZ(returns, 0.97)
    }

    const molesMult = molesMultiplier(3)
    const molesReturns = Array.from({ length: 4_000 }, () =>
      stream.nextFloat('m:1') >= MOLES_BOMB_PROB &&
      stream.nextFloat('m:2') >= MOLES_BOMB_PROB &&
      stream.nextFloat('m:3') >= MOLES_BOMB_PROB
        ? molesMult
        : 0,
    )
    assertRtpWithinZ(molesReturns, 0.96)

    const viperPool = [1, 2, 3, 4, 5, 6, 7, 8]
    const snakesReturns = Array.from({ length: 3_000 }, () => {
      const vipers = new Set(stream.shuffle('snakes', viperPool).slice(0, 3))
      let pos = 0
      while (pos < 9) {
        const d1 = stream.nextInt('s:d1', 6) + 1
        const d2 = stream.nextInt('s:d2', 6) + 1
        pos = Math.min(9, pos + snakesStepFromDice(d1, d2))
        if (pos < 9 && vipers.has(pos)) return 0
      }
      return SNAKES_MULTIPLIERS[9]
    })
    assertRtpWithinZ(snakesReturns, 0.903)

    const tierOrder = ['5 of a Kind', '4 of a Kind', 'Full House', '3 of a Kind', '2 Pair', '1 Pair', 'No Match']
    const expectedWays = [6, 150, 300, 1200, 1800, 3600, 720]
    const NDia = 6_000
    const diaObs = new Array<number>(7).fill(0)
    for (let i = 0; i < NDia; i += 1) {
      const hand = Array.from({ length: 5 }, (_, s) => stream.nextInt(`dia:${s}`, DIAMOND_GEMS.length))
      diaObs[tierOrder.indexOf(evaluateDiamondHand(hand).tier)] += 1
    }
    expect(chiSquare(diaObs, expectedWays.map((w) => (w / 7776) * NDia))).toBeLessThan(22.46)
  })

  it('Cases, Packs, CoinFlip, Flip, Darts, RPS, and Guess: fixed-seed Monte Carlo matches exact RTP', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:showcase`)

    const sampleCase = [
      { rarity: 'Mil-Spec Grade', multiplier: 1.3 },
      { rarity: 'Restricted', multiplier: 3.4 },
      { rarity: 'Classified', multiplier: 8 },
    ]
    const caseReturns = Array.from({ length: 5_000 }, () =>
      selectWeightedCaseEntry(sampleCase, stream.nextFloat('cases')).payoutMultiplier,
    )
    assertRtpWithinZ(caseReturns, 0.96)

    for (const tier of Object.keys(PACK_PAYOUT_MULTIPLIERS) as PackTierKey[]) {
      const mults = PACK_PAYOUT_MULTIPLIERS[tier]
      const packReturns = Array.from({ length: 4_000 }, () => mults[stream.nextInt(`pack:${tier}`, 4)])
      assertRtpWithinZ(packReturns, 0.96)
    }

    const cfMult = coinFlipStreakMultiplier(2)
    const cfReturns = Array.from({ length: 5_000 }, () =>
      coinFlipOutcome(stream.nextFloat('cf:1')) === 'heads' && coinFlipOutcome(stream.nextFloat('cf:2')) === 'heads'
        ? cfMult
        : 0,
    )
    assertRtpWithinZ(cfReturns, 0.98)

    const flipMult = flipTargetMultiplier(3, 2)
    const flipReturns = Array.from({ length: 5_000 }, () => {
      const heads = [0, 1, 2].filter((k) => coinFlipOutcome(stream.nextFloat(`flip:${k}`)) === 'heads').length
      return heads === 2 ? flipMult : 0
    })
    assertRtpWithinZ(flipReturns, (3 / 8) * flipMult)

    for (const tier of DARTS_TIERS) {
      const dartsReturns = Array.from({ length: 4_000 }, () =>
        stream.nextFloat(`darts:${tier.id}`) < tier.chance ? tier.multiplier : 0,
      )
      assertRtpWithinZ(dartsReturns, 0.96)
    }

    const rpsObs = [0, 0, 0]
    const rpsReturns: number[] = []
    for (let i = 0; i < 6_000; i += 1) {
      const opp = RPS_CHOICES[stream.nextInt('rps', 3)]
      const res = evaluateRps('rock', opp)
      rpsObs[res.outcome === 'win' ? 0 : res.outcome === 'tie' ? 1 : 2] += 1
      rpsReturns.push(res.multiplier)
    }
    expect(chiSquare(rpsObs, [2000, 2000, 2000])).toBeLessThan(13.82)
    assertRtpWithinZ(rpsReturns, 0.98)

    const guessMult = guessMultiplier(10)
    const guessReturns = Array.from({ length: 5_000 }, () =>
      stream.nextInt('guess', 10) + 1 === 5 ? guessMult : 0,
    )
    assertRtpWithinZ(guessReturns, 0.97)
  })
})

describe('Deterministic Fixed-Seed Monte Carlo Sanity: Tables & All 21 Slot Templates', () => {
  it('Blackjack (6-deck shoe) & Baccarat (8-deck shoe): realistic RTP and zero NaN/negative states', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:bj-bac`)
    const bjRanks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']

    const makeBjShoe = () =>
      stream.shuffle(
        'bj:shoe',
        Array.from({ length: 6 * 4 }, () =>
          bjRanks.map((rank) => ({
            rank,
            value: rank === 'A' ? 11 : ['K', 'Q', 'J'].includes(rank) ? 10 : Number(rank),
          })),
        ).flat(),
      )
    let bjDeck = makeBjShoe()
    let bjPayoutSum = 0
    const NBj = 3_000
    for (let i = 0; i < NBj; i += 1) {
      if (bjDeck.length < 20) bjDeck = makeBjShoe()
      const pHand = [bjDeck.shift()!, bjDeck.shift()!]
      const dHand = [bjDeck.shift()!, bjDeck.shift()!]
      while (blackjackHandTotal(pHand) < 17) pHand.push(bjDeck.shift()!)
      if (blackjackHandTotal(pHand) <= 21) {
        while (blackjackHandTotal(dHand) < 17) dHand.push(bjDeck.shift()!)
      }
      const res = settleBlackjackHand({ playerHand: pHand, dealerHand: dHand, handStake: 1 })
      expect(res.payout).toBeGreaterThanOrEqual(0)
      bjPayoutSum += res.payout
    }
    const bjRtp = bjPayoutSum / NBj
    expect(bjRtp).toBeGreaterThan(0.9)
    expect(bjRtp).toBeLessThan(1.01)

    const makeBacShoe = () =>
      stream.shuffle(
        'bac:shoe',
        Array.from({ length: 8 * 4 }, () =>
          bjRanks.map((rank) => ({
            rank,
            value: rank === 'A' ? 1 : ['10', 'J', 'Q', 'K'].includes(rank) ? 0 : Number(rank),
          })),
        ).flat(),
      )
    let bacDeck = makeBacShoe()
    const bankerReturns: number[] = []
    const playerReturns: number[] = []
    for (let i = 0; i < 4_000; i += 1) {
      if (bacDeck.length < 20) bacDeck = makeBacShoe()
      const p = [bacDeck.shift()!, bacDeck.shift()!]
      const b = [bacDeck.shift()!, bacDeck.shift()!]
      const nat = baccaratHandValue(p) >= 8 || baccaratHandValue(b) >= 8
      let p3: number | undefined
      if (!nat && baccaratHandValue(p) <= 5) {
        const c = bacDeck.shift()!
        p.push(c)
        p3 = c.value
      }
      if (!nat && baccaratBankerDraws(baccaratHandValue(b), p3)) {
        b.push(bacDeck.shift()!)
      }
      bankerReturns.push(baccaratPayoutMultiplier(p, b, 'Banker').multiplier)
      playerReturns.push(baccaratPayoutMultiplier(p, b, 'Player').multiplier)
    }
    assertRtpWithinZ(bankerReturns, 0.9894)
    assertRtpWithinZ(playerReturns, 0.9876)
  })

  it('Casino War, Video Poker, Hi-Lo, Sic Bo, Tarot, and Poker 6-Max: empirical RTP sanity', () => {
    const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:other-tables`)

    // Casino War (2,000 rounds)
    const warDeckBase = Array.from({ length: 4 }, () => Array.from({ length: 13 }, (_, idx) => idx + 2)).flat()
    const warSurrenderR: number[] = []
    let warTotalBet = 0
    let warTotalPay = 0
    for (let i = 0; i < 2_000; i += 1) {
      const deck = stream.shuffle('war', warDeckBase)
      const sd = settleCasinoWarShowdown(deck[0], deck[1], 1, false)
      if (sd.outcome === 'tie') {
        warSurrenderR.push(0.5)
        warTotalBet += 2
        warTotalPay += settleCasinoWarBattle(deck[5], deck[6], 1).payout
      } else {
        warSurrenderR.push(sd.mainPayout)
        warTotalBet += 1
        warTotalPay += sd.mainPayout
      }
    }
    assertRtpWithinZ(warSurrenderR, 16.5 / 17)
    expect(warTotalPay / warTotalBet).toBeGreaterThan(0.92)
    expect(warTotalPay / warTotalBet).toBeLessThan(1.03)

    // Video Poker (2,500 dealt pat hands -> exact 33.6021% pre-draw RTP)
    const vpSuits: VideoPokerSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
    const vpRanks: VideoPokerRank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
    const vpDeckBase: VideoPokerCard[] = vpSuits.flatMap((suit) =>
      vpRanks.map((rank, idx) => ({ suit, rank, value: idx + 2 })),
    )
    const vpReturns = Array.from({ length: 2_500 }, () => {
      const hand = stream.shuffle('vp', vpDeckBase).slice(0, 5)
      return evaluateVideoPokerHand(hand).multiplier
    })
    assertRtpWithinZ(vpReturns, 873_304 / 2_598_960)

    // Hi-Lo (5,000 single steps)
    const hiloReturns = Array.from({ length: 5_000 }, () => {
      const cur = stream.nextInt('hilo:cur', 13) + 1
      const nxt = stream.nextInt('hilo:nxt', 13) + 1
      const dir = cur <= 7 ? 'higher' : 'lower'
      const odds = hiloOddsForRank(cur)
      return evaluateHiloGuess(cur, nxt, dir) ? (dir === 'higher' ? odds.higherMult : odds.lowerMult) : 0
    })
    assertRtpWithinZ(hiloReturns, 0.97)

    // Sic Bo (5,000 3-dice rolls)
    const smallBet = SIC_BO_OUTSIDE_BETS[0]
    const sicBoReturns = Array.from({ length: 5_000 }, () => {
      const dice: [number, number, number] = [
        stream.nextInt('sb:1', 6) + 1,
        stream.nextInt('sb:2', 6) + 1,
        stream.nextInt('sb:3', 6) + 1,
      ]
      return evaluateSicBoBet(smallBet, dice) ? smallBet.multiplier : 0
    })
    assertRtpWithinZ(sicBoReturns, 210 / 216)

    // Tarot (3,000 3-card spreads)
    const tarotDeck = Array.from({ length: TAROT_DECK_SIZE }, (_, idx) => idx < TAROT_RADIANT_COUNT)
    const tarotReturns = Array.from({ length: 3_000 }, () => {
      const rad = stream.shuffle('tarot', tarotDeck).slice(0, 3).filter(Boolean).length
      return tarotPayoutMultiplier(rad, 3)
    })
    assertRtpWithinZ(tarotReturns, 212.4 / 220)

    // Poker 6-Max (600 full pokersolver showdowns -> exact 99.0% symmetry RTP)
    const pSuits = ['c', 'd', 'h', 's']
    const pRanks = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
    const pDeckBase = pSuits.flatMap((s) => pRanks.map((r) => `${r}${s}`))
    const HandApi = (pokerSolver as { Hand: { solve: (c: string[]) => object; winners: <T>(h: T[]) => T[] } }).Hand
    const pokerReturns = Array.from({ length: 600 }, () => {
      const deck = stream.shuffle('poker', pDeckBase)
      const board = deck.slice(12, 17)
      const hands = Array.from({ length: POKER_SEATS }, (_, seat) =>
        HandApi.solve([deck[seat * 2], deck[seat * 2 + 1], ...board]),
      )
      const winners = HandApi.winners(hands)
      return pokerShowdownPayout(1, POKER_SEATS, winners.length, winners.includes(hands[0]))
    })
    assertRtpWithinZ(pokerReturns, 0.99)
  })

  for (const templateId of Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]) {
    it(`Slot template "${templateId}" (3,000 fixed-seed spins): bounded retriggers and ~96% effective RTP`, () => {
      const template = SLOT_TEMPLATES[templateId]
      const stream = createSeededStream(SERVER_SEED, `${CLIENT_SEED}:slot:${templateId}`)
      const N = 3_000
      let totalPayout = 0
      let totalPayoutSq = 0
      let totalFreeSpins = 0

      for (let i = 0; i < N; i += 1) {
        const res = spinSlot(templateId, 1, stream)
        expect(res.totalPayout).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(res.totalPayout)).toBe(true)
        totalPayout += res.totalPayout
        totalPayoutSq += res.totalPayout * res.totalPayout
        totalFreeSpins += res.freeSpinsAwarded
      }

      const baseRtp = totalPayout / N
      const avgFreeSpins = totalFreeSpins / N
      expect(avgFreeSpins).toBeLessThan(0.45)
      const effectiveRtp = baseRtp / (1 - avgFreeSpins)
      const variance = Math.max(1e-6, totalPayoutSq / N - baseRtp * baseRtp)
      const effectiveSe = Math.sqrt(variance / N) / (1 - avgFreeSpins)
      const targetRtp = template.nominalRtpPct / 100
      const z = Math.abs(effectiveRtp - targetRtp) / effectiveSe
      expect(z).toBeLessThan(3.5)
      expect(effectiveRtp).toBeGreaterThan(0.75)
      expect(effectiveRtp).toBeLessThan(1.22)
    })
  }
})
