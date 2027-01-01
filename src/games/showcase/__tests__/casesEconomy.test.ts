import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildDailyFreeCaseDef,
  computeCaseEv,
  DAILY_FREE_CASES,
  formatFloatWear,
  resolveSkinValueGc,
  rollCustomCaseDrop,
  rollDailyFreeCaseDrop,
  rollOfficialCaseDrop,
  SOUVENIR_RARITY_ODDS,
  VALVE_RARITY_ODDS,
  type CsCaseDef,
  type CsPricesIndex,
} from '../../../core/csEconomy'
import {
  computeTradeUpFloat,
  resolveCaseBattle,
  resolveCaseBattleV2,
  type CaseBattleV2Seat,
} from '../CasesGame'
import type { CaseDrop } from '../../../core/types'

const ROOT = resolve(__dirname, '../../../..')
const officialCases = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-cases.json'), 'utf8'),
) as CsCaseDef[]
const customCases = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-custom-cases.json'), 'utf8'),
) as CsCaseDef[]
const pricesIndex = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-prices.json'), 'utf8'),
) as CsPricesIndex

function makeDrop(id: string, value: number): CaseDrop {
  return {
    id,
    caseId: 'test-case',
    rarity: 'Classified',
    label: `Test Finish ${id}`,
    value,
    opened: true,
    createdAt: 1700000000000,
  }
}

describe('CS2 Cases Economy (Valve Odds, Float Wear, Doppler & 95% RTP)', () => {
  it('VALVE_RARITY_ODDS and SOUVENIR_RARITY_ODDS each sum to 100%', () => {
    const valveSum = Object.values(VALVE_RARITY_ODDS).reduce((a, b) => a + b, 0)
    expect(valveSum).toBeCloseTo(100, 2)

    const souvenirSum = Object.values(SOUVENIR_RARITY_ODDS).reduce((a, b) => a + b, 0)
    expect(souvenirSum).toBeCloseTo(100, 2)
  })

  it('formatFloatWear resolves exact CS2 wear boundaries', () => {
    expect(formatFloatWear(0.0).wearShort).toBe('FN')
    expect(formatFloatWear(0.069).wearShort).toBe('FN')
    expect(formatFloatWear(0.07).wearShort).toBe('MW')
    expect(formatFloatWear(0.1499).wearShort).toBe('MW')
    expect(formatFloatWear(0.15).wearShort).toBe('FT')
    expect(formatFloatWear(0.3799).wearShort).toBe('FT')
    expect(formatFloatWear(0.38).wearShort).toBe('WW')
    expect(formatFloatWear(0.4499).wearShort).toBe('WW')
    expect(formatFloatWear(0.45).wearShort).toBe('BS')
    expect(formatFloatWear(0.99).wearShort).toBe('BS')
  })

  it('rollOfficialCaseDrop produces valid floats within [minFloat, maxFloat] and positive Buff163 GC values', () => {
    expect(officialCases.length).toBeGreaterThanOrEqual(27)
    const sampleCases = [
      officialCases.find((c) => c.id === 'crate-4001') ?? officialCases[0],
      officialCases.find((c) => c.id === 'crate-4904') ?? officialCases[1],
      officialCases.find((c) => c.id === 'crate-4084') ?? officialCases[officialCases.length - 1],
    ]

    for (const c of sampleCases) {
      for (let i = 0; i < 20; i += 1) {
        const drop = rollOfficialCaseDrop(c, `test:official:${c.id}:${i}`, pricesIndex)
        expect(drop.valueGc).toBeGreaterThan(0)
        expect(drop.floatValue).toBeGreaterThanOrEqual(Math.max(0, drop.item.minFloat) - 1e-6)
        expect(drop.floatValue).toBeLessThanOrEqual(Math.min(1, drop.item.maxFloat) + 1e-6)
        expect(drop.wearShort).toBe(formatFloatWear(drop.floatValue).wearShort)
        expect(drop.fairness.nonce).toBeGreaterThan(0)
      }
    }
  })

  it('rollCustomCaseDrop produces valid floats within [minFloat, maxFloat] and positive Buff163 GC values', () => {
    expect(customCases.length).toBe(18)
    for (const c of customCases) {
      for (let i = 0; i < 8; i += 1) {
        const drop = rollCustomCaseDrop(c, `test:custom:${c.id}:${i}`, pricesIndex)
        expect(drop.valueGc).toBeGreaterThan(0)
        expect(drop.floatValue).toBeGreaterThanOrEqual(Math.max(0, drop.item.minFloat) - 1e-6)
        expect(drop.floatValue).toBeLessThanOrEqual(Math.min(1, drop.item.maxFloat) + 1e-6)
      }
    }
  })

  it('resolves Doppler phases and gem pricing cleanly', () => {
    const dopplerSkinName = Object.keys(pricesIndex.skins).find((name) => {
      const entry = pricesIndex.skins[name]
      return Boolean(entry.doppler?.FN?.Ruby && entry.doppler?.FN?.['Phase 1'])
    })
    expect(dopplerSkinName).toBeDefined()

    const skin = pricesIndex.skins[dopplerSkinName!]
    const phase1Val = resolveSkinValueGc(
      {
        name: dopplerSkinName!,
        valueGc: skin.median,
        medianValueGc: skin.median,
        wearPrices: skin.wears,
        stWearPrices: skin.st,
        dopplerPrices: skin.doppler,
      },
      'FN',
      false,
      'Phase 1',
      pricesIndex,
    )
    const rubyVal = resolveSkinValueGc(
      {
        name: dopplerSkinName!,
        valueGc: skin.median,
        medianValueGc: skin.median,
        wearPrices: skin.wears,
        stWearPrices: skin.st,
        dopplerPrices: skin.doppler,
      },
      'FN',
      false,
      'Ruby',
      pricesIndex,
    )
    expect(phase1Val).toBeGreaterThan(0)
    expect(rubyVal).toBeGreaterThan(phase1Val)

    // Roll a Doppler-only synthetic official case to verify phase assignment
    const syntheticDopplerCase: CsCaseDef = {
      id: 'test-doppler-case',
      name: 'Test Doppler Case',
      image: '',
      description: null,
      mode: 'official',
      category: 'weapon',
      tier: 'official',
      openPriceGc: 10,
      priceSource: 'buff163',
      items: [
        {
          id: 'doppler-1',
          name: dopplerSkinName!,
          image: skin.image,
          rarity: 'Covert',
          color: '#e4ae39',
          isRare: true,
          isDoppler: true,
          minFloat: 0,
          maxFloat: 0.08,
          medianValueGc: skin.median,
          valueGc: skin.median,
          dopplerPrices: skin.doppler,
        },
      ],
    }

    const rolled = rollOfficialCaseDrop(syntheticDopplerCase, 'test:doppler:roll', pricesIndex)
    expect(rolled.phase).toBeDefined()
    expect([
      'Phase 1',
      'Phase 2',
      'Phase 3',
      'Phase 4',
      'Ruby',
      'Sapphire',
      'Black Pearl',
      'Emerald',
    ]).toContain(rolled.phase)
    expect(rolled.valueGc).toBeGreaterThan(0)
  })

  it('computeCaseEv keeps all 18 custom EV cases calibrated near 95% RTP', () => {
    for (const c of customCases) {
      const { evGc, rtpPct } = computeCaseEv(c, pricesIndex)
      expect(evGc).toBeGreaterThan(0)
      expect(rtpPct).toBeGreaterThanOrEqual(92)
      expect(rtpPct).toBeLessThanOrEqual(98)
    }
  })

  it('hydrates and rolls VIP daily free cases across all 6 tiers', () => {
    expect(DAILY_FREE_CASES.length).toBe(6)
    for (const tier of DAILY_FREE_CASES) {
      const def = buildDailyFreeCaseDef(tier.rank, pricesIndex)
      expect(def.openPriceGc).toBe(0)
      expect(def.items.length).toBeGreaterThan(0)
      const drop = rollDailyFreeCaseDrop(tier.rank, `test:daily:${tier.rank}`, pricesIndex)
      expect(drop.valueGc).toBeGreaterThan(0)
    }
  })

  it('computeTradeUpFloat applies exact CS2 float scaling formula', () => {
    // avgFloat 0.20 into [0.06, 0.80] => 0.20 * 0.74 + 0.06 = 0.208
    expect(computeTradeUpFloat(0.2, 0.06, 0.8)).toBeCloseTo(0.208, 5)
    // avgFloat 0.05 into [0.00, 0.08] => 0.004 (Factory New)
    expect(computeTradeUpFloat(0.05, 0.0, 0.08)).toBeCloseTo(0.004, 5)
  })
})

describe('Case Battles v2 Resolution (All 6 Formats & 4 Rulesets)', () => {
  it('resolves Standard and Cursed (Crazy) solo battles accurately', () => {
    const seats: CaseBattleV2Seat[] = [
      { id: 'human', name: 'You', isHuman: true, totalValue: 45, drops: [makeDrop('h1', 45)] },
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 120, drops: [makeDrop('b1', 120)] },
    ]

    const std = resolveCaseBattleV2(seats, { format: '1v1', ruleset: 'standard' })
    expect(std.winnerIds).toEqual(['bot-0'])
    expect(std.humanWon).toBe(false)
    expect(std.humanPayout).toBe(0)
    expect(std.totalPot).toBe(165)

    const cursed = resolveCaseBattleV2(seats, { format: '1v1', ruleset: 'cursed' })
    expect(cursed.winnerIds).toEqual(['human'])
    expect(cursed.humanWon).toBe(true)
    expect(cursed.humanPayout).toBe(165)
    expect(cursed.crazyMode).toBe(true)
  })

  it('resolves Terminal ruleset where ONLY the final round decides the entire accumulated pot', () => {
    const seats: CaseBattleV2Seat[] = [
      {
        id: 'human',
        name: 'You',
        isHuman: true,
        totalValue: 80, // R1: 10, R2: 70 (higher final pull!)
        lastRoundValue: 70,
        drops: [makeDrop('h1', 10), makeDrop('h2', 70)],
      },
      {
        id: 'bot-0',
        name: 'KestrelBot',
        isHuman: false,
        totalValue: 220, // R1: 200, R2: 20 (lower final pull!)
        lastRoundValue: 20,
        drops: [makeDrop('b1', 200), makeDrop('b2', 20)],
      },
    ]

    const term = resolveCaseBattleV2(seats, { format: '1v1', ruleset: 'terminal' })
    expect(term.winnerIds).toEqual(['human'])
    expect(term.winningScore).toBe(70)
    expect(term.totalPot).toBe(300)
    expect(term.humanWon).toBe(true)
    expect(term.humanPayout).toBe(300)
    expect(term.potDrops.length).toBe(4)
  })

  it('resolves Jackpot ruleset using proportional ticket slices and deterministic roll', () => {
    const seats: CaseBattleV2Seat[] = [
      { id: 'human', name: 'You', isHuman: true, totalValue: 25 }, // 25% slice: [0, 25)
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 75 }, // 75% slice: [25, 100]
    ]

    // Roll 0.10 => 10% lands inside human's 25% slice -> underdog clutch-steals entire 100 GC pot!
    const underdogSteal = resolveCaseBattleV2(seats, {
      format: '1v1',
      ruleset: 'jackpot',
      jackpotRoll: 0.1,
    })
    expect(underdogSteal.winnerIds).toEqual(['human'])
    expect(underdogSteal.humanWon).toBe(true)
    expect(underdogSteal.humanPayout).toBe(100)
    expect(underdogSteal.jackpotSlices?.[0].pct).toBe(25)
    expect(underdogSteal.jackpotSlices?.[1].pct).toBe(75)

    // Roll 0.50 => 50% lands inside bot-0's [25, 100] slice
    const favoriteWins = resolveCaseBattleV2(seats, {
      format: '1v1',
      ruleset: 'jackpot',
      jackpotRoll: 0.5,
    })
    expect(favoriteWins.winnerIds).toEqual(['bot-0'])
    expect(favoriteWins.humanWon).toBe(false)
    expect(favoriteWins.humanPayout).toBe(0)
  })

  it('resolves 2v2 and 2v2v2 team battles accurately', () => {
    const fourSeats: CaseBattleV2Seat[] = [
      { id: 'human', name: 'You', isHuman: true, team: 'A', totalValue: 40 },
      { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', totalValue: 70 }, // Team A = 110
      { id: 'bot-1', name: 'ViperBot', isHuman: false, team: 'B', totalValue: 50 },
      { id: 'bot-2', name: 'ApexBot', isHuman: false, team: 'B', totalValue: 40 }, // Team B = 90
    ]
    const team2v2 = resolveCaseBattleV2(fourSeats, { format: '2v2', ruleset: 'standard' })
    expect(team2v2.winningTeamV2).toBe('A')
    expect(team2v2.winnerIds).toEqual(['human', 'ally-0'])
    expect(team2v2.totalPot).toBe(200)
    expect(team2v2.payoutPerWinner).toBe(100)
    expect(team2v2.humanWon).toBe(true)
    expect(team2v2.humanPayout).toBe(100)

    const sixSeats: CaseBattleV2Seat[] = [
      { id: 'human', name: 'You', isHuman: true, team: 'A', totalValue: 30 },
      { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', totalValue: 30 }, // Team A = 60
      { id: 'bot-1', name: 'ViperBot', isHuman: false, team: 'B', totalValue: 40 },
      { id: 'bot-2', name: 'ApexBot', isHuman: false, team: 'B', totalValue: 50 }, // Team B = 90
      { id: 'bot-3', name: 'FrostBot', isHuman: false, team: 'C', totalValue: 100 },
      { id: 'bot-4', name: 'OrionBot', isHuman: false, team: 'C', totalValue: 50 }, // Team C = 150
    ]
    const team2v2v2 = resolveCaseBattleV2(sixSeats, { format: '2v2v2', ruleset: 'standard' })
    expect(team2v2v2.winningTeamV2).toBe('C')
    expect(team2v2v2.winnerIds).toEqual(['bot-3', 'bot-4'])
    expect(team2v2v2.totalPot).toBe(300)
    expect(team2v2v2.payoutPerWinner).toBe(150)
    expect(team2v2v2.humanWon).toBe(false)
    expect(team2v2v2.humanPayout).toBe(0)
  })

  it('resolves Group / Share cooperative battles with even pot split', () => {
    const seats: CaseBattleV2Seat[] = [
      { id: 'human', name: 'You', isHuman: true, totalValue: 10 },
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 90 },
      { id: 'bot-1', name: 'ViperBot', isHuman: false, totalValue: 60 },
      { id: 'bot-2', name: 'ApexBot', isHuman: false, totalValue: 40 },
    ]
    const grp = resolveCaseBattleV2(seats, { format: 'group', ruleset: 'standard' })
    expect(grp.isGroupSplit).toBe(true)
    expect(grp.totalPot).toBe(200)
    expect(grp.winnerIds).toEqual(['human', 'bot-0', 'bot-1', 'bot-2'])
    expect(grp.payoutPerWinner).toBe(50)
    expect(grp.humanWon).toBe(true)
    expect(grp.humanPayout).toBe(50)
  })

  it('preserves legacy resolveCaseBattle backward compatibility', () => {
    const legacy = resolveCaseBattle(
      [
        { id: 'human', name: 'You', isHuman: true, totalValue: 20 },
        { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 80 },
      ],
      { crazyMode: true },
    )
    expect(legacy.humanWon).toBe(true)
    expect(legacy.humanPayout).toBe(100)
    expect(legacy.crazyMode).toBe(true)
  })
})
