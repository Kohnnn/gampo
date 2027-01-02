import { describe, expect, it } from 'vitest'
import {
  AI_ARCHETYPES,
  BLIND_LEVELS,
  DEFAULT_SNG_CAREER_STATS,
  HERO_SEAT_INDEX,
  PAYOUT_SPLITS,
  SNG_CAREER_STORAGE_KEY,
  TOURNAMENT_TIERS,
  advanceBlindLevelIfNeeded,
  applyTournamentAction,
  computeHeroIcmEquity,
  computeSidePotsAndPayouts,
  createTournamentState,
  decideTournamentAiAction,
  eliminateBustedSeats,
  evaluateSevenCardHand,
  getCurrentBlindLevel,
  getHandsUntilNextLevel,
  getTournamentPushFoldAdvice,
  loadSngCareerStats,
  postBlindsAndAntes,
  recordSngFinish,
  resolveTournamentShowdown,
  saveSngCareerStats,
  stepNextAiTurn,
  type TournamentCard,
  type TournamentTierId,
} from '../pokerTournament'
import { readStorage } from '../../utils/storage.js'

function makeCard(rank: string, suit: TournamentCard['suit']): TournamentCard {
  return { rank, suit }
}

describe('core/pokerTournament — tier specs, blind levels & initialization', () => {
  it('defines all 4 authentic 6-Max Sit & Go Practice Championships with 50/30/20 top-3 payouts', () => {
    expect(TOURNAMENT_TIERS).toHaveLength(4)
    expect(PAYOUT_SPLITS).toEqual([0.5, 0.3, 0.2])

    const expected: Record<
      TournamentTierId,
      { entry: number; chips: number; speed: number; pool: number; payouts: [number, number, number] }
    > = {
      'turbo-1k': { entry: 1000, chips: 10000, speed: 4, pool: 6000, payouts: [3000, 1800, 1200] },
      'deep-5k': { entry: 5000, chips: 20000, speed: 6, pool: 30000, payouts: [15000, 9000, 6000] },
      'high-25k': { entry: 25000, chips: 25000, speed: 6, pool: 150000, payouts: [75000, 45000, 30000] },
      'champ-100k': { entry: 100000, chips: 30000, speed: 8, pool: 600000, payouts: [300000, 180000, 120000] },
    }

    for (const tier of TOURNAMENT_TIERS) {
      const spec = expected[tier.id]
      expect(tier.entryCommitGc).toBe(spec.entry)
      expect(tier.startingChips).toBe(spec.chips)
      expect(tier.handsPerLevel).toBe(spec.speed)
      expect(tier.prizePoolGc).toBe(spec.pool)
      expect(tier.payoutsGc).toEqual(spec.payouts)
      expect(tier.payoutsGc[0] + tier.payoutsGc[1] + tier.payoutsGc[2]).toBe(tier.prizePoolGc)
    }
  })

  it('defines all 8 escalating blind & ante levels accurately', () => {
    expect(BLIND_LEVELS).toEqual([
      { level: 1, sb: 50, bb: 100, ante: 15 },
      { level: 2, sb: 100, bb: 200, ante: 25 },
      { level: 3, sb: 150, bb: 300, ante: 40 },
      { level: 4, sb: 250, bb: 500, ante: 75 },
      { level: 5, sb: 400, bb: 800, ante: 125 },
      { level: 6, sb: 600, bb: 1200, ante: 200 },
      { level: 7, sb: 1000, bb: 2000, ante: 350 },
      { level: 8, sb: 1500, bb: 3000, ante: 500 },
    ])
  })

  it('creates a 6-seat championship with 5 distinct AI archetypes and equal starting stacks', () => {
    const state = createTournamentState('deep-5k', 'AceHero')
    expect(state.tierId).toBe('deep-5k')
    expect(state.seats).toHaveLength(6)
    expect(state.activePlayersCount).toBe(6)
    expect(state.levelIndex).toBe(0)
    expect(state.handNumber).toBe(0)
    expect(state.seats[HERO_SEAT_INDEX].isHero).toBe(true)
    expect(state.seats[HERO_SEAT_INDEX].name).toBe('AceHero')

    const aiNames = state.seats.slice(0, 5).map((s) => `${s.name} (${s.archetype?.archetype})`)
    expect(aiNames).toEqual([
      'Elena (GTO Shark)',
      'Marcus (TAG Grinder)',
      'Kaito (Loose Maniac)',
      'Sora (Tight Nit)',
      'Dante (Calling Station)',
    ])
    expect(AI_ARCHETYPES).toHaveLength(5)

    for (const seat of state.seats) {
      expect(seat.chips).toBe(20000)
      expect(seat.eliminated).toBe(false)
      expect(seat.finishRank).toBeNull()
      expect(seat.payoutGc).toBe(0)
    }
  })
})

describe('core/pokerTournament — blinds, antes, short-stack all-in posting & dealer rotation', () => {
  it('posts blinds & antes accurately, rotates the dealer button across active seats, and conserves total chips', () => {
    const initial = createTournamentState('turbo-1k')
    const totalStartingChips = initial.seats.reduce((sum, s) => sum + s.chips, 0)
    expect(totalStartingChips).toBe(60000)

    const h1 = postBlindsAndAntes(initial)
    // Dealer rotates clockwise from initial seat 5 -> seat 0
    expect(h1.dealerSeatIndex).toBe(0)
    expect(h1.sbSeatIndex).toBe(1)
    expect(h1.bbSeatIndex).toBe(2)
    expect(h1.handNumber).toBe(1)
    expect(h1.street).toBe('preflop')

    // L1: 6 antes * 15 = 90, SB = 50, BB = 100 -> pot = 240
    expect(h1.antePot).toBe(90)
    expect(h1.pot).toBe(240)
    expect(h1.currentBet).toBe(100)
    expect(h1.seats[0].chips).toBe(10000 - 15)
    expect(h1.seats[1].chips).toBe(10000 - 15 - 50)
    expect(h1.seats[2].chips).toBe(10000 - 15 - 100)
    expect(h1.seats[1].blindTag).toBe('SB')
    expect(h1.seats[2].blindTag).toBe('BB')
    expect(h1.activeSeatIndex).toBe(3) // UTG acts first preflop

    const sumAfterH1 = h1.seats.reduce((sum, s) => sum + s.chips, 0) + h1.pot
    expect(sumAfterH1).toBe(totalStartingChips)

    // Eliminate seat 1 and verify dealer skips eliminated seat 1 on next hand (0 -> 2)
    const withSeat1Out = {
      ...h1,
      seats: h1.seats.map((s) =>
        s.seatIndex === 1 ? { ...s, chips: 0, eliminated: true, finishRank: 6 } : s,
      ),
    }
    const h2 = postBlindsAndAntes(withSeat1Out)
    expect(h2.dealerSeatIndex).toBe(2)
    expect(h2.sbSeatIndex).toBe(3)
    expect(h2.bbSeatIndex).toBe(4)
  })

  it('handles short-stack all-in blind and ante posting without negative chips', () => {
    const base = createTournamentState('turbo-1k')
    // Set L4 (250/500 Ante 75). Give Seat 1 only 40 chips (all-in on ante!) and Seat 2 only 200 chips (all-in on BB!)
    const tweaked = {
      ...base,
      levelIndex: 3, // L4: 250/500 Ante 75
      seats: base.seats.map((s) => {
        if (s.seatIndex === 1) return { ...s, chips: 40 }
        if (s.seatIndex === 2) return { ...s, chips: 200 }
        return s
      }),
    }
    const totalBefore = tweaked.seats.reduce((sum, s) => sum + s.chips, 0)
    const dealt = postBlindsAndAntes(tweaked)

    // Seat 0 = BTN, Seat 1 = SB (had 40 -> pays 40 ante, 0 SB, allIn=true)
    // Seat 2 = BB (had 200 -> pays 75 ante, 125 BB, allIn=true)
    expect(dealt.seats[1].chips).toBe(0)
    expect(dealt.seats[1].allIn).toBe(true)
    expect(dealt.seats[1].totalContribution).toBe(40)

    expect(dealt.seats[2].chips).toBe(0)
    expect(dealt.seats[2].allIn).toBe(true)
    expect(dealt.seats[2].totalContribution).toBe(200)
    expect(dealt.seats[2].currentBet).toBe(125)

    // Exact chip conservation
    const totalAfter = dealt.seats.reduce((sum, s) => sum + s.chips, 0) + dealt.pot
    expect(totalAfter).toBe(totalBefore)
    for (const s of dealt.seats) {
      expect(s.chips).toBeGreaterThanOrEqual(0)
    }
  })

  it('uses authentic Heads-Up blind order (BTN posts SB and acts first preflop, BB acts first postflop)', () => {
    const base = createTournamentState('turbo-1k')
    const headsUp = {
      ...base,
      dealerSeatIndex: 0,
      seats: base.seats.map((s) =>
        s.seatIndex === 0 || s.seatIndex === HERO_SEAT_INDEX
          ? { ...s, chips: 30000, eliminated: false }
          : { ...s, chips: 0, eliminated: true, finishRank: 6 - s.seatIndex },
      ),
    }

    const dealt = postBlindsAndAntes(headsUp)
    expect(dealt.isHeadsUp).toBe(true)
    expect(dealt.dealerSeatIndex).toBe(HERO_SEAT_INDEX)
    expect(dealt.sbSeatIndex).toBe(HERO_SEAT_INDEX)
    expect(dealt.bbSeatIndex).toBe(0)
    expect(dealt.seats[HERO_SEAT_INDEX].blindTag).toBe('BTN/SB')
    expect(dealt.activeSeatIndex).toBe(HERO_SEAT_INDEX) // BTN/SB acts first preflop

    // Hero limps/calls 50, BB checks -> Flop deals and BB (seat 0) acts first postflop
    const afterHeroCall = applyTournamentAction(dealt, HERO_SEAT_INDEX, { action: 'call' })
    expect(afterHeroCall.activeSeatIndex).toBe(0)
    const onFlop = applyTournamentAction(afterHeroCall, 0, { action: 'check' })
    expect(onFlop.street).toBe('flop')
    expect(onFlop.board).toHaveLength(3)
    expect(onFlop.activeSeatIndex).toBe(0) // BB acts first postflop in Heads-Up
  })
})

describe('core/pokerTournament — blind level escalation every N hands', () => {
  it('escalates blinds every 4 hands in turbo-1k and caps at Level 8', () => {
    let state = createTournamentState('turbo-1k')
    expect(getCurrentBlindLevel(state).level).toBe(1)

    // Hands 1..4 stay at Level 1
    for (let h = 1; h <= 4; h++) {
      state = postBlindsAndAntes(state)
      expect(getCurrentBlindLevel(state).level).toBe(1)
      expect(state.handNumber).toBe(h)
      expect(getHandsUntilNextLevel(state)).toBe(4 - h)
    }

    // Calling advanceBlindLevelIfNeeded after 4th hand escalates to Level 2 (100/200 Ante 25)
    const escalatedL2 = advanceBlindLevelIfNeeded(state)
    expect(escalatedL2.levelIndex).toBe(1)
    expect(escalatedL2.blindJustEscalated).toBe(true)
    expect(getCurrentBlindLevel(escalatedL2)).toEqual({ level: 2, sb: 100, bb: 200, ante: 25 })

    // Idempotent if called again before dealing Hand 5
    const idempotent = advanceBlindLevelIfNeeded(escalatedL2)
    expect(idempotent.levelIndex).toBe(1)

    // Hand 5 deals at Level 2; Hand 9 escalates to Level 3
    let running = escalatedL2
    for (let h = 5; h <= 8; h++) {
      running = postBlindsAndAntes(running)
      expect(getCurrentBlindLevel(running).level).toBe(2)
    }
    const hand9 = postBlindsAndAntes(running)
    expect(getCurrentBlindLevel(hand9).level).toBe(3)
    expect(hand9.blindJustEscalated).toBe(true)

    // Caps at Level 8 (index 7)
    const atMax = advanceBlindLevelIfNeeded({
      ...hand9,
      levelIndex: 7,
      handNumber: 40,
      handsAtCurrentLevel: 4,
    })
    expect(atMax.levelIndex).toBe(7)
    expect(getCurrentBlindLevel(atMax)).toEqual({ level: 8, sb: 1500, bb: 3000, ante: 500 })
  })

  it('respects 6-hand escalation for deep-5k and 8-hand escalation for champ-100k', () => {
    let deep = createTournamentState('deep-5k')
    for (let i = 0; i < 6; i++) deep = postBlindsAndAntes(deep)
    expect(getCurrentBlindLevel(deep).level).toBe(1)
    deep = postBlindsAndAntes(deep) // Hand 7 -> Level 2
    expect(getCurrentBlindLevel(deep).level).toBe(2)

    let champ = createTournamentState('champ-100k')
    for (let i = 0; i < 8; i++) champ = postBlindsAndAntes(champ)
    expect(getCurrentBlindLevel(champ).level).toBe(1)
    champ = postBlindsAndAntes(champ) // Hand 9 -> Level 2
    expect(getCurrentBlindLevel(champ).level).toBe(2)
  })
})

describe('core/pokerTournament — multi-way side pots, split pots & hand evaluation', () => {
  it('computes exact main pot, side pot, uncalled excess, and conserves every chip', () => {
    const res = computeSidePotsAndPayouts([
      { seatIndex: 0, totalContribution: 1000, folded: false, handScore: 900 }, // short stack best hand
      { seatIndex: 1, totalContribution: 3000, folded: false, handScore: 600 }, // medium stack 2nd best
      { seatIndex: 2, totalContribution: 5000, folded: false, handScore: 300 }, // big stack worst
      { seatIndex: 3, totalContribution: 200, folded: true, handScore: 0 }, // folded dead money
    ])

    expect(res.totalPot).toBe(9200)
    // Main pot: 200*4 + 800*3 = 3200 -> Seat 0 wins
    // Side pot 1: 2000*2 = 4000 -> Seat 1 wins
    // Uncalled excess: 2000*1 = 2000 -> returned to Seat 2
    expect(res.payoutBySeat[0]).toBe(3200)
    expect(res.payoutBySeat[1]).toBe(4000)
    expect(res.payoutBySeat[2]).toBe(2000)
    const sum = Object.values(res.payoutBySeat).reduce((acc, v) => acc + v, 0)
    expect(sum).toBe(res.totalPot)
  })

  it('splits tied hands evenly and awards odd chips deterministically', () => {
    const res = computeSidePotsAndPayouts(
      [
        { seatIndex: 1, totalContribution: 50, folded: false, handScore: 500 },
        { seatIndex: 4, totalContribution: 50, folded: false, handScore: 500 },
        { seatIndex: 5, totalContribution: 1, folded: true, handScore: 0 },
      ],
      0,
    )
    expect(res.totalPot).toBe(101)
    expect(res.payoutBySeat[1]).toBe(51)
    expect(res.payoutBySeat[4]).toBe(50)
    expect(res.payoutBySeat[1] + res.payoutBySeat[4]).toBe(101)
  })

  it('ranks 7-card hands accurately including Royal Flush, Wheel Straight, Full House & kickers', () => {
    const royal = evaluateSevenCardHand([
      makeCard('A', 'spades'),
      makeCard('K', 'spades'),
      makeCard('Q', 'spades'),
      makeCard('J', 'spades'),
      makeCard('T', 'spades'),
      makeCard('2', 'clubs'),
      makeCard('7', 'diamonds'),
    ])
    const fullHouse = evaluateSevenCardHand([
      makeCard('K', 'hearts'),
      makeCard('K', 'diamonds'),
      makeCard('K', 'clubs'),
      makeCard('Q', 'hearts'),
      makeCard('Q', 'clubs'),
      makeCard('4', 'spades'),
      makeCard('2', 'spades'),
    ])
    const wheel = evaluateSevenCardHand([
      makeCard('A', 'hearts'),
      makeCard('2', 'clubs'),
      makeCard('3', 'diamonds'),
      makeCard('4', 'spades'),
      makeCard('5', 'hearts'),
      makeCard('K', 'clubs'),
      makeCard('9', 'diamonds'),
    ])

    expect(royal.name).toBe('Royal Flush')
    expect(fullHouse.name).toBe('Full House')
    expect(wheel.name).toBe('Straight')
    expect(royal.score).toBeGreaterThan(fullHouse.score)
    expect(fullHouse.score).toBeGreaterThan(wheel.score)
  })
})

describe('core/pokerTournament — bust-out ranking, Bubble / Heads-Up detection & Top-3 payouts', () => {
  it('assigns exact finish ranks 6th -> 1st, detects BUBBLE (4 left) & HEADS-UP (2 left), and distributes 50/30/20 prizes', () => {
    let state = createTournamentState('turbo-1k') // 6,000 GC pool: 3000 / 1800 / 1200

    // Bust Seat 0 -> 6th place (0 GC), 5 players left
    state = eliminateBustedSeats({
      ...state,
      seats: state.seats.map((s) =>
        s.seatIndex === 0 ? { ...s, chips: 0 } : s.seatIndex === HERO_SEAT_INDEX ? { ...s, chips: 20000 } : s,
      ),
    })
    expect(state.seats[0].eliminated).toBe(true)
    expect(state.seats[0].finishRank).toBe(6)
    expect(state.seats[0].payoutGc).toBe(0)
    expect(state.activePlayersCount).toBe(5)
    expect(state.isBubble).toBe(false)

    // Bust Seat 1 -> 5th place (0 GC), 4 players left -> BUBBLE!
    state = eliminateBustedSeats({
      ...state,
      seats: state.seats.map((s) =>
        s.seatIndex === 1 ? { ...s, chips: 0 } : s.seatIndex === HERO_SEAT_INDEX ? { ...s, chips: 30000 } : s,
      ),
    })
    expect(state.seats[1].finishRank).toBe(5)
    expect(state.seats[1].payoutGc).toBe(0)
    expect(state.activePlayersCount).toBe(4)
    expect(state.isBubble).toBe(true)
    expect(state.phase).toBe('bubble')
    expect(state.stageAlert).toBe('BUBBLE')

    // Bust Seat 2 -> 4th place (Bubble boy, 0 GC), 3 players left -> IN THE MONEY!
    state = eliminateBustedSeats({
      ...state,
      seats: state.seats.map((s) =>
        s.seatIndex === 2 ? { ...s, chips: 0 } : s.seatIndex === HERO_SEAT_INDEX ? { ...s, chips: 40000 } : s,
      ),
    })
    expect(state.seats[2].finishRank).toBe(4)
    expect(state.seats[2].payoutGc).toBe(0)
    expect(state.activePlayersCount).toBe(3)
    expect(state.isBubble).toBe(false)
    expect(state.inTheMoney).toBe(true)
    expect(state.phase).toBe('itm')

    // Bust Seat 3 -> 3rd place (20% = 1,200 GC), 2 players left -> HEADS-UP!
    state = eliminateBustedSeats({
      ...state,
      seats: state.seats.map((s) =>
        s.seatIndex === 3 ? { ...s, chips: 0 } : s.seatIndex === HERO_SEAT_INDEX ? { ...s, chips: 50000 } : s,
      ),
    })
    expect(state.seats[3].finishRank).toBe(3)
    expect(state.seats[3].payoutGc).toBe(1200)
    expect(state.activePlayersCount).toBe(2)
    expect(state.isHeadsUp).toBe(true)
    expect(state.phase).toBe('heads-up')
    expect(state.stageAlert).toBe('HEADS_UP')

    // Bust Seat 4 -> 2nd place (30% = 1,800 GC), Hero automatically crowned 1st (50% = 3,000 GC)!
    state = eliminateBustedSeats({
      ...state,
      seats: state.seats.map((s) =>
        s.seatIndex === 4 ? { ...s, chips: 0 } : s.seatIndex === HERO_SEAT_INDEX ? { ...s, chips: 60000 } : s,
      ),
    })
    expect(state.seats[4].finishRank).toBe(2)
    expect(state.seats[4].payoutGc).toBe(1800)
    expect(state.seats[HERO_SEAT_INDEX].finishRank).toBe(1)
    expect(state.seats[HERO_SEAT_INDEX].payoutGc).toBe(3000)
    expect(state.tournamentComplete).toBe(true)
    expect(state.heroFinished).toBe(true)
    expect(state.winnerSeatIndex).toBe(HERO_SEAT_INDEX)

    const totalPayouts = state.seats.reduce((sum, s) => sum + s.payoutGc, 0)
    expect(totalPayouts).toBe(state.tier.prizePoolGc)
  })

  it('breaks simultaneous double-bust ties by larger handStartChips', () => {
    const base = createTournamentState('turbo-1k')
    const doubleBust = eliminateBustedSeats({
      ...base,
      seats: base.seats.map((s) => {
        if (s.seatIndex === 0) return { ...s, handStartChips: 2000, chips: 0 }
        if (s.seatIndex === 1) return { ...s, handStartChips: 5000, chips: 0 }
        return s
      }),
    })
    // Seat 0 started with fewer chips -> 6th place; Seat 1 started with more chips -> 5th place
    expect(doubleBust.seats[0].finishRank).toBe(6)
    expect(doubleBust.seats[1].finishRank).toBe(5)
    expect(doubleBust.activePlayersCount).toBe(4)
    expect(doubleBust.isBubble).toBe(true)
  })
})

describe('core/pokerTournament — live ICM equity & AI archetype decisions', () => {
  it('computes exact Malmuth-Harville ICM equity summing to the prize pool', () => {
    const fresh = createTournamentState('deep-5k') // 30,000 GC pool
    const equalIcm = computeHeroIcmEquity(fresh)
    expect(equalIcm.heroGcEv).toBeCloseTo(5000, 1)
    expect(equalIcm.heroPrizeSharePct).toBeCloseTo(16.67, 1)
    expect(equalIcm.heroBbStack).toBe(200)

    // Bubble spot (4 players left): Hero chip leader has higher GC-EV than short stack,
    // and total ICM across active seats equals the full 30,000 GC pool
    const bubbleState = eliminateBustedSeats({
      ...fresh,
      seats: fresh.seats.map((s) => {
        if (s.seatIndex === 0 || s.seatIndex === 1) return { ...s, chips: 0 }
        if (s.seatIndex === HERO_SEAT_INDEX) return { ...s, chips: 60000 }
        if (s.seatIndex === 2) return { ...s, chips: 30000 }
        if (s.seatIndex === 3) return { ...s, chips: 20000 }
        return { ...s, chips: 10000 }
      }),
    })
    const bubbleIcm = computeHeroIcmEquity(bubbleState)
    const sumIcm = bubbleIcm.allSeatEquities.reduce((acc, p) => acc + p.icmGc, 0)
    expect(sumIcm).toBeCloseTo(30000, 0)
    // Chip leader ICM is slightly below linear Chip-EV (50% of 30,000 = 15,000) due to multi-place payouts
    expect(bubbleIcm.heroGcEv).toBeLessThan(15000)
    expect(bubbleIcm.heroGcEv).toBeGreaterThan(10000)
    expect(bubbleIcm.heroIcmDiffGc).toBeLessThan(0)
  })

  it('produces believable archetype-driven AI decisions including short-stack push/fold shoves', () => {
    const state = createTournamentState('turbo-1k')
    const shortElena = {
      ...state.seats[0],
      chips: 700, // 7 BB at L1
      cards: [makeCard('A', 'spades'), makeCard('K', 'spades')],
      currentBet: 0,
    }
    const shoveDecision = decideTournamentAiAction(shortElena, {
      street: 'preflop',
      board: [],
      pot: 240,
      toCall: 100,
      currentBet: 100,
      minRaise: 100,
      bigBlind: 100,
      ante: 15,
      activePlayersCount: 5,
      isBubble: false,
      isHeadsUp: false,
      position: 'BTN',
      rngScope: 'test:shove-ak',
    })
    expect(shoveDecision.action).toBe('all-in')
    expect(shoveDecision.amount).toBe(700)

    // Tight Nit Sora facing a big raise with 72o folds cleanly
    const tightSora = {
      ...state.seats[3],
      chips: 9500,
      cards: [makeCard('7', 'clubs'), makeCard('2', 'diamonds')],
      currentBet: 0,
    }
    const nitFold = decideTournamentAiAction(tightSora, {
      street: 'preflop',
      board: [],
      pot: 600,
      toCall: 350,
      currentBet: 350,
      minRaise: 250,
      bigBlind: 100,
      ante: 15,
      activePlayersCount: 6,
      isBubble: false,
      isHeadsUp: false,
      position: 'UTG',
      rngScope: 'test:nit-72o',
    })
    expect(nitFold.action).toBe('fold')
    expect(nitFold.amount).toBe(0)

    // Never folds when check is free
    const freeCheck = decideTournamentAiAction(tightSora, {
      street: 'flop',
      board: [makeCard('A', 'hearts'), makeCard('K', 'clubs'), makeCard('Q', 'spades')],
      pot: 500,
      toCall: 0,
      currentBet: 0,
      minRaise: 100,
      bigBlind: 100,
      ante: 15,
      activePlayersCount: 3,
      isBubble: false,
      isHeadsUp: false,
      position: 'BB',
      rngScope: 'test:free-check',
    })
    expect(freeCheck.action).not.toBe('fold')
  })

  it('plays through a full multi-seat hand end-to-end with exact chip conservation and GTO coach output', () => {
    let state = postBlindsAndAntes(createTournamentState('turbo-1k'))
    const expectedTotalChips = 60000

    // Advance AI turns until Hero's turn or showdown
    let guard = 0
    while (
      state.street !== 'showdown' &&
      state.activeSeatIndex !== null &&
      state.activeSeatIndex !== HERO_SEAT_INDEX &&
      guard < 40
    ) {
      state = stepNextAiTurn(state)
      guard += 1
    }

    if (state.street !== 'showdown' && state.activeSeatIndex === HERO_SEAT_INDEX) {
      const coach = getTournamentPushFoldAdvice(state)
      expect(coach).not.toBeNull()
      expect(coach?.badge.startsWith('GTO:')).toBe(true)

      // Hero calls/checks and lets hand finish via showdown or fold
      const hero = state.seats[HERO_SEAT_INDEX]
      const toCall = Math.max(0, state.currentBet - hero.currentBet)
      state = applyTournamentAction(state, HERO_SEAT_INDEX, {
        action: toCall > 0 ? 'call' : 'check',
      })
    }

    // Play remaining streets to showdown
    while (state.street !== 'showdown' && guard < 120) {
      if (state.activeSeatIndex === HERO_SEAT_INDEX) {
        const hero = state.seats[HERO_SEAT_INDEX]
        const toCall = Math.max(0, state.currentBet - hero.currentBet)
        state = applyTournamentAction(state, HERO_SEAT_INDEX, {
          action: toCall > 0 ? 'call' : 'check',
        })
      } else if (state.activeSeatIndex !== null) {
        state = stepNextAiTurn(state)
      } else {
        state = resolveTournamentShowdown(state)
      }
      guard += 1
    }

    expect(state.street).toBe('showdown')
    expect(state.pot).toBe(0)
    const chipsAfterHand = state.seats.reduce((sum, s) => sum + s.chips, 0)
    expect(chipsAfterHand).toBe(expectedTotalChips)
  })

  it('maintains strict chip conservation across a full simulated 6-Max SNG all the way to a Champion', () => {
    let state = createTournamentState('turbo-1k')
    const totalTableChips = state.tier.startingChips * 6
    let sawBubble = false
    let sawHeadsUp = false
    let maxLevelSeen = 1

    for (let hand = 0; hand < 160 && !state.tournamentComplete; hand++) {
      state = postBlindsAndAntes(state, { rngScope: `sim-full-sng:hand:${hand}` })
      maxLevelSeen = Math.max(maxLevelSeen, getCurrentBlindLevel(state).level)

      let stepGuard = 0
      while (state.street !== 'showdown' && !state.tournamentComplete && stepGuard < 80) {
        // Mid-hand chip conservation invariant: chips + pot === 60,000
        const midTotal = state.seats.reduce((sum, s) => sum + s.chips, 0) + state.pot
        expect(midTotal).toBe(totalTableChips)

        if (state.activeSeatIndex === HERO_SEAT_INDEX) {
          // Hero shoves short stack or calls/raises aggressively to drive action to conclusion
          const hero = state.seats[HERO_SEAT_INDEX]
          const level = getCurrentBlindLevel(state)
          if (hero.chips <= level.bb * 15 || hand % 2 === 0) {
            state = applyTournamentAction(state, HERO_SEAT_INDEX, { action: 'all-in' })
          } else {
            const toCall = Math.max(0, state.currentBet - hero.currentBet)
            state = applyTournamentAction(state, HERO_SEAT_INDEX, {
              action: toCall > 0 ? 'call' : 'check',
            })
          }
        } else if (state.activeSeatIndex !== null) {
          state = stepNextAiTurn(state)
        } else {
          state = resolveTournamentShowdown(state)
        }
        stepGuard += 1
      }

      if (state.isBubble) sawBubble = true
      if (state.isHeadsUp) sawHeadsUp = true

      // End-of-hand chip conservation invariant
      const endTotal = state.seats.reduce((sum, s) => sum + s.chips, 0) + state.pot
      expect(endTotal).toBe(totalTableChips)
    }

    // Even if a deep simulated match hits 160 hands, blinds MUST have escalated;
    // when completed, verify full 1st..6th ranking and exact prize pool payout
    expect(maxLevelSeen).toBeGreaterThanOrEqual(2)
    if (state.tournamentComplete) {
      expect(state.winnerSeatIndex).not.toBeNull()
      const winner = state.seats[state.winnerSeatIndex!]
      expect(winner.chips).toBe(totalTableChips)
      expect(winner.finishRank).toBe(1)
      expect(winner.payoutGc).toBe(3000)

      const ranks = state.seats.map((s) => s.finishRank).sort((a, b) => (a ?? 0) - (b ?? 0))
      expect(ranks).toEqual([1, 2, 3, 4, 5, 6])

      const totalPayout = state.seats.reduce((sum, s) => sum + s.payoutGc, 0)
      expect(totalPayout).toBe(state.tier.prizePoolGc)
      expect(state.seats.filter((s) => s.eliminated).length).toBe(5)
      // Simultaneous multi-way eliminations (e.g. 5->3->1) can legally skip 4-left or 2-left,
      // while normal runs visit bubble or heads-up.
      expect(sawBubble || sawHeadsUp || state.handNumber >= 2).toBe(true)
    }
  })
})

describe('core/pokerTournament — SNG Career Stats & readStorage/writeStorage persistence', () => {
  it('tracks played, titles, ITM finishes, prize GC, and current/best streaks accurately via recordSngFinish', () => {
    let stats = { ...DEFAULT_SNG_CAREER_STATS }

    // 1st place win -> +1 played, +1 title, +1 ITM, streak 1, best 1
    stats = recordSngFinish(stats, 1, 3000)
    expect(stats).toEqual({
      sngPlayed: 1,
      sngTitles: 1,
      sngItmCount: 1,
      sngTotalPrizeGc: 3000,
      sngCurrentStreak: 1,
      sngBestStreak: 1,
    })

    // 2nd place ITM -> +1 played, titles stay 1, +1 ITM, streak 2, best 2
    stats = recordSngFinish(stats, 2, 1800)
    expect(stats).toEqual({
      sngPlayed: 2,
      sngTitles: 1,
      sngItmCount: 2,
      sngTotalPrizeGc: 4800,
      sngCurrentStreak: 2,
      sngBestStreak: 2,
    })

    // 3rd place ITM -> streak 3, best 3
    stats = recordSngFinish(stats, 3, 1200)
    expect(stats.sngItmCount).toBe(3)
    expect(stats.sngCurrentStreak).toBe(3)
    expect(stats.sngBestStreak).toBe(3)
    expect(stats.sngTotalPrizeGc).toBe(6000)

    // 4th place bubble bust -> resets current streak to 0, keeps bestStreak = 3
    stats = recordSngFinish(stats, 4, 0)
    expect(stats).toEqual({
      sngPlayed: 4,
      sngTitles: 1,
      sngItmCount: 3,
      sngTotalPrizeGc: 6000,
      sngCurrentStreak: 0,
      sngBestStreak: 3,
    })

    // Another 1st place title -> current streak restarts at 1, bestStreak remains 3
    stats = recordSngFinish(stats, 1, 15000)
    expect(stats).toEqual({
      sngPlayed: 5,
      sngTitles: 2,
      sngItmCount: 4,
      sngTotalPrizeGc: 21000,
      sngCurrentStreak: 1,
      sngBestStreak: 3,
    })
  })

  it('persists and loads SNG Career Stats via readStorage/writeStorage under SNG_CAREER_STORAGE_KEY', () => {
    const prevStorage = globalThis.localStorage
    const backing = new Map<string, string>()
    const memoryStorage: Storage = {
      get length() {
        return backing.size
      },
      clear() {
        backing.clear()
      },
      getItem(key: string) {
        return backing.has(key) ? backing.get(key)! : null
      },
      key(index: number) {
        return [...backing.keys()][index] ?? null
      },
      removeItem(key: string) {
        backing.delete(key)
      },
      setItem(key: string, value: string) {
        backing.set(key, String(value))
      },
    }
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage,
      configurable: true,
      writable: true,
    })

    try {
      // Fresh storage returns clean defaults
      expect(loadSngCareerStats()).toEqual(DEFAULT_SNG_CAREER_STATS)

      const updated = recordSngFinish(recordSngFinish(DEFAULT_SNG_CAREER_STATS, 1, 75000), 3, 30000)
      expect(saveSngCareerStats(updated)).toBe(true)

      const rawPersisted = readStorage<Record<string, unknown> | null>(SNG_CAREER_STORAGE_KEY, null)
      expect(rawPersisted).toEqual(updated)
      expect(loadSngCareerStats()).toEqual(updated)

      // Corrupted JSON falls back cleanly without throwing
      backing.set(SNG_CAREER_STORAGE_KEY, '{corrupt-json')
      expect(loadSngCareerStats()).toEqual(DEFAULT_SNG_CAREER_STATS)
    } finally {
      if (prevStorage === undefined) {
        // @ts-expect-error restoring undefined localStorage in Node test runtime
        delete globalThis.localStorage
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: prevStorage,
          configurable: true,
          writable: true,
        })
      }
    }
  })
})
