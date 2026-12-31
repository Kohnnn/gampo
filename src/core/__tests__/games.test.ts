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
    const fiveKind = evaluateDiamondHand([2, 2, 2, 2, 2])
    expect(fiveKind.tier).toBe('5 of a Kind')
    expect(fiveKind.multiplier).toBe(50)
    expect(fiveKind.matchedIndices).toEqual([0, 1, 2, 3, 4])

    const fourKind = evaluateDiamondHand([1, 4, 1, 1, 1])
    expect(fourKind.tier).toBe('4 of a Kind')
    expect(fourKind.multiplier).toBe(5)
    expect(fourKind.matchedIndices).toEqual([0, 2, 3, 4])

    const fullHouse = evaluateDiamondHand([0, 5, 0, 5, 0])
    expect(fullHouse.tier).toBe('Full House')
    expect(fullHouse.multiplier).toBe(4)
    expect(fullHouse.matchedIndices).toEqual([0, 1, 2, 3, 4])

    const threeKind = evaluateDiamondHand([3, 0, 3, 4, 3])
    expect(threeKind.tier).toBe('3 of a Kind')
    expect(threeKind.multiplier).toBe(3)
    expect(threeKind.matchedIndices).toEqual([0, 2, 4])

    const twoPair = evaluateDiamondHand([0, 2, 0, 5, 2])
    expect(twoPair.tier).toBe('2 Pair')
    expect(twoPair.multiplier).toBe(2)
    expect(twoPair.matchedIndices).toEqual([0, 1, 2, 4])

    const onePair = evaluateDiamondHand([4, 1, 2, 4, 5])
    expect(onePair.tier).toBe('1 Pair')
    expect(onePair.multiplier).toBe(0.1)
    expect(onePair.matchedIndices).toEqual([0, 3])

    const noMatch = evaluateDiamondHand([0, 1, 2, 3, 4])
    expect(noMatch.tier).toBe('No Match')
    expect(noMatch.multiplier).toBe(0)
    expect(noMatch.matchedIndices).toEqual([])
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
    // 1. Royal Flush (250x)
    expect(
      evaluateVideoPokerHand([
        card('10', 'spades'),
        card('J', 'spades'),
        card('Q', 'spades'),
        card('K', 'spades'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'Royal Flush', multiplier: 250 })

    // 2. Straight Flush (50x) — including Ace-low wheel straight flush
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
        card('5', 'clubs'),
        card('6', 'clubs'),
        card('7', 'clubs'),
        card('8', 'clubs'),
        card('9', 'clubs'),
      ]),
    ).toEqual({ tier: 'Straight Flush', multiplier: 50 })

    // 3. Four of a Kind (25x)
    expect(
      evaluateVideoPokerHand([
        card('9', 'spades'),
        card('9', 'hearts'),
        card('9', 'diamonds'),
        card('9', 'clubs'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'Four of a Kind', multiplier: 25 })

    // 4. Full House (9x)
    expect(
      evaluateVideoPokerHand([
        card('K', 'spades'),
        card('K', 'hearts'),
        card('K', 'clubs'),
        card('4', 'diamonds'),
        card('4', 'spades'),
      ]),
    ).toEqual({ tier: 'Full House', multiplier: 9 })

    // 5. Flush (6x)
    expect(
      evaluateVideoPokerHand([
        card('2', 'diamonds'),
        card('6', 'diamonds'),
        card('9', 'diamonds'),
        card('J', 'diamonds'),
        card('K', 'diamonds'),
      ]),
    ).toEqual({ tier: 'Flush', multiplier: 6 })

    // 6. Straight (4x) — regular and Ace-low A-2-3-4-5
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
        card('6', 'spades'),
        card('7', 'hearts'),
        card('8', 'diamonds'),
        card('9', 'clubs'),
        card('10', 'spades'),
      ]),
    ).toEqual({ tier: 'Straight', multiplier: 4 })

    // 7. Three of a Kind (3x)
    expect(
      evaluateVideoPokerHand([
        card('7', 'spades'),
        card('7', 'hearts'),
        card('7', 'clubs'),
        card('2', 'diamonds'),
        card('K', 'spades'),
      ]),
    ).toEqual({ tier: 'Three of a Kind', multiplier: 3 })

    // 8. Two Pair (2x)
    expect(
      evaluateVideoPokerHand([
        card('3', 'spades'),
        card('3', 'hearts'),
        card('8', 'clubs'),
        card('8', 'diamonds'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'Two Pair', multiplier: 2 })

    // 9. Jacks or Better (1x)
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
        card('A', 'spades'),
        card('A', 'diamonds'),
        card('4', 'clubs'),
        card('8', 'hearts'),
        card('10', 'spades'),
      ]),
    ).toEqual({ tier: 'Jacks or Better', multiplier: 1 })

    // 10. Low pair (10s) and High Card -> No Pair (0x)
    expect(
      evaluateVideoPokerHand([
        card('10', 'spades'),
        card('10', 'hearts'),
        card('2', 'clubs'),
        card('6', 'diamonds'),
        card('K', 'spades'),
      ]),
    ).toEqual({ tier: 'No Pair', multiplier: 0 })

    expect(
      evaluateVideoPokerHand([
        card('2', 'spades'),
        card('5', 'hearts'),
        card('8', 'clubs'),
        card('J', 'diamonds'),
        card('A', 'spades'),
      ]),
    ).toEqual({ tier: 'No Pair', multiplier: 0 })
  })
})
