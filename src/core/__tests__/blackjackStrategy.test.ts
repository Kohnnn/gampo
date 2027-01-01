import { describe, expect, it } from 'vitest'
import { getBlackjackHint } from '../blackjackStrategy'

describe('core/blackjackStrategy (6-deck S17/H17 Basic Strategy Coach)', () => {
  it('always splits A-A and 8-8 against every dealer upcard when splitting is allowed', () => {
    for (const up of ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'A']) {
      const aces = getBlackjackHint({ playerRanks: ['A', 'A'], dealerUpRank: up, canDouble: true, canSplit: true })
      expect(aces.action).toBe('SPLIT')
      expect(aces.handType).toBe('pair')
      expect(aces.total).toBe(12)

      const eights = getBlackjackHint({ playerRanks: ['8', '8'], dealerUpRank: up, canDouble: true, canSplit: true })
      expect(eights.action).toBe('SPLIT')
      expect(eights.handType).toBe('pair')
      expect(eights.total).toBe(16)
    }
  })

  it('splits 9-9 against 2–6, 8, 9 and stands against 7, 10, A', () => {
    for (const up of ['2', '3', '4', '5', '6', '8', '9']) {
      expect(
        getBlackjackHint({ playerRanks: ['9', '9'], dealerUpRank: up, canDouble: true, canSplit: true }).action,
      ).toBe('SPLIT')
    }
    for (const up of ['7', '10', 'K', 'A']) {
      expect(
        getBlackjackHint({ playerRanks: ['9', '9'], dealerUpRank: up, canDouble: true, canSplit: true }).action,
      ).toBe('STAND')
    }
  })

  it('never splits 10-value pairs or 5-5', () => {
    for (const pair of [
      ['10', '10'],
      ['K', 'Q'],
      ['J', '10'],
    ]) {
      const res = getBlackjackHint({ playerRanks: pair, dealerUpRank: '6', canDouble: true, canSplit: true })
      expect(res.action).toBe('STAND')
      expect(res.handType).toBe('pair')
      expect(res.total).toBe(20)
    }

    const fivesVs6 = getBlackjackHint({ playerRanks: ['5', '5'], dealerUpRank: '6', canDouble: true, canSplit: true })
    expect(fivesVs6.action).toBe('DOUBLE')
    expect(fivesVs6.handType).toBe('pair')
    expect(fivesVs6.total).toBe(10)

    const fivesVsAce = getBlackjackHint({ playerRanks: ['5', '5'], dealerUpRank: 'A', canDouble: true, canSplit: true })
    expect(fivesVsAce.action).toBe('HIT')
  })

  it('splits low pairs (2-2 through 7-7) selectively against weak upcards and hits against strong upcards', () => {
    expect(getBlackjackHint({ playerRanks: ['7', '7'], dealerUpRank: '7', canSplit: true }).action).toBe('SPLIT')
    expect(getBlackjackHint({ playerRanks: ['7', '7'], dealerUpRank: '8', canSplit: true }).action).toBe('HIT')

    expect(getBlackjackHint({ playerRanks: ['6', '6'], dealerUpRank: '6', canSplit: true }).action).toBe('SPLIT')
    expect(getBlackjackHint({ playerRanks: ['6', '6'], dealerUpRank: '7', canSplit: true }).action).toBe('HIT')

    expect(getBlackjackHint({ playerRanks: ['4', '4'], dealerUpRank: '5', canSplit: true }).action).toBe('SPLIT')
    expect(getBlackjackHint({ playerRanks: ['4', '4'], dealerUpRank: '4', canSplit: true }).action).toBe('HIT')

    expect(getBlackjackHint({ playerRanks: ['3', '3'], dealerUpRank: '7', canSplit: true }).action).toBe('SPLIT')
    expect(getBlackjackHint({ playerRanks: ['2', '2'], dealerUpRank: '8', canSplit: true }).action).toBe('HIT')
  })

  it('falls back cleanly when canSplit is false on splittable pairs', () => {
    const eightsVs6 = getBlackjackHint({ playerRanks: ['8', '8'], dealerUpRank: '6', canSplit: false })
    expect(eightsVs6.action).toBe('STAND')

    const eightsVs10 = getBlackjackHint({ playerRanks: ['8', '8'], dealerUpRank: '10', canSplit: false })
    expect(eightsVs10.action).toBe('HIT')

    const acesNoSplit = getBlackjackHint({ playerRanks: ['A', 'A'], dealerUpRank: '6', canSplit: false })
    expect(acesNoSplit.action).toBe('HIT')
  })

  it('handles Soft totals A-2 through A-9 accurately including double fallbacks', () => {
    // Soft 13 (A-2) & Soft 14 (A-3): double vs 5-6, hit elsewhere
    expect(getBlackjackHint({ playerRanks: ['A', '2'], dealerUpRank: '5', canDouble: true }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['A', '2'], dealerUpRank: '5', canDouble: false }).action).toBe('HIT')
    expect(getBlackjackHint({ playerRanks: ['A', '3'], dealerUpRank: '4', canDouble: true }).action).toBe('HIT')

    // Soft 15/16 (A-4/A-5): double vs 4-6
    expect(getBlackjackHint({ playerRanks: ['A', '4'], dealerUpRank: '4', canDouble: true }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['A', '5'], dealerUpRank: '3', canDouble: true }).action).toBe('HIT')

    // Soft 17 (A-6): double vs 3-6, hit vs 2 & 7+
    expect(getBlackjackHint({ playerRanks: ['A', '6'], dealerUpRank: '3', canDouble: true }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['A', '6'], dealerUpRank: '2', canDouble: true }).action).toBe('HIT')

    // Soft 18 (A-7) S17: stand vs 2/7/8, double vs 3-6 (stand if can't double), hit vs 9/10/A
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: '2', canDouble: true, rule: 'S17' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: '5', canDouble: true, rule: 'S17' }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: '5', canDouble: false, rule: 'S17' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: '7', canDouble: true }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: '9', canDouble: true }).action).toBe('HIT')
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: 'A', canDouble: true }).action).toBe('HIT')

    // Soft 19 & Soft 20 stand under S17
    expect(getBlackjackHint({ playerRanks: ['A', '8'], dealerUpRank: '6', canDouble: true, rule: 'S17' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['A', '9'], dealerUpRank: '6', canDouble: true, rule: 'S17' }).action).toBe('STAND')
  })

  it('respects S17 vs H17 rule variations on Soft 19 vs 6, Soft 18 vs 2, and Hard 11 vs Ace', () => {
    expect(getBlackjackHint({ playerRanks: ['A', '8'], dealerUpRank: '6', canDouble: true, rule: 'H17' }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['A', '7'], dealerUpRank: '2', canDouble: true, rule: 'H17' }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['6', '5'], dealerUpRank: 'A', canDouble: true, rule: 'S17' }).action).toBe('HIT')
    expect(getBlackjackHint({ playerRanks: ['6', '5'], dealerUpRank: 'A', canDouble: true, rule: 'H17' }).action).toBe('DOUBLE')
  })

  it('handles Hard totals 5 through 21 accurately', () => {
    // Hard 5..8 always HIT
    expect(getBlackjackHint({ playerRanks: ['3', '5'], dealerUpRank: '6', canDouble: true }).action).toBe('HIT')

    // Hard 9: double vs 3-6
    expect(getBlackjackHint({ playerRanks: ['4', '5'], dealerUpRank: '3', canDouble: true }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['4', '5'], dealerUpRank: '2', canDouble: true }).action).toBe('HIT')

    // Hard 10: double vs 2-9, hit vs 10/A
    expect(getBlackjackHint({ playerRanks: ['4', '6'], dealerUpRank: '9', canDouble: true }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['4', '6'], dealerUpRank: '10', canDouble: true }).action).toBe('HIT')

    // Hard 11: double vs 2-10
    expect(getBlackjackHint({ playerRanks: ['7', '4'], dealerUpRank: '10', canDouble: true }).action).toBe('DOUBLE')
    expect(getBlackjackHint({ playerRanks: ['7', '4'], dealerUpRank: '10', canDouble: false }).action).toBe('HIT')

    // Hard 12: stand vs 4-6, hit vs 2-3 & 7-A
    expect(getBlackjackHint({ playerRanks: ['10', '2'], dealerUpRank: '3' }).action).toBe('HIT')
    expect(getBlackjackHint({ playerRanks: ['10', '2'], dealerUpRank: '4' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['10', '2'], dealerUpRank: '6' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['10', '2'], dealerUpRank: '7' }).action).toBe('HIT')

    // Hard 13..16: stand vs 2-6, hit vs 7-A
    expect(getBlackjackHint({ playerRanks: ['10', '6'], dealerUpRank: '6' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['10', '6'], dealerUpRank: '7' }).action).toBe('HIT')

    // Hard 17..21 always STAND
    expect(getBlackjackHint({ playerRanks: ['10', '7'], dealerUpRank: 'A' }).action).toBe('STAND')
    expect(getBlackjackHint({ playerRanks: ['10', '6', '5'], dealerUpRank: 'A' }).action).toBe('STAND')
  })

  it('reclassifies multi-card reduced-Ace hands as Hard and populates rationale & evHint', () => {
    const reduced = getBlackjackHint({ playerRanks: ['A', '6', '8'], dealerUpRank: '10' })
    expect(reduced.handType).toBe('hard')
    expect(reduced.total).toBe(15)
    expect(reduced.action).toBe('HIT')
    expect(reduced.rationale.length).toBeGreaterThan(10)
    expect(reduced.evHint.length).toBeGreaterThan(6)
  })
})
