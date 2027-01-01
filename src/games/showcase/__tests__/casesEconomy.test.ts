import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildCodexSummary,
  buildDailyFreeCaseDef,
  CAPSULE_RARITY_ODDS,
  classifyItemRarityTier,
  computeCaseEv,
  computeContainerRoiStats,
  computeTradeUpOutputFloat,
  DAILY_FREE_CASES,
  detectPatternCallout,
  executeTradeUpContract,
  formatFloatWear,
  previewTradeUpContract,
  resolveSkinValueGc,
  rollCaseDrop,
  rollCustomCaseDrop,
  rollDailyFreeCaseDrop,
  rollOfficialCaseDrop,
  simulateBulkContainerOpens,
  SOUVENIR_RARITY_ODDS,
  VALVE_RARITY_ODDS,
  type CsCaseDef,
  type CsCaseItem,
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
const souvenirs = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-souvenirs.json'), 'utf8'),
) as CsCaseDef[]
const collections = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-collections.json'), 'utf8'),
) as CsCaseDef[]
const capsules = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-capsules.json'), 'utf8'),
) as CsCaseDef[]
const customCases = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-custom-cases.json'), 'utf8'),
) as CsCaseDef[]
const pricesIndex = JSON.parse(
  readFileSync(resolve(ROOT, 'public/data/cs-prices.json'), 'utf8'),
) as CsPricesIndex

const ALL_CONTAINERS: CsCaseDef[] = [
  ...officialCases,
  ...souvenirs,
  ...collections,
  ...capsules,
  ...customCases,
]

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

function makeTradeDropFromItem(
  container: CsCaseDef,
  item: CsCaseItem,
  index: number,
  floatVal: number,
  statTrak = false,
): CaseDrop {
  const wear = formatFloatWear(floatVal)
  const val = resolveSkinValueGc(item, wear.wearShort, statTrak, undefined, pricesIndex)
  return {
    id: `tu-${container.id}-${item.id}-${index}`,
    caseId: container.id,
    rarity: item.rarity,
    label: `${item.name} [${wear.wearShort}]`,
    value: val,
    opened: true,
    createdAt: 1700000000000 + index,
    meta: {
      skinId: item.id,
      name: item.name,
      image: item.image,
      color: item.color,
      rarity: item.rarity,
      isRare: item.isRare,
      itemKind: item.itemKind ?? 'skin',
      float: floatVal,
      wear: wear.wear,
      wearShort: wear.wearShort,
      statTrak,
      originCaseId: container.id,
      valueGc: val,
    },
  }
}

describe('CS2 5-Category Container Datasets & Economy', () => {
  it('loads all 5 container JSON files cleanly with positive Buff163 prices and valid images', () => {
    expect(officialCases.length).toBeGreaterThanOrEqual(35)
    expect(souvenirs.length).toBeGreaterThanOrEqual(12)
    expect(collections.length).toBeGreaterThanOrEqual(14)
    expect(capsules.length).toBeGreaterThanOrEqual(16)
    expect(customCases.length).toBe(18)

    for (const container of ALL_CONTAINERS) {
      expect(container.id).toBeTruthy()
      expect(container.name).toBeTruthy()
      expect(container.openPriceGc).toBeGreaterThan(0)
      expect(container.items.length).toBeGreaterThan(0)
      expect(typeof container.image).toBe('string')
      expect(container.image.length).toBeGreaterThan(0)

      for (const item of container.items) {
        expect(item.id).toBeTruthy()
        expect(item.name).toBeTruthy()
        expect(item.valueGc).toBeGreaterThan(0)
        expect(typeof item.image).toBe('string')
        expect(item.image.length).toBeGreaterThan(0)
      }
    }
  })

  it('rolls drops cleanly across Souvenirs, Collections, and Sticker Capsules', () => {
    const souvDrop = rollCaseDrop(souvenirs[0], 'test:souv:0', pricesIndex)
    expect(souvDrop.valueGc).toBeGreaterThan(0)
    expect(souvDrop.statTrak).toBe(false)

    const collDrop = rollCaseDrop(collections[0], 'test:coll:0', pricesIndex)
    expect(collDrop.valueGc).toBeGreaterThan(0)
    expect(collDrop.statTrak).toBe(false)

    const capDrop = rollCaseDrop(capsules[0], 'test:cap:0', pricesIndex)
    expect(capDrop.valueGc).toBeGreaterThan(0)
    expect(capDrop.itemKind).toBe('sticker')
    expect(capDrop.statTrak).toBe(false)
    expect(CAPSULE_RARITY_ODDS.highGrade).toBeGreaterThan(0)
  })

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

  it('detectPatternCallout identifies Blue Gem #661, Full Fade, and Doppler Ruby', () => {
    expect(detectPatternCallout('AK-47 | Case Hardened', 661)).toBe('Blue Gem Tier 1')
    expect(detectPatternCallout('★ Butterfly Knife | Fade', 98)).toBe('99% Full Fade')
    expect(detectPatternCallout('★ Karambit | Doppler', 412, 'Ruby')).toBe('Rare Gem · Ruby')
    expect(detectPatternCallout('Sticker | Titan (Holo) | Katowice 2014', 661)).toBeUndefined()
  })

  it('rollOfficialCaseDrop produces valid floats within [minFloat, maxFloat] and positive Buff163 GC values', () => {
    expect(officialCases.length).toBeGreaterThanOrEqual(35)
    const sampleCases = [
      officialCases.find((c) => c.id === 'crate-4001') ?? officialCases[0],
      officialCases.find((c) => c.id === 'crate-4904') ?? officialCases[1],
      officialCases[officialCases.length - 1],
    ]

    for (const c of sampleCases) {
      for (let i = 0; i < 15; i += 1) {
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
      for (let i = 0; i < 6; i += 1) {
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

    const syntheticDopplerCase: CsCaseDef = {
      id: 'test-doppler-case',
      name: 'Test Doppler Case',
      image: '',
      description: null,
      mode: 'official',
      category: 'weapon',
      containerCategory: 'cases',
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
    expect(computeTradeUpFloat(0.2, 0.06, 0.8)).toBeCloseTo(0.208, 5)
    expect(computeTradeUpFloat(0.05, 0.0, 0.08)).toBeCloseTo(0.004, 5)
  })
})

describe('Authentic CS2 Trade-Up Engine (standard10 & covert5)', () => {
  it('previews and executes standard10 Trade-Up with exact float scaling, 100% probability sum, and valid EV/ROI', () => {
    const weaponCase =
      officialCases.find(
        (c) =>
          c.items.some((i) => classifyItemRarityTier(i) === 'classified') &&
          c.items.some((i) => classifyItemRarityTier(i) === 'covert'),
      ) ?? officialCases[0]

    const classifiedItem = weaponCase.items.find(
      (i) => classifyItemRarityTier(i) === 'classified',
    )!
    expect(classifiedItem).toBeDefined()

    const inputs = Array.from({ length: 10 }, (_, idx) =>
      makeTradeDropFromItem(weaponCase, classifiedItem, idx, 0.1 + idx * 0.01),
    )

    const preview = previewTradeUpContract(inputs, ALL_CONTAINERS, pricesIndex)
    expect(preview.valid).toBe(true)
    expect(preview.mode).toBe('standard10')
    expect(preview.requiredCount).toBe(10)
    expect(preview.outcomes.length).toBeGreaterThan(0)

    const probSumPct = preview.outcomes.reduce((s, o) => s + o.probability * 100, 0)
    expect(probSumPct).toBeCloseTo(100, 4)

    for (const outcome of preview.outcomes) {
      const expectedFloat = computeTradeUpOutputFloat(
        preview.avgInputFloat,
        outcome.item.minFloat,
        outcome.item.maxFloat,
      )
      expect(outcome.outputFloat).toBeCloseTo(expectedFloat, 6)
      expect(outcome.valueGc).toBeGreaterThan(0)
    }
    expect(preview.evGc).toBeGreaterThan(0)
    expect(preview.roiPct).toBeGreaterThan(0)
    expect(preview.profitChancePct).toBeGreaterThanOrEqual(0)
    expect(preview.profitChancePct).toBeLessThanOrEqual(100)

    const exec = executeTradeUpContract(inputs, ALL_CONTAINERS, pricesIndex, 'test:tradeup:std10')
    expect(exec.ok).toBe(true)
    expect(exec.drop).toBeDefined()
    expect(exec.rolled).toBeDefined()
    expect(exec.drop!.meta?.fromTradeUp).toBe(true)
    expect(exec.drop!.meta?.tradeUpMode).toBe('standard10')
    expect(exec.rolled!.valueGc).toBeGreaterThan(0)
  })

  it('previews and executes covert5 Trade-Up into a ★ Rare Knife/Glove output', () => {
    const weaponCase =
      officialCases.find(
        (c) =>
          c.items.some((i) => classifyItemRarityTier(i) === 'covert') &&
          c.items.some((i) => classifyItemRarityTier(i) === 'rare'),
      ) ?? officialCases[0]

    const covertItem = weaponCase.items.find((i) => classifyItemRarityTier(i) === 'covert')!
    expect(covertItem).toBeDefined()

    const inputs = Array.from({ length: 5 }, (_, idx) =>
      makeTradeDropFromItem(weaponCase, covertItem, idx, 0.08 + idx * 0.01),
    )

    const preview = previewTradeUpContract(inputs, ALL_CONTAINERS, pricesIndex)
    expect(preview.valid).toBe(true)
    expect(preview.mode).toBe('covert5')
    expect(preview.requiredCount).toBe(5)
    expect(preview.outcomes.length).toBeGreaterThan(0)
    expect(preview.outcomes.every((o) => o.item.isRare)).toBe(true)

    const probSumPct = preview.outcomes.reduce((s, o) => s + o.probability * 100, 0)
    expect(probSumPct).toBeCloseTo(100, 4)

    const exec = executeTradeUpContract(inputs, ALL_CONTAINERS, pricesIndex, 'test:tradeup:cov5')
    expect(exec.ok).toBe(true)
    expect(exec.rolled).toBeDefined()
    expect(exec.rolled!.isRare).toBe(true)
    expect(exec.rolled!.name.startsWith('★ ')).toBe(true)
    expect(exec.drop!.meta?.tradeUpMode).toBe('covert5')
  })
})

describe('ROI Bulk Simulator & Collection Codex', () => {
  it('computes analytical ROI stats and simulates bulk opens with consistent totals, topDrops, and P&L curve', () => {
    const targetCase = officialCases.find((c) => c.id === 'crate-4904') ?? officialCases[0]
    const stats = computeContainerRoiStats(targetCase, 100, pricesIndex)
    expect(stats.openCount).toBe(100)
    expect(stats.totalCostGc).toBeCloseTo(targetCase.openPriceGc * 100, 2)
    expect(stats.evPerOpenGc).toBeGreaterThan(0)
    expect(stats.totalEvGc).toBeCloseTo(stats.evPerOpenGc * 100, 1)
    expect(stats.roiPct).toBeGreaterThan(0)
    expect(stats.profitChancePct).toBeGreaterThanOrEqual(0)
    expect(stats.profitChancePct).toBeLessThanOrEqual(100)
    expect(stats.expectedRares).toBeGreaterThan(0)
    expect(stats.expectedCoverts).toBeGreaterThan(0)

    const sim = simulateBulkContainerOpens(targetCase, 50, 'test:bulk:sim', pricesIndex)
    expect(sim.openCount).toBe(50)
    expect(sim.totalSpentGc).toBeCloseTo(targetCase.openPriceGc * 50, 2)
    expect(sim.totalReturnGc).toBeGreaterThan(0)
    expect(sim.netProfitGc).toBeCloseTo(sim.totalReturnGc - sim.totalSpentGc, 2)
    expect(sim.topDrops.length).toBe(6)
    expect(sim.bestDrop).toBeDefined()
    expect(sim.topDrops[0].valueGc).toBe(sim.bestDrop!.valueGc)
    for (let i = 1; i < sim.topDrops.length; i += 1) {
      expect(sim.topDrops[i - 1].valueGc).toBeGreaterThanOrEqual(sim.topDrops[i].valueGc)
    }

    const totalRarityHits = Object.values(sim.rarityCounts).reduce((a, b) => a + b, 0)
    expect(totalRarityHits).toBe(50)
    expect(sim.pnlCurve.length).toBeGreaterThan(0)
    const lastPoint = sim.pnlCurve[sim.pnlCurve.length - 1]
    expect(lastPoint.openIndex).toBe(50)
    expect(lastPoint.netProfitGc).toBeCloseTo(sim.netProfitGc, 2)
  })

  it('builds Collection Codex summary with accurate discovery counts and percentages', () => {
    const emptyCodex = buildCodexSummary([], ALL_CONTAINERS)
    expect(emptyCodex.totalUniqueItems).toBeGreaterThan(1000)
    expect(emptyCodex.discoveredUniqueItems).toBe(0)
    expect(emptyCodex.completionPct).toBe(0)
    expect(emptyCodex.containers.length).toBe(ALL_CONTAINERS.length)

    const firstCase = officialCases[0]
    const firstCapsule = capsules[0]
    const discoveredSample = [
      firstCase.items[0].id,
      firstCase.items[1].name,
      firstCapsule.items[0].id,
    ]

    const codex = buildCodexSummary(discoveredSample, ALL_CONTAINERS)
    expect(codex.discoveredUniqueItems).toBeGreaterThanOrEqual(3)
    expect(codex.completionPct).toBeGreaterThan(0)
    expect(codex.byCategory.cases.discovered).toBeGreaterThanOrEqual(2)
    expect(codex.byCategory.capsules.discovered).toBeGreaterThanOrEqual(1)

    const firstCaseEntry = codex.containers.find((c) => c.containerId === firstCase.id)
    expect(firstCaseEntry).toBeDefined()
    expect(firstCaseEntry!.discoveredItems).toBeGreaterThanOrEqual(2)
    expect(firstCaseEntry!.completionPct).toBeGreaterThan(0)
  })
})

describe('Case Battles · Arena Ruleset Resolution (All 6 Formats & 4 Rulesets)', () => {
  it('resolves Standard and Cursed solo battles accurately', () => {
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
        totalValue: 80,
        lastRoundValue: 70,
        drops: [makeDrop('h1', 10), makeDrop('h2', 70)],
      },
      {
        id: 'bot-0',
        name: 'KestrelBot',
        isHuman: false,
        totalValue: 220,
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
      { id: 'human', name: 'You', isHuman: true, totalValue: 25 },
      { id: 'bot-0', name: 'KestrelBot', isHuman: false, totalValue: 75 },
    ]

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
      { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', totalValue: 70 },
      { id: 'bot-1', name: 'ViperBot', isHuman: false, team: 'B', totalValue: 50 },
      { id: 'bot-2', name: 'ApexBot', isHuman: false, team: 'B', totalValue: 40 },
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
      { id: 'ally-0', name: 'NovaAlly', isHuman: false, team: 'A', totalValue: 30 },
      { id: 'bot-1', name: 'ViperBot', isHuman: false, team: 'B', totalValue: 40 },
      { id: 'bot-2', name: 'ApexBot', isHuman: false, team: 'B', totalValue: 50 },
      { id: 'bot-3', name: 'FrostBot', isHuman: false, team: 'C', totalValue: 100 },
      { id: 'bot-4', name: 'OrionBot', isHuman: false, team: 'C', totalValue: 50 },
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

  it('contains zero third-party brand mentions in CasesGame.tsx', () => {
    const source = readFileSync(resolve(ROOT, 'src/games/showcase/CasesGame.tsx'), 'utf8').toLowerCase()
    const brandA = ['rain', 'bet'].join('')
    const brandB = ['csgo', 'roll'].join('')
    expect(source).not.toContain(brandA)
    expect(source).not.toContain(brandB)
  })
})
