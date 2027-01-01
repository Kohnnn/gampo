import { describe, expect, it } from 'vitest'
import {
  DIAMOND_GEMS,
  evaluateDiamondHand,
} from '../../games/grids/DiamondsGame'
import {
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
import { describePokerStrength } from '../../games/tables/PokerGame'
import type { CaseDrop } from '../types'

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
    // Natural Blackjack pays 3:2 (stake * 2.5)
    expect(
      settleBlackjackHand({ cards: [bjCard('A'), bjCard('Q')], stake: 100 }, [bjCard('10'), bjCard('9')], false),
    ).toEqual({ outcome: 'blackjack', payout: 250 })

    // Split hand 2-card 21 pays 1:1 (stake * 2), not 3:2
    expect(
      settleBlackjackHand({ cards: [bjCard('A'), bjCard('Q')], stake: 100 }, [bjCard('10'), bjCard('9')], true),
    ).toEqual({ outcome: 'win', payout: 200 })

    // Push returns stake
    expect(
      settleBlackjackHand({ cards: [bjCard('10'), bjCard('8')], stake: 50 }, [bjCard('9'), bjCard('9')], false),
    ).toEqual({ outcome: 'push', payout: 50 })

    // Dealer bust pays player
    expect(
      settleBlackjackHand(
        { cards: [bjCard('10'), bjCard('3')], stake: 40 },
        [bjCard('10'), bjCard('6'), bjCard('9')],
        false,
      ),
    ).toEqual({ outcome: 'win', payout: 80 })

    // Player bust always loses even if dealer also busts
    expect(
      settleBlackjackHand(
        { cards: [bjCard('10'), bjCard('7'), bjCard('8')], stake: 40 },
        [bjCard('10'), bjCard('6'), bjCard('9')],
        false,
      ),
    ).toEqual({ outcome: 'lose', payout: 0 })
  })
})

describe('games/tables/BaccaratGame', () => {
  it('computes modulo-10 Punto Banco scores and third-card Banker draw rules', () => {
    expect(computeBaccaratScore([{ value: 9 }, { value: 0 }])).toBe(9)
    expect(computeBaccaratScore([{ value: 7 }, { value: 8 }])).toBe(5)
    expect(computeBaccaratScore([{ value: 1 }, { value: 9 }])).toBe(0)

    expect(shouldBankerDraw(5, undefined)).toBe(true)
    expect(shouldBankerDraw(6, undefined)).toBe(false)
    expect(shouldBankerDraw(3, 8)).toBe(false)
    expect(shouldBankerDraw(3, 7)).toBe(true)
    expect(shouldBankerDraw(6, 7)).toBe(true)
    expect(shouldBankerDraw(6, 5)).toBe(false)
  })

  it('builds Big Road streaks with tie slashes and column transitions', () => {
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
  it('describes pre-flop pocket pairs, made hands, and flush draws', () => {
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
})
