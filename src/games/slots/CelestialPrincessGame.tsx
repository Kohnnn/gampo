import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  BookOpen,
  Crown,
  Flame,
  HelpCircle,
  Infinity as InfinityIcon,
  Minus,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Trophy,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import { bgmEngine, pentatonicRateForStep, playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  oddsSlotWeightModifiers,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat, nextRoll } from '../../core/rng'
import { pushStreamEvent } from '../../core/streamHypeStore'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { PixiLive2DMascot, type PixiLive2DMascotProps } from '../../engines/slot/PixiLive2DMascot'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

// ---------------------------------------------------------------------------
// Types & Calibrated Constants (~96.5% RTP across Base, Ante 1.25× & Buy 100×)
// ---------------------------------------------------------------------------

const GAME_SLUG: GameSlug = 'celestial-princess'
const BASE_RTP_PCT = 96.5
const COLS = 6
const ROWS = 5
const MAX_WIN_MULT = 15_000
const ANTE_COST_MULT = 1.25
const FEATURE_BUY_MULT = 100
const SUPER_FEATURE_BUY_MULT = 250
const SUPER_FS_START_MULT = 10
const FREE_SPINS_START = 15
const FREE_SPINS_RETRIGGER = 5
const MAX_FS_SPINS_PLAYED = 80
const PRINCESS_ART_URL = '/assets/games/slots/mascots/celestial-princess.webp'
const PRINCESS_WIN_ART_URL = '/assets/games/slots/mascots/celestial-princess-win.webp'

const PRINCESS_HYPE_CALLOUTS: readonly string[] = [
  'Starlight Blessing! May 1,000× Hearts Fall!',
  'Celestial Crown Power Rising! ★',
  'Twirl the Reels — Starlight Surge Awaits!',
  'Golden Winged Hearts Hear Your Wish!',
]

type RegularSymbolId =
  | 'sun-crown'
  | 'heart-scepter'
  | 'crescent-brooch'
  | 'star-chalice'
  | 'ruby-heart'
  | 'sapphire-star'
  | 'emerald-diamond'
  | 'amethyst-moon'
  | 'topaz-tear'

type SymbolId = RegularSymbolId | 'scatter' | 'mult'
type PrincessMood = 'idle' | 'spin' | 'win' | 'wand' | 'bonus' | 'jackpot'
type AutoSpinPreset = 0 | 10 | 25 | 50 | 100

interface GridCell {
  uid: number
  id: SymbolId
  mult: number
  isNew?: boolean
  dropKind?: 'spin' | 'tumble'
}

interface TumbleWinLine {
  id: RegularSymbolId
  count: number
  baseMult: number
  gcBase: number
}

interface TumbleFeedItem {
  key: string
  tumbleIndex: number
  symbolId: RegularSymbolId
  count: number
  amountGc: number
  multApplied?: number
}

interface FlyingBeam {
  id: string
  col: number
  row: number
  mult: number
}

interface TumbleStepPlan {
  gridBefore: GridCell[][]
  winningIds: RegularSymbolId[]
  winningCoords: Set<string>
  lines: TumbleWinLine[]
  stepBaseMult: number
  gridAfter: GridCell[][]
}

interface SpinPlan {
  initialGrid: GridCell[][]
  steps: TumbleStepPlan[]
  finalGrid: GridCell[][]
  totalBaseMult: number
  scatterCount: number
  scatterPayMult: number
  orbCells: Array<{ col: number; row: number; mult: number; uid: number }>
  orbSum: number
  appliedMult: number
  nextGlobalMult: number
  finalWinMult: number
  receipt: FairnessReceipt
}

interface AdaptiveStakeOption {
  label: string
  amount: number
  isPct?: boolean
}

interface SymbolMeta {
  id: SymbolId
  name: string
  short: string
  tier: 'high' | 'low' | 'special'
  assetUrl: string
  accent: string
  glow: string
  bg: string
  pays?: readonly [number, number, number] // [8-9, 10-11, 12+] × base stake
}

// Calibrated 9 bespoke celestial jewels (~26.2% Strict hit rate, ~96.4% Strict total RTP) + Princess Scatter + Winged Heart Multiplier
const SYMBOL_META: Record<SymbolId, SymbolMeta> = {
  'sun-crown': {
    id: 'sun-crown',
    name: 'Sun Crown',
    short: 'Crown',
    tier: 'high',
    assetUrl: '/assets/games/slots/celestial/crown.webp',
    accent: '#fde047',
    glow: 'rgba(250, 204, 21, 0.55)',
    bg: 'from-amber-500/25 via-yellow-500/15 to-orange-950/55',
    pays: [6.4, 15.7, 33.4],
  },
  'heart-scepter': {
    id: 'heart-scepter',
    name: 'Heart Scepter',
    short: 'Scepter',
    tier: 'high',
    assetUrl: '/assets/games/slots/celestial/scepter.webp',
    accent: '#fb7185',
    glow: 'rgba(251, 113, 133, 0.55)',
    bg: 'from-rose-500/25 via-pink-500/15 to-rose-950/55',
    pays: [1.94, 6.4, 15.7],
  },
  'crescent-brooch': {
    id: 'crescent-brooch',
    name: 'Crescent Brooch',
    short: 'Brooch',
    tier: 'high',
    assetUrl: '/assets/games/slots/celestial/brooch.webp',
    accent: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.55)',
    bg: 'from-sky-500/25 via-blue-500/15 to-indigo-950/55',
    pays: [1.44, 3.52, 9.7],
  },
  'star-chalice': {
    id: 'star-chalice',
    name: 'Star Chalice',
    short: 'Chalice',
    tier: 'high',
    assetUrl: '/assets/games/slots/celestial/chalice.webp',
    accent: '#c084fc',
    glow: 'rgba(192, 132, 252, 0.55)',
    bg: 'from-purple-500/25 via-fuchsia-500/15 to-purple-950/55',
    pays: [1.06, 2.21, 7.4],
  },
  'ruby-heart': {
    id: 'ruby-heart',
    name: 'Ruby Heart',
    short: 'Ruby',
    tier: 'low',
    assetUrl: '/assets/games/slots/celestial/heart.webp',
    accent: '#ef4444',
    glow: 'rgba(239, 68, 68, 0.45)',
    bg: 'from-red-500/20 via-rose-500/10 to-slate-950/60',
    pays: [0.74, 1.41, 5.95],
  },
  'sapphire-star': {
    id: 'sapphire-star',
    name: 'Sapphire Star',
    short: 'Sapphire',
    tier: 'low',
    assetUrl: '/assets/games/slots/celestial/star.webp',
    accent: '#60a5fa',
    glow: 'rgba(96, 165, 250, 0.45)',
    bg: 'from-blue-500/20 via-sky-500/10 to-slate-950/60',
    pays: [0.59, 1.1, 4.75],
  },
  'emerald-diamond': {
    id: 'emerald-diamond',
    name: 'Emerald Diamond',
    short: 'Emerald',
    tier: 'low',
    assetUrl: '/assets/games/slots/celestial/diamond.webp',
    accent: '#34d399',
    glow: 'rgba(52, 211, 153, 0.45)',
    bg: 'from-emerald-500/20 via-teal-500/10 to-slate-950/60',
    pays: [0.44, 0.88, 3.52],
  },
  'amethyst-moon': {
    id: 'amethyst-moon',
    name: 'Amethyst Moon',
    short: 'Amethyst',
    tier: 'low',
    assetUrl: '/assets/games/slots/celestial/moon.webp',
    accent: '#a855f7',
    glow: 'rgba(168, 85, 247, 0.45)',
    bg: 'from-violet-500/20 via-purple-500/10 to-slate-950/60',
    pays: [0.35, 0.7, 2.8],
  },
  'topaz-tear': {
    id: 'topaz-tear',
    name: 'Topaz Tear',
    short: 'Topaz',
    tier: 'low',
    assetUrl: '/assets/games/slots/celestial/tear.webp',
    accent: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.45)',
    bg: 'from-amber-500/20 via-yellow-500/10 to-slate-950/60',
    pays: [0.21, 0.54, 1.94],
  },
  scatter: {
    id: 'scatter',
    name: 'Princess Scatter',
    short: 'Scatter',
    tier: 'special',
    assetUrl: '/assets/games/slots/celestial/scatter.webp',
    accent: '#fef08a',
    glow: 'rgba(254, 240, 138, 0.72)',
    bg: 'from-amber-400/35 via-rose-500/25 to-indigo-950/70',
  },
  mult: {
    id: 'mult',
    name: 'Winged Heart Bomb',
    short: 'Mult',
    tier: 'special',
    assetUrl: '/assets/games/slots/celestial/mult-heart.webp',
    accent: '#f472b6',
    glow: 'rgba(244, 114, 182, 0.7)',
    bg: 'from-pink-500/30 via-amber-400/20 to-indigo-950/70',
  },
}

const REGULAR_IDS: readonly RegularSymbolId[] = [
  'sun-crown',
  'heart-scepter',
  'crescent-brooch',
  'star-chalice',
  'ruby-heart',
  'sapphire-star',
  'emerald-diamond',
  'amethyst-moon',
  'topaz-tear',
]

// Winged Heart Multiplier Bomb Pools (2× to 1000×)
const MULT_POOL_BASE: ReadonlyArray<readonly [number, number]> = [
  [2, 360],
  [3, 250],
  [5, 170],
  [8, 92],
  [10, 60],
  [15, 34],
  [25, 20],
  [50, 9],
  [100, 3.2],
  [250, 1.1],
  [500, 0.5],
  [1000, 0.2],
]

const MULT_POOL_FS: ReadonlyArray<readonly [number, number]> = [
  [2, 310],
  [3, 240],
  [5, 185],
  [8, 104],
  [10, 68],
  [15, 42],
  [25, 26],
  [50, 14],
  [100, 6.2],
  [250, 2.4],
  [500, 0.8],
  [1000, 0.3],
]

// Deterministic twilight starlight bokeh coordinates (ZERO non-deterministic RNG)
const STARLIGHT_BOKEH: ReadonlyArray<{
  left: string
  top: string
  size: number
  delay: number
  dur: number
  color: string
}> = [
  { left: '6%', top: '12%', size: 6, delay: 0.0, dur: 4.4, color: '#fef08a' },
  { left: '16%', top: '28%', size: 4, delay: 0.9, dur: 5.2, color: '#f9a8d4' },
  { left: '25%', top: '9%', size: 5, delay: 1.7, dur: 4.8, color: '#93c5fd' },
  { left: '38%', top: '20%', size: 3.5, delay: 0.4, dur: 3.9, color: '#fde68a' },
  { left: '52%', top: '11%', size: 6.5, delay: 1.3, dur: 5.4, color: '#fbcfe8' },
  { left: '67%', top: '18%', size: 4.5, delay: 2.1, dur: 4.6, color: '#bae6fd' },
  { left: '78%', top: '9%', size: 5.5, delay: 0.6, dur: 4.2, color: '#fef08a' },
  { left: '89%', top: '24%', size: 4, delay: 1.9, dur: 5.0, color: '#fda4af' },
  { left: '12%', top: '76%', size: 5, delay: 1.1, dur: 4.9, color: '#fde68a' },
  { left: '84%', top: '72%', size: 6, delay: 0.3, dur: 4.5, color: '#f9a8d4' },
  { left: '94%', top: '48%', size: 4.5, delay: 1.5, dur: 4.7, color: '#93c5fd' },
  { left: '4%', top: '46%', size: 4, delay: 2.4, dur: 5.3, color: '#fef08a' },
]

// Deterministic floating starlight motes for the grounded Princess stage (ZERO non-deterministic RNG)
const PRINCESS_STAGE_DUST: ReadonlyArray<{
  left: string
  bottom: string
  size: number
  delay: number
  dur: number
  color: string
}> = [
  { left: '16%', bottom: '18%', size: 4, delay: 0.0, dur: 4.2, color: '#fef08a' },
  { left: '82%', bottom: '22%', size: 4.5, delay: 0.8, dur: 4.8, color: '#f9a8d4' },
  { left: '24%', bottom: '46%', size: 3.5, delay: 1.5, dur: 4.5, color: '#bae6fd' },
  { left: '76%', bottom: '52%', size: 4, delay: 0.4, dur: 5.0, color: '#fef08a' },
  { left: '34%', bottom: '12%', size: 3, delay: 1.9, dur: 4.1, color: '#fbcfe8' },
  { left: '66%', bottom: '14%', size: 3.5, delay: 1.1, dur: 4.6, color: '#fde68a' },
]
// Deterministic radial shatter sparkle vectors (ZERO non-deterministic RNG)
const SHATTER_SPARKLES: ReadonlyArray<{
  dx: number
  dy: number
  color: string
  delay: number
}> = [
  { dx: 0, dy: -26, color: '#fef08a', delay: 0.0 },
  { dx: 23, dy: -13, color: '#ffffff', delay: 0.015 },
  { dx: 23, dy: 13, color: '#f9a8d4', delay: 0.03 },
  { dx: 0, dy: 26, color: '#fde047', delay: 0.01 },
  { dx: -23, dy: 13, color: '#bae6fd', delay: 0.025 },
  { dx: -23, dy: -13, color: '#ffffff', delay: 0.04 },
]

// 6 crisp deterministic crystal spark rays per cleared cell (ZERO non-deterministic RNG)
const SHATTER_CRYSTAL_RAYS: ReadonlyArray<{
  angleDeg: number
  color: string
  delay: number
}> = [
  { angleDeg: 0, color: '#fef08a', delay: 0.0 },
  { angleDeg: 60, color: '#ffffff', delay: 0.012 },
  { angleDeg: 120, color: '#f9a8d4', delay: 0.024 },
  { angleDeg: 180, color: '#fde047', delay: 0.01 },
  { angleDeg: 240, color: '#7dd3fc', delay: 0.022 },
  { angleDeg: 300, color: '#ffffff', delay: 0.032 },
]

// ---------------------------------------------------------------------------
// Provably-Fair RNG Helpers (100% nextFloat / nextRoll)
// ---------------------------------------------------------------------------

let globalCellUid = 1
function nextUid(): number {
  globalCellUid += 1
  return globalCellUid
}

function pickWeighted<T>(scope: string, entries: ReadonlyArray<readonly [T, number]>): T {
  let total = 0
  for (const [, w] of entries) total += w
  let r = nextFloat(scope) * total
  for (const [key, w] of entries) {
    r -= w
    if (r <= 0) return key
  }
  return entries[entries.length - 1][0]
}

function buildWeights(
  isFs: boolean,
  ante: boolean,
  scatterBoost: number,
  highPayBoost: number,
): ReadonlyArray<readonly [SymbolId, number]> {
  const baseScat = isFs ? 1.50 : ante ? 2.34 : 1.90
  const scatW = baseScat * Math.min(1.18, Math.pow(scatterBoost, 0.35))
  const multW = isFs ? 2.45 : 1.18
  const hp = Math.min(1.12, highPayBoost)
  return [
    ['sun-crown', 5.0 * hp],
    ['heart-scepter', 6.2 * hp],
    ['crescent-brooch', 7.4 * hp],
    ['star-chalice', 8.6 * hp],
    ['ruby-heart', 11.8],
    ['sapphire-star', 12.6],
    ['emerald-diamond', 13.6],
    ['amethyst-moon', 14.8],
    ['topaz-tear', 16.0],
    ['scatter', scatW],
    ['mult', multW],
  ]
}

function drawCell(
  scope: string,
  weights: ReadonlyArray<readonly [SymbolId, number]>,
  isFs: boolean,
  isNew = false,
  dropKind: 'spin' | 'tumble' = 'spin',
): GridCell {
  const id = pickWeighted(scope, weights)
  if (id === 'mult') {
    const mult = pickWeighted(`${scope}:mv`, isFs ? MULT_POOL_FS : MULT_POOL_BASE)
    return { uid: nextUid(), id: 'mult', mult, isNew, dropKind }
  }
  return { uid: nextUid(), id, mult: 0, isNew, dropKind }
}

function cloneGrid(grid: GridCell[][]): GridCell[][] {
  return grid.map((col) => col.map((cell) => ({ ...cell })))
}

function buildOpeningDisplayGrid(): GridCell[][] {
  const pattern: SymbolId[][] = [
    ['sun-crown', 'ruby-heart', 'crescent-brooch', 'emerald-diamond', 'star-chalice'],
    ['sapphire-star', 'heart-scepter', 'topaz-tear', 'scatter', 'amethyst-moon'],
    ['crescent-brooch', 'mult', 'sun-crown', 'ruby-heart', 'sapphire-star'],
    ['emerald-diamond', 'star-chalice', 'heart-scepter', 'mult', 'topaz-tear'],
    ['amethyst-moon', 'scatter', 'ruby-heart', 'crescent-brooch', 'emerald-diamond'],
    ['star-chalice', 'topaz-tear', 'sapphire-star', 'sun-crown', 'heart-scepter'],
  ]
  return pattern.map((col, c) =>
    col.map((id, r) => ({
      uid: nextUid(),
      id,
      mult: id === 'mult' ? (c === 2 && r === 1 ? 50 : 100) : 0,
    })),
  )
}

function planCelestialSpin(params: {
  isFs: boolean
  ante: boolean
  globalMult: number
  baseStake: number
  forceScatters?: number
  oddsMode: ReturnType<typeof oddsModeStore.getState>['mode']
}): SpinPlan {
  const { isFs, ante, globalMult, baseStake, forceScatters, oddsMode } = params
  const receipt = nextRoll(isFs ? 'celestial-princess:fs' : 'celestial-princess:base')
  const mods = oddsSlotWeightModifiers(oddsMode)
  const weights = buildWeights(isFs, ante, mods.scatterBoost, mods.highPayBoost)

  const grid: GridCell[][] = Array.from({ length: COLS }, (_, c) =>
    Array.from({ length: ROWS }, (_, r) =>
      drawCell(`cp:${receipt.nonce}:init:${c}:${r}`, weights, isFs, true, 'spin'),
    ),
  )

  // Feature Buy trigger spin guarantees 4 Princess Scatters cleanly on distinct columns
  if (forceScatters && forceScatters >= 4) {
    const chosenCols: number[] = []
    const avail = [0, 1, 2, 3, 4, 5]
    for (let i = 0; i < Math.min(forceScatters, COLS); i += 1) {
      const idx = Math.floor(nextFloat(`cp:${receipt.nonce}:fsc:${i}`) * avail.length)
      chosenCols.push(avail.splice(idx, 1)[0])
    }
    for (let i = 0; i < chosenCols.length; i += 1) {
      const col = chosenCols[i]
      const row = Math.floor(nextFloat(`cp:${receipt.nonce}:fsr:${i}`) * ROWS)
      grid[col][row] = { uid: nextUid(), id: 'scatter', mult: 0, isNew: true, dropKind: 'spin' }
    }
  }

  const initialGrid = cloneGrid(grid)
  const steps: TumbleStepPlan[] = []
  let totalBaseMult = 0
  let tumbles = 0

  while (tumbles < 25) {
    const counts = new Map<RegularSymbolId, number>()
    for (let c = 0; c < COLS; c += 1) {
      for (let r = 0; r < ROWS; r += 1) {
        const sym = grid[c][r].id
        if (sym !== 'scatter' && sym !== 'mult') {
          counts.set(sym, (counts.get(sym) ?? 0) + 1)
        }
      }
    }

    const winners: Array<[RegularSymbolId, number]> = []
    for (const [id, count] of counts.entries()) {
      if (count >= 8) winners.push([id, count])
    }
    if (winners.length === 0) break

    tumbles += 1
    const gridBefore = cloneGrid(grid)
    const winSet = new Set<RegularSymbolId>()
    const winningCoords = new Set<string>()
    const lines: TumbleWinLine[] = []
    let stepBaseMult = 0

    for (const [id, count] of winners) {
      winSet.add(id)
      const pays = SYMBOL_META[id].pays!
      const tier = count >= 12 ? 2 : count >= 10 ? 1 : 0
      const baseMult = pays[tier]
      stepBaseMult = round2(stepBaseMult + baseMult)
      lines.push({
        id,
        count,
        baseMult,
        gcBase: round2(baseMult * baseStake),
      })
    }

    for (let c = 0; c < COLS; c += 1) {
      for (let r = 0; r < ROWS; r += 1) {
        const cellId = grid[c][r].id
        if (cellId !== 'scatter' && cellId !== 'mult' && winSet.has(cellId)) {
          winningCoords.add(`${c},${r}`)
        }
      }
    }

    // Shatter & drop columns cleanly
    for (let c = 0; c < COLS; c += 1) {
      const kept: GridCell[] = []
      for (let r = 0; r < ROWS; r += 1) {
        const cell = grid[c][r]
        if (cell.id === 'scatter' || cell.id === 'mult' || !winSet.has(cell.id)) {
          kept.push({ ...cell, isNew: false })
        }
      }
      let fillIdx = 0
      while (kept.length < ROWS) {
        kept.unshift(
          drawCell(`cp:${receipt.nonce}:t${tumbles}:c${c}:f${fillIdx}`, weights, isFs, true, 'tumble'),
        )
        fillIdx += 1
      }
      grid[c] = kept
    }

    totalBaseMult = round2(totalBaseMult + stepBaseMult)
    steps.push({
      gridBefore,
      winningIds: Array.from(winSet),
      winningCoords,
      lines,
      stepBaseMult,
      gridAfter: cloneGrid(grid),
    })
  }

  let scatterCount = 0
  const orbCells: Array<{ col: number; row: number; mult: number; uid: number }> = []
  let orbSum = 0

  for (let c = 0; c < COLS; c += 1) {
    for (let r = 0; r < ROWS; r += 1) {
      const cell = grid[c][r]
      if (cell.id === 'scatter') scatterCount += 1
      if (cell.id === 'mult') {
        orbCells.push({ col: c, row: r, mult: cell.mult, uid: cell.uid })
        orbSum += cell.mult
      }
    }
  }

  let scatterPayMult = 0
  if (!isFs && scatterCount >= 4) {
    scatterPayMult = scatterCount >= 6 ? 100 : scatterCount === 5 ? 5 : 3
  }

  let nextGlobalMult = globalMult
  let appliedMult = 1
  let rawTotalMult = scatterPayMult

  if (totalBaseMult > 0) {
    if (isFs) {
      if (orbSum > 0) nextGlobalMult = globalMult + orbSum
      appliedMult = Math.max(1, nextGlobalMult)
      rawTotalMult = round2(rawTotalMult + totalBaseMult * appliedMult)
    } else {
      appliedMult = orbSum > 0 ? orbSum : 1
      rawTotalMult = round2(rawTotalMult + totalBaseMult * appliedMult)
    }
  }

  const boostedMult =
    rawTotalMult > 0
      ? Math.min(MAX_WIN_MULT, oddsPayoutMultiplier(rawTotalMult, BASE_RTP_PCT / 100, oddsMode))
      : 0

  return {
    initialGrid,
    steps,
    finalGrid: cloneGrid(grid),
    totalBaseMult,
    scatterCount,
    scatterPayMult,
    orbCells,
    orbSum,
    appliedMult,
    nextGlobalMult,
    finalWinMult: boostedMult,
    receipt,
  }
}

export interface CelestialBonusSimResult {
  costGc: number
  payoutGc: number
  returnRatio: number
  winMult: number
  spinsPlayed: number
  finalGlobalMult: number
  capped: boolean
  maxWinMult: number
}

/**
 * Pure deterministic simulation of a full Celestial Princess Feature-Buy bonus round
 * (4 guaranteed Scatters -> 15 Free Spins with sticky Winged Heart Global Multiplier & retriggers).
 */
export function simulateCelestialBonusRound(
  stake: number,
  oddsMode: ReturnType<typeof oddsModeStore.getState>['mode'] = 'strict',
  tier: 'standard' | 'super' = 'standard',
): CelestialBonusSimResult {
  const safeStake = round2(Math.max(0.01, stake))
  const isSuper = tier === 'super'
  const costGc = round2(safeStake * (isSuper ? SUPER_FEATURE_BUY_MULT : FEATURE_BUY_MULT))
  const maxCapGc = round2(MAX_WIN_MULT * safeStake)

  const triggerPlan = planCelestialSpin({
    isFs: false,
    ante: false,
    globalMult: 0,
    baseStake: safeStake,
    forceScatters: isSuper ? 5 : 4,
    oddsMode,
  })

  let cumulativeGc = Math.min(maxCapGc, round2(triggerPlan.finalWinMult * safeStake))
  let spinsLeft = FREE_SPINS_START
  let played = 0
  let stickyGlobal = isSuper ? SUPER_FS_START_MULT : 0

  while (spinsLeft > 0 && played < MAX_FS_SPINS_PLAYED && cumulativeGc < maxCapGc) {
    spinsLeft -= 1
    played += 1

    const plan = planCelestialSpin({
      isFs: true,
      ante: false,
      globalMult: stickyGlobal,
      baseStake: safeStake,
      oddsMode,
    })

    stickyGlobal = plan.nextGlobalMult
    const spinWinGc = round2(plan.finalWinMult * safeStake)
    cumulativeGc = Math.min(maxCapGc, round2(cumulativeGc + spinWinGc))

    if (plan.scatterCount >= 3 && played + spinsLeft < MAX_FS_SPINS_PLAYED) {
      spinsLeft += FREE_SPINS_RETRIGGER
    }
  }

  const winMult = round2(cumulativeGc / safeStake)
  const returnRatio = costGc > 0 ? round2(cumulativeGc / costGc) : 0

  return {
    costGc,
    payoutGc: cumulativeGc,
    returnRatio,
    winMult,
    spinsPlayed: played,
    finalGlobalMult: stickyGlobal,
    capped: cumulativeGc >= maxCapGc,
    maxWinMult: MAX_WIN_MULT,
  }
}

function getAdaptiveQuickStakes(balance: number): AdaptiveStakeOption[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', amount: 1_000 },
      { label: '10K', amount: 10_000 },
      { label: '50K', amount: 50_000 },
      { label: '100K', amount: 100_000 },
      { label: '1%', amount: Math.max(1_000, Math.round(balance * 0.01)), isPct: true },
      { label: '5%', amount: Math.max(1_000, Math.round(balance * 0.05)), isPct: true },
    ]
  }
  return [
    { label: '10', amount: 10 },
    { label: '50', amount: 50 },
    { label: '250', amount: 250 },
    { label: '1K', amount: 1_000 },
  ]
}

function getMultTierPalette(mult: number): {
  wingFill: string
  heartStart: string
  heartEnd: string
  rim: string
  text: string
  label: string
} {
  if (mult >= 500) {
    return {
      wingFill: '#fef08a',
      heartStart: '#f472b6',
      heartEnd: '#6366f1',
      rim: '#ffffff',
      text: '#ffffff',
      label: 'SOVEREIGN',
    }
  }
  if (mult >= 100) {
    return {
      wingFill: '#fde047',
      heartStart: '#facc15',
      heartEnd: '#ea580c',
      rim: '#fef9c3',
      text: '#fffbeb',
      label: 'RADIANT',
    }
  }
  if (mult >= 25) {
    return {
      wingFill: '#fda4af',
      heartStart: '#fb7185',
      heartEnd: '#be123c',
      rim: '#ffe4e6',
      text: '#fff1f2',
      label: 'CRIMSON',
    }
  }
  if (mult >= 10) {
    return {
      wingFill: '#6ee7b7',
      heartStart: '#34d399',
      heartEnd: '#047857',
      rim: '#d1fae5',
      text: '#ecfdf5',
      label: 'EMERALD',
    }
  }
  return {
    wingFill: '#93c5fd',
    heartStart: '#38bdf8',
    heartEnd: '#1d4ed8',
    rim: '#e0f2fe',
    text: '#f0f9ff',
    label: 'SAPPHIRE',
  }
}

// ---------------------------------------------------------------------------
// Painted AAA WebP Celestial Jewels + Graceful SVG Fallback
// ---------------------------------------------------------------------------

function CelestialSymbolArt({ id, mult }: { id: SymbolId; mult: number }) {
  const meta = SYMBOL_META[id]
  const assetUrl = meta.assetUrl
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (failedSrc === assetUrl) {
    return <CelestialSymbolSvg id={id} mult={mult} />
  }

  if (id === 'scatter') {
    return (
      <div className="relative flex h-full w-full items-center justify-center">
        <img
          src={assetUrl}
          alt={meta.name}
          draggable={false}
          onError={() => setFailedSrc(assetUrl)}
          className="h-[88%] w-[88%] -translate-y-[5%] select-none object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
        />
        <span className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-amber-300/90 bg-indigo-950/92 px-1.5 py-[1px] text-[7px] font-black uppercase tracking-wider text-amber-200 shadow-[0_2px_8px_rgba(0,0,0,0.85)] sm:px-2 sm:text-[8.5px]">
          SCATTER
        </span>
      </div>
    )
  }

  if (id === 'mult') {
    const pal = getMultTierPalette(mult)
    const sizeClass =
      mult >= 1000
        ? 'text-[9.5px] sm:text-[12.5px]'
        : mult >= 100
          ? 'text-[11px] sm:text-[14.5px]'
          : 'text-[13px] sm:text-[16.5px]'

    return (
      <div className="relative flex h-full w-full items-center justify-center">
        {mult >= 25 && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-1 rounded-full opacity-55 blur-md"
            style={{ backgroundColor: pal.wingFill }}
          />
        )}
        <img
          src={assetUrl}
          alt={mult > 0 ? `${mult}× Winged Heart Multiplier` : meta.name}
          draggable={false}
          onError={() => setFailedSrc(assetUrl)}
          className="relative h-[94%] w-[94%] select-none object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
        />
        <span
          className={`pointer-events-none absolute inset-0 flex items-center justify-center pt-[4%] font-black leading-none tracking-tight tabular-nums ${sizeClass}`}
          style={{
            color: mult >= 100 ? '#fef08a' : '#fffbeb',
            textShadow:
              '0 2px 4px rgba(15,23,42,0.98), 0 0 9px rgba(15,23,42,0.92), -1px -1px 0 rgba(120,53,15,0.95), 1px -1px 0 rgba(120,53,15,0.95), -1px 1px 0 rgba(120,53,15,0.95), 1px 1px 0 rgba(120,53,15,0.95)',
          }}
        >
          {mult > 0 ? `${mult}×` : '×'}
        </span>
      </div>
    )
  }

  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <img
        src={assetUrl}
        alt={meta.name}
        draggable={false}
        onError={() => setFailedSrc(assetUrl)}
        className="h-[92%] w-[92%] select-none object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
      />
    </div>
  )
}

// Bespoke Crisp SVG Celestial Jewels, Relics, Scatter & Winged Heart Bombs (Fallback)
function CelestialSymbolSvg({ id, mult }: { id: SymbolId; mult: number }) {
  switch (id) {
    case 'sun-crown':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(250,204,21,0.5)]">
          <defs>
            <linearGradient id="cp-sun-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="48%" stopColor="#facc15" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
            <radialGradient id="cp-sun-gem" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stopColor="#fda4af" />
              <stop offset="50%" stopColor="#e11d48" />
              <stop offset="100%" stopColor="#881337" />
            </radialGradient>
          </defs>
          {/* Solar Aura Rays */}
          <path
            d="M32 4 L35 14 L45 7 L43 17 L55 15 L48 24 L59 27 L49 32 L15 32 L5 27 L16 24 L9 15 L21 17 L19 7 L29 14 Z"
            fill="#fde047"
            opacity="0.34"
          />
          {/* Ornate Crown Body */}
          <path
            d="M10 47 L14 22 L24 33 L32 14 L40 33 L50 22 L54 47 Z"
            fill="url(#cp-sun-gold)"
            stroke="#fef9c3"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <rect
            x="11"
            y="45"
            width="42"
            height="9"
            rx="4"
            fill="url(#cp-sun-gold)"
            stroke="#fef08a"
            strokeWidth="1.5"
          />
          {/* Crown Tip Pearls */}
          <circle cx="14" cy="20" r="3" fill="#fef9c3" />
          <circle cx="32" cy="11" r="4" fill="#fef9c3" stroke="#f59e0b" strokeWidth="1" />
          <circle cx="50" cy="20" r="3" fill="#fef9c3" />
          {/* Center Ruby Medallion */}
          <path
            d="M32 28 L38 35 L32 42 L26 35 Z"
            fill="url(#cp-sun-gem)"
            stroke="#ffe4e6"
            strokeWidth="1.2"
          />
          <circle cx="21" cy="49.5" r="2.2" fill="#38bdf8" />
          <circle cx="32" cy="49.5" r="2.6" fill="#fb7185" />
          <circle cx="43" cy="49.5" r="2.2" fill="#38bdf8" />
        </svg>
      )

    case 'heart-scepter':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(251,113,133,0.5)]">
          <defs>
            <linearGradient id="cp-scep-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#92400e" />
            </linearGradient>
            <linearGradient id="cp-scep-heart" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fecdd3" />
              <stop offset="45%" stopColor="#f43f5e" />
              <stop offset="100%" stopColor="#9f1239" />
            </linearGradient>
          </defs>
          {/* Angelic Mini Wings */}
          <path
            d="M23 26 C11 16 6 22 9 30 C12 34 19 34 24 31 Z"
            fill="#fef3c7"
            stroke="#f59e0b"
            strokeWidth="1.3"
          />
          <path
            d="M41 26 C53 16 58 22 55 30 C52 34 45 34 40 31 Z"
            fill="#fef3c7"
            stroke="#f59e0b"
            strokeWidth="1.3"
          />
          {/* Scepter Shaft */}
          <rect
            x="29.5"
            y="34"
            width="5"
            height="24"
            rx="2.5"
            fill="url(#cp-scep-gold)"
            stroke="#fef9c3"
            strokeWidth="1"
          />
          <circle cx="32" cy="57" r="4" fill="url(#cp-scep-gold)" stroke="#fef9c3" strokeWidth="1" />
          {/* Golden Heart Crest Rim */}
          <path
            d="M32 39 C20 31 15 22 20 15 C24 10 30 13 32 18 C34 13 40 10 44 15 C49 22 44 31 32 39 Z"
            fill="url(#cp-scep-gold)"
            stroke="#fef9c3"
            strokeWidth="1.4"
          />
          {/* Inner Glowing Heart Crystal */}
          <path
            d="M32 35 C23 29 19 22 23 17 C26 14 30 16 32 20 C34 16 38 14 41 17 C45 22 41 29 32 35 Z"
            fill="url(#cp-scep-heart)"
          />
          <ellipse cx="26.5" cy="20" rx="2.6" ry="1.6" transform="rotate(-28 26.5 20)" fill="#ffffff" opacity="0.7" />
        </svg>
      )

    case 'crescent-brooch':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(56,189,248,0.5)]">
          <defs>
            <linearGradient id="cp-brooch-blue" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#bae6fd" />
              <stop offset="50%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#1e1b4b" />
            </linearGradient>
            <linearGradient id="cp-brooch-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="55%" stopColor="#eab308" />
              <stop offset="100%" stopColor="#a16207" />
            </linearGradient>
          </defs>
          <circle cx="32" cy="33" r="22" fill="url(#cp-brooch-blue)" stroke="url(#cp-brooch-gold)" strokeWidth="4" />
          {/* Golden Crescent */}
          <path
            d="M35 15 A17 17 0 1 0 47 44 A13 13 0 1 1 35 15 Z"
            fill="url(#cp-brooch-gold)"
            stroke="#fef9c3"
            strokeWidth="1"
          />
          {/* Embedded Star Jewel */}
          <path
            d="M38 22 L40.5 28.5 L47 31 L40.5 33.5 L38 40 L35.5 33.5 L29 31 L35.5 28.5 Z"
            fill="#e0f2fe"
            stroke="#ffffff"
            strokeWidth="0.9"
          />
          <circle cx="32" cy="11" r="3.2" fill="#fef08a" stroke="#b45309" strokeWidth="1" />
        </svg>
      )

    case 'star-chalice':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(192,132,252,0.5)]">
          <defs>
            <linearGradient id="cp-chal-purp" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f3e8ff" />
              <stop offset="45%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#581c87" />
            </linearGradient>
            <linearGradient id="cp-chal-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="60%" stopColor="#d97706" />
              <stop offset="100%" stopColor="#78350f" />
            </linearGradient>
          </defs>
          {/* Floating Starlight Above Goblet */}
          <path
            d="M32 5 L34.2 11.2 L40.5 13.5 L34.2 15.8 L32 22 L29.8 15.8 L23.5 13.5 L29.8 11.2 Z"
            fill="#fef08a"
          />
          {/* Chalice Cup */}
          <path
            d="M17 20 H47 L43 37 C41 42 36 44 32 44 C28 44 23 42 21 37 Z"
            fill="url(#cp-chal-purp)"
            stroke="url(#cp-chal-gold)"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          {/* Stem & Pedestal */}
          <rect x="29" y="43" width="6" height="10" fill="url(#cp-chal-gold)" />
          <path d="M20 55 H44 L41 51 H23 Z" fill="url(#cp-chal-gold)" stroke="#fef9c3" strokeWidth="1.2" />
          {/* Rim Highlight & Jewel */}
          <ellipse cx="32" cy="20" rx="15" ry="3.2" fill="#e9d5ff" stroke="#fde047" strokeWidth="1.5" />
          <circle cx="32" cy="32" r="4.2" fill="#fef08a" stroke="#7e22ce" strokeWidth="1.2" />
        </svg>
      )

    case 'ruby-heart':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_6px_rgba(239,68,68,0.45)]">
          <defs>
            <linearGradient id="cp-ruby" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fecaca" />
              <stop offset="42%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#991b1b" />
            </linearGradient>
          </defs>
          <path
            d="M32 54 C14 42 8 30 13 19 C17 11 26 11 32 19 C38 11 47 11 51 19 C56 30 50 42 32 54 Z"
            fill="url(#cp-ruby)"
            stroke="#fecdd3"
            strokeWidth="2"
          />
          {/* Faceted Crystal Lines */}
          <path d="M32 24 L21 24 L17 31 L32 47 L47 31 L43 24 Z" fill="rgba(255,255,255,0.22)" />
          <path d="M22 20 L27 25 L20 29 Z" fill="#ffffff" opacity="0.58" />
        </svg>
      )

    case 'sapphire-star':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_6px_rgba(59,130,246,0.48)]">
          <defs>
            <linearGradient id="cp-sapph" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#dbeafe" />
              <stop offset="45%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#1e3a8a" />
            </linearGradient>
          </defs>
          <polygon
            points="32,7 39,23 56,24 43,35 47,52 32,43 17,52 21,35 8,24 25,23"
            fill="url(#cp-sapph)"
            stroke="#bfdbfe"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <polygon
            points="32,16 36,26 46,27 38,34 40,44 32,38 24,44 26,34 18,27 28,26"
            fill="rgba(255,255,255,0.25)"
          />
          <circle cx="32" cy="31" r="4" fill="#eff6ff" opacity="0.7" />
        </svg>
      )

    case 'emerald-diamond':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_6px_rgba(16,185,129,0.48)]">
          <defs>
            <linearGradient id="cp-emrld" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#d1fae5" />
              <stop offset="45%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#064e3b" />
            </linearGradient>
          </defs>
          <polygon
            points="32,7 53,32 32,57 11,32"
            fill="url(#cp-emrld)"
            stroke="#a7f3d0"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <polygon points="32,16 44,32 32,48 20,32" fill="rgba(255,255,255,0.22)" />
          <polygon points="32,7 44,32 32,16" fill="#ffffff" opacity="0.45" />
        </svg>
      )

    case 'amethyst-moon':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_6px_rgba(168,85,247,0.48)]">
          <defs>
            <linearGradient id="cp-ameth" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f3e8ff" />
              <stop offset="48%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#4c1d95" />
            </linearGradient>
          </defs>
          <path
            d="M42 10 A22 22 0 1 0 51 47 A16 16 0 1 1 42 10 Z"
            fill="url(#cp-ameth)"
            stroke="#e9d5ff"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M44 21 L46 26 L51 28 L46 30 L44 35 L42 30 L37 28 L42 26 Z" fill="#fef08a" />
        </svg>
      )

    case 'topaz-tear':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_6px_rgba(245,158,11,0.45)]">
          <defs>
            <linearGradient id="cp-topaz" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="48%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#92400e" />
            </linearGradient>
          </defs>
          <path
            d="M32 7 C32 7 50 28 50 40 C50 50 42 57 32 57 C22 57 14 50 14 40 C14 28 32 7 32 7 Z"
            fill="url(#cp-topaz)"
            stroke="#fef08a"
            strokeWidth="2"
          />
          <path d="M32 16 L41 38 L32 49 L23 38 Z" fill="rgba(255,255,255,0.25)" />
          <ellipse cx="26" cy="34" rx="3" ry="6" transform="rotate(14 26 34)" fill="#ffffff" opacity="0.52" />
        </svg>
      )

    case 'scatter':
      return (
        <div className="relative flex h-full w-full items-center justify-center">
          <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_0_12px_rgba(254,240,138,0.8)]">
            <defs>
              <radialGradient id="cp-scat-bg" cx="50%" cy="40%" r="55%">
                <stop offset="0%" stopColor="#fef9c3" />
                <stop offset="50%" stopColor="#f472b6" />
                <stop offset="100%" stopColor="#312e81" />
              </radialGradient>
              <linearGradient id="cp-scat-ring" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fef08a" />
                <stop offset="50%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#fef08a" />
              </linearGradient>
            </defs>
            {/* Fairy Crest Wings */}
            <path d="M12 31 C2 19 4 11 16 17 L20 26 Z" fill="#fda4af" stroke="#fef08a" strokeWidth="1.2" />
            <path d="M52 31 C62 19 60 11 48 17 L44 26 Z" fill="#fda4af" stroke="#fef08a" strokeWidth="1.2" />
            <circle cx="32" cy="31" r="21" fill="url(#cp-scat-bg)" stroke="url(#cp-scat-ring)" strokeWidth="3.2" />
            {/* Crowned Starlight Crest */}
            <path d="M22 25 L26 17 L32 23 L38 17 L42 25 Z" fill="#fef08a" stroke="#b45309" strokeWidth="1" />
            <path
              d="M32 24 L35 31 L42 33 L35 36 L32 43 L29 36 L22 33 L29 31 Z"
              fill="#ffffff"
              stroke="#fde047"
              strokeWidth="1"
            />
            <rect x="8" y="45" width="48" height="13" rx="6.5" fill="#1e1b4b" stroke="#fde047" strokeWidth="1.5" />
            <text
              x="32"
              y="54.2"
              textAnchor="middle"
              fill="#fef08a"
              fontSize="8.2"
              fontWeight="900"
              letterSpacing="0.8"
            >
              SCATTER
            </text>
          </svg>
        </div>
      )

    case 'mult': {
      const pal = getMultTierPalette(mult)
      return (
        <div className="relative flex h-full w-full items-center justify-center">
          <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_0_12px_rgba(250,204,21,0.75)]">
            <defs>
              <linearGradient id={`cp-mh-${mult}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={pal.heartStart} />
                <stop offset="100%" stopColor={pal.heartEnd} />
              </linearGradient>
            </defs>
            {/* Feathered Golden/Crystal Wings */}
            <path
              d="M17 31 C3 22 2 14 13 17 C16 18 19 22 21 26 Z"
              fill={pal.wingFill}
              stroke="#ffffff"
              strokeWidth="1.1"
            />
            <path
              d="M47 31 C61 22 62 14 51 17 C48 18 45 22 43 26 Z"
              fill={pal.wingFill}
              stroke="#ffffff"
              strokeWidth="1.1"
            />
            {/* Winged Heart Orb */}
            <path
              d="M32 54 C16 43 11 32 15 22 C19 14 27 14 32 21 C37 14 45 14 49 22 C53 32 48 43 32 54 Z"
              fill={`url(#cp-mh-${mult})`}
              stroke={pal.rim}
              strokeWidth="2.2"
            />
            <ellipse cx="24" cy="24" rx="4" ry="2.2" transform="rotate(-30 24 24)" fill="#ffffff" opacity="0.55" />
            <text
              x="32"
              y="37"
              textAnchor="middle"
              fill={pal.text}
              fontSize={mult >= 1000 ? '11.5' : mult >= 100 ? '13.5' : '15.5'}
              fontWeight="900"
              style={{ paintOrder: 'stroke', stroke: 'rgba(15,23,42,0.85)', strokeWidth: 3 }}
            >
              {mult}×
            </text>
          </svg>
        </div>
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Main Component: CelestialPrincessGame
// ---------------------------------------------------------------------------

export function CelestialPrincessGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const toggleTurboMode = useWalletStore((s) => s.toggleTurboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const [stake, setStake] = useState<number>(() => (balance >= 1_000_000 ? 10_000 : 10))
  const [anteBet, setAnteBet] = useState(false)
  const [autoPreset, setAutoPreset] = useState<AutoSpinPreset>(0)
  const [autoRemaining, setAutoRemaining] = useState<number>(0)
  const [paytableOpen, setPaytableOpen] = useState(false)
  const [featureBuyOpen, setFeatureBuyOpen] = useState(false)

  // Live Grid & Cascade State
  const [grid, setGrid] = useState<GridCell[][]>(() => buildOpeningDisplayGrid())
  const [winningCoords, setWinningCoords] = useState<Set<string>>(() => new Set())
  const [shatteringCoords, setShatteringCoords] = useState<Set<string>>(() => new Set())
  const [spinning, setSpinning] = useState(false)
  const [tumbleStep, setTumbleStep] = useState(0)
  const [cascadeBaseGc, setCascadeBaseGc] = useState(0)
  const [activeOrbMult, setActiveOrbMult] = useState(0)
  const [totalMultOrbPulse, setTotalMultOrbPulse] = useState(0)
  const [flyingBeams, setFlyingBeams] = useState<FlyingBeam[]>([])
  const [tumbleFeed, setTumbleFeed] = useState<TumbleFeedItem[]>([])
  const [lastReturnGc, setLastReturnGc] = useState<number>(0)
  const [lastReturnMult, setLastReturnMult] = useState<number>(0)

  // Free Spins State
  const [fsActive, setFsActive] = useState(false)
  const [fsSpinsLeft, setFsSpinsLeft] = useState(0)
  const [fsSpinsPlayed, setFsSpinsPlayed] = useState(0)
  const [fsGlobalMult, setFsGlobalMult] = useState(0)
  const [fsTotalWonGc, setFsTotalWonGc] = useState(0)
  const [fsBanner, setFsBanner] = useState<{
    title: string
    subtitle: string
    accent: string
  } | null>(null)

  // Live WebGL Live2D Anime Princess State (Single active WebGL rig per lg breakpoint)
  const [isDesktopStage, setIsDesktopStage] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(min-width: 1024px)').matches
    }
    return window.innerWidth >= 1024
  })
  const [princessMood, setPrincessMood] = useState<PrincessMood>('idle')
  const [princessCallout, setPrincessCallout] = useState('May Starlight Bless Your Spins!')
  const [wandWaveKey, setWandWaveKey] = useState(0)
  const [hypePulseSeq, setHypePulseSeq] = useState(0)
  const [hypeToast, setHypeToast] = useState<string | null>(null)
  const [princessAttackActive, setPrincessAttackActive] = useState(false)
  const [bombDetonatedPulse, setBombDetonatedPulse] = useState(false)
  const [mascotLook, setMascotLook] = useState<{ x: number; y: number }>({ x: -0.24, y: 0.04 })

  // Workspace Results, Anime Cut-In & BigWinOverlay
  const [cutInPayload, setCutInPayload] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    key: string
    hitContext?: string
    hitSubdetail?: string
    isBonusFinale?: boolean
  } | null>(null)

  const mountedRef = useRef(true)
  const cutInIdRef = useRef(0)
  const timerIdsRef = useRef<number[]>([])
  const autoStopRef = useRef(false)
  const fastForwardRef = useRef(false)
  const boardStageRef = useRef<HTMLDivElement | null>(null)
  const lastLookRef = useRef<{ x: number; y: number }>({ x: -0.24, y: 0.04 })
  const lastPointerTsRef = useRef(0)
  const lookLockUntilRef = useRef(0)
  const hypeTapCountRef = useRef(0)
  const hypeToastTimerRef = useRef<number | null>(null)
  const attackTimerRef = useRef<number | null>(null)
  const bombDetonateTimerRef = useRef<number | null>(null)
  const idleSettleTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    for (const id of timerIdsRef.current) window.clearTimeout(id)
    timerIdsRef.current = []
    if (hypeToastTimerRef.current !== null) {
      window.clearTimeout(hypeToastTimerRef.current)
      hypeToastTimerRef.current = null
    }
    if (attackTimerRef.current !== null) {
      window.clearTimeout(attackTimerRef.current)
      attackTimerRef.current = null
    }
    if (bombDetonateTimerRef.current !== null) {
      window.clearTimeout(bombDetonateTimerRef.current)
      bombDetonateTimerRef.current = null
    }
    if (idleSettleTimerRef.current !== null) {
      window.clearTimeout(idleSettleTimerRef.current)
      idleSettleTimerRef.current = null
    }
    bgmEngine.setTensionDuck(false)
  }, [])

  const triggerCutIn = useCallback(
    (spec: {
      title: string
      subtitle?: string
      badge?: string
      accentHex?: string
      secondaryHex?: string
      durationMs?: number
    }) => {
      cutInIdRef.current += 1
      setCutInPayload({
        id: `cp-${cutInIdRef.current}`,
        title: spec.title,
        subtitle: spec.subtitle,
        badge: spec.badge,
        mascotSrc: PRINCESS_WIN_ART_URL,
        accentHex: spec.accentHex ?? '#fde047',
        secondaryHex: spec.secondaryHex ?? '#be185d',
        durationMs: spec.durationMs ?? 860,
      })
    },
    [],
  )

  const sleep = useCallback((ms: number) => {
    return new Promise<void>((resolve) => {
      const id = window.setTimeout(() => {
        timerIdsRef.current = timerIdsRef.current.filter((t) => t !== id)
        resolve()
      }, Math.max(16, ms))
      timerIdsRef.current.push(id)
    })
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mql = window.matchMedia('(min-width: 1024px)')
    const syncViewport = (event?: MediaQueryListEvent) => {
      setIsDesktopStage(event ? event.matches : mql.matches)
    }
    syncViewport()
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', syncViewport)
      return () => mql.removeEventListener('change', syncViewport)
    }
    mql.addListener(syncViewport)
    return () => mql.removeListener(syncViewport)
  }, [])

  const pushMascotLook = useCallback((rawX: number, rawY: number, lockMs = 0) => {
    const x = Math.round(Math.max(-1, Math.min(1, rawX)) * 40) / 40
    const y = Math.round(Math.max(-1, Math.min(1, rawY)) * 40) / 40
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (lockMs > 0) {
      lookLockUntilRef.current = now + lockMs
    } else if (now < lookLockUntilRef.current) {
      return
    }
    const prev = lastLookRef.current
    if (Math.abs(x - prev.x) < 0.025 && Math.abs(y - prev.y) < 0.025) return
    lastLookRef.current = { x, y }
    setMascotLook({ x, y })
  }, [])

  const aimPrincessAtCell = useCallback(
    (col: number, row: number, lockMs = 950) => {
      const normCol = Math.max(0, Math.min(1, col / Math.max(1, COLS - 1)))
      const normRow = Math.max(0, Math.min(1, row / Math.max(1, ROWS - 1)))
      // 6x5 grid sits to the left of the desktop Princess side-stage
      const lookX = -0.94 + normCol * 0.72
      const lookY = -0.62 + normRow * 1.18
      pushMascotLook(lookX, lookY, lockMs)
    },
    [pushMascotLook],
  )

  const aimPrincessAtNotableCells = useCallback(
    (g: GridCell[][], onlyNew = false): 'mult' | 'scatter' | null => {
      let bestBomb: { col: number; row: number; mult: number } | null = null
      let bestScatter: { col: number; row: number } | null = null
      for (let c = 0; c < COLS; c += 1) {
        for (let r = 0; r < ROWS; r += 1) {
          const cell = g[c]?.[r]
          if (!cell || (onlyNew && !cell.isNew)) continue
          if (cell.id === 'mult') {
            if (!bestBomb || cell.mult > bestBomb.mult) {
              bestBomb = { col: c, row: r, mult: cell.mult }
            }
          } else if (cell.id === 'scatter' && !bestScatter) {
            bestScatter = { col: c, row: r }
          }
        }
      }
      if (bestBomb) {
        aimPrincessAtCell(bestBomb.col, bestBomb.row, 980)
        return 'mult'
      }
      if (bestScatter) {
        aimPrincessAtCell(bestScatter.col, bestScatter.row, 920)
        return 'scatter'
      }
      return null
    },
    [aimPrincessAtCell],
  )

  const triggerPrincessAttack = useCallback((durationMs = 620) => {
    if (attackTimerRef.current !== null) {
      window.clearTimeout(attackTimerRef.current)
    }
    setPrincessAttackActive(true)
    attackTimerRef.current = window.setTimeout(() => {
      attackTimerRef.current = null
      if (mountedRef.current) setPrincessAttackActive(false)
    }, Math.max(180, durationMs))
  }, [])

  const triggerBombDetonated = useCallback((durationMs = 880) => {
    if (bombDetonateTimerRef.current !== null) {
      window.clearTimeout(bombDetonateTimerRef.current)
    }
    setBombDetonatedPulse(true)
    bombDetonateTimerRef.current = window.setTimeout(() => {
      bombDetonateTimerRef.current = null
      if (mountedRef.current) setBombDetonatedPulse(false)
    }, Math.max(240, durationMs))
  }, [])

  const schedulePrincessIdleSettle = useCallback((delayMs = 2200) => {
    if (idleSettleTimerRef.current !== null) {
      window.clearTimeout(idleSettleTimerRef.current)
    }
    idleSettleTimerRef.current = window.setTimeout(() => {
      idleSettleTimerRef.current = null
      if (mountedRef.current) setPrincessMood('idle')
    }, delayMs)
  }, [])

  const handleBoardPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (reducedMotion) return
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (now - lastPointerTsRef.current < 28) return
      lastPointerTsRef.current = now
      const stage = boardStageRef.current
      if (!stage) return
      const rect = stage.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const normX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      const normY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
      const lookX = -0.94 + normX * 0.78
      const lookY = -0.68 + normY * 1.32
      pushMascotLook(lookX, lookY)
    },
    [pushMascotLook, reducedMotion],
  )

  const handleBoardPointerLeave = useCallback(() => {
    pushMascotLook(-0.24, 0.04)
  }, [pushMascotLook])

  const handlePrincessHypeTap = useCallback(() => {
    const idx = hypeTapCountRef.current
    hypeTapCountRef.current += 1
    const line = PRINCESS_HYPE_CALLOUTS[idx % PRINCESS_HYPE_CALLOUTS.length]
    setHypePulseSeq((seq) => seq + 1)
    setPrincessCallout(line)
    setHypeToast('★ STARLIGHT HYPE! ★')
    playSound('slotOrbFly', {
      step: idx % 5,
      rate: pentatonicRateForStep(idx % 5),
      volumeScale: 0.62,
    })
    if (hypeToastTimerRef.current !== null) {
      window.clearTimeout(hypeToastTimerRef.current)
    }
    hypeToastTimerRef.current = window.setTimeout(() => {
      hypeToastTimerRef.current = null
      if (mountedRef.current) setHypeToast(null)
    }, 1500)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      autoStopRef.current = true
      clearTimers()
    }
  }, [clearTimers])

  // Keep stake reasonable when jumping into high-roller balance tier
  useEffect(() => {
    if (balance >= 1_000_000 && stake < 1_000) {
      setStake(10_000)
    } else if (balance < 1_000_000 && stake > balance && balance >= 10) {
      setStake(Math.max(10, Math.floor(balance / 10)))
    }
  }, [balance, stake])

  const effectiveSpinCost = useMemo(
    () => round2(anteBet ? stake * ANTE_COST_MULT : stake),
    [anteBet, stake],
  )
  const anteSpinCost = useMemo(() => round2(stake * ANTE_COST_MULT), [stake])
  const featureBuyCost = useMemo(() => round2(stake * FEATURE_BUY_MULT), [stake])
  const superFeatureBuyCost = useMemo(() => round2(stake * SUPER_FEATURE_BUY_MULT), [stake])

  useEffect(() => {
    if (!featureBuyOpen && !paytableOpen) return undefined
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFeatureBuyOpen(false)
        setPaytableOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [featureBuyOpen, paytableOpen])

  // ---------------------------------------------------------------------------
  // Animate a single planned spin (base or Free Spins)
  // ---------------------------------------------------------------------------
  const animateSpinPlan = useCallback(
    async (plan: SpinPlan, baseStake: number, isFs: boolean) => {
      const fast = turboMode || fastForwardRef.current || reducedMotion
      const dropDelay = fast ? 140 : 320
      const highlightDelay = fast ? 180 : 480
      const shatterDelay = fast ? 120 : 280
      const beamDelay = fast ? 240 : 620

      setWinningCoords(new Set())
      setShatteringCoords(new Set())
      setFlyingBeams([])
      setTumbleStep(0)
      setCascadeBaseGc(0)
      setActiveOrbMult(isFs ? Math.max(0, plan.nextGlobalMult - plan.orbSum) : 0)

      setGrid(plan.initialGrid)
      playSound('slotStop')
      const initialNotable = aimPrincessAtNotableCells(plan.initialGrid, false)
      if (initialNotable === 'mult') {
        triggerPrincessAttack(fast ? 300 : 560)
      }
      const countScattersIn = (g: GridCell[][]) => {
        let sc = 0
        for (let c = 0; c < COLS; c += 1) {
          for (let r = 0; r < ROWS; r += 1) {
            if (g[c]?.[r]?.id === 'scatter') sc += 1
          }
        }
        return sc
      }
      const teaseTarget = isFs ? 3 : 4
      let teaseChimePlayed = false
      const initScatters = countScattersIn(plan.initialGrid)
      if (initScatters >= 2 && initScatters < teaseTarget) {
        const isHot = initScatters === teaseTarget - 1
        playSound('tick', { rate: isHot ? 1.42 : 1.2, volumeScale: 0.46 })
        if (isHot) {
          teaseChimePlayed = true
          playSound('slotAnticipation', { volumeScale: 0.55 })
          triggerHaptic('teasePulse')
          bgmEngine.setTensionDuck(true)
          pushStreamEvent({ kind: 'tease', game: GAME_SLUG })
          setPrincessCallout(
            isFs
              ? '2/3 Scatters — One More for +5 Spins!'
              : '3/4 Scatters — One More for Free Spins!',
          )
        }
      }
      await sleep(dropDelay)
      if (!mountedRef.current) return

      let runningBaseGc = 0
      for (let sIdx = 0; sIdx < plan.steps.length; sIdx += 1) {
        const step = plan.steps[sIdx]
        const tumbleNum = sIdx + 1
        setTumbleStep(tumbleNum)
        setWinningCoords(step.winningCoords)
        playSound('slotWinLine', {
          step: sIdx,
          rate: pentatonicRateForStep(sIdx),
          volumeScale: Math.min(1.25, 0.92 + sIdx * 0.06),
        })
        if (tumbleNum >= 2) {
          playSound('slotMeterCharge', {
            step: sIdx + 1,
            rate: pentatonicRateForStep(sIdx + 1),
            volumeScale: Math.min(0.75, 0.42 + sIdx * 0.06),
          })
        }

        const stepGc = round2(step.stepBaseMult * baseStake)
        runningBaseGc = round2(runningBaseGc + stepGc)
        setCascadeBaseGc(runningBaseGc)

        if (tumbleNum >= 2) {
          setPrincessMood('win')
          if (tumbleNum === 4) {
            setWandWaveKey((k) => k + 1)
            triggerPrincessAttack(fast ? 280 : 520)
            triggerCutIn({
              title: 'STARLIGHT SURGE!',
              subtitle: `TUMBLE CHAIN ×${tumbleNum} · CELESTIAL CASCADE`,
              badge: 'SURGE OVERDRIVE',
              accentHex: '#f472b6',
              secondaryHex: '#4f46e5',
              durationMs: fast ? 520 : 800,
            })
          }
          setPrincessCallout(
            tumbleNum >= 4
              ? `Tumble Chain ×${tumbleNum}! Starlight Surge!`
              : `Tumble Chain ×${tumbleNum}!`,
          )
        }

        const newFeedItems: TumbleFeedItem[] = step.lines.map((ln, lIdx) => ({
          key: `${plan.receipt.nonce}-${tumbleNum}-${ln.id}-${lIdx}`,
          tumbleIndex: tumbleNum,
          symbolId: ln.id,
          count: ln.count,
          amountGc: ln.gcBase,
        }))
        setTumbleFeed((prev) => [...newFeedItems, ...prev].slice(0, 8))

        await sleep(highlightDelay)
        if (!mountedRef.current) return

        // Shatter winning symbols with ascending crystal pitch cadence
        setShatteringCoords(step.winningCoords)
        playSound('slotCascade', {
          step: sIdx + 1,
          rate: pentatonicRateForStep(sIdx + 1),
          volumeScale: Math.min(1.25, 0.95 + sIdx * 0.05),
        })
        triggerHaptic('cascade')
        if (tumbleNum >= 2) {
          playSound('slotSpotDouble', {
            step: sIdx + 2,
            rate: pentatonicRateForStep(sIdx + 2),
            volumeScale: 0.45,
          })
        }
        await sleep(shatterDelay)
        if (!mountedRef.current) return

        // Drop new symbols in
        setWinningCoords(new Set())
        setShatteringCoords(new Set())
        setGrid(step.gridAfter)
        playSound('slotStop', {
          step: sIdx,
          rate: Math.min(1.65, 1 + sIdx * 0.07),
          volumeScale: 0.72,
        })
        const afterNotable = aimPrincessAtNotableCells(step.gridAfter, true)
        if (afterNotable === 'mult') {
          triggerPrincessAttack(fast ? 280 : 520)
        }
        const afterScatters = countScattersIn(step.gridAfter)
        if (afterScatters >= 2 && afterScatters < teaseTarget) {
          const isHot = afterScatters === teaseTarget - 1
          playSound('tick', {
            rate: Math.min(1.55, isHot ? 1.44 + sIdx * 0.03 : 1.22 + sIdx * 0.04),
            volumeScale: 0.48,
          })
          if (isHot && !teaseChimePlayed) {
            teaseChimePlayed = true
            playSound('slotAnticipation', { volumeScale: 0.55 })
            triggerHaptic('teasePulse')
            bgmEngine.setTensionDuck(true)
            pushStreamEvent({ kind: 'tease', game: GAME_SLUG })
            setPrincessCallout(
              isFs
                ? '2/3 Scatters — One More for +5 Spins!'
                : '3/4 Scatters — One More for Free Spins!',
            )
          }
        }
        await sleep(dropDelay)
        if (!mountedRef.current) return
      }

      // Apply Winged Heart Multiplier Bombs beaming up to TOTAL MULTIPLIER orb!
      if (plan.totalBaseMult > 0 && plan.orbCells.length > 0) {
        setPrincessMood('wand')
        setWandWaveKey((k) => k + 1)
        triggerPrincessAttack(beamDelay)
        const topOrb = plan.orbCells.reduce(
          (best, cur) => (cur.mult > best.mult ? cur : best),
          plan.orbCells[0],
        )
        aimPrincessAtCell(topOrb.col, topOrb.row, Math.round(beamDelay * 0.55))
        const badgeGlanceId = window.setTimeout(() => {
          if (mountedRef.current) pushMascotLook(-0.56, -0.82, 820)
        }, Math.round(beamDelay * 0.46))
        timerIdsRef.current.push(badgeGlanceId)

        const maxOrb = Math.max(...plan.orbCells.map((o) => o.mult))
        setPrincessCallout(
          maxOrb >= 500
            ? `${maxOrb}× CELESTIAL MIRACLE!!`
            : maxOrb >= 50
              ? `Radiant Heart +${plan.orbSum}×!`
              : 'Starlight Multiplier!',
        )

        setFlyingBeams(
          plan.orbCells.map((o) => ({
            id: `beam-${plan.receipt.nonce}-${o.uid}`,
            col: o.col,
            row: o.row,
            mult: o.mult,
          })),
        )
        plan.orbCells.forEach((_orb, idx) => {
          const timerId = window.setTimeout(() => {
            if (!mountedRef.current) return
            playSound('slotOrbFly', {
              step: idx,
              rate: pentatonicRateForStep(idx + 1),
              volumeScale: 0.95,
            })
          }, idx * (fast ? 35 : 75))
          timerIdsRef.current.push(timerId)
        })
        if (maxOrb >= 25) {
          playSound('slotThunder')
          triggerHaptic('bigWin')
          triggerCutIn({
            title: maxOrb >= 100 ? `${maxOrb}× STARLIGHT SURGE!` : 'RADIANT HEART SURGE!',
            subtitle: `WINGED HEART MULTIPLIER +${plan.orbSum}×`,
            badge: `${maxOrb}× HEART`,
            accentHex: '#fde047',
            secondaryHex: '#db2777',
            durationMs: fast ? 540 : 820,
          })
        }
        setActiveOrbMult(isFs ? plan.nextGlobalMult : plan.orbSum)
        setTotalMultOrbPulse((p) => p + 1)

        await sleep(beamDelay)
        if (!mountedRef.current) return
        setFlyingBeams([])
        triggerBombDetonated(fast ? 480 : 900)
      } else if (isFs && plan.totalBaseMult > 0 && plan.nextGlobalMult > 0) {
        setActiveOrbMult(plan.nextGlobalMult)
        setTotalMultOrbPulse((p) => p + 1)
        triggerBombDetonated(fast ? 420 : 760)
      }

      if (teaseChimePlayed) {
        bgmEngine.setTensionDuck(false)
      }

      if (plan.scatterCount >= 4 && !isFs) {
        playSound('slotScatter')
        triggerHaptic('scatter')
      } else if (plan.scatterCount >= 3 && isFs) {
        playSound('slotScatter')
        triggerHaptic('scatter')
      }
    },
    [
      aimPrincessAtCell,
      aimPrincessAtNotableCells,
      pushMascotLook,
      reducedMotion,
      sleep,
      triggerBombDetonated,
      triggerCutIn,
      triggerPrincessAttack,
      turboMode,
    ],
  )

  // ---------------------------------------------------------------------------
  // Full Celestial Free Spins Sequence (15 Spins, Sticky Global Mult, Retrigger +5)
  // ---------------------------------------------------------------------------
  const runCelestialFreeSpins = useCallback(
    async (params: {
      baseStake: number
      totalEntryCost: number
      triggerWinGc: number
      entryReceipt: FairnessReceipt
      fromBuy: boolean
      initialGlobalMult?: number
    }) => {
      const {
        baseStake,
        totalEntryCost,
        triggerWinGc,
        entryReceipt,
        fromBuy,
        initialGlobalMult = 0,
      } = params
      fastForwardRef.current = false
      setFsActive(true)
      setFsSpinsLeft(FREE_SPINS_START)
      setFsSpinsPlayed(0)
      setFsGlobalMult(initialGlobalMult)
      setFsTotalWonGc(triggerWinGc)
      setPrincessMood('bonus')
      setPrincessCallout(
        initialGlobalMult > 0
          ? `Sovereign Free Spins · ${initialGlobalMult}× Start!`
          : 'Celestial Free Spins!',
      )
      setFsBanner({
        title: initialGlobalMult > 0 ? 'SOVEREIGN STARLIGHT FREE SPINS' : 'CELESTIAL FREE SPINS',
        subtitle:
          initialGlobalMult > 0
            ? `15 Free Spins Starting at ${initialGlobalMult}× Sticky Global Multiplier!`
            : `15 Free Spins · Every Winning Heart Adds to Sticky Global Multiplier!`,
        accent: '#fde047',
      })
      playSound('slotBonusIntro')
      triggerHaptic('bigWin')
      triggerCutIn({
        title: initialGlobalMult > 0 ? 'SOVEREIGN FREE SPINS!' : 'CELESTIAL FREE SPINS!',
        subtitle:
          initialGlobalMult > 0
            ? `15 SPINS · ${initialGlobalMult}× STICKY MULTIPLIER START`
            : '15 FREE SPINS · STICKY GLOBAL MULTIPLIER',
        badge: 'BONUS TRIGGER',
        accentHex: '#fde047',
        secondaryHex: '#db2777',
        durationMs: turboMode ? 600 : 920,
      })
      confetti({ particleCount: 75, spread: 70, origin: { y: 0.55 } })

      await sleep(turboMode ? 750 : 1650)
      if (!mountedRef.current) return
      setFsBanner(null)

      let spinsLeft = FREE_SPINS_START
      let played = 0
      let stickyGlobal = initialGlobalMult
      const maxCapGc = round2(MAX_WIN_MULT * baseStake)
      let cumulativeGc = Math.min(maxCapGc, round2(triggerWinGc))

      while (spinsLeft > 0 && played < MAX_FS_SPINS_PLAYED && cumulativeGc < maxCapGc && mountedRef.current) {
        spinsLeft -= 1
        played += 1
        setFsSpinsLeft(spinsLeft)
        setFsSpinsPlayed(played)

        const plan = planCelestialSpin({
          isFs: true,
          ante: false,
          globalMult: stickyGlobal,
          baseStake,
          oddsMode: oddsModeStore.getState().mode,
        })

        await animateSpinPlan(plan, baseStake, true)
        if (!mountedRef.current) return

        stickyGlobal = plan.nextGlobalMult
        setFsGlobalMult(stickyGlobal)

        const spinWinGc = round2(plan.finalWinMult * baseStake)
        cumulativeGc = Math.min(maxCapGc, round2(cumulativeGc + spinWinGc))
        setFsTotalWonGc(cumulativeGc)

        if (spinWinGc > 0) {
          setLastReturnGc(spinWinGc)
          setLastReturnMult(plan.finalWinMult)
          if (plan.finalWinMult >= 25) {
            playSound('slotCoinShower')
            triggerHaptic('bigWin')
            pushStreamEvent({ kind: 'bigwin', game: GAME_SLUG, mult: plan.finalWinMult, amount: spinWinGc, stake: baseStake })
            triggerCutIn({
              title: plan.finalWinMult >= 100 ? 'CELESTIAL MIRACLE!' : 'STARLIGHT MEGA HIT!',
              subtitle: `${plan.finalWinMult.toFixed(1)}× · +${formatCompactGc(spinWinGc)}`,
              badge: `${plan.finalWinMult.toFixed(1)}× HIT`,
              accentHex: '#fde047',
              secondaryHex: '#ec4899',
              durationMs: fastForwardRef.current || turboMode ? 520 : 840,
            })
          } else {
            playSound('win')
            triggerHaptic('win')
          }
        }

        // Retrigger +5 Spins on 3+ Scatters!
        if (plan.scatterCount >= 3 && played + spinsLeft < MAX_FS_SPINS_PLAYED) {
          spinsLeft += FREE_SPINS_RETRIGGER
          setFsSpinsLeft(spinsLeft)
          setPrincessMood('bonus')
          setPrincessCallout('Starlight Retrigger +5 Spins!')
          setFsBanner({
            title: '+5 EXTRA FREE SPINS!',
            subtitle: `${plan.scatterCount} Princess Scatters Landed`,
            accent: '#f472b6',
          })
          playSound('slotBonusIntro')
          triggerHaptic('scatter')
          triggerCutIn({
            title: '+5 EXTRA FREE SPINS!',
            subtitle: `${plan.scatterCount} PRINCESS SCATTERS RETRIGGER`,
            badge: 'RETRIGGER',
            accentHex: '#f472b6',
            secondaryHex: '#7c3aed',
            durationMs: fastForwardRef.current || turboMode ? 500 : 800,
          })
          await sleep(fastForwardRef.current || turboMode ? 450 : 1100)
          if (!mountedRef.current) return
          setFsBanner(null)
        }

        if (cumulativeGc >= maxCapGc) break
        await sleep(fastForwardRef.current || turboMode ? 120 : 340)
      }

      if (!mountedRef.current) return

      const finalTotalMult = baseStake > 0 ? round2(cumulativeGc / baseStake) : 0
      const roiMult = totalEntryCost > 0 ? round2(cumulativeGc / totalEntryCost) : 0

      walletStore.getState().creditReturn(cumulativeGc, GAME_SLUG, {
        mode: fromBuy ? 'feature-buy' : 'free-spins',
        freeSpinsPlayed: played,
        stickyGlobalMult: stickyGlobal,
        multiplier: roiMult,
        nonce: entryReceipt.nonce,
      })

      setLastReturnGc(cumulativeGc)
      setLastReturnMult(finalTotalMult)
      setResults((prev) =>
        [
          {
            id: `cp-fs-${Date.now().toString(36)}-${entryReceipt.nonce}`,
            game: GAME_SLUG,
            stake: totalEntryCost,
            payout: cumulativeGc,
            net: round2(cumulativeGc - totalEntryCost),
            multiplier: roiMult,
            won: cumulativeGc >= totalEntryCost,
            nonce: entryReceipt.nonce,
            roll: entryReceipt.roll,
            fairness: entryReceipt,
            createdAt: Date.now(),
            meta: { freeSpinsPlayed: played, stickyGlobalMult: stickyGlobal },
          },
          ...prev,
        ].slice(0, 20),
      )

      setPrincessMood('jackpot')
      setPrincessCallout(`Celestial Bonus Complete: ${formatCompactGc(cumulativeGc)}!`)
      setFsBanner({
        title: `BONUS RETURN · ${formatCompactGc(cumulativeGc)}`,
        subtitle: `${played} Celestial Spins · Final Global Multiplier ${Math.max(1, stickyGlobal)}× (${finalTotalMult.toFixed(1)}× Stake)`,
        accent: '#fde047',
      })

      if (finalTotalMult >= 25) {
        playSound('slotJackpot')
        triggerHaptic('bigWin')
        pushStreamEvent({ kind: 'bigwin', game: GAME_SLUG, mult: finalTotalMult, amount: cumulativeGc, stake: baseStake })
        triggerCutIn({
          title: finalTotalMult >= 100 ? 'CELESTIAL MIRACLE!' : 'BONUS MEGA FINALE!',
          subtitle: `${finalTotalMult.toFixed(1)}× · +${formatCompactGc(cumulativeGc)}`,
          badge: `${finalTotalMult.toFixed(1)}× BONUS`,
          accentHex: '#fde047',
          secondaryHex: '#db2777',
          durationMs: 920,
        })
        setBigWin({
          amount: cumulativeGc,
          multiplier: finalTotalMult,
          key: `cp-fs-${entryReceipt.nonce}`,
          hitContext: `STARLIGHT FREE SPINS FINALE · ${finalTotalMult.toFixed(1)}×`,
          hitSubdetail: `${played} Celestial Spins · Sticky Global Multiplier ${Math.max(1, stickyGlobal)}×`,
          isBonusFinale: true,
        })
        confetti({ particleCount: 120, spread: 85, origin: { y: 0.55 } })
      } else {
        playSound('win')
        triggerHaptic('win')
      }

      bgmEngine.setTensionDuck(false)
      await sleep(turboMode ? 900 : 2100)
      if (!mountedRef.current) return
      setFsBanner(null)
      setFsActive(false)
      setSpinning(false)
      schedulePrincessIdleSettle(1800)
    },
    [animateSpinPlan, schedulePrincessIdleSettle, sleep, triggerCutIn, turboMode],
  )

  // ---------------------------------------------------------------------------
  // Primary Base Spin Handler
  // ---------------------------------------------------------------------------
  const executeSingleSpin = useCallback(async (fromAuto = false, forceAnteOverride?: boolean) => {
    if (spinning || fsActive) return false
    const useAnte = forceAnteOverride ?? anteBet
    const currentBalance = walletStore.getState().balance
    const cost = round2(useAnte ? stake * ANTE_COST_MULT : stake)
    if (cost <= 0 || cost > currentBalance) {
      playSound('lose')
      setPrincessMood('idle')
      setPrincessCallout('Lower your Bet or replenish GC!')
      setAutoRemaining(0)
      return false
    }

    if (!walletStore.getState().placeStake(cost, GAME_SLUG)) {
      playSound('lose')
      return false
    }

    if (idleSettleTimerRef.current !== null) {
      window.clearTimeout(idleSettleTimerRef.current)
      idleSettleTimerRef.current = null
    }
    setSpinning(true)
    if (!fromAuto) setBigWin(null)
    setCutInPayload(null)
    setTumbleFeed([])
    setPrincessMood('spin')
    setPrincessCallout('Twirling the Celestial Reels!')
    bgmEngine.setTensionDuck(false)
    playSound('slotKick')
    triggerHaptic('spinKick')

    const plan = planCelestialSpin({
      isFs: false,
      ante: useAnte,
      globalMult: 0,
      baseStake: stake,
      oddsMode: oddsModeStore.getState().mode,
    })

    await animateSpinPlan(plan, stake, false)
    if (!mountedRef.current) return false

    const baseMaxCapGc = round2(MAX_WIN_MULT * stake)
    const baseReturnGc = Math.min(baseMaxCapGc, round2(plan.finalWinMult * stake))

    // Natural 4+ Princess Scatters → Celestial Free Spins!
    if (plan.scatterCount >= 4) {
      setAutoRemaining(0)
      autoStopRef.current = true
      await runCelestialFreeSpins({
        baseStake: stake,
        totalEntryCost: cost,
        triggerWinGc: baseReturnGc,
        entryReceipt: plan.receipt,
        fromBuy: false,
      })
      return true
    }

    // Settle Base Spin
    const roiMult = cost > 0 ? round2(baseReturnGc / cost) : 0
    walletStore.getState().creditReturn(baseReturnGc, GAME_SLUG, {
      anteBet,
      tumbles: plan.steps.length,
      orbSum: plan.orbSum,
      multiplier: roiMult,
      nonce: plan.receipt.nonce,
    })

    setLastReturnGc(baseReturnGc)
    setLastReturnMult(plan.finalWinMult)
    setResults((prev) =>
      [
        {
          id: `cp-${Date.now().toString(36)}-${plan.receipt.nonce}`,
          game: GAME_SLUG,
          stake: cost,
          payout: baseReturnGc,
          net: round2(baseReturnGc - cost),
          multiplier: roiMult,
          won: baseReturnGc >= cost,
          nonce: plan.receipt.nonce,
          roll: plan.receipt.roll,
          fairness: plan.receipt,
          createdAt: Date.now(),
          meta: { tumbles: plan.steps.length, orbSum: plan.orbSum },
        },
        ...prev,
      ].slice(0, 20),
    )

    if (baseReturnGc > 0) {
      if (plan.finalWinMult >= 15) {
        playSound('bigwin')
        triggerHaptic('bigWin')
        pushStreamEvent({ kind: 'bigwin', game: GAME_SLUG, mult: plan.finalWinMult, amount: baseReturnGc, stake })
        if (plan.finalWinMult >= 25) {
          triggerCutIn({
            title: plan.finalWinMult >= 100 ? 'CELESTIAL MIRACLE!' : 'STARLIGHT MEGA HIT!',
            subtitle: `${plan.finalWinMult.toFixed(1)}× · +${formatCompactGc(baseReturnGc)}`,
            badge: `${plan.finalWinMult.toFixed(1)}× HIT`,
            accentHex: '#fde047',
            secondaryHex: '#db2777',
            durationMs: 880,
          })
        }
        setPrincessMood('jackpot')
        setPrincessCallout(`Radiant Return! ${formatCompactGc(baseReturnGc)}!`)
        setBigWin({
          amount: baseReturnGc,
          multiplier: plan.finalWinMult,
          key: `cp-base-${plan.receipt.nonce}`,
          hitContext: `STARLIGHT CASCADE · ${plan.finalWinMult.toFixed(1)}×`,
          hitSubdetail:
            plan.orbSum > 0
              ? `${plan.steps.length} Cascade${plan.steps.length === 1 ? '' : 's'} · Winged Hearts ×${plan.orbSum}`
              : `${plan.steps.length} Starlight Cascade${plan.steps.length === 1 ? '' : 's'}`,
          isBonusFinale: false,
        })
        confetti({ particleCount: 95, spread: 74, origin: { y: 0.58 } })
      } else {
        playSound('win')
        triggerHaptic('win')
        setPrincessMood('win')
        setPrincessCallout(`Starlight Return +${formatCompactGc(baseReturnGc)}!`)
        schedulePrincessIdleSettle(2100)
      }
    } else {
      setPrincessMood('idle')
      setPrincessCallout('Spin again — Starlight awaits!')
    }

    bgmEngine.setTensionDuck(false)
    setSpinning(false)
    return true
  }, [animateSpinPlan, anteBet, fsActive, runCelestialFreeSpins, schedulePrincessIdleSettle, spinning, stake, triggerCutIn])

  // ---------------------------------------------------------------------------
  // Feature Buy (100× Standard / 250× Super Celestial Free Spins & 1.25× Boost Ante)
  // ---------------------------------------------------------------------------
  const handleActivateBoostAnte = useCallback(() => {
    if (spinning || fsActive) return
    playSound('click')
    setAnteBet(true)
    setFeatureBuyOpen(false)
    autoStopRef.current = false
    void executeSingleSpin(false, true)
  }, [executeSingleSpin, fsActive, spinning])

  const handleFeatureBuy = useCallback(async (tier: 'standard' | 'super' = 'standard') => {
    if (spinning || fsActive) return
    const isSuper = tier === 'super'
    const multCost = isSuper ? SUPER_FEATURE_BUY_MULT : FEATURE_BUY_MULT
    const cost = round2(stake * multCost)
    if (cost <= 0 || cost > walletStore.getState().balance) {
      playSound('lose')
      setPrincessCallout(`Need ${formatCompactGc(cost)} for ${multCost}× Celestial Free Spins!`)
      return
    }
    if (!walletStore.getState().placeStake(cost, GAME_SLUG)) {
      playSound('lose')
      return
    }

    setFeatureBuyOpen(false)
    setAutoRemaining(0)
    autoStopRef.current = true
    setSpinning(true)
    setBigWin(null)
    setTumbleFeed([])
    setPrincessMood('bonus')
    setPrincessCallout(
      isSuper ? 'Summoning 5 Sovereign Scatters!' : 'Summoning 4 Princess Scatters!',
    )
    bgmEngine.setTensionDuck(false)
    playSound('slotKick')
    triggerHaptic('spinKick')

    const triggerPlan = planCelestialSpin({
      isFs: false,
      ante: false,
      globalMult: 0,
      baseStake: stake,
      forceScatters: isSuper ? 5 : 4,
      oddsMode: oddsModeStore.getState().mode,
    })

    await animateSpinPlan(triggerPlan, stake, false)
    if (!mountedRef.current) return

    const triggerWinGc = round2(triggerPlan.finalWinMult * stake)
    await runCelestialFreeSpins({
      baseStake: stake,
      totalEntryCost: cost,
      triggerWinGc,
      entryReceipt: triggerPlan.receipt,
      fromBuy: true,
      initialGlobalMult: isSuper ? SUPER_FS_START_MULT : 0,
    })
  }, [animateSpinPlan, fsActive, runCelestialFreeSpins, spinning, stake])

  // ---------------------------------------------------------------------------
  // Auto-Spin Driver
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (autoRemaining <= 0 || spinning || fsActive || autoStopRef.current) return undefined
    const delay = turboMode ? 220 : 540
    const id = window.setTimeout(() => {
      if (!mountedRef.current || autoStopRef.current) return
      setAutoRemaining((n) => Math.max(0, n - 1))
      void executeSingleSpin(true)
    }, delay)
    return () => window.clearTimeout(id)
  }, [autoRemaining, executeSingleSpin, fsActive, spinning, turboMode])

  const handleToggleAuto = useCallback(
    (count: AutoSpinPreset) => {
      playSound('click')
      setAutoPreset(count)
      if (count === 0) {
        autoStopRef.current = true
        setAutoRemaining(0)
      } else {
        autoStopRef.current = false
        setAutoRemaining(count)
      }
    },
    [],
  )

  const handleStopAuto = useCallback(() => {
    playSound('click')
    autoStopRef.current = true
    setAutoRemaining(0)
  }, [])

  const isBigWinMidGame = autoRemaining > 0 || (fsActive && !bigWin?.isBonusFinale)

  useGameSpacebar(
    () => {
      autoStopRef.current = false
      void executeSingleSpin()
    },
    !spinning && !fsActive && !paytableOpen && !featureBuyOpen && (!bigWin || isBigWinMidGame) && effectiveSpinCost <= balance,
  )

  const displayMultOrbValue = fsActive ? Math.max(1, fsGlobalMult) : Math.max(1, activeOrbMult)
  const hasActiveMult = fsActive ? fsGlobalMult > 0 : activeOrbMult > 0

  // Live 2+ Scatter anticipation glow during active cascades
  const liveScatterCount = useMemo(() => {
    let cnt = 0
    for (let c = 0; c < COLS; c += 1) {
      for (let r = 0; r < ROWS; r += 1) {
        if (grid[c]?.[r]?.id === 'scatter') cnt += 1
      }
    }
    return cnt
  }, [grid])
  const scatterTeaseNeeded = fsActive ? 3 : 4
  const scatterTeaseLevel: 'none' | 'warm' | 'hot' = !spinning
    ? 'none'
    : liveScatterCount >= scatterTeaseNeeded - 1
      ? 'hot'
      : liveScatterCount >= 2
        ? 'warm'
        : 'none'

  // Live2D Princess Mood Choreography & Streak Tier (0..3)
  const isActivelyCelebrating =
    spinning ||
    fsActive ||
    bombDetonatedPulse ||
    Boolean(bigWin) ||
    princessMood === 'win' ||
    princessMood === 'bonus' ||
    princessMood === 'jackpot'
  const effectiveGlobalMult = fsActive ? fsGlobalMult : isActivelyCelebrating ? activeOrbMult : 0
  const live2dStreakLevel =
    fsActive || effectiveGlobalMult >= 25 || (spinning && tumbleStep >= 4) || princessMood === 'jackpot'
      ? 3
      : effectiveGlobalMult >= 10 || (spinning && tumbleStep >= 3)
        ? 2
        : effectiveGlobalMult >= 2 || (spinning && tumbleStep >= 1) || scatterTeaseLevel === 'hot'
          ? 1
          : 0

  const gridSwipeStartRef = useRef<{ x: number; y: number } | null>(null)
  const handleGridTouchStart = useCallback((event: ReactTouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0]
    if (!touch) return
    gridSwipeStartRef.current = { x: touch.clientX, y: touch.clientY }
  }, [])
  const handleGridTouchEnd = useCallback(
    (event: ReactTouchEvent<HTMLDivElement>) => {
      const start = gridSwipeStartRef.current
      gridSwipeStartRef.current = null
      if (!start) return
      const touch = event.changedTouches[0]
      if (!touch) return
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (dy >= 44 && Math.abs(dy) > Math.abs(dx) * 1.4 && !spinning && !fsActive && effectiveSpinCost <= balance) {
        triggerHaptic('spinKick')
        autoStopRef.current = false
        void executeSingleSpin()
      }
    },
    [balance, effectiveSpinCost, executeSingleSpin, fsActive, spinning],
  )

  const live2dMood: PixiLive2DMascotProps['mood'] =
    flyingBeams.length > 0 || princessAttackActive
      ? 'attack'
      : fsActive ||
          effectiveGlobalMult >= 25 ||
          (spinning && tumbleStep >= 4) ||
          princessMood === 'bonus' ||
          princessMood === 'jackpot'
        ? 'overdrive'
        : winningCoords.size > 0 ||
            shatteringCoords.size > 0 ||
            bombDetonatedPulse ||
            princessMood === 'win'
          ? 'celebrate'
          : scatterTeaseLevel === 'hot'
            ? 'tease'
            : 'idle'

  const hasWinFocus = winningCoords.size > 0 || shatteringCoords.size > 0

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock results={results}>
      <div className="relative w-full max-w-full overflow-x-clip rounded-2xl border border-amber-300/35 bg-[radial-gradient(ellipse_at_78%_14%,rgba(251,146,60,0.34),transparent_48%),radial-gradient(ellipse_at_22%_12%,rgba(244,114,182,0.28),transparent_48%),linear-gradient(180deg,#1a1142_0%,#2b1756_42%,#481f5a_72%,#171336_100%)] p-1.5 shadow-[0_0_50px_rgba(244,114,182,0.2)] sm:p-2.5 lg:p-3">
        {/* Dreamy Twilight Cloud Castle SVG Backdrop */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
          <svg
            aria-hidden="true"
            viewBox="0 0 1200 520"
            preserveAspectRatio="none"
            className="h-full w-full opacity-55"
          >
          <defs>
            <linearGradient id="cp-cloud-glow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fde68a" stopOpacity="0.45" />
              <stop offset="55%" stopColor="#f472b6" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#1e1b4b" stopOpacity="0.05" />
            </linearGradient>
            <linearGradient id="cp-spire" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fef08a" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#4338ca" stopOpacity="0.08" />
            </linearGradient>
          </defs>
          {/* Distant Celestial Castle Spires */}
          <g fill="url(#cp-spire)">
            <polygon points="110,360 125,215 140,360" />
            <polygon points="150,360 172,155 194,360" />
            <polygon points="200,360 218,225 236,360" />
            <polygon points="960,360 982,190 1004,360" />
            <polygon points="1015,360 1044,135 1073,360" />
            <polygon points="1080,360 1102,210 1124,360" />
          </g>
          {/* Sunset Cloud Silhouettes */}
          <path
            d="M0 430 Q90 365 185 405 Q275 340 390 395 Q510 355 620 400 Q745 335 870 395 Q995 350 1105 390 Q1165 365 1200 395 L1200 520 L0 520 Z"
            fill="url(#cp-cloud-glow)"
          />
          <path
            d="M0 475 Q140 420 290 458 Q440 410 610 452 Q780 408 955 450 Q1090 422 1200 455 L1200 520 L0 520 Z"
            fill="#1e1b4b"
            opacity="0.45"
          />
          </svg>
        </div>

        {/* Drifting Starlight Bokeh */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {STARLIGHT_BOKEH.map((b, idx) => (
            <motion.span
              key={idx}
              className="absolute rounded-full"
              style={{
                left: b.left,
                top: b.top,
                width: b.size,
                height: b.size,
                backgroundColor: b.color,
                boxShadow: `0 0 ${b.size * 2.5}px ${b.color}`,
              }}
              animate={
                reducedMotion
                  ? { opacity: 0.45 }
                  : { opacity: [0.22, 0.85, 0.22], y: [0, -14, 0], scale: [0.85, 1.25, 0.85] }
              }
              transition={{ duration: b.dur, delay: b.delay, repeat: Infinity, ease: 'easeInOut' }}
            />
          ))}
        </div>

        {/* Main Content Stack (Strict 100dvh above-the-fold laptop & mobile portrait fit) */}
        <div className="relative z-10 flex flex-col gap-1.5 lg:gap-2">
          {/* Top Celestial Header Bar (Desktop lg+; mobile collapses into single-row HUD strip below) */}
          <div className="hidden flex-wrap items-center justify-between gap-1.5 rounded-xl border border-amber-300/30 bg-slate-950/60 px-2.5 py-1.5 backdrop-blur-md lg:flex">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-gradient-to-r from-amber-500/25 to-rose-500/25 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-200">
                <Crown className="h-3 w-3 text-amber-300" />
                Celestial Princess 1000
              </span>
              {/* Crisp 5-Bolt Volatility Crest Badge */}
              <span
                title="5 of 5 Volatility — EXTREME"
                aria-label="Volatility 5 of 5 EXTREME"
                className="inline-flex items-center gap-1 rounded-full border border-rose-400/55 bg-gradient-to-r from-amber-500/20 via-rose-500/20 to-fuchsia-500/20 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.22)]"
              >
                <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((b) => (
                    <Zap
                      key={b}
                      className="h-2.5 w-2.5 fill-amber-300 text-amber-300 drop-shadow-[0_0_4px_rgba(251,191,36,0.8)]"
                    />
                  ))}
                </span>
                <span>EXTREME</span>
              </span>
              <span className="hidden rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold text-sky-200 sm:inline-flex">
                6×5 Scatter-Pay · 8+ Anywhere
              </span>
              <span
                className="rounded-full border px-2 py-0.5 text-[10px] font-extrabold tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}55`,
                  backgroundColor: `${oddsCfg.accentHex}18`,
                  color: oddsCfg.accentHex,
                }}
              >
                {effectiveRtpPct.toFixed(1)}% RTP · Max 15,000×
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  setPaytableOpen(true)
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-extrabold text-amber-100 transition hover:bg-amber-500/25"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Paytable
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  document.dispatchEvent(new CustomEvent('gampo:open-guide', { detail: { tab: 'features' } }))
                }}
                aria-label="Open studio feature guide"
                className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-extrabold text-sky-100 transition hover:bg-sky-500/25"
              >
                <HelpCircle className="h-3.5 w-3.5 text-sky-300" />
                Guide
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  toggleTurboMode()
                }}
                aria-pressed={turboMode}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
                  turboMode
                    ? 'border-amber-300 bg-amber-400/25 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.3)]'
                    : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <Zap className={`h-3.5 w-3.5 ${turboMode ? 'fill-current' : ''}`} />
                {turboMode ? 'Turbo ON' : 'Normal'}
              </button>
            </div>
          </div>

          {/* Mobile Ultra-Compact Single-Row HUD Strip (< lg): Compact Live2D Cameo + Mult + Tumble + Return GC */}
          <div
            data-mobile-single-hud="true"
            className="flex items-center justify-between gap-1.5 rounded-xl border border-rose-300/35 bg-gradient-to-r from-indigo-950/88 via-purple-950/88 to-rose-950/85 px-2 py-1 shadow-md backdrop-blur-md lg:hidden"
          >
            <button
              type="button"
              onClick={handlePrincessHypeTap}
              aria-label="Tap Starlight Princess for hype"
              title="Tap Princess for Starlight Hype!"
              className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-full border border-amber-300/60 bg-slate-950/70 p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
            >
              {!isDesktopStage && (
                <PixiLive2DMascot
                  src={PRINCESS_ART_URL}
                  winPoseAsset={PRINCESS_WIN_ART_URL}
                  alt="Celestial Princess heroine"
                  mood={live2dMood}
                  streakLevel={live2dStreakLevel}
                  accentHex="#f472b6"
                  secondaryHex="#fde047"
                  lookTargetX={mascotLook.x}
                  lookTargetY={mascotLook.y}
                  hypePulseSeq={hypePulseSeq}
                  reducedMotion={reducedMotion}
                  compactCameo
                  className="relative z-10 h-full w-full"
                />
              )}
            </button>

            <div className="grid min-w-0 flex-1 grid-cols-3 items-center gap-1 text-center">
              <div className="rounded-lg border border-amber-300/45 bg-slate-950/80 px-1.5 py-0.5">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-amber-300 leading-tight">
                  {fsActive ? 'Sticky' : 'Mult'}
                </span>
                <span className="block text-xs font-black text-yellow-200 tabular-nums leading-tight">
                  {hasActiveMult ? `${displayMultOrbValue}×` : '1×'}
                </span>
              </div>
              <div className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-sky-200 leading-tight">
                  {fsActive ? 'Free Spins' : 'Tumble'}
                </span>
                <span className="block truncate text-xs font-black text-white tabular-nums leading-tight">
                  {fsActive ? `${fsSpinsLeft} Left` : tumbleStep > 0 ? `×${tumbleStep}` : 'Ready'}
                </span>
              </div>
              <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-emerald-200 leading-tight">
                  Return GC
                </span>
                <span className="block truncate text-xs font-black text-emerald-200 tabular-nums leading-tight">
                  {fsActive
                    ? formatCompactGc(fsTotalWonGc)
                    : cascadeBaseGc > 0 && spinning
                      ? formatCompactGc(cascadeBaseGc)
                      : formatCompactGc(lastReturnGc)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                setPaytableOpen(true)
              }}
              aria-label="Open Celestial Princess paytable"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-amber-300/35 bg-amber-500/15 text-amber-100"
            >
              <BookOpen className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Core Theater: Left 6×5 Crystal Cascade Grid + Right Live Floating Anime Princess Stage */}
          <div className="grid grid-cols-1 items-start gap-2 lg:grid-cols-[minmax(0,1fr)_255px] xl:grid-cols-[minmax(0,1fr)_285px]">
            {/* LEFT: 6×5 Scatter-Pay Cascade Grid Cabinet */}
            <div className="relative min-w-0 flex flex-col gap-1.5">
              {/* Arcing Flying Multiplier Orbs + Glowing Wand-Origin Starlight Arc Trails */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-40 overflow-visible"
              >
                {/* Wand-Origin → Bomb → Top Total Multiplier Badge Starlight SVG Arc Trails */}
                <AnimatePresence>
                  {flyingBeams.length > 0 && !reducedMotion && (
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                    >
                      <defs>
                        <filter id="cp-wand-arc-glow" x="-30%" y="-30%" width="160%" height="160%">
                          <feGaussianBlur stdDeviation="1.3" result="blur" />
                          <feMerge>
                            <feMergeNode in="blur" />
                            <feMergeNode in="SourceGraphic" />
                          </feMerge>
                        </filter>
                      </defs>
                      {flyingBeams.map((beam, bIdx) => {
                        const startX = ((beam.col + 0.5) / COLS) * 100
                        const startY = 17 + ((beam.row + 0.5) / ROWS) * 70
                        const arcBend = startX < 50 ? -9 : 9
                        const midX = Math.max(8, Math.min(92, startX + (50 - startX) * 0.48 + arcBend))
                        const midY = Math.max(7, startY * 0.44 - 5)
                        const wandCx = (106 + startX) * 0.5
                        const wandCy = Math.max(8, (44 + startY) * 0.5 - (10 + (bIdx % 3) * 3))
                        const wandPath = `M 106 44 Q ${wandCx.toFixed(1)} ${wandCy.toFixed(1)} ${startX.toFixed(1)} ${startY.toFixed(1)}`
                        const badgePath = `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} 50 5.5`
                        const orbDelay = bIdx * (turboMode ? 0.035 : 0.075)
                        const orbDur = turboMode ? 0.28 : 0.56
                        const pal = getMultTierPalette(beam.mult)
                        return (
                          <g key={`arc-${beam.id}`} filter="url(#cp-wand-arc-glow)">
                            {/* Wand-Origin Starlight Arc shooting from Princess stage to landing bomb */}
                            <motion.path
                              d={wandPath}
                              fill="none"
                              stroke="#f472b6"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              initial={{ pathLength: 0, opacity: 0.92 }}
                              animate={{ pathLength: [0, 1, 1], opacity: [0.92, 0.95, 0] }}
                              transition={{ duration: turboMode ? 0.2 : 0.36, delay: orbDelay * 0.5, ease: 'easeOut' }}
                            />
                            <motion.path
                              d={wandPath}
                              fill="none"
                              stroke="#fef08a"
                              strokeWidth="0.95"
                              strokeLinecap="round"
                              initial={{ pathLength: 0, opacity: 0.98 }}
                              animate={{ pathLength: [0, 1, 1], opacity: [0.98, 1, 0] }}
                              transition={{ duration: turboMode ? 0.2 : 0.36, delay: orbDelay * 0.5, ease: 'easeOut' }}
                            />
                            {/* Starlight Arc Trail from landing bomb straight into top Total Multiplier badge */}
                            <motion.path
                              d={badgePath}
                              fill="none"
                              stroke={pal.wingFill}
                              strokeWidth="2.6"
                              strokeLinecap="round"
                              initial={{ pathLength: 0, opacity: 0.95 }}
                              animate={{ pathLength: [0, 1, 1], opacity: [0.95, 1, 0] }}
                              transition={{ duration: orbDur, delay: orbDelay, ease: [0.22, 1, 0.36, 1] }}
                            />
                            <motion.path
                              d={badgePath}
                              fill="none"
                              stroke="#ffffff"
                              strokeWidth="1.05"
                              strokeLinecap="round"
                              initial={{ pathLength: 0, opacity: 0.98 }}
                              animate={{ pathLength: [0, 1, 1], opacity: [0.98, 1, 0] }}
                              transition={{ duration: orbDur, delay: orbDelay, ease: [0.22, 1, 0.36, 1] }}
                            />
                            <motion.circle
                              cx={startX}
                              cy={startY}
                              r="5.6"
                              fill="none"
                              stroke="#fef08a"
                              strokeWidth="1.5"
                              initial={{ scale: 0.25, opacity: 0 }}
                              animate={{ scale: [0.25, 1.35, 1.7], opacity: [0, 0.95, 0] }}
                              transition={{ duration: turboMode ? 0.2 : 0.38, delay: orbDelay, ease: 'easeOut' }}
                              style={{ transformOrigin: `${startX}px ${startY}px` }}
                            />
                          </g>
                        )
                      })}
                    </svg>
                  )}
                </AnimatePresence>

                <AnimatePresence>
                  {flyingBeams.map((beam, bIdx) => {
                    const startX = ((beam.col + 0.5) / COLS) * 100
                    const startY = 17 + ((beam.row + 0.5) / ROWS) * 70
                    const arcBend = startX < 50 ? -9 : 9
                    const midX = Math.max(8, Math.min(92, startX + (50 - startX) * 0.48 + arcBend))
                    const midY = Math.max(7, startY * 0.44 - 5)
                    const orbDelay = bIdx * (turboMode ? 0.04 : 0.085)
                    const orbDur = turboMode ? 0.28 : 0.58
                    const pal = getMultTierPalette(beam.mult)

                    return (
                      <div key={beam.id} className="pointer-events-none absolute inset-0">
                        {/* Trailing starlight comet motes behind the arcing Winged Heart Orb */}
                        {!reducedMotion &&
                          [0.045, 0.09].map((trailOff, tIdx) => (
                            <motion.span
                              key={tIdx}
                              initial={{
                                left: `${startX}%`,
                                top: `${startY}%`,
                                scale: 0.75 - tIdx * 0.22,
                                opacity: 0.85 - tIdx * 0.25,
                              }}
                              animate={{
                                left: [`${startX}%`, `${midX}%`, '50%'],
                                top: [`${startY}%`, `${midY}%`, '5.5%'],
                                scale: [0.75 - tIdx * 0.22, 0.55, 0.1],
                                opacity: [0.85 - tIdx * 0.25, 0.65, 0],
                              }}
                              exit={{ opacity: 0 }}
                              transition={{
                                duration: orbDur,
                                delay: orbDelay + trailOff,
                                times: [0, 0.48, 1],
                                ease: [0.22, 1, 0.36, 1],
                              }}
                              className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full blur-[1px]"
                              style={{
                                backgroundColor: tIdx === 0 ? pal.wingFill : '#fef08a',
                                boxShadow: `0 0 14px ${pal.wingFill}`,
                              }}
                            />
                          ))}

                        {/* Luminous Winged Multiplier Orb Pill arcing into TOTAL MULTIPLIER */}
                        <motion.div
                          initial={{
                            left: `${startX}%`,
                            top: `${startY}%`,
                            scale: 0.85,
                            opacity: 1,
                          }}
                          animate={{
                            left: [`${startX}%`, `${midX}%`, '50%'],
                            top: [`${startY}%`, `${midY}%`, '5.5%'],
                            scale: [0.88, 1.32, 0.72],
                            opacity: [1, 1, 0.12],
                          }}
                          exit={{ opacity: 0 }}
                          transition={{
                            duration: orbDur,
                            delay: orbDelay,
                            times: [0, 0.48, 1],
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2"
                        >
                          <span
                            className="inline-flex items-center gap-0.5 rounded-full border-2 border-yellow-100 px-2.5 py-1 text-xs font-black text-white"
                            style={{
                              background: `linear-gradient(135deg, ${pal.heartStart}, ${pal.heartEnd})`,
                              boxShadow: `0 0 26px ${pal.wingFill}, 0 0 12px rgba(254,240,138,0.95)`,
                            }}
                          >
                            <Sparkles className="h-3 w-3 text-yellow-200" />+{beam.mult}×
                          </span>
                        </motion.div>
                      </div>
                    )
                  })}
                </AnimatePresence>
              </div>

              {/* Top Multiplier Orb & Free Spins Status Bar (Desktop lg+) */}
              <div className="hidden flex-wrap items-center justify-between gap-1.5 rounded-xl border border-amber-300/40 bg-gradient-to-r from-indigo-950/85 via-purple-950/85 to-indigo-950/85 px-2.5 py-1.5 shadow-inner lg:flex">
                {/* Cascade / Tumble Counter */}
                <div className="flex items-center gap-2">
                  <div className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1">
                    <span className="block text-[9px] font-bold uppercase tracking-wider text-sky-200">
                      Tumble Chain
                    </span>
                    <span className="text-xs font-black text-white tabular-nums">
                      {tumbleStep > 0 ? `Tumble ×${tumbleStep}` : 'Ready'}
                    </span>
                  </div>
                  <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1">
                    <span className="block text-[9px] font-bold uppercase tracking-wider text-emerald-200">
                      {fsActive ? 'Bonus Return' : 'Spin Return'}
                    </span>
                    <span className="text-xs font-black text-emerald-200 tabular-nums">
                      {fsActive
                        ? formatCompactGc(fsTotalWonGc)
                        : cascadeBaseGc > 0 && spinning
                          ? formatCompactGc(cascadeBaseGc)
                          : formatCompactGc(lastReturnGc)}
                    </span>
                  </div>
                </div>

                {/* Centerpiece TOTAL MULTIPLIER ORB */}
                <motion.div
                  key={totalMultOrbPulse}
                  initial={hasActiveMult ? { scale: 1.3 } : false}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                  className={`relative flex items-center gap-2 rounded-full border-2 px-3.5 py-1 shadow-lg ${
                    hasActiveMult
                      ? 'border-amber-300 bg-gradient-to-r from-rose-600/85 via-amber-500/85 to-fuchsia-600/85 shadow-[0_0_24px_rgba(250,204,21,0.65)]'
                      : 'border-amber-300/40 bg-slate-950/75'
                  }`}
                >
                  {hasActiveMult && !reducedMotion && (
                    <motion.span
                      key={`orb-burst-${totalMultOrbPulse}`}
                      aria-hidden="true"
                      initial={{ scale: 0.75, opacity: 0.9 }}
                      animate={{ scale: 1.75, opacity: 0 }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                      className="pointer-events-none absolute inset-0 rounded-full border-2 border-yellow-200"
                    />
                  )}
                  <Sparkles className="h-4 w-4 shrink-0 text-yellow-200" />
                  <div className="leading-tight">
                    <span className="block text-[8.5px] font-black uppercase tracking-widest text-amber-100">
                      {fsActive ? 'Sticky Global Mult' : 'Total Multiplier'}
                    </span>
                    <span className="text-sm font-black text-white tabular-nums sm:text-base">
                      {hasActiveMult ? `${displayMultOrbValue}×` : '1×'}
                    </span>
                  </div>
                </motion.div>

                {/* Free Spins Badge OR Last Hit */}
                {fsActive ? (
                  <div className="flex items-center gap-1.5">
                    <div className="rounded-lg border border-amber-300/60 bg-amber-500/20 px-2.5 py-1 text-right">
                      <span className="block text-[9px] font-black uppercase tracking-wider text-amber-200">
                        Free Spins Left
                      </span>
                      <span className="text-xs font-black text-yellow-100 tabular-nums">
                        {fsSpinsLeft} <span className="text-[10px] text-amber-200/80">(Played {fsSpinsPlayed})</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        fastForwardRef.current = true
                        playSound('click')
                      }}
                      className="rounded-lg border border-amber-300/50 bg-amber-400/20 px-2 py-1.5 text-[10px] font-black text-amber-100 hover:bg-amber-400/30"
                      title="Fast-forward remaining Free Spins"
                    >
                      Fast »
                    </button>
                  </div>
                ) : (
                  <div className="hidden rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-right sm:block">
                    <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-300">
                      Last Multiplier
                    </span>
                    <span className="text-xs font-black text-amber-200 tabular-nums">
                      {lastReturnMult > 0 ? `${lastReturnMult.toFixed(2)}×` : '—'}
                    </span>
                  </div>
                )}
              </div>

              {/* Ornate Burnished-Gold & Royal-Sapphire 6×5 Grid Frame */}
              <div
                ref={boardStageRef}
                onPointerMove={handleBoardPointerMove}
                onPointerLeave={handleBoardPointerLeave}
                onTouchStart={handleGridTouchStart}
                onTouchEnd={handleGridTouchEnd}
                style={{ touchAction: 'manipulation' }}
                className={`relative overflow-hidden rounded-2xl border-2 bg-[radial-gradient(circle_at_50%_0%,rgba(56,189,248,0.18),transparent_62%),linear-gradient(180deg,rgba(15,23,58,0.92)_0%,rgba(24,16,58,0.96)_100%)] p-1.5 transition-all duration-300 sm:p-2.5 ${
                  scatterTeaseLevel === 'hot'
                    ? 'border-amber-200 ring-2 ring-cyan-300/75 shadow-[inset_0_0_40px_rgba(250,204,21,0.3),0_0_38px_rgba(250,204,21,0.48),0_0_24px_rgba(56,189,248,0.45)]'
                    : scatterTeaseLevel === 'warm'
                      ? 'border-amber-300/90 shadow-[inset_0_0_34px_rgba(250,204,21,0.22),0_0_26px_rgba(250,204,21,0.32)]'
                      : 'border-amber-300/60 shadow-[inset_0_0_32px_rgba(250,204,21,0.14),0_12px_36px_rgba(0,0,0,0.55)]'
                }`}
              >
                {/* Smooth 2+/3-Scatter Anticipation Aura Overlay during Tumbles */}
                <AnimatePresence>
                  {scatterTeaseLevel !== 'none' && !fsBanner && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-none absolute inset-0 z-20"
                    >
                      {!reducedMotion && (
                        <motion.div
                          aria-hidden="true"
                          animate={{ opacity: [0.16, 0.36, 0.16] }}
                          transition={{ duration: 0.75, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_50%,rgba(56,189,248,0.18)_0%,rgba(250,204,21,0.22)_58%,transparent_85%)]"
                        />
                      )}
                      <div className="flex justify-center pt-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/85 bg-slate-950/90 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-amber-200 shadow-[0_0_18px_rgba(250,204,21,0.65)]">
                          <Sparkles className="h-3 w-3 text-cyan-300" />
                          {liveScatterCount}/{scatterTeaseNeeded} Scatters
                          {scatterTeaseLevel === 'hot' ? ' · TEASE MODE!' : ' Landed'}
                        </span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {/* 6 Columns × 5 Rows Fluid Responsive Grid (Strict 100dvh mobile portrait & laptop fit) */}
                <div
                  className="mx-auto grid w-full max-w-[min(100%,calc((100dvh-245px)*1.08))] grid-cols-6 gap-1 sm:gap-1.5 lg:max-w-[min(560px,calc((100dvh-335px)*1.18))]"
                  role="grid"
                  aria-label="Celestial Princess 1000 6 by 5 scatter-pay cascade grid"
                >
                  {Array.from({ length: ROWS }, (_, r) =>
                    Array.from({ length: COLS }, (_, c) => {
                      const cell = grid[c]?.[r]
                      if (!cell) return <div key={`${c}-${r}`} className="aspect-square" />
                      const coordKey = `${c},${r}`
                      const isWinner = winningCoords.has(coordKey)
                      const isShatter = shatteringCoords.has(coordKey)
                      const isDimmedByWin = hasWinFocus && !isWinner && !isShatter
                      const meta = SYMBOL_META[cell.id]
                      const isBomb = cell.id === 'mult'
                      const isScatter = cell.id === 'scatter'
                      const isSpinEntry = Boolean(cell.isNew && cell.dropKind !== 'tumble')
                      const isTumbleEntry = Boolean(cell.isNew && cell.dropKind === 'tumble')
                      const rowStagger = (ROWS - 1 - r) * (turboMode ? 0.008 : 0.015)
                      const colDelay = isSpinEntry
                        ? (turboMode ? c * 0.016 : c * 0.032) + rowStagger
                        : isTumbleEntry
                          ? (turboMode ? c * 0.015 : c * 0.032) + rowStagger * 0.65
                          : 0

                      return (
                        <motion.div
                          key={cell.uid}
                          layout={!reducedMotion}
                          initial={
                            reducedMotion
                              ? { opacity: 1 }
                              : cell.isNew
                                ? { y: -90 - r * 12, opacity: 0.2 }
                                : { opacity: 1 }
                          }
                          animate={
                            isShatter
                              ? { y: 0, opacity: 1, scale: 1.08 }
                              : isWinner
                                ? {
                                    scale: [1, 1.12, 1.05],
                                    y: 0,
                                    opacity: 1,
                                  }
                                : { y: 0, opacity: isDimmedByWin ? 0.45 : 1, scale: 1 }
                          }
                          transition={{
                            layout: { type: 'spring', stiffness: 340, damping: 24, mass: 0.78 },
                            y: {
                              type: 'spring',
                              stiffness: 340,
                              damping: 24,
                              mass: 0.78,
                              delay: colDelay,
                            },
                            opacity: { duration: turboMode ? 0.09 : 0.14, delay: isDimmedByWin ? 0 : colDelay },
                            scale: isWinner
                              ? { duration: turboMode ? 0.18 : 0.34, ease: 'easeOut' }
                              : { duration: turboMode ? 0.11 : 0.2 },
                          }}
                          className={`relative aspect-square rounded-lg border bg-gradient-to-br p-1 transition-[opacity,border-color,box-shadow] duration-150 sm:rounded-xl sm:p-1.5 ${meta.bg} ${
                            isShatter
                              ? 'z-30 overflow-visible border-yellow-100 ring-2 ring-amber-200 shadow-[0_0_28px_rgba(254,240,138,0.95)]'
                              : isWinner
                                ? 'z-20 overflow-visible border-yellow-200 ring-2 ring-amber-300 shadow-[0_0_24px_rgba(254,240,138,0.9)]'
                                : isDimmedByWin
                                  ? 'overflow-hidden border-indigo-300/15 opacity-45'
                                  : isScatter && scatterTeaseLevel !== 'none'
                                    ? 'z-20 overflow-hidden border-amber-200 ring-2 ring-cyan-300 shadow-[0_0_24px_rgba(250,204,21,0.85),0_0_16px_rgba(56,189,248,0.75)]'
                                    : isBomb
                                      ? 'overflow-hidden border-pink-300/75 shadow-[0_0_14px_rgba(244,114,182,0.45)]'
                                      : isScatter
                                        ? 'overflow-hidden border-amber-300/80 shadow-[0_0_16px_rgba(250,204,21,0.5)]'
                                        : scatterTeaseLevel === 'hot'
                                          ? 'overflow-hidden border-indigo-300/15 opacity-75'
                                          : 'overflow-hidden border-indigo-300/20'
                          }`}
                        >
                          {/* Subtle GPU vertical motion-blur entrance shimmer on high-speed spin & tumble drops */}
                          {cell.isNew && !reducedMotion && (
                            <motion.span
                              aria-hidden="true"
                              initial={{ opacity: 0.72, scaleY: 1.45, y: -8 }}
                              animate={{ opacity: 0, scaleY: 0.7, y: 4 }}
                              transition={{
                                duration: turboMode ? 0.14 : 0.24,
                                delay: colDelay,
                                ease: 'easeOut',
                              }}
                              className="pointer-events-none absolute inset-x-1 inset-y-0 z-10 rounded-lg bg-gradient-to-b from-white/55 via-amber-200/35 to-transparent blur-[1px]"
                            />
                          )}

                          {/* Golden Starburst Halo Pulse on Winning 8+ Clusters */}
                          {isWinner && !isShatter && (
                            <motion.div
                              initial={{ opacity: 0, scale: 0.55 }}
                              animate={{
                                opacity: [0.45, 0.95, 0.45],
                                scale: [0.88, 1.18, 0.95],
                                rotate: [0, 18, 0],
                              }}
                              transition={{ duration: 0.44, repeat: Infinity, ease: 'easeInOut' }}
                              className="pointer-events-none absolute -inset-1 rounded-xl bg-[radial-gradient(circle,rgba(254,240,138,0.68)_0%,rgba(251,191,36,0.28)_48%,transparent_72%)]"
                            />
                          )}

                          {/* Painted Symbol Body with True Velocity-Stretch Fall-In & Squash-Settle + Starburst Pop */}
                          <motion.div
                            style={{ transformOrigin: '50% 88%' }}
                            initial={
                              !reducedMotion && cell.isNew
                                ? { scaleY: 1.16, scaleX: 0.92 }
                                : false
                            }
                            animate={
                              isShatter
                                ? { scale: [1.12, 1.28, 0], opacity: [1, 1, 0], rotate: [0, -6, 16] }
                                : !reducedMotion && cell.isNew
                                  ? {
                                      scaleY: [1.16, 0.92, 1.03, 1.0],
                                      scaleX: [0.92, 1.06, 0.99, 1.0],
                                      opacity: 1,
                                      rotate: 0,
                                    }
                                  : { scaleY: 1, scaleX: 1, opacity: 1, rotate: 0 }
                            }
                            transition={
                              isShatter
                                ? { duration: turboMode ? 0.12 : 0.25, times: [0, 0.35, 1], ease: 'easeInOut' }
                                : {
                                    duration: turboMode ? 0.2 : 0.36,
                                    delay: colDelay,
                                    times: [0, 0.54, 0.78, 1],
                                    ease: 'easeOut',
                                  }
                            }
                            className="h-full w-full"
                          >
                            <CelestialSymbolArt id={cell.id} mult={cell.mult} />
                          </motion.div>

                          {/* Expanding Radial Starlight Shatter Ring + 6 Crisp Crystal Spark Rays on Winning Clears */}
                          {isShatter && !reducedMotion && (
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 flex items-center justify-center"
                            >
                              <motion.span
                                initial={{ scale: 0.3, opacity: 0.98 }}
                                animate={{ scale: 1.88, opacity: 0 }}
                                transition={{ duration: turboMode ? 0.14 : 0.28, ease: 'easeOut' }}
                                className="absolute h-full w-full rounded-full border-2 border-yellow-100 bg-[radial-gradient(circle,rgba(255,255,255,0.92)_0%,rgba(254,240,138,0.65)_42%,transparent_72%)] shadow-[0_0_20px_rgba(254,240,138,0.85)]"
                              />
                              <motion.span
                                initial={{ scale: 0.48, opacity: 0.88, rotate: 0 }}
                                animate={{ scale: 2.02, opacity: 0, rotate: 45 }}
                                transition={{ duration: turboMode ? 0.14 : 0.28, ease: 'easeOut' }}
                                className="absolute h-[84%] w-[84%] rounded-xl border border-amber-300/95"
                              />
                              {/* 6 Crisp Crystal Spark Rays radiating cleanly outward */}
                              {SHATTER_CRYSTAL_RAYS.map((ray, rIdx) => (
                                <span
                                  key={`ray-${rIdx}`}
                                  className="absolute left-1/2 top-1/2"
                                  style={{ transform: `rotate(${ray.angleDeg}deg)` }}
                                >
                                  <motion.span
                                    initial={{ x: 2, scaleX: 0.25, opacity: 1 }}
                                    animate={{ x: [2, 16, 26], scaleX: [0.35, 1.25, 0.2], opacity: [1, 1, 0] }}
                                    transition={{
                                      duration: turboMode ? 0.13 : 0.26,
                                      delay: ray.delay,
                                      ease: 'easeOut',
                                    }}
                                    className="block h-[3px] w-4 -translate-y-1/2 rounded-full"
                                    style={{
                                      background: `linear-gradient(90deg, #ffffff 0%, ${ray.color} 65%, transparent 100%)`,
                                      boxShadow: `0 0 8px ${ray.color}`,
                                    }}
                                  />
                                </span>
                              ))}
                              {SHATTER_SPARKLES.map((sp, spIdx) => (
                                <motion.span
                                  key={spIdx}
                                  initial={{ x: 0, y: 0, scale: 0.45, opacity: 1, rotate: 0 }}
                                  animate={{
                                    x: sp.dx,
                                    y: sp.dy,
                                    scale: [0.65, 1.3, 0],
                                    opacity: [1, 1, 0],
                                    rotate: 90,
                                  }}
                                  transition={{
                                    duration: turboMode ? 0.13 : 0.27,
                                    delay: sp.delay,
                                    ease: 'easeOut',
                                  }}
                                  className="absolute h-2 w-2 rotate-45 rounded-[1px]"
                                  style={{
                                    backgroundColor: sp.color,
                                    boxShadow: `0 0 10px ${sp.color}`,
                                  }}
                                />
                              ))}
                            </div>
                          )}
                        </motion.div>
                      )
                    }),
                  )}
                </div>

                {/* Dramatic Free Spins Intro / Retrigger / Recap Overlay */}
                <AnimatePresence>
                  {fsBanner && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.88 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.92 }}
                      className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
                    >
                      <div className="w-full max-w-md rounded-2xl border-2 border-amber-300/80 bg-gradient-to-b from-indigo-950/95 via-purple-950/95 to-slate-950/95 p-5 text-center shadow-[0_0_44px_rgba(250,204,21,0.45)]">
                        <div className="mx-auto mb-2 grid h-11 w-11 place-items-center rounded-full border border-amber-300/70 bg-amber-400/20">
                          <Crown className="h-6 w-6 text-amber-200" />
                        </div>
                        <h3
                          className="text-lg font-black uppercase tracking-wider sm:text-xl"
                          style={{ color: fsBanner.accent }}
                        >
                          {fsBanner.title}
                        </h3>
                        <p className="mt-1 text-xs font-bold text-slate-200 sm:text-sm">
                          {fsBanner.subtitle}
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Tumble Win Feed Strip (Desktop lg+) */}
              <div className="hidden min-h-[38px] flex-wrap items-center gap-1.5 rounded-xl border border-indigo-300/25 bg-slate-950/60 px-2.5 py-1.5 lg:flex">
                <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
                  <Star className="h-3 w-3 fill-current" />
                  Tumble Feed:
                </span>
                {tumbleFeed.length === 0 ? (
                  <span className="text-[11px] font-semibold text-slate-400">
                    Land 8+ matching jewels anywhere on the 6×5 grid to trigger Starlight Cascades!
                  </span>
                ) : (
                  tumbleFeed.slice(0, 5).map((item) => {
                    const meta = SYMBOL_META[item.symbolId]
                    return (
                      <span
                        key={item.key}
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2 py-0.5 text-[10.5px] font-extrabold text-white tabular-nums"
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: meta.accent }}
                        />
                        {item.count}× {meta.short}
                        <span className="text-emerald-300">+{formatCompactGc(item.amountGc)}</span>
                      </span>
                    )
                  })
                )}
              </div>
            </div>

            {/* RIGHT (Desktop lg+): Grounded Luminous Starlight Anime Princess Stage (100dvh laptop fit) */}
            <aside className="hidden flex-col gap-2 lg:flex">
              <div className="relative flex h-[min(calc(100dvh-315px),420px)] min-h-[290px] flex-col items-center justify-between overflow-hidden rounded-2xl border border-amber-300/35 bg-[radial-gradient(circle_at_50%_48%,rgba(244,114,182,0.28),rgba(67,56,202,0.34)_52%,rgba(15,23,42,0.72)_100%)] p-2.5 shadow-[0_0_36px_rgba(244,114,182,0.2)]">
                {/* Soft Concentric Circular Starlight Aura Behind Princess */}
                <motion.div
                  aria-hidden="true"
                  animate={
                    reducedMotion
                      ? undefined
                      : {
                          scale:
                            princessMood === 'wand' || princessMood === 'jackpot'
                              ? [1, 1.22, 1.04]
                              : [0.96, 1.06, 0.96],
                          opacity:
                            princessMood === 'wand' || princessMood === 'jackpot'
                              ? [0.58, 0.92, 0.66]
                              : [0.38, 0.62, 0.38],
                        }
                  }
                  transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                  className="pointer-events-none absolute left-1/2 top-[52%] h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(254,240,138,0.55)_0%,rgba(244,114,182,0.32)_44%,transparent_72%)] blur-2xl"
                />
                <motion.div
                  aria-hidden="true"
                  animate={
                    reducedMotion
                      ? undefined
                      : { scale: [0.98, 1.04, 0.98], opacity: [0.24, 0.45, 0.24] }
                  }
                  transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
                  className="pointer-events-none absolute left-1/2 top-[52%] h-52 w-52 -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-200/35 shadow-[0_0_28px_rgba(254,240,138,0.28)]"
                />

                {/* Delicate Floating Starlight Bokeh Motes */}
                {!reducedMotion && (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                    {PRINCESS_STAGE_DUST.map((mote, mIdx) => (
                      <motion.span
                        key={mIdx}
                        animate={{
                          y: [0, -24, 0],
                          opacity: [0.2, 0.82, 0.2],
                          scale: [0.85, 1.25, 0.85],
                        }}
                        transition={{
                          duration: mote.dur,
                          delay: mote.delay,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        }}
                        className="absolute rounded-full"
                        style={{
                          left: mote.left,
                          bottom: mote.bottom,
                          width: mote.size,
                          height: mote.size,
                          backgroundColor: mote.color,
                          boxShadow: `0 0 ${mote.size * 2.4}px ${mote.color}`,
                        }}
                      />
                    ))}
                  </div>
                )}

                {/* Expressive Anime Speech Callout Bubble */}
                <AnimatePresence mode="wait">
                  <motion.div
                    key={princessCallout}
                    initial={{ opacity: 0, y: 6, scale: 0.94 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.96 }}
                    transition={{ duration: 0.2 }}
                    className="relative z-20 w-full rounded-xl border border-amber-200/55 bg-slate-950/75 px-3 py-2 text-center shadow-[0_6px_20px_rgba(0,0,0,0.38)] backdrop-blur-md"
                  >
                    <span className="block text-[9px] font-black uppercase tracking-[0.16em] text-amber-300">
                      Starlight Princess
                    </span>
                    <p className="mt-0.5 text-xs font-extrabold leading-snug text-white">
                      “{princessCallout}”
                    </p>
                  </motion.div>
                </AnimatePresence>

                {/* Live WebGL Live2D Starlight Princess over Feathered Luminous Floor Glow Pedestal */}
                <div className="relative z-10 mt-1 flex w-full flex-1 flex-col items-center justify-end pb-1">
                  {/* Floating Tap-to-Hype Sparkle Callout Pill */}
                  <AnimatePresence>
                    {hypeToast && (
                      <motion.div
                        key={`hype-${hypePulseSeq}`}
                        initial={{ opacity: 0, y: 8, scale: 0.84 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -10, scale: 0.9 }}
                        transition={{ duration: 0.24 }}
                        className="pointer-events-none absolute top-1 z-30 inline-flex items-center gap-1 rounded-full border border-amber-200/85 bg-gradient-to-r from-rose-600/92 via-fuchsia-600/90 to-amber-500/92 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-yellow-100 shadow-[0_0_20px_rgba(250,204,21,0.7)]"
                      >
                        <Sparkles className="h-2.5 w-2.5 text-yellow-100" />
                        {hypeToast}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Wand-Wave Starburst Flash */}
                  <AnimatePresence>
                    {wandWaveKey > 0 && (princessMood === 'wand' || princessAttackActive) && (
                      <motion.div
                        key={wandWaveKey}
                        initial={{ scale: 0.3, opacity: 1, rotate: 0 }}
                        animate={{ scale: 1.85, opacity: 0, rotate: 45 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.65, ease: 'easeOut' }}
                        className="pointer-events-none absolute right-5 top-6 z-20 h-20 w-20 rounded-full bg-[radial-gradient(circle,#fef9c3_0%,rgba(251,191,36,0.68)_45%,transparent_72%)]"
                      />
                    )}
                  </AnimatePresence>

                  {/* Feathered Luminous Starlight Halo Pedestal (zero harsh bottom box edge!) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-1/2 h-11 w-[92%] -translate-x-1/2 rounded-full blur-md"
                    style={{
                      background:
                        'radial-gradient(ellipse at center, rgba(254,240,138,0.62) 0%, rgba(244,114,182,0.36) 48%, transparent 76%)',
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-1.5 left-1/2 h-3.5 w-[70%] -translate-x-1/2 rounded-full border border-amber-200/45 bg-[radial-gradient(ellipse_at_center,rgba(255,251,235,0.45)_0%,transparent_72%)]"
                  />

                  <button
                    type="button"
                    onClick={handlePrincessHypeTap}
                    aria-label="Hype Starlight Princess"
                    title="Tap Princess for Starlight Hype!"
                    className="relative z-10 flex h-[min(calc(100dvh-465px),255px)] min-h-[168px] w-full cursor-pointer items-end justify-center rounded-2xl border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
                  >
                    {isDesktopStage && (
                      <PixiLive2DMascot
                        src={PRINCESS_ART_URL}
                        winPoseAsset={PRINCESS_WIN_ART_URL}
                        alt="Celestial Princess 1000 anime fairy heroine with golden heart wand"
                        mood={live2dMood}
                        streakLevel={live2dStreakLevel}
                        accentHex="#f472b6"
                        secondaryHex="#fde047"
                        lookTargetX={mascotLook.x}
                        lookTargetY={mascotLook.y}
                        hypePulseSeq={hypePulseSeq}
                        reducedMotion={reducedMotion}
                        className="h-full w-full"
                      />
                    )}
                  </button>
                </div>

                {/* Soft Translucent Floating Multiplier Bomb Legend */}
                <div className="relative z-20 w-full rounded-xl border border-amber-200/25 bg-slate-950/45 px-2.5 py-2 text-center backdrop-blur-md">
                  <span className="inline-flex items-center gap-1 text-[9.5px] font-black uppercase tracking-wider text-rose-200">
                    <Wand2 className="h-3 w-3 text-amber-300" />
                    Winged Heart Bombs
                  </span>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-1 text-[9.5px] font-black tabular-nums">
                    {[2, 5, 10, 25, 50, 100, 500, 1000].map((v) => (
                      <span
                        key={v}
                        className={`rounded px-1.5 py-0.5 ${
                          v >= 500
                            ? 'bg-gradient-to-r from-fuchsia-500/40 to-amber-400/40 text-yellow-100 ring-1 ring-amber-300/60'
                            : v >= 50
                              ? 'bg-rose-500/25 text-rose-200'
                              : 'bg-sky-500/20 text-sky-200'
                        }`}
                      >
                        {v}×
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Feature Buy & Ante Bet Spotlight Card (Desktop) */}
              <div className="flex flex-col gap-1.5 rounded-2xl border border-amber-300/35 bg-slate-950/70 p-2">
                <button
                  type="button"
                  disabled={spinning || fsActive}
                  onClick={() => {
                    playSound('click')
                    setAnteBet((v) => !v)
                  }}
                  aria-pressed={anteBet}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition disabled:opacity-45 ${
                    anteBet
                      ? 'border-amber-300 bg-gradient-to-r from-amber-500/30 to-rose-500/25 shadow-[0_0_16px_rgba(251,191,36,0.3)]'
                      : 'border-white/15 bg-white/5 hover:border-amber-300/40'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-amber-200">
                      <Flame className="h-3.5 w-3.5" />
                      Ante Bet 1.25×
                    </span>
                    <span className="block text-[10px] font-semibold text-slate-300">
                      Double Chance for Free Spins
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                      anteBet ? 'bg-amber-300 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {anteBet ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={spinning || fsActive}
                  onClick={() => {
                    playSound('click')
                    setFeatureBuyOpen(true)
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-amber-300/70 bg-gradient-to-r from-rose-600/85 via-fuchsia-600/85 to-amber-500/85 px-3 py-2.5 text-left text-white shadow-[0_0_22px_rgba(244,63,94,0.38)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <div className="min-w-0">
                    <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-100">
                      <Sparkles className="h-3 w-3 text-yellow-200" />
                      Studio Feature Buy · 3 Tiers
                    </span>
                    <span className="block text-xs font-black">1.25× · 100× · 250× Super</span>
                  </div>
                  <span className="shrink-0 rounded-lg bg-slate-950/65 px-2 py-1 text-xs font-black text-amber-200 tabular-nums">
                    {formatCompactGc(featureBuyCost)}
                  </span>
                </button>
              </div>
            </aside>
          </div>

          {/* Mobile Sticky Bottom Thumb Bar (< lg): Stake −/+ | Giant SPIN | Turbo | Buy */}
          <div
            data-mobile-thumb-bar="true"
            className="sticky bottom-0 z-30 -mx-1.5 flex items-center justify-between gap-1.5 rounded-t-2xl border-t border-amber-300/40 bg-slate-950/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,0.55)] backdrop-blur-md lg:hidden"
          >
            {/* Stake −/+ Stepper */}
            <div className="flex shrink-0 items-center gap-1 rounded-xl border border-white/15 bg-slate-900/90 p-1">
              <button
                type="button"
                disabled={spinning || fsActive || stake <= 1}
                onClick={() => {
                  playSound('chip')
                  setStake((s) => Math.max(1, round2(s / 2)))
                }}
                aria-label="Decrease stake"
                className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-slate-100 active:scale-95 disabled:opacity-40"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <div className="min-w-[46px] text-center">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-slate-400 leading-none">
                  Stake
                </span>
                <span className="block text-[11px] font-black text-amber-200 tabular-nums leading-tight">
                  {formatCompactGc(stake)}
                </span>
              </div>
              <button
                type="button"
                disabled={spinning || fsActive}
                onClick={() => {
                  playSound('chip')
                  setStake((s) => Math.min(Math.max(10, Math.floor(balance)), round2(s * 2)))
                }}
                aria-label="Increase stake"
                className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-slate-100 active:scale-95 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Giant Mobile SPIN CTA */}
            <button
              type="button"
              disabled={spinning || fsActive || effectiveSpinCost > balance}
              onClick={() => {
                triggerHaptic('spinKick')
                autoStopRef.current = false
                void executeSingleSpin()
              }}
              aria-label={
                spinning || fsActive
                  ? fsActive
                    ? `Free Spins ${fsSpinsLeft} left`
                    : 'Cascading'
                  : `Spin ${formatCompactGc(effectiveSpinCost)}`
              }
              className="inline-flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#fde047] via-[#fb7185] to-[#c084fc] px-3 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(251,113,133,0.5)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {spinning || fsActive ? (
                <>
                  <Pause className="h-4 w-4 shrink-0" />
                  <span className="truncate">{fsActive ? `FS ${fsSpinsLeft}` : 'Spin...'}</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 shrink-0 fill-current" />
                  <span>SPIN</span>
                </>
              )}
            </button>

            {/* Turbo + Feature Buy Quick Pills */}
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  toggleTurboMode()
                }}
                aria-pressed={turboMode}
                aria-label={turboMode ? 'Disable turbo mode' : 'Enable turbo mode'}
                className={`flex h-11 w-11 flex-col items-center justify-center rounded-xl border text-[9px] font-black uppercase transition active:scale-95 ${
                  turboMode
                    ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <Zap className={`h-3.5 w-3.5 ${turboMode ? 'fill-current' : ''}`} />
                <span>Turbo</span>
              </button>

              <button
                type="button"
                disabled={spinning || fsActive}
                onClick={() => {
                  playSound('click')
                  setFeatureBuyOpen(true)
                }}
                aria-label="Open Celestial Feature Buy"
                className="flex h-11 w-11 flex-col items-center justify-center rounded-xl border border-amber-300/70 bg-gradient-to-b from-rose-600/85 via-fuchsia-600/80 to-amber-500/85 text-[9px] font-black uppercase text-white active:scale-95 disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5 text-yellow-200" />
                <span>Buy</span>
              </button>
            </div>
          </div>

          {/* Unified Desktop Bottom Betting Console (lg+) */}
          <div className="hidden flex-col gap-1.5 rounded-2xl border border-amber-300/30 bg-slate-950/75 p-2 backdrop-blur-md sm:p-2.5 lg:flex">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Stake Controls + Adaptive High-Roller Quick Stakes */}
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1 rounded-xl border border-white/15 bg-slate-900/90 px-2 py-1">
                  <button
                    type="button"
                    disabled={spinning || fsActive}
                    onClick={() => {
                      playSound('chip')
                      setStake((s) => Math.max(1, round2(s / 2)))
                    }}
                    className="rounded-md bg-white/10 px-2 py-1 text-[11px] font-black text-slate-200 hover:bg-white/20 disabled:opacity-40"
                    aria-label="Halve stake"
                  >
                    ½
                  </button>
                  <div className="px-1.5 text-center">
                    <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-400">
                      Base Stake
                    </span>
                    <span className="text-xs font-black text-amber-200 tabular-nums">
                      {formatCompactGc(stake)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={spinning || fsActive}
                    onClick={() => {
                      playSound('chip')
                      setStake((s) => Math.min(Math.max(10, Math.floor(balance)), round2(s * 2)))
                    }}
                    className="rounded-md bg-white/10 px-2 py-1 text-[11px] font-black text-slate-200 hover:bg-white/20 disabled:opacity-40"
                    aria-label="Double stake"
                  >
                    2×
                  </button>
                </div>

                {/* Adaptive Quick Stake Chips */}
                <div
                  className="flex flex-wrap items-center gap-1"
                  role="group"
                  aria-label="Adaptive GC quick bets"
                >
                  {quickStakes.map((opt) => {
                    const active = stake === opt.amount
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={spinning || fsActive}
                        onClick={() => {
                          playSound('chip')
                          setStake(opt.amount)
                        }}
                        aria-pressed={active}
                        title={`Set stake to ${formatCredits(opt.amount)}`}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                          active
                            ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.45)]'
                            : 'border-white/15 bg-white/5 text-slate-200 hover:border-amber-300/40 hover:bg-white/10'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Auto-Spin Presets */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <InfinityIcon className="h-3 w-3" />
                  Auto:
                </span>
                {([0, 10, 25, 50, 100] as const).map((cnt) => {
                  const isRunningThis = cnt > 0 && autoRemaining > 0 && autoPreset === cnt
                  return (
                    <button
                      key={cnt}
                      type="button"
                      disabled={fsActive}
                      onClick={() => handleToggleAuto(cnt)}
                      className={`rounded-lg border px-2 py-1 text-[10.5px] font-black tabular-nums transition disabled:opacity-40 ${
                        isRunningThis
                          ? 'border-rose-400 bg-rose-500/30 text-rose-100'
                          : autoPreset === cnt && cnt === 0
                            ? 'border-white/25 bg-white/15 text-white'
                            : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {cnt === 0 ? 'Off' : cnt}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Bottom Action Bar: Bankroll Readout + SPIN CTA */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5">
              <div className="min-w-0 text-xs font-semibold text-slate-300 tabular-nums">
                Bankroll: <strong className="text-white">{formatCompactGc(balance)}</strong>
                <span className="mx-1.5 text-slate-600">·</span>
                <span>
                  Spin Cost:{' '}
                  <strong className="text-amber-200">{formatCompactGc(effectiveSpinCost)}</strong>
                </span>
                <span className="hidden text-slate-400 sm:inline"> · Virtual GC</span>
              </div>

              <div className="flex w-full items-center gap-2 sm:w-auto">
                {autoRemaining > 0 && (
                  <button
                    type="button"
                    onClick={handleStopAuto}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/70 bg-rose-500/25 px-3.5 py-2.5 text-xs font-black text-rose-100 transition hover:bg-rose-500/35"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Stop Auto ({autoRemaining})
                  </button>
                )}

                <button
                  type="button"
                  disabled={spinning || fsActive || effectiveSpinCost > balance}
                  onClick={() => {
                    autoStopRef.current = false
                    void executeSingleSpin()
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#fde047] via-[#fb7185] to-[#c084fc] px-6 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_26px_rgba(251,113,133,0.45)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
                >
                  {spinning || fsActive ? (
                    <>
                      <Pause className="h-4 w-4" />
                      {fsActive ? `Free Spins (${fsSpinsLeft} Left)` : 'Cascading...'}
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      Spin ({formatCompactGc(effectiveSpinCost)})
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Ornate 3-Card Studio Feature Buy Showcase Modal */}
        <AnimatePresence>
          {featureBuyOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              role="dialog"
              aria-modal="true"
              aria-label="Celestial Princess 1000 studio feature buy showcase"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/82 p-3 backdrop-blur-md sm:p-5"
              onClick={() => setFeatureBuyOpen(false)}
            >
              <motion.div
                initial={{ scale: 0.94, y: 12 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.95, y: 8 }}
                onClick={(e) => e.stopPropagation()}
                className="relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl border-2 border-amber-300/65 bg-gradient-to-b from-[#23154b] via-[#131130] to-[#080a19] p-4 text-slate-100 shadow-[0_0_64px_rgba(244,114,182,0.28),0_28px_80px_rgba(0,0,0,0.85)] sm:p-6"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-10 top-0 h-[2px] rounded-full bg-gradient-to-r from-transparent via-amber-300 to-transparent"
                />

                <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
                        <Sparkles className="h-3 w-3" />
                        Studio Feature Buy Showcase
                      </span>
                      <span className="rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                        100% Virtual GC
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-xl font-black text-white sm:text-2xl">
                      Celestial Princess 1000
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-300 tabular-nums">
                      <span className="rounded-lg border border-white/10 bg-black/45 px-2.5 py-1">
                        Base Stake: <strong className="text-white">{formatCredits(stake)}</strong>
                      </span>
                      <span className="rounded-lg border border-amber-300/30 bg-amber-500/10 px-2.5 py-1">
                        Balance: <strong className="text-amber-200">{formatCredits(balance)}</strong>
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeatureBuyOpen(false)}
                    aria-label="Close feature buy showcase"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/12 bg-white/5 text-slate-300 transition hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* 3 Side-by-Side Ornate Feature Buy Cards */}
                <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
                  {/* CARD 1: BOOST ANTE 1.25x */}
                  <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-cyan-400/50 bg-gradient-to-b from-sky-500/18 via-indigo-950/80 to-[#090c1a] p-4 shadow-[0_0_24px_rgba(56,189,248,0.16)]">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-cyan-400 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] text-slate-950">
                          <Flame className="h-3 w-3" />
                          BOOST ANTE
                        </span>
                        <span className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-black text-cyan-200 tabular-nums">
                          1.25×
                        </span>
                      </div>
                      <h3 className="mt-3 text-base font-black text-white">Starlight Double Chance</h3>
                      <p className="mt-1 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                        Doubles Princess Scatter drop rate on the 6×5 grid for faster Free Spins entries.
                      </p>

                      {/* 5-Bolt Volatility Meter */}
                      <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5">
                        <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                          Volatility
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="flex items-center gap-0.5" aria-label="4 of 5 volatility bolts">
                            {[1, 2, 3, 4, 5].map((b) => (
                              <Zap
                                key={b}
                                className={`h-3 w-3 ${b <= 4 ? 'fill-cyan-300 text-cyan-300' : 'text-slate-700'}`}
                              />
                            ))}
                          </span>
                          <span className="text-[9.5px] font-black text-cyan-200">HIGH</span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-300/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100">
                          <Flame className="h-2.5 w-2.5 text-cyan-300" />
                          2× Scatter Chance
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[10px] font-extrabold text-slate-100">
                          Up to 1,000× Bombs
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                      <div className="flex items-baseline justify-between rounded-xl border border-white/10 bg-black/55 px-3 py-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Cost (1.25×)
                        </span>
                        <span className="text-base font-black text-cyan-200 tabular-nums">
                          {formatCredits(anteSpinCost)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={spinning || fsActive || anteSpinCost > balance}
                        onClick={handleActivateBoostAnte}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-3.5 py-2.5 text-xs font-black text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Activate Bonus Feature
                      </button>
                    </div>
                  </div>

                  {/* CARD 2: STANDARD BONUS 100x */}
                  <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-violet-400/70 bg-gradient-to-b from-fuchsia-500/20 via-purple-950/80 to-[#090c1a] p-4 shadow-[0_0_28px_rgba(168,85,247,0.24)]">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-400 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] text-slate-950">
                          <Sparkles className="h-3 w-3" />
                          STANDARD BONUS
                        </span>
                        <span className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                          100×
                        </span>
                      </div>
                      <h3 className="mt-3 text-base font-black text-white">Celestial Free Spins</h3>
                      <p className="mt-1 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                        Triggers 15 Free Spins where every winning Winged Heart bomb stacks permanently.
                      </p>

                      {/* 5-Bolt Volatility Meter */}
                      <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5">
                        <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                          Volatility
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="flex items-center gap-0.5" aria-label="5 of 5 volatility bolts">
                            {[1, 2, 3, 4, 5].map((b) => (
                              <Zap
                                key={b}
                                className="h-3 w-3 fill-violet-300 text-violet-300"
                              />
                            ))}
                          </span>
                          <span className="text-[9.5px] font-black text-violet-200">EXTREME</span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-violet-300/40 bg-violet-500/18 px-2 py-0.5 text-[10px] font-extrabold text-violet-100">
                          <Sparkles className="h-2.5 w-2.5 text-amber-300" />
                          4 Guaranteed Scatters
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-rose-300/35 bg-rose-500/15 px-2 py-0.5 text-[10px] font-extrabold text-rose-100">
                          15 FS · Sticky Global Mult
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                      <div className="flex items-baseline justify-between rounded-xl border border-white/10 bg-black/55 px-3 py-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Cost (100×)
                        </span>
                        <span className="text-base font-black text-amber-200 tabular-nums">
                          {formatCredits(featureBuyCost)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={spinning || fsActive || featureBuyCost > balance}
                        onClick={() => void handleFeatureBuy('standard')}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-400 via-fuchsia-400 to-rose-400 px-3.5 py-2.5 text-xs font-black text-slate-950 shadow-[0_0_18px_rgba(192,132,252,0.42)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Activate Bonus Feature
                      </button>
                    </div>
                  </div>

                  {/* CARD 3: SUPER / EPIC BONUS 250x */}
                  <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-amber-300/85 bg-gradient-to-b from-amber-500/24 via-rose-950/70 to-[#090c1a] p-4 shadow-[0_0_36px_rgba(251,191,36,0.28)]">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-yellow-200 to-transparent"
                    />
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-300 to-yellow-400 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.5)]">
                          <Crown className="h-3 w-3" />
                          SUPER / EPIC BONUS
                        </span>
                        <span className="rounded-md border border-amber-300/40 bg-black/55 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                          250×
                        </span>
                      </div>
                      <h3 className="mt-3 text-base font-black text-white">Sovereign Starlight Super</h3>
                      <p className="mt-1 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                        Lands 5 Princess Scatters + launches 15 Free Spins pre-charged at a 10× Sticky Multiplier!
                      </p>

                      {/* 5-Bolt Volatility Meter */}
                      <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-300/25 bg-black/45 px-2.5 py-1.5">
                        <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                          Volatility
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="flex items-center gap-0.5" aria-label="5 of 5 volatility bolts">
                            {[1, 2, 3, 4, 5].map((b) => (
                              <Zap
                                key={b}
                                className="h-3 w-3 fill-amber-300 text-amber-300 drop-shadow-[0_0_6px_rgba(251,191,36,0.85)]"
                              />
                            ))}
                          </span>
                          <span className="text-[9.5px] font-black text-amber-200">EXTREME</span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300/45 bg-amber-500/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-100">
                          <Sparkles className="h-2.5 w-2.5 text-amber-300" />
                          5 Guaranteed Scatters
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300/50 bg-amber-400/20 px-2 py-0.5 text-[10px] font-extrabold text-yellow-100">
                          <Star className="h-2.5 w-2.5 text-yellow-300" />
                          {SUPER_FS_START_MULT}× Start Multiplier
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                      <div className="flex items-baseline justify-between rounded-xl border border-amber-300/25 bg-black/55 px-3 py-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Cost (250×)
                        </span>
                        <span className="text-base font-black text-amber-200 tabular-nums">
                          {formatCredits(superFeatureBuyCost)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={spinning || fsActive || superFeatureBuyCost > balance}
                        onClick={() => void handleFeatureBuy('super')}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 via-yellow-400 to-orange-400 px-3.5 py-2.5 text-xs font-black text-slate-950 shadow-[0_0_22px_rgba(251,191,36,0.5)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Activate Bonus Feature
                      </button>
                    </div>
                  </div>
                </div>

                <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  Uses virtual GC credits only. No real money is wagered or paid out.
                </p>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Celestial Paytable & Rules Modal */}
        <AnimatePresence>
          {paytableOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm"
              onClick={() => setPaytableOpen(false)}
            >
              <motion.div
                initial={{ scale: 0.94, y: 12 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.95, y: 8 }}
                onClick={(e) => e.stopPropagation()}
                className="max-h-[86vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-amber-300/50 bg-gradient-to-b from-indigo-950 to-slate-950 p-4 text-slate-100 shadow-2xl sm:p-5"
              >
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-black text-amber-200">
                      <Trophy className="h-4 w-4 text-amber-300" />
                      Celestial Princess 1000 · Paytable &amp; Mechanics
                    </h2>
                    <p className="text-[11px] font-semibold text-slate-400">
                      6×5 Scatter-Pay Cascade Tumble · 8+ matching jewels anywhere pay · ~96.5% Calibrated RTP
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPaytableOpen(false)}
                    aria-label="Close paytable"
                    className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {REGULAR_IDS.map((id) => {
                    const meta = SYMBOL_META[id]
                    const pays = meta.pays!
                    return (
                      <div
                        key={id}
                        className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-slate-900/75 p-2"
                      >
                        <div className="h-11 w-11 shrink-0">
                          <CelestialSymbolArt id={id} mult={0} />
                        </div>
                        <div className="min-w-0 text-[10.5px] leading-tight tabular-nums">
                          <span className="block truncate font-black" style={{ color: meta.accent }}>
                            {meta.name}
                          </span>
                          <span className="block text-slate-300">8–9: {pays[0]}×</span>
                          <span className="block text-slate-200">10–11: {pays[1]}×</span>
                          <span className="block font-bold text-amber-200">12+: {pays[2]}×</span>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-xl border border-amber-300/35 bg-amber-500/10 p-3 text-xs">
                    <strong className="block text-amber-200">Princess Scatter (4+ Triggers 15 FS)</strong>
                    <p className="mt-1 text-slate-300">
                      Pays 3× (4), 5× (5), or 100× (6+) anywhere on the 6×5 grid and awards 15 Celestial Free Spins. Landing 3+ Scatters during Free Spins retriggers +5 extra spins.
                    </p>
                  </div>
                  <div className="rounded-xl border border-rose-300/35 bg-rose-500/10 p-3 text-xs">
                    <strong className="block text-rose-200">Winged Heart Multiplier Bombs (2×–1000×)</strong>
                    <p className="mt-1 text-slate-300">
                      All landed multiplier hearts sum and beam into the Total Multiplier orb at cascade end. In Free Spins, every winning bomb permanently adds to the Sticky Global Multiplier!
                    </p>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimeCutInOverlay
        payload={cutInPayload}
        onComplete={() => setCutInPayload(null)}
        reducedMotion={reducedMotion}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        roundKey={bigWin?.key}
        gameSlug="celestial-princess"
        gameTitle="Celestial Princess 1000"
        mascotUrl={PRINCESS_ART_URL}
        isMidGame={isBigWinMidGame}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => {
          setBigWin(null)
          if (!spinning && !fsActive) setPrincessMood('idle')
        }}
      />
    </GameWorkspace>
  )
}

export default CelestialPrincessGame
