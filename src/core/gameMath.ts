import { round2 } from './format'

function clampUnit(roll: number): number {
  if (!Number.isFinite(roll)) return 0
  return Math.min(1 - 1e-12, Math.max(0, roll))
}

export function combinations(n: number, k: number): number {
  if (k < 0 || k > n || !Number.isInteger(n) || !Number.isInteger(k)) return 0
  const m = Math.min(k, n - k)
  let result = 1
  for (let i = 1; i <= m; i += 1) {
    result = (result * (n - i + 1)) / i
  }
  return result
}

/* -------------------------------------------------------------------------- */
/* 1. DICE (Catalog: 97.0% RTP / 3.0% edge)                                   */
/* -------------------------------------------------------------------------- */

export type DiceDirection = 'over' | 'under'

export function diceRollFromFloat(roll: number): number {
  return Math.floor(clampUnit(roll) * 10000) / 100
}

export function diceWinChance(threshold: number, direction: DiceDirection): number {
  const safe = Number.isFinite(threshold) ? Math.min(96, Math.max(4, threshold)) : 50
  return direction === 'over' ? round2(100 - safe) : round2(safe)
}

export function diceMultiplier(threshold: number, direction: DiceDirection): number {
  const chance = diceWinChance(threshold, direction)
  return Number((97 / Math.max(1, chance)).toFixed(4))
}

export function evaluateDice(
  roll: number,
  threshold: number,
  direction: DiceDirection,
): { generated: number; chance: number; multiplier: number; won: boolean } {
  const safeThreshold = Number.isFinite(threshold) ? Math.min(96, Math.max(4, threshold)) : 50
  const generated = diceRollFromFloat(roll)
  const chance = diceWinChance(safeThreshold, direction)
  const multiplier = diceMultiplier(safeThreshold, direction)
  const won = direction === 'over' ? generated >= safeThreshold : generated < safeThreshold
  return { generated, chance, multiplier, won }
}

/* -------------------------------------------------------------------------- */
/* 2. LIMBO (Catalog: 97.0% RTP / 3.0% edge)                                  */
/* -------------------------------------------------------------------------- */

export const LIMBO_MIN_TARGET = 1.01
export const LIMBO_MAX_TARGET = 10000

export function limboOutcomeFromRoll(roll: number): number {
  const u = clampUnit(roll)
  const raw = 0.97 / Math.max(1e-9, 1 - u)
  return Math.min(LIMBO_MAX_TARGET, Math.max(1.0, Math.floor(raw * 100) / 100))
}

export function limboWinChance(target: number): number {
  const safeTarget = Number.isFinite(target)
    ? Math.min(LIMBO_MAX_TARGET, Math.max(LIMBO_MIN_TARGET, target))
    : 2
  return Math.max(0.0097, Math.min(97, (0.97 / safeTarget) * 100))
}

export function evaluateLimbo(
  roll: number,
  target: number,
): { generated: number; target: number; chance: number; multiplier: number; won: boolean } {
  const safeTarget = Number.isFinite(target)
    ? Math.min(LIMBO_MAX_TARGET, Math.max(LIMBO_MIN_TARGET, round2(target)))
    : 2
  const generated = limboOutcomeFromRoll(roll)
  const won = generated >= safeTarget
  const chance = limboWinChance(safeTarget)
  return { generated, target: safeTarget, chance, multiplier: won ? safeTarget : 0, won }
}

/* -------------------------------------------------------------------------- */
/* 3. CRASH (Catalog: 98.0% RTP / 2.0% edge)                                  */
/* -------------------------------------------------------------------------- */

export const CRASH_MAX_MULTIPLIER = 1000

export function crashPointFromRoll(roll: number): number {
  const u = clampUnit(roll)
  if (u < 0.02) return 1.0
  const raw = 0.98 / Math.max(1e-12, 1 - u)
  return Math.min(CRASH_MAX_MULTIPLIER, Math.max(1.0, Math.floor(raw * 100) / 100))
}

/* -------------------------------------------------------------------------- */
/* 4. DINO (Catalog: 97.0% RTP / 3.0% edge)                                   */
/* -------------------------------------------------------------------------- */

export const DINO_MAX_MULTIPLIER = 12

export function dinoCrashPointFromRoll(roll: number): number {
  const u = clampUnit(roll)
  if (u < 0.03) return 1.0
  const raw = 0.97 / Math.max(1e-12, 1 - u)
  return Math.min(DINO_MAX_MULTIPLIER, Math.max(1.0, Math.floor(raw * 100) / 100))
}

/* -------------------------------------------------------------------------- */
/* 5. PUMP (Catalog: 97.0% RTP / 3.0% edge)                                   */
/* -------------------------------------------------------------------------- */

export type PumpMode = 'Easy' | 'Medium' | 'Hard' | 'Expert'

export const PUMP_HAZARDS: Record<PumpMode, number> = {
  Easy: 0.08,
  Medium: 0.16,
  Hard: 0.25,
  Expert: 0.4,
}

export function pumpBurstStepFromRoll(mode: PumpMode, roll: number): number {
  const h = PUMP_HAZARDS[mode] ?? PUMP_HAZARDS.Medium
  const u = clampUnit(roll)
  // Geometric distribution: P(burstStep > k) = (1 - h)^k
  return Math.floor(Math.log(Math.max(1e-12, 1 - u)) / Math.log(1 - h)) + 1
}

export function pumpMultiplier(mode: PumpMode, pumps: number): number {
  if (!Number.isFinite(pumps) || pumps <= 0) return 1
  const h = PUMP_HAZARDS[mode] ?? PUMP_HAZARDS.Medium
  return round2(Math.min(500, 0.97 / Math.pow(1 - h, Math.floor(pumps))))
}

/* -------------------------------------------------------------------------- */
/* 6. DRILL (Catalog: 96.5% RTP / 3.5% edge)                                  */
/* -------------------------------------------------------------------------- */

export const DRILL_MAX_SAFE_RATIO = 0.98

export function drillCollapseDepthFromRoll(roll: number, depthTarget: number): number {
  const safeTarget = Number.isFinite(depthTarget) ? Math.max(100, depthTarget) : 700
  return Math.max(1, clampUnit(roll) * safeTarget)
}

export function drillMultiplier(depth: number, depthTarget: number): number {
  if (!Number.isFinite(depth) || depth <= 0) return 1
  const safeTarget = Number.isFinite(depthTarget) ? Math.max(100, depthTarget) : 700
  const survival = Math.max(1 - DRILL_MAX_SAFE_RATIO, 1 - depth / safeTarget)
  return round2(Math.min(50, 0.965 / survival))
}

/* -------------------------------------------------------------------------- */
/* 7. SLIDE (Catalog: 97.0% RTP / 3.0% edge)                                  */
/* -------------------------------------------------------------------------- */

export const SLIDE_MIN_TARGET = 1.1
export const SLIDE_MAX_TARGET = 100

export function slideOutcomeFromRoll(roll: number): number {
  const u = clampUnit(roll)
  const raw = 0.97 / Math.max(1e-9, 1 - u)
  return Math.min(SLIDE_MAX_TARGET, Math.max(1.0, Math.floor(raw * 100) / 100))
}

export function evaluateSlide(
  roll: number,
  target: number,
): { sampledMultiplier: number; target: number; won: boolean; multiplier: number } {
  const safeTarget = Number.isFinite(target)
    ? Math.min(SLIDE_MAX_TARGET, Math.max(SLIDE_MIN_TARGET, round2(target)))
    : 2
  const sampledMultiplier = slideOutcomeFromRoll(roll)
  const won = sampledMultiplier >= safeTarget
  return { sampledMultiplier, target: safeTarget, won, multiplier: won ? safeTarget : 0 }
}

/* -------------------------------------------------------------------------- */
/* 8. ROULETTE (European single-zero: 36/37 = 97.2973% RTP)                   */
/* -------------------------------------------------------------------------- */

export const ROULETTE_RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
])

export function rouletteBetMultiplier(key: string, number: number): number {
  if (!Number.isInteger(number) || number < 0 || number > 36) return 0
  if (key.startsWith('number:')) {
    const picked = Number(key.slice(7))
    return Number.isInteger(picked) && picked === number ? 36 : 0
  }
  if (key === 'red') return number > 0 && ROULETTE_RED_NUMBERS.has(number) ? 2 : 0
  if (key === 'black') return number > 0 && !ROULETTE_RED_NUMBERS.has(number) ? 2 : 0
  if (key === 'even') return number > 0 && number % 2 === 0 ? 2 : 0
  if (key === 'odd') return number % 2 === 1 ? 2 : 0
  if (key === 'low') return number >= 1 && number <= 18 ? 2 : 0
  if (key === 'high') return number >= 19 && number <= 36 ? 2 : 0
  if (key === 'dozen:first') return number >= 1 && number <= 12 ? 3 : 0
  if (key === 'dozen:second') return number >= 13 && number <= 24 ? 3 : 0
  if (key === 'dozen:third') return number >= 25 && number <= 36 ? 3 : 0
  if (key === 'column:first') return number > 0 && number % 3 === 1 ? 3 : 0
  if (key === 'column:second') return number > 0 && number % 3 === 2 ? 3 : 0
  if (key === 'column:third') return number > 0 && number % 3 === 0 ? 3 : 0
  return 0
}

/* -------------------------------------------------------------------------- */
/* 9. PRIZE WHEEL (Catalog: 97.0% RTP / 3.0% edge)                            */
/* -------------------------------------------------------------------------- */

export type WheelRisk = 'Low' | 'Medium' | 'High'

export const WHEEL_BASE_PATTERNS: Record<Exclude<WheelRisk, 'High'>, readonly number[]> = {
  // Exact 10-slice sum = 9.70 -> exact 97.00% RTP for 10, 20, 30, and 50 segments
  Low: [0, 1.2, 1.1, 1.2, 1.5, 0, 1.2, 1.1, 1.2, 1.2],
  Medium: [0, 1.2, 0, 1.5, 0, 2, 0, 2, 0, 3],
}

export function buildWheelMultipliers(count: number, risk: WheelRisk): number[] {
  const safeCount = [10, 20, 30, 50].includes(count) ? count : 20
  if (risk === 'High') {
    const jackpot = round2(0.97 * safeCount)
    return Array.from({ length: safeCount }, (_, index) => (index === safeCount - 1 ? jackpot : 0))
  }
  const base = WHEEL_BASE_PATTERNS[risk]
  return Array.from({ length: safeCount }, (_, index) => base[index % base.length])
}

/* -------------------------------------------------------------------------- */
/* 10. COLOR PICK (Catalog: 96.0% RTP / 4.0% edge)                            */
/* -------------------------------------------------------------------------- */

export type ColorPickChoice = 'Emerald' | 'Sapphire' | 'Ruby' | 'Gold'

export const COLOR_PICK_CONFIG: Record<
  ColorPickChoice,
  { multiplier: number; slices: number; hex: string }
> = {
  // 8 + 4 + 3 + 1 = 16 slices; every choice satisfies (slices / 16) * multiplier === 0.96
  Emerald: { multiplier: 1.92, slices: 8, hex: '#149b76' },
  Sapphire: { multiplier: 3.84, slices: 4, hex: '#2773bd' },
  Ruby: { multiplier: 5.12, slices: 3, hex: '#bd3d52' },
  Gold: { multiplier: 15.36, slices: 1, hex: '#d29a31' },
}

export const COLOR_PICK_ORDER: readonly ColorPickChoice[] = ['Emerald', 'Sapphire', 'Ruby', 'Gold']

export const COLOR_PICK_WHEEL: readonly ColorPickChoice[] = [
  'Emerald', 'Sapphire', 'Emerald', 'Ruby',
  'Emerald', 'Sapphire', 'Emerald', 'Gold',
  'Emerald', 'Sapphire', 'Emerald', 'Ruby',
  'Emerald', 'Sapphire', 'Emerald', 'Ruby',
]

/* -------------------------------------------------------------------------- */
/* 11. PLINKO (Catalog: 97.0% RTP / 3.0% edge — exact Binomial(8, 0.5))       */
/* -------------------------------------------------------------------------- */

export type PlinkoRiskLevel = 'low' | 'medium' | 'high'

export const PLINKO_PEG_STEPS = 8

export const PLINKO_LADDERS: Record<PlinkoRiskLevel, readonly number[]> = {
  // Exact Binomial(8, 0.5) probabilities [1,8,28,56,70,56,28,8,1] / 256:
  // low: 248.6 / 256 = 97.11%, medium: 248.84 / 256 = 97.20%, high: 248.8 / 256 = 97.19%
  low: [4.8, 1.9, 1.1, 1, 0.5, 1, 1.1, 1.9, 4.8],
  medium: [12.5, 3, 1.3, 0.67, 0.4, 0.67, 1.3, 3, 12.5],
  high: [28, 4, 1.45, 0.3, 0.2, 0.3, 1.45, 4, 28],
}

export function plinkoBucketFromRolls(rolls: readonly number[]): number {
  let rightSteps = 0
  for (let i = 0; i < PLINKO_PEG_STEPS; i += 1) {
    if (clampUnit(rolls[i] ?? 0) >= 0.5) rightSteps += 1
  }
  return rightSteps
}

/* -------------------------------------------------------------------------- */
/* 12. MINES (Catalog: 97.0% RTP / 3.0% edge)                                 */
/* -------------------------------------------------------------------------- */

export const MINES_TOTAL_TILES = 25
export const MINE_PRESETS = [1, 3, 5, 10, 16, 20] as const

export function minesMultiplier(picks: number, mineCount: number): number {
  if (!Number.isFinite(picks) || picks <= 0) return 1
  const safeMines = Math.min(MINES_TOTAL_TILES - 1, Math.max(1, Math.floor(mineCount)))
  const safePicks = Math.min(MINES_TOTAL_TILES - safeMines, Math.floor(picks))
  let survivalProbability = 1
  for (let step = 0; step < safePicks; step += 1) {
    survivalProbability *= (MINES_TOTAL_TILES - safeMines - step) / (MINES_TOTAL_TILES - step)
  }
  if (survivalProbability <= 0) return 1
  return round2(Math.min(500, 0.97 / survivalProbability))
}

/* -------------------------------------------------------------------------- */
/* 13. TOWER 8-FLOOR (Catalog: 97.0% / 96.0% floor table)                     */
/* -------------------------------------------------------------------------- */

export type TowerModeKey = 'easy' | 'medium' | 'hard'
export const TOWER_TOTAL_FLOORS = 8

export const TOWER_MODES: Record<
  TowerModeKey,
  { label: string; shortLabel: string; tiles: number; safe: number; multipliers: readonly number[] }
> = {
  easy: {
    label: 'Easy · 3 / 4 safe',
    shortLabel: 'Easy',
    tiles: 4,
    safe: 3,
    multipliers: [1.28, 1.71, 2.28, 3.03, 4.05, 5.4, 7.19, 9.59],
  },
  medium: {
    label: 'Medium · 2 / 3 safe',
    shortLabel: 'Medium',
    tiles: 3,
    safe: 2,
    multipliers: [1.44, 2.16, 3.24, 4.86, 7.29, 10.94, 16.4, 24.5],
  },
  hard: {
    label: 'Hard · 1 / 2 safe',
    shortLabel: 'Hard',
    tiles: 2,
    safe: 1,
    multipliers: [1.92, 3.84, 7.68, 15.36, 30.72, 61.44, 122.88, 245.76],
  },
}

/* -------------------------------------------------------------------------- */
/* 14. KENO (Catalog: 95.0% RTP / 5.0% edge — N=40, K=10 hypergeometric)      */
/* -------------------------------------------------------------------------- */

export type KenoRiskLevel = 'low' | 'medium' | 'high'
export const KENO_TOTAL_NUMBERS = 40
export const KENO_DRAW_COUNT = 10

function buildKenoTable(risk: KenoRiskLevel, picked: number): number[] {
  const alpha = risk === 'low' ? 1.5 : risk === 'medium' ? 2.4 : 3.4
  const totalComb = combinations(KENO_TOTAL_NUMBERS, KENO_DRAW_COUNT)
  const probs = Array.from({ length: picked + 1 }, (_, m) => (
    (combinations(picked, m) * combinations(KENO_TOTAL_NUMBERS - picked, KENO_DRAW_COUNT - m)) / totalComb
  ))
  const minMatch = risk === 'low'
    ? 1
    : risk === 'medium'
      ? (picked >= 4 ? 2 : 1)
      : (picked >= 3 ? Math.min(picked, Math.ceil(picked * 0.4)) : picked)
  const raw = probs.map((_, m) => (m < minMatch ? 0 : Math.pow(m / minMatch, alpha)))
  let rawEv = 0
  for (let m = 0; m <= picked; m += 1) rawEv += probs[m] * raw[m]
  const scale = rawEv > 0 ? 0.95 / rawEv : 0
  const table = raw.map((value) => round2(value * scale))
  let ev = 0
  for (let m = 0; m <= picked; m += 1) ev += probs[m] * table[m]
  const diff = 0.95 - ev
  if (probs[minMatch] > 0) {
    table[minMatch] = Math.max(0.01, round2(table[minMatch] + diff / probs[minMatch]))
  }
  return table
}

export const KENO_PAYTABLES: Record<KenoRiskLevel, Record<number, readonly number[]>> = {
  low: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, buildKenoTable('low', i + 1)])),
  medium: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, buildKenoTable('medium', i + 1)])),
  high: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, buildKenoTable('high', i + 1)])),
}

export function kenoPayoutMultiplier(risk: KenoRiskLevel, picked: number, matches: number): number {
  const safePicked = Math.min(10, Math.max(1, Math.floor(picked)))
  const safeMatches = Math.min(safePicked, Math.max(0, Math.floor(matches)))
  return KENO_PAYTABLES[risk]?.[safePicked]?.[safeMatches] ?? 0
}

/* -------------------------------------------------------------------------- */
/* 15. LOTTERY (Catalog: 95.0% RTP / 5.0% edge — 6/49 + 1 bonus)              */
/* -------------------------------------------------------------------------- */

export const LOTTERY_POOL_SIZE = 49
export const LOTTERY_PICK_COUNT = 6

export function lotteryMultiplier(matches: number, bonusHit: boolean): number {
  if (matches >= 6) return 250000
  if (matches === 5) return 5000
  if (matches === 4) return 250
  if (matches === 3) return 25
  if (bonusHit) return 7.8
  return 0
}

/* -------------------------------------------------------------------------- */
/* 16. CHICKEN CROSS (Catalog: 97.0% RTP / 3.0% edge)                         */
/* -------------------------------------------------------------------------- */

export type ChickenDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Daredevil'

export const CHICKEN_SETTINGS: Record<ChickenDifficulty, { hazard: number }> = {
  Easy: { hazard: 0.12 },
  Medium: { hazard: 0.2 },
  Hard: { hazard: 0.29 },
  Daredevil: { hazard: 0.4 },
}

export function chickenMultiplier(difficulty: ChickenDifficulty, lanesCleared: number): number {
  if (!Number.isFinite(lanesCleared) || lanesCleared <= 0) return 1
  const { hazard } = CHICKEN_SETTINGS[difficulty]
  return round2(0.97 / Math.pow(1 - hazard, Math.floor(lanesCleared)))
}

/* -------------------------------------------------------------------------- */
/* 17. MOLES (Catalog: 96.0% RTP / 4.0% edge)                                 */
/* -------------------------------------------------------------------------- */

export const MOLES_BOMB_PROB = 0.24
export const MOLES_MAX_HITS = 6

export function molesMultiplier(hits: number): number {
  if (!Number.isFinite(hits) || hits <= 0) return 1
  return round2(0.96 / Math.pow(1 - MOLES_BOMB_PROB, Math.floor(hits)))
}

/* -------------------------------------------------------------------------- */
/* 18. SNAKES (Catalog: 96.5% RTP / 3.5% edge)                                */
/* -------------------------------------------------------------------------- */

// Calibrated via exact Markov optimal-stopping DP over hidden 3-viper boards (optimal RTP = 96.49%)
export const SNAKES_MULTIPLIERS: readonly number[] = [
  1, 1.23, 1.37, 1.47, 1.75, 2.24, 2.84, 3.36, 3.66, 3.86,
]

export function snakesStepFromDice(dieA: number, dieB: number): number {
  return Math.max(1, Math.ceil((dieA + dieB) / 3))
}

/* -------------------------------------------------------------------------- */
/* 19. CASES (Catalog: 96.0% RTP / 4.0% edge)                                 */
/* -------------------------------------------------------------------------- */

export type CaseRarityKey = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic'

export const CASE_RARITY_WEIGHTS: Record<CaseRarityKey, number> = {
  common: 48,
  uncommon: 25,
  rare: 15,
  epic: 7,
  legendary: 3.5,
  mythic: 1.5,
}

export function caseRarityName(value?: string): CaseRarityKey {
  const text = String(value ?? 'common').toLowerCase()
  if (text.includes('covert') || text.includes('extraordinary') || text.includes('contraband') || text.includes('mythic')) return 'mythic'
  if (text.includes('classified') || text.includes('legendary')) return 'legendary'
  if (text.includes('restricted') || text.includes('epic')) return 'epic'
  if (text.includes('industrial') || text.includes('uncommon')) return 'uncommon'
  if (text.includes('mil-spec') || text.includes('rare')) return 'rare'
  return 'common'
}

export function caseRarityTier(value?: string): number {
  return { common: 1, uncommon: 2, rare: 3, epic: 4, legendary: 5, mythic: 6 }[caseRarityName(value)]
}

export interface CaseDropCandidate {
  rarity?: string
  multiplier?: number
  valueGc?: number
}

export function computeCaseTable<T extends CaseDropCandidate>(
  items: readonly T[],
  targetRtp = 0.96,
): Array<{ item: T; probability: number; payoutMultiplier: number }> {
  if (items.length === 0) return []
  const rawWeights = items.map((item) => CASE_RARITY_WEIGHTS[caseRarityName(item.rarity)])
  const weightSum = rawWeights.reduce((sum, w) => sum + w, 0)
  const probs = rawWeights.map((w) => w / weightSum)
  const rawMultipliers = items.map((item) => {
    const val = Number(item.multiplier ?? item.valueGc ?? caseRarityTier(item.rarity))
    return Number.isFinite(val) && val > 0 ? val : 1
  })
  const rawEv = probs.reduce((sum, p, i) => sum + p * rawMultipliers[i], 0)
  const scale = rawEv > 0 ? targetRtp / rawEv : targetRtp
  return items.map((item, index) => ({
    item,
    probability: probs[index],
    payoutMultiplier: rawMultipliers[index] * scale,
  }))
}

export function selectWeightedCaseEntry<T extends CaseDropCandidate>(
  items: readonly T[],
  roll: number,
  targetRtp = 0.96,
): { index: number; item: T; payoutMultiplier: number; probability: number } {
  const table = computeCaseTable(items, targetRtp)
  let cursor = clampUnit(roll)
  for (let i = 0; i < table.length; i += 1) {
    cursor -= table[i].probability
    if (cursor < 0) {
      return { index: i, ...table[i] }
    }
  }
  const last = table.length - 1
  return { index: last, ...table[last] }
}

/* -------------------------------------------------------------------------- */
/* 20. PACKS (Catalog: 96.0% RTP / 4.0% edge)                                 */
/* -------------------------------------------------------------------------- */

export type PackTierKey = 'common' | 'rare' | 'mythic'

export const PACK_PAYOUT_MULTIPLIERS: Record<PackTierKey, readonly [number, number, number, number]> = {
  // Exact uniform 4-item mean = 3.84 / 4 = 0.96 (96.00% RTP) across all 3 pack tiers
  common: [0.45, 0.7, 1.09, 1.6],
  rare: [0.3, 0.55, 1.09, 1.9],
  mythic: [0.15, 0.35, 0.84, 2.5],
}

/* -------------------------------------------------------------------------- */
/* 21. COINFLIP (Catalog: 98.0% RTP / 2.0% edge)                              */
/* -------------------------------------------------------------------------- */

export function coinFlipOutcome(roll: number): 'heads' | 'tails' {
  return clampUnit(roll) >= 0.5 ? 'heads' : 'tails'
}

export function coinFlipStreakMultiplier(streak: number): number {
  if (!Number.isFinite(streak) || streak <= 0) return 1
  return round2(0.98 * Math.pow(2, Math.floor(streak)))
}

/* -------------------------------------------------------------------------- */
/* 22. FLIP (Multi-coin target — Catalog: 98.0% RTP / 2.0% edge)              */
/* -------------------------------------------------------------------------- */

export function flipTargetProbability(coins: number, target: number): number {
  const safeCoins = Math.min(10, Math.max(1, Math.floor(coins)))
  const safeTarget = Math.min(safeCoins, Math.max(0, Math.floor(target)))
  return combinations(safeCoins, safeTarget) / Math.pow(2, safeCoins)
}

export function flipTargetMultiplier(coins: number, target: number): number {
  const prob = flipTargetProbability(coins, target)
  if (prob <= 0) return 0
  return round2(0.98 / prob)
}

/* -------------------------------------------------------------------------- */
/* 23. DARTS (Catalog: 96.0% RTP / 4.0% edge)                                 */
/* -------------------------------------------------------------------------- */

export const DARTS_TIERS = [
  { id: 'easy', label: 'Easy', multiplier: 1.2, chance: 0.8 },
  { id: 'med', label: 'Med', multiplier: 1.92, chance: 0.5 },
  { id: 'hard', label: 'Hard', multiplier: 3.84, chance: 0.25 },
  { id: 'expert', label: 'Expert', multiplier: 8.0, chance: 0.12 },
] as const

export type DartsTierId = (typeof DARTS_TIERS)[number]['id']

/* -------------------------------------------------------------------------- */
/* 24. ROCK PAPER SCISSORS (Catalog: 98.0% RTP / 2.0% edge)                   */
/* -------------------------------------------------------------------------- */

export type RpsChoice = 'rock' | 'paper' | 'scissors'
export const RPS_CHOICES: readonly RpsChoice[] = ['rock', 'paper', 'scissors']
export const RPS_BEATS: Record<RpsChoice, RpsChoice> = {
  rock: 'scissors',
  paper: 'rock',
  scissors: 'paper',
}
export const RPS_WIN_MULTIPLIER = 1.94
export const RPS_TIE_MULTIPLIER = 1.0

export function evaluateRps(
  player: RpsChoice,
  opponent: RpsChoice,
): { outcome: 'win' | 'tie' | 'lose'; multiplier: number } {
  if (RPS_BEATS[player] === opponent) return { outcome: 'win', multiplier: RPS_WIN_MULTIPLIER }
  if (player === opponent) return { outcome: 'tie', multiplier: RPS_TIE_MULTIPLIER }
  return { outcome: 'lose', multiplier: 0 }
}

/* -------------------------------------------------------------------------- */
/* 25. GUESS (Catalog: 97.0% RTP / 3.0% edge)                                 */
/* -------------------------------------------------------------------------- */

export function guessMultiplier(range: number): number {
  const safeRange = Number.isFinite(range) ? Math.min(100, Math.max(10, Math.floor(range))) : 50
  return round2(0.97 * safeRange)
}

/* -------------------------------------------------------------------------- */
/* 26. BLACKJACK (Catalog: 99.5% RTP / 0.5% edge)                             */
/* -------------------------------------------------------------------------- */

export interface BlackjackCardLike {
  rank: string
  value: number
}

export function blackjackHandTotal(hand: readonly BlackjackCardLike[]): number {
  let sum = hand.reduce((acc, card) => acc + card.value, 0)
  let aces = hand.filter((card) => card.rank === 'A').length
  while (sum > 21 && aces > 0) {
    sum -= 10
    aces -= 1
  }
  return sum
}

export function isNaturalBlackjack(hand: readonly BlackjackCardLike[], isSplit = false): boolean {
  return !isSplit && hand.length === 2 && blackjackHandTotal(hand) === 21
}

export function settleBlackjackHand(params: {
  playerHand: readonly BlackjackCardLike[]
  dealerHand: readonly BlackjackCardLike[]
  handStake: number
  isSplit?: boolean
}): { payout: number; outcome: 'blackjack' | 'win' | 'push' | 'lose' | 'bust' } {
  const { playerHand, dealerHand, handStake, isSplit = false } = params
  if (!Number.isFinite(handStake) || handStake <= 0) {
    return { payout: 0, outcome: 'lose' }
  }
  const playerTotal = blackjackHandTotal(playerHand)
  const dealerTotal = blackjackHandTotal(dealerHand)
  const playerBJ = isNaturalBlackjack(playerHand, isSplit)
  const dealerBJ = isNaturalBlackjack(dealerHand, false)

  // Player bust ALWAYS loses regardless of dealer total
  if (playerTotal > 21) {
    return { payout: 0, outcome: 'bust' }
  }
  if (playerBJ && !dealerBJ) {
    return { payout: round2(handStake * 2.5), outcome: 'blackjack' }
  }
  if (dealerBJ && !playerBJ) {
    return { payout: 0, outcome: 'lose' }
  }
  if (playerBJ && dealerBJ) {
    return { payout: round2(handStake), outcome: 'push' }
  }
  if (dealerTotal > 21 || playerTotal > dealerTotal) {
    return { payout: round2(handStake * 2), outcome: 'win' }
  }
  if (playerTotal === dealerTotal) {
    return { payout: round2(handStake), outcome: 'push' }
  }
  return { payout: 0, outcome: 'lose' }
}

/* -------------------------------------------------------------------------- */
/* 27. BACCARAT (Punto Banco — Banker 98.94% / Player 98.76% RTP)             */
/* -------------------------------------------------------------------------- */

export type BaccaratSelection = 'Player' | 'Banker' | 'Tie' | 'Player Pair' | 'Banker Pair'
export interface BaccaratCardLike {
  rank: string
  value: number
}

export function baccaratHandValue(cards: readonly { value: number; rank?: string }[]): number {
  return cards.reduce((sum, card) => sum + card.value, 0) % 10
}

export function baccaratBankerDraws(bankerTotal: number, playerThird: number | undefined): boolean {
  if (playerThird === undefined) return bankerTotal <= 5
  if (bankerTotal <= 2) return true
  if (bankerTotal === 3) return playerThird !== 8
  if (bankerTotal === 4) return ![0, 1, 8, 9].includes(playerThird)
  if (bankerTotal === 5) return ![0, 1, 2, 3, 8, 9].includes(playerThird)
  if (bankerTotal === 6) return [6, 7].includes(playerThird)
  return false
}

export function baccaratPayoutMultiplier(
  playerCards: readonly BaccaratCardLike[],
  bankerCards: readonly BaccaratCardLike[],
  selection: BaccaratSelection,
): { outcome: 'Player' | 'Banker' | 'Tie'; multiplier: number; playerPair: boolean; bankerPair: boolean } {
  const playerTotal = baccaratHandValue(playerCards)
  const bankerTotal = baccaratHandValue(bankerCards)
  const outcome: 'Player' | 'Banker' | 'Tie' =
    playerTotal > bankerTotal ? 'Player' : playerTotal < bankerTotal ? 'Banker' : 'Tie'
  const playerPair = playerCards.length >= 2 && playerCards[0].rank === playerCards[1].rank
  const bankerPair = bankerCards.length >= 2 && bankerCards[0].rank === bankerCards[1].rank

  let multiplier = 0
  if (selection === 'Tie') {
    multiplier = outcome === 'Tie' ? 9 : 0
  } else if (selection === 'Player Pair') {
    multiplier = playerPair ? 12 : 0
  } else if (selection === 'Banker Pair') {
    multiplier = bankerPair ? 12 : 0
  } else if (outcome === 'Tie') {
    // Standard Punto Banco rule: Player and Banker stakes push on a Tie
    multiplier = 1
  } else if (selection === outcome) {
    multiplier = outcome === 'Banker' ? 1.95 : 2
  }

  return { outcome, multiplier, playerPair, bankerPair }
}

/* -------------------------------------------------------------------------- */
/* 28. POKER 6-MAX (Catalog: 99.0% RTP / 1.0% rake)                           */
/* -------------------------------------------------------------------------- */

export const POKER_RAKE = 0.01
export const POKER_SEATS = 6
export const POKER_MIN_DECK_CARDS = 17

export function pokerShowdownPayout(
  heroWager: number,
  activeSeats: number,
  winnerCount: number,
  heroWon: boolean,
): number {
  if (!heroWon || !Number.isFinite(heroWager) || heroWager <= 0) return 0
  const seats = Math.max(2, Math.floor(activeSeats))
  const winners = Math.max(1, Math.floor(winnerCount))
  return round2((heroWager * seats * (1 - POKER_RAKE)) / winners)
}

/* -------------------------------------------------------------------------- */
/* 29. CASINO WAR (Catalog: 97.2% RTP — 97.06% Surrender / 97.72% War)        */
/* -------------------------------------------------------------------------- */

export function settleCasinoWarShowdown(
  playerValue: number,
  dealerValue: number,
  stake: number,
  tieSideBet: boolean,
): { outcome: 'player' | 'dealer' | 'tie'; mainPayout: number; sidePayout: number } {
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 0
  if (playerValue > dealerValue) {
    return { outcome: 'player', mainPayout: round2(safeStake * 2), sidePayout: 0 }
  }
  if (playerValue < dealerValue) {
    return { outcome: 'dealer', mainPayout: 0, sidePayout: 0 }
  }
  return {
    outcome: 'tie',
    mainPayout: 0,
    sidePayout: tieSideBet ? round2(safeStake * 11) : 0,
  }
}

export function settleCasinoWarBattle(
  playerWarValue: number,
  dealerWarValue: number,
  pendingStake: number,
): { won: boolean; payout: number } {
  const safeStake = Number.isFinite(pendingStake) && pendingStake > 0 ? pendingStake : 0
  const won = playerWarValue >= dealerWarValue
  return { won, payout: won ? round2(safeStake * 3) : 0 }
}

/* -------------------------------------------------------------------------- */
/* 30. HI-LO (Catalog: 97.8% / 97.0% per-step RTP)                            */
/* -------------------------------------------------------------------------- */

export function hiloStepMultiplier(prob: number): number {
  const safeProb = Math.max(1 / 13, Math.min(1, Number.isFinite(prob) ? prob : 0.5))
  const raw = Math.max(1.04, Math.min(12.87, 0.97 / safeProb))
  return round2(raw)
}

export function hiloOddsForRank(rankValue: number): {
  lowerProb: number
  higherProb: number
  lowerMult: number
  higherMult: number
} {
  const v = Math.min(13, Math.max(1, Math.floor(rankValue)))
  const lowerProb = (v === 1 ? 1 : v - 1) / 13
  const higherProb = (v === 13 ? 1 : 13 - v) / 13
  return {
    lowerProb,
    higherProb,
    lowerMult: hiloStepMultiplier(lowerProb),
    higherMult: hiloStepMultiplier(higherProb),
  }
}

export function evaluateHiloGuess(
  currentValue: number,
  nextValue: number,
  direction: 'higher' | 'lower',
): boolean {
  if (direction === 'higher') {
    return currentValue === 13 ? nextValue === 13 : nextValue > currentValue
  }
  return currentValue === 1 ? nextValue === 1 : nextValue < currentValue
}

/* -------------------------------------------------------------------------- */
/* 31. SIC BO (Catalog: 97.0% — Outside bets exact 97.22% RTP)                */
/* -------------------------------------------------------------------------- */

export interface SicBoBetDef {
  readonly id: string
  readonly label: string
  readonly subtitle: string
  readonly multiplier: number
  readonly group: 'outside' | 'combo' | 'total'
  readonly targetTotal?: number
}

export const SIC_BO_OUTSIDE_BETS: readonly SicBoBetDef[] = [
  { id: 'small', label: 'Small', subtitle: '4–10 (no triple)', multiplier: 2, group: 'outside' },
  { id: 'big', label: 'Big', subtitle: '11–17 (no triple)', multiplier: 2, group: 'outside' },
  { id: 'odd', label: 'Odd', subtitle: 'Odd sum (no triple)', multiplier: 2, group: 'outside' },
  { id: 'even', label: 'Even', subtitle: 'Even sum (no triple)', multiplier: 2, group: 'outside' },
]

export const SIC_BO_COMBO_BETS: readonly SicBoBetDef[] = [
  { id: 'any-double', label: 'Any Double', subtitle: 'Two+ matching dice', multiplier: 2, group: 'combo' },
  { id: 'any-triple', label: 'Any Triple', subtitle: 'All 3 dice match', multiplier: 30, group: 'combo' },
]

export const SIC_BO_TOTAL_MULTIPLIERS: Record<number, number> = {
  4: 60,
  5: 30,
  6: 18,
  7: 12,
  8: 8,
  9: 6,
  10: 6,
  11: 6,
  12: 6,
  13: 8,
  14: 12,
  15: 18,
  16: 30,
  17: 60,
}

export const SIC_BO_EXACT_TOTAL_BETS: readonly SicBoBetDef[] = Array.from({ length: 14 }, (_, idx) => {
  const total = idx + 4
  return {
    id: `total-${total}`,
    label: `Total ${total}`,
    subtitle: `Exact sum ${total}`,
    multiplier: SIC_BO_TOTAL_MULTIPLIERS[total],
    group: 'total',
    targetTotal: total,
  }
})

export const SIC_BO_ALL_BETS: readonly SicBoBetDef[] = [
  ...SIC_BO_OUTSIDE_BETS,
  ...SIC_BO_COMBO_BETS,
  ...SIC_BO_EXACT_TOTAL_BETS,
]

export function evaluateSicBoBet(bet: SicBoBetDef, dice: readonly [number, number, number]): boolean {
  const total = dice[0] + dice[1] + dice[2]
  const isTriple = dice[0] === dice[1] && dice[1] === dice[2]
  const hasDouble = new Set(dice).size < 3
  switch (bet.id) {
    case 'small':
      return total >= 4 && total <= 10 && !isTriple
    case 'big':
      return total >= 11 && total <= 17 && !isTriple
    case 'odd':
      return total % 2 === 1 && !isTriple
    case 'even':
      return total % 2 === 0 && !isTriple
    case 'any-double':
      return hasDouble
    case 'any-triple':
      return isTriple
    default:
      return bet.targetTotal !== undefined && total === bet.targetTotal
  }
}

/* -------------------------------------------------------------------------- */
/* 32. TAROT (Catalog: 96.5% RTP — 4 radiant out of 12 arcana)                */
/* -------------------------------------------------------------------------- */

export const TAROT_DECK_SIZE = 12
export const TAROT_RADIANT_COUNT = 4

export function tarotPayoutMultiplier(radiantCount: number, spread: 3 | 5): number {
  if (spread === 3) {
    // Hypergeometric(12, 4, 3): (112*0.8 + 48*2.1 + 4*5.5) / 220 = 212.4 / 220 = 96.55% RTP
    if (radiantCount >= 3) return 5.5
    if (radiantCount === 2) return 2.1
    if (radiantCount === 1) return 0.8
    return 0
  }
  // Hypergeometric(12, 4, 5): (280*0.4 + 336*1.0 + 112*2.5 + 8*4.5) / 792 = 764 / 792 = 96.46% RTP
  if (radiantCount >= 4) return 4.5
  if (radiantCount === 3) return 2.5
  if (radiantCount === 2) return 1.0
  if (radiantCount === 1) return 0.4
  return 0
}
