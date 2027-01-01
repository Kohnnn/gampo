import { nextRoll, type FairnessStream } from '../../core/rng'
import type { FairnessReceipt } from '../../core/types'
import {
  getSlotTemplate,
  type SlotMechanicFamily,
  type SlotRollReceipt,
  type SlotSymbolDefinition,
  type SlotTemplate,
  type SlotTemplateId,
} from './slotTemplates'

export type SlotGrid = string[][]

export interface SlotWin {
  line: number
  symbolId: string
  count: number
  amount: number
  cells: Array<[number, number]>
}

export interface SlotCascadeStep {
  step: number
  grid: SlotGrid
  wins: SlotWin[]
  winningCells: Array<[number, number]>
  cascadeMultiplier: number
  stepPayout: number
}

export interface SlotDuelMultiplier {
  column: number
  value: number
}

export interface SlotCollectedValue {
  column: number
  row: number
  value: number
}

export type SlotRollSource = Pick<FairnessStream, 'nextRoll'>

export interface SpinSlotOptions {
  persistentMultiplier?: number
  freeSpin?: boolean
  guaranteedScatters?: number
  stickyWildReels?: number[]
  stream?: SlotRollSource
}

export interface SlotEvaluation {
  stake: number
  totalPayout: number
  multiplier: number
  effectiveMultiplier: number
  wins: SlotWin[]
  scatterCount: number
  freeSpinsAwarded: number
  bonusTriggered: boolean
  winningCells: Array<[number, number]>
  fairness: FairnessReceipt
  grid: SlotGrid
  mechanicFamily: SlotMechanicFamily
  reelHeights: number[]
  waysToWin: number
  cascades: SlotCascadeStep[]
  cascadeMultiplier: number
  expandedWildReels: number[]
  duelMultipliers: SlotDuelMultiplier[]
  collectedValues: SlotCollectedValue[]
  collectorTotal: number
  anticipationReels: number[]
}

const linePatterns: Record<number, number[][]> = {
  3: [
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0],
    [2, 2, 2, 2, 2],
    [0, 1, 2, 1, 0],
    [2, 1, 0, 1, 2],
  ],
  4: [
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0],
    [2, 2, 2, 2, 2],
    [3, 3, 3, 3, 3],
    [0, 1, 2, 3, 2],
    [3, 2, 1, 0, 1],
    [1, 0, 1, 2, 1],
    [2, 3, 2, 1, 2],
  ],
  5: [
    [2, 2, 2, 2, 2, 2],
    [0, 0, 0, 0, 0, 0],
    [4, 4, 4, 4, 4, 4],
    [1, 1, 1, 1, 1, 1],
    [3, 3, 3, 3, 3, 3],
    [0, 1, 2, 3, 4, 3],
    [4, 3, 2, 1, 0, 1],
  ],
  6: [
    [2, 2, 2, 2, 2, 2],
    [0, 0, 0, 0, 0, 0],
    [3, 3, 3, 3, 3, 3],
    [1, 1, 1, 1, 1, 1],
    [4, 4, 4, 4, 4, 4],
    [5, 5, 5, 5, 5, 5],
  ],
}

const CASCADE_LADDER = [1, 2, 3, 5, 8, 12] as const
const DUEL_POOL_STANDARD = [2, 3, 5, 10, 25] as const
const DUEL_POOL_HIGH = [2, 5, 10, 25, 50, 100] as const

function isRollSource(value: SpinSlotOptions | SlotRollSource | undefined): value is SlotRollSource {
  return Boolean(value && typeof (value as SlotRollSource).nextRoll === 'function')
}

function normalizeSpinOptions(optionsOrStream?: SpinSlotOptions | SlotRollSource): SpinSlotOptions {
  if (!optionsOrStream) return {}
  if (isRollSource(optionsOrStream)) return { stream: optionsOrStream }
  return optionsOrStream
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

function rollReelHeights(template: SlotTemplate, rollSource: SlotRollSource): number[] {
  if (template.mechanicFamily === 'megaways' && template.minRows && template.maxRows) {
    const span = template.maxRows - template.minRows + 1
    return Array.from({ length: template.reels }, (_, column) => {
      const r = rollSource.nextRoll(`slot:${template.id}:megaways-height:${column}`).roll
      return template.minRows! + Math.min(span - 1, Math.floor(r * span))
    })
  }
  return Array.from({ length: template.reels }, () => template.rows)
}

export function createSlotGrid(
  templateId: SlotTemplateId | string,
  optionsOrStream?: SpinSlotOptions | SlotRollSource,
): SlotRollReceipt {
  const template = getSlotTemplate(templateId)
  const options = normalizeSpinOptions(optionsOrStream)
  const rollSource: SlotRollSource = options.stream ?? { nextRoll }
  const reelHeights = rollReelHeights(template, rollSource)
  let firstFairness: FairnessReceipt | undefined
  const symbols: string[][] = Array.from({ length: template.reels }, (_, column) => (
    Array.from({ length: template.rows }, (_, row) => {
      const fairness = rollSource.nextRoll(`slot:${template.id}:${column}:${row}`)
      firstFairness ??= fairness
      return weightedSlotSymbol(template, fairness.roll).id
    })
  ))

  // Apply sticky wild reels during Free Spins for expanding-wilds titles
  const wildSym = template.symbols.find((s) => s.kind === 'wild')
  if (wildSym && options.stickyWildReels?.length) {
    for (const col of options.stickyWildReels) {
      if (col >= 0 && col < template.reels) {
        const activeRows = reelHeights[col] ?? template.rows
        for (let r = 0; r < activeRows; r++) {
          symbols[col][r] = wildSym.id
        }
      }
    }
  }

  // Practice Feature Trigger: deterministically place guaranteed scatters on distinct reels
  const scatterSym = template.symbols.find((s) => s.kind === 'scatter')
  const neededScatters = Math.min(template.reels, Math.max(0, options.guaranteedScatters ?? 0))
  if (scatterSym && neededScatters > 0) {
    for (let i = 0; i < neededScatters; i++) {
      const col = Math.min(template.reels - 1, Math.floor((i * template.reels) / neededScatters))
      const maxRow = Math.max(1, reelHeights[col] ?? template.rows)
      const row = Math.min(maxRow - 1, Math.floor(rollSource.nextRoll(`slot:${template.id}:feature-scatter:${i}`).roll * maxRow))
      symbols[col][row] = scatterSym.id
    }
  }

  return {
    fairness: firstFairness ?? rollSource.nextRoll(`slot:${template.id}:fallback`),
    templateId: template.id,
    symbols,
    reelHeights,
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

function evaluateMegawaysGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  reelHeights: number[],
  stake: number,
): SlotWin[] {
  const wins: SlotWin[] = []
  const regularSymbols = template.symbols.filter((s) => s.kind === 'regular')
  let lineIndex = 0
  for (const sym of regularSymbols) {
    let consecutiveReels = 0
    let waysCount = 1
    const cells: Array<[number, number]> = []
    for (let col = 0; col < template.reels; col++) {
      const activeH = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
      const colMatches: Array<[number, number]> = []
      for (let row = 0; row < activeH; row++) {
        const cellSym = symbolAt(template, grid[col][row])
        if (cellSym.id === sym.id || cellSym.kind === 'wild') {
          colMatches.push([col, row])
        }
      }
      if (colMatches.length > 0) {
        consecutiveReels += 1
        waysCount *= colMatches.length
        cells.push(...colMatches)
      } else {
        break
      }
    }
    const basePay = payoutForCount(sym, consecutiveReels)
    if (consecutiveReels >= 3 && basePay > 0) {
      // Scale ways cleanly so multi-way hits feel exciting without exploding variance
      const waysScale = 1 + Math.min(8, Math.log2(Math.max(1, waysCount)))
      wins.push({
        line: lineIndex++,
        symbolId: sym.id,
        count: consecutiveReels,
        amount: stake * basePay * (waysScale * 0.45),
        cells,
      })
    }
  }
  return wins
}

function evaluateClusterGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  stake: number,
): SlotWin[] {
  const counts = new Map<string, Array<[number, number]>>()
  const wildCells: Array<[number, number]> = []
  for (let col = 0; col < template.reels; col++) {
    for (let row = 0; row < template.rows; row++) {
      const sym = symbolAt(template, grid[col]?.[row] ?? '')
      if (sym.kind === 'wild') {
        wildCells.push([col, row])
      } else if (sym.kind === 'regular') {
        const list = counts.get(sym.id) ?? []
        list.push([col, row])
        counts.set(sym.id, list)
      }
    }
  }

  const threshold = template.reels >= 6 ? 8 : 6
  const wins: SlotWin[] = []
  let lineIndex = 0
  for (const [symbolId, positions] of counts.entries()) {
    const combinedCount = positions.length + wildCells.length
    if (combinedCount >= threshold) {
      const sym = symbolAt(template, symbolId)
      const tier = combinedCount >= threshold + 4 ? 5 : combinedCount >= threshold + 2 ? 4 : 3
      const pay = payoutForCount(sym, tier) || sym.payouts[3] || 0.5
      wins.push({
        line: lineIndex++,
        symbolId,
        count: combinedCount,
        amount: stake * pay,
        cells: [...positions, ...wildCells],
      })
    }
  }

  // Fallback to standard paylines if no pay-anywhere cluster hit
  if (wins.length === 0) {
    const patterns = linePatterns[template.rows] ?? linePatterns[3]
    for (let i = 0; i < patterns.length; i++) {
      const hit = lineFor(template, grid, patterns[i], i, stake)
      if (hit) wins.push(hit)
    }
  }
  return wins
}

function computeAnticipationReels(template: SlotTemplate, grid: SlotGrid, reelHeights: number[]): number[] {
  const scatter = template.symbols.find((s) => s.kind === 'scatter')
  if (!scatter) return []
  let seen = 0
  const anticipation: number[] = []
  for (let col = 0; col < template.reels; col++) {
    if (seen >= 2) anticipation.push(col)
    const activeH = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
    for (let row = 0; row < activeH; row++) {
      if (grid[col]?.[row] === scatter.id) seen += 1
    }
  }
  return anticipation
}

function dropCascadeGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  winningCells: Array<[number, number]>,
  reelHeights: number[],
  stepIndex: number,
  rollSource: SlotRollSource,
): SlotGrid {
  const removeSet = new Set(winningCells.map(([c, r]) => `${c}:${r}`))
  return grid.map((col, colIndex) => {
    const activeH = Math.min(reelHeights[colIndex] ?? template.rows, col.length)
    const survivors: string[] = []
    for (let row = 0; row < activeH; row++) {
      if (!removeSet.has(`${colIndex}:${row}`)) survivors.push(col[row])
    }
    const missing = activeH - survivors.length
    const incoming: string[] = Array.from({ length: missing }, (_, idx) => {
      const r = rollSource.nextRoll(`slot:${template.id}:cascade:${stepIndex}:${colIndex}:${idx}`).roll
      return weightedSlotSymbol(template, r).id
    })
    const tail = col.slice(activeH)
    return [...incoming, ...survivors, ...tail]
  })
}

export function evaluateSlot(
  templateId: SlotTemplateId | string,
  grid: SlotGrid,
  stake = 1,
  fairness?: FairnessReceipt,
  options?: {
    reelHeights?: number[]
    persistentMultiplier?: number
    allowCascades?: boolean
    stream?: SlotRollSource
  },
): SlotEvaluation {
  const template = getSlotTemplate(templateId)
  const rollSource: SlotRollSource = options?.stream ?? { nextRoll }
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 0
  const reelHeights = options?.reelHeights ?? Array.from({ length: template.reels }, () => template.rows)
  const waysToWin =
    template.mechanicFamily === 'megaways'
      ? reelHeights.reduce((prod, h) => prod * h, 1)
      : (linePatterns[template.rows] ?? linePatterns[3]).length

  // Expanding / Duel Wilds: expand wild columns & assign duel multipliers
  const expandedWildReels: number[] = []
  const duelMultipliers: SlotDuelMultiplier[] = []
  const workingGrid: SlotGrid = grid.map((col) => [...col])

  if (template.mechanicFamily === 'expanding-wilds') {
    const wildSym = template.symbols.find((s) => s.kind === 'wild')
    const pool = (template.duelMaxMultiplier ?? 25) >= 100 ? DUEL_POOL_HIGH : DUEL_POOL_STANDARD
    if (wildSym) {
      for (let col = 0; col < template.reels; col++) {
        const hasWild = workingGrid[col]?.some((id) => id === wildSym.id)
        if (hasWild) {
          expandedWildReels.push(col)
          for (let row = 0; row < template.rows; row++) {
            workingGrid[col][row] = wildSym.id
          }
          const roll = rollSource.nextRoll(`slot:${template.id}:duel-mult:${col}`).roll
          const idx = Math.min(pool.length - 1, Math.floor(Math.pow(roll, 3.2) * pool.length))
          duelMultipliers.push({ column: col, value: pool[idx] })
        }
      }
    }
  }

  // Mansion Megaways mystery reveal: transform bonus cells into a single matching premium symbol
  if (template.id === 'mansion-megaways') {
    const bonusSym = template.symbols.find((s) => s.kind === 'bonus')
    const heroSym = template.symbols.find((s) => s.id.endsWith('-hero')) ?? template.symbols[0]
    if (bonusSym && workingGrid.some((col, c) => col.slice(0, reelHeights[c]).includes(bonusSym.id))) {
      for (let col = 0; col < template.reels; col++) {
        for (let row = 0; row < (reelHeights[col] ?? template.rows); row++) {
          if (workingGrid[col][row] === bonusSym.id) {
            workingGrid[col][row] = heroSym.id
          }
        }
      }
    }
  }

  // Evaluate wins according to template mechanic family
  const evaluateOnce = (g: SlotGrid): SlotWin[] => {
    if (safeStake <= 0) return []
    if (template.mechanicFamily === 'megaways') {
      return evaluateMegawaysGrid(template, g, reelHeights, safeStake)
    }
    if (template.mechanicFamily === 'tumble') {
      return evaluateClusterGrid(template, g, safeStake)
    }
    const patterns = linePatterns[template.rows] ?? linePatterns[3]
    return patterns
      .map((pattern, line) => lineFor(template, g, pattern, line, safeStake))
      .filter((win): win is SlotWin => Boolean(win))
  }

  const wins = evaluateOnce(workingGrid)

  // Scatters, bonus, and multiplier symbols across active cells
  const activeFlat: string[] = []
  for (let col = 0; col < template.reels; col++) {
    const h = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
    for (let row = 0; row < h; row++) {
      activeFlat.push(grid[col][row])
    }
  }

  const scatter = template.symbols.find((symbol) => symbol.kind === 'scatter')
  const bonus = template.symbols.find((symbol) => symbol.kind === 'bonus')
  const multiplierSymbol = template.symbols.find((symbol) => symbol.kind === 'multiplier')
  const wildSymbol = template.symbols.find((symbol) => symbol.kind === 'wild')

  const scatterCount = scatter ? activeFlat.filter((id) => id === scatter.id).length : 0
  const bonusCount = bonus ? activeFlat.filter((id) => id === bonus.id).length : 0
  const multiplierCount = multiplierSymbol ? activeFlat.filter((id) => id === multiplierSymbol.id).length : 0
  const wildCount = wildSymbol ? activeFlat.filter((id) => id === wildSymbol.id).length : 0

  const freeSpinsAwarded = scatterCount >= 3 ? template.freeSpinCount + Math.max(0, scatterCount - 3) * 2 : 0
  // Keep base multiplier formula invariant for deterministic unit tests (1..5.5)
  const multiplier = template.multiplier * (1 + (bonusCount >= 3 ? 1 : 0) + (scatterCount >= 4 ? 0.5 : 0) + Math.min(3, multiplierCount))
  const scatterMult = scatter ? payoutForCount(scatter, scatterCount) : 0
  const scatterPayout = safeStake > 0 && scatterMult > 0 ? safeStake * scatterMult : 0

  // Collector & Hold-and-Win money values
  const collectedValues: SlotCollectedValue[] = []
  let collectorTotal = 0
  if (template.mechanicFamily === 'collector' && template.collectorValues?.length) {
    const valuePool = template.collectorValues
    for (let col = 0; col < template.reels; col++) {
      for (let row = 0; row < template.rows; row++) {
        const id = grid[col]?.[row]
        if (id === bonus?.id || id === multiplierSymbol?.id) {
          const r = rollSource.nextRoll(`slot:${template.id}:collect:${col}:${row}`).roll
          const valIdx = Math.min(valuePool.length - 1, Math.floor(Math.pow(r, 1.5) * valuePool.length))
          collectedValues.push({ column: col, row, value: valuePool[valIdx] })
        }
      }
    }
    if (safeStake > 0 && collectedValues.length > 0 && (wildCount > 0 || collectedValues.length >= 3)) {
      collectorTotal = collectedValues.reduce((sum, item) => sum + item.value * safeStake, 0)
    }
  }

  // Duel wild multiplier boost
  const duelBoost =
    duelMultipliers.length > 0 && wins.length > 0
      ? duelMultipliers.reduce((sum, d) => sum + d.value, 0)
      : 1

  const persistentMult = Math.max(1, options?.persistentMultiplier ?? 1)

  // Cascading tumbles for tumble & megaways families
  const cascades: SlotCascadeStep[] = []
  let cascadeTotalPayout = 0
  let maxCascadeMultiplier = 1
  const canCascade =
    safeStake > 0 &&
    (options?.allowCascades ?? true) &&
    (template.mechanicFamily === 'tumble' || template.mechanicFamily === 'megaways')

  if (canCascade && wins.length > 0) {
    let stepGrid = workingGrid.map((c) => [...c])
    let stepWins = wins
    let stepIdx = 0
    while (stepWins.length > 0 && stepIdx < CASCADE_LADDER.length) {
      const stepMult = CASCADE_LADDER[stepIdx]
      maxCascadeMultiplier = stepMult
      const stepWinCells = stepWins.flatMap((w) => w.cells)
      const stepBase = stepWins.reduce((sum, w) => sum + w.amount, 0)
      const stepPayout = stepBase * stepMult
      cascades.push({
        step: stepIdx + 1,
        grid: stepGrid.map((c) => [...c]),
        wins: stepWins,
        winningCells: stepWinCells,
        cascadeMultiplier: stepMult,
        stepPayout,
      })
      if (stepIdx > 0) {
        cascadeTotalPayout += stepPayout
      }
      stepGrid = dropCascadeGrid(template, stepGrid, stepWinCells, reelHeights, stepIdx + 1, rollSource)
      stepWins = evaluateOnce(stepGrid)
      stepIdx += 1
    }
  }

  const baseLineWin = wins.reduce((sum, win) => sum + win.amount, 0)
  const effectiveMultiplier =
    multiplier *
    (duelMultipliers.length > 0 && wins.length > 0 ? duelBoost : 1) *
    maxCascadeMultiplier *
    persistentMult

  const totalPayout = safeStake > 0
    ? (baseLineWin * (duelMultipliers.length > 0 && wins.length > 0 ? duelBoost : 1) + scatterPayout) *
        multiplier *
        persistentMult +
      cascadeTotalPayout * persistentMult +
      collectorTotal * persistentMult
    : 0

  const winningCells = wins.flatMap((win) => win.cells)
  if (scatterCount >= 3) {
    grid.forEach((column, columnIndex) => column.forEach((id, rowIndex) => {
      if (rowIndex < (reelHeights[columnIndex] ?? template.rows) && id === scatter?.id) {
        winningCells.push([columnIndex, rowIndex])
      }
    }))
  }
  if (collectorTotal > 0) {
    collectedValues.forEach((c) => winningCells.push([c.column, c.row]))
  }

  const anticipationReels = computeAnticipationReels(template, grid, reelHeights)

  return {
    stake: safeStake,
    totalPayout,
    multiplier,
    effectiveMultiplier,
    wins,
    scatterCount,
    freeSpinsAwarded,
    bonusTriggered: bonusCount >= 3 || (template.mechanicFamily === 'collector' && collectedValues.length >= 3),
    winningCells,
    fairness: fairness ?? rollSource.nextRoll(`slot:${template.id}:evaluation`),
    grid,
    mechanicFamily: template.mechanicFamily,
    reelHeights,
    waysToWin,
    cascades,
    cascadeMultiplier: maxCascadeMultiplier,
    expandedWildReels,
    duelMultipliers,
    collectedValues,
    collectorTotal,
    anticipationReels,
  }
}

export function spinSlot(
  templateId: SlotTemplateId | string,
  stake = 1,
  optionsOrStream?: SpinSlotOptions | SlotRollSource,
): SlotEvaluation {
  const options = normalizeSpinOptions(optionsOrStream)
  const roll = createSlotGrid(templateId, options)
  return evaluateSlot(roll.templateId, roll.symbols, stake, roll.fairness, {
    reelHeights: roll.reelHeights,
    persistentMultiplier: options.persistentMultiplier,
    allowCascades: true,
    stream: options.stream,
  })
}

export const evaluateSpin = spinSlot
