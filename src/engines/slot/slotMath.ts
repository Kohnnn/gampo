import { nextRoll, type FairnessStream } from '../../core/rng'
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

export function weightedSlotSymbol(template: SlotTemplate, roll: number): SlotSymbolDefinition {
  const total = template.symbols.reduce((sum, symbol) => sum + symbol.weight, 0)
  const clampedRoll = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0
  let cursor = clampedRoll * total
  for (const symbol of template.symbols) {
    cursor -= symbol.weight
    if (cursor <= 0) return symbol
  }
  return template.symbols[template.symbols.length - 1]
}

export function createSlotGrid(
  templateId: SlotTemplateId | string,
  stream?: Pick<FairnessStream, 'nextRoll'>,
): SlotRollReceipt {
  const template = getSlotTemplate(templateId)
  const rollSource = stream ?? { nextRoll }
  let firstFairness: FairnessReceipt | undefined
  const symbols: string[][] = Array.from({ length: template.reels }, (_, column) => (
    Array.from({ length: template.rows }, (_, row) => {
      const fairness = rollSource.nextRoll(`slot:${template.id}:${column}:${row}`)
      firstFairness ??= fairness
      return weightedSlotSymbol(template, fairness.roll).id
    })
  ))
  return {
    fairness: firstFairness ?? rollSource.nextRoll(`slot:${template.id}:fallback`),
    templateId: template.id,
    symbols,
  }
}

function symbolAt(template: SlotTemplate, id: string): SlotSymbolDefinition {
  return template.symbols.find((symbol) => symbol.id === id) ?? template.symbols[0]
}

function payoutForCount(symbol: SlotSymbolDefinition, count: number): number {
  if (count < 3) return 0
  if (symbol.payouts[count] !== undefined) return symbol.payouts[count]
  const keys = Object.keys(symbol.payouts)
    .map(Number)
    .filter((k) => Number.isFinite(k) && k <= count)
  if (keys.length === 0) return 0
  const bestKey = Math.max(...keys)
  return symbol.payouts[bestKey] ?? 0
}

function lineFor(template: SlotTemplate, grid: SlotGrid, pattern: number[], line: number, stake: number): SlotWin | null {
  const lineSymbols = Array.from({ length: template.reels }, (_, column) => {
    const row = pattern[column] ?? 0
    return symbolAt(template, grid[column]?.[row] ?? template.symbols[0].id)
  })
  // Resolve leading wilds to the first non-wild symbol along the payline
  // (or the wild symbol itself if every position on the payline is wild).
  const base = lineSymbols.find((symbol) => symbol.kind !== 'wild') ?? lineSymbols[0]
  let count = 0
  const cells: Array<[number, number]> = []
  for (let column = 0; column < template.reels; column++) {
    const row = pattern[column] ?? 0
    const symbol = lineSymbols[column]
    if (symbol.id === base.id || symbol.kind === 'wild') {
      count += 1
      cells.push([column, row])
    } else break
  }
  const payout = payoutForCount(base, count)
  if (!payout || count < 3) return null
  return { line, symbolId: base.id, count, amount: stake * payout, cells }
}

export function evaluateSlot(
  templateId: SlotTemplateId | string,
  grid: SlotGrid,
  stake = 1,
  fairness?: FairnessReceipt,
): SlotEvaluation {
  const template = getSlotTemplate(templateId)
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 0
  const patterns = linePatterns[template.rows] ?? linePatterns[3]
  const wins = safeStake > 0
    ? patterns
        .map((pattern, line) => lineFor(template, grid, pattern, line, safeStake))
        .filter((win): win is SlotWin => Boolean(win))
    : []
  const scatter = template.symbols.find((symbol) => symbol.kind === 'scatter')
  const bonus = template.symbols.find((symbol) => symbol.kind === 'bonus')
  const scatterCount = scatter ? grid.flat().filter((id) => id === scatter.id).length : 0
  const bonusCount = bonus ? grid.flat().filter((id) => id === bonus.id).length : 0
  const multiplierSymbol = template.symbols.find((symbol) => symbol.kind === 'multiplier')
  const multiplierCount = multiplierSymbol ? grid.flat().filter((id) => id === multiplierSymbol.id).length : 0
  const freeSpinsAwarded = scatterCount >= 3 ? template.freeSpinCount + Math.max(0, scatterCount - 3) * 2 : 0
  const multiplier = template.multiplier * (1 + (bonusCount >= 3 ? 1 : 0) + (scatterCount >= 4 ? 0.5 : 0) + Math.min(3, multiplierCount))
  const scatterMult = scatter ? payoutForCount(scatter, scatterCount) : 0
  const scatterPayout = safeStake > 0 && scatterMult > 0 ? safeStake * scatterMult : 0
  const totalPayout = safeStake > 0
    ? (wins.reduce((sum, win) => sum + win.amount, 0) + scatterPayout) * multiplier
    : 0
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

export function spinSlot(
  templateId: SlotTemplateId | string,
  stake = 1,
  stream?: Pick<FairnessStream, 'nextRoll'>,
): SlotEvaluation {
  const roll = createSlotGrid(templateId, stream)
  return evaluateSlot(roll.templateId, roll.symbols, stake, roll.fairness)
}

export const evaluateSpin = spinSlot
