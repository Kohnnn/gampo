import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  BookOpen,
  Crown,
  Flame,
  Heart,
  HelpCircle,
  Infinity as InfinityIcon,
  Minus,
  Moon,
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
// Types & Calibrated Constants (~96.5% RTP Base & ~96.2% across all 3 80× Buys)
// ---------------------------------------------------------------------------

const GAME_SLUG: GameSlug = 'moonlight-trinity'
const BASE_RTP_PCT = 96.5
const GRID_SIZE = 5
const MAX_CASCADE_MULT = 20
const MAX_WIN_MULT = 5_000
const GRID_CLEAR_BONUS_MULT = 50
const TRINITY_OVERDRIVE_BUY_MULT = 25
const FEATURE_BUY_MULT = 80
const SUPER_FEATURE_BUY_MULT = 180
const SUPER_FS_START_MULT = 5
const SUPER_FS_EXTRA_SPINS = 2
const MAX_FS_SPINS_CAP = 20
// Calibrated disciplined Strict-mode cadence (~30.5% hit rate, ~95.5% total RTP & ~0.88-0.96 Feature Buy return)
const BASE_NATURAL_GRID_CHANCE = 0.36
const FS_NATURAL_GRID_CHANCE = 0.08
const BASE_GIRL_POWER_CHANCE = 0.14

type HeroineId = 'ruby' | 'sapphire' | 'amethyst'
type LowSymbolId = 'star-bell' | 'crimson-heart' | 'lunar-ribbon' | 'storm-crystal'
type HeroineSymbolId = 'ruby-emblem' | 'sapphire-emblem' | 'amethyst-emblem'
type SymbolId = HeroineSymbolId | LowSymbolId | 'wild'
type PayKey = SymbolId | 'mixed-heroine'
type AutoSpinPreset = 0 | 10 | 25 | 50 | 100

interface GridTile {
  uid: number
  id: SymbolId
  isNew?: boolean
  fallSteps?: number
  dropSeq?: number
}

type BoardGrid = Array<Array<GridTile | null>>

interface LineMatch {
  payKey: PayKey
  length: 3 | 4 | 5
  cells: Array<{ r: number; c: number }>
  baseMult: number
}

interface SpellEffectInfo {
  heroine: HeroineId
  headline: string
  detail: string
  affectedCoords: Set<string>
  beamColor: string
}

interface PendingBonusTrigger {
  baseStake: number
  entryCostGc: number
  preBonusWonGc: number
  receipt: FairnessReceipt
  fromBuy: boolean
  clearBonusAwarded: boolean
  startMult?: number
  extraSpins?: number
}

interface AdaptiveStakeOption {
  label: string
  amount: number
  isPct?: boolean
}

interface HeroineSpec {
  id: HeroineId
  name: string
  spellName: string
  spellDesc: string
  artUrl: string
  winArtUrl: string
  accent: string
  secondary: string
  glow: string
  badgeBg: string
  stageGrad: string
  fsSpins: number
  fsRetrigger: number
  fsVolatility: string
  idleLine: string
  castLine: string
  hypeLines: readonly string[]
}

const HEROINE_ORDER: readonly HeroineId[] = ['ruby', 'sapphire', 'amethyst']

const HEROINES: Record<HeroineId, HeroineSpec> = {
  ruby: {
    id: 'ruby',
    name: 'Ruby',
    spellName: 'Love Spell',
    spellDesc: 'Transforms one symbol set across the grid into a higher-paying symbol!',
    artUrl: '/assets/games/slots/mascots/trinity-ruby.webp',
    winArtUrl: '/assets/games/slots/mascots/trinity-ruby-win.webp',
    accent: '#fb7185',
    secondary: '#fbbf24',
    glow: 'rgba(244, 63, 94, 0.52)',
    badgeBg: 'from-rose-600/35 to-amber-500/25 border-rose-400/60 text-rose-100',
    stageGrad: 'radial-gradient(circle_at_50%_40%,rgba(244,63,94,0.34),rgba(136,19,55,0.22)_54%,rgba(12,10,32,0.92)_100%)',
    fsSpins: 4,
    fsRetrigger: 3,
    fsVolatility: 'High Volatility',
    idleLine: 'Feel the crimson heartlight!',
    castLine: 'Love Spell! Transform & shine!',
    hypeLines: [
      'Crimson Heartlight at Full Bloom! ♥',
      'Love Spell Ready — Clear the Grid!',
      'Ignite the Trinity Meter Together!',
    ],
  },
  sapphire: {
    id: 'sapphire',
    name: 'Sapphire',
    spellName: 'Star Spell',
    spellDesc: 'Summons 1–2 luminous Crescent Moon Wilds directly onto the crystal grid!',
    artUrl: '/assets/games/slots/mascots/trinity-sapphire.webp',
    winArtUrl: '/assets/games/slots/mascots/trinity-sapphire-win.webp',
    accent: '#38bdf8',
    secondary: '#fde047',
    glow: 'rgba(56, 189, 248, 0.52)',
    badgeBg: 'from-sky-500/35 to-amber-400/25 border-sky-400/60 text-sky-100',
    stageGrad: 'radial-gradient(circle_at_50%_40%,rgba(56,189,248,0.34),rgba(30,58,138,0.26)_54%,rgba(12,10,32,0.92)_100%)',
    fsSpins: 5,
    fsRetrigger: 3,
    fsVolatility: 'Balanced Volatility',
    idleLine: 'Starlight guides every drop!',
    castLine: 'Star Spell! Crescent Wilds descend!',
    hypeLines: [
      'Crescent Wilds Align in Starlight! ★',
      'Star Spell Charged — Watch the Center!',
      'Every Drop Builds Our 20× Chain!',
    ],
  },
  amethyst: {
    id: 'amethyst',
    name: 'Amethyst',
    spellName: 'Storm Spell',
    spellDesc: 'Zaps & clears 2 low-paying symbol sets off the grid to ignite a massive cascade!',
    artUrl: '/assets/games/slots/mascots/trinity-amethyst.webp',
    winArtUrl: '/assets/games/slots/mascots/trinity-amethyst-win.webp',
    accent: '#c084fc',
    secondary: '#22d3ee',
    glow: 'rgba(168, 85, 247, 0.54)',
    badgeBg: 'from-purple-600/35 to-cyan-500/25 border-purple-400/60 text-purple-100',
    stageGrad: 'radial-gradient(circle_at_50%_40%,rgba(168,85,247,0.35),rgba(34,211,238,0.18)_54%,rgba(12,10,32,0.92)_100%)',
    fsSpins: 8,
    fsRetrigger: 2,
    fsVolatility: 'Steady Cascades',
    idleLine: 'Lightning clears the night sky!',
    castLine: 'Storm Spell! Clear the shadows!',
    hypeLines: [
      'Arcane Storm Ready to Sweep the Grid! ⚡',
      'Clear the Shadows for +50× Lunar Bonus!',
      'Thunder & Moonlight Unite!',
    ],
  },
}

const LOW_SYMBOLS: readonly LowSymbolId[] = [
  'star-bell',
  'crimson-heart',
  'lunar-ribbon',
  'storm-crystal',
]

const HEROINE_SYMBOLS: readonly HeroineSymbolId[] = [
  'ruby-emblem',
  'sapphire-emblem',
  'amethyst-emblem',
]

const SYMBOL_RANK: Record<Exclude<SymbolId, 'wild'>, number> = {
  'storm-crystal': 1,
  'lunar-ribbon': 2,
  'crimson-heart': 3,
  'star-bell': 4,
  'amethyst-emblem': 5,
  'sapphire-emblem': 6,
  'ruby-emblem': 7,
}

// Calibrated Strict-mode Paytable (~30.2% hit rate, ~96.4% total RTP; multipliers of base stake for [3, 4, 5] matches)
const PAYTABLE: Record<PayKey, readonly [number, number, number]> = {
  wild: [2.0, 5.9, 39.0],
  'ruby-emblem': [0.68, 2.0, 10.3],
  'sapphire-emblem': [0.68, 2.0, 10.3],
  'amethyst-emblem': [0.68, 2.0, 10.3],
  'mixed-heroine': [0.315, 0.91, 4.1],
  'star-bell': [0.25, 0.64, 2.85],
  'crimson-heart': [0.25, 0.64, 2.85],
  'lunar-ribbon': [0.158, 0.45, 2.05],
  'storm-crystal': [0.158, 0.45, 2.05],
}

const SYMBOL_LABELS: Record<
  SymbolId,
  { name: string; short: string; assetUrl: string; accent: string; bg: string }
> = {
  wild: {
    name: 'Crescent Wild',
    short: 'Wild',
    assetUrl: '/assets/games/slots/trinity/wild-moon.webp',
    accent: '#fef08a',
    bg: 'from-amber-300/35 via-yellow-500/25 to-indigo-950/75',
  },
  'ruby-emblem': {
    name: 'Ruby Emblem',
    short: 'Ruby',
    assetUrl: '/assets/games/slots/trinity/ruby.webp',
    accent: '#fb7185',
    bg: 'from-rose-500/28 via-red-600/18 to-slate-950/65',
  },
  'sapphire-emblem': {
    name: 'Sapphire Emblem',
    short: 'Sapphire',
    assetUrl: '/assets/games/slots/trinity/sapphire.webp',
    accent: '#38bdf8',
    bg: 'from-sky-500/28 via-blue-600/18 to-slate-950/65',
  },
  'amethyst-emblem': {
    name: 'Amethyst Emblem',
    short: 'Amethyst',
    assetUrl: '/assets/games/slots/trinity/amethyst.webp',
    accent: '#c084fc',
    bg: 'from-purple-500/28 via-violet-600/18 to-slate-950/65',
  },
  'star-bell': {
    name: 'Golden Bell',
    short: 'Bell',
    assetUrl: '/assets/games/slots/trinity/bell.webp',
    accent: '#facc15',
    bg: 'from-amber-500/20 via-yellow-600/10 to-slate-950/65',
  },
  'crimson-heart': {
    name: 'Love Charm',
    short: 'Heart',
    assetUrl: '/assets/games/slots/trinity/heart.webp',
    accent: '#f43f5e',
    bg: 'from-pink-500/20 via-rose-600/10 to-slate-950/65',
  },
  'lunar-ribbon': {
    name: 'Star Ribbon',
    short: 'Ribbon',
    assetUrl: '/assets/games/slots/trinity/star.webp',
    accent: '#60a5fa',
    bg: 'from-blue-500/20 via-sky-600/10 to-slate-950/65',
  },
  'storm-crystal': {
    name: 'Storm Prism',
    short: 'Prism',
    assetUrl: '/assets/games/slots/trinity/prism.webp',
    accent: '#22d3ee',
    bg: 'from-cyan-500/20 via-purple-600/10 to-slate-950/65',
  },
}

// Deterministic moonlit stardust coordinates
const MOONLIT_STARS: ReadonlyArray<{ left: string; top: string; size: number; delay: number; dur: number }> = [
  { left: '8%', top: '14%', size: 4, delay: 0.2, dur: 4.0 },
  { left: '19%', top: '24%', size: 3, delay: 1.1, dur: 4.8 },
  { left: '34%', top: '9%', size: 5, delay: 0.6, dur: 4.4 },
  { left: '49%', top: '17%', size: 3.5, delay: 1.7, dur: 5.1 },
  { left: '66%', top: '11%', size: 4.5, delay: 0.4, dur: 4.2 },
  { left: '81%', top: '22%', size: 5, delay: 1.4, dur: 4.6 },
  { left: '92%', top: '14%', size: 3.5, delay: 2.0, dur: 5.0 },
  { left: '14%', top: '78%', size: 4, delay: 0.9, dur: 4.5 },
  { left: '88%', top: '74%', size: 4.5, delay: 1.6, dur: 4.7 },
]

// Deterministic radial shatter sparkle vectors for match-3 crystal pops (ZERO non-deterministic RNG)
const TRINITY_SHATTER_SPARKLES: ReadonlyArray<{
  dx: number
  dy: number
  color: string
  delay: number
}> = [
  { dx: 0, dy: -26, color: '#fef08a', delay: 0.0 },
  { dx: 22, dy: -13, color: '#ffffff', delay: 0.015 },
  { dx: 22, dy: 13, color: '#c084fc', delay: 0.03 },
  { dx: 0, dy: 26, color: '#38bdf8', delay: 0.01 },
  { dx: -22, dy: 13, color: '#fb7185', delay: 0.025 },
  { dx: -22, dy: -13, color: '#ffffff', delay: 0.04 },
]

// Deterministic 8-ray golden-violet Wild Forge star sparks when a 3-match spawns a Crescent Wild
const WILD_FORGE_STAR_SPARKS: ReadonlyArray<{
  angleDeg: number
  color: string
  delay: number
}> = [
  { angleDeg: 0, color: '#fef08a', delay: 0.0 },
  { angleDeg: 45, color: '#c084fc', delay: 0.014 },
  { angleDeg: 90, color: '#ffffff', delay: 0.008 },
  { angleDeg: 135, color: '#fde047', delay: 0.022 },
  { angleDeg: 180, color: '#c084fc', delay: 0.012 },
  { angleDeg: 225, color: '#ffffff', delay: 0.026 },
  { angleDeg: 270, color: '#fde047', delay: 0.006 },
  { angleDeg: 315, color: '#e879f9', delay: 0.018 },
]

// Deterministic floating moonlit stardust motes for the grounded 3-Heroine stage
const TRINITY_STAGE_DUST: ReadonlyArray<{
  left: string
  bottom: string
  size: number
  delay: number
  dur: number
}> = [
  { left: '15%', bottom: '18%', size: 4, delay: 0.0, dur: 4.3 },
  { left: '84%', bottom: '24%', size: 4.5, delay: 0.9, dur: 4.9 },
  { left: '22%', bottom: '48%', size: 3.5, delay: 1.5, dur: 4.4 },
  { left: '78%', bottom: '54%', size: 4, delay: 0.4, dur: 5.1 },
  { left: '34%', bottom: '12%', size: 3, delay: 1.8, dur: 4.2 },
  { left: '66%', bottom: '15%', size: 3.5, delay: 1.1, dur: 4.7 },
]

// ---------------------------------------------------------------------------
// Provably-Fair RNG & 5×5 Gravity Grid Engine (100% nextFloat / nextRoll)
// ---------------------------------------------------------------------------

let tileUidCounter = 1
function nextTileUid(): number {
  tileUidCounter += 1
  return tileUidCounter
}

let gravityDropSeqCounter = 1
function nextGravityDropSeq(): number {
  gravityDropSeqCounter += 1
  return gravityDropSeqCounter
}

function isHeroineSymbol(id: SymbolId): id is HeroineSymbolId {
  return id === 'ruby-emblem' || id === 'sapphire-emblem' || id === 'amethyst-emblem'
}

function isLowSymbol(id: SymbolId): id is LowSymbolId {
  return (
    id === 'star-bell' ||
    id === 'crimson-heart' ||
    id === 'lunar-ribbon' ||
    id === 'storm-crystal'
  )
}

function drawRegularSymbol(
  scope: string,
  highBoost: number,
  forbidden?: ReadonlySet<Exclude<SymbolId, 'wild'>>,
): Exclude<SymbolId, 'wild'> {
  const hw = 8.2 * Math.min(1.12, highBoost)
  const lw = 18.85
  const allWeights: ReadonlyArray<readonly [Exclude<SymbolId, 'wild'>, number]> = [
    ['ruby-emblem', hw],
    ['sapphire-emblem', hw],
    ['amethyst-emblem', hw],
    ['star-bell', lw],
    ['crimson-heart', lw],
    ['lunar-ribbon', lw],
    ['storm-crystal', lw],
  ]
  const filtered = forbidden && forbidden.size > 0
    ? allWeights.filter(([id]) => !forbidden.has(id))
    : allWeights
  const weights = filtered.length > 0 ? filtered : allWeights
  let total = 0
  for (const [, w] of weights) total += w
  let r = nextFloat(scope) * total
  for (const [id, w] of weights) {
    r -= w
    if (r <= 0) return id
  }
  return weights[weights.length - 1][0]
}

function createFreshGrid(scope: string, highBoost: number, naturalMatchChance = 1): BoardGrid {
  const allowNatural = naturalMatchChance >= 1 || nextFloat(`${scope}:cadence`) < naturalMatchChance
  if (allowNatural) {
    return Array.from({ length: GRID_SIZE }, (_, r) =>
      Array.from({ length: GRID_SIZE }, (_, c) => ({
        uid: nextTileUid(),
        id: drawRegularSymbol(`${scope}:r${r}:c${c}`, highBoost),
        isNew: true,
        fallSteps: 0,
      })),
    )
  }

  // Provably-fair anti-clump deal avoids accidental initial 3-in-a-row micro-matches on dead base cadence
  const grid: BoardGrid = Array.from({ length: GRID_SIZE }, () =>
    Array.from({ length: GRID_SIZE }, () => null),
  )
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      const forbidden = new Set<Exclude<SymbolId, 'wild'>>()
      if (c >= 2) {
        const a = grid[r][c - 2]?.id
        const b = grid[r][c - 1]?.id
        if (a && b && a !== 'wild' && b !== 'wild') {
          if (a === b) forbidden.add(a)
          if (isHeroineSymbol(a) && isHeroineSymbol(b)) {
            forbidden.add('ruby-emblem')
            forbidden.add('sapphire-emblem')
            forbidden.add('amethyst-emblem')
          }
        }
      }
      if (r >= 2) {
        const a = grid[r - 2][c]?.id
        const b = grid[r - 1][c]?.id
        if (a && b && a !== 'wild' && b !== 'wild') {
          if (a === b) forbidden.add(a)
          if (isHeroineSymbol(a) && isHeroineSymbol(b)) {
            forbidden.add('ruby-emblem')
            forbidden.add('sapphire-emblem')
            forbidden.add('amethyst-emblem')
          }
        }
      }
      grid[r][c] = {
        uid: nextTileUid(),
        id: drawRegularSymbol(`${scope}:r${r}:c${c}`, highBoost, forbidden),
        isNew: true,
        fallSteps: 0,
      }
    }
  }
  return grid
}

function createOpeningGrid(): BoardGrid {
  const layout: SymbolId[][] = [
    ['ruby-emblem', 'star-bell', 'sapphire-emblem', 'lunar-ribbon', 'amethyst-emblem'],
    ['crimson-heart', 'wild', 'ruby-emblem', 'storm-crystal', 'star-bell'],
    ['sapphire-emblem', 'lunar-ribbon', 'wild', 'amethyst-emblem', 'crimson-heart'],
    ['storm-crystal', 'amethyst-emblem', 'star-bell', 'wild', 'sapphire-emblem'],
    ['ruby-emblem', 'crimson-heart', 'storm-crystal', 'lunar-ribbon', 'ruby-emblem'],
  ]
  return layout.map((row) => row.map((id) => ({ uid: nextTileUid(), id })))
}

function cloneBoard(board: BoardGrid): BoardGrid {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)))
}

function evaluateLine(cells: Array<{ r: number; c: number; tile: GridTile | null }>): LineMatch[] {
  const matches: LineMatch[] = []
  const covered = new Set<number>()

  for (let len = 5 as 5 | 4 | 3; len >= 3; len = (len - 1) as 5 | 4 | 3) {
    for (let start = 0; start <= GRID_SIZE - len; start += 1) {
      const slice = cells.slice(start, start + len)
      if (slice.some((entry) => !entry.tile)) continue

      let anyCovered = false
      for (let i = start; i < start + len; i += 1) {
        if (covered.has(i)) anyCovered = true
      }
      if (anyCovered) continue

      const nonWilds = slice.filter((entry) => entry.tile!.id !== 'wild')
      let payKey: PayKey | null = null
      if (nonWilds.length === 0) {
        payKey = 'wild'
      } else {
        const firstId = nonWilds[0].tile!.id
        if (nonWilds.every((entry) => entry.tile!.id === firstId)) {
          payKey = firstId
        } else if (nonWilds.every((entry) => isHeroineSymbol(entry.tile!.id))) {
          payKey = 'mixed-heroine'
        }
      }

      if (payKey) {
        const tier = len === 5 ? 2 : len === 4 ? 1 : 0
        matches.push({
          payKey,
          length: len,
          cells: slice.map((entry) => ({ r: entry.r, c: entry.c })),
          baseMult: PAYTABLE[payKey][tier],
        })
        for (let i = start; i < start + len; i += 1) covered.add(i)
      }
    }
  }
  return matches
}

function findBoardMatches(board: BoardGrid): LineMatch[] {
  const matches: LineMatch[] = []
  // Horizontal rows
  for (let r = 0; r < GRID_SIZE; r += 1) {
    const row = Array.from({ length: GRID_SIZE }, (_, c) => ({ r, c, tile: board[r][c] }))
    matches.push(...evaluateLine(row))
  }
  // Vertical columns
  for (let c = 0; c < GRID_SIZE; c += 1) {
    const col = Array.from({ length: GRID_SIZE }, (_, r) => ({ r, c, tile: board[r][c] }))
    matches.push(...evaluateLine(col))
  }
  return matches
}

function applyGravityNoRefill(board: BoardGrid): BoardGrid {
  const next = cloneBoard(board)
  const seq = nextGravityDropSeq()
  for (let c = 0; c < GRID_SIZE; c += 1) {
    const col: Array<{ tile: GridTile; oldRow: number }> = []
    for (let r = GRID_SIZE - 1; r >= 0; r -= 1) {
      const tile = next[r][c]
      if (tile) col.push({ tile, oldRow: r })
    }
    for (let r = GRID_SIZE - 1; r >= 0; r -= 1) {
      const entry = col[GRID_SIZE - 1 - r]
      if (entry) {
        const fallen = Math.max(0, r - entry.oldRow)
        next[r][c] = {
          ...entry.tile,
          isNew: false,
          fallSteps: fallen,
          dropSeq: fallen > 0 ? seq : entry.tile.dropSeq,
        }
      } else {
        next[r][c] = null
      }
    }
  }
  return next
}

function checkAndFinalizeClear(board: BoardGrid): { cleared: boolean; board: BoardGrid } {
  let total = 0
  let nonWild = 0
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      const tile = board[r][c]
      if (tile) {
        total += 1
        if (tile.id !== 'wild') nonWild += 1
      }
    }
  }
  if (total === 0) return { cleared: true, board }
  if (nonWild === 0) {
    // Remaining tiles are pure Crescent Wilds -> full board clear!
    const empty: BoardGrid = Array.from({ length: GRID_SIZE }, () =>
      Array.from({ length: GRID_SIZE }, () => null),
    )
    return { cleared: true, board: empty }
  }
  return { cleared: false, board }
}

function applyHeroineSpell(params: {
  board: BoardGrid
  heroine: HeroineId
  boosted: boolean
  scope: string
}): { board: BoardGrid; info: SpellEffectInfo | null } {
  const { heroine, boosted, scope } = params
  const next = cloneBoard(params.board)
  const affectedCoords = new Set<string>()

  if (heroine === 'ruby') {
    const present = new Set<Exclude<SymbolId, 'wild'>>()
    for (let r = 0; r < GRID_SIZE; r += 1) {
      for (let c = 0; c < GRID_SIZE; c += 1) {
        const t = next[r][c]
        if (t && t.id !== 'wild') present.add(t.id)
      }
    }
    const list = Array.from(present)
    if (list.length < 2) return { board: next, info: null }
    const sorted = [...list].sort((a, b) => SYMBOL_RANK[a] - SYMBOL_RANK[b])
    const fromCandidates = sorted.slice(0, sorted.length - 1)
    const fromSym =
      fromCandidates[Math.floor(nextFloat(`${scope}:r-from`) * fromCandidates.length)]
    const higherTargets = sorted.filter((s) => SYMBOL_RANK[s] > SYMBOL_RANK[fromSym])
    const toSym =
      higherTargets[Math.floor(nextFloat(`${scope}:r-to`) * higherTargets.length)]

    for (let r = 0; r < GRID_SIZE; r += 1) {
      for (let c = 0; c < GRID_SIZE; c += 1) {
        const t = next[r][c]
        if (t && t.id === fromSym) {
          next[r][c] = { uid: nextTileUid(), id: toSym }
          affectedCoords.add(`${r},${c}`)
        }
      }
    }
    return {
      board: next,
      info: {
        heroine: 'ruby',
        headline: 'RUBY · LOVE SPELL!',
        detail: `Transformed ${SYMBOL_LABELS[fromSym].name} → ${SYMBOL_LABELS[toSym].name}!`,
        affectedCoords,
        beamColor: '#fb7185',
      },
    }
  }

  if (heroine === 'sapphire') {
    const candidates: Array<[number, number]> = []
    for (let r = 0; r < GRID_SIZE; r += 1) {
      for (let c = 0; c < GRID_SIZE; c += 1) {
        const t = next[r][c]
        if (t && t.id !== 'wild') candidates.push([r, c])
      }
    }
    if (candidates.length === 0) return { board: next, info: null }
    const spawnCount = Math.min(
      candidates.length,
      boosted ? 2 : nextFloat(`${scope}:s-cnt`) < 0.65 ? 2 : 1,
    )
    for (let i = 0; i < spawnCount; i += 1) {
      const idx = Math.floor(nextFloat(`${scope}:s-pos:${i}`) * candidates.length)
      const [r, c] = candidates.splice(idx, 1)[0]
      next[r][c] = { uid: nextTileUid(), id: 'wild' }
      affectedCoords.add(`${r},${c}`)
    }
    return {
      board: next,
      info: {
        heroine: 'sapphire',
        headline: 'SAPPHIRE · STAR SPELL!',
        detail: `Spawned ${spawnCount} luminous Crescent Moon Wild${spawnCount > 1 ? 's' : ''}!`,
        affectedCoords,
        beamColor: '#38bdf8',
      },
    }
  }

  // Amethyst Storm Spell — zaps & clears 2 low-paying symbol sets!
  const lowPresent = new Set<LowSymbolId>()
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      const t = next[r][c]
      if (t && isLowSymbol(t.id)) lowPresent.add(t.id)
    }
  }
  const lows = Array.from(lowPresent)
  if (lows.length === 0) return { board: next, info: null }
  const removeCount = Math.min(2, lows.length)
  const chosen: LowSymbolId[] = []
  for (let i = 0; i < removeCount; i += 1) {
    const idx = Math.floor(nextFloat(`${scope}:a-pick:${i}`) * lows.length)
    chosen.push(lows.splice(idx, 1)[0])
  }
  const chosenSet = new Set<SymbolId>(chosen)
  for (let r = 0; r < GRID_SIZE; r += 1) {
    for (let c = 0; c < GRID_SIZE; c += 1) {
      const t = next[r][c]
      if (t && chosenSet.has(t.id)) {
        affectedCoords.add(`${r},${c}`)
        next[r][c] = null
      }
    }
  }
  const dropped = applyGravityNoRefill(next)
  return {
    board: dropped,
    info: {
      heroine: 'amethyst',
      headline: 'AMETHYST · STORM SPELL!',
      detail: `Zapped ${chosen.map((s) => SYMBOL_LABELS[s].short).join(' & ')} off the grid!`,
      affectedCoords,
      beamColor: '#c084fc',
    },
  }
}

function resolveMoonlightCascadesSync(params: {
  startBoard: BoardGrid
  startMult: number
  startMeter: number
  chargeMeter: boolean
}): {
  board: BoardGrid
  mult: number
  meter: number
  wonMult: number
  steps: number
  cleared: boolean
} {
  let curBoard = cloneBoard(params.startBoard)
  let mult = params.startMult
  let meter = params.startMeter
  let wonMult = 0
  let steps = 0

  while (steps < 25) {
    const matches = findBoardMatches(curBoard)
    if (matches.length === 0) break

    steps += 1
    const toClear = new Set<string>()
    const toSpawnWild = new Set<string>()
    let stepWinMult = 0
    let meterAdded = 0

    for (const m of matches) {
      stepWinMult = round2(stepWinMult + m.baseMult * mult)
      if (params.chargeMeter && (isHeroineSymbol(m.payKey as SymbolId) || m.payKey === 'mixed-heroine')) {
        const segAdd = m.length === 5 ? 3 : m.length === 4 ? 2 : 1
        meterAdded += segAdd
      }
      for (const cell of m.cells) {
        toClear.add(`${cell.r},${cell.c}`)
      }
      if (m.length === 3 && m.payKey !== 'wild') {
        const mid = m.cells[1]
        if (curBoard[mid.r][mid.c]?.id !== 'wild') {
          toSpawnWild.add(`${mid.r},${mid.c}`)
        }
      }
    }

    wonMult = round2(wonMult + stepWinMult)
    if (meterAdded > 0) {
      meter = Math.min(3, meter + meterAdded)
    }

    for (const coord of toClear) {
      const [rStr, cStr] = coord.split(',')
      const r = Number(rStr)
      const c = Number(cStr)
      curBoard[r][c] = toSpawnWild.has(coord)
        ? { uid: nextTileUid(), id: 'wild' }
        : null
    }

    curBoard = applyGravityNoRefill(curBoard)
    mult = Math.min(MAX_CASCADE_MULT, mult + 1)

    const clearCheck = checkAndFinalizeClear(curBoard)
    if (clearCheck.cleared) {
      return { board: clearCheck.board, mult, meter, wonMult, steps, cleared: true }
    }
  }

  const finalCheck = checkAndFinalizeClear(curBoard)
  return {
    board: finalCheck.cleared ? finalCheck.board : curBoard,
    mult,
    meter,
    wonMult,
    steps,
    cleared: finalCheck.cleared,
  }
}

export interface MoonlightBonusSimResult {
  costGc: number
  payoutGc: number
  returnRatio: number
  winMult: number
  spinsPlayed: number
  finalCascadeMult: number
  heroine: HeroineId
  capped: boolean
  maxWinMult: number
}

/**
 * Pure deterministic simulation of a full Moonlight Trinity Feature-Buy bonus round
 * (80× Standard / 180× Super with chosen heroine, guaranteed spells & persistent multiplier).
 */
export function simulateMoonlightBonusRound(
  stake: number,
  oddsMode: ReturnType<typeof oddsModeStore.getState>['mode'] = 'strict',
  heroine: HeroineId = 'sapphire',
  tier: 'standard' | 'super' = 'standard',
): MoonlightBonusSimResult {
  const safeStake = round2(Math.max(0.01, stake))
  const isSuper = tier === 'super'
  const costGc = round2(safeStake * (isSuper ? SUPER_FEATURE_BUY_MULT : FEATURE_BUY_MULT))
  const maxCapGc = round2(MAX_WIN_MULT * safeStake)
  const spec = HEROINES[heroine]
  const receipt = nextRoll(isSuper ? 'moonlight-trinity:super-buy' : 'moonlight-trinity:buy')
  const mods = oddsSlotWeightModifiers(oddsMode)

  let spinsLeft = Math.min(MAX_FS_SPINS_CAP, spec.fsSpins + (isSuper ? SUPER_FS_EXTRA_SPINS : 0))
  let totalAwarded = spinsLeft
  let persistentMult = isSuper ? SUPER_FS_START_MULT : 1
  let meter = 0
  let cumulativeGc = 0
  let spinIndex = 0

  while (spinsLeft > 0 && cumulativeGc < maxCapGc) {
    spinsLeft -= 1
    spinIndex += 1

    const fresh = createFreshGrid(
      `mt:${receipt.nonce}:fs:${heroine}:${spinIndex}`,
      mods.highPayBoost,
      FS_NATURAL_GRID_CHANCE,
    )

    const res = resolveMoonlightCascadesSync({
      startBoard: fresh,
      startMult: persistentMult,
      startMeter: meter,
      chargeMeter: true,
    })

    let spinMultWon = res.wonMult
    persistentMult = res.mult
    meter = res.meter
    let cleared = res.cleared

    if (!cleared) {
      const spellOut = applyHeroineSpell({
        board: res.board,
        heroine,
        boosted: true,
        scope: `mt:${receipt.nonce}:fs-spell:${spinIndex}`,
      })
      const postClear = checkAndFinalizeClear(spellOut.board)
      if (postClear.cleared) {
        cleared = true
      } else {
        const res2 = resolveMoonlightCascadesSync({
          startBoard: spellOut.board,
          startMult: persistentMult,
          startMeter: meter,
          chargeMeter: true,
        })
        spinMultWon = round2(spinMultWon + res2.wonMult)
        persistentMult = res2.mult
        meter = res2.meter
        cleared = res2.cleared
      }
    }

    if (cleared) {
      spinMultWon = round2(spinMultWon + GRID_CLEAR_BONUS_MULT)
    }

    const boostedSpinMult =
      spinMultWon > 0
        ? Math.min(MAX_WIN_MULT, oddsPayoutMultiplier(spinMultWon, BASE_RTP_PCT / 100, oddsMode))
        : 0
    const spinGc = round2(boostedSpinMult * safeStake)
    cumulativeGc = Math.min(maxCapGc, round2(cumulativeGc + spinGc))

    if (meter >= 3 && totalAwarded < MAX_FS_SPINS_CAP) {
      const add = Math.min(spec.fsRetrigger, MAX_FS_SPINS_CAP - totalAwarded)
      spinsLeft += add
      totalAwarded += add
      meter = 0
    } else if (meter >= 3) {
      meter = 0
    }
  }

  const winMult = round2(cumulativeGc / safeStake)
  const returnRatio = costGc > 0 ? round2(cumulativeGc / costGc) : 0

  return {
    costGc,
    payoutGc: cumulativeGc,
    returnRatio,
    winMult,
    spinsPlayed: spinIndex,
    finalCascadeMult: persistentMult,
    heroine,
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

// ---------------------------------------------------------------------------
// Painted AAA WebP Anime-Celestial Emblems + Graceful SVG Fallback
// ---------------------------------------------------------------------------

function TrinitySymbolArt({ id }: { id: SymbolId }) {
  const meta = SYMBOL_LABELS[id]
  const assetUrl = meta.assetUrl
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (failedSrc === assetUrl) {
    return <TrinitySymbolSvg id={id} />
  }

  if (id === 'wild') {
    return (
      <div className="relative flex h-full w-full items-center justify-center">
        <img
          src={assetUrl}
          alt={meta.name}
          draggable={false}
          onError={() => setFailedSrc(assetUrl)}
          className="h-[88%] w-[88%] -translate-y-[5%] select-none object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
        />
        <span className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-amber-100/90 bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 px-1.5 py-[1px] text-[7.5px] font-black uppercase tracking-wider text-slate-950 shadow-[0_2px_8px_rgba(250,204,21,0.75)] sm:px-2 sm:text-[8.5px]">
          WILD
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

// Bespoke Crisp SVG Anime-Celestial Symbols (Heroine Crests, Charms & Wild Fallback)
function TrinitySymbolSvg({ id }: { id: SymbolId }) {
  switch (id) {
    case 'wild':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_0_12px_rgba(254,240,138,0.85)]">
          <defs>
            <radialGradient id="mt-wild-orb" cx="40%" cy="35%" r="60%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="45%" stopColor="#fef08a" />
              <stop offset="100%" stopColor="#d97706" />
            </radialGradient>
          </defs>
          <circle cx="32" cy="30" r="23" fill="rgba(254,240,138,0.22)" stroke="#fef08a" strokeWidth="1.5" strokeDasharray="3 2" />
          {/* Luminous Crescent Moon */}
          <path
            d="M39 10 A20 20 0 1 0 49 44 A14.5 14.5 0 1 1 39 10 Z"
            fill="url(#mt-wild-orb)"
            stroke="#ffffff"
            strokeWidth="1.8"
          />
          <path d="M40 19 L42.5 25 L48.5 27.5 L42.5 30 L40 36 L37.5 30 L31.5 27.5 L37.5 25 Z" fill="#ffffff" />
          <rect x="11" y="45" width="42" height="13" rx="6.5" fill="#1e1b4b" stroke="#fef08a" strokeWidth="1.5" />
          <text x="32" y="54.2" textAnchor="middle" fill="#fef08a" fontSize="9.2" fontWeight="900" letterSpacing="1.2">
            WILD
          </text>
        </svg>
      )

    case 'ruby-emblem':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(244,63,94,0.55)]">
          <defs>
            <linearGradient id="mt-ruby-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fecdd3" />
              <stop offset="45%" stopColor="#f43f5e" />
              <stop offset="100%" stopColor="#881337" />
            </linearGradient>
            <linearGradient id="mt-ruby-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
          </defs>
          {/* Twin-Ribbon Wings */}
          <path d="M16 32 L5 21 L12 37 L6 46 L21 40 Z" fill="url(#mt-ruby-gold)" stroke="#fef9c3" strokeWidth="1" />
          <path d="M48 32 L59 21 L52 37 L58 46 L43 40 Z" fill="url(#mt-ruby-gold)" stroke="#fef9c3" strokeWidth="1" />
          {/* Crimson Heart Brooch */}
          <circle cx="32" cy="32" r="20" fill="#4c0519" stroke="url(#mt-ruby-gold)" strokeWidth="3.2" />
          <path
            d="M32 45 C21 37 17 29 20 22 C23 17 29 17 32 22 C35 17 41 17 44 22 C47 29 43 37 32 45 Z"
            fill="url(#mt-ruby-g)"
            stroke="#ffe4e6"
            strokeWidth="1.5"
          />
          <circle cx="32" cy="11" r="3" fill="#fef08a" />
        </svg>
      )

    case 'sapphire-emblem':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(56,189,248,0.55)]">
          <defs>
            <linearGradient id="mt-sapph-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" />
              <stop offset="48%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#1e1b4b" />
            </linearGradient>
            <linearGradient id="mt-sapph-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="100%" stopColor="#ca8a04" />
            </linearGradient>
          </defs>
          {/* Star Crest Frame */}
          <polygon
            points="32,6 39,20 55,22 43,33 46,49 32,41 18,49 21,33 9,22 25,20"
            fill="url(#mt-sapph-gold)"
            stroke="#fef9c3"
            strokeWidth="1.3"
          />
          <circle cx="32" cy="31" r="15" fill="url(#mt-sapph-g)" stroke="#bae6fd" strokeWidth="2" />
          <path d="M35 20 A11 11 0 1 0 41 38 A8.5 8.5 0 1 1 35 20 Z" fill="#fef08a" />
          <circle cx="37" cy="29" r="2.6" fill="#ffffff" />
        </svg>
      )

    case 'amethyst-emblem':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_3px_8px_rgba(168,85,247,0.58)]">
          <defs>
            <linearGradient id="mt-ameth-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f3e8ff" />
              <stop offset="45%" stopColor="#9333ea" />
              <stop offset="100%" stopColor="#3b0764" />
            </linearGradient>
          </defs>
          {/* Arcane Lightning Ring */}
          <circle cx="32" cy="32" r="23" fill="rgba(168,85,247,0.16)" stroke="#22d3ee" strokeWidth="2" />
          {/* Faceted Crystal Crest */}
          <polygon
            points="32,8 48,26 42,52 22,52 16,26"
            fill="url(#mt-ameth-g)"
            stroke="#e9d5ff"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          {/* Cyan Storm Bolt Inside */}
          <polygon points="35,16 25,33 32,33 28,48 40,29 33,29" fill="#67e8f9" stroke="#ffffff" strokeWidth="0.9" />
        </svg>
      )

    case 'star-bell':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_2px_6px_rgba(250,204,21,0.45)]">
          <defs>
            <linearGradient id="mt-bell-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef9c3" />
              <stop offset="50%" stopColor="#facc15" />
              <stop offset="100%" stopColor="#a16207" />
            </linearGradient>
          </defs>
          <circle cx="32" cy="12" r="4" fill="#fef08a" stroke="#b45309" strokeWidth="1.5" />
          <path
            d="M32 15 C21 15 17 24 17 34 L12 45 H52 L47 34 C47 24 43 15 32 15 Z"
            fill="url(#mt-bell-g)"
            stroke="#fef9c3"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="49" r="5" fill="#fbbf24" stroke="#78350f" strokeWidth="1.5" />
          <path d="M32 23 L34 28 L39 30 L34 32 L32 37 L30 32 L25 30 L30 28 Z" fill="#ffffff" opacity="0.85" />
        </svg>
      )

    case 'crimson-heart':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_2px_6px_rgba(244,63,94,0.45)]">
          <defs>
            <linearGradient id="mt-ch-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fbcfe8" />
              <stop offset="48%" stopColor="#ec4899" />
              <stop offset="100%" stopColor="#9d174d" />
            </linearGradient>
          </defs>
          <path
            d="M32 53 C15 41 10 30 14 20 C18 12 26 12 32 20 C38 12 46 12 50 20 C54 30 49 41 32 53 Z"
            fill="url(#mt-ch-g)"
            stroke="#fce7f3"
            strokeWidth="2"
          />
          <ellipse cx="23" cy="24" rx="4.5" ry="2.6" transform="rotate(-28 23 24)" fill="#ffffff" opacity="0.6" />
        </svg>
      )

    case 'lunar-ribbon':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_2px_6px_rgba(96,165,250,0.45)]">
          <defs>
            <linearGradient id="mt-rib-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#dbeafe" />
              <stop offset="50%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#1e3a8a" />
            </linearGradient>
          </defs>
          <polygon
            points="32,8 38,24 55,25 41,35 46,52 32,42 18,52 23,35 9,25 26,24"
            fill="url(#mt-rib-g)"
            stroke="#bfdbfe"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="31" r="6" fill="#fef08a" stroke="#1e40af" strokeWidth="1.5" />
        </svg>
      )

    case 'storm-crystal':
      return (
        <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_2px_6px_rgba(34,211,238,0.45)]">
          <defs>
            <linearGradient id="mt-sc-g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#cffafe" />
              <stop offset="48%" stopColor="#06b6d4" />
              <stop offset="100%" stopColor="#312e81" />
            </linearGradient>
          </defs>
          <polygon
            points="32,7 51,24 44,54 20,54 13,24"
            fill="url(#mt-sc-g)"
            stroke="#a5f3fc"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <polygon points="32,14 43,26 38,47 26,47 21,26" fill="rgba(255,255,255,0.2)" />
          <polygon points="32,7 43,26 32,14" fill="#ffffff" opacity="0.45" />
        </svg>
      )
  }
}

// ---------------------------------------------------------------------------
// Main Component: MoonlightTrinityGame
// ---------------------------------------------------------------------------

export function MoonlightTrinityGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const toggleTurboMode = useWalletStore((s) => s.toggleTurboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const [stake, setStake] = useState<number>(() => (balance >= 1_000_000 ? 10_000 : 10))
  const [autoPreset, setAutoPreset] = useState<AutoSpinPreset>(0)
  const [autoRemaining, setAutoRemaining] = useState<number>(0)
  const [paytableOpen, setPaytableOpen] = useState(false)

  // Live 5×5 Grid & Cascade State
  const [board, setBoard] = useState<BoardGrid>(() => createOpeningGrid())
  const [matchedCoords, setMatchedCoords] = useState<Set<string>>(() => new Set())
  const [wildSpawnCoords, setWildSpawnCoords] = useState<Set<string>>(() => new Set())
  const [spellCoords, setSpellCoords] = useState<Set<string>>(() => new Set())
  const [spinning, setSpinning] = useState(false)

  // Heroine, Trinity Meter & Multiplier State
  const [activeHeroine, setActiveHeroine] = useState<HeroineId>('ruby')
  const [heroineCallout, setHeroineCallout] = useState<string>(HEROINES.ruby.idleLine)
  const [spellBanner, setSpellBanner] = useState<{
    heroine: HeroineId
    headline: string
    detail: string
    beamColor: string
  } | null>(null)
  const [cascadeMult, setCascadeMult] = useState<number>(1)
  const [trinityMeter, setTrinityMeter] = useState<number>(0) // 0..3 segments
  const [trinitySpinActive, setTrinitySpinActive] = useState<boolean>(false)
  const [gridClearBanner, setGridClearBanner] = useState<string | null>(null)

  // Current Spin / Last Return Readout
  const [spinWonGc, setSpinWonGc] = useState<number>(0)
  const [lastReturnGc, setLastReturnGc] = useState<number>(0)
  const [lastReturnMult, setLastReturnMult] = useState<number>(0)

  // Moonlight Free Spins Selector & Live Free Spins State
  const [pendingBonus, setPendingBonus] = useState<PendingBonusTrigger | null>(null)
  const [fsActive, setFsActive] = useState<boolean>(false)
  const [fsHeroine, setFsHeroine] = useState<HeroineId>('ruby')
  const [fsSpinsLeft, setFsSpinsLeft] = useState<number>(0)
  const [fsTotalSpinsAwarded, setFsTotalSpinsAwarded] = useState<number>(0)
  const [fsTotalWonGc, setFsTotalWonGc] = useState<number>(0)
  const [fsOverlayBanner, setFsOverlayBanner] = useState<{
    title: string
    subtitle: string
    accent: string
  } | null>(null)

  // Live WebGL Live2D Trio State (single active WebGL rig per lg breakpoint)
  const [isDesktopStage, setIsDesktopStage] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(min-width: 1024px)').matches
    }
    return window.innerWidth >= 1024
  })
  const [hypePulseSeq, setHypePulseSeq] = useState(0)
  const [hypeToast, setHypeToast] = useState<string | null>(null)
  const [winCelebrateActive, setWinCelebrateActive] = useState(false)
  const [mascotLook, setMascotLook] = useState<{ x: number; y: number }>({ x: -0.24, y: 0.04 })

  // Workspace Results, Anime Cut-In & BigWinOverlay
  const [cutInPayload, setCutInPayload] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    key: string
    mascotUrl: string
    hitContext?: string
    hitSubdetail?: string
    isBonusFinale?: boolean
  } | null>(null)

  const mountedRef = useRef(true)
  const cutInIdRef = useRef(0)
  const timerIdsRef = useRef<number[]>([])
  const autoStopRef = useRef(false)
  const fastForwardRef = useRef(false)
  const heroineIdxRef = useRef(0)
  const gridStageRef = useRef<HTMLDivElement | null>(null)
  const lastLookRef = useRef<{ x: number; y: number }>({ x: -0.24, y: 0.04 })
  const lastPointerTsRef = useRef(0)
  const lookLockUntilRef = useRef(0)
  const hypeTapCountRef = useRef(0)
  const hypeToastTimerRef = useRef<number | null>(null)
  const winCelebrateTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    for (const id of timerIdsRef.current) window.clearTimeout(id)
    timerIdsRef.current = []
    if (hypeToastTimerRef.current !== null) {
      window.clearTimeout(hypeToastTimerRef.current)
      hypeToastTimerRef.current = null
    }
    if (winCelebrateTimerRef.current !== null) {
      window.clearTimeout(winCelebrateTimerRef.current)
      winCelebrateTimerRef.current = null
    }
    bgmEngine.setTensionDuck(false)
  }, [])

  const triggerCutIn = useCallback(
    (spec: {
      heroine: HeroineId
      title: string
      subtitle?: string
      badge?: string
      accentHex?: string
      secondaryHex?: string
      durationMs?: number
    }) => {
      const hSpec = HEROINES[spec.heroine]
      cutInIdRef.current += 1
      setCutInPayload({
        id: `mt-${cutInIdRef.current}`,
        title: spec.title,
        subtitle: spec.subtitle,
        badge: spec.badge,
        mascotSrc: hSpec.winArtUrl,
        accentHex: spec.accentHex ?? hSpec.accent,
        secondaryHex: spec.secondaryHex ?? '#312e81',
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

  const aimHeroineAtCell = useCallback(
    (row: number, col: number, lockMs = 880) => {
      const normCol = Math.max(0, Math.min(1, col / Math.max(1, GRID_SIZE - 1)))
      const normRow = Math.max(0, Math.min(1, row / Math.max(1, GRID_SIZE - 1)))
      const lookX = -0.94 + normCol * 0.72
      const lookY = -0.62 + normRow * 1.18
      pushMascotLook(lookX, lookY, lockMs)
    },
    [pushMascotLook],
  )

  const triggerWinCelebrate = useCallback((durationMs = 1750) => {
    if (winCelebrateTimerRef.current !== null) {
      window.clearTimeout(winCelebrateTimerRef.current)
    }
    setWinCelebrateActive(true)
    winCelebrateTimerRef.current = window.setTimeout(() => {
      winCelebrateTimerRef.current = null
      if (mountedRef.current) setWinCelebrateActive(false)
    }, durationMs)
  }, [])

  const handleGridPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (reducedMotion) return
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (now - lastPointerTsRef.current < 28) return
      lastPointerTsRef.current = now
      const stage = gridStageRef.current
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

  const handleGridPointerLeave = useCallback(() => {
    pushMascotLook(-0.24, 0.04)
  }, [pushMascotLook])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      autoStopRef.current = true
      clearTimers()
    }
  }, [clearTimers])

  useEffect(() => {
    if (balance >= 1_000_000 && stake < 1_000) {
      setStake(10_000)
    } else if (balance < 1_000_000 && stake > balance && balance >= 10) {
      setStake(Math.max(10, Math.floor(balance / 10)))
    }
  }, [balance, stake])

  const featureBuyCost = useMemo(() => round2(stake * FEATURE_BUY_MULT), [stake])
  const trinityBoostCost = useMemo(() => round2(stake * TRINITY_OVERDRIVE_BUY_MULT), [stake])
  const superFeatureBuyCost = useMemo(() => round2(stake * SUPER_FEATURE_BUY_MULT), [stake])
  const [featureBuyOpen, setFeatureBuyOpen] = useState(false)
  const currentHeroineSpec = HEROINES[fsActive ? fsHeroine : activeHeroine]

  const handleHeroineHypeTap = useCallback(() => {
    const idx = hypeTapCountRef.current
    hypeTapCountRef.current += 1
    const line = currentHeroineSpec.hypeLines[idx % currentHeroineSpec.hypeLines.length]
    setHypePulseSeq((seq) => seq + 1)
    setHeroineCallout(line)
    setHypeToast(`★ ${currentHeroineSpec.name.toUpperCase()} HYPE! ★`)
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
  }, [currentHeroineSpec])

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
  // Animated Gravity Cascade Loop (Match 3+ -> Spawn Center Wild -> Gravity Drop!)
  // ---------------------------------------------------------------------------
  const runAnimatedCascades = useCallback(
    async (params: {
      startBoard: BoardGrid
      startMult: number
      startMeter: number
      baseStake: number
      chargeMeter: boolean
    }): Promise<{
      board: BoardGrid
      mult: number
      meter: number
      wonMult: number
      steps: number
      cleared: boolean
    }> => {
      const fast = turboMode || fastForwardRef.current || reducedMotion
      const matchPause = fast ? 175 : 440
      const dropPause = fast ? 130 : 300

      let curBoard = cloneBoard(params.startBoard)
      let mult = params.startMult
      let meter = params.startMeter
      let wonMult = 0
      let steps = 0

      while (steps < 25 && mountedRef.current) {
        const matches = findBoardMatches(curBoard)
        if (matches.length === 0) break

        steps += 1
        const toClear = new Set<string>()
        const toSpawnWild = new Set<string>()
        let stepWinMult = 0
        let meterAdded = 0

        for (const m of matches) {
          stepWinMult = round2(stepWinMult + m.baseMult * mult)
          if (params.chargeMeter && (isHeroineSymbol(m.payKey as SymbolId) || m.payKey === 'mixed-heroine')) {
            const segAdd = m.length === 5 ? 3 : m.length === 4 ? 2 : 1
            meterAdded += segAdd
          }
          for (const cell of m.cells) {
            toClear.add(`${cell.r},${cell.c}`)
          }
          // Authentic 3-match middle cell leaves a glowing Crescent Moon Wild!
          if (m.length === 3 && m.payKey !== 'wild') {
            const mid = m.cells[1]
            if (curBoard[mid.r][mid.c]?.id !== 'wild') {
              toSpawnWild.add(`${mid.r},${mid.c}`)
            }
          }
        }

        wonMult = round2(wonMult + stepWinMult)
        setMatchedCoords(toClear)
        setWildSpawnCoords(toSpawnWild)
        const gazeCoord = toSpawnWild.values().next().value ?? toClear.values().next().value
        if (gazeCoord) {
          const [gr, gc] = gazeCoord.split(',')
          aimHeroineAtCell(Number(gr) || 0, Number(gc) || 0, toSpawnWild.size > 0 ? 920 : 680)
        }
        playSound('slotWinLine', {
          step: steps - 1,
          rate: pentatonicRateForStep(steps - 1),
          volumeScale: Math.min(1.25, 0.92 + (steps - 1) * 0.06),
        })
        if (toSpawnWild.size > 0) {
          playSound('slotSpotDouble', {
            step: steps,
            rate: pentatonicRateForStep(steps),
            volumeScale: 0.58,
          })
        }

        if (meterAdded > 0) {
          const prevMeter = meter
          meter = Math.min(3, meter + meterAdded)
          setTrinityMeter(meter)
          if (meter > prevMeter) {
            playSound('slotMeterCharge', { step: meter })
            if (meter === 2) {
              triggerHaptic('teasePulse')
              bgmEngine.setTensionDuck(true)
              pushStreamEvent({ kind: 'tease', game: GAME_SLUG })
            } else if (meter === 3) {
              triggerHaptic('scatter')
            }
          }
        }

        const stepGc = round2(stepWinMult * params.baseStake)
        setSpinWonGc((prev) => round2(prev + stepGc))

        await sleep(matchPause)
        if (!mountedRef.current) break

        // Clear matched cells (middle of 3-match becomes Crescent Wild!)
        for (const coord of toClear) {
          const [rStr, cStr] = coord.split(',')
          const r = Number(rStr)
          const c = Number(cStr)
          curBoard[r][c] = toSpawnWild.has(coord)
            ? { uid: nextTileUid(), id: 'wild' }
            : null
        }

        // Gravity drop ONLY — NO new symbols fall in!
        curBoard = applyGravityNoRefill(curBoard)
        setMatchedCoords(new Set())
        setWildSpawnCoords(new Set())
        setBoard(cloneBoard(curBoard))
        playSound('slotCascade', {
          step: steps,
          rate: pentatonicRateForStep(steps),
          volumeScale: Math.min(1.2, 0.94 + (steps - 1) * 0.05),
        })
        triggerHaptic('cascade')

        mult = Math.min(MAX_CASCADE_MULT, mult + 1)
        setCascadeMult(mult)

        await sleep(dropPause)
        if (!mountedRef.current) break

        const clearCheck = checkAndFinalizeClear(curBoard)
        if (clearCheck.cleared) {
          curBoard = clearCheck.board
          setBoard(cloneBoard(curBoard))
          return { board: curBoard, mult, meter, wonMult, steps, cleared: true }
        }
        // Escalating near-clear anticipation audio + heroine hype when <= 8 tiles remain
        let remainingNow = 0
        for (let rr = 0; rr < GRID_SIZE; rr += 1) {
          for (let cc = 0; cc < GRID_SIZE; cc += 1) {
            if (curBoard[rr][cc]) remainingNow += 1
          }
        }
        if (remainingNow > 0 && remainingNow <= 8) {
          const teaseRate = Math.min(1.55, 1.15 + ((8 - remainingNow) / 7) * 0.4)
          playSound('tick', { rate: teaseRate, volumeScale: 0.46 })
          if (remainingNow <= 6) {
            triggerHaptic('teasePulse')
            bgmEngine.setTensionDuck(true)
            pushStreamEvent({ kind: 'tease', game: GAME_SLUG })
          }
          setHeroineCallout(
            remainingNow <= 4
              ? `Only ${remainingNow} tile${remainingNow === 1 ? '' : 's'} left — CLEAR THE GRID!`
              : `Near Clear! ${remainingNow} tiles remaining!`,
          )
        }
      }

      const finalCheck = checkAndFinalizeClear(curBoard)
      if (finalCheck.cleared) {
        curBoard = finalCheck.board
        setBoard(cloneBoard(curBoard))
      }
      return { board: curBoard, mult, meter, wonMult, steps, cleared: finalCheck.cleared }
    },
    [aimHeroineAtCell, reducedMotion, sleep, turboMode],
  )

  // ---------------------------------------------------------------------------
  // Animated Heroine Spell Cast (Particle Beam + Banner + Board Update)
  // ---------------------------------------------------------------------------
  const animateSpellCast = useCallback(
    async (params: {
      board: BoardGrid
      heroine: HeroineId
      boosted: boolean
      scope: string
    }): Promise<{ board: BoardGrid; cast: boolean }> => {
      const fast = turboMode || fastForwardRef.current || reducedMotion
      const { board: nextBoard, info } = applyHeroineSpell(params)
      if (!info) return { board: params.board, cast: false }

      setActiveHeroine(params.heroine)
      setHeroineCallout(HEROINES[params.heroine].castLine)
      setSpellBanner({
        heroine: params.heroine,
        headline: info.headline,
        detail: info.detail,
        beamColor: info.beamColor,
      })
      setSpellCoords(info.affectedCoords)
      const spellGazeCoord = info.affectedCoords.values().next().value
      if (spellGazeCoord) {
        const [sr, sc] = spellGazeCoord.split(',')
        aimHeroineAtCell(Number(sr) || 0, Number(sc) || 0, 960)
      }
      playSound(
        params.heroine === 'amethyst'
          ? 'slotThunder'
          : params.heroine === 'sapphire'
            ? 'slotOrbFly'
            : 'slotMystery',
      )

      await sleep(fast ? 260 : 620)
      if (!mountedRef.current) return { board: nextBoard, cast: true }

      setBoard(cloneBoard(nextBoard))
      await sleep(fast ? 180 : 380)
      if (!mountedRef.current) return { board: nextBoard, cast: true }

      setSpellCoords(new Set())
      setSpellBanner(null)
      return { board: nextBoard, cast: true }
    },
    [aimHeroineAtCell, reducedMotion, sleep, turboMode],
  )

  // ---------------------------------------------------------------------------
  // Execute Selected Moonlight Free Spins Mode (Ruby 4 / Sapphire 5 / Amethyst 8)
  // ---------------------------------------------------------------------------
  const handleSelectFreeSpinsHeroine = useCallback(
    async (chosen: HeroineId) => {
      const trigger = pendingBonus
      if (!trigger || fsActive) return

      playSound('slotBonusIntro')
      triggerHaptic('bigWin')
      bgmEngine.setTensionDuck(false)
      fastForwardRef.current = false
      setPendingBonus(null)
      setFsActive(true)
      setFsHeroine(chosen)
      setActiveHeroine(chosen)

      const spec = HEROINES[chosen]
      const bonusStartMult = Math.max(1, trigger.startMult ?? 1)
      const bonusExtraSpins = Math.max(0, trigger.extraSpins ?? 0)
      triggerCutIn({
        heroine: chosen,
        title:
          bonusStartMult > 1
            ? `${spec.name.toUpperCase()} ECLIPSE SUPER!`
            : `${spec.name.toUpperCase()} FREE SPINS!`,
        subtitle: `${Math.min(MAX_FS_SPINS_CAP, spec.fsSpins + bonusExtraSpins)} SPINS · PERSISTENT MULTIPLIER UP TO 20×`,
        badge: 'MOONLIGHT BONUS',
        accentHex: spec.accent,
        secondaryHex: '#312e81',
        durationMs: turboMode ? 580 : 900,
      })
      let spinsLeft = Math.min(MAX_FS_SPINS_CAP, spec.fsSpins + bonusExtraSpins)
      let totalAwarded = spinsLeft
      let persistentMult = bonusStartMult
      let meter = 0
      const maxCapGc = round2(MAX_WIN_MULT * trigger.baseStake)
      let cumulativeGc = Math.min(maxCapGc, round2(trigger.preBonusWonGc))
      const mods = oddsSlotWeightModifiers(oddsModeStore.getState().mode)

      setFsSpinsLeft(spinsLeft)
      setFsTotalSpinsAwarded(totalAwarded)
      setFsTotalWonGc(cumulativeGc)
      setCascadeMult(persistentMult)
      setTrinityMeter(0)
      setHeroineCallout(
        bonusStartMult > 1
          ? `${spec.name} Lunar Eclipse Super · ${bonusStartMult}× Start!`
          : `${spec.name} Moonlight Free Spins Begin!`,
      )
      setFsOverlayBanner({
        title:
          bonusStartMult > 1
            ? `${spec.name.toUpperCase()} LUNAR ECLIPSE SUPER`
            : `${spec.name.toUpperCase()} MOONLIGHT FREE SPINS`,
        subtitle:
          bonusStartMult > 1
            ? `${spinsLeft} Spins · Starting at ${bonusStartMult}× Persistent Multiplier · Guaranteed ${spec.spellName}`
            : `${spec.fsSpins} Spins · ${spec.spellName} Guaranteed Every Non-Win · Persistent Multiplier up to 20×`,
        accent: spec.accent,
      })

      await sleep(turboMode ? 650 : 1400)
      if (!mountedRef.current) return
      setFsOverlayBanner(null)

      let spinIndex = 0
      while (spinsLeft > 0 && cumulativeGc < maxCapGc && mountedRef.current) {
        spinsLeft -= 1
        spinIndex += 1
        setFsSpinsLeft(spinsLeft)
        setSpinWonGc(0)

        const fresh = createFreshGrid(
          `mt:${trigger.receipt.nonce}:fs:${chosen}:${spinIndex}`,
          mods.highPayBoost,
          FS_NATURAL_GRID_CHANCE,
        )
        setBoard(cloneBoard(fresh))
        playSound('slotStop')
        await sleep(fastForwardRef.current || turboMode ? 120 : 280)
        if (!mountedRef.current) break

        let res = await runAnimatedCascades({
          startBoard: fresh,
          startMult: persistentMult,
          startMeter: meter,
          baseStake: trigger.baseStake,
          chargeMeter: true,
        })
        if (!mountedRef.current) break

        let spinMultWon = res.wonMult
        persistentMult = res.mult
        meter = res.meter
        let cleared = res.cleared

        // Guaranteed Heroine Power whenever the board hasn't cleared!
        if (!cleared) {
          const spellOut = await animateSpellCast({
            board: res.board,
            heroine: chosen,
            boosted: true,
            scope: `mt:${trigger.receipt.nonce}:fs-spell:${spinIndex}`,
          })
          if (!mountedRef.current) break
          const postClear = checkAndFinalizeClear(spellOut.board)
          if (postClear.cleared) {
            setBoard(cloneBoard(postClear.board))
            cleared = true
          } else {
            const res2 = await runAnimatedCascades({
              startBoard: spellOut.board,
              startMult: persistentMult,
              startMeter: meter,
              baseStake: trigger.baseStake,
              chargeMeter: true,
            })
            if (!mountedRef.current) break
            spinMultWon = round2(spinMultWon + res2.wonMult)
            persistentMult = res2.mult
            meter = res2.meter
            cleared = res2.cleared
          }
        }

        // Full Grid Clear inside Free Spins -> Instant +50× Grid Clear Bonus!
        if (cleared) {
          spinMultWon = round2(spinMultWon + GRID_CLEAR_BONUS_MULT)
          setGridClearBanner(`FULL GRID CLEAR! +${GRID_CLEAR_BONUS_MULT}× BONUS!`)
          playSound('slotJackpot')
          triggerHaptic('bigWin')
          triggerCutIn({
            heroine: chosen,
            title: `FULL GRID CLEAR +${GRID_CLEAR_BONUS_MULT}×!`,
            subtitle: `${spec.name.toUpperCase()} CLEARED THE MOONLIT BOARD`,
            badge: 'GRID CLEAR',
            accentHex: '#fde047',
            secondaryHex: spec.accent,
            durationMs: fastForwardRef.current || turboMode ? 540 : 860,
          })
          confetti({ particleCount: 70, spread: 70, origin: { y: 0.55 } })
          await sleep(fastForwardRef.current || turboMode ? 450 : 1050)
          if (!mountedRef.current) break
          setGridClearBanner(null)
        }

        const boostedSpinMult =
          spinMultWon > 0
            ? Math.min(
                MAX_WIN_MULT,
                oddsPayoutMultiplier(spinMultWon, BASE_RTP_PCT / 100, oddsModeStore.getState().mode),
              )
            : 0
        const spinGc = round2(boostedSpinMult * trigger.baseStake)
        cumulativeGc = Math.min(maxCapGc, round2(cumulativeGc + spinGc))
        setFsTotalWonGc(cumulativeGc)

        if (spinGc > 0) {
          setLastReturnGc(spinGc)
          setLastReturnMult(boostedSpinMult)
          playSound(boostedSpinMult >= 20 ? 'slotCoinShower' : 'win')
          triggerHaptic(boostedSpinMult >= 15 ? 'bigWin' : 'win')
          if (boostedSpinMult >= 25) {
            pushStreamEvent({ kind: 'bigwin', game: GAME_SLUG, mult: boostedSpinMult, amount: spinGc, stake: trigger.baseStake })
            triggerCutIn({
              heroine: chosen,
              title: boostedSpinMult >= 100 ? 'MOONLIGHT MIRACLE!' : 'LUNAR MEGA HIT!',
              subtitle: `${boostedSpinMult.toFixed(1)}× · +${formatCompactGc(spinGc)}`,
              badge: `${boostedSpinMult.toFixed(1)}× HIT`,
              accentHex: '#fde047',
              secondaryHex: spec.accent,
              durationMs: fastForwardRef.current || turboMode ? 520 : 840,
            })
          }
        }
        bgmEngine.setTensionDuck(false)

        // Retrigger on Full 3-Segment Trinity Meter (up to 20 total spins)
        if (meter >= 3 && totalAwarded < MAX_FS_SPINS_CAP) {
          const add = Math.min(spec.fsRetrigger, MAX_FS_SPINS_CAP - totalAwarded)
          spinsLeft += add
          totalAwarded += add
          meter = 0
          setTrinityMeter(0)
          setFsSpinsLeft(spinsLeft)
          setFsTotalSpinsAwarded(totalAwarded)
          setFsOverlayBanner({
            title: `TRINITY RETRIGGER +${add} SPINS!`,
            subtitle: `${spec.name} recharged the Moonlight Trinity Meter!`,
            accent: spec.accent,
          })
          playSound('slotBonusIntro')
          triggerHaptic('scatter')
          triggerCutIn({
            heroine: chosen,
            title: `TRINITY RETRIGGER +${add}!`,
            subtitle: `${spec.name.toUpperCase()} RECHARGED THE TRINITY METER`,
            badge: 'RETRIGGER',
            accentHex: spec.accent,
            secondaryHex: '#4f46e5',
            durationMs: fastForwardRef.current || turboMode ? 500 : 800,
          })
          await sleep(fastForwardRef.current || turboMode ? 420 : 950)
          if (!mountedRef.current) break
          setFsOverlayBanner(null)
        } else if (meter >= 3) {
          meter = 0
          setTrinityMeter(0)
        }

        if (cumulativeGc >= maxCapGc) break
        await sleep(fastForwardRef.current || turboMode ? 100 : 280)
      }

      if (!mountedRef.current) return

      const finalTotalMult = trigger.baseStake > 0 ? round2(cumulativeGc / trigger.baseStake) : 0
      const roiMult = trigger.entryCostGc > 0 ? round2(cumulativeGc / trigger.entryCostGc) : 0

      walletStore.getState().creditReturn(cumulativeGc, GAME_SLUG, {
        mode: trigger.fromBuy ? 'feature-buy' : 'moonlight-free-spins',
        heroine: chosen,
        finalCascadeMult: persistentMult,
        multiplier: roiMult,
        nonce: trigger.receipt.nonce,
      })

      setLastReturnGc(cumulativeGc)
      setLastReturnMult(finalTotalMult)
      setResults((prev) =>
        [
          {
            id: `mt-fs-${Date.now().toString(36)}-${trigger.receipt.nonce}`,
            game: GAME_SLUG,
            stake: trigger.entryCostGc,
            payout: cumulativeGc,
            net: round2(cumulativeGc - trigger.entryCostGc),
            multiplier: roiMult,
            won: cumulativeGc >= trigger.entryCostGc,
            nonce: trigger.receipt.nonce,
            roll: trigger.receipt.roll,
            fairness: trigger.receipt,
            createdAt: Date.now(),
            meta: { heroine: spec.name, finalCascadeMult: persistentMult },
          },
          ...prev,
        ].slice(0, 20),
      )

      setFsOverlayBanner({
        title: `MOONLIGHT RETURN · ${formatCompactGc(cumulativeGc)}`,
        subtitle: `${spec.name} Bonus Complete · Peak Multiplier ${persistentMult}× (${finalTotalMult.toFixed(1)}× Base Stake)`,
        accent: '#fde047',
      })

      if (finalTotalMult >= 20) {
        playSound('slotJackpot')
        triggerHaptic('bigWin')
        pushStreamEvent({ kind: 'bigwin', game: GAME_SLUG, mult: finalTotalMult, amount: cumulativeGc, stake: trigger.baseStake })
        if (finalTotalMult >= 25) {
          triggerCutIn({
            heroine: chosen,
            title: finalTotalMult >= 100 ? 'MOONLIGHT MIRACLE!' : 'TRINITY BONUS FINALE!',
            subtitle: `${finalTotalMult.toFixed(1)}× · +${formatCompactGc(cumulativeGc)}`,
            badge: `${finalTotalMult.toFixed(1)}× BONUS`,
            accentHex: '#fde047',
            secondaryHex: spec.accent,
            durationMs: 920,
          })
        }
        setBigWin({
          amount: cumulativeGc,
          multiplier: finalTotalMult,
          key: `mt-fs-${trigger.receipt.nonce}`,
          mascotUrl: spec.artUrl,
          hitContext: `TRINITY BONUS FINALE · ${finalTotalMult.toFixed(1)}×`,
          hitSubdetail: `${spec.name} · Peak Cascade Multiplier ${persistentMult}×`,
          isBonusFinale: true,
        })
        confetti({ particleCount: 115, spread: 84, origin: { y: 0.55 } })
      } else {
        playSound('win')
        triggerHaptic('win')
      }

      bgmEngine.setTensionDuck(false)
      await sleep(turboMode ? 850 : 1900)
      if (!mountedRef.current) return
      setFsOverlayBanner(null)
      setFsActive(false)
      setSpinning(false)
    },
    [animateSpellCast, fsActive, pendingBonus, runAnimatedCascades, sleep, triggerCutIn, turboMode],
  )

  // ---------------------------------------------------------------------------
  // Primary Base Spin (Match-3+ Gravity -> Girl Power -> Free Trinity Spin -> Grid Clear!)
  // ---------------------------------------------------------------------------
  const executeBaseSpin = useCallback(async (fromAuto = false, boostTrinityOverdrive = false) => {
    if (spinning || fsActive || pendingBonus) return false
    const spinCost = boostTrinityOverdrive ? round2(stake * TRINITY_OVERDRIVE_BUY_MULT) : stake
    const currentBalance = walletStore.getState().balance
    if (spinCost <= 0 || spinCost > currentBalance) {
      playSound('lose')
      setHeroineCallout('Lower your Bet or replenish GC!')
      setAutoRemaining(0)
      return false
    }

    if (!walletStore.getState().placeStake(spinCost, GAME_SLUG)) {
      playSound('lose')
      return false
    }

    if (boostTrinityOverdrive) {
      setFeatureBuyOpen(false)
      setAutoRemaining(0)
      autoStopRef.current = true
    }

    if (winCelebrateTimerRef.current !== null) {
      window.clearTimeout(winCelebrateTimerRef.current)
      winCelebrateTimerRef.current = null
    }
    setWinCelebrateActive(false)
    setSpinning(true)
    if (!fromAuto) setBigWin(null)
    setCutInPayload(null)
    setSpinWonGc(0)
    setCascadeMult(1)
    setTrinityMeter(boostTrinityOverdrive ? 3 : 0)
    setTrinitySpinActive(false)
    setGridClearBanner(null)
    bgmEngine.setTensionDuck(false)

    const receipt = nextRoll(
      boostTrinityOverdrive ? 'moonlight-trinity:boost' : 'moonlight-trinity:base',
    )
    const mods = oddsSlotWeightModifiers(oddsModeStore.getState().mode)
    const curHeroine = HEROINE_ORDER[heroineIdxRef.current % HEROINE_ORDER.length]
    setActiveHeroine(curHeroine)
    setHeroineCallout(
      boostTrinityOverdrive
        ? 'Trinity Overdrive Charged — All 3 Heroines Ready!'
        : HEROINES[curHeroine].idleLine,
    )
    playSound('slotKick')
    triggerHaptic('spinKick')

    const startBoard = createFreshGrid(
      `mt:${receipt.nonce}:base`,
      mods.highPayBoost,
      boostTrinityOverdrive ? 1 : BASE_NATURAL_GRID_CHANCE,
    )
    setBoard(cloneBoard(startBoard))
    await sleep(turboMode ? 140 : 300)
    if (!mountedRef.current) return false

    let res = await runAnimatedCascades({
      startBoard,
      startMult: 1,
      startMeter: boostTrinityOverdrive ? 3 : 0,
      baseStake: stake,
      chargeMeter: !boostTrinityOverdrive,
    })
    if (!mountedRef.current) return false

    let totalWinMult = res.wonMult
    let curBoard = res.board
    let curMult = res.mult
    let curMeter = boostTrinityOverdrive ? 3 : res.meter
    let cleared = res.cleared

    // On non-winning base spin: active Heroine randomly casts her Girl Power spell, then cycles!
    if (!cleared && res.steps === 0) {
      const gpRoll = nextFloat(`mt:${receipt.nonce}:gp`)
      const gpChance = Math.min(0.5, BASE_GIRL_POWER_CHANCE * mods.wildBoost)
      if (gpRoll < gpChance) {
        const spellOut = await animateSpellCast({
          board: curBoard,
          heroine: curHeroine,
          boosted: false,
          scope: `mt:${receipt.nonce}:gp-cast`,
        })
        if (!mountedRef.current) return false

        // Cycle to next Heroine after Girl Power!
        heroineIdxRef.current = (heroineIdxRef.current + 1) % HEROINE_ORDER.length
        const nextH = HEROINE_ORDER[heroineIdxRef.current]

        const clearAfterSpell = checkAndFinalizeClear(spellOut.board)
        if (clearAfterSpell.cleared) {
          curBoard = clearAfterSpell.board
          setBoard(cloneBoard(curBoard))
          cleared = true
        } else {
          const r2 = await runAnimatedCascades({
            startBoard: spellOut.board,
            startMult: curMult,
            startMeter: curMeter,
            baseStake: stake,
            chargeMeter: true,
          })
          if (!mountedRef.current) return false
          totalWinMult = round2(totalWinMult + r2.wonMult)
          curBoard = r2.board
          curMult = r2.mult
          curMeter = r2.meter
          cleared = r2.cleared
        }

        if (!cleared && curMeter < 3) {
          setActiveHeroine(nextH)
          setHeroineCallout(`${HEROINES[nextH].name} steps into the moonlight!`)
        }
      }
    }

    // 3-Segment Glowing Trinity Meter Full -> FREE TRINITY SPIN (All 3 Heroines Cast Back-to-Back!)
    if (!cleared && curMeter >= 3) {
      setTrinitySpinActive(true)
      setFsOverlayBanner({
        title: 'FREE TRINITY SPIN!',
        subtitle: 'Ruby Love → Sapphire Star → Amethyst Storm cast back-to-back to clear the grid!',
        accent: '#fde047',
      })
      playSound('slotBonusIntro')
      triggerHaptic('bigWin')
      bgmEngine.setTensionDuck(false)
      triggerCutIn({
        heroine: curHeroine,
        title: 'TRINITY OVERDRIVE!',
        subtitle: 'RUBY → SAPPHIRE → AMETHYST BACK-TO-BACK SPELLS',
        badge: '3/3 METER FULL',
        accentHex: '#fde047',
        secondaryHex: '#9333ea',
        durationMs: turboMode ? 580 : 900,
      })
      await sleep(turboMode ? 550 : 1250)
      if (!mountedRef.current) return false
      setFsOverlayBanner(null)

      let tBoard = createFreshGrid(`mt:${receipt.nonce}:trinity`, mods.highPayBoost)
      let tMult = 2
      setCascadeMult(tMult)
      setBoard(cloneBoard(tBoard))
      playSound('slotStop')
      await sleep(turboMode ? 140 : 300)
      if (!mountedRef.current) return false

      const tInit = await runAnimatedCascades({
        startBoard: tBoard,
        startMult: tMult,
        startMeter: 3,
        baseStake: stake,
        chargeMeter: false,
      })
      if (!mountedRef.current) return false

      totalWinMult = round2(totalWinMult + tInit.wonMult)
      tBoard = tInit.board
      tMult = tInit.mult
      cleared = tInit.cleared

      for (const h of HEROINE_ORDER) {
        if (cleared || !mountedRef.current) break
        const castRes = await animateSpellCast({
          board: tBoard,
          heroine: h,
          boosted: true,
          scope: `mt:${receipt.nonce}:trinity-spell:${h}`,
        })
        if (!mountedRef.current) return false
        const clearNow = checkAndFinalizeClear(castRes.board)
        if (clearNow.cleared) {
          tBoard = clearNow.board
          setBoard(cloneBoard(tBoard))
          cleared = true
          break
        }
        const rStep = await runAnimatedCascades({
          startBoard: castRes.board,
          startMult: tMult,
          startMeter: 3,
          baseStake: stake,
          chargeMeter: false,
        })
        if (!mountedRef.current) return false
        totalWinMult = round2(totalWinMult + rStep.wonMult)
        tBoard = rStep.board
        tMult = rStep.mult
        cleared = rStep.cleared
      }

      setTrinitySpinActive(false)
    }

    // FULL 5×5 GRID CLEAR -> +50× Grid Clear Bonus + Moonlight Free Spins Selector!
    if (cleared) {
      setAutoRemaining(0)
      autoStopRef.current = true
      const triggerTotalMult = round2(totalWinMult + GRID_CLEAR_BONUS_MULT)
      const boostedTriggerMult = Math.min(
        MAX_WIN_MULT,
        oddsPayoutMultiplier(
          triggerTotalMult,
          BASE_RTP_PCT / 100,
          oddsModeStore.getState().mode,
        ),
      )
      const preBonusGc = Math.min(round2(MAX_WIN_MULT * stake), round2(boostedTriggerMult * stake))
      setGridClearBanner(`FULL GRID CLEAR! +${GRID_CLEAR_BONUS_MULT}× BONUS + FREE SPINS!`)
      playSound('slotJackpot')
      triggerHaptic('bigWin')
      bgmEngine.setTensionDuck(false)
      triggerCutIn({
        heroine: curHeroine,
        title: `FULL GRID CLEAR +${GRID_CLEAR_BONUS_MULT}×!`,
        subtitle: 'CHOOSE YOUR MOONLIGHT FREE SPINS HEROINE',
        badge: 'FREE SPINS UNLOCKED',
        accentHex: '#fde047',
        secondaryHex: '#7c3aed',
        durationMs: turboMode ? 600 : 920,
      })
      confetti({ particleCount: 95, spread: 80, origin: { y: 0.55 } })
      await sleep(turboMode ? 650 : 1400)
      if (!mountedRef.current) return false
      setGridClearBanner(null)

      setPendingBonus({
        baseStake: stake,
        entryCostGc: spinCost,
        preBonusWonGc: preBonusGc,
        receipt,
        fromBuy: boostTrinityOverdrive,
        clearBonusAwarded: true,
      })
      return true
    }

    // Settle Normal Base Spin (or Trinity Overdrive Boost)
    const boostedMult =
      totalWinMult > 0
        ? Math.min(
            MAX_WIN_MULT,
            oddsPayoutMultiplier(totalWinMult, BASE_RTP_PCT / 100, oddsModeStore.getState().mode),
          )
        : 0
    const payoutGc = round2(boostedMult * stake)
    const roiMult = spinCost > 0 ? round2(payoutGc / spinCost) : 0

    walletStore.getState().creditReturn(payoutGc, GAME_SLUG, {
      peakMult: curMult,
      trinityTriggered: curMeter >= 3,
      multiplier: roiMult,
      nonce: receipt.nonce,
    })

    setLastReturnGc(payoutGc)
    setLastReturnMult(boostedMult)
    setResults((prev) =>
      [
        {
          id: `mt-${Date.now().toString(36)}-${receipt.nonce}`,
          game: GAME_SLUG,
          stake: spinCost,
          payout: payoutGc,
          net: round2(payoutGc - spinCost),
          multiplier: roiMult,
          won: payoutGc >= spinCost,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { peakMult: curMult, heroine: HEROINES[curHeroine].name },
        },
        ...prev,
      ].slice(0, 20),
    )

    if (payoutGc > 0) {
      if (boostedMult >= 15) {
        playSound('bigwin')
        triggerHaptic('bigWin')
        pushStreamEvent({ kind: 'bigwin', game: GAME_SLUG, mult: boostedMult, amount: payoutGc, stake })
        if (boostedMult >= 25) {
          triggerCutIn({
            heroine: curHeroine,
            title: boostedMult >= 100 ? 'MOONLIGHT MIRACLE!' : 'LUNAR MEGA HIT!',
            subtitle: `${boostedMult.toFixed(1)}× · +${formatCompactGc(payoutGc)}`,
            badge: `${boostedMult.toFixed(1)}× HIT`,
            accentHex: '#fde047',
            secondaryHex: HEROINES[curHeroine].accent,
            durationMs: 880,
          })
        }
        triggerWinCelebrate(2600)
        setHeroineCallout(`Moonlight Jackpot! +${formatCompactGc(payoutGc)}!`)
        setBigWin({
          amount: payoutGc,
          multiplier: boostedMult,
          key: `mt-base-${receipt.nonce}`,
          mascotUrl: HEROINES[curHeroine].artUrl,
          hitContext:
            curMeter >= 3
              ? `TRINITY OVERDRIVE · ${boostedMult.toFixed(1)}×`
              : `TRINITY CASCADE · ${boostedMult.toFixed(1)}×`,
          hitSubdetail: `${HEROINES[curHeroine].name} · Peak Multiplier ${curMult}×`,
          isBonusFinale: false,
        })
        confetti({ particleCount: 90, spread: 72, origin: { y: 0.58 } })
      } else {
        playSound('win')
        triggerHaptic('win')
        triggerWinCelebrate(1650)
        setHeroineCallout(`Lunar Return +${formatCompactGc(payoutGc)}!`)
      }
    }

    bgmEngine.setTensionDuck(false)
    setSpinning(false)
    return true
  }, [animateSpellCast, fsActive, pendingBonus, runAnimatedCascades, sleep, spinning, stake, triggerCutIn, triggerWinCelebrate, turboMode])

  // ---------------------------------------------------------------------------
  // Feature Buy (25× Trinity Overdrive / 80× Standard / 180× Super Moonlight FS)
  // ---------------------------------------------------------------------------
  const handleFeatureBuy = useCallback((tier: 'standard' | 'super' = 'standard') => {
    if (spinning || fsActive || pendingBonus) return
    const isSuper = tier === 'super'
    const multCost = isSuper ? SUPER_FEATURE_BUY_MULT : FEATURE_BUY_MULT
    const cost = round2(stake * multCost)
    if (cost <= 0 || cost > walletStore.getState().balance) {
      playSound('lose')
      setHeroineCallout(`Need ${formatCompactGc(cost)} for ${multCost}× Moonlight Free Spins!`)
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
    const receipt = nextRoll(isSuper ? 'moonlight-trinity:super-buy' : 'moonlight-trinity:buy')
    playSound('slotKick')
    playSound('slotBonusIntro')
    triggerHaptic('spinKick')

    setPendingBonus({
      baseStake: stake,
      entryCostGc: cost,
      preBonusWonGc: 0,
      receipt,
      fromBuy: true,
      clearBonusAwarded: false,
      startMult: isSuper ? SUPER_FS_START_MULT : 1,
      extraSpins: isSuper ? SUPER_FS_EXTRA_SPINS : 0,
    })
  }, [fsActive, pendingBonus, spinning, stake])

  // ---------------------------------------------------------------------------
  // Auto-Spin Driver
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (autoRemaining <= 0 || spinning || fsActive || pendingBonus || autoStopRef.current) {
      return undefined
    }
    const id = window.setTimeout(() => {
      if (!mountedRef.current || autoStopRef.current) return
      setAutoRemaining((n) => Math.max(0, n - 1))
      void executeBaseSpin(true)
    }, turboMode ? 220 : 520)
    return () => window.clearTimeout(id)
  }, [autoRemaining, executeBaseSpin, fsActive, pendingBonus, spinning, turboMode])

  const handleToggleAuto = useCallback((count: AutoSpinPreset) => {
    playSound('click')
    setAutoPreset(count)
    if (count === 0) {
      autoStopRef.current = true
      setAutoRemaining(0)
    } else {
      autoStopRef.current = false
      setAutoRemaining(count)
    }
  }, [])

  const handleStopAuto = useCallback(() => {
    playSound('click')
    autoStopRef.current = true
    setAutoRemaining(0)
  }, [])

  const isBigWinMidGame = autoRemaining > 0 || (fsActive && !bigWin?.isBonusFinale)

  useGameSpacebar(
    () => {
      autoStopRef.current = false
      void executeBaseSpin()
    },
    !spinning && !fsActive && !pendingBonus && !paytableOpen && !featureBuyOpen && (!bigWin || isBigWinMidGame) && stake <= balance,
  )

  // Remaining non-empty tiles count for visual grid-clear suspense!
  const remainingTileCount = useMemo(() => {
    let n = 0
    for (let r = 0; r < GRID_SIZE; r += 1) {
      for (let c = 0; c < GRID_SIZE; c += 1) {
        if (board[r]?.[c]) n += 1
      }
    }
    return n
  }, [board])

  const nearClearLevel: 'none' | 'warm' | 'hot' =
    !spinning || Boolean(pendingBonus) || remainingTileCount <= 0
      ? 'none'
      : remainingTileCount <= 4
        ? 'hot'
        : remainingTileCount <= 8
          ? 'warm'
          : 'none'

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
      if (dy >= 44 && Math.abs(dy) > Math.abs(dx) * 1.4 && !spinning && !fsActive && !pendingBonus && stake <= balance) {
        triggerHaptic('spinKick')
        autoStopRef.current = false
        void executeBaseSpin()
      }
    },
    [balance, executeBaseSpin, fsActive, pendingBonus, spinning, stake],
  )

  // Live2D Heroine Mood Choreography & Trinity Streak Tier (0..3)
  const live2dMood: PixiLive2DMascotProps['mood'] = spellBanner
    ? 'attack'
    : trinitySpinActive || fsActive || Boolean(gridClearBanner)
      ? 'overdrive'
      : (spinning && (cascadeMult >= 3 || matchedCoords.size > 0)) || winCelebrateActive || Boolean(bigWin)
        ? 'celebrate'
        : spinning && trinityMeter === 2
          ? 'tease'
          : 'idle'

  const live2dStreakLevel =
    trinitySpinActive || fsActive || Boolean(gridClearBanner)
      ? 3
      : Math.min(3, Math.max(0, trinityMeter))

  const hasWinFocus = matchedCoords.size > 0 || spellCoords.size > 0

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock results={results}>
      <div
        className="relative w-full max-w-full overflow-x-clip rounded-2xl border border-purple-300/35 bg-[radial-gradient(ellipse_at_80%_10%,rgba(168,85,247,0.3),transparent_48%),radial-gradient(ellipse_at_20%_15%,rgba(56,189,248,0.22),transparent_46%),linear-gradient(180deg,#090d24_0%,#17113a_48%,#241242_80%,#0d0c24_100%)] p-1.5 shadow-[0_0_52px_rgba(168,85,247,0.22)] sm:p-2.5 lg:p-3"
      >
        {/* Full Moon Halo & Enchanted Starfield Backdrop */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl" aria-hidden="true">
          <div
            className="absolute -right-12 -top-12 h-56 w-56 rounded-full opacity-35 blur-2xl transition-colors duration-500"
            style={{ backgroundColor: currentHeroineSpec.accent }}
          />
          <div className="absolute left-1/2 top-4 h-36 w-36 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(254,249,195,0.22)_0%,transparent_70%)] blur-xl" />
          {MOONLIT_STARS.map((st, idx) => (
            <motion.span
              key={idx}
              className="absolute rounded-full bg-amber-100"
              style={{
                left: st.left,
                top: st.top,
                width: st.size,
                height: st.size,
                boxShadow: '0 0 10px rgba(254, 240, 138, 0.85)',
              }}
              animate={reducedMotion ? { opacity: 0.45 } : { opacity: [0.2, 0.9, 0.2], scale: [0.8, 1.3, 0.8] }}
              transition={{ duration: st.dur, delay: st.delay, repeat: Infinity, ease: 'easeInOut' }}
            />
          ))}
        </div>

        <div className="relative z-10 flex flex-col gap-1.5 lg:gap-2">
          {/* Top Header Bar (Desktop lg+; mobile collapses into single-row HUD strip below) */}
          <div className="hidden flex-wrap items-center justify-between gap-1.5 rounded-xl border border-purple-300/30 bg-slate-950/65 px-2.5 py-1.5 backdrop-blur-md lg:flex">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-300/50 bg-gradient-to-r from-rose-500/25 via-sky-500/25 to-purple-500/25 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-100">
                <Moon className="h-3 w-3 text-amber-300" />
                Moonlight Trinity
              </span>
              {/* Crisp 5-Bolt Volatility Crest Badge */}
              <span
                title="4 of 5 Volatility — HIGH"
                aria-label="Volatility 4 of 5 HIGH"
                className="inline-flex items-center gap-1 rounded-full border border-purple-300/55 bg-gradient-to-r from-purple-500/20 via-fuchsia-500/20 to-amber-500/20 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-purple-100 shadow-[0_0_12px_rgba(192,132,252,0.22)]"
              >
                <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((b) => (
                    <Zap
                      key={b}
                      className={`h-2.5 w-2.5 ${
                        b <= 4
                          ? 'fill-amber-300 text-amber-300 drop-shadow-[0_0_4px_rgba(251,191,36,0.75)]'
                          : 'text-slate-600'
                      }`}
                    />
                  ))}
                </span>
                <span>HIGH</span>
              </span>
              <span className="hidden rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold text-sky-200 sm:inline-flex">
                5×5 Match-3+ Gravity · Clear Grid = 50× + FS
              </span>
              <span
                className="rounded-full border px-2 py-0.5 text-[10px] font-extrabold tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}55`,
                  backgroundColor: `${oddsCfg.accentHex}18`,
                  color: oddsCfg.accentHex,
                }}
              >
                {effectiveRtpPct.toFixed(1)}% RTP · Max 5,000×
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  setPaytableOpen(true)
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-purple-300/35 bg-purple-500/15 px-2.5 py-1 text-[11px] font-extrabold text-purple-100 transition hover:bg-purple-500/25"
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
                    ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                    : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <Zap className={`h-3.5 w-3.5 ${turboMode ? 'fill-current' : ''}`} />
                {turboMode ? 'Turbo ON' : 'Normal'}
              </button>
            </div>
          </div>

          {/* Mobile Ultra-Compact Single-Row HUD Strip (< lg): Compact Live2D Cameo + Mult + Meter + Return GC */}
          <div
            data-mobile-single-hud="true"
            className="flex items-center justify-between gap-1.5 rounded-xl border border-purple-300/40 bg-slate-950/88 px-2 py-1 shadow-md backdrop-blur-md lg:hidden"
          >
            <button
              type="button"
              onClick={handleHeroineHypeTap}
              aria-label={`Tap ${currentHeroineSpec.name} for hype`}
              title={`Tap ${currentHeroineSpec.name} for moonlight hype!`}
              className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-full border bg-slate-950/75 p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
              style={{ borderColor: `${currentHeroineSpec.accent}aa` }}
            >
              {!isDesktopStage && (
                <PixiLive2DMascot
                  src={currentHeroineSpec.artUrl}
                  winPoseAsset={currentHeroineSpec.winArtUrl}
                  alt={`${currentHeroineSpec.name} anime heroine`}
                  mood={live2dMood}
                  streakLevel={live2dStreakLevel}
                  accentHex={currentHeroineSpec.accent}
                  secondaryHex={currentHeroineSpec.secondary}
                  lookTargetX={mascotLook.x}
                  lookTargetY={mascotLook.y}
                  hypePulseSeq={hypePulseSeq}
                  reducedMotion={reducedMotion}
                  compactCameo
                  className="h-full w-full"
                />
              )}
            </button>

            <div className="grid min-w-0 flex-1 grid-cols-3 items-center gap-1 text-center">
              <div className="rounded-lg border border-amber-300/45 bg-indigo-950/85 px-1.5 py-0.5">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-amber-300 leading-tight">
                  Mult
                </span>
                <span className="block text-xs font-black text-white tabular-nums leading-tight">
                  {cascadeMult}×
                </span>
              </div>
              <div className="rounded-lg border border-purple-300/40 bg-indigo-950/85 px-1.5 py-0.5">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-purple-200 leading-tight">
                  {fsActive ? 'Free Spins' : 'Meter'}
                </span>
                <span className="block truncate text-xs font-black text-amber-200 tabular-nums leading-tight">
                  {fsActive ? `${fsSpinsLeft}/${fsTotalSpinsAwarded}` : trinitySpinActive ? '3/3 ★' : `${trinityMeter}/3`}
                </span>
              </div>
              <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5">
                <span className="block text-[7.5px] font-black uppercase tracking-wider text-emerald-200 leading-tight">
                  Return GC
                </span>
                <span className="block truncate text-xs font-black text-emerald-200 tabular-nums leading-tight">
                  {fsActive
                    ? formatCompactGc(fsTotalWonGc)
                    : spinning && spinWonGc > 0
                      ? formatCompactGc(spinWonGc)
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
              aria-label="Open Moonlight Trinity paytable"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-purple-300/35 bg-purple-500/15 text-purple-100"
            >
              <BookOpen className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Main Theater: Left 3-Segment Trinity Meter + Center 5×5 Gravity Grid + Right Swapping 3-Heroine Stage */}
          <div className="grid grid-cols-1 items-start gap-2 lg:grid-cols-[minmax(0,1fr)_260px] xl:grid-cols-[minmax(0,1fr)_290px]">
            {/* LEFT/CENTER: 5×5 Crystal Gravity Grid + Cascade Mult + Trinity Meter */}
            <div className="min-w-0 flex flex-col gap-1.5">
              {/* Top HUD Bar (Desktop lg+): Cascade Multiplier (1×→20×), 3-Segment Trinity Meter, Grid Remaining / Free Spins */}
              <div className="hidden flex-wrap items-center justify-between gap-1.5 rounded-xl border border-purple-300/35 bg-slate-950/75 px-2.5 py-1.5 lg:flex">
                {/* Escalating Cascade Multiplier Badge */}
                <motion.div
                  key={cascadeMult}
                  initial={cascadeMult > 1 ? { scale: 1.24 } : false}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-1 ${
                    cascadeMult >= 5
                      ? 'border-amber-300 bg-gradient-to-r from-amber-500/30 to-rose-500/30 shadow-[0_0_18px_rgba(251,191,36,0.4)]'
                      : cascadeMult > 1
                        ? 'border-sky-400/60 bg-sky-500/20'
                        : 'border-white/15 bg-white/5'
                  }`}
                >
                  <Sparkles className="h-4 w-4 text-amber-300" />
                  <div className="leading-tight">
                    <span className="block text-[8.5px] font-black uppercase tracking-widest text-amber-200">
                      {fsActive ? 'Persistent Mult' : 'Cascade Mult'}
                    </span>
                    <span className="text-sm font-black text-white tabular-nums">
                      {cascadeMult}× <span className="text-[10px] font-bold text-slate-400">/ 20×</span>
                    </span>
                  </div>
                </motion.div>

                {/* 3-Segment Glowing Trinity Meter */}
                <div className="flex items-center gap-2 rounded-xl border border-purple-300/40 bg-indigo-950/80 px-3 py-1.5">
                  <div className="leading-tight">
                    <span className="block text-[8.5px] font-black uppercase tracking-widest text-purple-200">
                      {trinitySpinActive ? 'TRINITY ACTIVE!' : 'Trinity Meter'}
                    </span>
                    <div className="mt-1 flex items-center gap-1.5">
                      {[1, 2, 3].map((seg) => {
                        const filled = trinityMeter >= seg || trinitySpinActive
                        const segColor =
                          seg === 1 ? '#fb7185' : seg === 2 ? '#38bdf8' : '#c084fc'
                        return (
                          <motion.div
                            key={seg}
                            animate={filled ? { scale: [1, 1.15, 1] } : { scale: 1 }}
                            transition={{ duration: 0.35 }}
                            className="h-2.5 w-8 rounded-full border border-white/25 transition-all sm:w-10"
                            style={{
                              backgroundColor: filled ? segColor : 'rgba(15,23,42,0.75)',
                              boxShadow: filled ? `0 0 12px ${segColor}` : 'none',
                            }}
                          />
                        )
                      })}
                    </div>
                  </div>
                  <span className="text-xs font-black text-amber-200 tabular-nums">
                    {trinitySpinActive ? '3/3' : `${trinityMeter}/3`}
                  </span>
                </div>

                {/* Right HUD: Free Spins Counter OR Remaining Tiles + Return */}
                {fsActive ? (
                  <div className="flex items-center gap-1.5">
                    <div className="rounded-xl border border-amber-300/60 bg-amber-500/20 px-2.5 py-1 text-right">
                      <span className="block text-[8.5px] font-black uppercase tracking-wider text-amber-200">
                        {HEROINES[fsHeroine].name} FS ({fsSpinsLeft}/{fsTotalSpinsAwarded})
                      </span>
                      <span className="text-xs font-black text-emerald-200 tabular-nums">
                        {formatCompactGc(fsTotalWonGc)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        fastForwardRef.current = true
                        playSound('click')
                      }}
                      className="rounded-lg border border-amber-300/50 bg-amber-400/20 px-2 py-1.5 text-[10px] font-black text-amber-100 hover:bg-amber-400/30"
                    >
                      Fast »
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="rounded-xl border border-white/15 bg-white/5 px-2.5 py-1 text-right">
                      <span className="block text-[8.5px] font-bold uppercase text-slate-300">
                        Tiles Left
                      </span>
                      <span
                        className={`text-xs font-black tabular-nums ${
                          remainingTileCount <= 6 ? 'text-amber-300' : 'text-white'
                        }`}
                      >
                        {remainingTileCount} / 25
                      </span>
                    </div>
                    <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-right">
                      <span className="block text-[8.5px] font-bold uppercase text-emerald-200">
                        Return
                      </span>
                      <span className="text-xs font-black text-emerald-200 tabular-nums">
                        {spinning && spinWonGc > 0
                          ? formatCompactGc(spinWonGc)
                          : formatCompactGc(lastReturnGc)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* 5×5 Moonlit Crystal Grid Container (Strict 100dvh mobile portrait & laptop fit) */}
              <div
                ref={gridStageRef}
                onPointerMove={handleGridPointerMove}
                onPointerLeave={handleGridPointerLeave}
                onTouchStart={handleGridTouchStart}
                onTouchEnd={handleGridTouchEnd}
                style={{
                  touchAction: 'manipulation',
                  borderColor:
                    nearClearLevel === 'hot'
                      ? '#fde047'
                      : nearClearLevel === 'warm'
                        ? '#fbbf24'
                        : `${currentHeroineSpec.accent}88`,
                }}
                className={`relative mx-auto w-full max-w-[min(100%,calc((100dvh-245px)*1.08))] lg:max-w-[min(450px,calc(100dvh-330px))] overflow-hidden rounded-2xl border-2 bg-[radial-gradient(circle_at_50%_45%,rgba(168,85,247,0.16),transparent_68%),linear-gradient(180deg,rgba(10,14,38,0.94)_0%,rgba(22,12,48,0.96)_100%)] p-1.5 transition-all duration-300 sm:p-2 ${
                  nearClearLevel === 'hot'
                    ? 'ring-2 ring-cyan-300/80 shadow-[inset_0_0_38px_rgba(250,204,21,0.28),0_0_38px_rgba(250,204,21,0.48),0_0_26px_rgba(56,189,248,0.45)]'
                    : nearClearLevel === 'warm'
                      ? 'ring-1 ring-amber-300/65 shadow-[inset_0_0_28px_rgba(250,204,21,0.2),0_0_28px_rgba(250,204,21,0.34)]'
                      : 'shadow-[0_14px_40px_rgba(0,0,0,0.6)]'
                }`}
              >
                {/* Smooth Near-Clear Anticipation Glow during Tumbles */}
                <AnimatePresence>
                  {nearClearLevel !== 'none' && !spellBanner && !gridClearBanner && !fsOverlayBanner && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-none absolute inset-0 z-20"
                    >
                      {!reducedMotion && (
                        <motion.div
                          aria-hidden="true"
                          animate={{ opacity: [0.14, 0.34, 0.14] }}
                          transition={{ duration: 0.72, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_50%,rgba(56,189,248,0.18)_0%,rgba(250,204,21,0.22)_58%,transparent_86%)]"
                        />
                      )}
                      <div className="flex justify-center pt-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/85 bg-slate-950/92 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-amber-200 shadow-[0_0_18px_rgba(250,204,21,0.65)]">
                          <Zap className="h-3 w-3 fill-amber-300 text-amber-300" />
                          Near Clear · {remainingTileCount} Tile{remainingTileCount === 1 ? '' : 's'} Left for +50×
                        </span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {/* Smooth Glowing SVG Spell Beams when Ruby / Sapphire / Amethyst Unleash Their Powers */}
                <AnimatePresence>
                  {spellBanner && (
                    <motion.div
                      key={spellBanner.headline}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: turboMode ? 0.16 : 0.28 }}
                      className="pointer-events-none absolute inset-0 z-25"
                    >
                      <motion.div
                        initial={{ opacity: 0, scaleX: 0.35 }}
                        animate={{ opacity: [0, 0.72, 0.18], scaleX: [0.35, 1.04, 1] }}
                        transition={{ duration: turboMode ? 0.24 : 0.56 }}
                        className="absolute inset-0"
                        style={{
                          background: `radial-gradient(circle at 92% 44%, ${spellBanner.beamColor}66 0%, transparent 66%)`,
                        }}
                      />
                      {!reducedMotion && spellCoords.size > 0 && (
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 100 100"
                          preserveAspectRatio="none"
                          className="absolute inset-0 h-full w-full overflow-visible"
                        >
                          <defs>
                            <filter id="mt-spell-glow" x="-30%" y="-30%" width="160%" height="160%">
                              <feGaussianBlur stdDeviation="1.35" result="blur" />
                              <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                              </feMerge>
                            </filter>
                          </defs>
                          {Array.from(spellCoords)
                            .slice(0, 12)
                            .map((coord, idx) => {
                              const [rStr, cStr] = coord.split(',')
                              const tr = Number(rStr) || 0
                              const tc = Number(cStr) || 0
                              const tx = (tc + 0.5) * 20
                              const ty = (tr + 0.5) * 20
                              const bend = ((idx % 2 === 0 ? -1 : 1) * (8 + (idx % 3) * 4))
                              const cx = (102 + tx) * 0.5
                              const cy = Math.max(4, Math.min(96, (44 + ty) * 0.5 + bend))
                              const beamPath = `M 102 44 Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`
                              const beamDelay = idx * (turboMode ? 0.015 : 0.032)
                              const beamDur = turboMode ? 0.22 : 0.44
                              return (
                                <g key={coord} filter="url(#mt-spell-glow)">
                                  <motion.path
                                    d={beamPath}
                                    fill="none"
                                    stroke={spellBanner.beamColor}
                                    strokeWidth="2.8"
                                    strokeLinecap="round"
                                    initial={{ pathLength: 0, opacity: 0.95 }}
                                    animate={{ pathLength: [0, 1, 1], opacity: [0.95, 1, 0] }}
                                    transition={{ duration: beamDur, delay: beamDelay, ease: 'easeOut' }}
                                  />
                                  <motion.path
                                    d={beamPath}
                                    fill="none"
                                    stroke="#ffffff"
                                    strokeWidth="1.05"
                                    strokeLinecap="round"
                                    initial={{ pathLength: 0, opacity: 0.95 }}
                                    animate={{ pathLength: [0, 1, 1], opacity: [0.95, 1, 0] }}
                                    transition={{ duration: beamDur, delay: beamDelay, ease: 'easeOut' }}
                                  />
                                  <motion.circle
                                    cx={tx}
                                    cy={ty}
                                    r="7.5"
                                    fill="none"
                                    stroke={spellBanner.beamColor}
                                    strokeWidth="1.8"
                                    initial={{ scale: 0.2, opacity: 0 }}
                                    animate={{ scale: [0.25, 1.35, 1.65], opacity: [0, 0.95, 0] }}
                                    transition={{
                                      duration: turboMode ? 0.22 : 0.42,
                                      delay: beamDelay + (turboMode ? 0.06 : 0.14),
                                      ease: 'easeOut',
                                    }}
                                    style={{ transformOrigin: `${tx}px ${ty}px` }}
                                  />
                                </g>
                              )
                            })}
                        </svg>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Dramatic Animated Girl Power Banner */}
                <AnimatePresence>
                  {spellBanner && (
                    <motion.div
                      key={`banner-${spellBanner.headline}`}
                      initial={{ opacity: 0, y: -14, scale: 0.9 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -10, scale: 0.95 }}
                      className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center"
                    >
                      <div
                        className="rounded-xl border-2 bg-slate-950/92 px-4 py-1.5 text-center shadow-2xl"
                        style={{
                          borderColor: spellBanner.beamColor,
                          boxShadow: `0 0 28px ${spellBanner.beamColor}80`,
                        }}
                      >
                        <span
                          className="block text-xs font-black uppercase tracking-widest"
                          style={{ color: spellBanner.beamColor }}
                        >
                          {spellBanner.headline}
                        </span>
                        <span className="block text-[11px] font-bold text-white">
                          {spellBanner.detail}
                        </span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* 5×5 Gravity Grid */}
                <div
                  className="grid grid-cols-5 gap-1.5 sm:gap-2"
                  role="grid"
                  aria-label="Moonlight Trinity 5 by 5 match-3 gravity grid"
                >
                  {Array.from({ length: GRID_SIZE }, (_, r) =>
                    Array.from({ length: GRID_SIZE }, (_, c) => {
                      const tile = board[r]?.[c] ?? null
                      const coordKey = `${r},${c}`
                      const isMatched = matchedCoords.has(coordKey)
                      const isWildSpawn = wildSpawnCoords.has(coordKey)
                      const isSpelled = spellCoords.has(coordKey)
                      const isDimmedByWin = hasWinFocus && !isMatched && !isWildSpawn && !isSpelled
                      const isFreshSpinDrop = Boolean(tile?.isNew)
                      const gravityRows = tile?.fallSteps ?? 0
                      const rowStagger = (GRID_SIZE - 1 - r) * (turboMode ? 0.008 : 0.015)
                      const colDelay = isFreshSpinDrop
                        ? (turboMode ? c * 0.016 : c * 0.032) + rowStagger
                        : gravityRows > 0
                          ? (turboMode ? c * 0.014 : c * 0.032) + rowStagger * 0.55
                          : 0

                      return (
                        <div
                          key={`${r}-${c}`}
                          className="relative aspect-square rounded-xl border border-indigo-400/15 bg-slate-950/55 p-1"
                        >
                          <AnimatePresence mode="popLayout">
                            {tile ? (
                              <motion.div
                                key={`${tile.uid}-${tile.dropSeq ?? 0}`}
                                initial={
                                  reducedMotion
                                    ? { opacity: 1 }
                                    : isFreshSpinDrop
                                      ? { y: -92 - r * 14, opacity: 0.2 }
                                      : gravityRows > 0
                                        ? { y: `${-gravityRows * 108}%`, opacity: 1 }
                                        : { scale: 0.55, opacity: 0 }
                                }
                                animate={
                                  isMatched
                                    ? {
                                        y: 0,
                                        scale: isWildSpawn ? [1, 1.2, 1.08] : [1, 1.15, 0.94],
                                        opacity: 1,
                                      }
                                    : isSpelled
                                      ? { y: 0, scale: [1, 1.16, 1], rotate: [0, -6, 6, 0], opacity: 1 }
                                      : { y: 0, opacity: isDimmedByWin ? 0.45 : 1, scale: 1 }
                                }
                                exit={
                                  reducedMotion
                                    ? { opacity: 0 }
                                    : { scale: [1.08, 1.24, 0], opacity: [1, 0.95, 0], rotate: 16 }
                                }
                                transition={{
                                  y: {
                                    type: 'spring',
                                    stiffness: gravityRows > 0 ? 360 : 340,
                                    damping: gravityRows > 0 ? 23 : 24,
                                    mass: 0.78,
                                    delay: colDelay,
                                  },
                                  opacity: { duration: turboMode ? 0.09 : 0.14, delay: isDimmedByWin ? 0 : colDelay },
                                  scale: { duration: turboMode ? 0.15 : 0.26, ease: 'easeOut' },
                                }}
                                className={`relative flex h-full w-full items-center justify-center rounded-lg border bg-gradient-to-br p-1 transition-[opacity,border-color,box-shadow] duration-150 ${SYMBOL_LABELS[tile.id].bg} ${
                                  isWildSpawn
                                    ? 'z-20 overflow-visible border-yellow-200 ring-2 ring-amber-300 shadow-[0_0_24px_rgba(254,240,138,0.95)]'
                                    : isMatched
                                      ? 'z-20 overflow-visible border-amber-200 ring-2 ring-amber-300 shadow-[0_0_24px_rgba(250,204,21,0.88)]'
                                      : isSpelled
                                        ? 'z-20 overflow-visible border-white ring-2 ring-cyan-300 shadow-[0_0_22px_rgba(56,189,248,0.92)]'
                                        : isDimmedByWin
                                          ? 'overflow-hidden border-white/10 opacity-45'
                                          : nearClearLevel === 'hot'
                                            ? 'z-10 overflow-hidden border-amber-200/90 ring-1 ring-cyan-300/75 shadow-[0_0_16px_rgba(250,204,21,0.55)]'
                                            : tile.id === 'wild'
                                              ? 'overflow-hidden border-amber-300/80 shadow-[0_0_14px_rgba(254,240,138,0.45)]'
                                              : 'overflow-hidden border-white/10'
                                }`}
                              >
                                {/* Subtle GPU vertical motion-blur shimmer during ballistic spin & gravity drops */}
                                {(isFreshSpinDrop || gravityRows > 0) && !reducedMotion && (
                                  <motion.span
                                    aria-hidden="true"
                                    initial={{ opacity: 0.68, scaleY: 1.4, y: -8 }}
                                    animate={{ opacity: 0, scaleY: 0.65, y: 4 }}
                                    transition={{
                                      duration: turboMode ? 0.13 : 0.23,
                                      delay: colDelay,
                                      ease: 'easeOut',
                                    }}
                                    className="pointer-events-none absolute inset-x-1 inset-y-0 z-10 rounded-lg bg-gradient-to-b from-white/50 via-purple-200/35 to-transparent blur-[1px]"
                                  />
                                )}

                                {/* Luminous Match-3 Starburst Pulse & Shatter Sparkle Burst */}
                                {isMatched && !isWildSpawn && !reducedMotion && (
                                  <>
                                    <motion.div
                                      aria-hidden="true"
                                      initial={{ opacity: 0.35, scale: 0.65 }}
                                      animate={{ opacity: [0.48, 0.98, 0.48], scale: [0.88, 1.18, 0.95] }}
                                      transition={{ duration: 0.36, repeat: Infinity }}
                                      className="pointer-events-none absolute -inset-1 rounded-xl bg-[radial-gradient(circle,rgba(254,240,138,0.65)_0%,transparent_72%)]"
                                    />
                                    <motion.span
                                      aria-hidden="true"
                                      initial={{ scale: 0.45, opacity: 0.95 }}
                                      animate={{ scale: 1.65, opacity: 0 }}
                                      transition={{ duration: turboMode ? 0.18 : 0.36, ease: 'easeOut' }}
                                      className="pointer-events-none absolute inset-0 rounded-full border-2 border-yellow-200"
                                    />
                                    {TRINITY_SHATTER_SPARKLES.map((sp, spIdx) => (
                                      <motion.span
                                        key={spIdx}
                                        aria-hidden="true"
                                        initial={{ x: 0, y: 0, scale: 0.4, opacity: 1, rotate: 0 }}
                                        animate={{
                                          x: sp.dx,
                                          y: sp.dy,
                                          scale: [0.65, 1.25, 0],
                                          opacity: [1, 1, 0],
                                          rotate: 90,
                                        }}
                                        transition={{
                                          duration: turboMode ? 0.18 : 0.34,
                                          delay: sp.delay,
                                          ease: 'easeOut',
                                        }}
                                        className="pointer-events-none absolute h-2 w-2 rotate-45 rounded-[1px]"
                                        style={{
                                          backgroundColor: sp.color,
                                          boxShadow: `0 0 8px ${sp.color}`,
                                        }}
                                      />
                                    ))}
                                  </>
                                )}

                                {/* Golden-Violet Wild Forge Shockwave Ring + 8 Radial Star Sparks on 3-Match Center */}
                                {isWildSpawn && !reducedMotion && (
                                  <div
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
                                  >
                                    <motion.span
                                      initial={{ scale: 0.25, opacity: 0.98 }}
                                      animate={{ scale: 2.15, opacity: 0 }}
                                      transition={{ duration: turboMode ? 0.2 : 0.42, ease: 'easeOut' }}
                                      className="absolute h-full w-full rounded-full border-2 border-purple-300 shadow-[0_0_22px_rgba(192,132,252,0.92),0_0_12px_rgba(254,240,138,0.95)]"
                                    />
                                    <motion.span
                                      initial={{ scale: 0.35, opacity: 1 }}
                                      animate={{ scale: 1.72, opacity: 0 }}
                                      transition={{ duration: turboMode ? 0.18 : 0.36, ease: 'easeOut' }}
                                      className="absolute h-[88%] w-[88%] rounded-full border-2 border-yellow-200 bg-[radial-gradient(circle,rgba(254,240,138,0.88)_0%,rgba(192,132,252,0.48)_48%,transparent_76%)]"
                                    />
                                    {WILD_FORGE_STAR_SPARKS.map((sp, spIdx) => (
                                      <span
                                        key={`wf-${spIdx}`}
                                        className="absolute left-1/2 top-1/2"
                                        style={{ transform: `rotate(${sp.angleDeg}deg)` }}
                                      >
                                        <motion.span
                                          initial={{ x: 2, scaleX: 0.3, opacity: 1 }}
                                          animate={{ x: [2, 18, 30], scaleX: [0.4, 1.3, 0.2], opacity: [1, 1, 0] }}
                                          transition={{
                                            duration: turboMode ? 0.19 : 0.38,
                                            delay: sp.delay,
                                            ease: 'easeOut',
                                          }}
                                          className="block h-[3px] w-4 -translate-y-1/2 rounded-full"
                                          style={{
                                            background: `linear-gradient(90deg, #ffffff 0%, ${sp.color} 68%, transparent 100%)`,
                                            boxShadow: `0 0 10px ${sp.color}`,
                                          }}
                                        />
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {/* Weighty Stretch-on-Fall -> Squash-and-Stretch Settle Wrapper */}
                                <motion.div
                                  style={{ transformOrigin: '50% 88%' }}
                                  initial={
                                    !reducedMotion && (isFreshSpinDrop || gravityRows > 0)
                                      ? { scaleY: 1.15, scaleX: 0.92 }
                                      : false
                                  }
                                  animate={
                                    !reducedMotion && (isFreshSpinDrop || gravityRows > 0)
                                      ? {
                                          scaleY: [1.15, 0.91, 1.03, 1.0],
                                          scaleX: [0.92, 1.06, 0.98, 1.0],
                                        }
                                      : { scaleY: 1, scaleX: 1 }
                                  }
                                  transition={{
                                    duration: turboMode ? 0.19 : 0.35,
                                    delay: colDelay,
                                    times: [0, 0.54, 0.8, 1],
                                    ease: 'easeOut',
                                  }}
                                  className="h-full w-full"
                                >
                                  <TrinitySymbolArt id={tile.id} />
                                </motion.div>

                                {isWildSpawn && (
                                  <span className="pointer-events-none absolute -top-1.5 right-0 rounded-full bg-amber-300 px-1 text-[8px] font-black text-slate-950 shadow">
                                    +WILD
                                  </span>
                                )}
                              </motion.div>
                            ) : (
                              /* Luminous Empty Cell showing progress toward Full Grid Clear! */
                              <div className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-purple-400/15 bg-indigo-950/20">
                                <span className="h-1.5 w-1.5 rounded-full bg-purple-400/25" />
                              </div>
                            )}
                          </AnimatePresence>
                        </div>
                      )
                    }),
                  )}
                </div>

                {/* Full Grid Clear / Trinity / Free Spins Banner Overlay */}
                <AnimatePresence>
                  {(gridClearBanner || fsOverlayBanner) && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.94 }}
                      className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/78 p-4 backdrop-blur-sm"
                    >
                      <div className="w-full max-w-md rounded-2xl border-2 border-amber-300/80 bg-gradient-to-b from-indigo-950/95 via-purple-950/95 to-slate-950/95 p-5 text-center shadow-[0_0_42px_rgba(250,204,21,0.45)]">
                        <Crown className="mx-auto mb-2 h-8 w-8 text-amber-300" />
                        <h3
                          className="text-lg font-black uppercase tracking-wider"
                          style={{ color: fsOverlayBanner?.accent ?? '#fde047' }}
                        >
                          {gridClearBanner ?? fsOverlayBanner?.title}
                        </h3>
                        {fsOverlayBanner && (
                          <p className="mt-1 text-xs font-bold text-slate-200">
                            {fsOverlayBanner.subtitle}
                          </p>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Moonlight Free Spins Heroine Volatility Selector Modal (Inline on Stage!) */}
                <AnimatePresence>
                  {pendingBonus && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 z-40 flex flex-col justify-center overflow-y-auto bg-slate-950/92 p-3 backdrop-blur-md"
                    >
                      <div className="text-center">
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-200">
                          <Moon className="h-3 w-3" />
                          {pendingBonus.clearBonusAwarded
                            ? 'Grid Clear +50×! Choose Your Heroine'
                            : (pendingBonus.startMult ?? 1) > 1
                              ? `Lunar Eclipse Super · ${pendingBonus.startMult}× Start + ${pendingBonus.extraSpins ?? 0} Extra Spins`
                              : 'Moonlight Free Spins · Choose Your Heroine'}
                        </span>
                        <h3 className="mt-1 text-base font-black text-white sm:text-lg">
                          Select Your Moonlight Trinity Bonus Mode
                        </h3>
                        <p className="text-[11px] font-semibold text-slate-300">
                          Persistent Cascade Multiplier up to 20× · Guaranteed Heroine Spell Every Non-Win
                        </p>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {HEROINE_ORDER.map((hid) => {
                          const spec = HEROINES[hid]
                          return (
                            <button
                              key={hid}
                              type="button"
                              onClick={() => void handleSelectFreeSpinsHeroine(hid)}
                              className="group flex flex-col items-center rounded-xl border-2 bg-slate-900/90 p-2.5 text-center transition hover:-translate-y-0.5 hover:brightness-110"
                              style={{
                                borderColor: `${spec.accent}aa`,
                                boxShadow: `0 0 18px ${spec.glow}`,
                              }}
                            >
                              <img
                                src={spec.artUrl}
                                alt={`${spec.name} Free Spins`}
                                className="h-24 w-auto object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.65)] transition group-hover:scale-105"
                              />
                              <span
                                className="mt-1 text-sm font-black uppercase tracking-wider"
                                style={{ color: spec.accent }}
                              >
                                {spec.name}
                              </span>
                              <span className="mt-0.5 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-black text-amber-200">
                                {Math.min(MAX_FS_SPINS_CAP, spec.fsSpins + (pendingBonus.extraSpins ?? 0))} Free Spins
                              </span>
                              <span className="mt-1 text-[10px] font-extrabold text-slate-200">
                                {spec.spellName}
                              </span>
                              <span className="mt-0.5 text-[9.5px] font-bold text-slate-400">
                                {spec.fsVolatility} · +{spec.fsRetrigger} Retrigger
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* RIGHT (Desktop lg+): Grounded Luminous Moonlit 3-Heroine Stage (Strict 100dvh laptop fit) */}
            <aside className="hidden flex-col gap-2 lg:flex">
              <div
                className="relative flex h-[min(calc(100dvh-315px),425px)] min-h-[290px] flex-col items-center justify-between overflow-hidden rounded-2xl border p-2.5 shadow-xl transition-all duration-500"
                style={{
                  borderColor: `${currentHeroineSpec.accent}66`,
                  background: currentHeroineSpec.stageGrad,
                }}
              >
                {/* Delicate Floating Moonlit Stardust Motes */}
                {!reducedMotion && (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                    {TRINITY_STAGE_DUST.map((mote, mIdx) => (
                      <motion.span
                        key={mIdx}
                        animate={{
                          y: [0, -24, 0],
                          opacity: [0.22, 0.82, 0.22],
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
                          backgroundColor: mIdx % 2 === 0 ? currentHeroineSpec.accent : '#fef08a',
                          boxShadow: `0 0 ${mote.size * 2.5}px ${mIdx % 2 === 0 ? currentHeroineSpec.accent : '#fef08a'}`,
                        }}
                      />
                    ))}
                  </div>
                )}

                {/* 3-Heroine Roster Switcher / Order Pills */}
                <div className="relative z-20 grid w-full grid-cols-3 gap-1">
                  {HEROINE_ORDER.map((hid) => {
                    const spec = HEROINES[hid]
                    const isActive = (fsActive ? fsHeroine : activeHeroine) === hid
                    return (
                      <button
                        key={hid}
                        type="button"
                        disabled={spinning || fsActive || Boolean(pendingBonus)}
                        onClick={() => {
                          playSound('click')
                          heroineIdxRef.current = HEROINE_ORDER.indexOf(hid)
                          setActiveHeroine(hid)
                          setHeroineCallout(spec.idleLine)
                        }}
                        className={`flex flex-col items-center rounded-lg border px-1.5 py-1 text-center backdrop-blur-sm transition disabled:cursor-default ${
                          isActive
                            ? 'bg-slate-950/75 shadow-md'
                            : 'border-white/10 bg-slate-950/35 opacity-65 hover:opacity-100'
                        }`}
                        style={{
                          borderColor: isActive ? spec.accent : undefined,
                          boxShadow: isActive ? `0 0 14px ${spec.glow}` : undefined,
                        }}
                      >
                        <span
                          className="text-[10px] font-black uppercase tracking-wider"
                          style={{ color: spec.accent }}
                        >
                          {spec.name}
                        </span>
                        <span className="text-[8.5px] font-bold text-slate-300">
                          {spec.spellName.replace(' Spell', '')}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {/* Live WebGL Live2D Swapping Heroine over Feathered Luminous Starlight Floor Pedestal */}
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
                        className="pointer-events-none absolute top-1 z-30 inline-flex items-center gap-1 rounded-full border border-amber-200/85 bg-slate-950/90 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-yellow-100 shadow-[0_0_20px_rgba(250,204,21,0.65)]"
                        style={{ borderColor: currentHeroineSpec.accent }}
                      >
                        <Sparkles className="h-2.5 w-2.5 text-yellow-200" />
                        {hypeToast}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Soft Concentric Circular Moonlit Aura */}
                  <motion.div
                    aria-hidden="true"
                    animate={
                      reducedMotion
                        ? undefined
                        : { scale: [0.95, 1.08, 0.95], opacity: [0.38, 0.68, 0.38] }
                    }
                    transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
                    className="pointer-events-none absolute top-1/2 h-56 w-56 -translate-y-1/2 rounded-full blur-2xl"
                    style={{ backgroundColor: currentHeroineSpec.glow }}
                  />
                  <motion.div
                    aria-hidden="true"
                    animate={
                      reducedMotion
                        ? undefined
                        : { scale: [0.98, 1.04, 0.98], opacity: [0.25, 0.46, 0.25] }
                    }
                    transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
                    className="pointer-events-none absolute top-1/2 h-48 w-48 -translate-y-1/2 rounded-full border"
                    style={{
                      borderColor: `${currentHeroineSpec.accent}55`,
                      boxShadow: `0 0 26px ${currentHeroineSpec.glow}`,
                    }}
                  />

                  {/* Feathered Luminous Moonlit Floor Glow Dais (zero harsh bottom box edge!) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-1/2 h-11 w-[92%] -translate-x-1/2 rounded-full blur-md transition-all duration-500"
                    style={{
                      background: `radial-gradient(ellipse at center, ${currentHeroineSpec.accent}90 0%, ${currentHeroineSpec.secondary}38 50%, transparent 78%)`,
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-1.5 left-1/2 h-3.5 w-[72%] -translate-x-1/2 rounded-full border"
                    style={{
                      borderColor: `${currentHeroineSpec.accent}66`,
                      background:
                        'radial-gradient(ellipse at center, rgba(255,251,235,0.42) 0%, transparent 74%)',
                    }}
                  />

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={currentHeroineSpec.id}
                      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 22, scale: 0.94 }}
                      animate={{ opacity: 1, x: 0, scale: 1 }}
                      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -20, scale: 0.94 }}
                      transition={{
                        opacity: { duration: 0.24 },
                        x: { type: 'spring', stiffness: 300, damping: 24 },
                        scale: { duration: 0.24 },
                      }}
                      className="relative z-10 h-[min(calc(100dvh-475px),250px)] min-h-[164px] w-full"
                    >
                      <button
                        type="button"
                        onClick={handleHeroineHypeTap}
                        aria-label={`Hype ${currentHeroineSpec.name}`}
                        title={`Tap ${currentHeroineSpec.name} for moonlight hype!`}
                        className="flex h-full w-full cursor-pointer items-end justify-center rounded-2xl border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
                      >
                        {isDesktopStage && (
                          <PixiLive2DMascot
                            src={currentHeroineSpec.artUrl}
                            winPoseAsset={currentHeroineSpec.winArtUrl}
                            alt={`${currentHeroineSpec.name} — ${currentHeroineSpec.spellName} anime heroine`}
                            mood={live2dMood}
                            streakLevel={live2dStreakLevel}
                            accentHex={currentHeroineSpec.accent}
                            secondaryHex={currentHeroineSpec.secondary}
                            lookTargetX={mascotLook.x}
                            lookTargetY={mascotLook.y}
                            hypePulseSeq={hypePulseSeq}
                            reducedMotion={reducedMotion}
                            className="h-full w-full"
                          />
                        )}
                      </button>
                    </motion.div>
                  </AnimatePresence>
                </div>

                {/* Translucent Floating Active Heroine Speech & Spell Description Card */}
                <div className="relative z-20 w-full rounded-xl border border-white/15 bg-slate-950/48 p-2.5 text-center backdrop-blur-md">
                  <span
                    className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest"
                    style={{ color: currentHeroineSpec.accent }}
                  >
                    <Wand2 className="h-3 w-3" />
                    {currentHeroineSpec.name} · {currentHeroineSpec.spellName}
                  </span>
                  <p className="mt-0.5 text-xs font-extrabold text-white">“{heroineCallout}”</p>
                  <p className="mt-1 text-[10px] font-semibold leading-snug text-slate-300">
                    {currentHeroineSpec.spellDesc}
                  </p>
                </div>
              </div>

              {/* Feature Buy Showcase Card (Desktop) */}
              <button
                type="button"
                disabled={spinning || fsActive || Boolean(pendingBonus)}
                onClick={() => {
                  playSound('click')
                  setFeatureBuyOpen(true)
                }}
                className="flex w-full items-center justify-between rounded-2xl border border-amber-300/65 bg-gradient-to-r from-rose-600/85 via-purple-600/85 to-sky-600/85 px-3.5 py-3 text-left text-white shadow-[0_0_24px_rgba(168,85,247,0.4)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <div className="min-w-0">
                  <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-200">
                    <Sparkles className="h-3.5 w-3.5" />
                    Studio Feature Buy · 3 Tiers
                  </span>
                  <span className="block text-xs font-black">25× · 80× · 180× Super</span>
                </div>
                <span className="shrink-0 rounded-lg bg-slate-950/65 px-2.5 py-1 text-xs font-black text-amber-200 tabular-nums">
                  {formatCompactGc(featureBuyCost)}
                </span>
              </button>
            </aside>
          </div>

          {/* Mobile Sticky Bottom Thumb Bar (< lg): Stake −/+ | Giant SPIN | Turbo | Buy */}
          <div
            data-mobile-thumb-bar="true"
            className="sticky bottom-0 z-30 -mx-1.5 flex items-center justify-between gap-1.5 rounded-t-2xl border-t border-purple-300/40 bg-slate-950/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,0.55)] backdrop-blur-md lg:hidden"
          >
            {/* Stake −/+ Stepper */}
            <div className="flex shrink-0 items-center gap-1 rounded-xl border border-white/15 bg-slate-900/90 p-1">
              <button
                type="button"
                disabled={spinning || fsActive || Boolean(pendingBonus) || stake <= 1}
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
                disabled={spinning || fsActive || Boolean(pendingBonus)}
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
              disabled={spinning || fsActive || Boolean(pendingBonus) || stake > balance}
              onClick={() => {
                triggerHaptic('spinKick')
                autoStopRef.current = false
                void executeBaseSpin()
              }}
              aria-label={
                spinning || fsActive || pendingBonus
                  ? pendingBonus
                    ? 'Choose heroine above'
                    : fsActive
                      ? `Free Spins ${fsSpinsLeft} left`
                      : 'Dropping grid'
                  : `Spin ${formatCompactGc(stake)}`
              }
              className="inline-flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#fb7185] via-[#c084fc] to-[#38bdf8] px-3 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(192,132,252,0.52)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {spinning || fsActive || pendingBonus ? (
                <>
                  <Pause className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {pendingBonus ? 'Choose' : fsActive ? `FS ${fsSpinsLeft}` : 'Spin...'}
                  </span>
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
                disabled={spinning || fsActive || Boolean(pendingBonus)}
                onClick={() => {
                  playSound('click')
                  setFeatureBuyOpen(true)
                }}
                aria-label="Open Moonlight Feature Buy"
                className="flex h-11 w-11 flex-col items-center justify-center rounded-xl border border-amber-300/65 bg-gradient-to-b from-rose-600/85 via-purple-600/85 to-sky-600/80 text-[9px] font-black uppercase text-white active:scale-95 disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-200" />
                <span>Buy</span>
              </button>
            </div>
          </div>

          {/* Unified Desktop Bottom Betting Console (lg+) */}
          <div className="hidden flex-col gap-1.5 rounded-2xl border border-purple-300/30 bg-slate-950/75 p-2 backdrop-blur-md sm:p-2.5 lg:flex">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1 rounded-xl border border-white/15 bg-slate-900/90 px-2 py-1">
                  <button
                    type="button"
                    disabled={spinning || fsActive || Boolean(pendingBonus)}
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
                      Stake
                    </span>
                    <span className="text-xs font-black text-amber-200 tabular-nums">
                      {formatCompactGc(stake)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={spinning || fsActive || Boolean(pendingBonus)}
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

                {/* Adaptive High-Roller Quick Stakes */}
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
                        disabled={spinning || fsActive || Boolean(pendingBonus)}
                        onClick={() => {
                          playSound('chip')
                          setStake(opt.amount)
                        }}
                        aria-pressed={active}
                        title={`Set stake to ${formatCredits(opt.amount)}`}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                          active
                            ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_12px_rgba(251,191,36,0.45)]'
                            : 'border-white/15 bg-white/5 text-slate-200 hover:border-purple-300/45 hover:bg-white/10'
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
                      disabled={fsActive || Boolean(pendingBonus)}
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

            {/* Bottom Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/10 pt-2.5">
              <div className="min-w-0 text-xs font-semibold text-slate-300 tabular-nums">
                Bankroll: <strong className="text-white">{formatCompactGc(balance)}</strong>
                <span className="mx-1.5 text-slate-600">·</span>
                <span>
                  Last Hit:{' '}
                  <strong className="text-amber-200">
                    {lastReturnMult > 0 ? `${lastReturnMult.toFixed(2)}×` : '—'}
                  </strong>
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
                  disabled={spinning || fsActive || Boolean(pendingBonus) || stake > balance}
                  onClick={() => {
                    autoStopRef.current = false
                    void executeBaseSpin()
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#fb7185] via-[#c084fc] to-[#38bdf8] px-6 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_26px_rgba(192,132,252,0.48)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
                >
                  {spinning || fsActive || pendingBonus ? (
                    <>
                      <Pause className="h-4 w-4" />
                      {pendingBonus
                        ? 'Choose Heroine Above'
                        : fsActive
                          ? `Free Spins (${fsSpinsLeft} Left)`
                          : trinitySpinActive
                            ? 'Trinity Spin Active...'
                            : 'Dropping...'}
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      Drop Grid ({formatCompactGc(stake)})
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
              aria-label="Moonlight Trinity studio feature buy showcase"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/82 p-3 backdrop-blur-md sm:p-5"
              onClick={() => setFeatureBuyOpen(false)}
            >
              <motion.div
                initial={{ scale: 0.94, y: 12 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.95, y: 8 }}
                onClick={(e) => e.stopPropagation()}
                className="relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl border-2 border-purple-300/65 bg-gradient-to-b from-[#1e1447] via-[#11102d] to-[#080917] p-4 text-slate-100 shadow-[0_0_64px_rgba(168,85,247,0.28),0_28px_80px_rgba(0,0,0,0.85)] sm:p-6"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-10 top-0 h-[2px] rounded-full bg-gradient-to-r from-transparent via-amber-300 to-transparent"
                />

                <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-purple-300/60 bg-purple-400/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-purple-200">
                        <Sparkles className="h-3 w-3 text-amber-300" />
                        Studio Feature Buy Showcase
                      </span>
                      <span className="rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                        100% Virtual GC
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-xl font-black text-white sm:text-2xl">
                      Moonlight Trinity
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
                  {/* CARD 1: BOOST ANTE / TRINITY OVERDRIVE 25x */}
                  <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-cyan-400/50 bg-gradient-to-b from-sky-500/18 via-indigo-950/80 to-[#090c1a] p-4 shadow-[0_0_24px_rgba(56,189,248,0.16)]">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-cyan-400 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] text-slate-950">
                          <Flame className="h-3 w-3" />
                          BOOST ANTE
                        </span>
                        <span className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-black text-cyan-200 tabular-nums">
                          25×
                        </span>
                      </div>
                      <h3 className="mt-3 text-base font-black text-white">Trinity Overdrive Spin</h3>
                      <p className="mt-1 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                        Instant 3/3 charged grid firing Ruby, Sapphire &amp; Amethyst spells back-to-back!
                      </p>

                      {/* 5-Bolt Volatility Meter */}
                      <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5">
                        <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                          Volatility
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="flex items-center gap-0.5" aria-label="3 of 5 volatility bolts">
                            {[1, 2, 3, 4, 5].map((b) => (
                              <Zap
                                key={b}
                                className={`h-3 w-3 ${b <= 3 ? 'fill-cyan-300 text-cyan-300' : 'text-slate-700'}`}
                              />
                            ))}
                          </span>
                          <span className="text-[9.5px] font-black text-cyan-200">MED-HIGH</span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-300/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-extrabold text-cyan-100">
                          <Wand2 className="h-2.5 w-2.5 text-cyan-300" />
                          All 3 Heroine Spells
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[10px] font-extrabold text-slate-100">
                          Grid Clear = +50× + FS
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                      <div className="flex items-baseline justify-between rounded-xl border border-white/10 bg-black/55 px-3 py-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Cost (25×)
                        </span>
                        <span className="text-base font-black text-cyan-200 tabular-nums">
                          {formatCredits(trinityBoostCost)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={spinning || fsActive || Boolean(pendingBonus) || trinityBoostCost > balance}
                        onClick={() => void executeBaseSpin(false, true)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-3.5 py-2.5 text-xs font-black text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Activate Bonus Feature
                      </button>
                    </div>
                  </div>

                  {/* CARD 2: STANDARD BONUS 80x */}
                  <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-violet-400/70 bg-gradient-to-b from-purple-500/22 via-indigo-950/80 to-[#090c1a] p-4 shadow-[0_0_28px_rgba(168,85,247,0.24)]">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-400 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.15em] text-slate-950">
                          <Sparkles className="h-3 w-3" />
                          STANDARD BONUS
                        </span>
                        <span className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                          80×
                        </span>
                      </div>
                      <h3 className="mt-3 text-base font-black text-white">Moonlight Free Spins</h3>
                      <p className="mt-1 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                        Pick Ruby (4), Sapphire (5), or Amethyst (8) with guaranteed spells &amp; persistent mult!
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
                                className={`h-3 w-3 ${b <= 4 ? 'fill-violet-300 text-violet-300' : 'text-slate-700'}`}
                              />
                            ))}
                          </span>
                          <span className="text-[9.5px] font-black text-violet-200">HIGH</span>
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-violet-300/40 bg-violet-500/18 px-2 py-0.5 text-[10px] font-extrabold text-violet-100">
                          <Moon className="h-2.5 w-2.5 text-amber-300" />
                          3-Heroine Selector
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-sky-300/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold text-sky-100">
                          Persistent Mult → 20×
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                      <div className="flex items-baseline justify-between rounded-xl border border-white/10 bg-black/55 px-3 py-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Cost (80×)
                        </span>
                        <span className="text-base font-black text-amber-200 tabular-nums">
                          {formatCredits(featureBuyCost)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={spinning || fsActive || Boolean(pendingBonus) || featureBuyCost > balance}
                        onClick={() => handleFeatureBuy('standard')}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-400 via-fuchsia-400 to-sky-400 px-3.5 py-2.5 text-xs font-black text-slate-950 shadow-[0_0_18px_rgba(192,132,252,0.42)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Activate Bonus Feature
                      </button>
                    </div>
                  </div>

                  {/* CARD 3: SUPER / EPIC BONUS 180x */}
                  <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border-2 border-amber-300/85 bg-gradient-to-b from-amber-500/24 via-purple-950/75 to-[#090c1a] p-4 shadow-[0_0_36px_rgba(251,191,36,0.28)]">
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
                          180×
                        </span>
                      </div>
                      <h3 className="mt-3 text-base font-black text-white">Lunar Eclipse Super</h3>
                      <p className="mt-1 min-h-[34px] text-[11.5px] leading-snug text-slate-300">
                        Pick any Heroine starting at a {SUPER_FS_START_MULT}× Persistent Multiplier with +{SUPER_FS_EXTRA_SPINS} extra Free Spins!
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
                          <Star className="h-2.5 w-2.5 text-yellow-300" />
                          {SUPER_FS_START_MULT}× Start Multiplier
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300/50 bg-amber-400/20 px-2 py-0.5 text-[10px] font-extrabold text-yellow-100">
                          <Sparkles className="h-2.5 w-2.5 text-amber-300" />
                          +{SUPER_FS_EXTRA_SPINS} Extra Spins
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                      <div className="flex items-baseline justify-between rounded-xl border border-amber-300/25 bg-black/55 px-3 py-2">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Cost (180×)
                        </span>
                        <span className="text-base font-black text-amber-200 tabular-nums">
                          {formatCredits(superFeatureBuyCost)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={spinning || fsActive || Boolean(pendingBonus) || superFeatureBuyCost > balance}
                        onClick={() => handleFeatureBuy('super')}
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

        {/* Moonlight Trinity Paytable & Rules Modal */}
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
                className="max-h-[86vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-purple-300/50 bg-gradient-to-b from-indigo-950 to-slate-950 p-4 text-slate-100 shadow-2xl sm:p-5"
              >
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-black text-amber-200">
                      <Trophy className="h-4 w-4 text-amber-300" />
                      Moonlight Trinity · Paytable &amp; Heroine Spells
                    </h2>
                    <p className="text-[11px] font-semibold text-slate-400">
                      5×5 Match-3+ Gravity Grid · Middle of 3-Match Spawns Crescent Wild · ~96.5% Calibrated RTP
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

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(['wild', ...HEROINE_SYMBOLS, ...LOW_SYMBOLS] as const).map((id) => {
                    const meta = SYMBOL_LABELS[id]
                    const pays = PAYTABLE[id]
                    return (
                      <div
                        key={id}
                        className="flex items-center gap-2 rounded-xl border border-white/10 bg-slate-900/75 p-2"
                      >
                        <div className="h-10 w-10 shrink-0">
                          <TrinitySymbolArt id={id} />
                        </div>
                        <div className="min-w-0 text-[10px] leading-tight tabular-nums">
                          <span className="block truncate font-black" style={{ color: meta.accent }}>
                            {meta.short}
                          </span>
                          <span className="block text-slate-300">3: {pays[0]}×</span>
                          <span className="block text-slate-200">4: {pays[1]}×</span>
                          <span className="block font-bold text-amber-200">5: {pays[2]}×</span>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {HEROINE_ORDER.map((hid) => {
                    const spec = HEROINES[hid]
                    return (
                      <div
                        key={hid}
                        className="rounded-xl border bg-slate-900/80 p-2.5 text-xs"
                        style={{ borderColor: `${spec.accent}55` }}
                      >
                        <strong className="flex items-center gap-1" style={{ color: spec.accent }}>
                          {hid === 'ruby' ? (
                            <Heart className="h-3.5 w-3.5" />
                          ) : hid === 'sapphire' ? (
                            <Star className="h-3.5 w-3.5" />
                          ) : (
                            <Zap className="h-3.5 w-3.5" />
                          )}
                          {spec.name} · {spec.spellName}
                        </strong>
                        <p className="mt-1 text-[11px] text-slate-300">{spec.spellDesc}</p>
                        <p className="mt-1 text-[10.5px] font-bold text-amber-200">
                          FS Mode: {spec.fsSpins} Spins · +{spec.fsRetrigger} Retrigger
                        </p>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-3 rounded-xl border border-amber-300/35 bg-amber-500/10 p-3 text-xs text-slate-200">
                  <strong className="text-amber-200">Trinity Meter &amp; Full Grid Clear (+50× Bonus):</strong>{' '}
                  Matching Heroine Emblems (or Mixed Heroines) charges the 3-segment Trinity Meter. Filling all 3 segments triggers a Free Trinity Spin where Ruby, Sapphire, and Amethyst cast back-to-back! Clearing every non-wild tile off the 5×5 grid awards an instant <strong>50× Grid Clear Bonus</strong> and opens the Moonlight Free Spins Selector!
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
        gameSlug="moonlight-trinity"
        gameTitle="Moonlight Trinity"
        mascotUrl={bigWin?.mascotUrl ?? currentHeroineSpec.artUrl}
        isMidGame={isBigWinMidGame}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => {
          setBigWin(null)
          if (!spinning && !fsActive) setWinCelebrateActive(false)
        }}
      />
    </GameWorkspace>
  )
}

export default MoonlightTrinityGame
