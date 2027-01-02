import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildBaccaratRoadmap,
  dealBaccaratSqueezeShoe,
  resolveBaccaratSqueezeRound,
  shouldBankerDrawThird,
  type BaccaratSqueezeCard,
  type BaccaratSqueezeCoup,
} from '../../games/tables/BaccaratSqueezeGame'
import {
  ANTE_BONUS_PAYOUTS,
  PAIR_PLUS_PAYOUTS,
  SIX_CARD_BONUS_PAYOUTS,
  evaluateThreeCardPokerRound,
  rankThreeCardHand,
  type TcpCard,
} from '../../games/tables/ThreeCardPokerGame'
import {
  CYBER_STEEDS,
  computeExactaOdds,
  evaluateDerbyTicket,
  generateDerbyLineup,
  simulateDerbyRaceOutcome,
} from '../../games/curves/CyberDerbyGame'

const bCard = (
  rank: BaccaratSqueezeCard['rank'],
  suit: BaccaratSqueezeCard['suit'],
): BaccaratSqueezeCard => ({
  rank,
  suit,
  value: rank === 'A' ? 1 : ['10', 'J', 'Q', 'K'].includes(rank) ? 0 : Number(rank),
})

const pCard = (rank: TcpCard['rank'], suit: TcpCard['suit']): TcpCard => ({ rank, suit })

describe('VIP Baccarat Squeeze — Macau 3rd-card rules, settlement & roadmaps', () => {
  it('deals a valid 8-deck Macau shoe (416 cards) via rng.ts', () => {
    const shoe = dealBaccaratSqueezeShoe(8, 'test-bsq-shoe')
    expect(shoe).toHaveLength(416)
    const aces = shoe.filter((c) => c.rank === 'A')
    const tens = shoe.filter((c) => c.rank === '10')
    expect(aces).toHaveLength(32)
    expect(tens).toHaveLength(32)
    expect(aces.every((c) => c.value === 1)).toBe(true)
    expect(tens.every((c) => c.value === 0)).toBe(true)
  })

  it('halts all 3rd-card draws on Natural 8 or Natural 9', () => {
    const res = resolveBaccaratSqueezeRound({
      playerInitial: [bCard('4', 'hearts'), bCard('5', 'spades')], // Natural 9
      bankerInitial: [bCard('2', 'clubs'), bCard('2', 'diamonds')], // 4 + Banker Pair
      bets: { Player: 100, 'Banker Pair': 20 },
      oddsMode: 'strict',
    })

    expect(res.natural).toBe(true)
    expect(res.playerDrewThird).toBe(false)
    expect(res.bankerDrewThird).toBe(false)
    expect(res.playerCards).toHaveLength(2)
    expect(res.bankerCards).toHaveLength(2)
    expect(res.outcome).toBe('Player')
    expect(res.bankerPair).toBe(true)
    // Player 1:1 (200) + Banker Pair 11:1 (240) = 440 total return
    expect(res.totalReturn).toBe(440)
    expect(res.net).toBe(320)
  })

  it('enforces the complete Macau Banker 3rd-card drawing tableau', () => {
    // When Player stands (undefined 3rd card): Banker draws <= 5, stands on 6-7
    expect(shouldBankerDrawThird(5, undefined)).toBe(true)
    expect(shouldBankerDrawThird(6, undefined)).toBe(false)

    // Banker 0-2 always draws
    for (let p3 = 0; p3 <= 9; p3 += 1) {
      expect(shouldBankerDrawThird(2, p3)).toBe(true)
    }
    // Banker 3 draws unless Player 3rd card is 8
    expect(shouldBankerDrawThird(3, 7)).toBe(true)
    expect(shouldBankerDrawThird(3, 8)).toBe(false)
    expect(shouldBankerDrawThird(3, 9)).toBe(true)
    // Banker 4 draws on 2..7 only
    expect(shouldBankerDrawThird(4, 1)).toBe(false)
    expect(shouldBankerDrawThird(4, 2)).toBe(true)
    expect(shouldBankerDrawThird(4, 7)).toBe(true)
    expect(shouldBankerDrawThird(4, 8)).toBe(false)
    // Banker 5 draws on 4..7 only
    expect(shouldBankerDrawThird(5, 3)).toBe(false)
    expect(shouldBankerDrawThird(5, 4)).toBe(true)
    expect(shouldBankerDrawThird(5, 7)).toBe(true)
    expect(shouldBankerDrawThird(5, 8)).toBe(false)
    // Banker 6 draws on 6..7 only
    expect(shouldBankerDrawThird(6, 5)).toBe(false)
    expect(shouldBankerDrawThird(6, 6)).toBe(true)
    expect(shouldBankerDrawThird(6, 7)).toBe(true)
    expect(shouldBankerDrawThird(6, 8)).toBe(false)
    // Banker 7 always stands
    expect(shouldBankerDrawThird(7, 6)).toBe(false)
  })

  it('settles Banker 0.95:1, Tie 8:1 with Player/Banker push, and Player Pair 11:1', () => {
    // Banker win via 3rd-card draw: Player has 2+2=4 (Player Pair), draws 7 -> 1; Banker has 3+3=6, draws 2 -> 8
    const bankerWin = resolveBaccaratSqueezeRound({
      playerInitial: [bCard('2', 'hearts'), bCard('2', 'clubs')],
      bankerInitial: [bCard('3', 'spades'), bCard('3', 'diamonds')],
      playerThirdCard: bCard('7', 'spades'),
      bankerThirdCard: bCard('2', 'diamonds'),
      bets: { Banker: 100, 'Player Pair': 10 },
      oddsMode: 'strict',
    })
    expect(bankerWin.playerDrewThird).toBe(true)
    expect(bankerWin.bankerDrewThird).toBe(true)
    expect(bankerWin.playerScore).toBe(1)
    expect(bankerWin.bankerScore).toBe(8)
    expect(bankerWin.outcome).toBe('Banker')
    expect(bankerWin.totalReturn).toBe(315) // 195 Banker + 120 Player Pair

    // Tie 7-7: Player & Banker main bets push (1x), Tie pays 8:1 (9x)
    const tieRound = resolveBaccaratSqueezeRound({
      playerInitial: [bCard('7', 'hearts'), bCard('K', 'clubs')],
      bankerInitial: [bCard('4', 'spades'), bCard('3', 'diamonds')],
      bets: { Player: 50, Banker: 50, Tie: 10 },
      oddsMode: 'strict',
    })
    expect(tieRound.outcome).toBe('Tie')
    expect(tieRound.totalReturn).toBe(190) // 50 push + 50 push + 90 Tie
    expect(tieRound.net).toBe(80)
  })

  it('builds Bead Plate, Big Road (with tie slashes), and Big Eye Boy roadmaps accurately', () => {
    const seq: BaccaratSqueezeCoup['outcome'][] = [
      'Banker',
      'Banker',
      'Tie',
      'Player',
      'Player',
      'Banker',
      'Player',
      'Banker',
    ]
    const history: BaccaratSqueezeCoup[] = seq.map((outcome, i) => ({
      id: `c-${i}`,
      coupNumber: i + 1,
      outcome,
      playerScore: outcome === 'Player' ? 8 : 5,
      bankerScore: outcome === 'Banker' ? 9 : 5,
      playerPair: i === 0,
      bankerPair: i === 3,
      natural: outcome !== 'Tie',
      playerDrewThird: false,
      bankerDrewThird: false,
    }))

    const map = buildBaccaratRoadmap(history, 6)
    expect(map.beadPlate).toHaveLength(8)
    expect(map.beadPlate[6].col).toBe(1)
    expect(map.beadPlate[6].row).toBe(0)
    expect(map.counts).toEqual({
      player: 3,
      banker: 4,
      tie: 1,
      playerPair: 1,
      bankerPair: 1,
      naturals: 7,
    })

    // Big Road omits Tie as its own circle and increments ties on the previous cell
    expect(map.bigRoad).toHaveLength(7)
    expect(map.bigRoad[1].outcome).toBe('Banker')
    expect(map.bigRoad[1].row).toBe(1)
    expect(map.bigRoad[1].ties).toBe(1)
    // Big Eye Boy begins from col 1 row 1 onward (produces symmetric/asymmetric red/blue entries)
    expect(map.bigEyeBoy.length).toBeGreaterThanOrEqual(4)
    expect(map.bigEyeBoy.every((c) => c.tone === 'red' || c.tone === 'blue')).toBe(true)
  })
})

describe('Three Card Poker — Hand rankings, Q-High qualification, Pair Plus & 6-Card Bonus', () => {
  it('exposes authentic Vegas Pair Plus, Ante Bonus, and 6-Card Bonus paytables', () => {
    expect(PAIR_PLUS_PAYOUTS).toEqual({
      pair: 1,
      flush: 4,
      straight: 6,
      'three-of-a-kind': 30,
      'straight-flush': 40,
      'mini-royal': 50,
    })
    expect(ANTE_BONUS_PAYOUTS).toEqual({
      straight: 1,
      'three-of-a-kind': 4,
      'straight-flush': 5,
      'mini-royal': 5,
    })
    expect(SIX_CARD_BONUS_PAYOUTS).toEqual({
      'three-of-a-kind': 5,
      straight: 10,
      flush: 15,
      'full-house': 25,
      'four-of-a-kind': 50,
      'straight-flush': 200,
      'royal-flush': 1000,
    })
  })

  it('orders 3-card hands accurately: Mini Royal > Straight Flush > Trips > Straight > Flush > Pair > High', () => {
    const miniRoyal = rankThreeCardHand([pCard('A', 'spades'), pCard('K', 'spades'), pCard('Q', 'spades')])
    const sfKing = rankThreeCardHand([pCard('K', 'hearts'), pCard('Q', 'hearts'), pCard('J', 'hearts')])
    const sfWheel = rankThreeCardHand([pCard('A', 'clubs'), pCard('2', 'clubs'), pCard('3', 'clubs')])
    const trips = rankThreeCardHand([pCard('7', 'spades'), pCard('7', 'hearts'), pCard('7', 'diamonds')])
    const straight = rankThreeCardHand([pCard('9', 'spades'), pCard('8', 'hearts'), pCard('7', 'clubs')])
    const wheelStraight = rankThreeCardHand([pCard('A', 'spades'), pCard('2', 'hearts'), pCard('3', 'clubs')])
    const flush = rankThreeCardHand([pCard('A', 'diamonds'), pCard('J', 'diamonds'), pCard('4', 'diamonds')])
    const pair = rankThreeCardHand([pCard('Q', 'spades'), pCard('Q', 'hearts'), pCard('2', 'clubs')])
    const queenHigh = rankThreeCardHand([pCard('Q', 'spades'), pCard('6', 'hearts'), pCard('4', 'clubs')])
    const jackHigh = rankThreeCardHand([pCard('J', 'spades'), pCard('10', 'hearts'), pCard('8', 'clubs')])

    expect(miniRoyal.category).toBe('mini-royal')
    expect(sfKing.category).toBe('straight-flush')
    expect(sfWheel.category).toBe('straight-flush')
    expect(trips.category).toBe('three-of-a-kind')
    expect(straight.category).toBe('straight')
    expect(wheelStraight.category).toBe('straight')
    expect(flush.category).toBe('flush')
    expect(pair.category).toBe('pair')

    // Strict Three Card Poker hierarchy (Straight > Flush!)
    expect(miniRoyal.score).toBeGreaterThan(sfKing.score)
    expect(sfKing.score).toBeGreaterThan(sfWheel.score)
    expect(sfWheel.score).toBeGreaterThan(trips.score)
    expect(trips.score).toBeGreaterThan(straight.score)
    expect(straight.score).toBeGreaterThan(wheelStraight.score)
    expect(wheelStraight.score).toBeGreaterThan(flush.score)
    expect(flush.score).toBeGreaterThan(pair.score)
    expect(pair.score).toBeGreaterThan(queenHigh.score)
    expect(queenHigh.score).toBeGreaterThan(jackHigh.score)

    // Dealer qualification threshold: Queen-High+
    expect(queenHigh.dealerQualifies).toBe(true)
    expect(jackHigh.dealerQualifies).toBe(false)
    expect(queenHigh.optimalPlay).toBe(true)
    expect(jackHigh.optimalPlay).toBe(false)
  })

  it('pays Ante 1:1 and pushes Play when Dealer fails to qualify (below Queen-High)', () => {
    const res = evaluateThreeCardPokerRound({
      playerCards: [pCard('K', 'spades'), pCard('9', 'hearts'), pCard('4', 'clubs')],
      dealerCards: [pCard('J', 'diamonds'), pCard('8', 'clubs'), pCard('3', 'spades')],
      ante: 50,
      pairPlus: 0,
      sixCardBonus: 0,
      oddsMode: 'strict',
    })

    expect(res.dealerQualifies).toBe(false)
    expect(res.outcome).toBe('dealer-no-qualify')
    expect(res.ante.status).toBe('win')
    expect(res.ante.payout).toBe(100) // 1:1 profit + stake
    expect(res.play.status).toBe('push')
    expect(res.play.payout).toBe(50) // Play pushes!
    expect(res.totalReturn).toBe(150)
    expect(res.net).toBe(50)
  })

  it('pays Ante Bonus, Pair Plus (Mini Royal 50:1), and 6-Card Royal Flush (1,000:1) simultaneously', () => {
    // Player has A♠ K♠ Q♠ (Mini Royal!), Dealer has J♠ 10♠ 2♣ -> Combined 6 cards contain Royal Flush in Spades!
    const res = evaluateThreeCardPokerRound({
      playerCards: [pCard('A', 'spades'), pCard('K', 'spades'), pCard('Q', 'spades')],
      dealerCards: [pCard('J', 'spades'), pCard('10', 'spades'), pCard('2', 'clubs')],
      ante: 20,
      pairPlus: 10,
      sixCardBonus: 5,
      oddsMode: 'strict',
    })

    expect(res.playerEval.category).toBe('mini-royal')
    expect(res.dealerQualifies).toBe(false) // Dealer J-high
    expect(res.ante.payout).toBe(40) // 1:1
    expect(res.play.payout).toBe(20) // push
    expect(res.anteBonus.odds).toBe(5)
    expect(res.anteBonus.payout).toBe(100) // 5:1 on 20 Ante
    expect(res.pairPlus.odds).toBe(50)
    expect(res.pairPlus.payout).toBe(510) // 50:1 + 10 stake
    expect(res.sixCardCategory).toBe('royal-flush')
    expect(res.sixCardBonus.odds).toBe(1000)
    expect(res.sixCardBonus.payout).toBe(5005) // 1,000:1 + 5 stake
    expect(res.totalReturn).toBe(5675)
  })

  it('still pays 6-Card Bonus if player folds main hand', () => {
    const res = evaluateThreeCardPokerRound({
      playerCards: [pCard('9', 'hearts'), pCard('9', 'clubs'), pCard('2', 'spades')],
      dealerCards: [pCard('9', 'diamonds'), pCard('9', 'spades'), pCard('A', 'hearts')],
      ante: 25,
      pairPlus: 10,
      sixCardBonus: 10,
      folded: true,
      oddsMode: 'strict',
    })

    expect(res.folded).toBe(true)
    expect(res.ante.payout).toBe(0)
    expect(res.pairPlus.payout).toBe(0)
    expect(res.sixCardCategory).toBe('four-of-a-kind')
    expect(res.sixCardBonus.odds).toBe(50)
    expect(res.sixCardBonus.payout).toBe(510)
  })
})

describe('Cyber Derby Live — Odds, Win/Place/Exacta settlement & ~96.0% RTP sanity', () => {
  it('generates 6 unique cyber-steeds with valid probability simplex and 2.2x-18.5x odds range', () => {
    expect(CYBER_STEEDS).toHaveLength(6)
    const names = CYBER_STEEDS.map((s) => s.name)
    expect(names).toEqual([
      'Neon Comet',
      'Emerald Bolt',
      'Obsidian Fury',
      'Gold Sovereign',
      'Prism Nova',
      'Crimson Phantom',
    ])

    const lineup = generateDerbyLineup('test-derby-lineup', 96.0)
    expect(lineup).toHaveLength(6)
    const probSum = lineup.reduce((sum, r) => sum + r.winProb, 0)
    expect(probSum).toBeCloseTo(1.0, 5)

    const minOdds = Math.min(...lineup.map((r) => r.winOdds))
    const maxOdds = Math.max(...lineup.map((r) => r.winOdds))
    expect(minOdds).toBeGreaterThanOrEqual(2.2)
    expect(minOdds).toBeLessThanOrEqual(2.8)
    expect(maxOdds).toBeGreaterThanOrEqual(13.0)
    expect(maxOdds).toBeLessThanOrEqual(18.5)

    // Exacta odds are strictly capped at 120x
    const sorted = [...lineup].sort((a, b) => a.winProb - b.winProb)
    const longshotExacta = computeExactaOdds(sorted[0], sorted[1], 96.0)
    expect(longshotExacta).toBeLessThanOrEqual(120)
    expect(longshotExacta).toBeGreaterThan(25)
  })

  it('settles Win, Place (Top 2), and Exacta (exact 1st->2nd order) tickets accurately', () => {
    const lineup = generateDerbyLineup('test-derby-settle', 96.0)
    const outcome = simulateDerbyRaceOutcome(lineup, 'test-derby-race-1')

    expect(outcome.finishOrder).toHaveLength(6)
    expect(new Set(outcome.finishOrder).size).toBe(6)
    // Finish times strictly follow finishOrder
    for (let i = 1; i < outcome.finishOrder.length; i += 1) {
      expect(outcome.finishTimesMs[outcome.finishOrder[i]]).toBeGreaterThan(
        outcome.finishTimesMs[outcome.finishOrder[i - 1]],
      )
    }

    const [first, second, third] = outcome.finishOrder
    const firstRunner = lineup.find((r) => r.id === first)!
    const secondRunner = lineup.find((r) => r.id === second)!

    // Win ticket on 1st wins; Win ticket on 2nd loses
    const winHit = evaluateDerbyTicket({ betType: 'win', firstId: first, stake: 100 }, lineup, outcome, 'strict')
    expect(winHit.won).toBe(true)
    expect(winHit.payout).toBeCloseTo(100 * firstRunner.winOdds, 2)

    const winMiss = evaluateDerbyTicket({ betType: 'win', firstId: second, stake: 100 }, lineup, outcome, 'strict')
    expect(winMiss.won).toBe(false)
    expect(winMiss.payout).toBe(0)

    // Place ticket wins on 1st or 2nd, loses on 3rd
    const placeHit2nd = evaluateDerbyTicket({ betType: 'place', firstId: second, stake: 100 }, lineup, outcome, 'strict')
    expect(placeHit2nd.won).toBe(true)
    expect(placeHit2nd.payout).toBeCloseTo(100 * secondRunner.placeOdds, 2)

    const placeMiss3rd = evaluateDerbyTicket({ betType: 'place', firstId: third, stake: 100 }, lineup, outcome, 'strict')
    expect(placeMiss3rd.won).toBe(false)

    // Exacta wins ONLY in exact 1st -> 2nd order (reversed loses!)
    const exactaHit = evaluateDerbyTicket(
      { betType: 'exacta', firstId: first, secondId: second, stake: 10 },
      lineup,
      outcome,
      'strict',
    )
    expect(exactaHit.won).toBe(true)
    expect(exactaHit.appliedMultiplier).toBe(computeExactaOdds(firstRunner, secondRunner, 96.0))

    const exactaReversed = evaluateDerbyTicket(
      { betType: 'exacta', firstId: second, secondId: first, stake: 10 },
      lineup,
      outcome,
      'strict',
    )
    expect(exactaReversed.won).toBe(false)
    expect(exactaReversed.payout).toBe(0)
  })

  it('maintains calibrated ~96.0% Strict RTP for Win and Place markets across 3,000 simulated races', () => {
    const lineup = generateDerbyLineup('rtp-cal-lineup', 96.0)
    const RACES = 3_000
    let winWagered = 0
    let winReturned = 0
    let placeWagered = 0
    let placeReturned = 0

    for (let i = 0; i < RACES; i += 1) {
      const outcome = simulateDerbyRaceOutcome(lineup, `rtp-race-${i}`)
      // Flat 1 GC on every runner in both Win and Place to measure exact market-wide Strict RTP
      for (const runner of lineup) {
        winWagered += 1
        winReturned += evaluateDerbyTicket(
          { betType: 'win', firstId: runner.id, stake: 1 },
          lineup,
          outcome,
          'strict',
        ).payout

        placeWagered += 1
        placeReturned += evaluateDerbyTicket(
          { betType: 'place', firstId: runner.id, stake: 1 },
          lineup,
          outcome,
          'strict',
        ).payout
      }
    }

    const winRtpPct = (winReturned / winWagered) * 100
    const placeRtpPct = (placeReturned / placeWagered) * 100

    expect(winRtpPct).toBeGreaterThanOrEqual(92)
    expect(winRtpPct).toBeLessThanOrEqual(100)
    expect(placeRtpPct).toBeGreaterThanOrEqual(92)
    expect(placeRtpPct).toBeLessThanOrEqual(100)
  })
})

describe('Milestone 100 Games — Structural & Quality Guardrails', () => {
  const ROOT = resolve(process.cwd())
  const files = [
    {
      path: 'src/games/tables/BaccaratSqueezeGame.tsx',
      thumbBar: 'data-mobile-thumb-bar="baccarat-squeeze-actions"',
      hostId: 'hostId="baccarat"',
    },
    {
      path: 'src/games/tables/ThreeCardPokerGame.tsx',
      thumbBar: 'data-mobile-thumb-bar="three-card-poker-actions"',
      hostId: 'hostId="poker"',
    },
    {
      path: 'src/games/curves/CyberDerbyGame.tsx',
      thumbBar: 'data-mobile-thumb-bar="derby-live-actions"',
      hostId: 'hostId="gameshow"',
    },
  ]

  it('enforces mobile thumb-docks, valid Live2DTableHost IDs, zero flat SVG art, zero Math.random, and zero forbidden wording', () => {
    for (const spec of files) {
      const src = readFileSync(resolve(ROOT, spec.path), 'utf8')
      expect(src).toContain(spec.thumbBar)
      expect(src).toContain(spec.hostId)
      expect(src).toContain('overflow-x-clip')
      expect(src).not.toMatch(/<svg[\s>]/i)
      expect(src).not.toContain('Math.random')
      expect(src).not.toMatch(/\blocalStorage\s*\.\s*(setItem|removeItem|clear)\s*\(/)
      expect(src).not.toMatch(/\b(Practice|Simulator|Demo)\b/)
    }
  })
})
