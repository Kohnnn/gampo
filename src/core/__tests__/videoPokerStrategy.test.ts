import { describe, expect, it } from 'vitest'
import {
  getVideoPokerOptimalHold,
  type VideoPokerCard,
  type VideoPokerRank,
  type VideoPokerSuit,
} from '../videoPokerStrategy'

const RANK_VAL: Record<VideoPokerRank, number> = {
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

function c(rank: VideoPokerRank, suit: VideoPokerSuit): VideoPokerCard {
  return { rank, suit, value: RANK_VAL[rank] }
}

describe('core/videoPokerStrategy (9/6 Jacks-or-Better Optimal Hold Coach)', () => {
  it('holds all 5 cards on pat Royal Flush and Straight Flush', () => {
    const royal = getVideoPokerOptimalHold([
      c('10', 'spades'),
      c('J', 'spades'),
      c('Q', 'spades'),
      c('K', 'spades'),
      c('A', 'spades'),
    ])
    expect(royal.handCategory).toBe('Royal Flush')
    expect(royal.holdIndices).toEqual([0, 1, 2, 3, 4])

    const sf = getVideoPokerOptimalHold([
      c('5', 'hearts'),
      c('6', 'hearts'),
      c('7', 'hearts'),
      c('8', 'hearts'),
      c('9', 'hearts'),
    ])
    expect(sf.handCategory).toBe('Straight Flush')
    expect(sf.holdIndices).toEqual([0, 1, 2, 3, 4])
  })

  it('holds the 4 matching cards on Four of a Kind', () => {
    const quads = getVideoPokerOptimalHold([
      c('Q', 'spades'),
      c('4', 'clubs'),
      c('Q', 'hearts'),
      c('Q', 'diamonds'),
      c('Q', 'clubs'),
    ])
    expect(quads.handCategory).toBe('4-of-a-Kind')
    expect(quads.holdIndices).toEqual([0, 2, 3, 4])
  })

  it('breaks a made Flush or Straight to chase 4-to-a-Royal', () => {
    const flushWithFourRoyal = getVideoPokerOptimalHold([
      c('10', 'diamonds'),
      c('J', 'diamonds'),
      c('Q', 'diamonds'),
      c('A', 'diamonds'),
      c('4', 'diamonds'),
    ])
    expect(flushWithFourRoyal.handCategory).toBe('4-to-a-Royal')
    expect(flushWithFourRoyal.holdIndices).toEqual([0, 1, 2, 3])

    const straightWithFourRoyal = getVideoPokerOptimalHold([
      c('10', 'spades'),
      c('J', 'spades'),
      c('Q', 'spades'),
      c('K', 'spades'),
      c('9', 'clubs'),
    ])
    expect(straightWithFourRoyal.handCategory).toBe('4-to-a-Royal')
    expect(straightWithFourRoyal.holdIndices).toEqual([0, 1, 2, 3])
  })

  it('holds pat Full House, Flush, Straight, and discards kickers on Three of a Kind', () => {
    const fh = getVideoPokerOptimalHold([
      c('K', 'spades'),
      c('K', 'hearts'),
      c('K', 'clubs'),
      c('8', 'diamonds'),
      c('8', 'spades'),
    ])
    expect(fh.handCategory).toBe('Full House')
    expect(fh.holdIndices).toEqual([0, 1, 2, 3, 4])

    const flush = getVideoPokerOptimalHold([
      c('2', 'clubs'),
      c('5', 'clubs'),
      c('9', 'clubs'),
      c('J', 'clubs'),
      c('K', 'clubs'),
    ])
    expect(flush.handCategory).toBe('Flush')
    expect(flush.holdIndices).toEqual([0, 1, 2, 3, 4])

    const trips = getVideoPokerOptimalHold([
      c('7', 'spades'),
      c('2', 'hearts'),
      c('7', 'clubs'),
      c('A', 'diamonds'),
      c('7', 'diamonds'),
    ])
    expect(trips.handCategory).toBe('3-of-a-Kind')
    expect(trips.holdIndices).toEqual([0, 2, 4])

    const straight = getVideoPokerOptimalHold([
      c('A', 'spades'),
      c('2', 'hearts'),
      c('3', 'clubs'),
      c('4', 'diamonds'),
      c('5', 'spades'),
    ])
    expect(straight.handCategory).toBe('Straight')
    expect(straight.holdIndices).toEqual([0, 1, 2, 3, 4])
  })

  it('prioritizes 4-to-a-Straight-Flush over Two Pair and High Pair', () => {
    const wheelSfDraw = getVideoPokerOptimalHold([
      c('A', 'hearts'),
      c('2', 'hearts'),
      c('3', 'hearts'),
      c('4', 'hearts'),
      c('A', 'spades'),
    ])
    expect(wheelSfDraw.handCategory).toBe('4-to-a-Straight-Flush')
    expect(wheelSfDraw.holdIndices).toEqual([0, 1, 2, 3])
  })

  it('holds Two Pair and High Pair (J-A) accurately', () => {
    const twoPair = getVideoPokerOptimalHold([
      c('4', 'spades'),
      c('9', 'hearts'),
      c('4', 'clubs'),
      c('K', 'diamonds'),
      c('9', 'clubs'),
    ])
    expect(twoPair.handCategory).toBe('Two Pair')
    expect(twoPair.holdIndices).toEqual([0, 1, 2, 4])

    const highPair = getVideoPokerOptimalHold([
      c('J', 'spades'),
      c('3', 'hearts'),
      c('J', 'clubs'),
      c('7', 'diamonds'),
      c('9', 'spades'),
    ])
    expect(highPair.handCategory).toBe('High Pair (J–A)')
    expect(highPair.holdIndices).toEqual([0, 2])
  })

  it('prioritizes 3-to-a-Royal over 4-to-a-Flush and Low Pair', () => {
    const threeRoyalOverFlush = getVideoPokerOptimalHold([
      c('J', 'spades'),
      c('Q', 'spades'),
      c('A', 'spades'),
      c('4', 'spades'),
      c('9', 'hearts'),
    ])
    expect(threeRoyalOverFlush.handCategory).toBe('3-to-a-Royal')
    expect(threeRoyalOverFlush.holdIndices).toEqual([0, 1, 2])

    const threeRoyalOverLowPair = getVideoPokerOptimalHold([
      c('10', 'hearts'),
      c('J', 'hearts'),
      c('K', 'hearts'),
      c('10', 'clubs'),
      c('3', 'diamonds'),
    ])
    expect(threeRoyalOverLowPair.handCategory).toBe('3-to-a-Royal')
    expect(threeRoyalOverLowPair.holdIndices).toEqual([0, 1, 2])
  })

  it('holds 4-to-a-Flush over Low Pair, and Low Pair over 4-to-an-Outside-Straight', () => {
    const fourFlush = getVideoPokerOptimalHold([
      c('2', 'diamonds'),
      c('6', 'diamonds'),
      c('9', 'diamonds'),
      c('K', 'diamonds'),
      c('6', 'clubs'),
    ])
    expect(fourFlush.handCategory).toBe('4-to-a-Flush')
    expect(fourFlush.holdIndices).toEqual([0, 1, 2, 3])

    const lowPair = getVideoPokerOptimalHold([
      c('5', 'spades'),
      c('6', 'hearts'),
      c('7', 'clubs'),
      c('8', 'diamonds'),
      c('5', 'hearts'),
    ])
    expect(lowPair.handCategory).toBe('Low Pair')
    expect(lowPair.holdIndices).toEqual([0, 4])
  })

  it('detects 4-to-an-Outside-Straight and skips Ace-bounded gutshots', () => {
    const openEnded = getVideoPokerOptimalHold([
      c('6', 'spades'),
      c('7', 'hearts'),
      c('8', 'clubs'),
      c('9', 'diamonds'),
      c('2', 'spades'),
    ])
    expect(openEnded.handCategory).toBe('4-to-an-Outside-Straight')
    expect(openEnded.holdIndices).toEqual([0, 1, 2, 3])

    // A-2-3-4 is inside (only 5 completes), so it should fall through to Single High Card (Ace)
    const aceLowGutshot = getVideoPokerOptimalHold([
      c('A', 'spades'),
      c('2', 'hearts'),
      c('3', 'clubs'),
      c('4', 'diamonds'),
      c('9', 'spades'),
    ])
    expect(aceLowGutshot.handCategory).toBe('Single High Card')
    expect(aceLowGutshot.holdIndices).toEqual([0])
  })

  it('handles 2 Suited High Cards, 3-to-a-Straight-Flush, 2 Unsuited High Cards, Single High Card, and Draw 5', () => {
    const suitedHigh = getVideoPokerOptimalHold([
      c('Q', 'hearts'),
      c('A', 'hearts'),
      c('3', 'clubs'),
      c('7', 'diamonds'),
      c('9', 'spades'),
    ])
    expect(suitedHigh.handCategory).toBe('2 Suited High Cards')
    expect(suitedHigh.holdIndices).toEqual([0, 1])

    const threeSf = getVideoPokerOptimalHold([
      c('5', 'clubs'),
      c('6', 'clubs'),
      c('8', 'clubs'),
      c('2', 'hearts'),
      c('K', 'diamonds'),
    ])
    expect(threeSf.handCategory).toBe('3-to-a-Straight-Flush')
    expect(threeSf.holdIndices).toEqual([0, 1, 2])

    const unsuitedHigh = getVideoPokerOptimalHold([
      c('J', 'spades'),
      c('K', 'hearts'),
      c('A', 'clubs'),
      c('4', 'diamonds'),
      c('7', 'spades'),
    ])
    expect(unsuitedHigh.handCategory).toBe('2 Unsuited High Cards')
    expect(unsuitedHigh.holdIndices).toEqual([0, 1]) // J-K (2 lowest high cards)

    const singleHigh = getVideoPokerOptimalHold([
      c('2', 'spades'),
      c('5', 'hearts'),
      c('8', 'clubs'),
      c('Q', 'diamonds'),
      c('10', 'spades'),
    ])
    expect(singleHigh.handCategory).toBe('Single High Card')
    expect(singleHigh.holdIndices).toEqual([3])

    const garbage = getVideoPokerOptimalHold([
      c('2', 'spades'),
      c('5', 'hearts'),
      c('7', 'clubs'),
      c('9', 'diamonds'),
      c('10', 'spades'),
    ])
    expect(garbage.handCategory).toBe('Draw 5')
    expect(garbage.holdIndices).toEqual([])
  })

  it('handles incomplete hands gracefully', () => {
    const incomplete = getVideoPokerOptimalHold([c('A', 'spades')])
    expect(incomplete.handCategory).toBe('Draw 5')
    expect(incomplete.holdIndices).toEqual([])
    expect(incomplete.rationale.length).toBeGreaterThan(0)
    expect(incomplete.expectedReturnHint.length).toBeGreaterThan(0)
  })
})
