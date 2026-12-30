import { nextRoll } from '../../core/rng'
import type { FairnessReceipt } from '../../core/types'
import { getSlotTemplate, type SlotRollReceipt, type SlotSymbolDefinition, type SlotTemplate, type SlotTemplateId } from './slotTemplates'

export type SlotGrid = string[][]

export interface SlotWin {
  line: number
  symbolId: string
  count: number
  amount: number
  cells: Array<[number, number]>
}

export interface SlotEvaluation {
  stake: number
  totalPayout: number
  multiplier: number
  wins: SlotWin[]
  scatterCount: number
  freeSpinsAwarded: number
  bonusTriggered: boolean
  winningCells: Array<[number, number]>
  fairness: FairnessReceipt
  grid: SlotGrid
}

const linePatterns: Record<number, number[][]> = {
  3: [[1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2]],
  4: [[1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [3, 3, 3, 3, 3], [0, 1, 2, 3, 2], [3, 2, 1, 0, 1]],
  5: [[2, 2, 2, 2, 2, 2], [0, 0, 0, 0, 0, 0], [4, 4, 4, 4, 4, 4], [1, 1, 1, 1, 1, 1], [3, 3, 3, 3, 3, 3], [0, 1, 2, 3, 4, 3], [4, 3, 2, 1, 0, 1]],
}

function weightedSymbol(template: SlotTemplate, roll: number): SlotSymbolDefinition {
  const total = template.symbols.reduce((sum, symbol) => sum + symbol.weight, 0)
  let cursor = Math.min(0.999999999, Math.max(0, roll)) * total
  for (const symbol of template.symbols) {
    cursor -= symbol.weight
    if (cursor <= 0) return symbol
  }
  return template.symbols[template.symbols.length - 1]
}

export function createSlotGrid(templateId: SlotTemplateId | string): SlotRollReceipt {
  const template = getSlotTemplate(templateId)
  let firstFairness: FairnessReceipt | undefined
  const symbols: string[][] = Array.from({ length: template.reels }, (_, column) => (
    Array.from({ length: template.rows }, (_, row) => {
      const fairness = nextRoll(`slot:${template.id}:${column}:${row}`)
      firstFairness ??= fairness
      return weightedSymbol(template, fairness.roll).id
    })
  ))
  return {
    fairness: firstFairness ?? nextRoll(`slot:${template.id}:fallback`),
    templateId: template.id,
    symbols,
  }
}

function symbolAt(template: SlotTemplate, id: string): SlotSymbolDefinition {
  return template.symbols.find((symbol) => symbol.id === id) ?? template.symbols[0]
}

function lineFor(template: SlotTemplate, grid: SlotGrid, pattern: number[], line: number, stake: number): SlotWin | null {
  const first = symbolAt(template, grid[0]?.[pattern[0]] ?? template.symbols[0].id)
  const base = first.kind === 'wild' ? template.symbols.find((symbol) => symbol.kind === 'regular') ?? first : first
  let count = 0
  const cells: Array<[number, number]> = []
  for (let column = 0; column < template.reels; column++) {
    const row = pattern[column] ?? 0
    const symbol = symbolAt(template, grid[column]?.[row] ?? base.id)
    if (symbol.id === base.id || symbol.kind === 'wild' || (column === 0 && first.kind === 'wild')) {
      count += 1
      cells.push([column, row])
    } else break
  }
  const payout = base.payouts[count]
  if (!payout || count < 3) return null
  return { line, symbolId: base.id, count, amount: stake * payout, cells }
}

export function evaluateSlot(templateId: SlotTemplateId | string, grid: SlotGrid, stake = 1, fairness?: FairnessReceipt): SlotEvaluation {
  const template = getSlotTemplate(templateId)
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 1
  const patterns = linePatterns[template.rows] ?? linePatterns[3]
  const wins = patterns
    .map((pattern, line) => lineFor(template, grid, pattern, line, safeStake))
    .filter((win): win is SlotWin => Boolean(win))
  const scatter = template.symbols.find((symbol) => symbol.kind === 'scatter')
  const bonus = template.symbols.find((symbol) => symbol.kind === 'bonus')
  const scatterCount = scatter ? grid.flat().filter((id) => id === scatter.id).length : 0
  const bonusCount = bonus ? grid.flat().filter((id) => id === bonus.id).length : 0
  const multiplierSymbol = template.symbols.find((symbol) => symbol.kind === 'multiplier')
  const multiplierCount = multiplierSymbol ? grid.flat().filter((id) => id === multiplierSymbol.id).length : 0
  const freeSpinsAwarded = scatterCount >= 3 ? template.freeSpinCount + Math.max(0, scatterCount - 3) * 2 : 0
  const multiplier = template.multiplier * (1 + (bonusCount >= 3 ? 1 : 0) + (scatterCount >= 4 ? 0.5 : 0) + Math.min(3, multiplierCount))
  const scatterPayout = scatter?.payouts[scatterCount] ? safeStake * scatter.payouts[scatterCount] : 0
  const totalPayout = (wins.reduce((sum, win) => sum + win.amount, 0) + scatterPayout) * multiplier
  const winningCells = wins.flatMap((win) => win.cells)
  if (scatterCount >= 3) {
    grid.forEach((column, columnIndex) => column.forEach((id, rowIndex) => {
      if (id === scatter?.id) winningCells.push([columnIndex, rowIndex])
    }))
  }
  return {
    stake: safeStake,
    totalPayout,
    multiplier,
    wins,
    scatterCount,
    freeSpinsAwarded,
    bonusTriggered: bonusCount >= 3,
    winningCells,
    fairness: fairness ?? nextRoll(`slot:${template.id}:evaluation`),
    grid,
  }
}

export function spinSlot(templateId: SlotTemplateId | string, stake = 1): SlotEvaluation {
  const roll = createSlotGrid(templateId)
  return evaluateSlot(roll.templateId, roll.symbols, stake, roll.fairness)
}

export const evaluateSpin = spinSlot
