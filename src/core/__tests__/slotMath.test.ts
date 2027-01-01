/// <reference types="node" />
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSlotGrid, evaluateSlot, spinSlot, type SlotGrid } from '../../engines/slot/slotMath'
import { SLOT_TEMPLATES, STANDALONE_SLOT_IDS, type SlotTemplateId } from '../../engines/slot/slotTemplates'

const PUBLIC_DIR = resolve(process.cwd(), 'public')

describe('engines/slot/slotMath', () => {
  const templateIds = Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]

  it('registers all 20 standalone slot templates plus Tome of Life (21 total)', () => {
    expect(STANDALONE_SLOT_IDS).toHaveLength(20)
    expect(templateIds).toHaveLength(21)
    for (const id of STANDALONE_SLOT_IDS) {
      expect(SLOT_TEMPLATES[id]).toBeDefined()
    }
    expect(SLOT_TEMPLATES['tome-of-life']).toBeDefined()
  })

  it('validates every symbol sprite URL across all 21 slot templates exists on disk with zero atlas strips', () => {
    const atlasStripPattern = /\/slot-rank-[^/]+(?<!-(?:A|K|Q|J|10))\.webp$/
    let totalSymbolsChecked = 0

    for (const templateId of templateIds) {
      const template = SLOT_TEMPLATES[templateId]
      expect(template.symbols.length).toBeGreaterThanOrEqual(12)
      for (const sym of template.symbols) {
        totalSymbolsChecked += 1
        expect(atlasStripPattern.test(sym.asset), `Atlas strip URL detected: ${sym.asset}`).toBe(false)
        const diskPath = resolve(PUBLIC_DIR, sym.asset.replace(/^\//, ''))
        expect(existsSync(diskPath), `Missing sprite on disk for ${templateId}/${sym.id}: ${sym.asset}`).toBe(true)
      }
    }

    expect(totalSymbolsChecked).toBe(21 * 12)
  })

  it('maintains spin invariants across all 21 slot templates', () => {
    for (const templateId of templateIds) {
      const template = SLOT_TEMPLATES[templateId]
      for (let i = 0; i < 8; i += 1) {
        const result = spinSlot(templateId, 10)
        expect(result.stake).toBe(10)
        expect(result.grid).toHaveLength(template.reels)
        for (const reel of result.grid) {
          expect(reel).toHaveLength(template.rows)
        }
        expect(result.totalPayout).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(result.totalPayout)).toBe(true)
        expect(result.multiplier).toBeGreaterThanOrEqual(template.multiplier)
        expect(result.multiplier).toBeLessThanOrEqual(template.multiplier * 5.5)
        expect(result.fairness.nonce).toBeGreaterThan(0)
        expect(result.mechanicFamily).toBe(template.mechanicFamily)
      }
    }
  })

  it('evaluates 5-of-a-kind payline and wild substitution accurately', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [ten.id, ace.id, jack.id],
      [jack.id, wild.id, ten.id],
      [ten.id, ace.id, jack.id],
      [jack.id, ace.id, ten.id],
      [ten.id, ace.id, jack.id],
    ]

    const evaluation = evaluateSlot('vault-rush', grid, 20)
    expect(evaluation.wins.length).toBeGreaterThanOrEqual(1)
    expect(evaluation.wins[0]).toMatchObject({
      line: 0,
      symbolId: ace.id,
      count: 5,
      amount: 20 * ace.payouts[5],
    })
    expect(evaluation.totalPayout).toBe(20 * ace.payouts[5] * evaluation.multiplier)
  })

  it('handles scatters, free spins, bonus triggers, and caps multiplier symbols', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const scatter = template.symbols.find((s) => s.kind === 'scatter')!
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const mult = template.symbols.find((s) => s.kind === 'multiplier')!
    const ten = template.symbols.find((s) => s.label === '10')!

    const grid: SlotGrid = [
      [scatter.id, bonus.id, mult.id],
      [scatter.id, bonus.id, mult.id],
      [scatter.id, bonus.id, mult.id],
      [scatter.id, ten.id, mult.id],
      [ten.id, ten.id, mult.id],
    ]

    const evaluation = evaluateSlot('vault-rush', grid, 10)
    expect(evaluation.scatterCount).toBe(4)
    expect(evaluation.freeSpinsAwarded).toBe(template.freeSpinCount + 2)
    expect(evaluation.bonusTriggered).toBe(true)
    expect(evaluation.multiplier).toBe(template.multiplier * 5.5)
    expect(evaluation.totalPayout).toBeGreaterThan(0)
  })

  it('evaluates Megaways variable reel heights, waysToWin, and cascades on phoenix-megaways', () => {
    const template = SLOT_TEMPLATES['phoenix-megaways']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const king = template.symbols.find((s) => s.label === 'K')!
    const reelHeights = [3, 4, 3, 2, 5, 4]
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => (col < 4 && row < 2 ? ace.id : king.id)),
    )

    const evalRes = evaluateSlot('phoenix-megaways', grid, 10, undefined, { reelHeights })
    expect(evalRes.mechanicFamily).toBe('megaways')
    expect(evalRes.waysToWin).toBe(3 * 4 * 3 * 2 * 5 * 4)
    expect(evalRes.wins.length).toBeGreaterThan(0)
    expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
    expect(evalRes.totalPayout).toBeGreaterThan(0)

    const rolled = createSlotGrid('phoenix-megaways')
    expect(rolled.reelHeights).toHaveLength(6)
    for (const h of rolled.reelHeights) {
      expect(h).toBeGreaterThanOrEqual(template.minRows!)
      expect(h).toBeLessThanOrEqual(template.maxRows!)
    }
  })

  it('transforms mystery bonus symbols into matching hero symbols on mansion-megaways', () => {
    const template = SLOT_TEMPLATES['mansion-megaways']
    const bonus = template.symbols.find((s) => s.kind === 'bonus')!
    const hero = template.symbols.find((s) => s.id.endsWith('-hero'))!
    const ten = template.symbols.find((s) => s.label === '10')!
    const reelHeights = [3, 3, 3, 3, 3, 3]
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => (col < 4 && row === 0 ? bonus.id : ten.id)),
    )

    const evalRes = evaluateSlot('mansion-megaways', grid, 10, undefined, { reelHeights })
    expect(evalRes.mechanicFamily).toBe('megaways')
    expect(evalRes.wins.some((w) => w.symbolId === hero.id && w.count >= 4)).toBe(true)
    expect(evalRes.totalPayout).toBeGreaterThan(0)
  })

  it('evaluates Tumble pay-anywhere cluster grids with cascading steps on gates-ascent and gummy-drops', () => {
    for (const id of ['gates-ascent', 'gummy-drops'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const ten = template.symbols.find((s) => s.label === '10')!
      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => (col < 3 && row < 3 ? ace.id : ten.id)),
      )

      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.mechanicFamily).toBe('tumble')
      expect(evalRes.wins.some((w) => w.symbolId === ace.id && w.count >= 8)).toBe(true)
      expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
      expect(evalRes.cascadeMultiplier).toBeGreaterThanOrEqual(1)
      expect(evalRes.totalPayout).toBeGreaterThan(0)
    }
  })

  it('evaluates 5x4 tumble cascade slots with threshold >= 6 clusters', () => {
    for (const id of ['bassline-bonus', 'mummy-cascade', 'coop-cluck', 'forge-anvil'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const ten = template.symbols.find((s) => s.label === '10')!
      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => (col < 3 && row < 2 ? ace.id : ten.id)),
      )
      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.mechanicFamily).toBe('tumble')
      expect(evalRes.wins.some((w) => w.symbolId === ace.id && w.count >= 6)).toBe(true)
      expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
      expect(evalRes.totalPayout).toBeGreaterThan(0)
    }
  })

  it('expands full wild reels and applies duel multipliers for expanding-wilds templates', () => {
    const template = SLOT_TEMPLATES['wanted-revelation']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    const grid: SlotGrid = [
      [ace.id, ace.id, ace.id, jack.id, jack.id],
      [jack.id, wild.id, jack.id, jack.id, jack.id],
      [ace.id, ace.id, ace.id, jack.id, jack.id],
      [jack.id, jack.id, ace.id, jack.id, jack.id],
      [jack.id, jack.id, jack.id, jack.id, jack.id],
    ]

    const evalRes = evaluateSlot('wanted-revelation', grid, 10)
    expect(evalRes.mechanicFamily).toBe('expanding-wilds')
    expect(evalRes.expandedWildReels).toEqual([1])
    expect(evalRes.duelMultipliers).toHaveLength(1)
    expect(evalRes.duelMultipliers[0].column).toBe(1)
    expect(evalRes.duelMultipliers[0].value).toBeGreaterThanOrEqual(2)
    expect(evalRes.totalPayout).toBeGreaterThan(0)

    const stickyRoll = createSlotGrid('wanted-revelation', {
      stickyWildReels: [2],
      guaranteedScatters: 3,
    })
    expect(
      stickyRoll.symbols[2].every(
        (id) => id === wild.id || id === template.symbols.find((s) => s.kind === 'scatter')!.id,
      ),
    ).toBe(true)
    const scatterEval = evaluateSlot('wanted-revelation', stickyRoll.symbols, 10)
    expect(scatterEval.scatterCount).toBeGreaterThanOrEqual(3)
    expect(scatterEval.freeSpinsAwarded).toBeGreaterThanOrEqual(template.freeSpinCount)
  })

  it('expands wild columns across all expanding-wilds titles including blue-samurai and iron-fist', () => {
    for (const id of ['blue-samurai', 'dust-rail', 'storm-banner', 'ghostblade-strike', 'iron-fist', 'miko-spirit'] as const) {
      const template = SLOT_TEMPLATES[id]
      const ace = template.symbols.find((s) => s.label === 'A')!
      const wild = template.symbols.find((s) => s.kind === 'wild')!
      const ten = template.symbols.find((s) => s.label === '10')!

      const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
        Array.from({ length: template.rows }, (_, row) => {
          if (col === 1 && row === 2) return wild.id
          if (col === 2 && row === 0) return wild.id
          return row === 1 && col <= 3 ? ace.id : ten.id
        }),
      )

      const evalRes = evaluateSlot(id, grid, 10)
      expect(evalRes.expandedWildReels).toEqual([1, 2])
      expect(evalRes.duelMultipliers).toHaveLength(2)
      expect(evalRes.totalPayout).toBeGreaterThan(0)
    }
  })

  it('collects money/vault values across all collector templates when Wild or 3+ Bonus land', () => {
    for (const id of ['vault-rush', 'river-catcher', 'bass-bayou'] as const) {
      const template = SLOT_TEMPLATES[id]
      const bonus = template.symbols.find((s) => s.kind === 'bonus')!
      const wild = template.symbols.find((s) => s.kind === 'wild')!
      const ten = template.symbols.find((s) => s.label === '10')!
      const jack = template.symbols.find((s) => s.label === 'J')!

      const gridWithWild: SlotGrid = [
        [bonus.id, ten.id, jack.id],
        [jack.id, wild.id, ten.id],
        [ten.id, bonus.id, jack.id],
        [jack.id, ten.id, ten.id],
        [ten.id, jack.id, ten.id],
      ]
      const withWildRes = evaluateSlot(id, gridWithWild, 10)
      expect(withWildRes.mechanicFamily).toBe('collector')
      expect(withWildRes.collectedValues).toHaveLength(2)
      expect(withWildRes.collectorTotal).toBeGreaterThan(0)
      expect(withWildRes.totalPayout).toBeGreaterThanOrEqual(withWildRes.collectorTotal)

      const gridNoCollector: SlotGrid = [
        [bonus.id, ten.id, jack.id],
        [jack.id, ten.id, ten.id],
        [ten.id, jack.id, jack.id],
        [jack.id, ten.id, ten.id],
        [ten.id, jack.id, ten.id],
      ]
      const noCollectorRes = evaluateSlot(id, gridNoCollector, 10)
      expect(noCollectorRes.collectedValues).toHaveLength(1)
      expect(noCollectorRes.collectorTotal).toBe(0)
    }
  })

  it('computes scatter anticipationReels for columns following 2 landed scatters', () => {
    const template = SLOT_TEMPLATES['scarab-spin']
    const scatter = template.symbols.find((s) => s.kind === 'scatter')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = [
      [scatter.id, ten.id, ten.id],
      [ten.id, scatter.id, ten.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
      [ten.id, ten.id, ten.id],
    ]
    const evalRes = evaluateSlot('scarab-spin', grid, 10)
    expect(evalRes.scatterCount).toBe(2)
    expect(evalRes.anticipationReels).toEqual([2, 3, 4])
  })

  it('evaluates tome-of-life 5x3 template with persistent multiplier scaling', () => {
    const template = SLOT_TEMPLATES['tome-of-life']
    expect(template.reels).toBe(5)
    expect(template.rows).toBe(3)
    const ace = template.symbols.find((s) => s.label === 'A')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const grid: SlotGrid = [
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
      [ten.id, ace.id, ten.id],
    ]
    const baseEval = evaluateSlot('tome-of-life', grid, 10, undefined, { persistentMultiplier: 1 })
    const boostedEval = evaluateSlot('tome-of-life', grid, 10, undefined, { persistentMultiplier: 3 })
    expect(boostedEval.totalPayout).toBeCloseTo(baseEval.totalPayout * 3, 5)
    expect(boostedEval.effectiveMultiplier).toBe(baseEval.effectiveMultiplier * 3)
  })

  it('returns zero payout on a non-winning grid', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const [a, k, q, j, ten] = template.symbols
    const grid: SlotGrid = [
      [a.id, k.id, q.id],
      [j.id, ten.id, a.id],
      [k.id, q.id, j.id],
      [ten.id, a.id, k.id],
      [q.id, j.id, ten.id],
    ]

    const evaluation = evaluateSlot('vault-rush', grid, 15)
    expect(evaluation.wins).toEqual([])
    expect(evaluation.scatterCount).toBe(0)
    expect(evaluation.freeSpinsAwarded).toBe(0)
    expect(evaluation.bonusTriggered).toBe(false)
    expect(evaluation.totalPayout).toBe(0)
  })
})
