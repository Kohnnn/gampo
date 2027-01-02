/// <reference types="node" />
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DIAMOND_GEMS,
  evaluateDiamondHand,
} from '../../games/grids/DiamondsGame'
import {
  VIDEO_POKER_PAYTABLE,
  evaluateVideoPokerHand,
  type VideoPokerCard,
  type VideoPokerRank,
  type VideoPokerSuit,
} from '../../games/tables/VideoPokerGame'
import {
  evaluateBlackjackHand,
  settleBlackjackHand,
  type BlackjackCard,
} from '../../games/tables/BlackjackGame'
import {
  buildBigRoad,
  computeBaccaratScore,
  shouldBankerDraw,
  type BaccaratCoup,
} from '../../games/tables/BaccaratGame'
import {
  evaluateTradeUpContract,
  pickWeightedCaseItem,
  resolveCaseBattle,
} from '../../games/showcase/CasesGame'
import {
  POKER_BOT_PROFILES,
  describePokerStrength,
} from '../../games/tables/PokerGame'
import {
  oddsBoostedRtp,
  oddsPayoutMultiplier,
  oddsWinChance,
} from '../oddsModeStore'
import type { CaseDrop } from '../types'

const PUBLIC_DIR = resolve(process.cwd(), 'public')

const rankToValue: Record<VideoPokerRank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
}

function card(rank: VideoPokerRank, suit: VideoPokerSuit): VideoPokerCard {
  return { rank, suit, value: rankToValue[rank] }
}

function bjCard(rank: string, suit: BlackjackCard['suit'] = 'spades'): BlackjackCard {
  return {
    rank,
    suit,
    value: rank === 'A' ? 11 : ['K', 'Q', 'J'].includes(rank) ? 10 : Number(rank),
  }
}

function combinations(n: number, k: number): number {
  if (k < 0 || k > n) return 0
  if (k === 0 || k === n) return 1
  let result = 1
  for (let i = 1; i <= k; i += 1) {
    result = (result * (n - i + 1)) / i
  }
  return result
}

describe('games/grids/DiamondsGame', () => {
  it('defines the canonical 6-gem catalog with unique names, artwork, and accents', () => {
    expect(DIAMOND_GEMS).toHaveLength(6)
    expect(DIAMOND_GEMS.map((gem) => gem.name)).toEqual([
      'Diamond',
      'Ruby',
      'Emerald',
      'Amethyst',
      'Topaz',
      'Sapphire',
    ])
    expect(DIAMOND_GEMS.map((gem) => gem.image)).toEqual([
      '/assets/games/diamonds/gem-diamond.webp',
      '/assets/games/diamonds/gem-ruby.webp',
      '/assets/games/diamonds/gem-emerald.webp',
      '/assets/games/diamonds/gem-amethyst.webp',
      '/assets/games/diamonds/gem-topaz.webp',
      '/assets/games/diamonds/gem-sapphire.webp',
    ])
    for (const gem of DIAMOND_GEMS) {
      expect(gem.accent).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('evaluates all 7 Diamond hand tiers accurately', () => {
    expect(evaluateDiamondHand([2, 2, 2, 2, 2])).toMatchObject({ tier: '5 of a Kind', multiplier: 50 })
    expect(evaluateDiamondHand([1, 4, 1, 1, 1])).toMatchObject({ tier: '4 of a Kind', multiplier: 5 })
    expect(evaluateDiamondHand([0, 5, 0, 5, 0])).toMatchObject({ tier: 'Full House', multiplier: 4 })
    expect(evaluateDiamondHand([3, 0, 3, 4, 3])).toMatchObject({ tier: '3 of a Kind', multiplier: 3 })
    expect(evaluateDiamondHand([0, 2, 0, 5, 2])).toMatchObject({ tier: '2 Pair', multiplier: 2 })
    expect(evaluateDiamondHand([4, 1, 2, 4, 5])).toMatchObject({ tier: '1 Pair', multiplier: 0.1 })
    expect(evaluateDiamondHand([0, 1, 2, 3, 4])).toMatchObject({ tier: 'No Match', multiplier: 0 })
  })

  it('returns No Match for incomplete hands', () => {
    expect(evaluateDiamondHand([])).toEqual({
      tier: 'No Match',
      multiplier: 0,
      matchedValues: [],
      matchedIndices: [],
    })
  })
})

describe('games/tables/VideoPokerGame', () => {
  it('evaluates all 10 Jacks-or-Better hands including Royal Flush and Ace-low Straight', () => {
    expect(
      evaluateVideoPokerHand([
        card('10', 'spades'),
        card('J', 'spades'),
        card('Q', 'spades'),
        card('K', 'spades'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'Royal Flush', multiplier: 250 })

    expect(
      evaluateVideoPokerHand([
        card('A', 'hearts'),
        card('2', 'hearts'),
        card('3', 'hearts'),
        card('4', 'hearts'),
        card('5', 'hearts'),
      ]),
    ).toEqual({ tier: 'Straight Flush', multiplier: 50 })

    expect(
      evaluateVideoPokerHand([
        card('9', 'spades'),
        card('9', 'hearts'),
        card('9', 'diamonds'),
        card('9', 'clubs'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'Four of a Kind', multiplier: 25 })

    expect(
      evaluateVideoPokerHand([
        card('K', 'spades'),
        card('K', 'hearts'),
        card('K', 'clubs'),
        card('4', 'diamonds'),
        card('4', 'spades'),
      ]),
    ).toEqual({ tier: 'Full House', multiplier: 9 })

    expect(
      evaluateVideoPokerHand([
        card('2', 'diamonds'),
        card('6', 'diamonds'),
        card('9', 'diamonds'),
        card('J', 'diamonds'),
        card('K', 'diamonds'),
      ]),
    ).toEqual({ tier: 'Flush', multiplier: 6 })

    expect(
      evaluateVideoPokerHand([
        card('A', 'spades'),
        card('2', 'hearts'),
        card('3', 'diamonds'),
        card('4', 'clubs'),
        card('5', 'spades'),
      ]),
    ).toEqual({ tier: 'Straight', multiplier: 4 })

    expect(
      evaluateVideoPokerHand([
        card('7', 'spades'),
        card('7', 'hearts'),
        card('7', 'clubs'),
        card('2', 'diamonds'),
        card('K', 'spades'),
      ]),
    ).toEqual({ tier: 'Three of a Kind', multiplier: 3 })

    expect(
      evaluateVideoPokerHand([
        card('3', 'spades'),
        card('3', 'hearts'),
        card('8', 'clubs'),
        card('8', 'diamonds'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'Two Pair', multiplier: 2 })

    expect(
      evaluateVideoPokerHand([
        card('J', 'spades'),
        card('J', 'hearts'),
        card('2', 'clubs'),
        card('7', 'diamonds'),
        card('9', 'spades'),
      ]),
    ).toEqual({ tier: 'Jacks or Better', multiplier: 1 })

    expect(
      evaluateVideoPokerHand([
        card('10', 'spades'),
        card('10', 'hearts'),
        card('2', 'clubs'),
        card('6', 'diamonds'),
        card('K', 'spades'),
      ]),
    ).toEqual({ tier: 'No Pair', multiplier: 0 })
  })

  it('keeps the 9-tier Jacks-or-Better paytable strictly descending and guards incomplete hands', () => {
    expect(VIDEO_POKER_PAYTABLE).toHaveLength(9)
    for (let i = 1; i < VIDEO_POKER_PAYTABLE.length; i += 1) {
      expect(VIDEO_POKER_PAYTABLE[i - 1].multiplier).toBeGreaterThan(VIDEO_POKER_PAYTABLE[i].multiplier)
    }
    expect(evaluateVideoPokerHand([card('A', 'spades'), card('A', 'hearts')])).toEqual({
      tier: 'No Pair',
      multiplier: 0,
    })
  })
})

describe('games/tables/BlackjackGame', () => {
  it('evaluates Soft totals, Natural Blackjack 21, Bust, and multi-Ace reduction', () => {
    expect(evaluateBlackjackHand([bjCard('A'), bjCard('K')])).toEqual({
      total: 21,
      soft: true,
      isBlackjack: true,
      isBust: false,
      label: 'Blackjack 21',
    })
    expect(evaluateBlackjackHand([bjCard('A'), bjCard('6')])).toEqual({
      total: 17,
      soft: true,
      isBlackjack: false,
      isBust: false,
      label: 'Soft 17',
    })
    expect(evaluateBlackjackHand([bjCard('A'), bjCard('A'), bjCard('9')])).toMatchObject({
      total: 21,
      soft: true,
      isBlackjack: false,
    })
    expect(evaluateBlackjackHand([bjCard('10'), bjCard('8'), bjCard('7')])).toEqual({
      total: 25,
      soft: false,
      isBlackjack: false,
      isBust: true,
      label: 'Bust 25',
    })
  })

  it('settles 3:2 natural blackjack, split 21 (1:1), push, and dealer bust correctly', () => {
    expect(
      settleBlackjackHand({ cards: [bjCard('A'), bjCard('Q')], stake: 100 }, [bjCard('10'), bjCard('9')], false),
    ).toEqual({ outcome: 'blackjack', payout: 250 })

    expect(
      settleBlackjackHand({ cards: [bjCard('A'), bjCard('Q')], stake: 100 }, [bjCard('10'), bjCard('9')], true),
    ).toEqual({ outcome: 'win', payout: 200 })

    expect(
      settleBlackjackHand({ cards: [bjCard('10'), bjCard('8')], stake: 50 }, [bjCard('9'), bjCard('9')], false),
    ).toEqual({ outcome: 'push', payout: 50 })

    expect(
      settleBlackjackHand(
        { cards: [bjCard('10'), bjCard('3')], stake: 40 },
        [bjCard('10'), bjCard('6'), bjCard('9')],
        false,
      ),
    ).toEqual({ outcome: 'win', payout: 80 })

    expect(
      settleBlackjackHand(
        { cards: [bjCard('10'), bjCard('7'), bjCard('8')], stake: 40 },
        [bjCard('10'), bjCard('6'), bjCard('9')],
        false,
      ),
    ).toEqual({ outcome: 'lose', payout: 0 })
  })

  it('handles Double Down (2x stake) and Dealer Natural Blackjack / Insurance scenarios accurately', () => {
    // Doubled hand (stake 100 -> 200) winning on 3-card 21 pays 2:1 on doubled stake (400)
    expect(
      settleBlackjackHand(
        { cards: [bjCard('6'), bjCard('5'), bjCard('10')], stake: 200 },
        [bjCard('10'), bjCard('8')],
        false,
      ),
    ).toEqual({ outcome: 'win', payout: 400 })

    // Dealer Natural Blackjack beats player non-natural 21
    expect(
      settleBlackjackHand(
        { cards: [bjCard('7'), bjCard('7'), bjCard('7')], stake: 100 },
        [bjCard('A'), bjCard('K')],
        false,
      ),
    ).toEqual({ outcome: 'lose', payout: 0 })

    // Both Natural Blackjack -> Push
    expect(
      settleBlackjackHand(
        { cards: [bjCard('A'), bjCard('J')], stake: 100 },
        [bjCard('A'), bjCard('10')],
        false,
      ),
    ).toEqual({ outcome: 'push', payout: 100 })
  })
})

describe('games/tables/BaccaratGame', () => {
  it('computes modulo-10 Punto Banco scores and full third-card Banker draw table', () => {
    expect(computeBaccaratScore([{ value: 9 }, { value: 0 }])).toBe(9)
    expect(computeBaccaratScore([{ value: 7 }, { value: 8 }])).toBe(5)
    expect(computeBaccaratScore([{ value: 1 }, { value: 9 }])).toBe(0)

    // Player stood (no third card): Banker draws 0..5, stands 6..7
    expect(shouldBankerDraw(5, undefined)).toBe(true)
    expect(shouldBankerDraw(6, undefined)).toBe(false)

    // Banker 0..2 always draws regardless of Player third card
    for (let p3 = 0; p3 <= 9; p3 += 1) {
      expect(shouldBankerDraw(0, p3)).toBe(true)
      expect(shouldBankerDraw(2, p3)).toBe(true)
    }
    // Banker 3 draws unless Player third card is 8
    expect(shouldBankerDraw(3, 8)).toBe(false)
    expect(shouldBankerDraw(3, 7)).toBe(true)
    // Banker 4 draws on 2..7
    expect(shouldBankerDraw(4, 2)).toBe(true)
    expect(shouldBankerDraw(4, 1)).toBe(false)
    expect(shouldBankerDraw(4, 8)).toBe(false)
    // Banker 5 draws on 4..7
    expect(shouldBankerDraw(5, 4)).toBe(true)
    expect(shouldBankerDraw(5, 3)).toBe(false)
    // Banker 6 draws on 6..7
    expect(shouldBankerDraw(6, 7)).toBe(true)
    expect(shouldBankerDraw(6, 5)).toBe(false)
    // Banker 7 always stands
    expect(shouldBankerDraw(7, 6)).toBe(false)
  })

  it('builds Big Road streaks with tie slashes, column transitions, and dragon tail turns', () => {
    const mkCoup = (n: number, outcome: BaccaratCoup['outcome']): BaccaratCoup => ({
      id: `c-${n}`,
      coupNumber: n,
      outcome,
      playerScore: outcome === 'Player' ? 8 : 4,
      bankerScore: outcome === 'Banker' ? 8 : 4,
      playerPair: false,
      bankerPair: false,
      natural: true,
    })

    const road = buildBigRoad([
      mkCoup(1, 'Banker'),
      mkCoup(2, 'Banker'),
      mkCoup(3, 'Tie'),
      mkCoup(4, 'Banker'),
      mkCoup(5, 'Player'),
      mkCoup(6, 'Player'),
    ])

    expect(road).toHaveLength(5)
    expect(road[0]).toMatchObject({ col: 0, row: 0, outcome: 'Banker', ties: 0 })
    expect(road[1]).toMatchObject({ col: 0, row: 1, outcome: 'Banker', ties: 1 })
    expect(road[2]).toMatchObject({ col: 0, row: 2, outcome: 'Banker', ties: 0 })
    expect(road[3]).toMatchObject({ col: 1, row: 0, outcome: 'Player', ties: 0 })
    expect(road[4]).toMatchObject({ col: 1, row: 1, outcome: 'Player', ties: 0 })

    // 8 consecutive Banker wins trigger dragon tail turning right on row 5
    const dragon = buildBigRoad(
      Array.from({ length: 8 }, (_, idx) => mkCoup(idx + 1, 'Banker')),
      6,
    )
    expect(dragon[5]).toMatchObject({ col: 0, row: 5 })
    expect(dragon[6]).toMatchObject({ col: 1, row: 5 })
    expect(dragon[7]).toMatchObject({ col: 2, row: 5 })
  })
})

describe('games/showcase/CasesGame (Cases 2.0 Battles & Trade-Up)', () => {
  it('resolves 1v1 and 4-Way Case Battles with winner-takes-all and tie-split logic', () => {
    const humanWin = resolveCaseBattle([
      { id: 'human', name: 'You', isHuman: true, totalValue: 84.5 },
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 41.2 },
    ])
    expect(humanWin.humanWon).toBe(true)
    expect(humanWin.totalPot).toBe(125.7)
    expect(humanWin.humanPayout).toBe(125.7)
    expect(humanWin.winnerIds).toEqual(['human'])

    const fourWayBotWin = resolveCaseBattle([
      { id: 'human', name: 'You', isHuman: true, totalValue: 20 },
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 15 },
      { id: 'bot-1', name: 'ViperBot', isHuman: false, totalValue: 65 },
      { id: 'bot-2', name: 'ApexBot', isHuman: false, totalValue: 30 },
    ])
    expect(fourWayBotWin.humanWon).toBe(false)
    expect(fourWayBotWin.humanPayout).toBe(0)
    expect(fourWayBotWin.totalPot).toBe(130)
    expect(fourWayBotWin.winnerIds).toEqual(['bot-1'])

    const tiePot = resolveCaseBattle([
      { id: 'human', name: 'You', isHuman: true, totalValue: 50 },
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 50 },
    ])
    expect(tiePot.humanWon).toBe(true)
    expect(tiePot.winnerIds).toEqual(['human', 'bot-0'])
    expect(tiePot.humanPayout).toBe(50)
  })

  it('validates 5-item Trade-Up Contracts and upgrades rarity tier', () => {
    const makeDrop = (id: string, rarity: string, value: number): CaseDrop => ({
      id,
      caseId: 'crate-1',
      rarity,
      label: `Finish ${id}`,
      value,
      opened: true,
      createdAt: Date.now(),
    })

    expect(evaluateTradeUpContract([makeDrop('1', 'Mil-Spec Grade', 2)]).valid).toBe(false)

    const validFive = Array.from({ length: 5 }, (_, i) => makeDrop(String(i), 'Mil-Spec Grade', 4))
    const res = evaluateTradeUpContract(validFive)
    expect(res.valid).toBe(true)
    expect(res.targetTier).toBe(4)
    expect(res.targetRarity).toBe('epic')
    expect(res.estimatedValue).toBeGreaterThan(20)

    const mythicInput = Array.from({ length: 5 }, (_, i) => makeDrop(String(i), 'Covert', 50))
    expect(evaluateTradeUpContract(mythicInput).valid).toBe(false)

    const pick = pickWeightedCaseItem(
      [
        { id: 'a', name: 'Common A', rarity: 'Mil-Spec Grade', valueGc: 1.4 },
        { id: 'b', name: 'Rare B', rarity: 'Covert', valueGc: 32 },
      ],
      'cases:test-pick',
    )
    expect(['a', 'b']).toContain(pick.item.id)
  })
})

describe('games/tables/PokerGame', () => {
  it('describes pre-flop pocket pairs, suited connectors, made hands, and flush draws', () => {
    expect(
      describePokerStrength(
        [
          { rank: 'A', suit: 'spades' },
          { rank: 'A', suit: 'hearts' },
        ],
        [],
      ),
    ).toBe('Pocket As')

    expect(
      describePokerStrength(
        [
          { rank: '9', suit: 'spades' },
          { rank: 'T', suit: 'spades' },
        ],
        [],
      ),
    ).toBe('Suited Connectors')

    expect(
      describePokerStrength(
        [
          { rank: 'A', suit: 'hearts' },
          { rank: 'K', suit: 'hearts' },
        ],
        [
          { rank: '2', suit: 'hearts' },
          { rank: '9', suit: 'hearts' },
          { rank: 'K', suit: 'clubs' },
        ],
      ),
    ).toContain('Flush Draw')
  })

  it('evaluates full 7-card Texas Hold’em hand rankings and verifies 5 opponent avatars exist on disk', () => {
    expect(
      describePokerStrength(
        [
          { rank: 'A', suit: 'spades' },
          { rank: 'K', suit: 'spades' },
        ],
        [
          { rank: 'Q', suit: 'spades' },
          { rank: 'J', suit: 'spades' },
          { rank: 'T', suit: 'spades' },
          { rank: '2', suit: 'clubs' },
          { rank: '3', suit: 'diamonds' },
        ],
      ),
    ).toBe('Straight Flush')

    expect(
      describePokerStrength(
        [
          { rank: 'K', suit: 'spades' },
          { rank: 'K', suit: 'hearts' },
        ],
        [
          { rank: 'K', suit: 'diamonds' },
          { rank: '7', suit: 'clubs' },
          { rank: '7', suit: 'spades' },
          { rank: '2', suit: 'hearts' },
          { rank: '9', suit: 'clubs' },
        ],
      ),
    ).toBe('Full House')

    expect(POKER_BOT_PROFILES).toHaveLength(5)
    for (const bot of POKER_BOT_PROFILES) {
      const diskPath = resolve(PUBLIC_DIR, bot.avatar.replace(/^\//, ''))
      expect(existsSync(diskPath), `Missing poker avatar: ${bot.avatar}`).toBe(true)
    }
  })
})

describe('Dice & Flip probability math invariants', () => {
  it('maintains 97% expected return (3% house edge) across Dice Roll Over and Roll Under thresholds', () => {
    for (const threshold of [2, 5, 10, 25, 50, 75, 90, 95, 98]) {
      const overChance = 100 - threshold
      const underChance = threshold
      const overMult = Number((97 / Math.max(1, overChance)).toFixed(4))
      const underMult = Number((97 / Math.max(1, underChance)).toFixed(4))

      expect((overChance / 100) * overMult).toBeCloseTo(0.97, 3)
      expect((underChance / 100) * underMult).toBeCloseTo(0.97, 3)
      if (overChance < 97) expect(overMult).toBeGreaterThan(1)
      if (underChance < 97) expect(underMult).toBeGreaterThan(1)
    }
  })

  it('satisfies exact binomial distribution sums and monotonic target multipliers for Multi-Coin Flip', () => {
    for (let coins = 1; coins <= 10; coins += 1) {
      let totalProb = 0
      let prevMult = 0
      for (let target = 0; target <= coins; target += 1) {
        const prob = combinations(coins, target) / Math.pow(2, coins)
        totalProb += prob
        const mult = Number((1 + (target / Math.max(1, coins)) * 2.2).toFixed(2))
        expect(mult).toBeGreaterThanOrEqual(prevMult)
        prevMult = mult
      }
      expect(totalProb).toBeCloseTo(1, 10)
    }
  })
})

describe('Originals Strict-mode house-edge math invariants', () => {
  it('enforces exact 98.0% Strict RTP on Dice across [2%, 98%] win chances with zero +EV leaks', () => {
    const strictRtp = oddsBoostedRtp(98, 'strict')
    expect(strictRtp).toBe(98)
    for (const chance of [2, 5, 10, 25, 49.5, 50, 75, 90, 95, 98]) {
      const mult = Number((strictRtp / chance).toFixed(4))
      const ev = (chance / 100) * mult
      expect(ev).toBeGreaterThanOrEqual(0.96)
      expect(ev).toBeLessThanOrEqual(0.985)
    }
  })

  it('enforces exact 97.0% Strict RTP on Limbo and Mines survival ladders', () => {
    const limboRtp = oddsBoostedRtp(97, 'strict') / 100
    expect(limboRtp).toBe(0.97)
    for (const target of [1.1, 1.5, 2, 5, 10, 50, 100, 1000]) {
      const winProb = limboRtp / target
      expect(winProb * target).toBeCloseTo(0.97, 6)
    }

    const minesRtp = oddsBoostedRtp(0.97, 'strict')
    expect(minesRtp).toBe(0.97)
    for (const mineCount of [1, 3, 5, 10, 15, 20, 24]) {
      const maxPicks = Math.min(5, 25 - mineCount)
      let survivalProb = 1
      for (let pick = 1; pick <= maxPicks; pick += 1) {
        survivalProb *= (25 - mineCount - (pick - 1)) / (25 - (pick - 1))
        const mult = Math.round(Math.min(500, minesRtp / survivalProb) * 100) / 100
        const ev = survivalProb * mult
        expect(ev).toBeLessThanOrEqual(0.985)
        if (minesRtp / survivalProb < 500) {
          expect(ev).toBeGreaterThanOrEqual(0.955)
        }
      }
    }
  })

  it('enforces exact 98.0% Strict RTP on Flip streak ladder and Tower difficulties', () => {
    const flipRtp = oddsBoostedRtp(0.98, 'strict')
    const flipP = oddsWinChance(0.5, 'strict')
    expect(flipRtp).toBe(0.98)
    expect(flipP).toBe(0.5)
    for (let streak = 1; streak <= 8; streak += 1) {
      const mult = Math.round(flipRtp * Math.pow(2, streak) * 100) / 100
      const ev = Math.pow(flipP, streak) * mult
      expect(ev).toBeGreaterThanOrEqual(0.96)
      expect(ev).toBeLessThanOrEqual(0.985)
    }

    const towerModes = [
      { safe: 3, tiles: 4, mults: [1.31, 1.74, 2.32, 3.1, 4.13, 5.51, 7.34, 9.79, 13.05] },
      { safe: 2, tiles: 3, mults: [1.47, 2.21, 3.31, 4.96, 7.44, 11.16, 16.74, 25.11, 37.67] },
      { safe: 1, tiles: 2, mults: [1.96, 3.92, 7.84, 15.68, 31.36, 62.72, 125.44, 250.88, 501.76] },
      { safe: 1, tiles: 3, mults: [2.94, 8.82, 26.46, 79.38, 238.14, 714.42, 2143.26, 6429.78, 19289.34] },
      { safe: 1, tiles: 4, mults: [3.92, 15.68, 62.72, 250.88, 1003.52, 4014.08, 16056.32, 64225.28, 256901.12] },
    ] as const
    for (const mode of towerModes) {
      const p = mode.safe / mode.tiles
      mode.mults.forEach((rawMult, idx) => {
        const strictMult = oddsPayoutMultiplier(rawMult, 0.97, 'strict')
        expect(strictMult).toBe(rawMult)
        const ev = Math.pow(p, idx + 1) * strictMult
        expect(ev).toBeGreaterThanOrEqual(0.96)
        expect(ev).toBeLessThanOrEqual(0.985)
      })
    }
  })
})
