import { describe, expect, it } from 'vitest'
import {
  LIGHTNING_DICE_BASE_PAYOUTS,
  LIGHTNING_DICE_SIDE_PAYOUTS,
  LIGHTNING_DICE_TOTALS,
  evaluateLightningDiceBet,
  rollLightningDiceRound,
  type LightningDiceTotalSpotId,
} from '../../games/tables/LightningDiceGame'
import {
  BLIND_PAYOUT_TABLE,
  TRIPS_PAYOUT_TABLE,
  evaluateUltimateHoldemShowdown,
  type UthCard,
} from '../../games/tables/UltimateHoldemGame'

const c = (rank: UthCard['rank'], suit: UthCard['suit']): UthCard => ({ rank, suit })

describe('Lightning Dice math & RTP calibration', () => {
  it('exposes authentic base multipliers for totals 3 through 18', () => {
    expect(LIGHTNING_DICE_BASE_PAYOUTS).toEqual({
      3: 150,
      4: 50,
      5: 25,
      6: 15,
      7: 10,
      8: 7,
      9: 6,
      10: 5,
      11: 5,
      12: 6,
      13: 7,
      14: 10,
      15: 15,
      16: 25,
      17: 50,
      18: 150,
    })
  })

  it('generates 1 to 4 valid Lightning Multipliers (50x-1,000x) and valid 3d6 outcomes', () => {
    for (let i = 0; i < 60; i += 1) {
      const round = rollLightningDiceRound(`test-ld-${i}`)
      expect(round.dice).toHaveLength(3)
      for (const die of round.dice) {
        expect(die).toBeGreaterThanOrEqual(1)
        expect(die).toBeLessThanOrEqual(6)
      }
      expect(round.total).toBe(round.dice[0] + round.dice[1] + round.dice[2])
      expect(round.struckTotals.length).toBeGreaterThanOrEqual(1)
      expect(round.struckTotals.length).toBeLessThanOrEqual(4)
      expect(new Set(round.struckTotals).size).toBe(round.struckTotals.length)

      for (const struckTotal of round.struckTotals) {
        expect(struckTotal).toBeGreaterThanOrEqual(3)
        expect(struckTotal).toBeLessThanOrEqual(18)
        const mult = round.lightningMultipliers[struckTotal]
        expect(mult).toBeGreaterThanOrEqual(50)
        expect(mult).toBeLessThanOrEqual(1000)
      }
    }
  })

  it('overrides base payout when a struck total hits and settles base/side bets accurately', () => {
    const outcomeWithStrike = {
      dice: [1, 1, 1] as const,
      total: 3,
      lightningMultipliers: { 3: 1000, 10: 50 },
    }

    // Lightning override on total 3 (1000x instead of 150x)
    const struckHit = evaluateLightningDiceBet('total-3', 10, outcomeWithStrike, 'strict')
    expect(struckHit.won).toBe(true)
    expect(struckHit.lightningHit).toBe(true)
    expect(struckHit.baseMultiplier).toBe(150)
    expect(struckHit.appliedMultiplier).toBe(1000)
    expect(struckHit.payout).toBe(10_000)
    expect(struckHit.net).toBe(9_990)

    // Exact total win without lightning strike uses base payout
    const normalOutcome = {
      dice: [3, 4, 3] as const,
      total: 10,
      lightningMultipliers: { 18: 500 },
    }
    const baseHit = evaluateLightningDiceBet('total-10', 25, normalOutcome, 'strict')
    expect(baseHit.won).toBe(true)
    expect(baseHit.lightningHit).toBe(false)
    expect(baseHit.appliedMultiplier).toBe(5)
    expect(baseHit.payout).toBe(125)
    expect(baseHit.net).toBe(100)

    // Missed total returns 0
    const miss = evaluateLightningDiceBet('total-18', 25, normalOutcome, 'strict')
    expect(miss.won).toBe(false)
    expect(miss.payout).toBe(0)
    expect(miss.net).toBe(-25)

    // Side bets: Low (3-10), High (11-18), Any Double, Any Triple
    const lowWin = evaluateLightningDiceBet('low', 100, normalOutcome, 'strict')
    expect(lowWin.won).toBe(true)
    expect(lowWin.payout).toBe(100 * LIGHTNING_DICE_SIDE_PAYOUTS.low)

    const highMiss = evaluateLightningDiceBet('high', 100, normalOutcome, 'strict')
    expect(highMiss.won).toBe(false)
    expect(highMiss.payout).toBe(0)

    const doubleWin = evaluateLightningDiceBet('any-double', 100, normalOutcome, 'strict')
    expect(doubleWin.won).toBe(true)
    expect(doubleWin.payout).toBe(100 * LIGHTNING_DICE_SIDE_PAYOUTS['any-double'])

    const tripleWin = evaluateLightningDiceBet('any-triple', 10, outcomeWithStrike, 'strict')
    expect(tripleWin.won).toBe(true)
    expect(tripleWin.payout).toBe(10 * LIGHTNING_DICE_SIDE_PAYOUTS['any-triple'])
  })

  it('maintains Strict-mode RTP within [91%, 98%] over 10,000 simulated rolls', () => {
    const ROLLS = 10_000
    const unitStake = 1
    let totalWagered = 0
    let totalReturned = 0

    for (let i = 0; i < ROLLS; i += 1) {
      const round = rollLightningDiceRound('rtp-sim')
      // Cover all 16 totals equally per roll (16 GC staked) to measure exact board-wide Strict RTP
      for (const tot of LIGHTNING_DICE_TOTALS) {
        const spot = `total-${tot}` as LightningDiceTotalSpotId
        totalWagered += unitStake
        const evalRes = evaluateLightningDiceBet(spot, unitStake, round, 'strict')
        totalReturned += evalRes.payout
      }
    }

    const rtpPct = (totalReturned / totalWagered) * 100
    expect(rtpPct).toBeGreaterThanOrEqual(91)
    expect(rtpPct).toBeLessThanOrEqual(98)
  })
})

describe("Ultimate Texas Hold'em showdown & payout rules", () => {
  it('exposes exact Vegas Blind and Trips payout ladders', () => {
    expect(BLIND_PAYOUT_TABLE).toEqual({
      straight: 1,
      flush: 1.5,
      'full-house': 3,
      'four-of-a-kind': 10,
      'straight-flush': 50,
      'royal-flush': 500,
    })

    expect(TRIPS_PAYOUT_TABLE).toEqual({
      'three-of-a-kind': 3,
      straight: 4,
      flush: 7,
      'full-house': 8,
      'four-of-a-kind': 30,
      'straight-flush': 40,
      'royal-flush': 50,
    })
  })

  it('pushes Ante when dealer fails to qualify (High Card) while Play and Blind still evaluate normally', () => {
    // Player makes Ace-high Straight (A-K-Q-J-10), Dealer has Queen-high (7c, 5d -> no pair, no straight -> does not qualify)
    const result = evaluateUltimateHoldemShowdown({
      playerHole: [c('A', 'spades'), c('K', 'hearts')],
      dealerHole: [c('7', 'clubs'), c('5', 'diamonds')],
      community: [c('Q', 'diamonds'), c('J', 'clubs'), c('10', 'spades'), c('4', 'hearts'), c('2', 'clubs')],
      ante: 25,
      blind: 25,
      playBet: 100, // 4x pre-flop
      trips: 10,
      oddsMode: 'strict',
    })

    expect(result.outcome).toBe('player')
    expect(result.dealerQualifies).toBe(false)
    expect(result.ante.status).toBe('push')
    expect(result.ante.payout).toBe(25) // 1x return (push)
    expect(result.play.status).toBe('win')
    expect(result.play.payout).toBe(200) // 1:1 -> 2x return
    expect(result.blind.status).toBe('win')
    expect(result.blind.odds).toBe(1) // Straight 1:1
    expect(result.blind.payout).toBe(50)
    expect(result.trips.status).toBe('win')
    expect(result.trips.odds).toBe(4) // Straight 4:1
    expect(result.trips.payout).toBe(50)
    expect(result.totalReturn).toBe(325)
  })

  it('pushes Ante even when player loses to a non-qualifying dealer High Card', () => {
    // Dealer has Ace-high (no pair -> no qualify), Player has 9-high (loses)
    const result = evaluateUltimateHoldemShowdown({
      playerHole: [c('9', 'spades'), c('7', 'hearts')],
      dealerHole: [c('A', 'clubs'), c('J', 'diamonds')],
      community: [c('K', 'diamonds'), c('8', 'clubs'), c('5', 'spades'), c('3', 'hearts'), c('2', 'clubs')],
      ante: 20,
      blind: 20,
      playBet: 20,
      trips: 0,
      oddsMode: 'strict',
    })

    expect(result.outcome).toBe('dealer')
    expect(result.dealerQualifies).toBe(false)
    expect(result.ante.status).toBe('push')
    expect(result.ante.payout).toBe(20)
    expect(result.play.status).toBe('lose')
    expect(result.play.payout).toBe(0)
    expect(result.blind.status).toBe('lose')
    expect(result.blind.payout).toBe(0)
    expect(result.totalReturn).toBe(20)
  })

  it('pays Ante 1:1 and pushes Blind when player beats a qualifying dealer with less than a Straight', () => {
    // Player has Two Pair (Aces & Kings), Dealer qualifies with Pair of Queens
    const result = evaluateUltimateHoldemShowdown({
      playerHole: [c('A', 'spades'), c('K', 'spades')],
      dealerHole: [c('Q', 'clubs'), c('Q', 'diamonds')],
      community: [c('A', 'hearts'), c('K', 'diamonds'), c('8', 'clubs'), c('4', 'spades'), c('2', 'hearts')],
      ante: 50,
      blind: 50,
      playBet: 100, // 2x flop
      trips: 25,
      oddsMode: 'strict',
    })

    expect(result.outcome).toBe('player')
    expect(result.dealerQualifies).toBe(true)
    expect(result.ante.status).toBe('win')
    expect(result.ante.payout).toBe(100)
    expect(result.play.status).toBe('win')
    expect(result.play.payout).toBe(200)
    expect(result.blind.status).toBe('push')
    expect(result.blind.payout).toBe(50)
    expect(result.trips.status).toBe('lose')
    expect(result.trips.payout).toBe(0)
    expect(result.totalReturn).toBe(350)
  })

  it('pays full Blind ladder (Flush 1.5:1, Full House 3:1, Quads 10:1, Straight Flush 50:1, Royal Flush 500:1)', () => {
    // Flush (1.5:1 Blind, 7:1 Trips)
    const flushRes = evaluateUltimateHoldemShowdown({
      playerHole: [c('A', 'hearts'), c('9', 'hearts')],
      dealerHole: [c('K', 'clubs'), c('K', 'diamonds')],
      community: [c('Q', 'hearts'), c('7', 'hearts'), c('3', 'hearts'), c('2', 'spades'), c('6', 'clubs')],
      ante: 20,
      blind: 20,
      playBet: 40,
      trips: 10,
      oddsMode: 'strict',
    })
    expect(flushRes.playerHandKey).toBe('flush')
    expect(flushRes.blind.odds).toBe(1.5)
    expect(flushRes.blind.payout).toBe(50) // 20 * (1 + 1.5)
    expect(flushRes.trips.odds).toBe(7)
    expect(flushRes.trips.payout).toBe(80) // 10 * (1 + 7)

    // Full House (3:1 Blind, 8:1 Trips)
    const fullHouseRes = evaluateUltimateHoldemShowdown({
      playerHole: [c('Q', 'spades'), c('Q', 'hearts')],
      dealerHole: [c('8', 'clubs'), c('8', 'diamonds')],
      community: [c('Q', 'diamonds'), c('5', 'clubs'), c('5', 'spades'), c('2', 'hearts'), c('9', 'clubs')],
      ante: 10,
      blind: 10,
      playBet: 20,
      trips: 10,
      oddsMode: 'strict',
    })
    expect(fullHouseRes.playerHandKey).toBe('full-house')
    expect(fullHouseRes.blind.odds).toBe(3)
    expect(fullHouseRes.blind.payout).toBe(40)
    expect(fullHouseRes.trips.odds).toBe(8)
    expect(fullHouseRes.trips.payout).toBe(90)

    // Four of a Kind (10:1 Blind, 30:1 Trips)
    const quadsRes = evaluateUltimateHoldemShowdown({
      playerHole: [c('A', 'spades'), c('A', 'hearts')],
      dealerHole: [c('K', 'clubs'), c('K', 'diamonds')],
      community: [c('A', 'diamonds'), c('A', 'clubs'), c('9', 'spades'), c('4', 'hearts'), c('2', 'clubs')],
      ante: 10,
      blind: 10,
      playBet: 40,
      trips: 10,
      oddsMode: 'strict',
    })
    expect(quadsRes.playerHandKey).toBe('four-of-a-kind')
    expect(quadsRes.blind.odds).toBe(10)
    expect(quadsRes.blind.payout).toBe(110)
    expect(quadsRes.trips.odds).toBe(30)
    expect(quadsRes.trips.payout).toBe(310)

    // Straight Flush (50:1 Blind, 40:1 Trips)
    const sfRes = evaluateUltimateHoldemShowdown({
      playerHole: [c('9', 'clubs'), c('8', 'clubs')],
      dealerHole: [c('A', 'spades'), c('A', 'diamonds')],
      community: [c('7', 'clubs'), c('6', 'clubs'), c('5', 'clubs'), c('2', 'hearts'), c('K', 'spades')],
      ante: 10,
      blind: 10,
      playBet: 40,
      trips: 10,
      oddsMode: 'strict',
    })
    expect(sfRes.playerHandKey).toBe('straight-flush')
    expect(sfRes.blind.odds).toBe(50)
    expect(sfRes.blind.payout).toBe(510)
    expect(sfRes.trips.odds).toBe(40)
    expect(sfRes.trips.payout).toBe(410)

    // Royal Flush (500:1 Blind, 50:1 Trips)
    const royalRes = evaluateUltimateHoldemShowdown({
      playerHole: [c('A', 'spades'), c('K', 'spades')],
      dealerHole: [c('9', 'clubs'), c('9', 'diamonds')],
      community: [c('Q', 'spades'), c('J', 'spades'), c('10', 'spades'), c('3', 'hearts'), c('2', 'clubs')],
      ante: 10,
      blind: 10,
      playBet: 40,
      trips: 10,
      oddsMode: 'strict',
    })
    expect(royalRes.playerHandKey).toBe('royal-flush')
    expect(royalRes.blind.odds).toBe(500)
    expect(royalRes.blind.payout).toBe(5010)
    expect(royalRes.trips.odds).toBe(50)
    expect(royalRes.trips.payout).toBe(510)
  })

  it('pushes Ante, Blind, and Play on a showdown tie while still paying qualifying Trips', () => {
    // Board plays Ace-high Straight (A-K-Q-J-10) for both players -> Tie!
    const result = evaluateUltimateHoldemShowdown({
      playerHole: [c('4', 'clubs'), c('3', 'diamonds')],
      dealerHole: [c('5', 'spades'), c('2', 'hearts')],
      community: [c('A', 'spades'), c('K', 'hearts'), c('Q', 'diamonds'), c('J', 'clubs'), c('10', 'spades')],
      ante: 25,
      blind: 25,
      playBet: 50,
      trips: 10,
      oddsMode: 'strict',
    })

    expect(result.outcome).toBe('tie')
    expect(result.ante.status).toBe('push')
    expect(result.ante.payout).toBe(25)
    expect(result.blind.status).toBe('push')
    expect(result.blind.payout).toBe(25)
    expect(result.play.status).toBe('push')
    expect(result.play.payout).toBe(50)
    expect(result.trips.status).toBe('win')
    expect(result.trips.odds).toBe(4)
    expect(result.trips.payout).toBe(50)
    expect(result.totalReturn).toBe(150)
  })

  it('pays Trips bonus even when player loses showdown to a stronger dealer hand', () => {
    // Player has Three of a Kind (Jacks), Dealer has a Full House (Kings full of Jacks)
    const result = evaluateUltimateHoldemShowdown({
      playerHole: [c('J', 'spades'), c('9', 'hearts')],
      dealerHole: [c('K', 'clubs'), c('K', 'diamonds')],
      community: [c('J', 'clubs'), c('J', 'diamonds'), c('K', 'hearts'), c('5', 'spades'), c('2', 'clubs')],
      ante: 25,
      blind: 25,
      playBet: 50,
      trips: 20,
      oddsMode: 'strict',
    })

    expect(result.outcome).toBe('dealer')
    expect(result.dealerQualifies).toBe(true)
    expect(result.ante.status).toBe('lose')
    expect(result.ante.payout).toBe(0)
    expect(result.blind.status).toBe('lose')
    expect(result.blind.payout).toBe(0)
    expect(result.play.status).toBe('lose')
    expect(result.play.payout).toBe(0)
    expect(result.trips.status).toBe('win')
    expect(result.trips.odds).toBe(3) // Three of a Kind 3:1
    expect(result.trips.payout).toBe(80) // 20 * (1 + 3)
    expect(result.totalReturn).toBe(80)
  })

  it('settles Fold by forfeiting Ante, Blind, and Trips with zero return', () => {
    const result = evaluateUltimateHoldemShowdown({
      playerHole: [c('7', 'clubs'), c('2', 'diamonds')],
      dealerHole: [c('A', 'spades'), c('A', 'hearts')],
      community: [c('K', 'hearts'), c('Q', 'diamonds'), c('9', 'spades'), c('5', 'clubs'), c('3', 'hearts')],
      ante: 25,
      blind: 25,
      playBet: 0,
      trips: 10,
      folded: true,
      oddsMode: 'strict',
    })

    expect(result.folded).toBe(true)
    expect(result.outcome).toBe('fold')
    expect(result.ante.status).toBe('lose')
    expect(result.blind.status).toBe('lose')
    expect(result.play.status).toBe('fold')
    expect(result.trips.status).toBe('lose')
    expect(result.totalStaked).toBe(60)
    expect(result.totalReturn).toBe(0)
    expect(result.net).toBe(-60)
  })
})
