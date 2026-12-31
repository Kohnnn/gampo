import { describe, expect, it } from 'vitest'
import { evaluateSlot, spinSlot, type SlotGrid } from '../../engines/slot/slotMath'
import { SLOT_TEMPLATES, type SlotTemplateId } from '../../engines/slot/slotTemplates'

describe('engines/slot/slotMath', () => {
  const templateIds = Object.keys(SLOT_TEMPLATES) as SlotTemplateId[]

  it('maintains spin invariants across all slot templates', () => {
    for (const templateId of templateIds) {
      const template = SLOT_TEMPLATES[templateId]
      for (let i = 0; i < 15; i += 1) {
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
      }
    }
  })

  it('evaluates 5-of-a-kind payline and wild substitution accurately', () => {
    const template = SLOT_TEMPLATES['vault-rush']
    const ace = template.symbols.find((s) => s.label === 'A')!
    const wild = template.symbols.find((s) => s.kind === 'wild')!
    const ten = template.symbols.find((s) => s.label === '10')!
    const jack = template.symbols.find((s) => s.label === 'J')!

    // Center row (row 1) has A, WILD, A, A, A -> 5-of-a-kind A (payout 5x)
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

    // 4 scatters + 3 bonus + 5 multiplier symbols (capped at +3)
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
    // multiplier = template.multiplier * (1 + 1 [bonus] + 0.5 [4 scatters] + 3 [capped mult]) = 5.5
    expect(evaluation.multiplier).toBe(template.multiplier * 5.5)
    expect(evaluation.totalPayout).toBeGreaterThan(0)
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
