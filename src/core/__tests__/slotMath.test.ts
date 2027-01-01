import { describe, expect, it } from 'vitest'
import { createSlotGrid, evaluateSlot, spinSlot, type SlotGrid } from '../../engines/slot/slotMath'
import { SLOT_TEMPLATES, STANDALONE_SLOT_IDS, type SlotTemplateId } from '../../engines/slot/slotTemplates'

describe('engines/slot/slotMath', () => {
  const templateIds = Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]

  it('registers all 20 standalone slot templates plus Tome of Life', () => {
    expect(STANDALONE_SLOT_IDS).toHaveLength(20)
    expect(templateIds.length).toBeGreaterThanOrEqual(21)
    for (const id of STANDALONE_SLOT_IDS) {
      expect(SLOT_TEMPLATES[id]).toBeDefined()
    }
  })

  it('maintains spin invariants across all slot templates', () => {
    for (const templateId of templateIds) {
      const template = SLOT_TEMPLATES[templateId]
      for (let i = 0; i < 10; i += 1) {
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

  it('evaluates Megaways variable reel heights, waysToWin, and cascades', () => {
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
  })

  it('evaluates Tumble pay-anywhere cluster grids with cascading steps', () => {
    const template = SLOT_TEMPLATES['gates-ascent']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const ten = template.symbols.find((s) => s.label === '10')!
    // Place 9 Aces across the 6x5 board (>= 8 pay-anywhere threshold)
    const grid: SlotGrid = Array.from({ length: template.reels }, (_, col) =>
      Array.from({ length: template.rows }, (_, row) => (col < 3 && row < 3 ? ace.id : ten.id)),
    )

    const evalRes = evaluateSlot('gates-ascent', grid, 10)
    expect(evalRes.mechanicFamily).toBe('tumble')
    expect(evalRes.wins.some((w) => w.symbolId === ace.id && w.count >= 8)).toBe(true)
    expect(evalRes.cascades.length).toBeGreaterThanOrEqual(1)
    expect(evalRes.cascadeMultiplier).toBeGreaterThanOrEqual(1)
    expect(evalRes.totalPayout).toBeGreaterThan(0)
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

    // Verify stickyWildReels and guaranteedScatters grid generation options
    const stickyRoll = createSlotGrid('wanted-revelation', {
      stickyWildReels: [2],
      guaranteedScatters: 3,
    })
    expect(stickyRoll.symbols[2].every((id) => id === wild.id || id === template.symbols.find((s) => s.kind === 'scatter')!.id)).toBe(true)
    const scatterEval = evaluateSlot('wanted-revelation', stickyRoll.symbols, 10)
    expect(scatterEval.scatterCount).toBeGreaterThanOrEqual(3)
    expect(scatterEval.freeSpinsAwarded).toBeGreaterThanOrEqual(template.freeSpinCount)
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
