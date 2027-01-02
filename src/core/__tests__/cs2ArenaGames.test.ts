import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ArmorySkinEntry } from '../csEconomy'
import {
  buildJackpotWheelSegments,
  generateJackpotRivals,
  pickJackpotWinner,
  type JackpotContender,
} from '../../games/showcase/SkinJackpotGame'
import {
  buildMatchedRivalLoadout,
  computeCoinflipOdds,
  generateOpenCoinflipRooms,
  resolveCoinflipOutcome,
} from '../../games/showcase/SkinCoinflipGame'

const ROOT = resolve(process.cwd())

function makeContender(id: string, valueGc: number, isPlayer = false): JackpotContender {
  return {
    id,
    name: isPlayer ? 'You' : `Rival-${id}`,
    tag: isPlayer ? 'HOST' : 'PRO',
    isPlayer,
    colorHex: isPlayer ? '#00e701' : '#38bdf8',
    skins: [],
    gcTicketValue: isPlayer ? valueGc : 0,
    totalValueGc: valueGc,
  }
}

const SAMPLE_CATALOG: ArmorySkinEntry[] = [
  {
    id: 'ak-redline::FT',
    name: 'AK-47 | Redline',
    weapon: 'AK-47',
    image: 'https://example.invalid/redline.png',
    rarity: 'Classified',
    color: '#d32ce6',
    isRare: false,
    isDoppler: false,
    itemKind: 'skin',
    minFloat: 0.1,
    maxFloat: 0.7,
    wear: 'FT',
    wearName: 'Field-Tested',
    statTrak: false,
    valueGc: 25,
    wears: { FT: 25 },
  },
  {
    id: 'deagle-printstream::MW',
    name: 'Desert Eagle | Printstream',
    weapon: 'Desert Eagle',
    image: 'https://example.invalid/deagle.png',
    rarity: 'Covert',
    color: '#eb4b4b',
    isRare: false,
    isDoppler: false,
    itemKind: 'skin',
    minFloat: 0,
    maxFloat: 0.8,
    wear: 'MW',
    wearName: 'Minimal Wear',
    statTrak: false,
    valueGc: 75,
    wears: { MW: 75 },
  },
  {
    id: 'awp-asiimov::FT',
    name: 'AWP | Asiimov',
    weapon: 'AWP',
    image: 'https://example.invalid/asiimov.png',
    rarity: 'Covert',
    color: '#eb4b4b',
    isRare: false,
    isDoppler: false,
    itemKind: 'skin',
    minFloat: 0.18,
    maxFloat: 1,
    wear: 'FT',
    wearName: 'Field-Tested',
    statTrak: false,
    valueGc: 102,
    wears: { FT: 102 },
  },
  {
    id: 'm4-printstream::MW',
    name: 'M4A1-S | Printstream',
    weapon: 'M4A1-S',
    image: 'https://example.invalid/m4.png',
    rarity: 'Covert',
    color: '#eb4b4b',
    isRare: false,
    isDoppler: false,
    itemKind: 'skin',
    minFloat: 0,
    maxFloat: 0.8,
    wear: 'MW',
    wearName: 'Minimal Wear',
    statTrak: false,
    valueGc: 248,
    wears: { MW: 248 },
  },
  {
    id: 'flip-doppler::FN',
    name: '★ Flip Knife | Doppler',
    weapon: 'Flip Knife',
    image: 'https://example.invalid/flip.png',
    rarity: 'Extraordinary',
    color: '#e4ae39',
    isRare: true,
    isDoppler: true,
    itemKind: 'knife',
    minFloat: 0,
    maxFloat: 0.08,
    wear: 'FN',
    wearName: 'Factory New',
    statTrak: false,
    valueGc: 515,
    wears: { FN: 515 },
  },
  {
    id: 'karambit-tt::FN',
    name: '★ Karambit | Tiger Tooth',
    weapon: 'Karambit',
    image: 'https://example.invalid/kara.png',
    rarity: 'Extraordinary',
    color: '#e4ae39',
    isRare: true,
    isDoppler: false,
    itemKind: 'knife',
    minFloat: 0,
    maxFloat: 0.08,
    wear: 'FN',
    wearName: 'Factory New',
    statTrak: false,
    valueGc: 1040,
    wears: { FN: 1040 },
  },
  {
    id: 'butterfly-fade::FN',
    name: '★ Butterfly Knife | Fade',
    weapon: 'Butterfly Knife',
    image: 'https://example.invalid/bfk.png',
    rarity: 'Extraordinary',
    color: '#e4ae39',
    isRare: true,
    isDoppler: false,
    itemKind: 'knife',
    minFloat: 0,
    maxFloat: 0.08,
    wear: 'FN',
    wearName: 'Factory New',
    statTrak: false,
    valueGc: 2450,
    wears: { FN: 2450 },
  },
]

describe('SkinJackpotGame deterministic engine', () => {
  it('builds contiguous wheel segments summing to 100% and 2π with exact ticket shares', () => {
    const contenders = [
      makeContender('you', 250, true),
      makeContender('r1', 150),
      makeContender('r2', 400),
      makeContender('r3', 200),
    ]
    const segments = buildJackpotWheelSegments(contenders)
    expect(segments).toHaveLength(4)
    expect(segments[0].sharePct).toBe(25)
    expect(segments[1].sharePct).toBe(15)
    expect(segments[2].sharePct).toBe(40)
    expect(segments[3].sharePct).toBe(20)

    expect(segments[0].startPct).toBe(0)
    expect(segments[segments.length - 1].endPct).toBe(100)
    expect(segments[0].startRad).toBe(0)
    expect(segments[segments.length - 1].endRad).toBeCloseTo(Math.PI * 2, 10)
    expect(segments[0].startTicket).toBe(1)
    expect(segments[segments.length - 1].endTicket).toBe(100_000)
  })

  it('maps stratified uniform rolls to exact ticket probability distribution', () => {
    const contenders = [
      makeContender('you', 100, true), // 10%
      makeContender('r1', 250), // 25%
      makeContender('r2', 350), // 35%
      makeContender('r3', 300), // 30%
    ]
    const counts: Record<string, number> = { you: 0, r1: 0, r2: 0, r3: 0 }
    const N = 10_000
    for (let i = 0; i < N; i += 1) {
      const roll = (i + 0.5) / N
      const res = pickJackpotWinner(contenders, roll)
      expect(res.winner).not.toBeNull()
      expect(res.targetWheelAngleRad).toBeGreaterThanOrEqual(res.winnerSegment!.startRad)
      expect(res.targetWheelAngleRad).toBeLessThanOrEqual(res.winnerSegment!.endRad)
      counts[res.winner!.id] += 1
    }

    expect(counts.you).toBe(1000)
    expect(counts.r1).toBe(2500)
    expect(counts.r2).toBe(3500)
    expect(counts.r3).toBe(3000)
  })

  it('is 100% deterministic for identical inputs and resilient to NaN/negative/empty edge cases', () => {
    const contenders = [makeContender('you', 200, true), makeContender('r1', 800)]
    const a = pickJackpotWinner(contenders, 0.1999)
    const b = pickJackpotWinner(contenders, 0.1999)
    expect(a).toEqual(b)
    expect(a.winner?.id).toBe('you')

    const c = pickJackpotWinner(contenders, 0.2)
    expect(c.winner?.id).toBe('r1')

    // Edge rolls: NaN, negative, >= 1
    const nanRoll = pickJackpotWinner(contenders, Number.NaN)
    expect(nanRoll.winner?.id).toBe('you')
    expect(Number.isFinite(nanRoll.targetWheelAngleRad)).toBe(true)

    const negRoll = pickJackpotWinner(contenders, -99)
    expect(negRoll.winner?.id).toBe('you')

    const overRoll = pickJackpotWinner(contenders, 5)
    expect(overRoll.winner?.id).toBe('r1')

    // Empty / invalid contender values
    const emptyRes = pickJackpotWinner([], 0.5)
    expect(emptyRes.winner).toBeNull()
    expect(emptyRes.totalPotGc).toBe(0)
    expect(emptyRes.playerWinChancePct).toBe(0)

    const invalidContenders = [
      makeContender('bad1', -50),
      makeContender('bad2', Number.NaN),
      makeContender('bad3', 0),
    ]
    const invalidRes = pickJackpotWinner(invalidContenders, 0.5)
    expect(invalidRes.winner).toBeNull()
    expect(invalidRes.segments).toHaveLength(0)
  })

  it('generates 4–7 authentic CS2 rivals with valid positive skin values and floats', () => {
    for (let trial = 0; trial < 12; trial += 1) {
      const rivals = generateJackpotRivals(250, SAMPLE_CATALOG, `test-jp-rivals:${trial}`)
      expect(rivals.length).toBeGreaterThanOrEqual(4)
      expect(rivals.length).toBeLessThanOrEqual(7)

      for (const rival of rivals) {
        expect(rival.isPlayer).toBe(false)
        expect(rival.totalValueGc).toBeGreaterThan(0)
        expect(Number.isFinite(rival.totalValueGc)).toBe(true)
        expect(rival.skins.length).toBeGreaterThanOrEqual(1)
        expect(rival.skins.length).toBeLessThanOrEqual(3)

        for (const skin of rival.skins) {
          expect(skin.valueGc).toBeGreaterThan(0)
          expect(skin.floatValue).toBeGreaterThanOrEqual(0)
          expect(skin.floatValue).toBeLessThanOrEqual(1)
          expect(skin.patternSeed).toBeGreaterThanOrEqual(0)
          expect(skin.patternSeed).toBeLessThan(1000)
        }
      }
    }

    // Fallback catalog when catalog array is empty
    const fallbackRivals = generateJackpotRivals(100, [], 'test-jp-fallback', 5)
    expect(fallbackRivals).toHaveLength(5)
    expect(fallbackRivals.every((r) => r.totalValueGc > 0 && r.skins.length > 0)).toBe(true)
  })
})

describe('SkinCoinflipGame deterministic engine', () => {
  it('computes exact fair odds playerVal / (playerVal + rivalVal) and calibrated house-edge odds', () => {
    const even = computeCoinflipOdds(100, 100, 0)
    expect(even.playerWinChance).toBeCloseTo(0.5, 10)
    expect(even.playerWinPct).toBe(50)
    expect(even.rivalWinPct).toBe(50)
    expect(even.totalPotGc).toBe(200)
    expect(even.valueRatioDeltaPct).toBe(0)

    const edgeOdds = computeCoinflipOdds(100, 100, 2)
    expect(edgeOdds.playerWinChance).toBeCloseTo(0.49, 10)
    expect(edgeOdds.playerWinPct).toBe(49)
    expect(edgeOdds.rivalWinPct).toBe(51)

    const skewed = computeCoinflipOdds(110, 90, 0)
    expect(skewed.playerWinChance).toBeCloseTo(0.55, 10)
    expect(skewed.playerWinPct).toBe(55)
    expect(skewed.rivalWinPct).toBe(45)
    expect(skewed.totalPotGc).toBe(200)
  })

  it('handles zero, negative, NaN, and Infinity inputs in computeCoinflipOdds without producing NaN', () => {
    const cases: Array<[number, number, number]> = [
      [0, 0, 0],
      [-100, 50, 0],
      [100, -50, 0],
      [Number.NaN, 100, 0],
      [100, Number.NaN, Number.NaN],
      [Number.POSITIVE_INFINITY, 100, 2],
    ]
    for (const [p, r, e] of cases) {
      const res = computeCoinflipOdds(p, r, e)
      expect(Number.isFinite(res.playerValueGc)).toBe(true)
      expect(Number.isFinite(res.rivalValueGc)).toBe(true)
      expect(Number.isFinite(res.totalPotGc)).toBe(true)
      expect(Number.isFinite(res.playerWinChance)).toBe(true)
      expect(Number.isFinite(res.rivalWinChance)).toBe(true)
      expect(Number.isFinite(res.playerWinPct)).toBe(true)
      expect(Number.isFinite(res.rivalWinPct)).toBe(true)
      expect(res.playerValueGc).toBeGreaterThanOrEqual(0)
      expect(res.rivalValueGc).toBeGreaterThanOrEqual(0)
      expect(res.totalPotGc).toBeGreaterThanOrEqual(0)
    }
  })

  it('auto-matches rival CS2 skin loadouts strictly within ±10% bounds across wide stakes', () => {
    const stakes = [5, 25, 75, 100, 250, 500, 1000, 2500, 7500]

    for (const catalog of [SAMPLE_CATALOG, [] as ArmorySkinEntry[]]) {
      for (const stake of stakes) {
        const loadout = buildMatchedRivalLoadout(
          stake,
          catalog,
          `test-cf-match:${catalog.length}:${stake}`,
          'ct',
          10,
        )
        expect(loadout.side).toBe('t')
        expect(loadout.skins.length).toBeGreaterThanOrEqual(1)
        expect(loadout.skins.length).toBeLessThanOrEqual(3)
        expect(loadout.totalValueGc).toBeGreaterThan(0)
        expect(loadout.withinMatchBounds).toBe(true)

        const lower = stake * 0.9 - 0.05
        const upper = stake * 1.1 + 0.05
        expect(loadout.totalValueGc).toBeGreaterThanOrEqual(lower)
        expect(loadout.totalValueGc).toBeLessThanOrEqual(upper)

        for (const skin of loadout.skins) {
          expect(skin.valueGc).toBeGreaterThan(0)
          expect(skin.floatValue).toBeGreaterThanOrEqual(0)
          expect(skin.floatValue).toBeLessThanOrEqual(1)
        }
      }
    }
  })

  it('resolves coinflip outcomes deterministically matching exact probability distribution', () => {
    const N = 10_000
    let playerWins = 0
    for (let i = 0; i < N; i += 1) {
      const roll = (i + 0.5) / N
      const res = resolveCoinflipOutcome('ct', 105, 95, roll, 0) // 52.5% player win
      if (res.playerWon) {
        playerWins += 1
        expect(res.winningSide).toBe('ct')
      } else {
        expect(res.winningSide).toBe('t')
      }
    }
    expect(playerWins).toBe(5250)

    // Guard NaN and out-of-range rolls
    const nanOutcome = resolveCoinflipOutcome('t', 100, 100, Number.NaN)
    expect(nanOutcome.playerWon).toBe(true)
    expect(nanOutcome.winningSide).toBe('t')

    const highOutcome = resolveCoinflipOutcome('t', 100, 100, 1.5)
    expect(highOutcome.playerWon).toBe(false)
    expect(highOutcome.winningSide).toBe('ct')
  })

  it('generates open 1v1 lobby rooms with valid ±10% join windows', () => {
    const rooms = generateOpenCoinflipRooms(SAMPLE_CATALOG, 'test-cf-rooms', 6)
    expect(rooms).toHaveLength(6)
    for (const room of rooms) {
      expect(['ct', 't']).toContain(room.hostSide)
      expect(room.skins.length).toBeGreaterThanOrEqual(1)
      expect(room.totalValueGc).toBeGreaterThan(0)
      expect(room.minJoinGc).toBeCloseTo(room.totalValueGc * 0.9, 1)
      expect(room.maxJoinGc).toBeCloseTo(room.totalValueGc * 1.1, 1)
    }
  })
})

describe('CS2 Skin Arena games architectural & compliance guardrails', () => {
  const jackpotSrc = readFileSync(
    resolve(ROOT, 'src/games/showcase/SkinJackpotGame.tsx'),
    'utf8',
  )
  const coinflipSrc = readFileSync(
    resolve(ROOT, 'src/games/showcase/SkinCoinflipGame.tsx'),
    'utf8',
  )

  it('never uses Math.random() or direct localStorage writers', () => {
    for (const [name, src] of [
      ['SkinJackpotGame.tsx', jackpotSrc],
      ['SkinCoinflipGame.tsx', coinflipSrc],
    ] as const) {
      expect(src, `${name} must not call Math.random`).not.toMatch(/\bMath\.random\b/)
      expect(src, `${name} must not directly mutate localStorage`).not.toMatch(
        /\blocalStorage\s*\.\s*(setItem|removeItem|clear)\s*\(/,
      )
    }
  })

  it('includes overflow-x-clip, sticky mobile thumb-docks, and zero forbidden wording', () => {
    expect(jackpotSrc).toContain('overflow-x-clip')
    expect(jackpotSrc).toContain('data-mobile-thumb-bar="skin-jackpot-actions"')
    expect(coinflipSrc).toContain('overflow-x-clip')
    expect(coinflipSrc).toContain('data-mobile-thumb-bar="skin-coinflip-actions"')

    for (const [name, src] of [
      ['SkinJackpotGame.tsx', jackpotSrc],
      ['SkinCoinflipGame.tsx', coinflipSrc],
    ] as const) {
      expect(src, `${name} must avoid Practice/Simulator/Demo gameplay wording`).not.toMatch(
        /\b(Practice|Simulator|Demo)\b/,
      )
    }
  })
})
