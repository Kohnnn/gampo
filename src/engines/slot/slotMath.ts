import { nextFloat, nextInt, nextRoll, shuffle, verifyRoll } from '../../core/rng'
import {
  getActiveOddsMode,
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsSlotWeightModifiers,
  type OddsMode,
} from '../../core/oddsModeStore'
import type { FairnessReceipt } from '../../core/types'
import {
  getSlotTemplate,
  type SlotMechanicFamily,
  type SlotRollReceipt,
  type SlotSignatureMechanic,
  type SlotSymbolDefinition,
  type SlotTemplate,
  type SlotTemplateId,
  type SlotUniqueEvent,
  type SlotUniqueTwistId,
} from './slotTemplates'

export type { SlotUniqueEvent, SlotUniqueTwistId } from './slotTemplates'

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
  goldPlatedCells?: Array<[number, number]>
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

export type HoldAndWinCoinModifier =
  | 'coin'
  | 'collector'
  | 'doubler'
  | 'payer'
  | 'mini'
  | 'minor'
  | 'major'
  | 'grand'

export interface HoldAndWinCoin {
  col: number
  row: number
  value: number
  modifier: HoldAndWinCoinModifier
}

export interface HoldAndWinState {
  triggered: boolean
  respinsLeft: number
  lockedCoins: HoldAndWinCoin[]
  totalValue: number
  fullBoardBonusTriggered?: boolean
  fullBoardBonusMultiplier?: number
}

export interface HoldAndWinRespinResult {
  lockedCoins: HoldAndWinCoin[]
  newCoins: HoldAndWinCoin[]
  respinsLeft: number
  finished: boolean
  totalValue: number
  jackpotDrop?: SlotJackpotDrop | null
  fullBoardBonusTriggered?: boolean
  fullBoardBonusMultiplier?: number
}

export interface FullBoardFortuneBonus {
  triggered: boolean
  multiplier: number
  reason: 'center-match' | 'full-board-fill'
  cells: Array<[number, number]>
}

export interface CollectorTrailState {
  fishermanHits: number
  trailStep: number
  stageLevel: 0 | 1 | 2 | 3
  stageMultiplier: number
  retriggeredSpins: number
  rescueTriggered: boolean
  rescueType?: 'dynamite' | 'hook'
}

export interface DuelShowdown {
  column: number
  leftMult: number
  rightMult: number
  winnerSide: 'left' | 'right'
  winningMult: number
  fighterLeft: string
  fighterRight: string
}

export interface MultiplierOrb {
  col: number
  row: number
  value: number
  color: string
}

export interface SplitCell {
  col: number
  row: number
  splitFactor: 2 | 4
  direction: 'diagonal' | 'horizontal'
}

export interface NudgeReel {
  column: number
  steps: number
  multiplier: number
}

export interface RoamingWild {
  col: number
  row: number
  multiplier: number
}

export interface JumpingWild {
  col: number
  row: number
  multiplier: number
  hops: number
  fromCol?: number
  fromRow?: number
}

export interface XBombDetonation {
  col: number
  row: number
  shatteredRow: number
  multAfter: number
  blastedCells: Array<[number, number]>
}

export interface ObsidianMysteryReveal {
  col: number
  rows: number[]
  kind: 'symbol' | 'coins' | 'collector' | 'extra-fs'
  symbolId?: string
  coinValues?: number[]
  coinTotalMult?: number
  extraFs?: number
}

export interface GoldWildFlip {
  col: number
  row: number
  step: number
}

export interface LanternTrailState {
  ladder: readonly number[]
  currentIndex: number
  currentMultiplier: number
  freeSpinMode: boolean
}

export type ChargeMeterModifier =
  | 'random-wilds'
  | 'symbol-upgrade'
  | 'mega-3x3'
  | 'overdrive-5x'

export interface ChargeMeterState {
  charge: number
  maxCharge: number
  stage: 0 | 1 | 2 | 3 | 4
  triggeredModifier?: ChargeMeterModifier
}

export type JackpotTier = 'mini' | 'minor' | 'major' | 'grand'

export interface SlotJackpotDrop {
  tier: JackpotTier
  multiplier: number
  payout: number
}

export interface SpinSlotOptions {
  persistentMultiplier?: number
  freeSpin?: boolean
  guaranteedScatters?: number
  stickyWildReels?: number[]
  featureTier?: 'boost' | 'standard' | 'super'
  previousSpots?: Record<string, number>
  previousGlobalOrbMult?: number
  previousTrailStep?: number
  previousRoamingWilds?: RoamingWild[]
  previousJumpingWilds?: JumpingWild[]
  previousUnlockedRows?: number
  bookSpecialSymbolId?: string
  oddsMode?: OddsMode
  drySpinStreak?: number
  koComboRound?: number
  selectedCarBonus?: 'engine-wilds' | 'gold-car-mult' | 'safe-sticky'
  lockedSyncCols?: [number, number]
  chapterMode?: 'radiant-bloom' | 'blood-moon'
  realmMode?: 'olympus' | 'hades'
  secondChanceRescue?: boolean
}

export function getEffectiveSlotRtp(nominalRtpPct: number, mode?: OddsMode): number {
  return oddsBoostedRtp(nominalRtpPct, mode)
}

export interface EvaluateSlotOptions {
  reelHeights?: number[]
  persistentMultiplier?: number
  allowCascades?: boolean
  freeSpin?: boolean
  featureTier?: 'boost' | 'standard' | 'super'
  previousSpots?: Record<string, number>
  previousGlobalOrbMult?: number
  previousTrailStep?: number
  previousRoamingWilds?: RoamingWild[]
  roamingWilds?: RoamingWild[]
  previousJumpingWilds?: JumpingWild[]
  jumpingWilds?: JumpingWild[]
  previousUnlockedRows?: number
  goldPlatedCells?: Array<[number, number]>
  lanternMerged?: { col: number; row: number; m1: number; m2: number; merged: number }
  bookSpecialSymbolId?: string
  topTrackerRow?: string[]
  syncedReels?: number[]
  sandstormTriggered?: boolean
  oddsMode?: OddsMode
  koComboRound?: number
  selectedCarBonus?: 'engine-wilds' | 'gold-car-mult' | 'safe-sticky'
  lockedSyncCols?: [number, number]
  chapterMode?: 'radiant-bloom' | 'blood-moon'
  realmMode?: 'olympus' | 'hades'
  secondChanceRescue?: boolean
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
  signatureMechanic: SlotSignatureMechanic
  reelHeights: number[]
  waysToWin: number
  cascades: SlotCascadeStep[]
  cascadeMultiplier: number
  expandedWildReels: number[]
  duelMultipliers: SlotDuelMultiplier[]
  collectedValues: SlotCollectedValue[]
  collectorTotal: number
  anticipationReels: number[]
  holdAndWin?: HoldAndWinState
  collectorTrail?: CollectorTrailState
  duelShowdowns?: DuelShowdown[]
  multiplierOrbs?: MultiplierOrb[]
  globalOrbMultiplier?: number
  multiplierSpots?: Record<string, number>
  splitCells?: SplitCell[]
  nudgeReels?: NudgeReel[]
  roamingWilds?: RoamingWild[]
  jumpingWilds?: JumpingWild[]
  unlockedRows?: number
  xbombDetonations?: XBombDetonation[]
  obsidianMysteryReveals?: ObsidianMysteryReveal[]
  goldPlatedCells?: Array<[number, number]>
  goldWildFlips?: GoldWildFlip[]
  lanternTrail?: LanternTrailState
  syncedReels?: number[]
  chargeMeter?: ChargeMeterState
  bookSpecialSymbolId?: string
  bookExpandedReels?: number[]
  bookScatterPayout?: number
  topTrackerRow?: string[]
  mysteryRevealedSymbolId?: string
  bonusWheelMultiplier?: number
  fullBoardFortuneBonus?: FullBoardFortuneBonus
  sandstormTriggered?: boolean
  jackpotDrop?: SlotJackpotDrop | null
  uniqueEvent?: SlotUniqueEvent
  secondChanceRescue?: boolean
}

const linePatterns: Record<number, number[][]> = {
  3: [
    // Core 5 lines (indices 0..4 preserved identically)
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0],
    [2, 2, 2, 2, 2],
    [0, 1, 2, 1, 0],
    [2, 1, 0, 1, 2],
    // Commercial 20-line 5x3 extensions
    [0, 0, 1, 2, 2],
    [2, 2, 1, 0, 0],
    [1, 0, 0, 0, 1],
    [1, 2, 2, 2, 1],
    [0, 0, 1, 0, 0],
    [2, 2, 1, 2, 2],
    [1, 0, 1, 2, 1],
    [1, 2, 1, 0, 1],
    [0, 1, 1, 1, 0],
    [2, 1, 1, 1, 2],
    [1, 0, 0, 1, 2],
    [1, 2, 2, 1, 0],
    [0, 0, 2, 0, 0],
    [2, 2, 0, 2, 2],
    [1, 0, 2, 0, 1],
  ],
  4: [
    // Core 8 lines (indices 0..7 preserved identically)
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0],
    [2, 2, 2, 2, 2],
    [3, 3, 3, 3, 3],
    [0, 1, 2, 3, 2],
    [3, 2, 1, 0, 1],
    [1, 0, 1, 2, 1],
    [2, 3, 2, 1, 2],
    // Commercial 18-line 5x4 extensions
    [0, 1, 1, 1, 0],
    [3, 2, 2, 2, 3],
    [1, 2, 2, 2, 1],
    [2, 1, 1, 1, 2],
    [0, 0, 1, 2, 3],
    [3, 3, 2, 1, 0],
    [1, 2, 3, 2, 1],
    [2, 1, 0, 1, 2],
    [0, 1, 2, 1, 0],
    [3, 2, 1, 2, 3],
  ],
  5: [
    // Core 7 lines (indices 0..6 preserved identically)
    [2, 2, 2, 2, 2, 2],
    [0, 0, 0, 0, 0, 0],
    [4, 4, 4, 4, 4, 4],
    [1, 1, 1, 1, 1, 1],
    [3, 3, 3, 3, 3, 3],
    [0, 1, 2, 3, 4, 3],
    [4, 3, 2, 1, 0, 1],
    // Commercial 15-line 5x5 extensions
    [0, 1, 2, 1, 0, 1],
    [4, 3, 2, 3, 4, 3],
    [1, 2, 3, 2, 1, 2],
    [3, 2, 1, 2, 3, 2],
    [1, 0, 1, 2, 3, 2],
    [3, 4, 3, 2, 1, 2],
    [2, 1, 0, 1, 2, 1],
    [2, 3, 4, 3, 2, 3],
  ],
  6: [
    [2, 2, 2, 2, 2, 2],
    [0, 0, 0, 0, 0, 0],
    [3, 3, 3, 3, 3, 3],
    [1, 1, 1, 1, 1, 1],
    [4, 4, 4, 4, 4, 4],
    [5, 5, 5, 5, 5, 5],
  ],
  7: [
    [3, 3, 3, 3, 3, 3],
    [0, 0, 0, 0, 0, 0],
    [1, 1, 1, 1, 1, 1],
    [2, 2, 2, 2, 2, 2],
    [4, 4, 4, 4, 4, 4],
    [5, 5, 5, 5, 5, 5],
    [6, 6, 6, 6, 6, 6],
  ],
}

const CASCADE_LADDER_BASE = [1, 1, 1.5, 2, 3, 5] as const
const CASCADE_LADDER_FS = [1, 2, 3, 5, 8, 12] as const
const MEGAWAYS_CASCADE_BASE = [1, 1.5, 2, 3, 4, 5, 6] as const
const MEGAWAYS_CASCADE_FS = [1, 2, 3, 4, 5, 6, 7, 8, 10] as const
const OLYMPUS_CASCADE_BASE = [1, 1.15, 1.4, 1.8, 2.5, 3.5] as const
const OLYMPUS_CASCADE_FS = [1, 2, 3, 5, 8, 12, 15] as const
const RHYTHM_CASCADE_BASE = [1, 1.2, 1.5, 2.2, 3.5, 5] as const
const PRISM_CASCADE_LADDER = [1, 1, 1.15, 1.3, 1.5, 2] as const
const GOLD_PLATED_REEL_HEIGHTS: readonly number[] = [4, 5, 5, 5, 4]
const LANTERN_TRAIL_BASE = [1, 2, 3, 5] as const
const LANTERN_TRAIL_FS = [2, 4, 6, 10] as const
const FULL_BOARD_FORTUNE_MULT = 10

function getCascadeLadder(template: SlotTemplate, isFreeSpin: boolean, isSuper: boolean): readonly number[] {
  if (template.signatureMechanic === 'gold-plated-ways') {
    return isFreeSpin || isSuper ? LANTERN_TRAIL_FS : LANTERN_TRAIL_BASE
  }
  if (template.signatureMechanic === 'cluster-jumping-wilds') {
    return PRISM_CASCADE_LADDER
  }
  const highMode = isFreeSpin || isSuper
  if (template.mechanicFamily === 'megaways') {
    return highMode ? MEGAWAYS_CASCADE_FS : MEGAWAYS_CASCADE_BASE
  }
  if (template.signatureMechanic === 'orb-accumulator') {
    return highMode ? OLYMPUS_CASCADE_FS : OLYMPUS_CASCADE_BASE
  }
  if (template.signatureMechanic === 'charge-meter' || template.signatureMechanic === 'sandstorm-chain') {
    return highMode ? CASCADE_LADDER_FS : RHYTHM_CASCADE_BASE
  }
  return highMode ? CASCADE_LADDER_FS : CASCADE_LADDER_BASE
}

function hasDynamicReelHeights(template: SlotTemplate): boolean {
  return (
    template.mechanicFamily === 'megaways' ||
    (template.minRows !== undefined && template.maxRows !== undefined && template.maxRows > template.minRows)
  )
}

function getFortuneCenterCells(template: SlotTemplate): Array<[number, number]> {
  const cells: Array<[number, number]> = []
  if (template.id === 'vault-rush') {
    const startCol = Math.max(0, Math.floor((template.reels - 3) / 2))
    const endCol = Math.min(template.reels - 1, startCol + 2)
    for (let col = startCol; col <= endCol; col++) {
      for (let row = 0; row < Math.min(3, template.rows); row++) {
        cells.push([col, row])
      }
    }
    return cells
  }
  if (template.id === 'coop-cluck') {
    const startCol = Math.max(0, Math.floor((template.reels - 3) / 2))
    const endCol = Math.min(template.reels - 1, startCol + 2)
    const startRow = template.rows >= 4 ? 1 : 0
    const endRow = Math.min(template.rows - 1, startRow + 1)
    for (let col = startCol; col <= endCol; col++) {
      for (let row = startRow; row <= endRow; row++) {
        cells.push([col, row])
      }
    }
    return cells
  }
  return cells
}

function allCenterCellsMatch(
  template: SlotTemplate,
  grid: SlotGrid,
  cells: ReadonlyArray<[number, number]>,
): boolean {
  if (cells.length === 0) return false
  let targetRegularId: string | null = null
  for (const [col, row] of cells) {
    const id = grid[col]?.[row]
    if (!id) return false
    const sym = template.symbols.find((s) => s.id === id)
    if (!sym) return false
    if (sym.kind === 'wild') continue
    if (sym.kind !== 'regular') return false
    if (targetRegularId === null) {
      targetRegularId = sym.id
    } else if (targetRegularId !== sym.id) {
      return false
    }
  }
  return true
}

function scaleHoldAndWinCoinsByMultiplier(
  coins: HoldAndWinCoin[],
  mult: number,
  maxTotalMultiplier: number,
): void {
  const currentSum = coins.reduce((sum, c) => sum + c.value, 0)
  if (currentSum <= 0 || mult <= 1) return
  const targetSum = Math.min(maxTotalMultiplier, currentSum * mult)
  const effectiveFactor = targetSum / currentSum
  if (effectiveFactor <= 1) return
  for (let i = 0; i < coins.length; i++) {
    coins[i] = {
      ...coins[i],
      value: Math.round(coins[i].value * effectiveFactor * 100) / 100,
    }
  }
}
const DUEL_POOL_STANDARD = [2, 2, 2, 2, 3, 3, 4, 5, 8, 10, 15] as const
const DUEL_POOL_KATANA_BASE = [2, 2, 2, 2, 2, 3, 3, 4] as const
const DUEL_POOL_ARENA_BASE = [2, 2, 2, 2, 2, 3, 3, 4, 5, 8, 10] as const
const DUEL_POOL_ARENA = [2, 2, 2, 2, 3, 3, 4, 5, 8, 10, 15, 25] as const
const DUEL_POOL_ARENA_SUPER = [5, 5, 5, 5, 5, 8, 8, 10, 15, 25, 50] as const
const DUEL_POOL_HIGH_BASE = [2, 2, 2, 2, 2, 3, 3, 4, 5, 8, 10, 15, 25] as const
const DUEL_POOL_HIGH = [2, 2, 2, 2, 3, 3, 4, 5, 8, 10, 15, 25, 50, 100] as const
const DUEL_POOL_HIGH_SUPER = [5, 5, 5, 5, 5, 8, 8, 10, 12, 15, 25, 50, 100] as const
const KO_UPPERCUT_DUEL_POOL = [2, 2, 3, 3, 5] as const
const KO_UPPERCUT_COMBO_POOL = [5, 5, 5, 8, 10, 15, 25] as const
const KO_UPPERCUT_SUPER_POOL = [5, 8, 10, 15, 25, 50] as const
const SUGAR_BOMB_BASE = [2, 2, 2, 2, 3, 3, 4, 5, 8, 10] as const
const SUGAR_BOMB_POOL = [2, 2, 2, 2, 3, 3, 4, 5, 8, 10, 15, 25, 50] as const
const ORB_POOL_BASE = [2, 2, 2, 2, 3, 3, 4, 5, 6, 8, 10, 12] as const
const ORB_POOL_STANDARD = [2, 2, 2, 3, 3, 4, 5, 6, 8, 10, 12, 15, 20] as const
const ORB_POOL_SUPER = [5, 5, 5, 8, 8, 10, 15, 20, 25, 50] as const
const VEGAS_WHEEL_BASE = [2, 2, 2, 2, 3, 3, 4, 5, 8, 10] as const
const VEGAS_WHEEL_STANDARD = [2, 2, 2, 3, 3, 5, 8, 10, 15, 25] as const
const VEGAS_WHEEL_SUPER = [5, 8, 10, 15, 25] as const

export const SLOT_FS_LEVEL_MAX = 3
export const SLOT_FS_LEVEL_TARGET = 6
export const SLOT_FS_LEVEL_EXTRA_SPINS = 2
export const SLOT_FS_GLOBAL_MULT_CAP = 10
export const SLOT_FS_MULT_STEP_MIN_RATIO = 2.5

export function clampBonusPayout(
  currentRoundPayout: number,
  spinPayout: number,
  roundMaxWinCap: number,
): { effectivePayout: number; nextRoundPayout: number; hitCap: boolean } {
  const safeCap = Math.max(0, Number(roundMaxWinCap.toFixed(2)))
  const safeCurrent = Math.max(0, Number(currentRoundPayout.toFixed(2)))
  const safeSpin = Math.max(0, Number(spinPayout.toFixed(2)))
  const remainingHeadroom = Math.max(0, Number((safeCap - safeCurrent).toFixed(2)))
  const effectivePayout = Math.max(0, Math.min(safeSpin, remainingHeadroom))
  const nextRoundPayout = Math.min(safeCap, Number((safeCurrent + effectivePayout).toFixed(2)))
  return {
    effectivePayout,
    nextRoundPayout,
    hitCap: safeCap > 0 && nextRoundPayout >= safeCap,
  }
}

export function allowsStickyWildBonusMode(
  wantedMode?: string,
  selectedCarBonus?: string,
  templateId?: string,
  realmMode?: 'olympus' | 'hades',
): boolean {
  if (templateId === 'zeus-vs-hades') {
    return (
      realmMode === 'hades' ||
      wantedMode === 'hades-inferno' ||
      wantedMode === 'olympus-clash'
    )
  }
  return (
    wantedMode === 'train-robbery' ||
    wantedMode === 'dead-mans-hand' ||
    wantedMode === 'hades-inferno' ||
    wantedMode === 'olympus-clash' ||
    selectedCarBonus === 'safe-sticky'
  )
}

export function stickyWildReelCap(
  featureTier?: 'boost' | 'standard' | 'super',
  wantedMode?: string,
): number {
  return featureTier === 'super' || wantedMode === 'dead-mans-hand' ? 3 : 2
}

const SECOND_CHANCE_RESCUE_CHANCE: Record<OddsMode, number> = {
  strict: 0.035,
  balanced: 0.05,
  lucky: 0.07,
}

function secondChanceRescueHeadline(templateId: SlotTemplateId): string {
  switch (templateId) {
    case 'gates-ascent':
      return 'ZEUS THUNDER RESCUE!'
    case 'wanted-revelation':
      return 'OUTLAW DYNAMITE RESCUE!'
    case 'iron-fist':
      return 'IRON KNOCKOUT RESCUE!'
    case 'blue-samurai':
    case 'ghostblade-strike':
      return 'SHOGUN BLADE RESCUE!'
    case 'bassline-bonus':
      return 'NOVA ENCORE RESCUE!'
    case 'zeus-vs-hades':
      return 'OLYMPUS THUNDER RESCUE!'
    case 'cyber-kitsune':
      return 'KITSUNE NINE-TAIL RESCUE!'
    case 'valkyrie-frost':
      return 'VALKYRIE FROST RESCUE!'
    case 'jade-qipao-ways':
      return 'IMPERIAL LANTERN RESCUE!'
    default:
      return 'MASCOT SECOND-CHANCE RESCUE!'
  }
}

export function parseSlotMaxWin(maxWinLabel: string): number {
  const numeric = Number(String(maxWinLabel).replace(/[^0-9.]/g, ''))
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 10000
}
const TRAIL_STAGE_MULTS = [1, 2, 3, 10] as const
const PAYER_VALUES = [1, 1, 2, 2, 3, 5] as const
const JACKPOT_MULT: Record<JackpotTier, number> = {
  mini: 25,
  minor: 100,
  major: 500,
  grand: 5000,
}
const JACKPOT_RANK: Record<JackpotTier, number> = {
  mini: 1,
  minor: 2,
  major: 3,
  grand: 4,
}

const DUEL_FIGHTERS_WESTERN: ReadonlyArray<[string, string]> = [
  ['OUTLAW', 'MARSHAL'],
  ['BANDIT', 'SHERIFF'],
  ['DEADEYE', 'BOUNTY'],
]

const DUEL_FIGHTERS_ARENA: ReadonlyArray<[string, string]> = [
  ['TITAN', 'STRIKER'],
  ['BRAWLER', 'CHAMPION'],
  ['IRONCLAD', 'KNOCKOUT'],
]

const DUEL_FIGHTERS_MYTHIC: ReadonlyArray<[string, string]> = [
  ['ZEUS', 'HADES'],
  ['OLYMPUS', 'UNDERWORLD'],
  ['THUNDERBOLT', 'HELLFIRE'],
]

function orbColorForValue(value: number): string {
  if (value >= 100) return '#fbbf24'
  if (value >= 15) return '#c084fc'
  if (value >= 6) return '#34d399'
  return '#38bdf8'
}

function isJackpotModifier(mod: HoldAndWinCoinModifier): mod is JackpotTier {
  return mod === 'mini' || mod === 'minor' || mod === 'major' || mod === 'grand'
}

function highestJackpotFromCoins(coins: readonly HoldAndWinCoin[], stake: number): SlotJackpotDrop | null {
  let best: JackpotTier | null = null
  for (const coin of coins) {
    if (isJackpotModifier(coin.modifier)) {
      if (!best || JACKPOT_RANK[coin.modifier] > JACKPOT_RANK[best]) {
        best = coin.modifier
      }
    }
  }
  if (!best) return null
  const multiplier = JACKPOT_MULT[best]
  return { tier: best, multiplier, payout: multiplier * stake }
}

function effectiveSymbolWeight(
  symbol: SlotSymbolDefinition,
  mode: OddsMode,
  pityActive = false,
): number {
  if (mode === 'strict') return symbol.weight
  const mods = oddsSlotWeightModifiers(mode)
  const pityBoost = pityActive && mode === 'lucky' ? 1.35 : 1
  if (symbol.kind === 'scatter') return symbol.weight * mods.scatterBoost
  if (symbol.kind === 'wild') return symbol.weight * mods.wildBoost * pityBoost
  if (symbol.kind === 'bonus') {
    return symbol.weight * (1 + (mods.scatterBoost - 1) * 0.5)
  }
  if (
    symbol.kind === 'regular' &&
    (symbol.id.endsWith('-hero') ||
      symbol.id.endsWith('-mid1') ||
      symbol.id.endsWith('-mid2') ||
      (symbol.payouts[5] ?? 0) >= 8)
  ) {
    return symbol.weight * mods.highPayBoost * pityBoost
  }
  return symbol.weight
}

interface CachedTemplateMeta {
  byId: Map<string, SlotSymbolDefinition>
  wild?: SlotSymbolDefinition
  scatter?: SlotSymbolDefinition
  bonus?: SlotSymbolDefinition
  multiplier?: SlotSymbolDefinition
  hero?: SlotSymbolDefinition
  firstRegular: SlotSymbolDefinition
  regulars: readonly SlotSymbolDefinition[]
  strictTotalWeight: number
  strictCumulative: readonly number[]
  strictNonWildSymbols: readonly SlotSymbolDefinition[]
  strictNonWildTotalWeight: number
  strictNonWildCumulative: readonly number[]
}

const templateMetaCache = new WeakMap<SlotTemplate, CachedTemplateMeta>()

function getTemplateMeta(template: SlotTemplate): CachedTemplateMeta {
  let meta = templateMetaCache.get(template)
  if (meta) return meta

  const byId = new Map<string, SlotSymbolDefinition>()
  const regulars: SlotSymbolDefinition[] = []
  let wild: SlotSymbolDefinition | undefined
  let scatter: SlotSymbolDefinition | undefined
  let bonus: SlotSymbolDefinition | undefined
  let multiplier: SlotSymbolDefinition | undefined
  let hero: SlotSymbolDefinition | undefined
  const strictCumulative: number[] = []
  let strictTotalWeight = 0
  const strictNonWildSymbols: SlotSymbolDefinition[] = []
  const strictNonWildCumulative: number[] = []
  let strictNonWildTotalWeight = 0

  for (const sym of template.symbols) {
    byId.set(sym.id, sym)
    if (sym.kind === 'regular') regulars.push(sym)
    else if (sym.kind === 'wild' && !wild) wild = sym
    else if (sym.kind === 'scatter' && !scatter) scatter = sym
    else if (sym.kind === 'bonus' && !bonus) bonus = sym
    else if (sym.kind === 'multiplier' && !multiplier) multiplier = sym
    if (sym.id.endsWith('-hero') && !hero) hero = sym

    strictTotalWeight += sym.weight
    strictCumulative.push(strictTotalWeight)
    if (sym.kind !== 'wild') {
      strictNonWildSymbols.push(sym)
      strictNonWildTotalWeight += sym.weight
      strictNonWildCumulative.push(strictNonWildTotalWeight)
    }
  }

  meta = {
    byId,
    wild,
    scatter,
    bonus,
    multiplier,
    hero,
    firstRegular: regulars[0] ?? template.symbols[0],
    regulars,
    strictTotalWeight,
    strictCumulative,
    strictNonWildSymbols,
    strictNonWildTotalWeight,
    strictNonWildCumulative,
  }
  templateMetaCache.set(template, meta)
  return meta
}

function weightedSymbol(
  template: SlotTemplate,
  roll: number,
  mode: OddsMode = 'strict',
  pityActive = false,
): SlotSymbolDefinition {
  if (mode === 'strict') {
    const meta = getTemplateMeta(template)
    const target = Math.min(0.999999999, Math.max(0, roll)) * meta.strictTotalWeight
    const cum = meta.strictCumulative
    for (let i = 0; i < cum.length; i++) {
      if (target <= cum[i]) return template.symbols[i]
    }
    return template.symbols[template.symbols.length - 1]
  }
  const total = template.symbols.reduce(
    (sum, symbol) => sum + effectiveSymbolWeight(symbol, mode, pityActive),
    0,
  )
  let cursor = Math.min(0.999999999, Math.max(0, roll)) * total
  for (const symbol of template.symbols) {
    cursor -= effectiveSymbolWeight(symbol, mode, pityActive)
    if (cursor <= 0) return symbol
  }
  return template.symbols[template.symbols.length - 1]
}

function weightedSymbolExcludingWild(
  template: SlotTemplate,
  roll: number,
  mode: OddsMode = 'strict',
  pityActive = false,
): SlotSymbolDefinition {
  if (mode === 'strict') {
    const meta = getTemplateMeta(template)
    const target = Math.min(0.999999999, Math.max(0, roll)) * meta.strictNonWildTotalWeight
    const cum = meta.strictNonWildCumulative
    for (let i = 0; i < cum.length; i++) {
      if (target <= cum[i]) return meta.strictNonWildSymbols[i]
    }
    return meta.strictNonWildSymbols[meta.strictNonWildSymbols.length - 1] ?? template.symbols[0]
  }
  const pool = getTemplateMeta(template).strictNonWildSymbols
  const total = pool.reduce((sum, symbol) => sum + effectiveSymbolWeight(symbol, mode, pityActive), 0)
  let cursor = Math.min(0.999999999, Math.max(0, roll)) * total
  for (const symbol of pool) {
    cursor -= effectiveSymbolWeight(symbol, mode, pityActive)
    if (cursor <= 0) return symbol
  }
  return pool[pool.length - 1] ?? template.symbols[0]
}

function rollReelHeights(template: SlotTemplate, options?: SpinSlotOptions): number[] {
  if (template.signatureMechanic === 'gold-plated-ways') {
    return [...GOLD_PLATED_REEL_HEIGHTS]
  }
  if (template.signatureMechanic === 'xbomb-row-shatter') {
    const startRows =
      options?.featureTier === 'super'
        ? (template.maxRows ?? 6)
        : Math.max(
            template.minRows ?? 3,
            Math.min(template.maxRows ?? 6, Math.floor(options?.previousUnlockedRows ?? template.minRows ?? 3)),
          )
    return Array.from({ length: template.reels }, () => startRows)
  }
  if (hasDynamicReelHeights(template) && template.minRows && template.maxRows) {
    const span = template.maxRows - template.minRows + 1
    if (template.mechanicFamily === 'megaways' && template.minRows === 2 && template.maxRows === 7) {
      // Authentic commercial Megaways height curve (2–3 rows common, 6–7 rows rare for 117,649 ways thrills)
      return Array.from({ length: template.reels }, (_, column) => {
        const r = nextRoll(`slot:${template.id}:megaways-height:${column}`).roll
        if (r < 0.44) return 2
        if (r < 0.75) return 3
        if (r < 0.89) return 4
        if (r < 0.95) return 5
        if (r < 0.98) return 6
        return 7
      })
    }
    return Array.from({ length: template.reels }, (_, column) => {
      const r = nextRoll(`slot:${template.id}:megaways-height:${column}`).roll
      return template.minRows! + Math.min(span - 1, Math.floor(r * span))
    })
  }
  return Array.from({ length: template.reels }, () => template.rows)
}

function rollTopTrackerRow(
  template: SlotTemplate,
  scopePrefix: string,
  mode: OddsMode = 'strict',
  pityActive = false,
): string[] {
  return Array.from({ length: 4 }, (_, idx) => {
    const r = nextRoll(`${scopePrefix}:${idx}`).roll
    return weightedSymbol(template, r, mode, pityActive).id
  })
}

function driftRoamingWilds(
  template: SlotTemplate,
  previous: readonly RoamingWild[],
  freeSpin: boolean,
  scopePrefix: string,
): {
  drifted: RoamingWild[]
  merged?: { col: number; row: number; m1: number; m2: number; merged: number }
} {
  const drifted: RoamingWild[] = []
  const occupied = new Map<string, number>()
  let mergedEvent: { col: number; row: number; m1: number; m2: number; merged: number } | undefined

  for (let i = 0; i < previous.length; i++) {
    const prev = previous[i]
    const dc = nextInt(`${scopePrefix}:dc:${i}`, 3) - 1
    const dr = nextInt(`${scopePrefix}:dr:${i}`, 3) - 1
    let col = Math.max(0, Math.min(template.reels - 1, prev.col + dc))
    let row = Math.max(0, Math.min(template.rows - 1, prev.row + dr))
    // Ensure lantern glides to a neighboring cell whenever possible
    if (col === prev.col && row === prev.row) {
      col = (prev.col + 1) % template.reels
    }
    const key = `${col}:${row}`
    const existingIdx = occupied.get(key)
    const steppedMult =
      template.id === 'valkyrie-frost'
        ? Math.min(4, prev.multiplier + (freeSpin ? 1 : 0))
        : Math.min(10, prev.multiplier + (freeSpin ? 1 : 0))
    if (existingIdx !== undefined) {
      // Crossing lanterns / glacial wilds fuse multiplicatively on miko-spirit & valkyrie-frost (capped responsibly)
      if (template.id === 'miko-spirit' || template.id === 'valkyrie-frost') {
        const m1 = Math.max(2, drifted[existingIdx].multiplier)
        const m2 = Math.max(2, steppedMult)
        const cap = template.id === 'valkyrie-frost' ? 12 : 50
        const merged = Math.min(cap, m1 * m2)
        drifted[existingIdx] = {
          ...drifted[existingIdx],
          multiplier: merged,
        }
        mergedEvent = { col, row, m1, m2, merged }
      } else {
        drifted[existingIdx] = {
          ...drifted[existingIdx],
          multiplier: Math.min(10, drifted[existingIdx].multiplier + steppedMult),
        }
      }
    } else {
      occupied.set(key, drifted.length)
      drifted.push({ col, row, multiplier: Math.max(1, steppedMult) })
    }
  }
  return { drifted, merged: mergedEvent }
}

export function chooseBookSpecialSymbol(
  templateId: SlotTemplateId | string,
  scope = 'book-special',
): string {
  const template = getSlotTemplate(templateId)
  const regulars = template.symbols.filter((s) => s.kind === 'regular')
  const pool = regulars.length > 0 ? regulars : template.symbols
  const idx = nextInt(`slot:${template.id}:${scope}`, pool.length)
  return pool[idx].id
}

export function rollHoldAndWinRespin(
  templateId: SlotTemplateId | string,
  stake: number,
  existingCoins: HoldAndWinCoin[],
  respinsLeft: number,
  scope = 'hold-win',
): HoldAndWinRespinResult {
  const template = getSlotTemplate(templateId)
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 1
  const totalCells = template.reels * template.rows
  const lockedCoins: HoldAndWinCoin[] = existingCoins.map((c) => ({ ...c }))
  const occupied = new Set(lockedCoins.map((c) => `${c.col}:${c.row}`))

  const openCells: Array<{ col: number; row: number }> = []
  for (let col = 0; col < template.reels; col++) {
    for (let row = 0; row < template.rows; row++) {
      if (!occupied.has(`${col}:${row}`)) {
        openCells.push({ col, row })
      }
    }
  }

  if (respinsLeft <= 0 || openCells.length === 0) {
    const totalValue = lockedCoins.reduce((sum, coin) => sum + coin.value * safeStake, 0)
    return {
      lockedCoins,
      newCoins: [],
      respinsLeft: 0,
      finished: true,
      totalValue,
      jackpotDrop: null,
    }
  }

  const valuePool = template.collectorValues?.length ? template.collectorValues : [0.5, 1, 2, 5, 10, 25]
  const landChance = lockedCoins.length < 6 ? 0.095 : 0.06
  const newCoins: HoldAndWinCoin[] = []
  const maxTotalMultiplier = parseSlotMaxWin(template.maxWin)

  for (const cell of openCells) {
    const landRoll = nextFloat(`slot:${template.id}:${scope}:land:${cell.col}:${cell.row}`)
    if (landRoll >= landChance) continue

    const modRoll = nextFloat(`slot:${template.id}:${scope}:mod:${cell.col}:${cell.row}`)
    let modifier: HoldAndWinCoinModifier = 'coin'
    let value = 1

    if (modRoll < 0.0002) {
      modifier = 'grand'
      value = JACKPOT_MULT.grand
    } else if (modRoll < 0.0014) {
      modifier = 'major'
      value = JACKPOT_MULT.major
    } else if (modRoll < 0.007) {
      modifier = 'minor'
      value = JACKPOT_MULT.minor
    } else if (modRoll < 0.032) {
      modifier = 'mini'
      value = JACKPOT_MULT.mini
    } else if (modRoll < 0.082) {
      modifier = 'collector'
      const absorbed = lockedCoins.reduce((sum, c) => sum + c.value, 0)
      value = Math.min(75, Math.max(2, Math.round(absorbed * 100) / 100))
    } else if (modRoll < 0.132) {
      modifier = 'doubler'
      value = 2
      if (lockedCoins.length > 0) {
        const targetCount = Math.min(
          lockedCoins.length,
          1 + nextInt(`slot:${template.id}:${scope}:dbl-count:${cell.col}:${cell.row}`, 2),
        )
        const indices = shuffle(
          `slot:${template.id}:${scope}:dbl-pick:${cell.col}:${cell.row}`,
          lockedCoins.map((_, idx) => idx),
        ).slice(0, targetCount)
        for (const idx of indices) {
          lockedCoins[idx] = {
            ...lockedCoins[idx],
            value: Math.min(250, lockedCoins[idx].value * 2),
          }
        }
      }
    } else if (modRoll < 0.182) {
      modifier = 'payer'
      const pIdx = nextInt(`slot:${template.id}:${scope}:payer-val:${cell.col}:${cell.row}`, PAYER_VALUES.length)
      value = PAYER_VALUES[pIdx]
      for (let i = 0; i < lockedCoins.length; i++) {
        lockedCoins[i] = {
          ...lockedCoins[i],
          value: Math.min(250, lockedCoins[i].value + value),
        }
      }
    } else {
      modifier = 'coin'
      const vRoll = nextFloat(`slot:${template.id}:${scope}:val:${cell.col}:${cell.row}`)
      const vIdx = Math.min(valuePool.length - 1, Math.floor(Math.pow(vRoll, 2.35) * valuePool.length))
      value = valuePool[vIdx]
    }

    const coin: HoldAndWinCoin = { col: cell.col, row: cell.row, value, modifier }
    newCoins.push(coin)
    lockedCoins.push(coin)
  }

  const allFilled = lockedCoins.length >= totalCells
  const nextRespinsLeft = allFilled ? 0 : newCoins.length > 0 ? 3 : Math.max(0, respinsLeft - 1)
  const finished = allFilled || nextRespinsLeft <= 0
  let jackpotDrop = highestJackpotFromCoins(newCoins, safeStake)
  if (allFilled && (!jackpotDrop || jackpotDrop.tier !== 'grand')) {
    jackpotDrop = {
      tier: 'grand',
      multiplier: JACKPOT_MULT.grand,
      payout: JACKPOT_MULT.grand * safeStake,
    }
  }

  // Turbo Fortune Full-Board Bonus (10×): fires once when all center 3×3 vault positions fill during Hold & Win
  let fullBoardBonusTriggered = false
  let fullBoardBonusMultiplier: number | undefined
  if (template.id === 'vault-rush') {
    const centerCells = getFortuneCenterCells(template)
    const wasCenterFilledBefore =
      centerCells.length > 0 && centerCells.every(([c, r]) => occupied.has(`${c}:${r}`))
    const nowOccupied = new Set(lockedCoins.map((c) => `${c.col}:${c.row}`))
    const isCenterFilledNow =
      centerCells.length > 0 && centerCells.every(([c, r]) => nowOccupied.has(`${c}:${r}`))
    if (!wasCenterFilledBefore && (isCenterFilledNow || allFilled)) {
      fullBoardBonusTriggered = true
      fullBoardBonusMultiplier = FULL_BOARD_FORTUNE_MULT
      scaleHoldAndWinCoinsByMultiplier(
        lockedCoins,
        FULL_BOARD_FORTUNE_MULT,
        maxTotalMultiplier,
      )
    }
  }

  const rawMultSum = lockedCoins.reduce((sum, coin) => sum + coin.value, 0)
  if (rawMultSum > maxTotalMultiplier && rawMultSum > 0) {
    const downFactor = maxTotalMultiplier / rawMultSum
    for (let i = 0; i < lockedCoins.length; i++) {
      lockedCoins[i] = {
        ...lockedCoins[i],
        value: Math.floor(lockedCoins[i].value * downFactor * 100) / 100,
      }
    }
  }

  const totalValue = lockedCoins.reduce((sum, coin) => sum + coin.value * safeStake, 0)

  return {
    lockedCoins,
    newCoins,
    respinsLeft: nextRespinsLeft,
    finished,
    totalValue,
    jackpotDrop,
    ...(fullBoardBonusTriggered
      ? { fullBoardBonusTriggered, fullBoardBonusMultiplier }
      : {}),
  }
}

export function createSlotGrid(templateId: SlotTemplateId | string, options?: SpinSlotOptions): SlotRollReceipt {
  const template = getSlotTemplate(templateId)
  const mode: OddsMode = options?.oddsMode ?? getActiveOddsMode()
  const pityActive = mode === 'lucky' && (options?.drySpinStreak ?? 0) >= 6
  const reelHeights = rollReelHeights(template, options)
  let firstFairness: FairnessReceipt | undefined
  const symbols: string[][] = Array.from({ length: template.reels }, (_, column) => {
    const activeH = Math.min(reelHeights[column] ?? template.rows, template.rows)
    return Array.from({ length: template.rows }, (_, row) => {
      if (row >= activeH) {
        return template.symbols[0].id
      }
      const fairness = nextRoll(`slot:${template.id}:${column}:${row}`)
      firstFairness ??= fairness
      // Standard commercial Megaways rule: Wild never lands on Reel 1 (column 0)
      if (template.mechanicFamily === 'megaways' && column === 0) {
        return weightedSymbolExcludingWild(template, fairness.roll, mode, pityActive).id
      }
      return weightedSymbol(template, fairness.roll, mode, pityActive).id
    })
  })

  const meta = getTemplateMeta(template)
  const wildSym = meta.wild
  const scatterSym = meta.scatter
  const bonusSym = meta.bonus

  // Top tracker row for Megaways Tracker titles
  const topTrackerRow =
    template.signatureMechanic === 'megaways-tracker'
      ? rollTopTrackerRow(template, `slot:${template.id}:top-tracker`, mode, pityActive)
      : undefined

  // Deterministic gentle scatter nudge for Lucky / Balanced practice modes (applied prior to reel sync)
  if (mode !== 'strict' && scatterSym && !options?.guaranteedScatters) {
    const stickySet = new Set(options?.stickyWildReels ?? [])
    const scatterReels = new Set<number>()
    let scatterTotal = 0
    for (let c = 0; c < template.reels; c++) {
      const activeH = Math.max(1, reelHeights[c] ?? template.rows)
      for (let r = 0; r < activeH; r++) {
        if (symbols[c][r] === scatterSym.id) {
          scatterTotal += 1
          scatterReels.add(c)
        }
      }
    }
    const openScatterCols = Array.from({ length: template.reels }, (_, idx) => idx).filter(
      (col) => !scatterReels.has(col) && !stickySet.has(col),
    )
    if (openScatterCols.length > 0 && scatterTotal < 3) {
      const nudgeChance =
        scatterTotal === 2
          ? (mode === 'lucky' ? (pityActive ? 0.24 : 0.16) : 0.08)
          : (mode === 'lucky' ? (pityActive ? 0.06 : 0.03) : 0.012)
      if (nextFloat(`slot:${template.id}:odds-scatter-nudge:${mode}`) < nudgeChance) {
        const pickColIdx = nextInt(`slot:${template.id}:odds-scatter-col:${mode}`, openScatterCols.length)
        const targetCol = openScatterCols[pickColIdx]
        const activeH = Math.max(1, reelHeights[targetCol] ?? template.rows)
        const targetRow = nextInt(`slot:${template.id}:odds-scatter-row:${mode}`, activeH)
        symbols[targetCol][targetRow] = scatterSym.id
      }
    }
  }

  // Thunder Sync: link 2 (or 3) adjacent reels with identical columns
  let syncedReels: number[] | undefined
  if (template.signatureMechanic === 'thunder-sync') {
    if (template.id === 'storm-banner' && options?.lockedSyncCols) {
      const c1 = Math.max(0, Math.min(template.reels - 1, Math.floor(options.lockedSyncCols[0])))
      const c2 = Math.max(0, Math.min(template.reels - 1, Math.floor(options.lockedSyncCols[1])))
      syncedReels = c1 === c2 ? [c1] : [c1, c2]
      symbols[c2] = [...symbols[c1]]
    } else {
      const triggerChance =
        options?.freeSpin || options?.featureTier === 'super'
          ? 1
          : options?.featureTier === 'boost'
            ? 0.24
            : 0.09
      if (nextFloat(`slot:${template.id}:sync-trigger`) < triggerChance) {
        const tripleChance =
          options?.featureTier === 'super' ? 0.65 : options?.freeSpin ? 0.22 : 0.02
        const syncCount =
          template.reels >= 3 && nextFloat(`slot:${template.id}:sync-size`) < tripleChance ? 3 : 2
        const startCol = nextInt(`slot:${template.id}:sync-start`, Math.max(1, template.reels - syncCount + 1))
        syncedReels = Array.from({ length: syncCount }, (_, offset) => startCol + offset)
        for (let i = 1; i < syncedReels.length; i++) {
          const targetCol = syncedReels[i]
          symbols[targetCol] = [...symbols[startCol]]
        }
      }
    }
  }

  // Dust Rail Heist Car Ladder: engine-wilds injects an extra Express Nudge Wild
  if (template.id === 'dust-rail' && options?.selectedCarBonus === 'engine-wilds' && wildSym) {
    const candidateCols = Array.from({ length: template.reels }, (_, c) => c).filter(
      (c) => c >= 1 && c <= template.reels - 2 && !symbols[c].includes(wildSym.id),
    )
    const targetCol =
      candidateCols.length > 0
        ? candidateCols[nextInt(`slot:${template.id}:engine-wild-col`, candidateCols.length)]
        : Math.min(template.reels - 1, 1 + nextInt(`slot:${template.id}:engine-wild-fallback`, Math.max(1, template.reels - 2)))
    const activeH = Math.max(1, reelHeights[targetCol] ?? template.rows)
    const targetRow = nextInt(`slot:${template.id}:engine-wild-row`, activeH)
    symbols[targetCol][targetRow] = wildSym.id
  }

  // Roaming Lanterns: drift existing lanterns or seed super starting lanterns
  let roamingWilds: RoamingWild[] | undefined
  let lanternMerged: { col: number; row: number; m1: number; m2: number; merged: number } | undefined
  if (template.signatureMechanic === 'roaming-lanterns' && wildSym) {
    if (options?.previousRoamingWilds?.length) {
      const driftRes = driftRoamingWilds(
        template,
        options.previousRoamingWilds,
        Boolean(options.freeSpin),
        `slot:${template.id}:roam`,
      )
      roamingWilds = driftRes.drifted
      lanternMerged = driftRes.merged
    } else if (options?.featureTier === 'super') {
      roamingWilds = [
        { col: 1, row: Math.min(1, template.rows - 1), multiplier: 2 },
        { col: Math.min(3, template.reels - 1), row: Math.min(2, template.rows - 1), multiplier: 2 },
      ]
    }
    if (roamingWilds?.length) {
      for (const lantern of roamingWilds) {
        symbols[lantern.col][lantern.row] = wildSym.id
      }
    }
  }

  // Boost / Super tier enhancements on grid generation
  if (options?.featureTier === 'boost' && scatterSym) {
    if (nextFloat(`slot:${template.id}:boost-scatter`) < 0.25) {
      const c = nextInt(`slot:${template.id}:boost-scatter-col`, template.reels)
      const h = Math.max(1, reelHeights[c] ?? template.rows)
      const r = nextInt(`slot:${template.id}:boost-scatter-row`, h)
      symbols[c][r] = scatterSym.id
    }
  }
  // Zeus vs Hades dual-realm cadence tuning:
  // - Olympus: slightly higher duel cadence with balanced lightning multipliers
  // - Hades: rarer wild triggers with sticky inferno duel reels in Free Spins (higher variance)
  if (template.id === 'zeus-vs-hades' && wildSym) {
    const realm = options?.realmMode ?? 'olympus'
    if (realm === 'hades') {
      const trimRate = options?.freeSpin ? 0.56 : 0.28
      for (let c = 0; c < template.reels; c++) {
        const activeH = Math.min(reelHeights[c] ?? template.rows, symbols[c].length)
        for (let r = 0; r < activeH; r++) {
          if (symbols[c][r] === wildSym.id && nextFloat(`slot:${template.id}:hades-trim:${c}:${r}`) < trimRate) {
            symbols[c][r] = meta.firstRegular.id
          }
        }
      }
    } else if (!options?.freeSpin && realm === 'olympus') {
      const hasWild = symbols.some((col) => col.includes(wildSym.id))
      if (!hasWild && nextFloat(`slot:${template.id}:olympus-base-spark`) < 0.012) {
        const pickCol = 1 + nextInt(`slot:${template.id}:olympus-base-col`, Math.max(1, template.reels - 2))
        const activeH = Math.max(1, reelHeights[pickCol] ?? template.rows)
        const pickRow = nextInt(`slot:${template.id}:olympus-base-row`, activeH)
        if (symbols[pickCol][pickRow] !== scatterSym?.id) {
          symbols[pickCol][pickRow] = wildSym.id
        }
      }
    }
  }

  // Free Spins elevated signature mechanic frequency (does NOT affect base-game Strict RTP)
  if (options?.freeSpin && wildSym && template.id === 'cyber-kitsune') {
    const kitsuneSlashChance = options.featureTier === 'super' ? 0.40 : 0.32
    const hasWild = symbols.some((col) => col.includes(wildSym.id))
    if (!hasWild && nextFloat(`slot:${template.id}:fs-kitsune-slash`) < kitsuneSlashChance) {
      const pickCol = 1 + nextInt(`slot:${template.id}:fs-kitsune-col`, Math.max(1, template.reels - 2))
      const activeH = Math.max(1, reelHeights[pickCol] ?? template.rows)
      const pickRow = nextInt(`slot:${template.id}:fs-kitsune-row`, activeH)
      if (symbols[pickCol][pickRow] !== scatterSym?.id) {
        symbols[pickCol][pickRow] = wildSym.id
      }
    }
  }

  if (options?.freeSpin && wildSym && template.id === 'valkyrie-frost') {
    const frostWalkChance = options.featureTier === 'super' ? 0.28 : 0.06
    const activeRoaming = roamingWilds?.length ?? 0
    if (activeRoaming === 0 && nextFloat(`slot:${template.id}:fs-frost-walk`) < frostWalkChance) {
      const pickCol = 1 + nextInt(`slot:${template.id}:fs-frost-col`, Math.max(1, template.reels - 2))
      const activeH = Math.max(1, reelHeights[pickCol] ?? template.rows)
      const pickRow = nextInt(`slot:${template.id}:fs-frost-row`, activeH)
      if (symbols[pickCol][pickRow] !== scatterSym?.id) {
        symbols[pickCol][pickRow] = wildSym.id
        roamingWilds = [{ col: pickCol, row: pickRow, multiplier: options.featureTier === 'super' ? 2 : 1 }]
      }
    }
  }

  if (options?.freeSpin && wildSym && template.signatureMechanic === 'duel-vs') {
    const isZeusHades = template.id === 'zeus-vs-hades'
    const isHadesRealm = isZeusHades && options.realmMode === 'hades'
    const duelBoostChance = isHadesRealm
      ? (options.featureTier === 'super' ? 0.12 : 0.05)
      : isZeusHades
        ? (options.featureTier === 'super' ? 0.58 : 0.54)
        : (options.featureTier === 'super' ? 0.5 : 0.42)
    if (duelBoostChance > 0 && nextFloat(`slot:${template.id}:fs-duel-boost`) < duelBoostChance) {
      const stickySet = new Set(options.stickyWildReels ?? [])
      const openCols = Array.from({ length: template.reels }, (_, c) => c).filter(
        (c) => !stickySet.has(c) && !symbols[c].includes(wildSym.id),
      )
      if (openCols.length > 0) {
        const pickCol = openCols[nextInt(`slot:${template.id}:fs-duel-col`, openCols.length)]
        const activeH = Math.max(1, reelHeights[pickCol] ?? template.rows)
        const pickRow = nextInt(`slot:${template.id}:fs-duel-row`, activeH)
        symbols[pickCol][pickRow] = wildSym.id
      }
    }
  }

  // Free Spins Zeus Orb cadence on orb-accumulator slots (does NOT affect base-game Strict RTP)
  if (options?.freeSpin && meta.multiplier && template.signatureMechanic === 'orb-accumulator') {
    const hasOrb = symbols.some((col, c) =>
      col.slice(0, reelHeights[c] ?? template.rows).includes(meta.multiplier!.id),
    )
    const orbDropChance = options.featureTier === 'super' ? 0.48 : 0.36
    if (!hasOrb && nextFloat(`slot:${template.id}:fs-orb-drop`) < orbDropChance) {
      const pickCol = nextInt(`slot:${template.id}:fs-orb-col`, template.reels)
      const activeH = Math.max(1, reelHeights[pickCol] ?? template.rows)
      const pickRow = nextInt(`slot:${template.id}:fs-orb-row`, activeH)
      if (symbols[pickCol][pickRow] !== scatterSym?.id) {
        symbols[pickCol][pickRow] = meta.multiplier.id
      }
    }
  }

  // Free Spins furnace heat on charge-meter tumble slots (e.g., forge-anvil, bassline-bonus)
  if (options?.freeSpin && template.signatureMechanic === 'charge-meter') {
    const heatChance = options.featureTier === 'super' ? 0.55 : 0.45
    if (nextFloat(`slot:${template.id}:fs-charge-heat`) < heatChance) {
      const mid1 = template.symbols.find((s) => s.id.endsWith('-mid1')) ?? meta.firstRegular
      const tenSym = template.symbols.find((s) => s.label === '10')
      if (tenSym) {
        for (let c = 0; c < template.reels; c++) {
          const activeH = Math.min(reelHeights[c] ?? template.rows, symbols[c].length)
          for (let r = 0; r < activeH; r++) {
            if (symbols[c][r] === tenSym.id) {
              symbols[c][r] = mid1.id
            }
          }
        }
      }
    }
  }

  // Apply sticky wild reels during Free Spins for expanding-wilds titles
  if (wildSym && options?.stickyWildReels?.length) {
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
  const neededScatters = Math.min(template.reels, Math.max(0, options?.guaranteedScatters ?? 0))
  if (scatterSym && neededScatters > 0) {
    for (let i = 0; i < neededScatters; i++) {
      const col = Math.min(template.reels - 1, Math.floor((i * template.reels) / neededScatters))
      const maxRow = Math.max(1, reelHeights[col] ?? template.rows)
      const row = Math.min(maxRow - 1, Math.floor(nextRoll(`slot:${template.id}:feature-scatter:${i}`).roll * maxRow))
      symbols[col][row] = scatterSym.id
    }
  }

  // Guarantee at least 3 vault/pearl coins on Hold & Win feature buy entry without colliding with scatters
  if (
    template.signatureMechanic === 'hold-and-win' &&
    bonusSym &&
    (options?.featureTier === 'super' ||
      (options?.featureTier === 'standard' && neededScatters >= 3))
  ) {
    for (let i = 0; i < 3; i++) {
      const col = Math.min(template.reels - 1, i + 1)
      let row = nextInt(`slot:${template.id}:super-hw-row:${i}`, template.rows)
      if (scatterSym && symbols[col][row] === scatterSym.id) {
        row = (row + 1) % template.rows
      }
      symbols[col][row] = bonusSym.id
    }
  }

  // Prism Pop (cluster-jumping-wilds): persist Jumping Wilds in Free Spins or seed 2 locked wilds on Super Bonus
  if (template.signatureMechanic === 'cluster-jumping-wilds' && wildSym) {
    const carried = options?.previousJumpingWilds ?? []
    if (carried.length > 0) {
      for (const jw of carried.slice(0, 3)) {
        if (jw.col >= 0 && jw.col < template.reels && jw.row >= 0 && jw.row < template.rows) {
          symbols[jw.col][jw.row] = wildSym.id
        }
      }
    } else if (options?.featureTier === 'super') {
      const seeds: Array<[number, number]> = [
        [2, 2],
        [4, 4],
      ]
      for (const [c, r] of seeds) {
        if (c < template.reels && r < template.rows && symbols[c][r] !== scatterSym?.id) {
          symbols[c][r] = wildSym.id
        }
      }
    }
  }

  // Jade Qipao Ways (gold-plated-ways): deterministic Gold-Plated middle reels (1, 2, 3),
  // 100% Gold-Plated Reel 2 during Free Spins, and 2 pre-charged Wilds on Super Bonus!
  let goldPlatedCells: Array<[number, number]> | undefined
  if (template.signatureMechanic === 'gold-plated-ways') {
    if (options?.featureTier === 'super' && wildSym) {
      const preWildSeeds: Array<[number, number]> = [
        [1, 2],
        [3, 2],
      ]
      for (const [wc, wr] of preWildSeeds) {
        const activeH = Math.min(reelHeights[wc] ?? template.rows, template.rows)
        let targetRow = Math.min(activeH - 1, wr)
        if (scatterSym && symbols[wc][targetRow] === scatterSym.id) {
          targetRow = (targetRow + 1) % activeH
        }
        symbols[wc][targetRow] = wildSym.id
      }
    }
    goldPlatedCells = rollGoldPlatedCells(
      template,
      symbols,
      reelHeights,
      `slot:${template.id}:gold-plate`,
      Boolean(options?.freeSpin),
      options?.featureTier === 'super',
      options?.featureTier === 'boost',
    )
  }

  return {
    fairness: firstFairness ?? nextRoll(`slot:${template.id}:fallback`),
    templateId: template.id,
    symbols,
    reelHeights,
    ...(topTrackerRow ? { topTrackerRow } : {}),
    ...(syncedReels ? { syncedReels } : {}),
    ...(roamingWilds ? { roamingWilds } : {}),
    ...(lanternMerged ? { lanternMerged } : {}),
    ...(goldPlatedCells ? { goldPlatedCells } : {}),
  }
}

function symbolAt(template: SlotTemplate, id: string): SlotSymbolDefinition {
  return getTemplateMeta(template).byId.get(id) ?? template.symbols[0]
}

function lineFor(template: SlotTemplate, grid: SlotGrid, pattern: number[], line: number, stake: number): SlotWin | null {
  const first = symbolAt(template, grid[0]?.[pattern[0]] ?? template.symbols[0].id)
  const base = first.kind === 'wild' ? getTemplateMeta(template).firstRegular : first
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

function evaluateMegawaysGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  reelHeights: number[],
  stake: number,
  topTrackerRow?: string[],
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
      let trackerMatch = 0
      if (topTrackerRow && col >= 1 && col <= 4) {
        const trackerSymId = topTrackerRow[col - 1]
        if (trackerSymId) {
          const trackerSym = symbolAt(template, trackerSymId)
          if (trackerSym.id === sym.id || trackerSym.kind === 'wild') {
            trackerMatch = 1
          }
        }
      }
      const totalColMatches = colMatches.length + trackerMatch
      if (totalColMatches > 0) {
        consecutiveReels += 1
        waysCount *= totalColMatches
        cells.push(...colMatches)
      } else {
        break
      }
    }
    const basePay = sym.payouts[consecutiveReels]
    if (consecutiveReels >= 3 && basePay) {
      // Scale ways cleanly so authentic 2–7 row (up to 117,649 ways) multi-way hits feel exciting
      // while keeping Strict base-game RTP squarely inside the calibrated casino band.
      const waysScale = 1 + Math.min(8, Math.log2(Math.max(1, waysCount)))
      const waysCoeff = (template.maxRows ?? template.rows) >= 7 ? 0.38 : 0.14
      wins.push({
        line: lineIndex++,
        symbolId: sym.id,
        count: consecutiveReels,
        amount: stake * basePay * (waysScale * waysCoeff),
        cells,
      })
    }
  }
  return wins
}

const ORTHO_DIRS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

/**
 * True orthogonal BFS cluster evaluation (5+ orthogonally adjacent matching regular symbols,
 * bridged by any Jumping Rainbow Prism Wilds). Participating wild multipliers boost cluster wins.
 */
function evaluateOrthogonalClusterGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  reelHeights: number[],
  stake: number,
  jumpingWilds: readonly JumpingWild[],
  isFreeSpin = false,
): SlotWin[] {
  const cols = template.reels
  const rows = template.rows
  const wildLookup = new Map<string, JumpingWild>()
  for (const jw of jumpingWilds) {
    wildLookup.set(`${jw.col}:${jw.row}`, jw)
  }

  const regulars = getTemplateMeta(template).regulars
  const wins: SlotWin[] = []
  let lineIndex = 0

  for (const sym of regulars) {
    const visitedRegular = new Set<string>()
    for (let startCol = 0; startCol < cols; startCol++) {
      const activeH = Math.min(reelHeights[startCol] ?? rows, grid[startCol]?.length ?? rows)
      for (let startRow = 0; startRow < activeH; startRow++) {
        const startKey = `${startCol}:${startRow}`
        if (visitedRegular.has(startKey)) continue
        if (grid[startCol]?.[startRow] !== sym.id) continue

        // BFS from this unvisited regular symbol cell, traversing matching regular cells + any wild cells
        const queue: Array<[number, number]> = [[startCol, startRow]]
        const componentSet = new Set<string>([startKey])
        const componentCells: Array<[number, number]> = [[startCol, startRow]]
        visitedRegular.add(startKey)

        while (queue.length > 0) {
          const [cc, cr] = queue.shift()!
          for (const [dc, dr] of ORTHO_DIRS) {
            const nc = cc + dc
            const nr = cr + dr
            if (nc < 0 || nc >= cols || nr < 0) continue
            const nh = Math.min(reelHeights[nc] ?? rows, grid[nc]?.length ?? rows)
            if (nr >= nh) continue
            const nKey = `${nc}:${nr}`
            if (componentSet.has(nKey)) continue
            const nId = grid[nc]?.[nr]
            if (!nId) continue
            const nSym = symbolAt(template, nId)
            if (nSym.id === sym.id || nSym.kind === 'wild') {
              componentSet.add(nKey)
              componentCells.push([nc, nr])
              if (nSym.id === sym.id) visitedRegular.add(nKey)
              queue.push([nc, nr])
            }
          }
        }

        if (componentCells.length >= 5) {
          const size = componentCells.length
          const basePay =
            size >= 12
              ? (sym.payouts[6] ?? 4.8) * (1 + Math.min(1.5, (size - 12) * 0.14))
              : size >= 9
                ? (sym.payouts[5] ?? 2.4)
                : size >= 7
                  ? (sym.payouts[4] ?? 1.0)
                  : (sym.payouts[3] ?? 0.4)

          // Participating Jumping Wilds amplify this cluster (additive combination capped at 256x)
          let wildFactor = 0
          for (const [wc, wr] of componentCells) {
            const jw = wildLookup.get(`${wc}:${wr}`)
            if (jw) {
              wildFactor += Math.max(1, jw.multiplier)
            }
          }
          const appliedWildFactor = wildFactor > 0 ? Math.min(256, wildFactor) : 1

          const fsClusterScale = isFreeSpin ? 0.32 : 1
          wins.push({
            line: lineIndex++,
            symbolId: sym.id,
            count: size,
            amount: stake * basePay * 0.52 * appliedWildFactor * fsClusterScale,
            cells: componentCells,
          })
        }
      }
    }
  }

  return wins
}

function areOrthogonallyAdjacent(a: { col: number; row: number }, b: { col: number; row: number }): boolean {
  return Math.abs(a.col - b.col) + Math.abs(a.row - b.row) === 1
}

function hopJumpingWildsAndRefill(
  template: SlotTemplate,
  grid: SlotGrid,
  winningCells: Array<[number, number]>,
  jumpingWilds: JumpingWild[],
  stepIndex: number,
  mode: OddsMode,
): { nextGrid: SlotGrid; nextJumpingWilds: JumpingWild[]; synergyTriggered: boolean } {
  const wildSym = getTemplateMeta(template).wild
  const winKeySet = new Set(winningCells.map(([c, r]) => `${c}:${r}`))
  let synergyTriggered = false

  // 1. Identify which jumping wilds participated in a winning cluster and check pre-hop adjacent synergy
  const nextWilds: JumpingWild[] = jumpingWilds.map((w) => ({ ...w }))
  const occupiedAfter = new Set<string>(nextWilds.map((w) => `${w.col}:${w.row}`))

  for (let i = 0; i < nextWilds.length; i++) {
    const w = nextWilds[i]
    const wKey = `${w.col}:${w.row}`
    if (!winKeySet.has(wKey)) continue

    const hasAdjacentWild = jumpingWilds.some((other, oi) => oi !== i && areOrthogonallyAdjacent(w, other))
    // Adjacent wild synergy doubles multiplier on first synergy hop (up to 256x), otherwise +1x per winning hop
    const nextMult =
      hasAdjacentWild && stepIndex <= 2
        ? Math.min(256, Math.max(2, w.multiplier * 2))
        : Math.min(256, w.multiplier + 1)
    if (hasAdjacentWild) synergyTriggered = true

    // Gather orthogonal neighbors inside 7x7 bounds, preferring unoccupied cells
    const openNeighbors: Array<[number, number]> = []
    const allNeighbors: Array<[number, number]> = []
    for (const [dc, dr] of ORTHO_DIRS) {
      const nc = w.col + dc
      const nr = w.row + dr
      if (nc >= 0 && nc < template.reels && nr >= 0 && nr < template.rows) {
        allNeighbors.push([nc, nr])
        if (!occupiedAfter.has(`${nc}:${nr}`)) {
          openNeighbors.push([nc, nr])
        }
      }
    }
    const pool = openNeighbors.length > 0 ? openNeighbors : allNeighbors
    const pick =
      pool.length > 0
        ? pool[nextInt(`slot:${template.id}:jw-hop:${stepIndex}:${i}`, pool.length)]
        : ([w.col, w.row] as [number, number])

    occupiedAfter.delete(wKey)
    occupiedAfter.add(`${pick[0]}:${pick[1]}`)
    nextWilds[i] = {
      col: pick[0],
      row: pick[1],
      multiplier: nextMult,
      hops: w.hops + 1,
      fromCol: w.col,
      fromRow: w.row,
    }
  }

  // 2. Remove winning regular cells (keep pinned positions of jumping wilds clear for re-stamping)
  const pinnedMap = new Map<string, JumpingWild>()
  for (const w of nextWilds) {
    pinnedMap.set(`${w.col}:${w.row}`, w)
  }

  const nextGrid: SlotGrid = grid.map((col, colIndex) => {
    const survivors: string[] = []
    for (let row = 0; row < template.rows; row++) {
      const key = `${colIndex}:${row}`
      if (winKeySet.has(key)) continue
      if (wildSym && col[row] === wildSym.id) continue
      survivors.push(col[row])
    }
    // Fill remaining non-pinned slots with gravity drop from top
    const pinnedRowsInCol = new Set<number>()
    for (const w of nextWilds) {
      if (w.col === colIndex) pinnedRowsInCol.add(w.row)
    }
    const nonPinnedCount = template.rows - pinnedRowsInCol.size
    const trimmedSurvivors = survivors.slice(-nonPinnedCount)
    const missing = Math.max(0, nonPinnedCount - trimmedSurvivors.length)
    const incoming: string[] = Array.from({ length: missing }, (_, idx) => {
      const r = nextRoll(`slot:${template.id}:prism-refill:${stepIndex}:${colIndex}:${idx}`).roll
      // Cap total simultaneous Jumping Wilds to 3
      const canSpawnWild = nextWilds.length < 3
      return (canSpawnWild ? weightedSymbol(template, r, mode) : weightedSymbolExcludingWild(template, r, mode)).id
    })
    const filledNonPinned = [...incoming, ...trimmedSurvivors]
    const outCol: string[] = new Array(template.rows)
    let cursor = 0
    for (let row = 0; row < template.rows; row++) {
      if (pinnedRowsInCol.has(row) && wildSym) {
        outCol[row] = wildSym.id
      } else {
        outCol[row] = filledNonPinned[cursor++] ?? template.symbols[0].id
      }
    }
    return outCol
  })

  // Register any newly tumbled wilds up to max 3
  if (wildSym && nextWilds.length < 3) {
    for (let col = 0; col < template.reels && nextWilds.length < 3; col++) {
      for (let row = 0; row < template.rows && nextWilds.length < 3; row++) {
        if (nextGrid[col][row] === wildSym.id && !pinnedMap.has(`${col}:${row}`)) {
          const added: JumpingWild = { col, row, multiplier: 1, hops: 0 }
          nextWilds.push(added)
          pinnedMap.set(`${col}:${row}`, added)
        }
      }
    }
  }

  return { nextGrid, nextJumpingWilds: nextWilds, synergyTriggered }
}

const OBSIDIAN_COIN_POOL = [2, 2, 3, 5, 8, 10, 15, 25, 50, 100] as const

/**
 * Deterministic Gold-Plated middle-reel (cols 1, 2, 3) spawning for `gold-plated-ways`.
 * During Free Spins (or Super Bonus), Reel 2 (column index 2) spawns 100% Gold-Plated for all regular symbols!
 */
function rollGoldPlatedCells(
  template: SlotTemplate,
  grid: SlotGrid,
  reelHeights: number[],
  scopePrefix: string,
  isFreeSpin: boolean,
  isSuper: boolean,
  isBoost = false,
): Array<[number, number]> {
  const plated: Array<[number, number]> = []
  for (let col = 1; col <= Math.min(3, template.reels - 2); col += 1) {
    const activeH = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
    for (let row = 0; row < activeH; row += 1) {
      const sym = symbolAt(template, grid[col][row])
      if (sym.kind !== 'regular') continue
      if (col === 2 && (isFreeSpin || isSuper)) {
        plated.push([col, row])
        continue
      }
      const chance =
        col === 2
          ? (isBoost ? 0.42 : 0.34)
          : (isFreeSpin || isSuper ? 0.34 : isBoost ? 0.30 : 0.24)
      if (nextFloat(`${scopePrefix}:${col}:${row}`) < chance) {
        plated.push([col, row])
      }
    }
  }
  return plated
}

/**
 * Cascade drop for `gold-plated-ways`:
 * - Any winning cell that is Gold-Plated does NOT vanish — it stays in place and flips into a Wild!
 * - Non-winning Gold-Plated survivors keep their gold plating as they fall by gravity.
 * - Fresh incoming middle-reel regular symbols roll deterministic Gold-Plated status (Reel 2 = 100% Gold in FS).
 */
function dropGoldPlatedCascadeGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  winningCells: Array<[number, number]>,
  goldPlatedSet: Set<string>,
  reelHeights: number[],
  stepIndex: number,
  isFreeSpin: boolean,
  isSuper: boolean,
  mode: OddsMode = 'strict',
): {
  nextGrid: SlotGrid
  nextGoldSet: Set<string>
  flips: GoldWildFlip[]
} {
  const wildSym = getTemplateMeta(template).wild
  const winSet = new Set(winningCells.map(([c, r]) => `${c}:${r}`))
  const flippedSet = new Set<string>()
  const flips: GoldWildFlip[] = []

  if (wildSym) {
    for (const [c, r] of winningCells) {
      const key = `${c}:${r}`
      if (flippedSet.has(key)) continue
      if (goldPlatedSet.has(key) && grid[c]?.[r] !== wildSym.id) {
        flippedSet.add(key)
        flips.push({ col: c, row: r, step: stepIndex })
      }
    }
  }

  const nextGoldSet = new Set<string>()
  const nextGrid: SlotGrid = grid.map((col, colIndex) => {
    const activeH = Math.min(reelHeights[colIndex] ?? template.rows, col.length)
    const pinnedRows = new Set<number>()
    for (let r = 0; r < activeH; r += 1) {
      if (flippedSet.has(`${colIndex}:${r}`)) pinnedRows.add(r)
    }

    const survivors: Array<{ id: string; isGold: boolean }> = []
    for (let r = 0; r < activeH; r += 1) {
      const key = `${colIndex}:${r}`
      if (pinnedRows.has(r)) continue
      if (winSet.has(key)) continue
      survivors.push({ id: col[r], isGold: goldPlatedSet.has(key) })
    }

    const nonPinnedSlots = activeH - pinnedRows.size
    const missing = Math.max(0, nonPinnedSlots - survivors.length)
    const incoming: Array<{ id: string; isGold: boolean }> = Array.from({ length: missing }, (_, idx) => {
      const r = nextRoll(`slot:${template.id}:gold-cascade:${stepIndex}:${colIndex}:${idx}`).roll
      const sym =
        colIndex === 0
          ? weightedSymbolExcludingWild(template, r, mode)
          : weightedSymbol(template, r, mode)
      let isGold = false
      if (colIndex >= 1 && colIndex <= 3 && sym.kind === 'regular') {
        if (colIndex === 2 && (isFreeSpin || isSuper)) {
          isGold = true
        } else {
          const chance = colIndex === 2 ? 0.34 : isFreeSpin || isSuper ? 0.34 : 0.24
          isGold = nextFloat(`slot:${template.id}:gold-cascade-plate:${stepIndex}:${colIndex}:${idx}`) < chance
        }
      }
      return { id: sym.id, isGold }
    })

    const combined = [...incoming, ...survivors]
    const outCol = [...col]
    let cursor = 0
    for (let r = 0; r < activeH; r += 1) {
      if (pinnedRows.has(r) && wildSym) {
        outCol[r] = wildSym.id
      } else {
        const entry = combined[cursor++]
        outCol[r] = entry?.id ?? template.symbols[0].id
        if (entry?.isGold) {
          nextGoldSet.add(`${colIndex}:${r}`)
        }
      }
    }
    return outCol
  })

  return { nextGrid, nextGoldSet, flips }
}

function evaluateClusterGrid(
  template: SlotTemplate,
  grid: SlotGrid,
  reelHeights: number[],
  stake: number,
): SlotWin[] {
  const counts = new Map<string, Array<[number, number]>>()
  const wildCells: Array<[number, number]> = []
  for (let col = 0; col < template.reels; col++) {
    const activeH = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
    for (let row = 0; row < activeH; row++) {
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
  const dynamicHeights = hasDynamicReelHeights(template)
  const clusterPayScale = dynamicHeights ? 0.82 : template.reels >= 6 ? 0.95 : 1.15
  const wins: SlotWin[] = []
  let lineIndex = 0
  for (const [symbolId, positions] of counts.entries()) {
    const combinedCount = positions.length + wildCells.length
    if (combinedCount >= threshold) {
      const sym = symbolAt(template, symbolId)
      const tier = combinedCount >= threshold + 4 ? 5 : combinedCount >= threshold + 2 ? 4 : 3
      const pay = sym.payouts[tier] ?? sym.payouts[3] ?? 0.5
      wins.push({
        line: lineIndex++,
        symbolId,
        count: combinedCount,
        amount: stake * pay * clusterPayScale,
        cells: [...positions, ...wildCells],
      })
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
  mode: OddsMode = 'strict',
): { nextGrid: SlotGrid; incomingCoords: Array<[number, number]> } {
  const removeSet = new Set(winningCells.map(([c, r]) => `${c}:${r}`))
  const incomingCoords: Array<[number, number]> = []
  const nextGrid = grid.map((col, colIndex) => {
    const activeH = Math.min(reelHeights[colIndex] ?? template.rows, col.length)
    const survivors: string[] = []
    for (let row = 0; row < activeH; row++) {
      if (!removeSet.has(`${colIndex}:${row}`)) survivors.push(col[row])
    }
    const missing = activeH - survivors.length
    const incoming: string[] = Array.from({ length: missing }, (_, idx) => {
      incomingCoords.push([colIndex, idx])
      const r = nextRoll(`slot:${template.id}:cascade:${stepIndex}:${colIndex}:${idx}`).roll
      return weightedSymbol(template, r, mode).id
    })
    const tail = col.slice(activeH)
    return [...incoming, ...survivors, ...tail]
  })
  return { nextGrid, incomingCoords }
}

function detectSyncedReels(grid: SlotGrid, reelHeights: number[]): number[] {
  const syncedSet = new Set<number>()
  for (let col = 0; col < grid.length - 1; col++) {
    const hA = Math.min(reelHeights[col] ?? grid[col].length, grid[col].length)
    const hB = Math.min(reelHeights[col + 1] ?? grid[col + 1].length, grid[col + 1].length)
    if (hA !== hB || hA === 0) continue
    let identical = true
    for (let row = 0; row < hA; row++) {
      if (grid[col][row] !== grid[col + 1][row]) {
        identical = false
        break
      }
    }
    if (identical) {
      syncedSet.add(col)
      syncedSet.add(col + 1)
    }
  }
  return Array.from(syncedSet).sort((a, b) => a - b)
}

function rollOrbValue(
  templateId: SlotTemplateId,
  scope: string,
  isSuper: boolean,
  isFreeSpin = false,
): number {
  const pool = isSuper ? ORB_POOL_SUPER : isFreeSpin ? ORB_POOL_STANDARD : ORB_POOL_BASE
  const roll = nextFloat(`slot:${templateId}:orb:${scope}`)
  const skew = isSuper ? 3.0 : isFreeSpin ? 2.4 : 4.2
  const idx = Math.min(pool.length - 1, Math.floor(Math.pow(roll, skew) * pool.length))
  return pool[idx]
}

export function evaluateSlot(
  templateId: SlotTemplateId | string,
  grid: SlotGrid,
  stake = 1,
  fairness?: FairnessReceipt,
  options?: EvaluateSlotOptions,
): SlotEvaluation {
  const template = getSlotTemplate(templateId)
  const mode: OddsMode = options?.oddsMode ?? 'strict'
  const payoutBoost = mode === 'strict' ? 1 : getOddsModeConfig(mode).payoutBoost
  const safeStake = Number.isFinite(stake) && stake > 0 ? stake : 1
  const reelHeights = options?.reelHeights
    ? [...options.reelHeights]
    : template.signatureMechanic === 'gold-plated-ways'
      ? [...GOLD_PLATED_REEL_HEIGHTS]
      : template.signatureMechanic === 'xbomb-row-shatter'
        ? Array.from({ length: template.reels }, () =>
            options?.featureTier === 'super'
              ? (template.maxRows ?? 6)
              : Math.max(template.minRows ?? 3, Math.min(template.maxRows ?? 6, Math.floor(options?.previousUnlockedRows ?? 3))),
          )
        : Array.from({ length: template.reels }, () => template.rows)
  const isSuper = options?.featureTier === 'super'
  const isFreeSpin = Boolean(options?.freeSpin)
  let waysToWin = hasDynamicReelHeights(template)
    ? reelHeights.reduce((prod, h) => prod * h, 1)
    : (linePatterns[template.rows] ?? linePatterns[3]).length

  const workingGrid: SlotGrid = grid.map((col) => [...col])
  const meta = getTemplateMeta(template)
  const scatter = meta.scatter
  const bonus = meta.bonus
  const multiplierSymbol = meta.multiplier
  const wildSymbol = meta.wild

  let uniqueEvent: SlotUniqueEvent | undefined
  let uniqueBonusMult = 1
  let gridMutated = false

  // Roaming Lanterns: handle direct evaluateSlot calls with previousRoamingWilds
  let roamingWilds: RoamingWild[] | undefined
  let lanternMerged = options?.lanternMerged
  if (template.signatureMechanic === 'roaming-lanterns' && wildSymbol) {
    if (options?.roamingWilds) {
      roamingWilds = options.roamingWilds.map((w) => ({ ...w }))
    } else if (options?.previousRoamingWilds?.length) {
      const driftRes = driftRoamingWilds(
        template,
        options.previousRoamingWilds,
        isFreeSpin,
        `slot:${template.id}:eval-roam`,
      )
      roamingWilds = driftRes.drifted
      lanternMerged = lanternMerged ?? driftRes.merged
      for (const lantern of roamingWilds) {
        workingGrid[lantern.col][lantern.row] = wildSymbol.id
      }
      gridMutated = true
    } else {
      roamingWilds = []
    }
    const existingKeys = new Set(roamingWilds.map((w) => `${w.col}:${w.row}`))
    for (let col = 0; col < template.reels; col++) {
      for (let row = 0; row < template.rows; row++) {
        if (workingGrid[col][row] === wildSymbol.id && !existingKeys.has(`${col}:${row}`)) {
          roamingWilds.push({ col, row, multiplier: isSuper ? 2 : 1 })
          existingKeys.add(`${col}:${row}`)
        }
      }
    }
    // Miko Spirit (lantern-merge-mult): during Free Spins, 2+ lanterns resonate multiplicatively.
    // Valkyrie's Frost Throne (frost-walking-vault): fuse surplus walking wilds cleanly so standard
    // Free Spins stay bounded to 1 persistent walking wild (2 on Super) without runaway full-wild boards.
    if (template.id === 'miko-spirit' && !lanternMerged && isFreeSpin && roamingWilds.length >= 2) {
      const m1 = Math.max(2, roamingWilds[0].multiplier)
      const m2 = Math.max(2, roamingWilds[1].multiplier)
      const merged = Math.min(50, m1 * m2)
      lanternMerged = {
        col: roamingWilds[0].col,
        row: roamingWilds[0].row,
        m1,
        m2,
        merged,
      }
    } else if (template.id === 'valkyrie-frost' && isFreeSpin) {
      const maxPersistent = isSuper ? 2 : 1
      if (roamingWilds.length > maxPersistent) {
        roamingWilds.sort((a, b) => b.multiplier - a.multiplier)
        const m1 = Math.max(1, roamingWilds[0].multiplier)
        const m2 = Math.max(1, roamingWilds[1].multiplier)
        const fused = Math.min(isSuper ? 12 : 5, m1 + m2)
        roamingWilds[0] = { ...roamingWilds[0], multiplier: fused }
        if (!lanternMerged) {
          lanternMerged = {
            col: roamingWilds[0].col,
            row: roamingWilds[0].row,
            m1,
            m2,
            merged: fused,
          }
        }
        roamingWilds = roamingWilds.slice(0, maxPersistent)
      }
    }
  }

  // Thunder Sync detection / passthrough (+ Storm Banner lockedSyncCols)
  let syncedReels: number[] | undefined
  if (template.signatureMechanic === 'thunder-sync') {
    if (template.id === 'storm-banner' && options?.lockedSyncCols) {
      const c1 = Math.max(0, Math.min(template.reels - 1, Math.floor(options.lockedSyncCols[0])))
      const c2 = Math.max(0, Math.min(template.reels - 1, Math.floor(options.lockedSyncCols[1])))
      syncedReels = c1 === c2 ? [c1] : [c1, c2]
      workingGrid[c2] = [...workingGrid[c1]]
      gridMutated = true
      const lockedCells: Array<[number, number]> = []
      for (const col of syncedReels) {
        for (let r = 0; r < template.rows; r++) {
          lockedCells.push([col, r])
        }
      }
      uniqueEvent = {
        twistId: 'storm-column-lock',
        headline: 'STORM COLUMN LOCK!',
        detail: `Reels ${c1 + 1} & ${c2 + 1} locked in Thunder Sync`,
        bonusMultiplier: syncedReels.length >= 3 ? 3 : 2,
        affectedCells: lockedCells,
        accentHex: template.atmosphere.accentHex,
      }
    } else {
      syncedReels = options?.syncedReels ?? detectSyncedReels(workingGrid, reelHeights)
    }
  }

  // Dust Rail Heist Car Ladder: engine-wilds extra express wild when evaluated directly
  if (template.id === 'dust-rail' && options?.selectedCarBonus === 'engine-wilds' && wildSymbol) {
    const existingWildCols = workingGrid.reduce((cnt, col) => cnt + (col.includes(wildSymbol.id) ? 1 : 0), 0)
    if (existingWildCols < 2) {
      const openCols = Array.from({ length: template.reels }, (_, c) => c).filter(
        (c) => c >= 1 && c <= template.reels - 2 && !workingGrid[c].includes(wildSymbol.id),
      )
      if (openCols.length > 0) {
        const pickCol = openCols[nextInt(`slot:${template.id}:eval-engine-wild-col`, openCols.length)]
        const pickRow = nextInt(`slot:${template.id}:eval-engine-wild-row`, template.rows)
        workingGrid[pickCol][pickRow] = wildSymbol.id
        gridMutated = true
      }
    }
  }

  // Expanding / Duel / xSplit / xNudge / Roaming Wilds
  const expandedWildReels: number[] = []
  const duelMultipliers: SlotDuelMultiplier[] = []
  let duelShowdowns: DuelShowdown[] | undefined
  let splitCells: SplitCell[] | undefined
  let nudgeReels: NudgeReel[] | undefined

  if (template.mechanicFamily === 'expanding-wilds' && wildSymbol) {
    if (template.signatureMechanic === 'duel-vs') duelShowdowns = []
    if (template.signatureMechanic === 'katana-xsplit') splitCells = []
    if (template.signatureMechanic === 'xnudge-express') nudgeReels = []

    const splitMap = new Map<string, SplitCell>()

    for (let col = 0; col < template.reels; col++) {
      const firstWildRow = workingGrid[col]?.findIndex((id) => id === wildSymbol.id) ?? -1
      if (firstWildRow >= 0) {
        expandedWildReels.push(col)
        for (let row = 0; row < template.rows; row++) {
          workingGrid[col][row] = wildSymbol.id
        }

        if (template.signatureMechanic === 'duel-vs') {
          const isHigh = (template.duelMaxMultiplier ?? 25) >= 100
          const isZeusHades = template.id === 'zeus-vs-hades'
          const isHadesRealm = isZeusHades && options?.realmMode === 'hades'
          const pool = isHigh
            ? (isSuper ? DUEL_POOL_HIGH_SUPER : isFreeSpin ? DUEL_POOL_HIGH : DUEL_POOL_HIGH_BASE)
            : (isSuper ? DUEL_POOL_ARENA_SUPER : isFreeSpin ? DUEL_POOL_ARENA : DUEL_POOL_ARENA_BASE)
          const baseSkew = isSuper ? 3.4 : isFreeSpin ? (isHigh ? 3.8 : 3.6) : (isHigh ? 4.4 : 4.3)
          const skew = isHadesRealm
            ? (isFreeSpin ? (isSuper ? 3.5 : 4.25) : 4.1)
            : isZeusHades
              ? (isFreeSpin ? 3.55 : 4.5)
              : baseSkew
          const leftRoll = nextFloat(`slot:${template.id}:duel-left:${col}`)
          const rightRoll = nextFloat(`slot:${template.id}:duel-right:${col}`)
          const leftMult = pool[Math.min(pool.length - 1, Math.floor(Math.pow(leftRoll, skew) * pool.length))]
          const rightMult = pool[Math.min(pool.length - 1, Math.floor(Math.pow(rightRoll, skew) * pool.length))]
          const winnerSide: 'left' | 'right' =
            nextFloat(`slot:${template.id}:duel-winner:${col}`) < 0.5 ? 'left' : 'right'
          const winningMult = winnerSide === 'left' ? leftMult : rightMult
          const fighters = isZeusHades
            ? DUEL_FIGHTERS_MYTHIC
            : isHigh
              ? DUEL_FIGHTERS_WESTERN
              : DUEL_FIGHTERS_ARENA
          const pair = fighters[col % fighters.length]
          duelShowdowns!.push({
            column: col,
            leftMult,
            rightMult,
            winnerSide,
            winningMult,
            fighterLeft: pair[0],
            fighterRight: pair[1],
          })
          duelMultipliers.push({ column: col, value: winningMult })
        } else if (template.signatureMechanic === 'xnudge-express') {
          const steps = Math.max(1, firstWildRow === 0 ? template.rows - 1 : firstWildRow)
          const carBonusAdd =
            template.id === 'dust-rail' && options?.selectedCarBonus === 'gold-car-mult'
              ? 2
              : template.id === 'dust-rail' && options?.selectedCarBonus === 'safe-sticky'
                ? 3
                : 0
          const nudgeMult = 1 + steps + (isSuper ? 2 : 0) + carBonusAdd
          nudgeReels!.push({ column: col, steps, multiplier: nudgeMult })
          duelMultipliers.push({ column: col, value: nudgeMult })
        } else if (template.signatureMechanic === 'katana-xsplit') {
          const direction: 'diagonal' | 'horizontal' = col % 2 === 1 ? 'diagonal' : 'horizontal'
          const targets: Array<[number, number]> = []
          if (direction === 'diagonal') {
            for (let offset = -1; offset <= 1; offset++) {
              const tc = col + offset
              const tr = firstWildRow + offset
              if (tc >= 0 && tc < template.reels && tr >= 0 && tr < template.rows) {
                targets.push([tc, tr])
              }
            }
          } else {
            for (let offset = -1; offset <= 1; offset++) {
              const tc = col + offset
              if (tc >= 0 && tc < template.reels) {
                targets.push([tc, firstWildRow])
              }
            }
          }
          for (const [tc, tr] of targets) {
            const key = `${tc}:${tr}`
            const existing = splitMap.get(key)
            if (existing) {
              splitMap.set(key, { ...existing, splitFactor: 4 })
            } else {
              splitMap.set(key, {
                col: tc,
                row: tr,
                splitFactor: isSuper ? 4 : 2,
                direction,
              })
            }
          }
          const katanaPool = isFreeSpin || isSuper ? DUEL_POOL_STANDARD : DUEL_POOL_KATANA_BASE
          const roll = nextRoll(`slot:${template.id}:duel-mult:${col}`).roll
          const katanaSkew = isSuper ? 3.2 : isFreeSpin ? 3.6 : 4.2
          const idx = Math.min(
            katanaPool.length - 1,
            Math.floor(Math.pow(roll, katanaSkew) * katanaPool.length),
          )
          duelMultipliers.push({ column: col, value: katanaPool[idx] })
        } else if (template.signatureMechanic === 'roaming-lanterns') {
          const colLanterns = (roamingWilds ?? []).filter((w) => w.col === col)
          const lanternSum = colLanterns.reduce((sum, w) => sum + w.multiplier, 0)
          const mergedBoost = lanternMerged && lanternMerged.col === col ? lanternMerged.merged : 0
          const lanternPool =
            template.id === 'valkyrie-frost'
              ? DUEL_POOL_KATANA_BASE
              : isFreeSpin || isSuper
                ? DUEL_POOL_STANDARD
                : DUEL_POOL_KATANA_BASE
          const roll = nextRoll(`slot:${template.id}:duel-mult:${col}`).roll
          const lanternSkew = isSuper ? 3.2 : isFreeSpin ? 3.6 : 4.2
          const baseIdx = Math.min(
            lanternPool.length - 1,
            Math.floor(Math.pow(roll, lanternSkew) * lanternPool.length),
          )
          const maxColMult = template.id === 'valkyrie-frost' ? (isSuper ? 12 : 4) : 50
          const value = Math.min(maxColMult, Math.max(lanternPool[baseIdx], lanternSum, mergedBoost))
          duelMultipliers.push({ column: col, value })
        } else {
          const pool = isFreeSpin || isSuper
            ? ((template.duelMaxMultiplier ?? 25) >= 100 ? DUEL_POOL_HIGH : DUEL_POOL_STANDARD)
            : DUEL_POOL_KATANA_BASE
          const roll = nextRoll(`slot:${template.id}:duel-mult:${col}`).roll
          const fallbackSkew = isSuper ? 3.2 : isFreeSpin ? 3.6 : 4.2
          const idx = Math.min(
            pool.length - 1,
            Math.floor(Math.pow(roll, fallbackSkew) * pool.length),
          )
          duelMultipliers.push({ column: col, value: pool[idx] })
        }
      }
    }

    if (splitCells) {
      splitCells = Array.from(splitMap.values())
    }

    // Ghostblade Strike (phantom-twin-clone): clone top premium across twin diagonal shadow columns on katana split
    if (template.id === 'ghostblade-strike' && splitCells && splitCells.length > 0) {
      const heroSym = template.symbols.find((s) => s.id.endsWith('-hero')) ?? template.symbols[0]
      const nonWildCols = Array.from({ length: template.reels }, (_, c) => c).filter(
        (c) => !expandedWildReels.includes(c),
      )
      const twinCols =
        nonWildCols.length >= 2
          ? [nonWildCols[0], nonWildCols[nonWildCols.length - 1]]
          : [0, Math.min(template.reels - 1, 3)]
      const clonedCells: Array<[number, number]> = []
      twinCols.forEach((col, pairIdx) => {
        for (let step = 0; step < Math.min(2, template.rows); step++) {
          const row = (pairIdx + step) % template.rows
          const cellId = workingGrid[col][row]
          if (cellId !== wildSymbol.id && cellId !== scatter?.id) {
            workingGrid[col][row] = heroSym.id
            clonedCells.push([col, row])
          }
        }
      })
      if (clonedCells.length > 0) {
        gridMutated = true
        uniqueEvent = {
          twistId: 'phantom-twin-clone',
          headline: 'PHANTOM CLONE!',
          detail: `Shadow katana cloned ${heroSym.label} across twin diagonal columns`,
          bonusMultiplier: 2,
          affectedCells: clonedCells,
          accentHex: template.atmosphere.accentHex,
        }
      }
    }

    // Dust Rail (heist-car-ladder): emit uniqueEvent & multiplier floor for selected train car
    if (template.id === 'dust-rail' && options?.selectedCarBonus) {
      const car = options.selectedCarBonus
      const affectedCols = nudgeReels?.length ? nudgeReels.map((nr) => nr.column) : [2]
      const affectedCells: Array<[number, number]> = affectedCols.map((c) => [c, 1])
      if (car === 'engine-wilds') {
        uniqueEvent = {
          twistId: 'heist-car-ladder',
          headline: 'ENGINE WILDS!',
          detail: 'Express locomotive injected an extra xNudge Wild reel',
          bonusMultiplier: nudgeReels?.[0]?.multiplier ?? 2,
          affectedCells,
          accentHex: template.atmosphere.accentHex,
        }
      } else if (car === 'gold-car-mult') {
        if (!nudgeReels || nudgeReels.length === 0) {
          uniqueBonusMult = Math.max(uniqueBonusMult, 2)
        }
        uniqueEvent = {
          twistId: 'heist-car-ladder',
          headline: 'GOLD CAR +2×!',
          detail: 'Gold Car locked a +2× multiplier floor across Free Spins',
          bonusMultiplier: Math.max(2, nudgeReels?.[0]?.multiplier ?? 2),
          affectedCells,
          accentHex: '#fbbf24',
        }
      } else if (car === 'safe-sticky') {
        if (!nudgeReels || nudgeReels.length === 0) {
          uniqueBonusMult = Math.max(uniqueBonusMult, 2)
        }
        uniqueEvent = {
          twistId: 'heist-car-ladder',
          headline: 'ARMORED SAFE!',
          detail: 'Armored Safe upgraded sticky Express Wild multipliers (+3×)',
          bonusMultiplier: Math.max(3, nudgeReels?.[0]?.multiplier ?? 3),
          affectedCells,
          accentHex: '#f59e0b',
        }
      }
    }

    // Miko Spirit (lantern-merge-mult): emit multiplicative lantern merge event
    if (template.id === 'miko-spirit' && lanternMerged) {
      uniqueEvent = {
        twistId: 'lantern-merge-mult',
        headline: 'LANTERN MERGE!',
        detail: `Spirit lanterns fused ${lanternMerged.m1}× × ${lanternMerged.m2}× → ${lanternMerged.merged}×!`,
        bonusMultiplier: lanternMerged.merged,
        affectedCells: [[lanternMerged.col, lanternMerged.row]],
        accentHex: template.atmosphere.accentHex,
      }
    }

    // Cyber Kitsune (kitsune-nine-tail-slash): plasma cross-slash carves 2x-4x split cells + bounded additive tail surge
    if (template.id === 'cyber-kitsune' && splitCells && splitCells.length > 0) {
      const tailCount = Math.min(9, splitCells.length + (isFreeSpin ? 2 : 0))
      const slashBoost = isSuper
        ? Math.min(9, 3 + Math.floor(tailCount / 2))
        : isFreeSpin
          ? Math.min(6, 2 + Math.floor(tailCount / 3))
          : 2
      if (isFreeSpin || isSuper) {
        uniqueBonusMult = Math.max(uniqueBonusMult, slashBoost)
      }
      uniqueEvent = {
        twistId: 'kitsune-nine-tail-slash',
        headline: `9-TAIL SLASH ${slashBoost}×!`,
        detail: `Cyber Kitsune carved ${splitCells.length} plasma split cells (${tailCount}/9 tails charged)!`,
        bonusMultiplier: slashBoost,
        affectedCells: splitCells.map((sc) => [sc.col, sc.row]),
        accentHex: template.atmosphere.accentHex,
      }
    }

    // Valkyrie's Frost Throne (frost-walking-vault): glacial walking wilds fuse & fortify the Frost Vault
    if (
      template.id === 'valkyrie-frost' &&
      (lanternMerged || (roamingWilds && roamingWilds.length > 0 && expandedWildReels.length > 0))
    ) {
      const vaultMult = lanternMerged
        ? Math.min(isSuper ? 12 : 5, lanternMerged.merged)
        : Math.min(
            isSuper ? 12 : 5,
            Math.max(
              2,
              (roamingWilds ?? []).reduce((sum, w) => sum + w.multiplier, 0),
            ),
          )
      uniqueEvent = {
        twistId: 'frost-walking-vault',
        headline: `FROST VAULT ${vaultMult}×!`,
        detail: lanternMerged
          ? `Glacial Walking Wilds collided and fused ${lanternMerged.m1}× + ${lanternMerged.m2}× → ${vaultMult}×!`
          : `${roamingWilds?.length ?? 1} Glacial Walking Wild${(roamingWilds?.length ?? 1) > 1 ? 's' : ''} fortified the Frost Throne Vault!`,
        bonusMultiplier: vaultMult,
        affectedCells: lanternMerged
          ? [[lanternMerged.col, lanternMerged.row]]
          : (roamingWilds ?? []).map((w) => [w.col, w.row]),
        accentHex: template.atmosphere.accentHex,
      }
    }
  }

  // Top tracker row + Mansion Megaways mystery doors reveal
  let topTrackerRow: string[] | undefined
  let mysteryRevealedSymbolId: string | undefined
  if (template.signatureMechanic === 'megaways-tracker') {
    topTrackerRow = options?.topTrackerRow
      ? [...options.topTrackerRow]
      : rollTopTrackerRow(template, `slot:${template.id}:eval-tracker`, mode)
  }

  if (template.id === 'mansion-megaways') {
    const heroSym = template.symbols.find((s) => s.id.endsWith('-hero')) ?? template.symbols[0]
    const hasBonusInGrid =
      bonus && workingGrid.some((col, c) => col.slice(0, reelHeights[c]).includes(bonus.id))
    const hasBonusInTracker = bonus && topTrackerRow?.includes(bonus.id)
    if (bonus && (hasBonusInGrid || hasBonusInTracker)) {
      mysteryRevealedSymbolId = heroSym.id
      const doorCells: Array<[number, number]> = []
      for (let col = 0; col < template.reels; col++) {
        for (let row = 0; row < (reelHeights[col] ?? template.rows); row++) {
          if (workingGrid[col][row] === bonus.id) {
            workingGrid[col][row] = heroSym.id
            doorCells.push([col, row])
          }
        }
      }
      if (topTrackerRow) {
        topTrackerRow = topTrackerRow.map((id) => (id === bonus.id ? heroSym.id : id))
      }
      gridMutated = true
      uniqueEvent = {
        twistId: 'mansion-mystery-doors',
        headline: 'MYSTERY DOORS!',
        detail: `${Math.max(1, doorCells.length)} Mahogany Doors flipped open into ${heroSym.label}!`,
        affectedCells: doorCells,
        accentHex: template.atmosphere.accentHex,
      }
    } else {
      // Deterministically spawn 3-6 synchronized Mystery Mahogany Doors flipping to a high-pay symbol or Wild
      const doorChance = isFreeSpin || isSuper ? 0.28 : 0.05
      if (nextFloat(`slot:${template.id}:mystery-doors-trigger`) < doorChance) {
        const doorCount = 3 + nextInt(`slot:${template.id}:mystery-doors-count`, 4)
        const revealPool = template.symbols.filter(
          (s) =>
            s.id.endsWith('-hero') ||
            s.id.endsWith('-mid1') ||
            s.id.endsWith('-mid2') ||
            s.kind === 'wild',
        )
        const revealSym =
          revealPool[nextInt(`slot:${template.id}:mystery-doors-sym`, Math.max(1, revealPool.length))] ??
          heroSym
        const candidates: Array<[number, number]> = []
        for (let col = 0; col < template.reels; col++) {
          const activeH = Math.min(reelHeights[col] ?? template.rows, workingGrid[col].length)
          for (let row = 0; row < activeH; row++) {
            if (workingGrid[col][row] !== scatter?.id) {
              candidates.push([col, row])
            }
          }
        }
        const picked = shuffle(`slot:${template.id}:mystery-doors-cells`, candidates).slice(
          0,
          Math.min(doorCount, candidates.length),
        )
        if (picked.length >= 3) {
          for (const [c, r] of picked) {
            workingGrid[c][r] = revealSym.id
          }
          mysteryRevealedSymbolId = revealSym.id
          gridMutated = true
          uniqueEvent = {
            twistId: 'mansion-mystery-doors',
            headline: 'MYSTERY DOORS!',
            detail: `${picked.length} Mahogany Doors flipped open into ${revealSym.label}!`,
            affectedCells: picked,
            accentHex: template.atmosphere.accentHex,
          }
        }
      }
    }
  }

  // Prism Pop (cluster-jumping-wilds): initialize / carry over Jumping Rainbow Prism Wilds (1..3)
  let jumpingWilds: JumpingWild[] | undefined
  let prismSynergyTriggered = false
  if (template.signatureMechanic === 'cluster-jumping-wilds' && wildSymbol) {
    jumpingWilds = []
    const existingKeys = new Set<string>()
    const carried = options?.jumpingWilds ?? options?.previousJumpingWilds ?? []
    for (const cw of carried.slice(0, 3)) {
      if (cw.col >= 0 && cw.col < template.reels && cw.row >= 0 && cw.row < template.rows) {
        const key = `${cw.col}:${cw.row}`
        if (!existingKeys.has(key)) {
          jumpingWilds.push({ ...cw })
          existingKeys.add(key)
          workingGrid[cw.col][cw.row] = wildSymbol.id
          gridMutated = true
        }
      }
    }
    if (jumpingWilds.length === 0 && isSuper) {
      const seeds: Array<[number, number]> = [
        [2, 2],
        [4, 4],
      ]
      for (const [sc, sr] of seeds) {
        if (sc < template.reels && sr < template.rows) {
          jumpingWilds.push({ col: sc, row: sr, multiplier: 1, hops: 0 })
          existingKeys.add(`${sc}:${sr}`)
          workingGrid[sc][sr] = wildSymbol.id
          gridMutated = true
        }
      }
    }
    // Scan naturally landed wilds on the 7x7 grid (up to 3 total)
    for (let col = 0; col < template.reels; col++) {
      for (let row = 0; row < template.rows; row++) {
        if (workingGrid[col]?.[row] === wildSymbol.id) {
          const key = `${col}:${row}`
          if (!existingKeys.has(key)) {
            if (jumpingWilds.length < 3) {
              jumpingWilds.push({ col, row, multiplier: 1, hops: 0 })
              existingKeys.add(key)
            } else {
              // Convert excess wild beyond 3 into regular symbol cleanly
              workingGrid[col][row] = meta.firstRegular.id
              gridMutated = true
            }
          }
        }
      }
    }
  }

  // Obsidian Shatter (xbomb-row-shatter): track unlocked rows (3..6), xBomb detonations & Nudging Golden Mystery Stacks
  let unlockedRows: number | undefined
  let xbombDetonations: XBombDetonation[] | undefined
  let obsidianMysteryReveals: ObsidianMysteryReveal[] | undefined
  let obsidianCoinPayout = 0
  let obsidianExtraFs = 0
  let obsidianShatterMult = 1
  if (template.signatureMechanic === 'xbomb-row-shatter') {
    unlockedRows = isSuper
      ? (template.maxRows ?? 6)
      : Math.max(
          template.minRows ?? 3,
          Math.min(template.maxRows ?? 6, Math.floor(reelHeights[0] ?? options?.previousUnlockedRows ?? 3)),
        )
    for (let c = 0; c < template.reels; c++) reelHeights[c] = unlockedRows
    waysToWin = Math.pow(unlockedRows, template.reels)
    xbombDetonations = []
    obsidianMysteryReveals = []

    // Nudging Golden Mystery Stacks: bonus symbols inside active rows nudge & flip into high-pay, Golden Coins, Collector, or +2 FS
    if (bonus) {
      const mysteryCols: Array<{ col: number; rows: number[] }> = []
      for (let col = 0; col < template.reels; col++) {
        const hitRows: number[] = []
        for (let row = 0; row < unlockedRows; row++) {
          if (workingGrid[col]?.[row] === bonus.id) {
            hitRows.push(row)
          }
        }
        if (hitRows.length > 0) {
          // Nudge stack to cover up to 2-3 active rows on this column (avoiding scatter & wilds)
          const stackRows: number[] = []
          const anchor = hitRows[0]
          for (let r = Math.max(0, anchor - 1); r < Math.min(unlockedRows, anchor + 2); r++) {
            const id = workingGrid[col][r]
            if (id !== scatter?.id && id !== wildSymbol?.id) {
              stackRows.push(r)
            }
          }
          if (stackRows.length > 0) mysteryCols.push({ col, rows: stackRows })
        }
      }

      if (mysteryCols.length > 0) {
        const premiumPool = template.symbols.filter(
          (s) => s.id.endsWith('-hero') || s.id.endsWith('-mid1') || s.id.endsWith('-mid2'),
        )
        const chosenPrem =
          premiumPool[nextInt(`slot:${template.id}:mystery-prem`, Math.max(1, premiumPool.length))] ??
          meta.hero ??
          meta.firstRegular

        let runningCoinMult = 0
        for (let mIdx = 0; mIdx < mysteryCols.length; mIdx++) {
          const { col, rows: mRows } = mysteryCols[mIdx]
          const kindRoll = nextFloat(`slot:${template.id}:mystery-kind:${col}:${mIdx}`)
          if (kindRoll < 0.74) {
            for (const r of mRows) {
              workingGrid[col][r] = chosenPrem.id
            }
            gridMutated = true
            obsidianMysteryReveals.push({
              col,
              rows: mRows,
              kind: 'symbol',
              symbolId: chosenPrem.id,
            })
          } else if (kindRoll < 0.90) {
            const coinValues: number[] = []
            const coinSkew = isSuper ? 3.1 : isFreeSpin ? 3.8 : 4.6
            const rVal = nextFloat(`slot:${template.id}:mystery-coin:${col}:0`)
            const idx = Math.min(
              OBSIDIAN_COIN_POOL.length - 1,
              Math.floor(Math.pow(rVal, coinSkew) * OBSIDIAN_COIN_POOL.length),
            )
            coinValues.push(OBSIDIAN_COIN_POOL[idx])
            const sumMult = coinValues.reduce((a, b) => a + b, 0)
            runningCoinMult += sumMult
            obsidianCoinPayout += sumMult * safeStake
            obsidianMysteryReveals.push({
              col,
              rows: mRows,
              kind: 'coins',
              coinValues,
              coinTotalMult: sumMult,
            })
          } else if (kindRoll < 0.95) {
            const collectedMult = Math.max(2, Math.min(100, runningCoinMult > 0 ? runningCoinMult : 2))
            obsidianCoinPayout += collectedMult * safeStake
            obsidianMysteryReveals.push({
              col,
              rows: mRows,
              kind: 'collector',
              coinTotalMult: collectedMult,
            })
          } else {
            obsidianExtraFs += 2
            obsidianMysteryReveals.push({
              col,
              rows: mRows,
              kind: 'extra-fs',
              extraFs: 2,
            })
          }
        }
      }
    }
  }

  // Jade Qipao Ways (gold-plated-ways): track Gold-Plated middle-reel cells, Gold->Wild flips, & Imperial Lantern Trail
  let initialGoldPlatedCells: Array<[number, number]> | undefined
  let activeGoldSet: Set<string> | undefined
  let goldWildFlips: GoldWildFlip[] | undefined
  let lanternTrail: LanternTrailState | undefined
  if (template.signatureMechanic === 'gold-plated-ways') {
    waysToWin = reelHeights.reduce((prod, h) => prod * h, 1)
    if (options?.goldPlatedCells) {
      initialGoldPlatedCells = options.goldPlatedCells.map(([c, r]) => [c, r] as [number, number])
    } else {
      initialGoldPlatedCells = rollGoldPlatedCells(
        template,
        workingGrid,
        reelHeights,
        `slot:${template.id}:eval-gold-plate`,
        isFreeSpin,
        isSuper,
        options?.featureTier === 'boost',
      )
    }
    // Enforce 100% Gold-Plated Reel 2 (col index 2) during Free Spins / Super Bonus on regular symbols
    if (isFreeSpin || isSuper) {
      const existing = new Set(initialGoldPlatedCells.map(([c, r]) => `${c}:${r}`))
      const col2H = Math.min(reelHeights[2] ?? template.rows, workingGrid[2]?.length ?? template.rows)
      for (let r = 0; r < col2H; r += 1) {
        const sym = symbolAt(template, workingGrid[2][r])
        if (sym.kind === 'regular' && !existing.has(`2:${r}`)) {
          initialGoldPlatedCells.push([2, r])
          existing.add(`2:${r}`)
        }
      }
    }
    activeGoldSet = new Set(initialGoldPlatedCells.map(([c, r]) => `${c}:${r}`))
    goldWildFlips = []
    const activeLadder = isFreeSpin || isSuper ? LANTERN_TRAIL_FS : LANTERN_TRAIL_BASE
    lanternTrail = {
      ladder: activeLadder,
      currentIndex: 0,
      currentMultiplier: activeLadder[0],
      freeSpinMode: isFreeSpin || isSuper,
    }
  }

  // Evaluate wins according to template mechanic family
  const evaluateOnce = (g: SlotGrid, tracker?: string[], activeJumpingWilds?: readonly JumpingWild[]): SlotWin[] => {
    let rawWins: SlotWin[]
    if (template.signatureMechanic === 'cluster-jumping-wilds') {
      rawWins = evaluateOrthogonalClusterGrid(template, g, reelHeights, safeStake, activeJumpingWilds ?? jumpingWilds ?? [], isFreeSpin)
    } else if (template.mechanicFamily === 'megaways') {
      rawWins = evaluateMegawaysGrid(template, g, reelHeights, safeStake, tracker)
      if (template.signatureMechanic === 'xbomb-row-shatter' && isFreeSpin) {
        rawWins = rawWins.map((w) => ({ ...w, amount: w.amount * 0.54 }))
      } else if (template.signatureMechanic === 'gold-plated-ways' && isFreeSpin) {
        rawWins = rawWins.map((w) => ({ ...w, amount: w.amount * 1.42 }))
      }
    } else if (template.mechanicFamily === 'tumble') {
      rawWins = evaluateClusterGrid(template, g, reelHeights, safeStake)
    } else {
      const patterns = linePatterns[template.rows] ?? linePatterns[3]
      rawWins = patterns
        .map((pattern, line) => lineFor(template, g, pattern, line, safeStake))
        .filter((win): win is SlotWin => Boolean(win))
    }
    if (payoutBoost === 1) return rawWins
    return rawWins.map((win) => ({
      ...win,
      amount: Math.round(win.amount * payoutBoost * 100) / 100,
    }))
  }

  let wins = evaluateOnce(workingGrid, topTrackerRow, jumpingWilds)

  // Sandstorm Chain (Mummy Cascade): rescue dead spins into a guaranteed winning tumble cluster
  let sandstormTriggered: boolean | undefined
  if (template.signatureMechanic === 'sandstorm-chain') {
    sandstormTriggered = false
    if (wins.length === 0) {
      const triggerChance = isSuper ? 0.3 : isFreeSpin ? 0.28 : 0.025
      const shouldSweep =
        options?.sandstormTriggered === true ||
        (options?.sandstormTriggered !== false &&
          nextFloat(`slot:${template.id}:sandstorm-trigger`) < triggerChance)
      if (shouldSweep) {
        sandstormTriggered = true
        gridMutated = true
        const regulars = template.symbols.filter((s) => s.kind === 'regular')
        const fsPremiumPool = regulars.filter(
          (s) => s.id.endsWith('-hero') || s.id.endsWith('-mid1') || s.id.endsWith('-mid2'),
        )
        const targetSym = isSuper
          ? (template.symbols.find((s) => s.id.endsWith('-hero')) ?? regulars[0])
          : isFreeSpin && fsPremiumPool.length > 0
            ? fsPremiumPool[nextInt(`slot:${template.id}:sandstorm-sym`, fsPremiumPool.length)]
            : regulars[nextInt(`slot:${template.id}:sandstorm-sym`, regulars.length)]
        const sweptCells: Array<[number, number]> = []
        for (let col = 0; col < Math.min(3, template.reels); col++) {
          for (let row = 1; row < Math.min(3, template.rows); row++) {
            workingGrid[col][row] = targetSym.id
            sweptCells.push([col, row])
          }
        }
        wins = evaluateOnce(workingGrid, topTrackerRow)
        if (template.id === 'mummy-cascade') {
          uniqueEvent = {
            twistId: 'sarcophagus-rescue',
            headline: 'SARCOPHAGUS RESCUE!',
            detail: `Pharaoh Sandstorm swept ${sweptCells.length} cells into a winning ${targetSym.label} cluster!`,
            affectedCells: sweptCells,
            accentHex: template.atmosphere.accentHex,
          }
        }
      }
    }
  }

  // Iron Fist (ko-combo-uppercut): consecutive winning rounds (koComboRound >= 2) or duel hit unleashes bounded KO Uppercut
  if (
    template.id === 'iron-fist' &&
    (wins.length > 0 || (duelShowdowns && duelShowdowns.length > 0)) &&
    ((options?.koComboRound ?? 0) >= 2 || (duelShowdowns && duelShowdowns.length > 0))
  ) {
    const isComboTrigger = (options?.koComboRound ?? 0) >= 2
    const koRound = Math.max(1, Math.min(3, Math.floor(options?.koComboRound ?? 1)))
    const koPool = isComboTrigger
      ? (koRound >= 3 || isSuper ? KO_UPPERCUT_SUPER_POOL : KO_UPPERCUT_COMBO_POOL)
      : KO_UPPERCUT_DUEL_POOL
    const koRoll = nextFloat(`slot:${template.id}:ko-uppercut:${koRound}`)
    const koSkew = isComboTrigger ? (koRound >= 3 || isSuper ? 1.85 : 2.3) : 2.2
    const koMult = koPool[Math.min(koPool.length - 1, Math.floor(Math.pow(koRoll, koSkew) * koPool.length))]
    if (wins.length > 0 && isComboTrigger) {
      uniqueBonusMult = Math.max(uniqueBonusMult, koMult)
    }
    const koCells: Array<[number, number]> =
      expandedWildReels.length > 0
        ? expandedWildReels.map((c) => [c, 1])
        : wins.flatMap((w) => w.cells).slice(0, 6)
    uniqueEvent = {
      twistId: 'ko-combo-uppercut',
      headline: 'KO UPPERCUT!',
      detail: `Round ${koRound} Heavyweight Uppercut KO Wild unleashed ${koMult}×!`,
      bonusMultiplier: koMult,
      affectedCells: koCells,
      accentHex: template.atmosphere.accentHex,
    }
  }

  // Apply Katana xSplit bonuses to payline wins touching split cells
  if (template.signatureMechanic === 'katana-xsplit' && splitCells?.length && wins.length > 0) {
    const splitLookup = new Map(splitCells.map((sc) => [`${sc.col}:${sc.row}`, sc.splitFactor]))
    const splitScale = isFreeSpin || isSuper ? 1 : 0.35
    const splitCap = isFreeSpin || isSuper ? 12 : 1.8
    wins = wins.map((w) => {
      let extraFactor = 1
      for (const [c, r] of w.cells) {
        const sf = splitLookup.get(`${c}:${r}`)
        if (sf) extraFactor += (sf - 1) * splitScale
      }
      const cappedFactor = Math.min(splitCap, extraFactor)
      return cappedFactor > 1 ? { ...w, amount: w.amount * cappedFactor } : w
    })
  }

  // Scatters, bonus, and multiplier symbols across active cells
  const activeFlat: string[] = []
  for (let col = 0; col < template.reels; col++) {
    const h = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
    for (let row = 0; row < h; row++) {
      activeFlat.push(grid[col][row])
    }
  }

  const scatterCount = scatter ? activeFlat.filter((id) => id === scatter.id).length : 0
  const bonusCount = bonus ? activeFlat.filter((id) => id === bonus.id).length : 0
  const multiplierCount = multiplierSymbol ? activeFlat.filter((id) => id === multiplierSymbol.id).length : 0
  const wildCount = wildSymbol ? activeFlat.filter((id) => id === wildSymbol.id).length : 0

  let freeSpinsAwarded =
    (scatterCount >= 3 ? template.freeSpinCount + Math.max(0, scatterCount - 3) * 2 : 0) +
    obsidianExtraFs
  // Keep base multiplier formula invariant for deterministic unit tests (1..5.5)
  const multiplier = template.multiplier * (1 + (bonusCount >= 3 ? 1 : 0) + (scatterCount >= 4 ? 0.5 : 0) + Math.min(3, multiplierCount))
  const scatterPayout = scatter?.payouts[scatterCount] ? safeStake * scatter.payouts[scatterCount] : 0

  // Collector & Hold-and-Win money values
  const collectedValues: SlotCollectedValue[] = []
  let collectorTotal = 0
  let holdAndWin: HoldAndWinState | undefined
  let collectorTrail: CollectorTrailState | undefined
  let jackpotDrop: SlotJackpotDrop | null = null
  let holdAndWinBonusDelta = 0

  if (template.mechanicFamily === 'collector' && template.collectorValues?.length) {
    const valuePool = template.collectorValues
    const collectSkew = isFreeSpin || isSuper ? 2.6 : 4.2
    for (let col = 0; col < template.reels; col++) {
      for (let row = 0; row < template.rows; row++) {
        const id = grid[col]?.[row]
        if (id === bonus?.id || id === multiplierSymbol?.id) {
          const r = nextRoll(`slot:${template.id}:collect:${col}:${row}`).roll
          const valIdx = Math.min(valuePool.length - 1, Math.floor(Math.pow(r, collectSkew) * valuePool.length))
          collectedValues.push({ column: col, row, value: valuePool[valIdx] })
        }
      }
    }
    if (collectedValues.length > 0 && (wildCount > 0 || collectedValues.length >= 3)) {
      collectorTotal = collectedValues.reduce((sum, item) => sum + item.value * safeStake, 0)
    }

    if (template.signatureMechanic === 'hold-and-win') {
      const triggered = collectedValues.length >= 3
      const lockedCoins: HoldAndWinCoin[] = collectedValues.map((item, idx) => {
        if (!triggered) {
          return { col: item.column, row: item.row, value: item.value, modifier: 'coin' }
        }
        if (isSuper && idx === 0) {
          return { col: item.column, row: item.row, value: item.value, modifier: 'collector' }
        }
        const modRoll = nextFloat(`slot:${template.id}:hw-init-mod:${item.column}:${item.row}`)
        if (isFreeSpin || isSuper) {
          if (modRoll < 0.002) return { col: item.column, row: item.row, value: JACKPOT_MULT.major, modifier: 'major' }
          if (modRoll < 0.01) return { col: item.column, row: item.row, value: JACKPOT_MULT.minor, modifier: 'minor' }
          if (modRoll < 0.035) return { col: item.column, row: item.row, value: JACKPOT_MULT.mini, modifier: 'mini' }
          if (modRoll < 0.1) return { col: item.column, row: item.row, value: item.value, modifier: 'collector' }
          if (modRoll < 0.16) return { col: item.column, row: item.row, value: item.value, modifier: 'doubler' }
          if (modRoll < 0.22) return { col: item.column, row: item.row, value: item.value, modifier: 'payer' }
          return { col: item.column, row: item.row, value: item.value, modifier: 'coin' }
        }
        if (modRoll < 0.0003) return { col: item.column, row: item.row, value: JACKPOT_MULT.major, modifier: 'major' }
        if (modRoll < 0.002) return { col: item.column, row: item.row, value: JACKPOT_MULT.minor, modifier: 'minor' }
        if (modRoll < 0.01) return { col: item.column, row: item.row, value: JACKPOT_MULT.mini, modifier: 'mini' }
        if (modRoll < 0.06) return { col: item.column, row: item.row, value: item.value, modifier: 'collector' }
        if (modRoll < 0.1) return { col: item.column, row: item.row, value: item.value, modifier: 'doubler' }
        if (modRoll < 0.14) return { col: item.column, row: item.row, value: item.value, modifier: 'payer' }
        return { col: item.column, row: item.row, value: item.value, modifier: 'coin' }
      })

      if (triggered) {
        const baseSum = lockedCoins.reduce((sum, c) => sum + c.value, 0)
        for (let i = 0; i < lockedCoins.length; i++) {
          const c = lockedCoins[i]
          if (c.modifier === 'collector') {
            lockedCoins[i] = { ...c, value: Math.max(c.value, baseSum) }
          } else if (c.modifier === 'doubler') {
            for (let j = 0; j < lockedCoins.length; j++) {
              if (j !== i && j < 3) {
                lockedCoins[j] = { ...lockedCoins[j], value: Math.min(5000, lockedCoins[j].value * 2) }
              }
            }
          } else if (c.modifier === 'payer') {
            for (let j = 0; j < lockedCoins.length; j++) {
              if (j !== i) {
                lockedCoins[j] = { ...lockedCoins[j], value: Math.min(5000, lockedCoins[j].value + c.value) }
              }
            }
          }
        }
        jackpotDrop = highestJackpotFromCoins(lockedCoins, safeStake)
      }

      const hwTotalValue = lockedCoins.reduce((sum, c) => sum + c.value * safeStake, 0)
      holdAndWin = {
        triggered,
        respinsLeft: triggered ? 3 : 0,
        lockedCoins,
        totalValue: hwTotalValue,
      }
      if (triggered && hwTotalValue > collectorTotal) {
        holdAndWinBonusDelta = hwTotalValue - collectorTotal
      }
    }

    if (template.signatureMechanic === 'collector-trail') {
      let fishermanHits = wildCount
      let rescueTriggered = false
      let rescueType: 'dynamite' | 'hook' | undefined

      // Dynamite rescue: fisherman landed with 0 fish -> blast 2-3 fish onto the grid
      if (fishermanHits > 0 && collectedValues.length === 0) {
        const dynChance = isFreeSpin || isSuper ? 0.32 : 0.03
        if (nextFloat(`slot:${template.id}:rescue-dynamite`) < dynChance) {
          rescueTriggered = true
          rescueType = 'dynamite'
          const spawned = 2 + nextInt(`slot:${template.id}:rescue-dyn-count`, 2)
          for (let i = 0; i < spawned; i++) {
            const c = nextInt(`slot:${template.id}:rescue-dyn-col:${i}`, template.reels)
            const r = nextInt(`slot:${template.id}:rescue-dyn-row:${i}`, template.rows)
            const vIdx = Math.min(
              valuePool.length - 1,
              Math.floor(Math.pow(nextFloat(`slot:${template.id}:rescue-dyn-val:${i}`), collectSkew) * valuePool.length),
            )
            collectedValues.push({ column: c, row: r, value: valuePool[vIdx] })
          }
          collectorTotal = collectedValues.reduce((sum, item) => sum + item.value * safeStake, 0)
        }
      } else if (
        template.id === 'bass-bayou' &&
        collectedValues.length >= 2 &&
        fishermanHits === 0 &&
        wildSymbol
      ) {
        // Bass Bayou (bayou-gator-hook): deterministic Bayou Gator Hook rescues Reel 5 into Fisherman Wild + Dynamite Splash
        const gatorChance = isFreeSpin || isSuper ? 0.32 : 0.04
        if (nextFloat(`slot:${template.id}:gator-hook`) < gatorChance) {
          rescueTriggered = true
          rescueType = 'hook'
          fishermanHits = 1
          const reel5 = template.reels - 1
          const rescueRow = nextInt(`slot:${template.id}:gator-hook-row`, template.rows)
          workingGrid[reel5][rescueRow] = wildSymbol.id
          gridMutated = true
          const splashCol = nextInt(`slot:${template.id}:gator-splash-col`, Math.max(1, template.reels - 1))
          const splashRow = nextInt(`slot:${template.id}:gator-splash-row`, template.rows)
          const splashIdx = Math.min(
            valuePool.length - 1,
            Math.floor(Math.pow(nextFloat(`slot:${template.id}:gator-splash-val`), collectSkew) * valuePool.length),
          )
          collectedValues.push({ column: splashCol, row: splashRow, value: valuePool[splashIdx] })
          collectorTotal = collectedValues.reduce((sum, item) => sum + item.value * safeStake, 0)
          uniqueEvent = {
            twistId: 'bayou-gator-hook',
            headline: 'GATOR HOOK RESCUE!',
            detail: 'Bayou Gator hauled a Fisherman Wild onto Reel 5 + Dynamite Splash catch!',
            affectedCells: [
              [reel5, rescueRow],
              [splashCol, splashRow],
            ],
            accentHex: template.atmosphere.accentHex,
          }
        }
      } else if (isFreeSpin && collectedValues.length >= 2 && fishermanHits === 0) {
        // Hook rescue during Free Spins: reel up a Fisherman when fish landed alone
        if (nextFloat(`slot:${template.id}:rescue-hook`) < 0.35) {
          rescueTriggered = true
          rescueType = 'hook'
          fishermanHits = 1
          collectorTotal = collectedValues.reduce((sum, item) => sum + item.value * safeStake, 0)
        }
      }

      const prevStep = Math.max(0, Math.min(12, Math.floor(options?.previousTrailStep ?? 0)))
      const trailStep = Math.min(12, prevStep + fishermanHits)
      const prevStage = Math.min(3, Math.floor(prevStep / 4)) as 0 | 1 | 2 | 3
      const stageLevel = Math.min(3, Math.floor(trailStep / 4)) as 0 | 1 | 2 | 3
      const baseStageMult = TRAIL_STAGE_MULTS[stageLevel]
      const stageMultiplier = isSuper ? Math.max(2, baseStageMult) : baseStageMult
      const stagesCrossed = Math.max(0, stageLevel - prevStage)
      const retriggeredSpins = isFreeSpin && stagesCrossed > 0 ? stagesCrossed * 10 : 0

      if (collectorTotal > 0 && stageMultiplier > 1) {
        collectorTotal *= stageMultiplier
      }
      if (uniqueEvent?.twistId === 'bayou-gator-hook') {
        uniqueEvent = { ...uniqueEvent, bonusMultiplier: stageMultiplier }
      }
      freeSpinsAwarded += retriggeredSpins

      collectorTrail = {
        fishermanHits,
        trailStep,
        stageLevel,
        stageMultiplier,
        retriggeredSpins,
        rescueTriggered,
        ...(rescueType ? { rescueType } : {}),
      }
    }
  }

  // Multiplier Spots (Gummy Drops, Coop Cluck)
  let multiplierSpots: Record<string, number> | undefined
  if (template.signatureMechanic === 'multiplier-spots') {
    multiplierSpots = { ...(options?.previousSpots ?? {}) }
    if (isSuper && Object.keys(multiplierSpots).length === 0) {
      multiplierSpots['1:1'] = 4
      multiplierSpots['2:1'] = 4
      multiplierSpots['2:2'] = 4
      multiplierSpots['3:2'] = 4
    }
  }

  const applyAndAdvanceSpots = (stepWins: SlotWin[]): SlotWin[] => {
    if (!multiplierSpots) return stepWins
    const spotCap = isFreeSpin || isSuper ? 32 : 8
    const boostedWins = stepWins.map((w) => {
      const seenKeys = new Set<string>()
      let maxSpot = 0
      let spotSum = 0
      for (const [c, r] of w.cells) {
        const key = `${c}:${r}`
        if (seenKeys.has(key)) continue
        seenKeys.add(key)
        const existing = multiplierSpots![key]
        if (existing) {
          spotSum += existing
          if (existing > maxSpot) maxSpot = existing
        }
      }
      const spotFactor =
        maxSpot > 0 ? Math.min(spotCap, maxSpot + (spotSum - maxSpot) * 0.12) : 1
      return spotFactor > 1 ? { ...w, amount: w.amount * spotFactor } : w
    })

    const touchedCells = new Set<string>()
    for (const w of stepWins) {
      for (const [c, r] of w.cells) {
        touchedCells.add(`${c}:${r}`)
      }
    }
    for (const key of touchedCells) {
      const current = multiplierSpots[key]
      multiplierSpots[key] = current ? Math.min(128, current * 2) : 2
    }
    return boostedWins
  }

  // Orb Accumulator (Gates Ascent): gather initial multiplier orbs across active reel heights
  let multiplierOrbs: MultiplierOrb[] | undefined
  let globalOrbMultiplier: number | undefined
  if (template.signatureMechanic === 'orb-accumulator') {
    multiplierOrbs = []
    if (multiplierSymbol) {
      for (let col = 0; col < template.reels; col++) {
        const activeH = Math.min(reelHeights[col] ?? template.rows, workingGrid[col]?.length ?? template.rows)
        for (let row = 0; row < activeH; row++) {
          if (workingGrid[col]?.[row] === multiplierSymbol.id) {
            const value = rollOrbValue(template.id, `init:${col}:${row}`, isSuper, isFreeSpin)
            multiplierOrbs.push({ col, row, value, color: orbColorForValue(value) })
          }
        }
      }
    }
    if (isSuper && wins.length > 0 && multiplierOrbs.length === 0) {
      const col = nextInt(`slot:${template.id}:super-orb-col`, template.reels)
      const activeH = Math.max(1, Math.min(reelHeights[col] ?? template.rows, workingGrid[col]?.length ?? template.rows))
      const row = nextInt(`slot:${template.id}:super-orb-row`, activeH)
      const value = rollOrbValue(template.id, 'super-guaranteed', true, isFreeSpin)
      multiplierOrbs.push({ col, row, value, color: orbColorForValue(value) })
    }
  }

  // Duel wild multiplier boost (+ Thunder Sync boost when linked reels hit)
  const syncBoost =
    template.signatureMechanic === 'thunder-sync' && syncedReels && syncedReels.length >= 2 && wins.length > 0
      ? (isFreeSpin || isSuper
          ? (syncedReels.length >= 3 ? 3 : 2)
          : (syncedReels.length >= 3 ? 2 : 1.5))
      : 1

  const duelBoost =
    duelMultipliers.length > 0 && wins.length > 0
      ? duelMultipliers.reduce((sum, d) => sum + d.value, 0)
      : 1

  const persistentMult = Math.max(1, options?.persistentMultiplier ?? 1)

  // Cascading tumbles for tumble & megaways families
  const cascades: SlotCascadeStep[] = []
  let cascadeTotalPayout = 0
  let maxCascadeMultiplier = 1
  let chargeClearedCount = 0
  const canCascade =
    (options?.allowCascades ?? true) &&
    (template.mechanicFamily === 'tumble' || template.mechanicFamily === 'megaways')

  const cascadeLadder = getCascadeLadder(template, isFreeSpin, isSuper)
  const hasInitialXBomb =
    template.signatureMechanic === 'xbomb-row-shatter' &&
    Boolean(wildSymbol) &&
    workingGrid.some((col, c) => col.slice(0, reelHeights[c] ?? 3).includes(wildSymbol!.id))

  if (canCascade && (wins.length > 0 || hasInitialXBomb)) {
    let stepGrid = workingGrid.map((c) => [...c])
    let stepTracker = topTrackerRow ? [...topTrackerRow] : undefined
    let stepWins = wins
    let stepIdx = 0
    const maxCascadeSteps =
      template.signatureMechanic === 'gold-plated-ways' ? 6 : cascadeLadder.length
    while (stepIdx < maxCascadeSteps) {
      // Find active xBombs for obsidian-shatter
      const stepXBombs: Array<[number, number]> = []
      if (template.signatureMechanic === 'xbomb-row-shatter' && wildSymbol) {
        const curH = unlockedRows ?? 3
        for (let c = 0; c < template.reels; c++) {
          for (let r = 0; r < curH; r++) {
            if (stepGrid[c]?.[r] === wildSymbol.id) {
              stepXBombs.push([c, r])
            }
          }
        }
      }

      if (stepWins.length === 0 && stepXBombs.length === 0) break

      const boostedStepWins = applyAndAdvanceSpots(stepWins)
      if (stepIdx === 0) {
        wins = boostedStepWins
      }

      // Compute step multiplier: obsidian-shatter uses its own progressive shatterMult (+1x per win/xBomb);
      // gold-plated-ways climbs the Imperial Lantern Trail [1,2,3,5] base / [2,4,6,10] FS (capped at last rung).
      const trailIdx = Math.min(stepIdx, cascadeLadder.length - 1)
      const stepMult =
        template.signatureMechanic === 'xbomb-row-shatter'
          ? obsidianShatterMult
          : cascadeLadder[trailIdx]
      maxCascadeMultiplier = Math.max(maxCascadeMultiplier, stepMult)
      if (template.signatureMechanic === 'gold-plated-ways' && lanternTrail) {
        lanternTrail = {
          ...lanternTrail,
          currentIndex: trailIdx,
          currentMultiplier: stepMult,
        }
      }

      const stepWinCells = boostedStepWins.flatMap((w) => w.cells)
      const removeCells: Array<[number, number]> = [...stepWinCells]

      // Obsidian Shatter: detonate xBombs & shatter locked rows open (+1 row & +1x mult per win or xBomb!)
      if (template.signatureMechanic === 'xbomb-row-shatter' && unlockedRows !== undefined) {
        const prevRows = unlockedRows
        let shattersThisStep = 0
        if (stepWins.length > 0) {
          shattersThisStep += 1
          obsidianShatterMult += 1
        }
        for (const [bc, br] of stepXBombs) {
          shattersThisStep += 1
          obsidianShatterMult += 1
          const blasted: Array<[number, number]> = [[bc, br]]
          for (const [dc, dr] of ORTHO_DIRS) {
            const nc = bc + dc
            const nr = br + dr
            if (nc >= 0 && nc < template.reels && nr >= 0 && nr < unlockedRows) {
              const nid = stepGrid[nc]?.[nr]
              if (nid && nid !== scatter?.id && nid !== wildSymbol?.id) {
                blasted.push([nc, nr])
              }
            }
          }
          removeCells.push(...blasted)
          const shatteredRow = Math.min((template.maxRows ?? 6) - 1, Math.min(template.maxRows ?? 6, unlockedRows + shattersThisStep) - 1)
          xbombDetonations!.push({
            col: bc,
            row: br,
            shatteredRow,
            multAfter: obsidianShatterMult,
            blastedCells: blasted,
          })
        }
        unlockedRows = Math.min(template.maxRows ?? 6, unlockedRows + shattersThisStep)
        for (let c = 0; c < template.reels; c++) reelHeights[c] = unlockedRows
        waysToWin = Math.pow(unlockedRows, template.reels)
        // Populate newly unlocked bottom rows with fresh deterministic symbols
        if (unlockedRows > prevRows) {
          for (let c = 0; c < template.reels; c++) {
            for (let r = prevRows; r < unlockedRows; r++) {
              const nr = nextRoll(`slot:${template.id}:shatter-unlock:${stepIdx}:${c}:${r}`).roll
              stepGrid[c][r] = (c === 0
                ? weightedSymbolExcludingWild(template, nr, mode)
                : weightedSymbol(template, nr, mode)).id
            }
          }
        }
        maxCascadeMultiplier = Math.max(maxCascadeMultiplier, obsidianShatterMult)
      }

      const uniqueStepKeys = new Set(removeCells.map(([c, r]) => `${c}:${r}`))
      chargeClearedCount += uniqueStepKeys.size
      const stepBase = boostedStepWins.reduce((sum, w) => sum + w.amount, 0)
      const stepPayout = stepBase * stepMult
      const stepGoldSnapshot =
        template.signatureMechanic === 'gold-plated-ways' && activeGoldSet
          ? Array.from(activeGoldSet).map((k) => {
              const [cStr, rStr] = k.split(':')
              return [Number(cStr), Number(rStr)] as [number, number]
            })
          : undefined
      cascades.push({
        step: stepIdx + 1,
        grid: stepGrid.map((c) => [...c]),
        wins: boostedStepWins,
        winningCells: removeCells,
        cascadeMultiplier: stepMult,
        stepPayout,
        ...(stepGoldSnapshot ? { goldPlatedCells: stepGoldSnapshot } : {}),
      })
      if (stepIdx > 0) {
        cascadeTotalPayout += stepPayout
      }

      if (template.signatureMechanic === 'gold-plated-ways' && activeGoldSet) {
        const dropped = dropGoldPlatedCascadeGrid(
          template,
          stepGrid,
          stepWinCells,
          activeGoldSet,
          reelHeights,
          stepIdx + 1,
          isFreeSpin,
          isSuper,
          mode,
        )
        stepGrid = dropped.nextGrid
        activeGoldSet = dropped.nextGoldSet
        if (dropped.flips.length > 0 && goldWildFlips) {
          goldWildFlips.push(...dropped.flips)
        }
      } else if (template.signatureMechanic === 'cluster-jumping-wilds' && jumpingWilds) {
        const hopped = hopJumpingWildsAndRefill(
          template,
          stepGrid,
          stepWinCells,
          jumpingWilds,
          stepIdx + 1,
          mode,
        )
        stepGrid = hopped.nextGrid
        jumpingWilds = hopped.nextJumpingWilds
        if (hopped.synergyTriggered) prismSynergyTriggered = true
      } else {
        const { nextGrid, incomingCoords } = dropCascadeGrid(template, stepGrid, removeCells, reelHeights, stepIdx + 1, mode)
        stepGrid = nextGrid
        if (stepTracker) {
          // Shift top tracker row left and bring in a fresh symbol on cascade
          const fresh = weightedSymbol(template, nextRoll(`slot:${template.id}:tracker-cascade:${stepIdx + 1}`).roll, mode).id
          stepTracker = [...stepTracker.slice(1), fresh]
        }
        // Scan newly tumbled symbols for additional Zeus multiplier orbs
        if (template.signatureMechanic === 'orb-accumulator' && multiplierSymbol && multiplierOrbs) {
          for (const [col, row] of incomingCoords) {
            if (stepGrid[col]?.[row] === multiplierSymbol.id) {
              const value = rollOrbValue(template.id, `cascade:${stepIdx + 1}:${col}:${row}`, isSuper, isFreeSpin)
              multiplierOrbs.push({ col, row, value, color: orbColorForValue(value) })
            }
          }
        }
      }

      stepWins = evaluateOnce(stepGrid, stepTracker, jumpingWilds)
      stepIdx += 1
    }
  } else if (wins.length > 0 && multiplierSpots) {
    wins = applyAndAdvanceSpots(wins)
  }

  // Gummy Drops (sugar-bomb-detonator): Colored Sugar Bombs (2x-100x) drop onto winning cluster tumbles
  if (template.id === 'gummy-drops' && cascades.length >= 1) {
    const step0Cells = cascades[0]
      ? new Set(cascades[0].winningCells.map(([c, r]) => `${c}:${r}`)).size
      : 0
    const bombChance =
      isFreeSpin && step0Cells >= 18
        ? 1
        : isFreeSpin || isSuper
          ? 0.38
          : 0.08
    if (nextFloat(`slot:${template.id}:sugar-bomb-trigger`) < bombChance) {
      const bombCount = isSuper ? 2 : 1
      let bombTotal = 0
      const bombCells: Array<[number, number]> = []
      const bombPool = isFreeSpin || isSuper ? SUGAR_BOMB_POOL : SUGAR_BOMB_BASE
      for (let b = 0; b < bombCount; b++) {
        const bRoll = nextFloat(`slot:${template.id}:sugar-bomb-val:${b}`)
        const bIdx = Math.min(
          bombPool.length - 1,
          Math.floor(Math.pow(bRoll, isSuper ? 1.85 : isFreeSpin ? 2.55 : 3.0) * bombPool.length),
        )
        bombTotal += bombPool[bIdx]
        const bc = nextInt(`slot:${template.id}:sugar-bomb-col:${b}`, template.reels)
        const br = nextInt(`slot:${template.id}:sugar-bomb-row:${b}`, template.rows)
        bombCells.push([bc, br])
      }
      const sugarBombMult = Math.min(100, Math.max(2, bombTotal))
      uniqueBonusMult = Math.max(uniqueBonusMult, sugarBombMult)
      uniqueEvent = {
        twistId: 'sugar-bomb-detonator',
        headline: 'SUGAR BOMB!',
        detail: `${bombCount > 1 ? `${bombCount} Colored Sugar Bombs` : 'Colored Sugar Bomb'} detonated for ${sugarBombMult}× across the tumble!`,
        bonusMultiplier: sugarBombMult,
        affectedCells: bombCells,
        accentHex: template.atmosphere.accentHex,
      }
    }
  }

  // Finalize Orb Accumulator global multiplier
  let orbBoost = 1
  if (template.signatureMechanic === 'orb-accumulator') {
    const spinOrbSum = (multiplierOrbs ?? []).reduce((sum, o) => sum + o.value, 0)
    const prevGlobal = Math.max(0, options?.previousGlobalOrbMult ?? 0)
    if (wins.length > 0 && spinOrbSum > 0) {
      globalOrbMultiplier = prevGlobal + spinOrbSum
      orbBoost = isFreeSpin || isSuper ? Math.max(1, globalOrbMultiplier) : Math.min(6, Math.max(1, globalOrbMultiplier))
    } else if (wins.length > 0 && prevGlobal > 0 && isFreeSpin) {
      globalOrbMultiplier = prevGlobal
      orbBoost = Math.max(1, prevGlobal)
    } else {
      globalOrbMultiplier = prevGlobal
    }
  }

  // Charge Meter (Forge Anvil, Bassline Bonus)
  let chargeMeter: ChargeMeterState | undefined
  let chargeBoost = 1
  if (template.signatureMechanic === 'charge-meter') {
    const maxCharge = 20
    if (chargeClearedCount === 0 && wins.length > 0) {
      chargeClearedCount = new Set(wins.flatMap((w) => w.cells.map(([c, r]) => `${c}:${r}`))).size
    }
    const rawCharge = chargeClearedCount + (isSuper ? 5 : 0)
    const charge = Math.min(maxCharge, rawCharge)
    let stage: 0 | 1 | 2 | 3 | 4 = 0
    let triggeredModifier: ChargeMeterModifier | undefined
    if (charge >= 20) {
      stage = 4
      triggeredModifier = 'overdrive-5x'
      chargeBoost = 5
    } else if (charge >= 15) {
      stage = 3
      triggeredModifier = 'mega-3x3'
      chargeBoost = 3
    } else if (charge >= 10) {
      stage = 2
      triggeredModifier = 'symbol-upgrade'
      chargeBoost = 2
    } else if (charge >= 5) {
      stage = 1
      triggeredModifier = 'random-wilds'
      chargeBoost = 1.5
    }
    chargeMeter = {
      charge,
      maxCharge,
      stage,
      ...(triggeredModifier ? { triggeredModifier } : {}),
    }

    // Forge Anvil (molten-anvil-upgrade): during Free Spins or high furnace charge, upgrade 10/J/Q into Molten Gold premiums
    if (template.id === 'forge-anvil' && (isFreeSpin || stage >= 2)) {
      const moltenSym = template.symbols.find((s) => s.id.endsWith('-hero')) ?? template.symbols[5] ?? template.symbols[0]
      const upgradedCells: Array<[number, number]> = []
      for (let col = 0; col < template.reels; col++) {
        for (let row = 0; row < template.rows; row++) {
          const cellSym = symbolAt(template, workingGrid[col][row])
          if (cellSym.label === '10' || cellSym.label === 'J' || cellSym.label === 'Q') {
            workingGrid[col][row] = moltenSym.id
            upgradedCells.push([col, row])
          }
        }
      }
      if (upgradedCells.length > 0) {
        gridMutated = true
        if (wins.length > 0) {
          uniqueBonusMult *= 1.25
        }
        uniqueEvent = {
          twistId: 'molten-anvil-upgrade',
          headline: 'ANVIL FORGE!',
          detail: `Anvil Hammer upgraded ${upgradedCells.length} low royals into Molten ${moltenSym.label}!`,
          bonusMultiplier: 1.25,
          affectedCells: upgradedCells,
          accentHex: template.atmosphere.accentHex,
        }
      }
    }
  }

  // Book Special Expanding Symbol (Scarab Spin, Tome of Life + arcane-dual-chapter)
  let bookSpecialSymbolId: string | undefined
  let bookExpandedReels: number[] | undefined
  let bookScatterPayout: number | undefined
  if (template.signatureMechanic === 'book-expand' && (options?.bookSpecialSymbolId || isFreeSpin)) {
    bookSpecialSymbolId =
      options?.bookSpecialSymbolId ?? chooseBookSpecialSymbol(template.id, 'book-expand-eval')
    const specialSym = symbolAt(template, bookSpecialSymbolId)
    const isPremium =
      specialSym.id.endsWith('-hero') ||
      specialSym.id.endsWith('-mid1') ||
      specialSym.id.endsWith('-mid2')
    const loweredThreshold =
      template.id === 'tome-of-life' && options?.chapterMode === 'radiant-bloom'
    const threshold = loweredThreshold ? 2 : isPremium ? 2 : 3
    const matchingCols: number[] = []
    for (let col = 0; col < template.reels; col++) {
      const h = Math.min(reelHeights[col] ?? template.rows, grid[col]?.length ?? template.rows)
      for (let row = 0; row < h; row++) {
        if (grid[col][row] === bookSpecialSymbolId) {
          matchingCols.push(col)
          break
        }
      }
    }
    if (matchingCols.length >= threshold) {
      bookExpandedReels = matchingCols
      const payMult =
        specialSym.payouts[matchingCols.length] ??
        (matchingCols.length === 2 ? (specialSym.payouts[3] ?? 1.5) * 0.4 : 1)
      bookScatterPayout = safeStake * payMult * 5
    } else {
      bookExpandedReels = []
      bookScatterPayout = 0
    }
  }

  // Tome of Life (arcane-dual-chapter): Radiant Bloom lower threshold vs Blood Moon 3x Arcane Multiplier
  if (template.id === 'tome-of-life' && options?.chapterMode) {
    if (options.chapterMode === 'radiant-bloom') {
      uniqueEvent = {
        twistId: 'arcane-dual-chapter',
        headline: 'RADIANT BLOOM!',
        detail:
          bookExpandedReels && bookExpandedReels.length > 0
            ? `Radiant Bloom expanded ${bookExpandedReels.length} reels on lowered 2-reel threshold!`
            : 'Radiant Bloom active — 2+ special reels expand across the chapter!',
        bonusMultiplier: 1,
        affectedCells: (bookExpandedReels ?? []).map((c) => [c, 1] as [number, number]),
        accentHex: '#fbbf24',
      }
    } else if (options.chapterMode === 'blood-moon') {
      const hasWinningFreeSpin = isFreeSpin && (wins.length > 0 || (bookScatterPayout ?? 0) > 0)
      if (hasWinningFreeSpin) {
        uniqueBonusMult *= 3
      }
      uniqueEvent = {
        twistId: 'arcane-dual-chapter',
        headline: hasWinningFreeSpin ? 'BLOOD MOON 3×!' : 'BLOOD MOON ACTIVE',
        detail: hasWinningFreeSpin
          ? 'Blood Moon unleashed a 3× Arcane Multiplier on this winning Free Spin!'
          : 'Blood Moon primed — 3× Arcane Multiplier triggers on every winning Free Spin',
        bonusMultiplier: 3,
        affectedCells: wins.flatMap((w) => w.cells).slice(0, 8),
        accentHex: '#f43f5e',
      }
    }
  }

  // Vegas Neon Respin Wheel (Bars)
  let bonusWheelMultiplier: number | undefined
  if (template.signatureMechanic === 'vegas-wheel') {
    const shouldSpinWheel =
      (wins.length > 0 &&
        (wildCount > 0 ||
          bonusCount >= 2 ||
          scatterCount >= 2 ||
          isFreeSpin ||
          isSuper ||
          nextFloat(`slot:${template.id}:vegas-wheel-trigger`) < 0.14)) ||
      bonusCount >= 3 ||
      scatterCount >= 3
    if (shouldSpinWheel) {
      const wheelPool = isSuper
        ? VEGAS_WHEEL_SUPER
        : isFreeSpin
          ? VEGAS_WHEEL_STANDARD
          : VEGAS_WHEEL_BASE
      const wRoll = nextFloat(`slot:${template.id}:vegas-wheel-spin`)
      const wIdx = Math.min(
        wheelPool.length - 1,
        Math.floor(Math.pow(wRoll, isSuper ? 1.7 : isFreeSpin ? 2.2 : 2.6) * wheelPool.length),
      )
      bonusWheelMultiplier = wheelPool[wIdx]
      if (bonusWheelMultiplier === 25 && bonusCount >= 3) {
        jackpotDrop = { tier: 'mini', multiplier: JACKPOT_MULT.mini, payout: JACKPOT_MULT.mini * safeStake }
      }
    }
  }

  // Turbo Fortune Full-Board Bonus (10×) for Vault Rush (Hold & Win) & Coop Cluck (Golden Egg Nest):
  // Fires when all center positions match in unison or fill during Hold & Win / Golden Egg Nest.
  let fullBoardFortuneBonus: FullBoardFortuneBonus | undefined
  if (template.id === 'vault-rush' || template.id === 'coop-cluck') {
    const centerCells = getFortuneCenterCells(template)
    const centerMatched = allCenterCellsMatch(template, workingGrid, centerCells)

    let centerFilled = false
    if (template.id === 'vault-rush' && holdAndWin?.triggered) {
      const lockedSet = new Set(holdAndWin.lockedCoins.map((c) => `${c.col}:${c.row}`))
      centerFilled = centerCells.length > 0 && centerCells.every(([c, r]) => lockedSet.has(`${c}:${r}`))
    } else if (template.id === 'coop-cluck' && multiplierSpots) {
      const minGildLevel = isFreeSpin || isSuper ? 2 : 4
      centerFilled =
        centerCells.length > 0 &&
        centerCells.every(([c, r]) => (multiplierSpots![`${c}:${r}`] ?? 0) >= minGildLevel)
    }

    if (centerMatched || centerFilled) {
      const reason: 'center-match' | 'full-board-fill' = centerMatched ? 'center-match' : 'full-board-fill'
      fullBoardFortuneBonus = {
        triggered: true,
        multiplier: FULL_BOARD_FORTUNE_MULT,
        reason,
        cells: centerCells,
      }
      bonusWheelMultiplier = Math.max(bonusWheelMultiplier ?? 0, FULL_BOARD_FORTUNE_MULT)

      if (template.id === 'vault-rush' && holdAndWin?.triggered && centerFilled) {
        scaleHoldAndWinCoinsByMultiplier(
          holdAndWin.lockedCoins,
          FULL_BOARD_FORTUNE_MULT,
          parseSlotMaxWin(template.maxWin),
        )
        const scaledHwTotal = holdAndWin.lockedCoins.reduce((sum, c) => sum + c.value * safeStake, 0)
        holdAndWin = {
          ...holdAndWin,
          totalValue: scaledHwTotal,
          fullBoardBonusTriggered: true,
          fullBoardBonusMultiplier: FULL_BOARD_FORTUNE_MULT,
        }
        holdAndWinBonusDelta = Math.max(0, scaledHwTotal - collectorTotal)
      }

      uniqueEvent = {
        twistId: template.uniqueTwist,
        headline:
          template.id === 'vault-rush'
            ? `FULL-BOARD FORTUNE ${FULL_BOARD_FORTUNE_MULT}×!`
            : `GOLDEN NEST FORTUNE ${FULL_BOARD_FORTUNE_MULT}×!`,
        detail:
          reason === 'full-board-fill'
            ? template.id === 'vault-rush'
              ? `All ${centerCells.length} center vault slots locked — ${FULL_BOARD_FORTUNE_MULT}× Fortune Bonus Wheel!`
              : `All ${centerCells.length} Golden Egg Nest core spots gilded — ${FULL_BOARD_FORTUNE_MULT}× Fortune Bonus Wheel!`
            : `All ${centerCells.length} center positions aligned in unison — ${FULL_BOARD_FORTUNE_MULT}× Fortune Bonus Wheel!`,
        bonusMultiplier: FULL_BOARD_FORTUNE_MULT,
        affectedCells: centerCells,
        accentHex: template.atmosphere.accentHex,
      }
    }
  }

  // Populate uniqueEvent for remaining signature twists when they trigger
  if (!uniqueEvent) {
    if (template.id === 'vault-rush' && holdAndWin?.triggered) {
      uniqueEvent = {
        twistId: 'vault-door-pick',
        headline: 'VAULT BREACHED!',
        detail: `${holdAndWin.lockedCoins.length} vault coins locked — crack a Steel Door!`,
        affectedCells: holdAndWin.lockedCoins.map((c) => [c.col, c.row]),
        accentHex: template.atmosphere.accentHex,
      }
    } else if (
      template.id === 'river-catcher' &&
      collectorTrail &&
      (collectorTrail.rescueTriggered || collectorTrail.retriggeredSpins > 0)
    ) {
      uniqueEvent = {
        twistId: 'river-golden-net',
        headline: 'GOLDEN NET CATCH!',
        detail:
          collectorTrail.retriggeredSpins > 0
            ? `Trail Stage ${collectorTrail.stageLevel} unlocked ${collectorTrail.stageMultiplier}× + ${collectorTrail.retriggeredSpins} FS!`
            : `Fisherman rescue hauled a surprise river catch!`,
        bonusMultiplier: collectorTrail.stageMultiplier,
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'bassline-bonus' && chargeMeter?.triggeredModifier) {
      const novaHeadline =
        chargeMeter.stage >= 4
          ? 'STAGE OVERDRIVE!'
          : chargeMeter.stage === 3
            ? 'ENCORE MULTIPLIER!'
            : 'AMP OVERDRIVE!'
      const novaLine =
        chargeMeter.stage >= 4
          ? 'Stage Overdrive! Feel the synth!'
          : chargeMeter.stage === 3
            ? 'Encore Multiplier!'
            : 'Drop the neon bass!'
      uniqueEvent = {
        twistId: 'amp-overdrive',
        headline: novaHeadline,
        detail: `Nova: "${novaLine}" (${chargeMeter.triggeredModifier.toUpperCase()})`,
        bonusMultiplier: chargeBoost,
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'scarab-spin' && bookExpandedReels && bookExpandedReels.length > 0) {
      uniqueEvent = {
        twistId: 'pharaoh-expanding-book',
        headline: 'PHARAOH EXPAND!',
        detail: `Sacred Book expanded across ${bookExpandedReels.length} full reels!`,
        affectedCells: bookExpandedReels.map((c) => [c, 1]),
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'bars' && bonusWheelMultiplier) {
      uniqueEvent = {
        twistId: 'vegas-neon-wheel',
        headline: `NEON WHEEL ${bonusWheelMultiplier}×!`,
        detail: `Vegas Chrome Wheel boosted paylines by ${bonusWheelMultiplier}×!`,
        bonusMultiplier: bonusWheelMultiplier,
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'blue-samurai' && splitCells && splitCells.length > 0) {
      uniqueEvent = {
        twistId: 'shogun-cross-slash',
        headline: 'SHOGUN CROSS SLASH!',
        detail: `Katana carved ${splitCells.length} split multiplier cells!`,
        affectedCells: splitCells.map((sc) => [sc.col, sc.row]),
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'wanted-revelation' && duelShowdowns && duelShowdowns.length > 0) {
      const peakDuel = Math.max(...duelShowdowns.map((d) => d.winningMult))
      uniqueEvent = {
        twistId: 'wanted-3-bonus-duel',
        headline: `VS DUEL ${peakDuel}×!`,
        detail: `${duelShowdowns.length} Western shootout reel${duelShowdowns.length > 1 ? 's' : ''} locked!`,
        bonusMultiplier: peakDuel,
        affectedCells: duelShowdowns.map((d) => [d.column, 2]),
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'zeus-vs-hades' && duelShowdowns && duelShowdowns.length > 0) {
      const peakDuel = Math.max(...duelShowdowns.map((d) => d.winningMult))
      const isHades = options?.realmMode === 'hades'
      uniqueEvent = {
        twistId: 'olympus-hades-realm',
        headline: isHades ? `HADES INFERNO ${peakDuel}×!` : `OLYMPUS CLASH ${peakDuel}×!`,
        detail: `${duelShowdowns.length} ${isHades ? 'Underworld Inferno' : 'Mount Olympus'} VS reel${duelShowdowns.length > 1 ? 's' : ''} locked!`,
        bonusMultiplier: peakDuel,
        affectedCells: duelShowdowns.map((d) => [d.column, 2]),
        accentHex: isHades ? '#f97316' : '#38bdf8',
      }
    } else if (template.id === 'gates-ascent' && multiplierOrbs && multiplierOrbs.length > 0) {
      const orbSum = multiplierOrbs.reduce((s, o) => s + o.value, 0)
      uniqueEvent = {
        twistId: 'olympus-summit-tower',
        headline: `ZEUS ORB +${orbSum}×!`,
        detail: `${multiplierOrbs.length} winged orb${multiplierOrbs.length > 1 ? 's' : ''} surged the Summit Tower!`,
        bonusMultiplier: globalOrbMultiplier ?? orbSum,
        affectedCells: multiplierOrbs.map((o) => [o.col, o.row]),
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'phoenix-megaways' && cascades.length >= 2) {
      uniqueEvent = {
        twistId: 'phoenix-rising-ways',
        headline: `PHOENIX RISING ${maxCascadeMultiplier}×!`,
        detail: `${cascades.length}-step Megaways rebirth chain across ${waysToWin.toLocaleString()} ways!`,
        bonusMultiplier: maxCascadeMultiplier,
        accentHex: template.atmosphere.accentHex,
      }
    } else if (template.id === 'coop-cluck' && multiplierSpots) {
      const vals = Object.values(multiplierSpots)
      const peakSpot = vals.length > 0 ? Math.max(...vals) : 0
      if (peakSpot >= 4) {
        uniqueEvent = {
          twistId: 'golden-egg-nest',
          headline: `GOLDEN NEST ${peakSpot}×!`,
          detail: `${vals.length} golden egg nest cells heated up to ${peakSpot}×!`,
          bonusMultiplier: peakSpot,
          accentHex: template.atmosphere.accentHex,
        }
      }
    } else if (template.signatureMechanic === 'cluster-jumping-wilds' && jumpingWilds && jumpingWilds.length > 0) {
      const hoppedWilds = jumpingWilds.filter((w) => w.hops > 0)
      if (hoppedWilds.length > 0) {
        const peakPrism = Math.max(...jumpingWilds.map((w) => w.multiplier))
        uniqueEvent = {
          twistId: 'prism-jumping-clusters',
          headline: prismSynergyTriggered ? `PRISM SYNERGY ${peakPrism}×!` : `JUMPING PRISM ${peakPrism}×!`,
          detail: prismSynergyTriggered
            ? `Adjacent Jumping Prism Wilds doubled up to ${peakPrism}× across ${cascades.length} cascade${cascades.length === 1 ? '' : 's'}!`
            : `${hoppedWilds.length} Rainbow Prism Wild${hoppedWilds.length === 1 ? '' : 's'} hopped and boosted up to ${peakPrism}×!`,
          bonusMultiplier: peakPrism,
          affectedCells: hoppedWilds.map((w) => [w.col, w.row]),
          accentHex: template.atmosphere.accentHex,
        }
      }
    } else if (template.signatureMechanic === 'gold-plated-ways') {
      const flips = goldWildFlips ?? []
      const peakTrail = lanternTrail?.currentMultiplier ?? maxCascadeMultiplier
      if (flips.length > 0 || peakTrail >= 2) {
        uniqueEvent = {
          twistId: 'jade-qipao-gold-ways',
          headline:
            flips.length > 0
              ? `GOLD → WILD! ${peakTrail}× LANTERN!`
              : `IMPERIAL LANTERN ${peakTrail}×!`,
          detail:
            flips.length > 0
              ? `${flips.length} Gold-Plated tile${flips.length === 1 ? '' : 's'} flipped into Wilds across ${cascades.length} cascade${cascades.length === 1 ? '' : 's'} (${peakTrail}× Lantern Trail)!`
              : `Imperial Lantern Trail climbed to ${peakTrail}× across 2,000 Ways!`,
          bonusMultiplier: peakTrail,
          affectedCells:
            flips.length > 0
              ? flips.map((f) => [f.col, f.row] as [number, number])
              : wins.flatMap((w) => w.cells).slice(0, 8),
          accentHex: template.atmosphere.accentHex,
        }
      }
    } else if (template.signatureMechanic === 'xbomb-row-shatter') {
      const unlocked = unlockedRows ?? 3
      const detonations = xbombDetonations?.length ?? 0
      const reveals = obsidianMysteryReveals?.length ?? 0
      if (detonations > 0 || unlocked > 3 || reveals > 0) {
        uniqueEvent = {
          twistId: 'obsidian-row-shatter',
          headline:
            detonations > 0
              ? `xBOMB SHATTER ${unlocked} ROWS!`
              : reveals > 0
                ? `MYSTERY STACK REVEAL!`
                : `ROW UNLOCKED · ${waysToWin.toLocaleString()} WAYS!`,
          detail:
            detonations > 0
              ? `${detonations} xBomb${detonations === 1 ? '' : 's'} shattered the grid to 6×${unlocked} (${waysToWin.toLocaleString()} ways · ${obsidianShatterMult}×)!`
              : reveals > 0
                ? `${reveals} Golden Mystery Stack${reveals === 1 ? '' : 's'} flipped open${obsidianCoinPayout > 0 ? ` for +${Math.round(obsidianCoinPayout / safeStake)}×` : ''}${obsidianExtraFs > 0 ? ` +${obsidianExtraFs} FS` : ''}!`
                : `Cascade shattered steel lock to 6×${unlocked} (${waysToWin.toLocaleString()} ways · ${obsidianShatterMult}×)!`,
          bonusMultiplier: obsidianShatterMult,
          affectedCells: xbombDetonations?.map((d) => [d.col, d.row]),
          accentHex: template.atmosphere.accentHex,
        }
      }
    }
  }

  const baseLineWin = wins.reduce((sum, win) => sum + win.amount, 0)
  const wheelBoost = bonusWheelMultiplier && wins.length > 0 ? bonusWheelMultiplier : 1
  const activeDuelBoost = duelMultipliers.length > 0 && wins.length > 0 ? duelBoost : 1
  const activeChargeBoost = wins.length > 0 ? chargeBoost : 1

  // Combine independent mechanic boosts, base multiplier, and persistent multiplier ADDITIVELY
  // (never multiplicatively!) with strict per-mode caps:
  // Base spin <= 15x, Standard Free Spins <= 50x, Super Bonus <= 100x.
  const maxEffectiveBoost = isSuper ? 100 : isFreeSpin ? 50 : 15
  const activeMechanicExtras =
    (activeDuelBoost > 1 ? activeDuelBoost - 1 : 0) +
    (syncBoost > 1 ? syncBoost - 1 : 0) +
    (wheelBoost > 1 ? wheelBoost - 1 : 0) +
    (orbBoost > 1 ? orbBoost - 1 : 0) +
    (activeChargeBoost > 1 ? activeChargeBoost - 1 : 0) +
    (uniqueBonusMult > 1 ? uniqueBonusMult - 1 : 0)

  const combinedMechanicBoost = Math.min(maxEffectiveBoost, 1 + activeMechanicExtras)
  const baseMultExtra = Math.max(0, multiplier - 1)
  const persistentExtra =
    template.signatureMechanic === 'gold-plated-ways'
      ? Math.max(0, (persistentMult - 1) * 0.20)
      : template.signatureMechanic === 'cluster-jumping-wilds'
        ? Math.max(0, (persistentMult - 1) * 0.25)
        : template.signatureMechanic === 'xbomb-row-shatter'
          ? Math.max(0, (persistentMult - 1) * 0.30)
          : Math.max(0, persistentMult - 1)
  const goldStep0Extra =
    template.signatureMechanic === 'gold-plated-ways' && (isFreeSpin || isSuper) && wins.length > 0
      ? 1
      : 0
  const cascadeExtra = Math.max(0, maxCascadeMultiplier - 1)

  const effectiveMultiplier = Math.min(
    maxEffectiveBoost,
    combinedMechanicBoost + baseMultExtra + persistentExtra + cascadeExtra,
  )

  const lineBoostForPayout = Math.min(
    maxEffectiveBoost,
    combinedMechanicBoost + baseMultExtra + persistentExtra + goldStep0Extra,
  )

  const cascadeBoostForPayout = Math.min(
    maxEffectiveBoost,
    combinedMechanicBoost + persistentExtra,
  )

  const scatterBoostForPayout = Math.min(
    maxEffectiveBoost,
    1 + baseMultExtra + persistentExtra,
  )

  const bookBoostForPayout = Math.min(
    maxEffectiveBoost,
    1 + Math.max(0, uniqueBonusMult - 1) + Math.floor(persistentExtra * 0.25),
  )

  const collectorBoostForPayout = Math.min(maxEffectiveBoost, persistentMult)

  const rawTotalPayout =
    baseLineWin * lineBoostForPayout +
    scatterPayout * scatterBoostForPayout +
    cascadeTotalPayout * cascadeBoostForPayout +
    (collectorTotal + holdAndWinBonusDelta + obsidianCoinPayout) * collectorBoostForPayout +
    (bookScatterPayout ?? 0) * bookBoostForPayout

  const maxWinCap = safeStake * parseSlotMaxWin(template.maxWin)
  const totalPayout = Math.min(maxWinCap, rawTotalPayout)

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
  if (bookExpandedReels?.length) {
    for (const col of bookExpandedReels) {
      for (let row = 0; row < (reelHeights[col] ?? template.rows); row++) {
        winningCells.push([col, row])
      }
    }
  }

  const anticipationReels = computeAnticipationReels(template, grid, reelHeights)
  const outputGrid = gridMutated || sandstormTriggered ? workingGrid : grid
  const baseBonusTriggered =
    bonusCount >= 3 || (template.mechanicFamily === 'collector' && collectedValues.length >= 3)

  const baseEvaluation: SlotEvaluation = {
    stake: safeStake,
    totalPayout,
    multiplier,
    effectiveMultiplier,
    wins,
    scatterCount,
    freeSpinsAwarded,
    bonusTriggered: baseBonusTriggered,
    winningCells,
    fairness: fairness ?? nextRoll(`slot:${template.id}:evaluation`),
    grid: outputGrid,
    mechanicFamily: template.mechanicFamily,
    signatureMechanic: template.signatureMechanic,
    reelHeights,
    waysToWin,
    cascades,
    cascadeMultiplier: maxCascadeMultiplier,
    expandedWildReels,
    duelMultipliers,
    collectedValues,
    collectorTotal,
    anticipationReels,
    ...(holdAndWin !== undefined ? { holdAndWin } : {}),
    ...(collectorTrail !== undefined ? { collectorTrail } : {}),
    ...(duelShowdowns !== undefined ? { duelShowdowns } : {}),
    ...(multiplierOrbs !== undefined ? { multiplierOrbs } : {}),
    ...(globalOrbMultiplier !== undefined ? { globalOrbMultiplier } : {}),
    ...(multiplierSpots !== undefined ? { multiplierSpots } : {}),
    ...(splitCells !== undefined ? { splitCells } : {}),
    ...(nudgeReels !== undefined ? { nudgeReels } : {}),
    ...(roamingWilds !== undefined ? { roamingWilds } : {}),
    ...(jumpingWilds !== undefined ? { jumpingWilds } : {}),
    ...(unlockedRows !== undefined ? { unlockedRows } : {}),
    ...(xbombDetonations !== undefined ? { xbombDetonations } : {}),
    ...(obsidianMysteryReveals !== undefined ? { obsidianMysteryReveals } : {}),
    ...(initialGoldPlatedCells !== undefined ? { goldPlatedCells: initialGoldPlatedCells } : {}),
    ...(goldWildFlips !== undefined ? { goldWildFlips } : {}),
    ...(lanternTrail !== undefined ? { lanternTrail } : {}),
    ...(syncedReels !== undefined ? { syncedReels } : {}),
    ...(chargeMeter !== undefined ? { chargeMeter } : {}),
    ...(bookSpecialSymbolId !== undefined ? { bookSpecialSymbolId } : {}),
    ...(bookExpandedReels !== undefined ? { bookExpandedReels } : {}),
    ...(bookScatterPayout !== undefined ? { bookScatterPayout } : {}),
    ...(topTrackerRow !== undefined ? { topTrackerRow } : {}),
    ...(mysteryRevealedSymbolId !== undefined ? { mysteryRevealedSymbolId } : {}),
    ...(bonusWheelMultiplier !== undefined ? { bonusWheelMultiplier } : {}),
    ...(fullBoardFortuneBonus !== undefined ? { fullBoardFortuneBonus } : {}),
    ...(sandstormTriggered !== undefined ? { sandstormTriggered } : {}),
    ...(uniqueEvent !== undefined ? { uniqueEvent } : {}),
    jackpotDrop,
  }

  // Mascot Second-Chance Scatter Rescue: strictly bounded inside the Strict RTP budget.
  // Eligible only on base-game spins with exactly 2 Scatters and no bonus already triggered.
  if (
    !isFreeSpin &&
    scatter &&
    scatterCount === 2 &&
    !baseBonusTriggered &&
    !holdAndWin?.triggered &&
    freeSpinsAwarded === 0 &&
    options?.secondChanceRescue !== false
  ) {
    const rescueChance = SECOND_CHANCE_RESCUE_CHANCE[mode] ?? SECOND_CHANCE_RESCUE_CHANCE.strict
    const rescueRoll = (scope: string): number =>
      verifyRoll(
        baseEvaluation.fairness.digest || baseEvaluation.fairness.serverSeedHash,
        baseEvaluation.fairness.clientSeed,
        baseEvaluation.fairness.nonce,
        scope,
      )
    const shouldRescue =
      options?.secondChanceRescue === true ||
      rescueRoll(`slot:${template.id}:second-chance-rescue`) < rescueChance

    if (shouldRescue) {
      const scatterReelSet = new Set<number>()
      for (let col = 0; col < template.reels; col++) {
        const activeH = Math.min(reelHeights[col] ?? template.rows, outputGrid[col]?.length ?? template.rows)
        for (let row = 0; row < activeH; row++) {
          if (outputGrid[col]?.[row] === scatter.id) {
            scatterReelSet.add(col)
          }
        }
      }

      const openReels = Array.from({ length: template.reels }, (_, col) => col).filter(
        (col) => !scatterReelSet.has(col),
      )

      if (openReels.length > 0) {
        const colIdx = Math.min(
          openReels.length - 1,
          Math.floor(rescueRoll(`slot:${template.id}:second-chance-col`) * openReels.length),
        )
        const targetCol = openReels[colIdx]
        const activeH = Math.min(
          reelHeights[targetCol] ?? template.rows,
          outputGrid[targetCol]?.length ?? template.rows,
        )
        const nonScatterRows: number[] = []
        const nonWildNonScatterRows: number[] = []
        for (let row = 0; row < activeH; row++) {
          const cellId = outputGrid[targetCol][row]
          if (cellId !== scatter.id) {
            nonScatterRows.push(row)
            if (!wildSymbol || cellId !== wildSymbol.id) {
              nonWildNonScatterRows.push(row)
            }
          }
        }

        if (nonScatterRows.length > 0) {
          const upgradeToScatter =
            !wildSymbol || rescueRoll(`slot:${template.id}:second-chance-kind`) < 0.5
          const rowPool = !upgradeToScatter && nonWildNonScatterRows.length > 0
            ? nonWildNonScatterRows
            : nonScatterRows
          const rowIdx = Math.min(
            rowPool.length - 1,
            Math.floor(rescueRoll(`slot:${template.id}:second-chance-row`) * rowPool.length),
          )
          const targetRow = rowPool[rowIdx]
          const rescuedGrid: SlotGrid = outputGrid.map((col) => [...col])
          rescuedGrid[targetCol][targetRow] = upgradeToScatter ? scatter.id : wildSymbol!.id

          const rescuedEval = evaluateSlot(template.id, rescuedGrid, safeStake, baseEvaluation.fairness, {
            ...options,
            reelHeights,
            ...(roamingWilds ? { roamingWilds } : {}),
            ...(topTrackerRow ? { topTrackerRow } : {}),
            ...(syncedReels ? { syncedReels } : {}),
            secondChanceRescue: false,
          })

          const cappedPayout = Math.min(
            maxWinCap,
            Math.max(baseEvaluation.totalPayout, rescuedEval.totalPayout),
          )
          const rescueEvent: SlotUniqueEvent = {
            twistId: template.uniqueTwist,
            headline: secondChanceRescueHeadline(template.id),
            detail: upgradeToScatter
              ? `Reel ${targetCol + 1} upgraded to a 3rd Scatter — ${rescuedEval.freeSpinsAwarded} Free Spins unlocked!`
              : `Reel ${targetCol + 1} surged with a Rescue Wild boost!`,
            ...(rescuedEval.effectiveMultiplier > baseEvaluation.effectiveMultiplier
              ? { bonusMultiplier: Math.round(rescuedEval.effectiveMultiplier * 100) / 100 }
              : {}),
            affectedCells: [[targetCol, targetRow]],
            accentHex: template.atmosphere.accentHex,
          }

          return {
            ...rescuedEval,
            totalPayout: cappedPayout,
            uniqueEvent: baseEvaluation.uniqueEvent ?? rescueEvent,
            secondChanceRescue: true,
          }
        }
      }
    }
  }

  return baseEvaluation
}

export function spinSlot(
  templateId: SlotTemplateId | string,
  stake = 1,
  options?: SpinSlotOptions,
): SlotEvaluation {
  const mode: OddsMode = options?.oddsMode ?? getActiveOddsMode()
  const roll = createSlotGrid(templateId, { ...options, oddsMode: mode })
  return evaluateSlot(roll.templateId, roll.symbols, stake, roll.fairness, {
    reelHeights: roll.reelHeights,
    persistentMultiplier: options?.persistentMultiplier,
    allowCascades: true,
    freeSpin: options?.freeSpin,
    featureTier: options?.featureTier,
    previousSpots: options?.previousSpots,
    previousGlobalOrbMult: options?.previousGlobalOrbMult,
    previousTrailStep: options?.previousTrailStep,
    previousRoamingWilds: options?.previousRoamingWilds,
    previousJumpingWilds: options?.previousJumpingWilds,
    previousUnlockedRows: options?.previousUnlockedRows,
    goldPlatedCells: roll.goldPlatedCells,
    roamingWilds: roll.roamingWilds,
    lanternMerged: roll.lanternMerged,
    bookSpecialSymbolId: options?.bookSpecialSymbolId,
    topTrackerRow: roll.topTrackerRow,
    syncedReels: roll.syncedReels,
    oddsMode: mode,
    koComboRound: options?.koComboRound,
    selectedCarBonus: options?.selectedCarBonus,
    lockedSyncCols: options?.lockedSyncCols,
    chapterMode: options?.chapterMode,
    realmMode: options?.realmMode,
    secondChanceRescue: options?.secondChanceRescue,
  })
}

export const evaluateSpin = spinSlot
