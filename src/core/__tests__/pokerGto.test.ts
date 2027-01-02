import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ALL_169_HANDS,
  buildRangeMatrix,
  calculateIcm,
  computeEquityVsRange,
  canonicalizeHand,
  classifyBoardTexture,
  estimateMonteCarloEquity,
  generateTrainingSpot,
  getAvailableScenarios,
  getGtoAdvice,
  gradeDecision,
  gradeTrainingAnswer,
  gridCellForHand,
  handCodeAt,
  lookupPostflopNode,
  lookupPreflopFrequencies,
  solvePostflopSpot,
  summarizeSessionGrades,
  type HandHistoryRecord,
  type PostflopDataset,
  type PreflopDataset,
} from '../pokerGto'

const preflopDisk: PreflopDataset = JSON.parse(
  readFileSync(resolve(process.cwd(), 'public/data/poker/preflop.json'), 'utf8'),
)
const postflopDisk: PostflopDataset = JSON.parse(
  readFileSync(resolve(process.cwd(), 'public/data/poker/postflop.json'), 'utf8'),
)

describe('core/pokerGto — canonical hand notation & 13x13 grid', () => {
  it('canonicalizes pairs, suited, offsuit, reversed order, and object inputs', () => {
    expect(canonicalizeHand('As', 'Ah')).toBe('AA')
    expect(canonicalizeHand('As', 'Ks')).toBe('AKs')
    expect(canonicalizeHand('Ks', 'As')).toBe('AKs')
    expect(canonicalizeHand('Kh', 'Ad')).toBe('AKo')
    expect(canonicalizeHand('Jd', 'Qc')).toBe('QJo')
    expect(canonicalizeHand({ rank: '10', suit: 'spades' }, { rank: '10', suit: 'hearts' })).toBe('TT')
    expect(canonicalizeHand({ rank: '9', suit: 'clubs' }, { rank: 'T', suit: 'clubs' })).toBe('T9s')
    expect(canonicalizeHand('invalid', 'As')).toBeNull()
  })

  it('builds a valid 169-hand 13x13 matrix with consistent coordinates', () => {
    expect(ALL_169_HANDS).toHaveLength(169)
    expect(new Set(ALL_169_HANDS).size).toBe(169)
    expect(handCodeAt(0, 0)).toBe('AA')
    expect(handCodeAt(0, 1)).toBe('AKs')
    expect(handCodeAt(1, 0)).toBe('AKo')
    expect(handCodeAt(12, 12)).toBe('22')

    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 13; c++) {
        const code = handCodeAt(r, c)
        expect(gridCellForHand(code)).toEqual({ row: r, col: c })
      }
    }
  })
})

describe('core/pokerGto — board texture classification', () => {
  it('classifies monotone, paired high, dry high-card, wet connected, and rainbow low boards', () => {
    const mono = classifyBoardTexture(['Th', '8h', '5h'])
    expect(mono?.suit).toBe('monotone')
    expect(mono?.wetness).toBe('wet')
    expect(mono?.bucketKey).toBe('mono-mid')

    const pairedHigh = classifyBoardTexture(['Ks', 'Kd', '4c'])
    expect(pairedHigh?.paired).toBe(true)
    expect(pairedHigh?.rankBucket).toBe('high')
    expect(pairedHigh?.bucketKey).toBe('rainbow-paired-high')

    const dryHigh = classifyBoardTexture(['As', '7d', '2c'])
    expect(dryHigh?.suit).toBe('rainbow')
    expect(dryHigh?.paired).toBe(false)
    expect(dryHigh?.connected).toBe(false)
    expect(dryHigh?.wetness).toBe('dry')
    expect(dryHigh?.bucketKey).toBe('rainbow-high')

    const wetConn = classifyBoardTexture(['7c', '6c', '4d'])
    expect(wetConn?.suit).toBe('two-tone')
    expect(wetConn?.connected).toBe(true)
    expect(wetConn?.wetness).toBe('wet')
    expect(wetConn?.bucketKey).toBe('two-tone-low-conn')

    const rainbowLow = classifyBoardTexture(['7s', '4d', '2c'])
    expect(rainbowLow?.suit).toBe('rainbow')
    expect(rainbowLow?.rankBucket).toBe('low')
    expect(rainbowLow?.wetness).toBe('dry')
    expect(rainbowLow?.bucketKey).toBe('rainbow-low')
  })

  it('maps every example board in public/data/poker/postflop.json to its texture key', () => {
    for (const [textureKey, meta] of Object.entries(postflopDisk.textures)) {
      for (const boardStr of meta.exampleBoards ?? []) {
        const cards = boardStr.split(/\s+/)
        const classified = classifyBoardTexture(cards)
        expect(classified?.bucketKey, `Board "${boardStr}"`).toBe(textureKey)
      }
    }
  })
})

describe('core/pokerGto — disk JSON preflop & postflop lookups', () => {
  it('looks up real preflop ranges and builds 169-cell matrices', () => {
    const utgAA = lookupPreflopFrequencies('AA', 'UTG', 'rfi', preflopDisk, 'balanced')
    expect(utgAA.frequencies.raise).toBe(1)
    expect(utgAA.frequencies.fold).toBe(0)

    const utg72o = lookupPreflopFrequencies('72o', 'UTG', 'rfi', preflopDisk, 'balanced')
    expect(utg72o.frequencies.fold).toBe(1)
    expect(utg72o.frequencies.raise).toBe(0)

    const bbDefend = lookupPreflopFrequencies('A5s', 'BB', 'vs-btn-open', preflopDisk, 'balanced')
    expect(bbDefend.frequencies.raise).toBeCloseTo(0.6, 2)
    expect(bbDefend.frequencies.call).toBeCloseTo(0.4, 2)

    expect(getAvailableScenarios(preflopDisk, 'BTN')).toEqual(['rfi', 'vs-bb-3bet'])
    expect(getAvailableScenarios(preflopDisk, 'BB')).toContain('vs-btn-open')

    const matrix = buildRangeMatrix(preflopDisk, 'BTN', 'rfi', 'balanced')
    expect(matrix.cells).toHaveLength(169)
    expect(matrix.summary.vpipPct).toBeGreaterThan(35)
    expect(matrix.summary.vpipPct).toBeLessThan(65)
  })

  it('looks up real postflop texture nodes across matchups and streets', () => {
    const btnFlop = lookupPostflopNode(['As', '7d', '2c'], 'flop', 'BTN-vs-BB', postflopDisk)
    expect(btnFlop).not.toBeNull()
    expect(btnFlop?.texture.bucketKey).toBe('rainbow-high')
    expect(btnFlop?.usedFallback).toBe(false)
    expect(btnFlop?.node.sizings.some((s) => s.size === '33%')).toBe(true)

    const btnTurn = lookupPostflopNode(['As', '7d', '2c', '9h'], 'turn', 'BTN-vs-BB', postflopDisk)
    expect(btnTurn).not.toBeNull()
    expect(btnTurn?.node.sizings.length).toBeGreaterThan(0)
  })
})

describe('core/pokerGto — exploit mode frequency shifts', () => {
  it('shifts preflop frequencies appropriately across balanced, overfold, station, and maniac', () => {
    const hand = 'T9s'
    const balanced = lookupPreflopFrequencies(hand, 'UTG', 'rfi', preflopDisk, 'balanced').frequencies
    const overfold = lookupPreflopFrequencies(hand, 'UTG', 'rfi', preflopDisk, 'overfold').frequencies
    const station = lookupPreflopFrequencies(hand, 'UTG', 'rfi', preflopDisk, 'station').frequencies
    const maniac = lookupPreflopFrequencies(hand, 'UTG', 'rfi', preflopDisk, 'maniac').frequencies

    expect(overfold.raise).toBeGreaterThan(balanced.raise)
    expect(station.raise).toBeLessThan(balanced.raise)
    expect(maniac.call).toBeGreaterThan(balanced.call)
  })

  it('shifts postflop c-bet and trapping frequencies across exploit modes', () => {
    const baseInput = {
      hero: ['Kh', 'Qh'],
      board: ['As', '7d', '2c'],
      street: 'flop' as const,
      position: 'BTN' as const,
      pot: 100,
      toCall: 0,
      effectiveStack: 400,
      bigBlind: 10,
      opponents: 1,
      seed: 'exploit-test-flop',
      samples: 250,
    }
    const datasets = { preflop: preflopDisk, postflop: postflopDisk }
    const balanced = getGtoAdvice({ ...baseInput, exploitMode: 'balanced' }, datasets)
    const overfold = getGtoAdvice({ ...baseInput, exploitMode: 'overfold' }, datasets)
    const station = getGtoAdvice({ ...baseInput, exploitMode: 'station' }, datasets)
    const maniac = getGtoAdvice({ ...baseInput, exploitMode: 'maniac' }, datasets)

    expect(overfold.frequencies.raise).toBeGreaterThan(balanced.frequencies.raise)
    expect(station.frequencies.raise).toBeLessThan(balanced.frequencies.raise)
    expect(maniac.frequencies.call).toBeGreaterThan(balanced.frequencies.call)
    expect(overfold.exploitNote).toContain('overfold')
  })
})

describe('core/pokerGto — deterministic seeded Monte Carlo equity', () => {
  it('rates AA far above 72o preflop and is bit-identical across identical seeds', () => {
    const aa1 = estimateMonteCarloEquity({
      hero: ['As', 'Ah'],
      board: [],
      opponents: 1,
      samples: 300,
      seed: 'fixed-seed-aa',
    })
    const aa2 = estimateMonteCarloEquity({
      hero: ['As', 'Ah'],
      board: [],
      opponents: 1,
      samples: 300,
      seed: 'fixed-seed-aa',
    })
    const sevenTwo = estimateMonteCarloEquity({
      hero: ['7c', '2d'],
      board: [],
      opponents: 1,
      samples: 300,
      seed: 'fixed-seed-72o',
    })

    expect(aa1).toEqual(aa2)
    expect(aa1.equity).toBeGreaterThan(0.78)
    expect(sevenTwo.equity).toBeLessThan(0.45)
    expect(aa1.equity).toBeGreaterThan(sevenTwo.equity + 0.35)
  })
})

describe('core/pokerGto — decision grader & session summary', () => {
  it('grades Optimal vs Blunder accurately and flags folding when check is free', () => {
    const advice = getGtoAdvice(
      {
        hero: ['As', 'Ad'],
        board: [],
        street: 'preflop',
        position: 'BTN',
        pot: 35,
        toCall: 10,
        effectiveStack: 500,
        bigBlind: 10,
        opponents: 2,
        exploitMode: 'balanced',
        seed: 'grade-aa',
      },
      { preflop: preflopDisk, postflop: postflopDisk },
    )

    const optimal = gradeDecision('raise', advice, 3.5, 10)
    expect(optimal.grade).toBe('Optimal')
    expect(optimal.evLossBb).toBe(0)
    expect(optimal.accuracyScore).toBe(100)

    const blunder = gradeDecision('fold', advice, 3.5, 10)
    expect(blunder.grade).toBe('Blunder')
    expect(blunder.evLossBb).toBeGreaterThan(0)
    expect(blunder.accuracyScore).toBeLessThan(30)

    // Folding when checking is free is always a Blunder
    const freeCheckAdvice = getGtoAdvice(
      {
        hero: ['7c', '2d'],
        board: ['As', 'Kd', '9h'],
        street: 'flop',
        position: 'BTN',
        pot: 60,
        toCall: 0,
        effectiveStack: 400,
        bigBlind: 10,
        opponents: 1,
        exploitMode: 'balanced',
        seed: 'grade-free-check',
      },
      { preflop: preflopDisk, postflop: postflopDisk },
    )
    expect(gradeDecision('fold', freeCheckAdvice, 6, 0).grade).toBe('Blunder')

    const mockHistory: HandHistoryRecord[] = [
      {
        id: 'h1',
        handNumber: 1,
        timestamp: 1000,
        heroCards: ['As', 'Ad'],
        heroHandCode: 'AA',
        position: 'BTN',
        exploitMode: 'balanced',
        finalBoard: [],
        pot: 35,
        heroNet: 25,
        outcome: 'win',
        averageAccuracy: 55,
        totalEvLossBb: blunder.evLossBb,
        decisions: [
          {
            street: 'preflop',
            action: 'raise',
            grade: optimal.grade,
            evLossBb: optimal.evLossBb,
            accuracyScore: optimal.accuracyScore,
            recommendedAction: 'raise',
            frequencies: advice.frequencies,
            sizingAdvice: advice.sizingAdvice,
            rationale: advice.rationale,
            equityPct: 80,
            potOddsPct: 22.2,
            pot: 35,
            toCall: 10,
            boardCodes: [],
            timestamp: 1000,
          },
          {
            street: 'flop',
            action: 'fold',
            grade: blunder.grade,
            evLossBb: blunder.evLossBb,
            accuracyScore: blunder.accuracyScore,
            recommendedAction: 'raise',
            frequencies: advice.frequencies,
            sizingAdvice: advice.sizingAdvice,
            rationale: advice.rationale,
            equityPct: 80,
            potOddsPct: 22.2,
            pot: 35,
            toCall: 10,
            boardCodes: [],
            timestamp: 1001,
          },
        ],
      },
    ]

    const summary = summarizeSessionGrades(mockHistory)
    expect(summary.totalDecisions).toBe(2)
    expect(summary.counts.Optimal).toBe(1)
    expect(summary.counts.Blunder).toBe(1)
    expect(summary.totalEvLossBb).toBeCloseTo(blunder.evLossBb, 2)
  })
})

describe('core/pokerGto — Malmuth-Harville ICM calculator', () => {
  it('gives equal equity for equal stacks and sums equities to total payouts', () => {
    const equal = calculateIcm([1000, 1000, 1000, 1000], [500, 300, 200])
    expect(equal.totalChips).toBe(4000)
    expect(equal.totalPrizePool).toBe(1000)
    for (const p of equal.players) {
      expect(p.icmEquity).toBeCloseTo(250, 2)
      expect(p.icmPct).toBeCloseTo(25, 2)
      expect(p.icmDiff).toBeCloseTo(0, 2)
    }

    const uneven = calculateIcm([5000, 2500, 1500, 1000], [500, 300, 200])
    const equitySum = uneven.players.reduce((sum, p) => sum + p.icmEquity, 0)
    expect(equitySum).toBeCloseTo(1000, 1)

    // Chip leader's ICM equity is discounted relative to linear chip-EV in multi-place payout
    expect(uneven.players[0].icmEquity).toBeLessThan(uneven.players[0].chipEvEquity)
    expect(uneven.players[0].icmDiff).toBeLessThan(0)
    // Short stacks gain ICM bubble equity relative to linear chip-EV
    expect(uneven.players[3].icmEquity).toBeGreaterThan(uneven.players[3].chipEvEquity)
    expect(uneven.players[3].icmDiff).toBeGreaterThan(0)
  })

  it('supports up to 9 players accurately and handles zero-stack seats', () => {
    const nine = calculateIcm(
      [3500, 2800, 2200, 1800, 1400, 1100, 800, 400, 0],
      [4000, 2400, 1600, 1100, 900],
    )
    expect(nine.players).toHaveLength(9)
    expect(nine.players[8].icmEquity).toBe(0)
    const sum = nine.players.reduce((acc, p) => acc + p.icmEquity, 0)
    expect(sum).toBeCloseTo(10000, 1)
  })
})

describe('core/pokerGto — interactive postflop solver tree (solvePostflopSpot)', () => {
  it('awards high IP range advantage & c-bet frequency on dry A-K-7 vs lower OOP advantage on wet 9-8-6', () => {
    const dryIp = solvePostflopSpot({
      heroCards: ['Ah', 'Qh'],
      board: ['As', 'Kd', '7c'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'balanced',
      postflopData: postflopDisk,
    })

    const wetOop = solvePostflopSpot({
      heroCards: ['Ts', '9s'],
      board: ['9h', '8h', '6c'],
      position: 'OOP',
      potType: 'SRP',
      exploitMode: 'balanced',
      postflopData: postflopDisk,
    })

    expect(dryIp.texture.bucketKey).toBe('rainbow-high')
    expect(dryIp.handClass).toBe('Top Pair Good Kicker')
    expect(dryIp.rangeAdvantagePct).toBeGreaterThanOrEqual(57)
    expect(dryIp.nutAdvantagePct).toBeGreaterThanOrEqual(60)
    expect(dryIp.cbetTotalPct).toBeGreaterThanOrEqual(65)
    expect(dryIp.actionTree.checkRaisePct).toBe(0)
    expect(
      dryIp.actionTree.checkPct +
        dryIp.actionTree.betSmallPct +
        dryIp.actionTree.betLargePct +
        dryIp.actionTree.checkRaisePct,
    ).toBe(100)

    expect(wetOop.rangeAdvantagePct).toBeLessThan(dryIp.rangeAdvantagePct)
    expect(wetOop.rangeAdvantagePct).toBeLessThan(50)
    expect(wetOop.actionTree.checkRaisePct).toBeGreaterThan(0)
    expect(wetOop.actionTree.checkPct).toBeGreaterThan(dryIp.actionTree.checkPct)
    expect(
      wetOop.actionTree.checkPct +
        wetOop.actionTree.betSmallPct +
        wetOop.actionTree.betLargePct +
        wetOop.actionTree.checkRaisePct,
    ).toBe(100)
  })

  it('shifts action tree frequencies accurately across exploit modes and classifies hand classes', () => {
    const airBase = solvePostflopSpot({
      heroCards: ['4s', '3s'],
      board: ['Kd', '9c', '2h'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'balanced',
      postflopData: postflopDisk,
    })
    const airOverfold = solvePostflopSpot({
      heroCards: ['4s', '3s'],
      board: ['Kd', '9c', '2h'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'overfold',
      postflopData: postflopDisk,
    })
    const airStation = solvePostflopSpot({
      heroCards: ['4s', '3s'],
      board: ['Kd', '9c', '2h'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'station',
      postflopData: postflopDisk,
    })
    const airManiac = solvePostflopSpot({
      heroCards: ['4s', '3s'],
      board: ['Kd', '9c', '2h'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'maniac',
      postflopData: postflopDisk,
    })

    expect(airBase.handClass).toBe('Air')
    expect(airOverfold.cbetTotalPct).toBeGreaterThan(airBase.cbetTotalPct)
    expect(airStation.actionTree.checkPct).toBeGreaterThan(airBase.actionTree.checkPct)
    expect(airManiac.actionTree.checkPct).toBeGreaterThan(airBase.actionTree.checkPct)

    const setHand = solvePostflopSpot({
      heroCards: ['7h', '7d'],
      board: ['As', 'Kd', '7c'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'station',
      postflopData: postflopDisk,
    })
    const setBalanced = solvePostflopSpot({
      heroCards: ['7h', '7d'],
      board: ['As', 'Kd', '7c'],
      position: 'IP',
      potType: 'SRP',
      exploitMode: 'balanced',
      postflopData: postflopDisk,
    })
    expect(setHand.handClass).toBe('Set')
    expect(setHand.actionTree.betLargePct).toBeGreaterThan(setBalanced.actionTree.betLargePct)
  })
})

describe('core/pokerGto — deterministic GTO spot trainer & grader', () => {
  it('generates bit-identical spots for identical seeds and obeys preflop/postflop filters', () => {
    const pre1 = generateTrainingSpot(42, 'preflop', preflopDisk, postflopDisk)
    const pre2 = generateTrainingSpot(42, 'preflop', preflopDisk, postflopDisk)
    expect(pre1).toEqual(pre2)
    expect(pre1.street).toBe('preflop')
    expect(pre1.board).toHaveLength(0)
    expect(pre1.heroCards).toHaveLength(2)
    expect(pre1.heroCards[0]).not.toBe(pre1.heroCards[1])

    const post1 = generateTrainingSpot(77, 'postflop', preflopDisk, postflopDisk)
    const post2 = generateTrainingSpot(77, 'postflop', preflopDisk, postflopDisk)
    expect(post1).toEqual(post2)
    expect(['flop', 'turn']).toContain(post1.street)
    expect(post1.board.length).toBeGreaterThanOrEqual(3)
    const uniqueCards = new Set([...post1.heroCards, ...post1.board])
    expect(uniqueCards.size).toBe(2 + post1.board.length)

    const diffSeed = generateTrainingSpot(78, 'postflop', preflopDisk, postflopDisk)
    expect(diffSeed.id).not.toBe(post1.id)
  })

  it('grades Optimal best actions with 0 EV loss and flags severe deviations as Blunder', () => {
    const spot = generateTrainingSpot(101, 'all', preflopDisk, postflopDisk)
    const optimal = gradeTrainingAnswer(spot, spot.bestAction)
    expect(optimal.grade).toBe('Optimal')
    expect(optimal.evLossBb).toBe(0)
    expect(optimal.bestAction).toBe(spot.bestAction)

    // Synthetic pure-raise preflop spot: folding AA is a Blunder
    const pureRaiseSpot = {
      ...spot,
      facingBetBb: 1,
      potBb: 4,
      correctTree: { fold: 0, call: 0, raise: 1 },
      bestAction: 'raise' as const,
    }
    const blunder = gradeTrainingAnswer(pureRaiseSpot, 'fold')
    expect(blunder.grade).toBe('Blunder')
    expect(blunder.evLossBb).toBeGreaterThan(0)
    expect(blunder.frequencyPct).toBe(0)

    // Free check spot: folding when facingBetBb === 0 is always a Blunder
    const freeCheckSpot = {
      ...spot,
      facingBetBb: 0,
      potBb: 8,
      correctTree: { fold: 0, call: 0.7, raise: 0.3 },
      bestAction: 'call' as const,
    }
    expect(gradeTrainingAnswer(freeCheckSpot, 'fold').grade).toBe('Blunder')
  })
})

describe('computeEquityVsRange', () => {
  it('is deterministic for identical seed and inputs', () => {
    const input = { hero: ['As', 'Ah'], board: [], villainRange: ['KK', 'QQ', 'AKs'], iterations: 120, seed: 7 }
    expect(computeEquityVsRange(input)).toEqual(computeEquityVsRange(input))
  })
  it('returns a strong equity for aces versus a narrow range', () => {
    const result = computeEquityVsRange({ hero: ['As', 'Ah'], villainRange: ['KK'], iterations: 80, seed: 12 })
    expect(result.samples).toBe(80)
    expect(result.equityPct).toBeGreaterThan(70)
  })
})
