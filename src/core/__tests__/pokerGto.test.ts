import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ALL_169_HANDS,
  buildRangeMatrix,
  calculateIcm,
  canonicalizeHand,
  classifyBoardTexture,
  estimateMonteCarloEquity,
  getAvailableScenarios,
  getGtoAdvice,
  gradeDecision,
  gridCellForHand,
  handCodeAt,
  lookupPostflopNode,
  lookupPreflopFrequencies,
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
