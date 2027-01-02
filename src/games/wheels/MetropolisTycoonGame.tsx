import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  BarChart3,
  Building2,
  Crown,
  Dices,
  Eye,
  Flame,
  Home,
  Landmark,
  Lock,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat, nextRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { PixiLive2DMascot, type PixiLive2DMascotProps } from '../../engines/slot/PixiLive2DMascot'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { CanvasCasinoDie } from '../../ui/CanvasCasinoDie'

type MetropolisHostMood = PixiLive2DMascotProps['mood']

const METROPOLIS_HOST_QUIPS = [
  'CHASE 4 ROLLS TO OWN THE SKYLINE!',
  'PASS GO TO DOUBLE EVERY ESTATE!',
  'TWIN RUBY DOUBLES = FREE ROLL!',
  'CHANCE MULTIPLIER STACKS TO 100×!',
  'PENTHOUSE VAULT OPEN FOR BUSINESS!',
] as const

const METROPOLIS_MOOD_META: Record<MetropolisHostMood, { label: string; dotHex: string }> = {
  idle: { label: 'LIVE', dotHex: '#34d399' },
  tease: { label: 'FLAP', dotHex: '#f59e0b' },
  attack: { label: 'ROLL', dotHex: '#38bdf8' },
  win: { label: 'WIN', dotHex: '#10d978' },
  celebrate: { label: 'WIN', dotHex: '#10d978' },
  overdrive: { label: 'VIP', dotHex: '#fde047' },
  'near-miss': { label: 'NEXT', dotHex: '#f43f5e' },
}

function useRollingOdometer(target: number, durationMs = 760, reducedMotion = false): number {
  const [display, setDisplay] = useState(target)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (reducedMotion || !Number.isFinite(target) || target <= 0) {
      setDisplay(target)
      return
    }
    const startTime = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(t >= 1 ? target : round2(target * eased))
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(tick)
      } else {
        rafRef.current = null
      }
    }
    rafRef.current = window.requestAnimationFrame(tick)
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [target, durationMs, reducedMotion])

  return display
}

// ---------------------------------------------------------------------------
// Types & Constants
// ---------------------------------------------------------------------------

const GAME_SLUG: GameSlug = 'metropolis-tycoon'
const BASE_RTP_PCT = 96.2
const MAX_BONUS_MULT = 10_000
const MAX_BOARD_ROLLS = 15

type BetSpotId = '1' | '2' | '5' | '10' | '2-rolls' | '4-rolls'
type WheelSegmentId = BetSpotId | 'chance'
type GamePhase = 'betting' | 'spinning' | 'chance-reveal' | 'bonus-board' | 'settled'
type BoardTileKind = 'go' | 'property' | 'chance' | 'vault' | 'tax' | 'jail' | 'parking' | 'go-to-jail'

interface BetSpotSpec {
  id: BetSpotId
  label: string
  short: string
  count: number
  isBonus: boolean
  baseNumberValue?: number
  rolls?: number
  color: string
  accent: string
  textColor: string
  payoutText: string
}

interface WheelHistoryEntry {
  id: string
  segment: WheelSegmentId
  carryMult: number
  finalMult: number
  wonGc: number
  note: string
}

interface ChanceCardModal {
  kind: 'instant' | 'multiplier'
  multiplier: number
  awardGc: number
  headline: string
  subline: string
}

interface BoardTileSpec {
  index: number
  gx: number
  gy: number
  name: string
  shortName: string
  kind: BoardTileKind
  districtColor: string
  baseMult: number
}

interface LiveBoardTile extends BoardTileSpec {
  currentMult: number
  houses: number
  hotel: boolean
}

interface BoardRollLogEntry {
  id: string
  rollNum: number
  d1: number
  d2: number
  isDoubles: boolean
  tileName: string
  eventText: string
  deltaText: string
  totalAfter: number
}

interface BonusBoardState {
  mode: 'wheel' | 'direct-live' | 'preview'
  triggerLabel: string
  baseStake: number // stake that gets multiplied by totalMult
  entryPaid: number // total GC deducted for accounting
  carryBoost: number
  tiles: LiveBoardTile[]
  tokenPos: number
  visitedTrail: number[]
  rollsLeft: number
  rollsUsed: number
  totalMult: number
  goPasses: number
  inJail: boolean
  jailAttempts: number
  dice: [number, number]
  diceRolling: boolean
  isHopping: boolean
  stage: 'upgrades' | 'ready' | 'rolling' | 'finished'
  activeBanner: string | null
  activeCard: { title: string; body: string; tone: 'gold' | 'emerald' | 'rose' } | null
  log: BoardRollLogEntry[]
  finalPayoutGc: number
  receipt: FairnessReceipt
}

interface AdaptiveStakeOption {
  label: string
  amount: number
  isPct?: boolean
  bg: string
  edge: string
  text: string
}

// ---------------------------------------------------------------------------
// 54-Segment Emerald & Gold Money Wheel Specification
// Exact Distribution: 1× (22), 2× (15), 5× (7), 10× (4), CHANCE (2), 2 ROLLS (3), 4 ROLLS (1) = 54
// ---------------------------------------------------------------------------

const BET_SPOTS: readonly BetSpotSpec[] = [
  {
    id: '1',
    label: '1×',
    short: '1',
    count: 22,
    isBonus: false,
    baseNumberValue: 1,
    color: '#cbd5e1',
    accent: '#475569',
    textColor: '#0f172a',
    payoutText: 'Pays 1:1',
  },
  {
    id: '2',
    label: '2×',
    short: '2',
    count: 15,
    isBonus: false,
    baseNumberValue: 2,
    color: '#10b981',
    accent: '#065f46',
    textColor: '#022c22',
    payoutText: 'Pays 2:1',
  },
  {
    id: '5',
    label: '5×',
    short: '5',
    count: 7,
    isBonus: false,
    baseNumberValue: 5,
    color: '#38bdf8',
    accent: '#1d4ed8',
    textColor: '#041428',
    payoutText: 'Pays 5:1',
  },
  {
    id: '10',
    label: '10×',
    short: '10',
    count: 4,
    isBonus: false,
    baseNumberValue: 10,
    color: '#c084fc',
    accent: '#6b21a8',
    textColor: '#1e0836',
    payoutText: 'Pays 10:1',
  },
  {
    id: '2-rolls',
    label: '2 ROLLS',
    short: '2R',
    count: 3,
    isBonus: true,
    rolls: 2,
    color: '#facc15',
    accent: '#a16207',
    textColor: '#1f1202',
    payoutText: '3D City · 2 Dice Rolls',
  },
  {
    id: '4-rolls',
    label: '4 ROLLS',
    short: '4R',
    count: 1,
    isBonus: true,
    rolls: 4,
    color: '#f43f5e',
    accent: '#b45309',
    textColor: '#fef9c3',
    payoutText: '3D City · 4 Dice Rolls',
  },
]

const SEGMENT_META: Record<
  WheelSegmentId,
  { label: string; short: string; color: string; accent: string; textColor: string }
> = {
  '1': { label: '1×', short: '1', color: '#cbd5e1', accent: '#475569', textColor: '#0f172a' },
  '2': { label: '2×', short: '2', color: '#10b981', accent: '#065f46', textColor: '#022c22' },
  '5': { label: '5×', short: '5', color: '#38bdf8', accent: '#1d4ed8', textColor: '#041428' },
  '10': { label: '10×', short: '10', color: '#c084fc', accent: '#6b21a8', textColor: '#1e0836' },
  chance: { label: 'CHANCE', short: '?', color: '#f59e0b', accent: '#92400e', textColor: '#1f1002' },
  '2-rolls': { label: '2 ROLLS', short: '2R', color: '#facc15', accent: '#a16207', textColor: '#1f1202' },
  '4-rolls': { label: '4 ROLLS', short: '4R', color: '#f43f5e', accent: '#991b1b', textColor: '#fef9c3' },
}

// Verified 54-segment balanced sequence:
// 1×(22), 2×(15), 5×(7), 10×(4), chance(2), 2-rolls(3), 4-rolls(1) = 54
const WHEEL_SEGMENTS: readonly WheelSegmentId[] = [
  '4-rolls', '1', '2', '1', '5', '1', '2', '10', '1',
  '2-rolls', '1', '2', '5', '1', '2', '1', '2', '5',
  'chance',  '1', '2', '1', '10', '1', '2', '5', '1',
  '2-rolls', '1', '2', '1', '5', '2', '1', '2', '1',
  'chance',  '1', '2', '10', '1', '2', '1', '5', '2',
  '2-rolls', '1', '2', '1', '5', '1', '10', '2', '1',
]

const CHANCE_MULT_POOL = [2, 2, 3, 3, 5, 5, 8, 10] as const

// ---------------------------------------------------------------------------
// 24 Perimeter Luxury Tiles on a 7×7 Isometric Board
// Traversal order: Bottom-Right GO (6,6) -> Left to JAIL (0,6) -> Top-Left FREE PARKING (0,0) -> Top-Right GO TO JAIL (6,0) -> Back to GO
// ---------------------------------------------------------------------------

const BOARD_TILES: readonly BoardTileSpec[] = [
  // Corner 0 (Bottom-Right)
  { index: 0, gx: 6, gy: 6, name: 'GO · Metropolis Gate', shortName: 'GO 2×', kind: 'go', districtColor: '#f5cf6b', baseMult: 5 },
  // Bottom-Left edge (gx: 5..1, gy: 6)
  { index: 1, gx: 5, gy: 6, name: 'Emerald Ave', shortName: 'EMERALD', kind: 'property', districtColor: '#10b981', baseMult: 5 },
  { index: 2, gx: 4, gy: 6, name: 'Community Vault', shortName: 'VAULT', kind: 'vault', districtColor: '#38bdf8', baseMult: 0 },
  { index: 3, gx: 3, gy: 6, name: 'Jade Gardens', shortName: 'JADE', kind: 'property', districtColor: '#10b981', baseMult: 6 },
  { index: 4, gx: 2, gy: 6, name: 'Luxury Tax', shortName: 'TAX -10%', kind: 'tax', districtColor: '#ef4444', baseMult: 0 },
  { index: 5, gx: 1, gy: 6, name: 'Amber Plaza', shortName: 'AMBER', kind: 'property', districtColor: '#f59e0b', baseMult: 8 },
  // Corner 6 (Bottom-Left)
  { index: 6, gx: 0, gy: 6, name: 'Metro Jail', shortName: 'JAIL', kind: 'jail', districtColor: '#94a3b8', baseMult: 0 },
  // Top-Left edge (gx: 0, gy: 5..1)
  { index: 7, gx: 0, gy: 5, name: 'Bronze Arcade', shortName: 'BRONZE', kind: 'property', districtColor: '#f59e0b', baseMult: 10 },
  { index: 8, gx: 0, gy: 4, name: 'Chance Card', shortName: 'CHANCE', kind: 'chance', districtColor: '#fb923c', baseMult: 0 },
  { index: 9, gx: 0, gy: 3, name: 'Golden Mile', shortName: 'GOLD MI', kind: 'property', districtColor: '#eab308', baseMult: 12 },
  { index: 10, gx: 0, gy: 2, name: 'Cobalt Row', shortName: 'COBALT', kind: 'property', districtColor: '#3b82f6', baseMult: 15 },
  { index: 11, gx: 0, gy: 1, name: 'Sapphire Tower', shortName: 'SAPPHIRE', kind: 'property', districtColor: '#3b82f6', baseMult: 20 },
  // Corner 12 (Top-Left)
  { index: 12, gx: 0, gy: 0, name: 'Free Parking', shortName: 'PARKING', kind: 'parking', districtColor: '#22c55e', baseMult: 20 },
  // Top-Right edge (gx: 1..5, gy: 0)
  { index: 13, gx: 1, gy: 0, name: 'Platinum Row', shortName: 'PLATINUM', kind: 'property', districtColor: '#e2e8f0', baseMult: 25 },
  { index: 14, gx: 2, gy: 0, name: 'Chance Card', shortName: 'CHANCE', kind: 'chance', districtColor: '#fb923c', baseMult: 0 },
  { index: 15, gx: 3, gy: 0, name: 'Silver Heights', shortName: 'SILVER', kind: 'property', districtColor: '#e2e8f0', baseMult: 30 },
  { index: 16, gx: 4, gy: 0, name: 'Estate Tax', shortName: 'TAX -10%', kind: 'tax', districtColor: '#ef4444', baseMult: 0 },
  { index: 17, gx: 5, gy: 0, name: 'Crimson Manor', shortName: 'CRIMSON', kind: 'property', districtColor: '#f43f5e', baseMult: 40 },
  // Corner 18 (Top-Right)
  { index: 18, gx: 6, gy: 0, name: 'Go To Jail', shortName: 'TO JAIL', kind: 'go-to-jail', districtColor: '#f43f5e', baseMult: 0 },
  // Bottom-Right edge (gx: 6, gy: 1..5)
  { index: 19, gx: 6, gy: 1, name: 'Ruby Spire', shortName: 'RUBY', kind: 'property', districtColor: '#f43f5e', baseMult: 50 },
  { index: 20, gx: 6, gy: 2, name: 'Community Vault', shortName: 'VAULT', kind: 'vault', districtColor: '#38bdf8', baseMult: 0 },
  { index: 21, gx: 6, gy: 3, name: 'Obsidian Terrace', shortName: 'OBSIDIAN', kind: 'property', districtColor: '#a855f7', baseMult: 75 },
  { index: 22, gx: 6, gy: 4, name: 'Diamond Penthouse', shortName: 'DIAMOND', kind: 'property', districtColor: '#38bdf8', baseMult: 120 },
  { index: 23, gx: 6, gy: 5, name: 'Royal Citadel', shortName: 'CITADEL', kind: 'property', districtColor: '#facc15', baseMult: 200 },
]

// ---------------------------------------------------------------------------
// Helpers (100% Provably Fair nextFloat — ZERO non-deterministic RNG)
// ---------------------------------------------------------------------------

function fairInt(scope: string, max: number): number {
  const safeMax = Math.max(1, Math.floor(max))
  return Math.min(safeMax - 1, Math.floor(nextFloat(scope) * safeMax))
}

function getAdaptiveStakeChips(balance: number): AdaptiveStakeOption[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', amount: 1_000, bg: '#0f2a22', edge: '#34d399', text: '#a7f3d0' },
      { label: '10K', amount: 10_000, bg: '#1e1b4b', edge: '#818cf8', text: '#e0e7ff' },
      { label: '50K', amount: 50_000, bg: '#4c0519', edge: '#fb7185', text: '#ffe4e6' },
      { label: '100K', amount: 100_000, bg: '#451a03', edge: '#fbbf24', text: '#fef3c7' },
      {
        label: '1%',
        amount: Math.max(1_000, Math.round(balance * 0.01)),
        isPct: true,
        bg: '#064e3b',
        edge: '#f5cf6b',
        text: '#fef08a',
      },
      {
        label: '5%',
        amount: Math.max(1_000, Math.round(balance * 0.05)),
        isPct: true,
        bg: '#78350f',
        edge: '#fde047',
        text: '#fef9c3',
      },
    ]
  }
  return [
    { label: '10', amount: 10, bg: '#0f2a22', edge: '#34d399', text: '#a7f3d0' },
    { label: '50', amount: 50, bg: '#1e293b', edge: '#38bdf8', text: '#e0f2fe' },
    { label: '250', amount: 250, bg: '#3b0764', edge: '#c084fc', text: '#f3e8ff' },
    { label: '1K', amount: 1_000, bg: '#451a03', edge: '#fbbf24', text: '#fef3c7' },
  ]
}

function easeOutWheelSpring(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  const base = 1 - Math.pow(1 - clamped, 4.35)
  const settle = clamped > 0.89 ? Math.sin(((clamped - 0.89) / 0.11) * Math.PI) * 0.0024 : 0
  return base + settle
}

function buildInitialBoardTiles(carryBoost: number): {
  tiles: LiveBoardTile[]
  upgradeSummary: string
} {
  const tiles: LiveBoardTile[] = BOARD_TILES.map((t) => ({
    ...t,
    currentMult: t.kind === 'property' ? Math.min(MAX_BONUS_MULT, Math.round(t.baseMult * carryBoost)) : t.baseMult,
    houses: 0,
    hotel: false,
  }))

  const propertyIndices = tiles
    .filter((t) => t.kind === 'property')
    .map((t) => t.index)

  // Drop 4 random Emerald Houses (+10× to +30×) and 2 random Luxury Gold Hotels (+80× to +245×)
  let houseDrops = 0
  let hotelDrops = 0

  for (let h = 0; h < 4; h += 1) {
    const pick = propertyIndices[fairInt(`metropolis:house:${h}`, propertyIndices.length)]
    const tile = tiles[pick]
    if (!tile) continue
    const add = (10 + fairInt(`metropolis:house-val:${h}`, 5) * 5) * carryBoost
    tile.houses = Math.min(3, tile.houses + 1)
    tile.currentMult = Math.min(MAX_BONUS_MULT, Math.round(tile.currentMult + add))
    houseDrops += 1
  }

  const premiumIndices = propertyIndices.filter((idx) => idx >= 11)
  for (let ht = 0; ht < 2; ht += 1) {
    const pool = premiumIndices.filter((idx) => !tiles[idx].hotel)
    if (pool.length === 0) break
    const pick = pool[fairInt(`metropolis:hotel:${ht}`, pool.length)]
    const tile = tiles[pick]
    const hotelBonus = (80 + fairInt(`metropolis:hotel-val:${ht}`, 4) * 55) * carryBoost
    tile.hotel = true
    tile.currentMult = Math.min(MAX_BONUS_MULT, Math.round(tile.currentMult + hotelBonus))
    hotelDrops += 1
  }

  return {
    tiles,
    upgradeSummary: `${houseDrops} Houses & ${hotelDrops} Gold Hotels dropped onto Metropolis estates!`,
  }
}

// ---------------------------------------------------------------------------
// Canvas 2D 54-Segment Art Deco Emerald & Gold Wheel Renderer
// ---------------------------------------------------------------------------

function drawMetropolisWheel(
  canvas: HTMLCanvasElement,
  rotation: number,
  flapperAngle: number,
  ledPhase: number,
  carryMult: number,
  centerTitle: string,
  centerSub: string,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const cssSize = canvas.clientWidth || 340
  const targetPx = Math.round(cssSize * dpr)
  if (canvas.width !== targetPx || canvas.height !== targetPx) {
    canvas.width = targetPx
    canvas.height = targetPx
  }

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, cssSize, cssSize)

  const cx = cssSize / 2
  const cy = cssSize / 2
  const outerR = cssSize * 0.478
  const wheelR = cssSize * 0.432
  const hubR = cssSize * 0.152
  const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length

  // Outer Emerald & Burnished Gold Art Deco Rim
  const rimGrad = ctx.createRadialGradient(cx, cy, wheelR, cx, cy, outerR)
  rimGrad.addColorStop(0, '#064e3b')
  rimGrad.addColorStop(0.38, '#d97706')
  rimGrad.addColorStop(0.66, '#f5cf6b')
  rimGrad.addColorStop(0.88, '#064e3b')
  rimGrad.addColorStop(1, '#022c22')
  ctx.beginPath()
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2)
  ctx.fillStyle = rimGrad
  ctx.fill()
  ctx.lineWidth = 2.2
  ctx.strokeStyle = '#fde68a'
  ctx.stroke()

  // 27 Studio Chasing Champagne LED Bulbs
  const bulbCount = 27
  const bulbOrbit = (outerR + wheelR) * 0.504
  for (let b = 0; b < bulbCount; b += 1) {
    const a = (b / bulbCount) * Math.PI * 2 - Math.PI / 2
    const bx = cx + Math.cos(a) * bulbOrbit
    const by = cy + Math.sin(a) * bulbOrbit
    const lit = (b + ledPhase) % 3 === 0
    ctx.beginPath()
    ctx.arc(bx, by, lit ? 3.2 : 2.1, 0, Math.PI * 2)
    ctx.fillStyle = lit ? '#fef08a' : 'rgba(167, 243, 208, 0.35)'
    ctx.fill()
  }

  // 54 Wheel Segments
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const segId = WHEEL_SEGMENTS[i]
    const meta = SEGMENT_META[segId]
    const startA = -Math.PI / 2 + rotation + i * sliceAngle - sliceAngle / 2
    const endA = startA + sliceAngle
    const midA = (startA + endA) / 2

    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, wheelR, startA, endA)
    ctx.closePath()

    const segGrad = ctx.createRadialGradient(cx, cy, hubR, cx, cy, wheelR)
    if (segId === '4-rolls') {
      segGrad.addColorStop(0, '#7f1d1d')
      segGrad.addColorStop(0.58, '#e11d48')
      segGrad.addColorStop(1, '#fde047')
    } else if (segId === '2-rolls') {
      segGrad.addColorStop(0, '#92400e')
      segGrad.addColorStop(0.65, '#f59e0b')
      segGrad.addColorStop(1, '#fef08a')
    } else if (segId === 'chance') {
      segGrad.addColorStop(0, '#78350f')
      segGrad.addColorStop(0.65, '#ea580c')
      segGrad.addColorStop(1, '#fbbf24')
    } else {
      segGrad.addColorStop(0, meta.accent)
      segGrad.addColorStop(1, meta.color)
    }

    ctx.fillStyle = segGrad
    ctx.fill()
    ctx.lineWidth = carryMult > 1 ? 1.15 : 0.75
    ctx.strokeStyle = carryMult > 1 ? 'rgba(253, 224, 71, 0.75)' : 'rgba(2, 18, 13, 0.75)'
    ctx.stroke()

    // Radial Segment Label
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(midA)
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = meta.textColor
    const isSpecial = segId === '2-rolls' || segId === '4-rolls' || segId === 'chance'
    const fontSize = Math.max(8, Math.round(cssSize * (isSpecial ? 0.026 : 0.028)))
    ctx.font = `900 ${fontSize}px ui-sans-serif, system-ui, sans-serif`
    ctx.fillText(meta.short, wheelR - 10, 0)
    ctx.restore()
  }

  // Brass Divider Pegs
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const pegA = -Math.PI / 2 + rotation + i * sliceAngle + sliceAngle / 2
    const px = cx + Math.cos(pegA) * (wheelR - 3.5)
    const py = cy + Math.sin(pegA) * (wheelR - 3.5)
    ctx.beginPath()
    ctx.arc(px, py, 2.2, 0, Math.PI * 2)
    ctx.fillStyle = '#fef3c7'
    ctx.fill()
    ctx.lineWidth = 0.8
    ctx.strokeStyle = '#78350f'
    ctx.stroke()
  }

  // Inner Emerald & Gold Art Deco Hub
  const hubGrad = ctx.createRadialGradient(cx - 7, cy - 7, 3, cx, cy, hubR)
  hubGrad.addColorStop(0, '#065f46')
  hubGrad.addColorStop(0.72, '#022c22')
  hubGrad.addColorStop(1, '#020617')
  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.fillStyle = hubGrad
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = carryMult > 1 ? '#fde047' : '#f5cf6b'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fef08a'
  ctx.font = `900 ${Math.max(11, Math.round(cssSize * 0.044))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(carryMult > 1 ? `${carryMult}× LIVE` : centerTitle, cx, cy - 7)
  ctx.fillStyle = '#a7f3d0'
  ctx.font = `800 ${Math.max(8, Math.round(cssSize * 0.022))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(centerSub, cx, cy + 12)

  // Glowing Overhead 12-o'clock Brass Pointer Flapper
  ctx.save()
  ctx.translate(cx, cy - outerR + 3)
  ctx.rotate(flapperAngle)
  ctx.beginPath()
  ctx.moveTo(-10, -4)
  ctx.lineTo(10, -4)
  ctx.lineTo(0, 25)
  ctx.closePath()
  const ptrGrad = ctx.createLinearGradient(0, -4, 0, 25)
  ptrGrad.addColorStop(0, '#fef9c3')
  ptrGrad.addColorStop(0.5, '#f59e0b')
  ptrGrad.addColorStop(1, '#b45309')
  ctx.fillStyle = ptrGrad
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 4.6, 0, Math.PI * 2)
  ctx.fillStyle = '#10b981'
  ctx.fill()
  ctx.restore()

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Isometric 3D Ruby Dice Component (Pure SVG + Framer Motion)
// ---------------------------------------------------------------------------

function RubyDie({
  value,
  rolling,
  index,
  rollSeq,
  reducedMotion = false,
}: {
  value: number
  rolling: boolean
  index: number
  rollSeq: number
  reducedMotion?: boolean
}) {
  const dir = index === 0 ? 1 : -1
  return (
    <div className="relative h-14 w-14 shrink-0 [perspective:680px] sm:h-16 sm:w-16">
      <motion.div
        key={`${index}-${rollSeq}-${rolling ? 'roll' : 'land'}`}
        initial={
          reducedMotion
            ? { scale: 1 }
            : rolling
              ? { rotateX: 0, rotateY: 0, rotateZ: 0, y: 0, scale: 1 }
              : { rotateX: dir * 18, rotateY: -dir * 14, scale: 1.08 }
        }
        animate={
          reducedMotion
            ? { scale: 1 }
            : rolling
              ? {
                  rotateX: [0, dir * 180, dir * 360],
                  rotateY: [0, -dir * 160, -dir * 360],
                  rotateZ: [0, dir * 180, dir * 360],
                  y: [0, -14, 4, -8, 0],
                  scale: [1, 1.14, 0.94, 1.06, 1],
                }
              : { rotateX: 0, rotateY: 0, rotateZ: 0, y: 0, scale: 1 }
        }
        transition={
          rolling
            ? { duration: 0.62, ease: [0.22, 1, 0.36, 1] }
            : { type: 'spring', stiffness: 380, damping: 20 }
        }
        className="relative h-full w-full [transform-style:preserve-3d]"
      >
        <CanvasCasinoDie
          value={value}
          rolling={rolling}
          variant="ruby"
          active={true}
          reducedMotion={reducedMotion}
          className="h-full w-full"
          ariaLabel={`Ruby die ${index + 1}: ${value}`}
        />
      </motion.div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Isometric 3D Metropolis 24-Tile Property Board (60fps HTML5 Canvas)
// ---------------------------------------------------------------------------

function isoProject(gx: number, gy: number) {
  const originX = 380
  const originY = 58
  const stepX = 51
  const stepY = 27.5
  return {
    x: originX + (gx - gy) * stepX,
    y: originY + (gx + gy) * stepY,
  }
}

function fillIsoPoly(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<readonly [number, number]>,
) {
  ctx.beginPath()
  for (let i = 0; i < pts.length; i += 1) {
    const [x, y] = pts[i]
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

function drawRoundedBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w * 0.5, h * 0.5)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

function drawGoldSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rot: number,
  color: string,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.beginPath()
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4
    const rad = i % 2 === 0 ? r : r * 0.28
    const px = Math.cos(a) * rad
    const py = Math.sin(a) * rad
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function IsometricMetropolisBoardCanvas({
  board,
  reducedMotion,
}: {
  board: BonusBoardState
  reducedMotion: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const boardRef = useRef<BonusBoardState>(board)
  boardRef.current = board

  const orderedTiles = useMemo(
    () => [...board.tiles].sort((a, b) => a.gx + a.gy - (b.gx + b.gy) || a.gx - b.gx),
    [board.tiles],
  )
  const orderedRef = useRef(orderedTiles)
  orderedRef.current = orderedTiles

  const tokenAnimRef = useRef({
    fromX: isoProject(board.tiles[board.tokenPos].gx, board.tiles[board.tokenPos].gy).x,
    fromY: isoProject(board.tiles[board.tokenPos].gx, board.tiles[board.tokenPos].gy).y,
    toX: isoProject(board.tiles[board.tokenPos].gx, board.tiles[board.tokenPos].gy).x,
    toY: isoProject(board.tiles[board.tokenPos].gx, board.tiles[board.tokenPos].gy).y,
    curX: isoProject(board.tiles[board.tokenPos].gx, board.tiles[board.tokenPos].gy).x,
    curY: isoProject(board.tiles[board.tokenPos].gx, board.tiles[board.tokenPos].gy).y,
    moveStart: 0,
    burstStart: 0,
    lastPos: board.tokenPos,
    lastRollsUsed: board.rollsUsed,
    sparkles: [] as Array<{ x: number; y: number; born: number; vx: number; vy: number; gold: boolean }>,
  })

  useEffect(() => {
    const activeTile = board.tiles[board.tokenPos]
    if (!activeTile) return
    const nextPt = isoProject(activeTile.gx, activeTile.gy)
    const anim = tokenAnimRef.current
    const now = performance.now()
    if (anim.lastPos !== board.tokenPos || anim.lastRollsUsed !== board.rollsUsed) {
      anim.fromX = anim.curX
      anim.fromY = anim.curY
      anim.toX = nextPt.x
      anim.toY = nextPt.y
      anim.moveStart = now
      anim.burstStart = now
      anim.lastPos = board.tokenPos
      anim.lastRollsUsed = board.rollsUsed
    }
  }, [board.tokenPos, board.rollsUsed, board.tiles])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId: number | null = null
    let cssW = 760
    let cssH = 448

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect()
      cssW = rect.width > 16 ? rect.width : 760
      cssH = rect.height > 16 ? rect.height : (cssW * 448) / 760
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const bw = Math.max(1, Math.round(cssW * dpr))
      const bh = Math.max(1, Math.round(cssH * dpr))
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const hw = 47
    const hh = 25
    const depth = 13

    const draw = (now: number) => {
      const b = boardRef.current
      const tiles = orderedRef.current
      const anim = tokenAnimRef.current
      const t = reducedMotion ? 0.5 : now * 0.001

      const sx = cssW / 760
      const sy = cssH / 448

      ctx.save()
      ctx.clearRect(0, 0, cssW, cssH)
      ctx.scale(sx, sy)

      // 1. Rotating Art-Deco Volumetric Searchlight Beams behind Central Skyline
      ctx.save()
      const beams = [
        { ox: 305, oy: 230, baseA: -Math.PI * 0.62, amp: 0.28, speed: 0.55, color: '250, 204, 21' },
        { ox: 380, oy: 222, baseA: -Math.PI * 0.5, amp: 0.24, speed: 0.42, color: '52, 211, 153' },
        { ox: 455, oy: 230, baseA: -Math.PI * 0.38, amp: 0.28, speed: -0.5, color: '250, 204, 21' },
      ]
      for (const bm of beams) {
        const ang = bm.baseA + Math.sin(t * bm.speed) * bm.amp
        const len = 250
        const spread = 0.14
        const x1 = bm.ox + Math.cos(ang - spread) * len
        const y1 = bm.oy + Math.sin(ang - spread) * len
        const x2 = bm.ox + Math.cos(ang + spread) * len
        const y2 = bm.oy + Math.sin(ang + spread) * len
        const lg = ctx.createLinearGradient(bm.ox, bm.oy, (x1 + x2) * 0.5, (y1 + y2) * 0.5)
        lg.addColorStop(0, `rgba(${bm.color}, 0.22)`)
        lg.addColorStop(0.55, `rgba(${bm.color}, 0.07)`)
        lg.addColorStop(1, `rgba(${bm.color}, 0)`)
        fillIsoPoly(ctx, [
          [bm.ox, bm.oy],
          [x1, y1],
          [x2, y2],
        ])
        ctx.fillStyle = lg
        ctx.fill()
      }
      ctx.restore()

      // 2. Central Courtyard Isometric Platform + Radial Skyline Glow
      fillIsoPoly(ctx, [
        [380, 98],
        [615, 224],
        [380, 350],
        [145, 224],
      ])
      const courtGrad = ctx.createRadialGradient(380, 224, 18, 380, 224, 220)
      courtGrad.addColorStop(0, '#0a3629')
      courtGrad.addColorStop(0.6, '#05211a')
      courtGrad.addColorStop(1, '#03130f')
      ctx.fillStyle = courtGrad
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = 'rgba(245, 207, 107, 0.3)'
      ctx.stroke()

      // Glowing Skyline Atmosphere Pool
      ctx.save()
      ctx.translate(380, 224)
      ctx.scale(1.85, 0.95)
      const skyGlow = ctx.createRadialGradient(0, 0, 8, 0, 0, 100)
      skyGlow.addColorStop(0, 'rgba(250, 204, 21, 0.32)')
      skyGlow.addColorStop(0.55, 'rgba(16, 185, 129, 0.14)')
      skyGlow.addColorStop(1, 'rgba(3, 11, 9, 0)')
      ctx.fillStyle = skyGlow
      ctx.beginPath()
      ctx.arc(0, 0, 100, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      // 3. Dramatic 3D Art-Deco Central Golden Skyline Towers
      const towerGold = ctx.createLinearGradient(354, 112, 380, 234)
      towerGold.addColorStop(0, '#fef08a')
      towerGold.addColorStop(0.55, '#d97706')
      towerGold.addColorStop(1, '#451a03')

      const towerEmerald = ctx.createLinearGradient(274, 170, 296, 234)
      towerEmerald.addColorStop(0, '#34d399')
      towerEmerald.addColorStop(0.6, '#047857')
      towerEmerald.addColorStop(1, '#022c22')

      // Back Emerald Towers
      fillIsoPoly(ctx, [[315, 226], [315, 152], [337, 140], [337, 214]])
      ctx.fillStyle = '#065f46'
      ctx.fill()
      ctx.strokeStyle = '#34d399'
      ctx.lineWidth = 0.8
      ctx.stroke()

      fillIsoPoly(ctx, [[337, 214], [337, 140], [356, 150], [356, 224]])
      ctx.fillStyle = '#022c22'
      ctx.fill()
      ctx.strokeStyle = '#10b981'
      ctx.stroke()

      fillIsoPoly(ctx, [[405, 214], [405, 146], [426, 136], [426, 204]])
      ctx.fillStyle = '#065f46'
      ctx.fill()
      ctx.strokeStyle = '#34d399'
      ctx.stroke()

      fillIsoPoly(ctx, [[426, 204], [426, 136], [446, 148], [446, 216]])
      ctx.fillStyle = '#022c22'
      ctx.fill()
      ctx.strokeStyle = '#10b981'
      ctx.stroke()

      // Grand Central Gold Empire Spire
      fillIsoPoly(ctx, [[354, 234], [354, 126], [380, 112], [380, 220]])
      ctx.fillStyle = towerGold
      ctx.fill()
      ctx.strokeStyle = '#fef08a'
      ctx.lineWidth = 1.1
      ctx.stroke()

      fillIsoPoly(ctx, [[380, 220], [380, 112], [406, 126], [406, 234]])
      ctx.fillStyle = '#78350f'
      ctx.fill()
      ctx.strokeStyle = '#f59e0b'
      ctx.stroke()

      // Spire Pyramid & Pulsing Golden Apex Beacon
      fillIsoPoly(ctx, [[368, 118], [380, 80], [392, 118]])
      ctx.fillStyle = '#fef08a'
      ctx.fill()

      const apexPulse = reducedMotion ? 1 : 0.72 + 0.35 * Math.sin(t * 4.5)
      const apexGlow = ctx.createRadialGradient(380, 80, 1, 380, 80, 16 * apexPulse)
      apexGlow.addColorStop(0, 'rgba(254, 249, 195, 0.95)')
      apexGlow.addColorStop(0.5, 'rgba(250, 204, 21, 0.35)')
      apexGlow.addColorStop(1, 'rgba(250, 204, 21, 0)')
      ctx.fillStyle = apexGlow
      ctx.beginPath()
      ctx.arc(380, 80, 16 * apexPulse, 0, Math.PI * 2)
      ctx.fill()

      // Illuminated Art-Deco Windows (with subtle shimmer)
      const winRows = [138, 152, 166, 180, 194]
      for (let wi = 0; wi < winRows.length; wi += 1) {
        const wy = winRows[wi]
        const shimmer = reducedMotion ? 0.85 : 0.65 + 0.3 * Math.sin(t * 2.5 + wi * 1.1)
        ctx.fillStyle = `rgba(254, 249, 195, ${shimmer.toFixed(3)})`
        ctx.fillRect(362, wy, 4, 7)
        ctx.fillRect(370, wy - 3, 4, 7)
        ctx.fillStyle = `rgba(251, 191, 36, ${(shimmer * 0.78).toFixed(3)})`
        ctx.fillRect(386, wy - 3, 4, 7)
        ctx.fillRect(394, wy, 4, 7)
      }

      // Side Emerald Terraces
      fillIsoPoly(ctx, [[274, 234], [274, 186], [296, 174], [296, 222]])
      ctx.fillStyle = towerEmerald
      ctx.fill()
      ctx.strokeStyle = '#6ee7b7'
      ctx.lineWidth = 0.8
      ctx.stroke()
      fillIsoPoly(ctx, [[296, 222], [296, 174], [316, 186], [316, 234]])
      ctx.fillStyle = '#064e3b'
      ctx.fill()

      fillIsoPoly(ctx, [[444, 234], [444, 182], [466, 170], [466, 222]])
      ctx.fillStyle = towerEmerald
      ctx.fill()
      ctx.strokeStyle = '#6ee7b7'
      ctx.stroke()
      fillIsoPoly(ctx, [[466, 222], [466, 170], [486, 182], [486, 234]])
      ctx.fillStyle = '#064e3b'
      ctx.fill()

      // Central Floating Multiplier Crest Plaque
      ctx.save()
      ctx.translate(380, 260)
      drawRoundedBox(ctx, -94, -23, 188, 48, 12)
      ctx.fillStyle = 'rgba(2, 18, 13, 0.9)'
      ctx.fill()
      ctx.lineWidth = 1.9
      ctx.strokeStyle = '#f5cf6b'
      ctx.stroke()

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#a7f3d0'
      ctx.font = '800 9px ui-sans-serif, system-ui, sans-serif'
      ctx.fillText('TOTAL BONUS MULTIPLIER', 0, -9)
      ctx.fillStyle = '#fef08a'
      ctx.font = '900 20px ui-sans-serif, system-ui, sans-serif'
      ctx.fillText(`${b.totalMult.toLocaleString('en-US')}×`, 0, 11)
      ctx.restore()

      // 4. 24 Painter's-Sorted 3D Extruded Beveled Property Slabs
      const visitedSet = new Set(b.visitedTrail)
      for (let i = 0; i < tiles.length; i += 1) {
        const tile = tiles[i]
        const pt = isoProject(tile.gx, tile.gy)
        const isCurrent = b.tokenPos === tile.index
        const isTrail = visitedSet.has(tile.index)
        const isCorner =
          tile.kind === 'go' ||
          tile.kind === 'jail' ||
          tile.kind === 'parking' ||
          tile.kind === 'go-to-jail'

        const lift = isCurrent ? (reducedMotion ? -3 : -3.5 - Math.sin(t * 4) * 1.2) : 0
        const x = pt.x
        const y = pt.y + lift

        // Extruded 3D Left Wall
        fillIsoPoly(ctx, [
          [x - hw, y],
          [x, y + hh],
          [x, y + hh + depth],
          [x - hw, y + depth],
        ])
        ctx.fillStyle = isCurrent ? '#0f766e' : isTrail ? '#072b22' : '#051511'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,0.1)'
        ctx.lineWidth = 0.75
        ctx.stroke()

        // Extruded 3D Right Wall
        fillIsoPoly(ctx, [
          [x + hw, y],
          [x, y + hh],
          [x, y + hh + depth],
          [x + hw, y + depth],
        ])
        ctx.fillStyle = isCurrent ? '#115e59' : isTrail ? '#041d17' : '#020b08'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,0.08)'
        ctx.stroke()

        // Top Diamond Face with subtle directional sheen
        fillIsoPoly(ctx, [
          [x, y - hh],
          [x + hw, y],
          [x, y + hh],
          [x - hw, y],
        ])
        const topGrad = ctx.createLinearGradient(x - hw, y - hh, x + hw, y + hh)
        if (isCurrent) {
          topGrad.addColorStop(0, '#16655c')
          topGrad.addColorStop(1, '#0c3b36')
        } else if (isCorner) {
          topGrad.addColorStop(0, '#2a2442')
          topGrad.addColorStop(1, '#151224')
        } else if (tile.kind === 'tax') {
          topGrad.addColorStop(0, '#3f101d')
          topGrad.addColorStop(1, '#20070e')
        } else if (tile.kind === 'chance') {
          topGrad.addColorStop(0, '#42200a')
          topGrad.addColorStop(1, '#220f04')
        } else if (tile.kind === 'vault') {
          topGrad.addColorStop(0, '#0f2b4a')
          topGrad.addColorStop(1, '#081729')
        } else {
          topGrad.addColorStop(0, '#102d26')
          topGrad.addColorStop(1, '#071713')
        }
        ctx.fillStyle = topGrad
        ctx.fill()
        ctx.lineWidth = isCurrent ? 2.5 : isTrail ? 1.7 : 1.15
        ctx.strokeStyle = isCurrent
          ? '#fef08a'
          : isTrail
            ? '#34d399'
            : `${tile.districtColor}bb`
        ctx.stroke()

        // District Header Bevel Stripe near top vertex
        fillIsoPoly(ctx, [
          [x, y - hh + 2],
          [x + hw * 0.56, y - hh * 0.44 + 2],
          [x, y - hh * 0.12],
          [x - hw * 0.56, y - hh * 0.44 + 2],
        ])
        ctx.save()
        ctx.globalAlpha = tile.kind === 'property' || isCorner ? 0.94 : 0.76
        ctx.fillStyle = tile.districtColor
        ctx.fill()
        ctx.restore()

        // 3D Architectural House / Hotel Glow Indicators
        if (tile.hotel) {
          const hy = y - hh - 4
          const hGlow = ctx.createRadialGradient(x, hy - 4, 1, x, hy - 4, 16)
          hGlow.addColorStop(0, 'rgba(250, 204, 21, 0.72)')
          hGlow.addColorStop(1, 'rgba(250, 204, 21, 0)')
          ctx.fillStyle = hGlow
          ctx.beginPath()
          ctx.arc(x, hy - 4, 16, 0, Math.PI * 2)
          ctx.fill()

          drawRoundedBox(ctx, x - 7, hy - 8, 14, 10, 2)
          ctx.fillStyle = '#facc15'
          ctx.fill()
          ctx.lineWidth = 1
          ctx.strokeStyle = '#fef9c3'
          ctx.stroke()

          fillIsoPoly(ctx, [[x - 8.5, hy - 8], [x, hy - 14], [x + 8.5, hy - 8]])
          ctx.fillStyle = '#f59e0b'
          ctx.fill()

          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = '#1e1b04'
          ctx.font = '900 7px ui-sans-serif, system-ui, sans-serif'
          ctx.fillText('H', x, hy - 2.5)
        } else if (tile.houses > 0) {
          const hy = y - hh - 3
          const hGlow = ctx.createRadialGradient(x, hy - 2, 1, x, hy - 2, 14)
          hGlow.addColorStop(0, 'rgba(52, 211, 153, 0.55)')
          hGlow.addColorStop(1, 'rgba(52, 211, 153, 0)')
          ctx.fillStyle = hGlow
          ctx.beginPath()
          ctx.arc(x, hy - 2, 14, 0, Math.PI * 2)
          ctx.fill()

          for (let hi = 0; hi < tile.houses; hi += 1) {
            const ox = x + (hi - (tile.houses - 1) / 2) * 9
            drawRoundedBox(ctx, ox - 3.5, hy - 5, 7, 6, 1)
            ctx.fillStyle = '#10b981'
            ctx.fill()
            ctx.lineWidth = 0.7
            ctx.strokeStyle = '#a7f3d0'
            ctx.stroke()

            fillIsoPoly(ctx, [[ox - 4.2, hy - 5], [ox, hy - 8.8], [ox + 4.2, hy - 5]])
            ctx.fillStyle = '#34d399'
            ctx.fill()
          }
        }

        // Crisp Tile Short Name + Live Multiplier Value
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)'
        ctx.font = `900 ${isCorner ? 8.5 : 7.6}px ui-sans-serif, system-ui, sans-serif`
        ctx.fillText(tile.shortName, x, y - 0.5)
        ctx.fillStyle = isCorner ? '#fef08a' : '#f1f5f9'
        ctx.fillText(tile.shortName, x, y - 1.5)

        if (tile.kind === 'property') {
          ctx.font = '900 10.6px ui-sans-serif, system-ui, sans-serif'
          ctx.fillStyle = 'rgba(0, 0, 0, 0.72)'
          ctx.fillText(`${tile.currentMult}×`, x, y + 11.8)
          ctx.fillStyle = tile.hotel ? '#fde047' : tile.houses > 0 ? '#6ee7b7' : '#fbbf24'
          ctx.fillText(`${tile.currentMult}×`, x, y + 10.8)
        } else if (tile.kind === 'parking') {
          ctx.font = '900 9.5px ui-sans-serif, system-ui, sans-serif'
          ctx.fillStyle = '#86efac'
          ctx.fillText(`+${Math.round(tile.baseMult * Math.pow(2, b.goPasses))}×`, x, y + 11)
        } else if (tile.kind === 'go' && b.goPasses > 0) {
          ctx.font = '900 8.5px ui-sans-serif, system-ui, sans-serif'
          ctx.fillStyle = '#fde047'
          ctx.fillText(`×${Math.pow(2, b.goPasses)} ACTIVE`, x, y + 11)
        }
      }

      // 5. Smooth Gliding Animated Golden Tycoon Pawn + Zoom Ring + Floating Sparkle Trail
      const activeTile = b.tiles[b.tokenPos]
      const targetPt = isoProject(activeTile.gx, activeTile.gy)
      const moveDur = reducedMotion ? 1 : 270
      const moveRaw = Math.min(1, Math.max(0, (now - anim.moveStart) / moveDur))
      const moveEase = 1 - Math.pow(1 - moveRaw, 3)
      const hopArc = reducedMotion ? 0 : -Math.sin(moveRaw * Math.PI) * 20
      anim.curX = anim.fromX + (anim.toX - anim.fromX) * moveEase
      anim.curY = anim.fromY + (anim.toY - anim.fromY) * moveEase

      // Emit floating sparkle trail motes while gliding (deterministic!)
      if (!reducedMotion && moveRaw < 0.96) {
        const idxSeed = anim.sparkles.length
        const lastS = anim.sparkles[anim.sparkles.length - 1]
        if (!lastS || now - lastS.born > 28) {
          anim.sparkles.push({
            x: anim.curX + Math.sin(now * 0.03 + idxSeed) * 8,
            y: anim.curY + hopArc - 10 + Math.cos(now * 0.025 + idxSeed) * 5,
            born: now,
            vx: Math.sin(idxSeed * 2.1) * 0.018,
            vy: -0.025 - (idxSeed % 3) * 0.008,
            gold: idxSeed % 2 === 0,
          })
          if (anim.sparkles.length > 22) anim.sparkles.shift()
        }
      }

      // Landing Highlight Zoom Ring on Currently Landed Isometric Tile
      const pulseScale = reducedMotion ? 1.04 : 1.03 + 0.08 * Math.sin(t * 4.4)
      ctx.save()
      ctx.translate(targetPt.x, targetPt.y - 3)
      ctx.scale(pulseScale, pulseScale)
      fillIsoPoly(ctx, [[0, -hh], [hw, 0], [0, hh], [-hw, 0]])
      ctx.fillStyle = 'rgba(254, 240, 138, 0.09)'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)'
      ctx.stroke()
      ctx.restore()

      // Expanding emerald shockwave diamond burst on landing
      const burstAge = (now - anim.burstStart) / 720
      if (!reducedMotion && burstAge >= 0 && burstAge < 1) {
        const bScale = 0.95 + burstAge * 0.45
        ctx.save()
        ctx.translate(targetPt.x, targetPt.y - 3)
        ctx.scale(bScale, bScale)
        fillIsoPoly(ctx, [[0, -hh], [hw, 0], [0, hh], [-hw, 0]])
        ctx.lineWidth = 2.4 * (1 - burstAge) + 0.6
        ctx.strokeStyle = `rgba(52, 211, 153, ${(1 - burstAge).toFixed(3)})`
        ctx.stroke()
        ctx.restore()
      }

      // Render Floating Sparkle Trail Motes
      for (let s = anim.sparkles.length - 1; s >= 0; s -= 1) {
        const sp = anim.sparkles[s]
        const age = (now - sp.born) / 680
        if (age >= 1) {
          anim.sparkles.splice(s, 1)
          continue
        }
        const inv = 1 - age
        const sxPos = sp.x + sp.vx * (now - sp.born)
        const syPos = sp.y + sp.vy * (now - sp.born)
        drawGoldSparkle(
          ctx,
          sxPos,
          syPos,
          (4.6 + (s % 2) * 2.2) * inv,
          t * 3 + s,
          sp.gold
            ? `rgba(254, 240, 138, ${(inv * 0.92).toFixed(3)})`
            : `rgba(110, 231, 183, ${(inv * 0.92).toFixed(3)})`,
        )
      }

      // Orbiting ambient sparkle pair around the landed golden pawn
      if (!reducedMotion) {
        for (let k = 0; k < 2; k += 1) {
          const oa = t * 2.6 + k * Math.PI
          const ox = anim.curX + Math.cos(oa) * 20
          const oy = anim.curY - 18 + Math.sin(oa) * 9 + hopArc
          drawGoldSparkle(ctx, ox, oy, 4.2, oa, k === 0 ? 'rgba(254, 240, 138, 0.85)' : 'rgba(52, 211, 153, 0.85)')
        }
      }

      // Sculpted 3D Golden Art-Deco Tycoon Pawn
      const px = anim.curX
      const py = anim.curY - 16 + hopArc

      // Ground Halo & Shadow (stays grounded on tile plane)
      ctx.save()
      ctx.translate(anim.curX, anim.curY + 2)
      ctx.scale(1, 0.5)
      const pawnHalo = ctx.createRadialGradient(0, 0, 2, 0, 0, 22)
      pawnHalo.addColorStop(0, 'rgba(250, 204, 21, 0.45)')
      pawnHalo.addColorStop(1, 'rgba(250, 204, 21, 0)')
      ctx.fillStyle = pawnHalo
      ctx.beginPath()
      ctx.arc(0, 0, 22, 0, Math.PI * 2)
      ctx.fill()

      ctx.beginPath()
      ctx.arc(0, 0, Math.max(6, 11 + hopArc * 0.15), 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.52)'
      ctx.fill()
      ctx.restore()

      // Pawn Crown / Top-Hat Body
      ctx.save()
      ctx.translate(px, py)
      const pawnGrad = ctx.createLinearGradient(-12, -14, 12, 16)
      pawnGrad.addColorStop(0, '#fef9c3')
      pawnGrad.addColorStop(0.45, '#facc15')
      pawnGrad.addColorStop(1, '#92400e')

      fillIsoPoly(ctx, [[-11, 14], [-8, -2], [8, -2], [11, 14]])
      ctx.fillStyle = pawnGrad
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#fef9c3'
      ctx.stroke()

      drawRoundedBox(ctx, -14, 12, 28, 4.8, 2.2)
      ctx.fillStyle = '#facc15'
      ctx.fill()
      ctx.lineWidth = 1.1
      ctx.strokeStyle = '#fef9c3'
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(0, -7, 7.6, 0, Math.PI * 2)
      ctx.fillStyle = '#fef08a'
      ctx.fill()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = '#b45309'
      ctx.stroke()

      // Glowing Emerald Jewel Centerpiece
      ctx.beginPath()
      ctx.arc(0, -7, 3.2, 0, Math.PI * 2)
      ctx.fillStyle = '#10b981'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(-1, -8.1, 1.1, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.restore()

      ctx.restore()

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw)
      }
    }

    syncSize()
    draw(performance.now())

    const ro = new ResizeObserver(() => {
      syncSize()
      if (reducedMotion) draw(performance.now())
    })
    ro.observe(canvas)

    return () => {
      ro.disconnect()
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [reducedMotion, board.tokenPos, board.totalMult, board.goPasses, board.rollsUsed, orderedTiles])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Isometric 3D Metropolis 24-tile property bonus board"
      className="block aspect-[760/448] w-full select-none"
    />
  )
}

function IsometricMetropolisBoard({
  board,
  reducedMotion = false,
}: {
  board: BonusBoardState
  reducedMotion?: boolean
}) {
  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-amber-400/35 bg-[radial-gradient(circle_at_50%_38%,rgba(16,185,129,0.18),transparent_65%),linear-gradient(180deg,#061914_0%,#030b09_100%)] p-2 shadow-[0_0_40px_rgba(16,185,129,0.16)]">
      <IsometricMetropolisBoardCanvas board={board} reducedMotion={reducedMotion} />

      {/* Live Top-Left / Top-Right Floating HUD Chips over Board */}
      <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
        <span className="rounded-full border border-amber-400/60 bg-slate-950/85 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-300 shadow">
          {board.triggerLabel}
        </span>
        {board.mode === 'preview' && (
          <span className="rounded-full border border-emerald-400/60 bg-emerald-950/90 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300">
            Free Board Preview · 0 GC
          </span>
        )}
        {board.carryBoost > 1 && (
          <span className="rounded-full border border-orange-400/70 bg-orange-950/90 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-orange-200">
            Chance {board.carryBoost}× Boost!
          </span>
        )}
      </div>

      <div className="pointer-events-none absolute right-3 top-3 flex items-center gap-1.5">
        {board.inJail && (
          <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/70 bg-rose-950/90 px-2.5 py-1 text-[10px] font-black uppercase text-rose-200">
            <Lock className="h-3 w-3" />
            In Jail · Roll Doubles!
          </span>
        )}
        <span className="rounded-full border border-emerald-400/50 bg-slate-950/85 px-2.5 py-1 text-[10.5px] font-black text-emerald-300 tabular-nums">
          Rolls Left: {board.rollsLeft}
        </span>
      </div>

      {/* Dramatic Event Banner Overlay */}
      <AnimatePresence>
        {board.activeBanner && (
          <motion.div
            key={board.activeBanner}
            initial={{ opacity: 0, y: 12, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.94 }}
            className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center"
          >
            <div className="rounded-xl border border-amber-300/80 bg-slate-950/92 px-4 py-1.5 text-center text-xs font-black text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.45)]">
              {board.activeBanner}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main Component: MetropolisTycoonGame
// ---------------------------------------------------------------------------

export function MetropolisTycoonGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const storeReducedMotion = useWalletStore((s) => s.reducedMotion)
  const osReducedMotion = useReducedMotion()
  const reducedMotion = Boolean(osReducedMotion || storeReducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const adaptiveChips = useMemo(() => getAdaptiveStakeChips(balance), [balance])
  const [selectedChip, setSelectedChip] = useState<number>(() => adaptiveChips[0]?.amount ?? 10)

  useEffect(() => {
    if (!adaptiveChips.some((c) => c.amount === selectedChip)) {
      setSelectedChip(adaptiveChips[0]?.amount ?? 10)
    }
  }, [adaptiveChips, selectedChip])

  // Core Game State
  const [bets, setBets] = useState<Partial<Record<BetSpotId, number>>>({})
  const [lastBets, setLastBets] = useState<Partial<Record<BetSpotId, number>>>({})
  const [phase, setPhase] = useState<GamePhase>('betting')
  const [carryMultiplier, setCarryMultiplier] = useState<number>(1)
  const [lockedCarryBets, setLockedCarryBets] = useState<Partial<Record<BetSpotId, number>> | null>(null)
  const [landedSegment, setLandedSegment] = useState<WheelSegmentId | null>(null)
  const [chanceCard, setChanceCard] = useState<ChanceCardModal | null>(null)
  const [bonusBoard, setBonusBoard] = useState<BonusBoardState | null>(null)
  const [lastPayout, setLastPayout] = useState<number | null>(null)
  const [lastWinMult, setLastWinMult] = useState<number>(0)
  const [statusMessage, setStatusMessage] = useState(
    'Place GC chips on numbers or 2/4 ROLLS, then spin the 54-segment Metropolis Wheel!',
  )
  const [hostMood, setHostMood] = useState<MetropolisHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>('WELCOME TO METROPOLIS PENTHOUSE!')
  const [hostHypeSeq, setHostHypeSeq] = useState(0)
  const [hostHypeQuip, setHostHypeQuip] = useState<string | null>(null)
  const [hostImgFailed, setHostImgFailed] = useState(false)
  const hostHypeTimerRef = useRef<number | null>(null)
  const [wheelHistory, setWheelHistory] = useState<WheelHistoryEntry[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const rollingPayout = useRollingOdometer(lastPayout ?? 0, turboMode ? 420 : 780, reducedMotion)
  const rollingBoardPayout = useRollingOdometer(
    bonusBoard?.stage === 'finished' ? bonusBoard.finalPayoutGc : 0,
    turboMode ? 420 : 780,
    reducedMotion,
  )

  const handleHostHypeTap = useCallback(() => {
    playSound('chip')
    triggerHaptic('tap')
    setHostHypeSeq((prev) => {
      const next = prev + 1
      setHostHypeQuip(METROPOLIS_HOST_QUIPS[prev % METROPOLIS_HOST_QUIPS.length])
      return next
    })
    if (hostHypeTimerRef.current !== null) {
      window.clearTimeout(hostHypeTimerRef.current)
    }
    hostHypeTimerRef.current = window.setTimeout(() => {
      hostHypeTimerRef.current = null
      setHostHypeQuip(null)
    }, 2200)
  }, [])

  // Session EV / Stats
  const [sessionStats, setSessionStats] = useState({
    spins: 0,
    totalStaked: 0,
    totalReturned: 0,
    bonusRounds: 0,
    bestBonusMult: 0,
  })

  // Wheel animation refs
  const wheelCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const wheelRotRef = useRef<number>(0)
  const flapperAngleRef = useRef<number>(0)
  const ledPhaseRef = useRef<number>(0)
  const rafRef = useRef<number | null>(null)
  const timerIdsRef = useRef<number[]>([])
  const mountedRef = useRef(true)

  const clearTimers = useCallback(() => {
    for (const id of timerIdsRef.current) {
      window.clearTimeout(id)
    }
    timerIdsRef.current = []
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timerIdsRef.current = timerIdsRef.current.filter((t) => t !== id)
      if (mountedRef.current) fn()
    }, ms)
    timerIdsRef.current.push(id)
    return id
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (hostHypeTimerRef.current !== null) {
        window.clearTimeout(hostHypeTimerRef.current)
        hostHypeTimerRef.current = null
      }
      clearTimers()
    }
  }, [clearTimers])

  // Redraw Wheel on state/resize changes
  useEffect(() => {
    const redraw = () => {
      if (!wheelCanvasRef.current) return
      const meta = landedSegment ? SEGMENT_META[landedSegment] : null
      drawMetropolisWheel(
        wheelCanvasRef.current,
        wheelRotRef.current,
        flapperAngleRef.current,
        ledPhaseRef.current,
        carryMultiplier,
        meta ? meta.short : '54',
        meta ? meta.label : 'METROPOLIS',
      )
    }
    redraw()
    if (typeof window === 'undefined') return undefined
    window.addEventListener('resize', redraw)
    return () => window.removeEventListener('resize', redraw)
  }, [landedSegment, carryMultiplier, phase])

  const activeBets = lockedCarryBets ?? bets
  const totalStake = useMemo(
    () => round2(Object.values(activeBets).reduce<number>((sum, v) => sum + (v ?? 0), 0)),
    [activeBets],
  )

  const isCarrySpinPending = lockedCarryBets !== null && carryMultiplier > 1
  const canEditBets = (phase === 'betting' || phase === 'settled') && !isCarrySpinPending
  const canSpin = phase === 'betting' || phase === 'settled'

  // ---------------------------------------------------------------------------
  // Betting Actions
  // ---------------------------------------------------------------------------

  const placeChipOnSpot = useCallback(
    (spotId: BetSpotId) => {
      if (!canEditBets) return
      const currentTotal = Object.values(bets).reduce<number>((s, v) => s + (v ?? 0), 0)
      if (currentTotal + selectedChip > balance) {
        playSound('lose')
        setHostCallout('INSUFFICIENT PRACTICE GC!')
        return
      }
      playSound('chip')
      triggerHaptic('tap')
      setBets((prev) => ({
        ...prev,
        [spotId]: round2((prev[spotId] ?? 0) + selectedChip),
      }))
    },
    [balance, bets, canEditBets, selectedChip],
  )

  const removeSpotBet = useCallback(
    (spotId: BetSpotId) => {
      if (!canEditBets) return
      playSound('click')
      setBets((prev) => {
        const next = { ...prev }
        delete next[spotId]
        return next
      })
    },
    [canEditBets],
  )

  const handleCoverBonus = useCallback(() => {
    if (!canEditBets) return
    const currentTotal = Object.values(bets).reduce<number>((s, v) => s + (v ?? 0), 0)
    if (currentTotal + selectedChip * 2 > balance) {
      playSound('lose')
      setHostCallout('LOWER STAKE TO COVER BONUS!')
      return
    }
    playSound('chip')
    triggerHaptic('tap')
    setBets((prev) => ({
      ...prev,
      '2-rolls': round2((prev['2-rolls'] ?? 0) + selectedChip),
      '4-rolls': round2((prev['4-rolls'] ?? 0) + selectedChip),
    }))
    setHostCallout('2 ROLLS & 4 ROLLS COVERED!')
  }, [balance, bets, canEditBets, selectedChip])

  const handleDoubleBets = useCallback(() => {
    if (!canEditBets || totalStake <= 0) return
    if (totalStake * 2 > balance) {
      playSound('lose')
      setHostCallout('2× EXCEEDS BANKROLL!')
      return
    }
    playSound('chip')
    setBets((prev) => {
      const next: Partial<Record<BetSpotId, number>> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (v && v > 0) next[k as BetSpotId] = round2(v * 2)
      }
      return next
    })
  }, [balance, canEditBets, totalStake])

  const handleRebet = useCallback(() => {
    if (!canEditBets || Object.keys(lastBets).length === 0) return
    const needed = Object.values(lastBets).reduce<number>((s, v) => s + (v ?? 0), 0)
    if (needed > balance) {
      playSound('lose')
      setHostCallout('NOT ENOUGH PRACTICE GC!')
      return
    }
    playSound('chip')
    setBets({ ...lastBets })
  }, [balance, canEditBets, lastBets])

  const handleClearBets = useCallback(() => {
    if (!canEditBets) return
    playSound('click')
    setBets({})
  }, [canEditBets])

  // ---------------------------------------------------------------------------
  // Phase 2 — Launch Isometric 3D Bonus Board
  // ---------------------------------------------------------------------------

  const launchBonusBoard = useCallback(
    (params: {
      mode: 'wheel' | 'direct-live' | 'preview'
      rolls: number
      baseStake: number
      entryPaid: number
      carryBoost: number
      receipt: FairnessReceipt
    }) => {
      clearTimers()
      playSound('slotBonusIntro')
      triggerHaptic('teasePulse')
      setCutIn({
        id: `mt-bonus-${Date.now()}-${params.rolls}`,
        badge: 'BOARD BONUS',
        title: `${params.rolls} ROLLS METROPOLIS!`,
        subtitle:
          params.carryBoost > 1
            ? `${params.carryBoost}× CHANCE CARRY ACTIVE!`
            : '3D PROPERTY BOARD LIVE!',
        mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
        accentHex: '#f5cf6b',
        secondaryHex: '#10b981',
      })
      const { tiles, upgradeSummary } = buildInitialBoardTiles(params.carryBoost)

      setPhase('bonus-board')
      setHostMood('overdrive')
      setHostCallout(
        params.mode === 'preview'
          ? `FREE 3D METROPOLIS PREVIEW (${params.rolls} ROLLS)!`
          : `WELCOME TO METROPOLIS! ${params.rolls} ROLLS LIVE!`,
      )

      setBonusBoard({
        mode: params.mode,
        triggerLabel: `${params.rolls} ROLLS BONUS`,
        baseStake: params.baseStake,
        entryPaid: params.entryPaid,
        carryBoost: params.carryBoost,
        tiles,
        tokenPos: 0,
        visitedTrail: [0],
        rollsLeft: params.rolls,
        rollsUsed: 0,
        totalMult: 2 * params.carryBoost, // Starting GO Stipend so triggered bonus never ends at 0×
        goPasses: 0,
        inJail: false,
        jailAttempts: 0,
        dice: [3, 4],
        diceRolling: false,
        isHopping: false,
        stage: 'upgrades',
        activeBanner: upgradeSummary,
        activeCard: null,
        log: [],
        finalPayoutGc: 0,
        receipt: params.receipt,
      })

      scheduleTimeout(() => {
        playSound('slotHoldFill')
        setBonusBoard((prev) =>
          prev
            ? {
                ...prev,
                stage: 'ready',
                activeBanner: 'Roll the Twin Ruby Dice! Doubles grant +1 FREE ROLL!',
              }
            : null,
        )
      }, turboMode ? 500 : 1200)
    },
    [clearTimers, scheduleTimeout, turboMode],
  )

  const handleLaunchPreviewBoard = useCallback(
    (rolls: 2 | 4) => {
      if (phase === 'spinning' || phase === 'bonus-board') return
      const receipt = nextRoll('metropolis-tycoon:preview')
      launchBonusBoard({
        mode: 'preview',
        rolls,
        baseStake: Math.max(10, selectedChip),
        entryPaid: 0,
        carryBoost: 1,
        receipt,
      })
    },
    [launchBonusBoard, phase, selectedChip],
  )

  const handleLaunchDirectBoard = useCallback(
    (rolls: 2 | 4) => {
      if (!canEditBets) return
      const entryCost = round2(selectedChip * (rolls === 4 ? 55 : 22))
      if (entryCost > balance) {
        playSound('lose')
        setHostCallout(`NEED ${formatCompactGc(entryCost)} FOR DIRECT ${rolls}R ENTRY!`)
        return
      }
      if (!walletStore.getState().placeStake(entryCost, GAME_SLUG)) {
        playSound('lose')
        return
      }
      triggerHaptic('spinKick')
      const receipt = nextRoll('metropolis-tycoon:direct-board')
      setBigWin(null)
      setLastPayout(null)
      launchBonusBoard({
        mode: 'direct-live',
        rolls,
        baseStake: selectedChip,
        entryPaid: entryCost,
        carryBoost: 1,
        receipt,
      })
    },
    [balance, canEditBets, launchBonusBoard, selectedChip],
  )

  // ---------------------------------------------------------------------------
  // Settle Wheel Spin (Numbers / Instant Chance / Bonus Miss)
  // ---------------------------------------------------------------------------

  const recordWheelOutcome = useCallback(
    (params: {
      segment: WheelSegmentId
      stakeUsed: number
      payout: number
      finalMult: number
      carryUsed: number
      note: string
      receipt: FairnessReceipt
      isBonusRound?: boolean
    }) => {
      const { segment, stakeUsed, payout, finalMult, carryUsed, note, receipt, isBonusRound } = params
      const net = round2(payout - stakeUsed)
      const effectiveMult = stakeUsed > 0 ? round2(payout / stakeUsed) : 0

      walletStore.getState().creditReturn(payout, GAME_SLUG, {
        segment,
        carryMult: carryUsed,
        finalMult,
        multiplier: effectiveMult,
        nonce: receipt.nonce,
      })

      setLastPayout(payout)
      setLastWinMult(effectiveMult)
      setStatusMessage(note)
      setSessionStats((prev) => ({
        spins: prev.spins + 1,
        totalStaked: round2(prev.totalStaked + stakeUsed),
        totalReturned: round2(prev.totalReturned + payout),
        bonusRounds: prev.bonusRounds + (isBonusRound ? 1 : 0),
        bestBonusMult: isBonusRound ? Math.max(prev.bestBonusMult, finalMult) : prev.bestBonusMult,
      }))

      if (payout > 0) {
        if (effectiveMult >= 15 || finalMult >= 15) {
          setCutIn({
            id: `mt-win-${Date.now()}-${receipt.nonce}`,
            badge: 'TYCOON BIG HIT',
            title: `${finalMult.toLocaleString('en-US')}× PAYOUT!`,
            subtitle: `${isBonusRound ? '3D METROPOLIS BOARD' : SEGMENT_META[segment].label} · +${formatCompactGc(payout)}`,
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
            accentHex: '#fde047',
            secondaryHex: '#059669',
          })
        }
        if (effectiveMult >= 8 || finalMult >= 40) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          setBigWin({
            amount: payout,
            multiplier: effectiveMult,
            hitContext: `${isBonusRound ? 'BOARDWALK BONUS' : SEGMENT_META[segment].label.toUpperCase()} · ${finalMult.toLocaleString('en-US')}×`,
            hitSubdetail: carryUsed > 1 ? `${carryUsed}× Chance Carry Boost · ${note}` : note,
          })
          setHostMood('overdrive')
          setHostCallout(`METROPOLIS JACKPOT! +${formatCompactGc(payout)}!`)
          confetti({ particleCount: 110, spread: 80, origin: { y: 0.55 } })
        } else {
          playSound('win')
          triggerHaptic('win')
          setHostMood('celebrate')
          setHostCallout(`COLLECTED ${formatCompactGc(payout)}!`)
          confetti({ particleCount: 45, spread: 58, origin: { y: 0.6 } })
        }
      } else {
        playSound('lose')
        setHostMood('near-miss')
        setHostCallout(`${SEGMENT_META[segment].label} LANDED — SPIN AGAIN!`)
      }

      const histEntry: WheelHistoryEntry = {
        id: `mt-${Date.now().toString(36)}-${receipt.nonce}`,
        segment,
        carryMult: carryUsed,
        finalMult,
        wonGc: payout,
        note,
      }
      setWheelHistory((prev) => [histEntry, ...prev].slice(0, 20))

      const betRes: BetResult = {
        id: histEntry.id,
        game: GAME_SLUG,
        stake: stakeUsed,
        payout,
        net,
        multiplier: effectiveMult,
        won: payout > 0,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { segment: SEGMENT_META[segment].label, finalMult, carryMult: carryUsed },
      }
      setResults((prev) => [betRes, ...prev].slice(0, 20))
    },
    [],
  )

  // ---------------------------------------------------------------------------
  // Phase 1 — Spin the 54-Segment Money Wheel
  // ---------------------------------------------------------------------------

  const handleSpinWheel = useCallback(() => {
    if (!canSpin || totalStake <= 0) return

    const betsSnapshot: Partial<Record<BetSpotId, number>> = { ...activeBets }
    const carryAtSpin = carryMultiplier
    const isFreeCarryRespin = isCarrySpinPending

    if (!isFreeCarryRespin) {
      if (totalStake > walletStore.getState().balance) {
        playSound('lose')
        setHostCallout('INSUFFICIENT PRACTICE GC!')
        return
      }
      if (!walletStore.getState().placeStake(totalStake, GAME_SLUG)) {
        playSound('lose')
        return
      }
      setLastBets(betsSnapshot)
    }

    clearTimers()
    setBigWin(null)
    setChanceCard(null)
    setLastPayout(null)
    setLastWinMult(0)
    setPhase('spinning')
    setHostMood('tease')
    setHostCallout(
      carryAtSpin > 1
        ? `SPINNING WITH ${carryAtSpin}× CHANCE BOOST LOCKED!`
        : '54-SEGMENT METROPOLIS WHEEL IN MOTION!',
    )
    setStatusMessage('Wheel spinning... watch for CHANCE, 2 ROLLS & 4 ROLLS!')
    playSound('spin')
    triggerHaptic('spinKick')

    const receipt = nextRoll('metropolis-tycoon:wheel')
    const landedIndex = Math.min(
      WHEEL_SEGMENTS.length - 1,
      Math.floor(receipt.roll * WHEEL_SEGMENTS.length),
    )
    const targetSeg = WHEEL_SEGMENTS[landedIndex]

    // Physics deceleration target angle
    const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length
    const startRot = wheelRotRef.current
    const jitter = (nextFloat('metropolis-tycoon:wheel-jitter') - 0.5) * sliceAngle * 0.44
    const fullSpins = turboMode ? 3 : 6
    const desiredMod =
      ((-landedIndex * sliceAngle + jitter) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
    const currentMod = ((startRot % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
    let delta = desiredMod - currentMod
    if (delta <= 0) delta += Math.PI * 2
    const targetRot = startRot + fullSpins * Math.PI * 2 + delta

    const durationMs = turboMode ? 1350 : 3800
    const startTime = performance.now()
    let lastPegBucket = Math.floor((startRot + sliceAngle / 2) / sliceAngle)
    let finalFlapHapticFired = false

    const tickFrame = (now: number) => {
      if (!mountedRef.current) return
      const elapsed = now - startTime
      const t = Math.min(1, elapsed / durationMs)
      const eased = easeOutWheelSpring(t)
      const rot = startRot + (targetRot - startRot) * eased
      wheelRotRef.current = rot

      if (!finalFlapHapticFired && t >= 0.78) {
        finalFlapHapticFired = true
        triggerHaptic('teasePulse')
      }

      const pegBucket = Math.floor((rot + sliceAngle / 2) / sliceAngle)
      if (pegBucket !== lastPegBucket) {
        lastPegBucket = pegBucket
        flapperAngleRef.current = -0.34 * (1 - t * 0.52)
        ledPhaseRef.current = (ledPhaseRef.current + 1) % 3
        playSound('tick', { rate: 0.9 + (1 - t) * 0.48, volumeScale: 0.45 })
      } else {
        flapperAngleRef.current *= 0.82
      }

      if (wheelCanvasRef.current) {
        drawMetropolisWheel(
          wheelCanvasRef.current,
          rot,
          flapperAngleRef.current,
          ledPhaseRef.current,
          carryAtSpin,
          t < 1 ? 'LIVE' : SEGMENT_META[targetSeg].short,
          t < 1 ? 'SPINNING' : SEGMENT_META[targetSeg].label,
        )
      }

      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(tickFrame)
        return
      }

      rafRef.current = null
      flapperAngleRef.current = 0
      setLandedSegment(targetSeg)
      playSound('wheelLand')

      // Handle CHANCE segment!
      if (targetSeg === 'chance') {
        playSound('slotMystery')
        triggerHaptic('teasePulse')
        const isMultiplierCard = nextFloat('metropolis-tycoon:chance-type') >= 0.45
        const rolledMult = CHANCE_MULT_POOL[fairInt('metropolis-tycoon:chance-mult', CHANCE_MULT_POOL.length)]

        if (isMultiplierCard) {
          const nextCarry = Math.min(100, carryAtSpin * rolledMult)
          setCarryMultiplier(nextCarry)
          setLockedCarryBets(betsSnapshot)
          setPhase('chance-reveal')
          setHostMood('overdrive')
          setHostCallout(`CHANCE ${rolledMult}× MULTIPLIER LOCKED! FREE RE-SPIN!`)
          setChanceCard({
            kind: 'multiplier',
            multiplier: nextCarry,
            awardGc: 0,
            headline: `${rolledMult}× WHEEL MULTIPLIER!`,
            subline:
              carryAtSpin > 1
                ? `Stacked to ${nextCarry}×! All active stakes stay locked for a FREE boosted spin!`
                : `All stakes remain locked at 0 extra cost — next spin pays ${nextCarry}×!`,
          })
          setWheelHistory((prev) =>
            [
              {
                id: `mt-ch-${Date.now().toString(36)}-${receipt.nonce}`,
                segment: 'chance' as WheelSegmentId,
                carryMult: nextCarry,
                finalMult: nextCarry,
                wonGc: 0,
                note: `Chance Carry-Over ${nextCarry}×`,
              },
              ...prev,
            ].slice(0, 20),
          )
        } else {
          // Instant Practice Credit Award
          const totalInstantMult = Math.min(100, rolledMult * carryAtSpin)
          const boosted = oddsPayoutMultiplier(totalInstantMult, 0.962, oddsMode)
          const awardGc = round2(totalStake * boosted)
          setCarryMultiplier(1)
          setLockedCarryBets(null)
          setPhase('chance-reveal')
          setChanceCard({
            kind: 'instant',
            multiplier: totalInstantMult,
            awardGc,
            headline: `INSTANT TREASURY ${totalInstantMult}×!`,
            subline: `Metropolis Chance awards ${formatCompactGc(awardGc)} GC immediately!`,
          })
          recordWheelOutcome({
            segment: 'chance',
            stakeUsed: totalStake,
            payout: awardGc,
            finalMult: totalInstantMult,
            carryUsed: carryAtSpin,
            note: `CHANCE CARD! Instant ${totalInstantMult}× award → ${formatCredits(awardGc)}!`,
            receipt,
          })
        }
        return
      }

      // Reset carry-over for non-Chance landings
      setCarryMultiplier(1)
      setLockedCarryBets(null)

      // Handle 2 ROLLS or 4 ROLLS Bonus Trigger
      if (targetSeg === '2-rolls' || targetSeg === '4-rolls') {
        const rolls = targetSeg === '4-rolls' ? 4 : 2
        const bonusStake = betsSnapshot[targetSeg] ?? 0
        if (bonusStake > 0) {
          setStatusMessage(
            `${SEGMENT_META[targetSeg].label} HIT! Entering 3D Metropolis Board (${rolls} Rolls)${carryAtSpin > 1 ? ` with ${carryAtSpin}× CHANCE BOOST!` : ''}`,
          )
          scheduleTimeout(() => {
            launchBonusBoard({
              mode: 'wheel',
              rolls,
              baseStake: bonusStake,
              entryPaid: totalStake,
              carryBoost: carryAtSpin,
              receipt,
            })
          }, turboMode ? 240 : 620)
        } else {
          setPhase('settled')
          recordWheelOutcome({
            segment: targetSeg,
            stakeUsed: totalStake,
            payout: 0,
            finalMult: 0,
            carryUsed: carryAtSpin,
            note: `${SEGMENT_META[targetSeg].label} landed! Tap "Cover Bonus" or "Free Board Preview" to play the 3D City Board.`,
            receipt,
          })
        }
        return
      }

      // Standard Number Segment (1×, 2×, 5×, 10×)
      const spotSpec = BET_SPOTS.find((s) => s.id === targetSeg)
      const spotBet = betsSnapshot[targetSeg] ?? 0
      const baseNum = spotSpec?.baseNumberValue ?? 1
      const finalWinRatio = baseNum * carryAtSpin
      let payout = 0
      if (spotBet > 0) {
        const boostedReturn = oddsPayoutMultiplier(finalWinRatio + 1, 0.962, oddsMode)
        payout = round2(spotBet * boostedReturn)
      }
      setPhase('settled')
      recordWheelOutcome({
        segment: targetSeg,
        stakeUsed: totalStake,
        payout,
        finalMult: finalWinRatio,
        carryUsed: carryAtSpin,
        note:
          carryAtSpin > 1
            ? `${SEGMENT_META[targetSeg].label} boosted by ${carryAtSpin}× CHANCE → ${finalWinRatio}:1!`
            : `Wheel landed on ${SEGMENT_META[targetSeg].label} (${spotSpec?.payoutText ?? ''}).`,
        receipt,
      })
    }

    rafRef.current = window.requestAnimationFrame(tickFrame)
  }, [
    activeBets,
    canSpin,
    carryMultiplier,
    clearTimers,
    isCarrySpinPending,
    launchBonusBoard,
    oddsMode,
    recordWheelOutcome,
    scheduleTimeout,
    totalStake,
    turboMode,
  ])

  // ---------------------------------------------------------------------------
  // Phase 2 — Roll Twin Ruby Dice & Hop Token Tile-by-Tile
  // ---------------------------------------------------------------------------

  const settleBonusBoard = useCallback(
    (finalBoard: BonusBoardState) => {
      const clampedMult = Math.min(MAX_BONUS_MULT, Math.max(1, round2(finalBoard.totalMult)))
      const boostedMult =
        finalBoard.mode === 'preview'
          ? clampedMult
          : oddsPayoutMultiplier(clampedMult, 0.962, oddsMode)
      const payoutGc = round2(finalBoard.baseStake * boostedMult)

      setBonusBoard((prev) =>
        prev
          ? {
              ...prev,
              stage: 'finished',
              finalPayoutGc: payoutGc,
              activeBanner:
                prev.mode === 'preview'
                  ? `PREVIEW COMPLETE · ${clampedMult}× BOARD RUN (${formatCompactGc(payoutGc)} simulated)`
                  : `METROPOLIS COMPLETE! COLLECTED ${formatCompactGc(payoutGc)} (${clampedMult}×)!`,
            }
          : null,
      )

      if (finalBoard.mode !== 'preview') {
        recordWheelOutcome({
          segment: finalBoard.triggerLabel.startsWith('4') ? '4-rolls' : '2-rolls',
          stakeUsed: finalBoard.entryPaid,
          payout: payoutGc,
          finalMult: clampedMult,
          carryUsed: finalBoard.carryBoost,
          note: `3D METROPOLIS BONUS (${finalBoard.rollsUsed} rolls, ${finalBoard.goPasses} GO doubles) → ${clampedMult}× = ${formatCredits(payoutGc)}!`,
          receipt: finalBoard.receipt,
          isBonusRound: true,
        })
      } else {
        playSound('win')
        triggerHaptic('win')
        setHostMood('celebrate')
        setHostCallout(`PREVIEW FINISHED AT ${clampedMult}×! TRY IT FOR LIVE GC!`)
        confetti({ particleCount: 50, spread: 65, origin: { y: 0.55 } })
      }
    },
    [oddsMode, recordWheelOutcome],
  )

  const handleRollDice = useCallback(() => {
    if (!bonusBoard || bonusBoard.stage !== 'ready' || bonusBoard.rollsLeft <= 0) return

    playSound('diceRoll')
    triggerHaptic('spinKick')
    setHostMood('attack')
    const rollNum = bonusBoard.rollsUsed + 1
    const d1 = fairInt(`metropolis:dice:r${rollNum}:d1`, 6) + 1
    const d2 = fairInt(`metropolis:dice:r${rollNum}:d2`, 6) + 1
    const sum = d1 + d2
    const isDoubles = d1 === d2

    setBonusBoard((prev) =>
      prev
        ? {
            ...prev,
            stage: 'rolling',
            diceRolling: true,
            activeCard: null,
            activeBanner: `Rolling Twin Ruby Dice (#${rollNum})...`,
          }
        : null,
    )

    const rollDelay = turboMode ? 320 : 660
    scheduleTimeout(() => {
      playSound('diceLand')

      // Check Jail Escape Condition
      if (bonusBoard.inJail && !isDoubles) {
        const nextAttempts = bonusBoard.jailAttempts + 1
        const nextRollsLeft = bonusBoard.rollsLeft - 1
        const releasedOnBail = nextAttempts >= 2
        const logItem: BoardRollLogEntry = {
          id: `roll-${rollNum}`,
          rollNum,
          d1,
          d2,
          isDoubles: false,
          tileName: 'Metro Jail',
          eventText: releasedOnBail ? 'Paid bail — free next roll!' : 'No doubles — stayed in Jail',
          deltaText: '0×',
          totalAfter: bonusBoard.totalMult,
        }

        const updated: BonusBoardState = {
          ...bonusBoard,
          dice: [d1, d2],
          diceRolling: false,
          rollsLeft: nextRollsLeft,
          rollsUsed: rollNum,
          inJail: !releasedOnBail,
          jailAttempts: releasedOnBail ? 0 : nextAttempts,
          stage: nextRollsLeft > 0 ? 'ready' : 'finished',
          activeBanner: releasedOnBail
            ? `Rolled ${d1}+${d2} — Bail Cleared! Ready to move next roll!`
            : `Rolled ${d1}+${d2} — Still in Jail! Need Doubles to escape!`,
          log: [logItem, ...bonusBoard.log],
        }
        setBonusBoard(updated)
        setHostMood('near-miss')
        setHostCallout('LOCKED IN JAIL — NEED DOUBLES!')

        if (nextRollsLeft <= 0) {
          scheduleTimeout(() => settleBonusBoard(updated), turboMode ? 380 : 800)
        }
        return
      }

      // Moving forward! Compute hop path tile-by-tile
      const escapedJail = bonusBoard.inJail && isDoubles
      const canGrantExtraRoll =
        isDoubles && bonusBoard.rollsUsed + bonusBoard.rollsLeft < MAX_BOARD_ROLLS
      const extraRoll = canGrantExtraRoll ? 1 : 0
      const baseNextRollsLeft = bonusBoard.rollsLeft - 1 + extraRoll

      if (isDoubles) {
        playSound('slotJackpot')
        triggerHaptic('teasePulse')
        setHostMood('overdrive')
        setHostCallout(
          escapedJail
            ? `DOUBLES [${d1}+${d2}]! JAILBREAK + 1 FREE ROLL!`
            : `DOUBLES [${d1}+${d2}]! +1 FREE EXTRA ROLL!`,
        )
      }

      const startPos = bonusBoard.tokenPos
      const hopSteps: number[] = []
      let passedGo = false
      for (let s = 1; s <= sum; s += 1) {
        const nextIdx = (startPos + s) % BOARD_TILES.length
        hopSteps.push(nextIdx)
        if (nextIdx === 0) passedGo = true
      }

      // Prepare doubled tiles if passing/landing on GO
      let workingTiles = bonusBoard.tiles.map((t) => ({ ...t }))
      let workingGoPasses = bonusBoard.goPasses
      if (passedGo) {
        workingGoPasses += 1
        workingTiles = workingTiles.map((t) =>
          t.kind === 'property'
            ? { ...t, currentMult: Math.min(MAX_BONUS_MULT, t.currentMult * 2) }
            : t,
        )
      }

      setBonusBoard((prev) =>
        prev
          ? {
              ...prev,
              dice: [d1, d2],
              diceRolling: false,
              isHopping: true,
              inJail: false,
              jailAttempts: 0,
              activeBanner: isDoubles
                ? `DOUBLES ${d1}+${d2} = ${sum}! +1 FREE ROLL!`
                : `Rolled ${d1} + ${d2} = ${sum} steps!`,
            }
          : null,
      )

      const stepMs = turboMode ? 75 : 155
      hopSteps.forEach((tileIdx, stepIdx) => {
        scheduleTimeout(() => {
          playSound('tick', { rate: 1 + stepIdx * 0.05, volumeScale: 0.55 })
          if (tileIdx === 0) {
            playSound('slotSpotDouble')
            triggerHaptic('teasePulse')
            setHostCallout('PASSED GO! EVERY ESTATE ON THE BOARD DOUBLED 2×!')
          }
          setBonusBoard((prev) => {
            if (!prev) return null
            const updatedTiles = tileIdx === 0 ? workingTiles : prev.tiles
            return {
              ...prev,
              tiles: updatedTiles,
              tokenPos: tileIdx,
              goPasses: tileIdx === 0 ? workingGoPasses : prev.goPasses,
              visitedTrail: [...prev.visitedTrail.slice(-10), tileIdx],
              activeBanner:
                tileIdx === 0 ? 'PASSED GO! ALL PROPERTY MULTIPLIERS DOUBLED 2×!' : prev.activeBanner,
            }
          })
        }, (stepIdx + 1) * stepMs)
      })

      // Resolve Landing Tile Event after hops finish
      scheduleTimeout(() => {
        const landedIdx = hopSteps[hopSteps.length - 1]
        const landedTile = workingTiles[landedIdx]
        let nextTotal = bonusBoard.totalMult
        let finalPos = landedIdx
        let finalInJail = false
        let bonusRollsFromCard = 0
        let eventText = ''
        let deltaText = ''
        let bannerText = ''
        let cardModal: BonusBoardState['activeCard'] = null

        if (passedGo) {
          nextTotal = Math.min(MAX_BONUS_MULT, nextTotal + 5 * bonusBoard.carryBoost)
        }

        switch (landedTile.kind) {
          case 'property': {
            const gain = landedTile.currentMult
            nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + gain))
            eventText = `Collected ${landedTile.name}${landedTile.hotel ? ' (Hotel)' : landedTile.houses > 0 ? ` (${landedTile.houses}H)` : ''}`
            deltaText = `+${gain}×`
            bannerText = `${landedTile.name}! +${gain}× added → Total ${nextTotal}×!`
            playSound(gain >= 50 ? 'slotCoinShower' : 'win')
            triggerHaptic(gain >= 50 ? 'bigWin' : 'win')
            setHostMood(gain >= 50 ? 'overdrive' : 'celebrate')
            setHostCallout(`${landedTile.name.toUpperCase()} +${gain}×!`)
            break
          }
          case 'go': {
            const goBonus = 15 * Math.pow(2, Math.max(0, workingGoPasses - 1)) * bonusBoard.carryBoost
            nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + goBonus))
            eventText = 'Landed directly on GO! Board 2× + Stipend'
            deltaText = `+${goBonus}×`
            bannerText = `DIRECT GO LANDING! Board 2× + ${goBonus}×!`
            playSound('slotJackpot')
            triggerHaptic('bigWin')
            setHostMood('overdrive')
            break
          }
          case 'parking': {
            const parkGain = Math.min(500, 20 * Math.pow(2, workingGoPasses) * bonusBoard.carryBoost)
            nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + parkGain))
            // Also upgrade 1 random estate with a House!
            const propPool = workingTiles.filter((t) => t.kind === 'property')
            const upTile = propPool[fairInt(`metropolis:parking-up:${rollNum}`, propPool.length)]
            if (upTile) {
              upTile.houses = Math.min(3, upTile.houses + 1)
              upTile.currentMult = Math.min(MAX_BONUS_MULT, upTile.currentMult + 25 * bonusBoard.carryBoost)
            }
            eventText = 'Free Parking Bonus + Estate Upgrade!'
            deltaText = `+${parkGain}×`
            bannerText = `FREE PARKING! +${parkGain}× & ${upTile?.name ?? 'Estate'} upgraded!`
            playSound('slotCoinShower')
            triggerHaptic('win')
            setHostMood('celebrate')
            setHostCallout(`FREE PARKING +${parkGain}×!`)
            break
          }
          case 'tax': {
            const loss = nextTotal > 0 ? round2(nextTotal * 0.1) : 0
            nextTotal = Math.max(1, round2(nextTotal - loss))
            eventText = loss > 0 ? `${landedTile.name} (-10%)` : `${landedTile.name} (0)`
            deltaText = loss > 0 ? `-${loss}×` : '0×'
            bannerText = `${landedTile.name}! -${loss}× deducted.`
            playSound('lose')
            setHostMood('near-miss')
            setHostCallout('ESTATE TAX — KEEP ROLLING!')
            break
          }
          case 'chance': {
            const pick = fairInt(`metropolis:board-chance:${rollNum}`, 3)
            if (pick === 0) {
              const boost = (15 + fairInt(`metropolis:board-chance-val:${rollNum}`, 4) * 15) * bonusBoard.carryBoost
              nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + boost))
              eventText = 'Chance Card: Penthouse Dividend'
              deltaText = `+${boost}×`
              bannerText = `CHANCE CARD: +${boost}× Penthouse Dividend!`
              cardModal = { title: 'CHANCE · DIVIDEND', body: `+${boost}× added to your Bonus Total!`, tone: 'gold' }
              playSound('slotCoinShower')
            } else if (pick === 1) {
              workingTiles = workingTiles.map((t) =>
                t.kind === 'property' ? { ...t, currentMult: Math.min(MAX_BONUS_MULT, t.currentMult * 2) } : t,
              )
              workingGoPasses += 1
              eventText = 'Chance Card: Citywide Boom (2× All Estates!)'
              deltaText = 'BOARD 2×'
              bannerText = 'CHANCE CARD: CITYWIDE BOOM — ALL ESTATES 2×!'
              cardModal = { title: 'CHANCE · CITY BOOM', body: 'Every property multiplier on the board DOUBLED!', tone: 'gold' }
              playSound('slotSpotDouble')
            } else {
              const bonusRollOk = bonusBoard.rollsUsed + baseNextRollsLeft < MAX_BOARD_ROLLS
              bonusRollsFromCard = bonusRollOk ? 1 : 0
              const boost = 10 * bonusBoard.carryBoost
              nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + boost))
              eventText = bonusRollOk ? 'Chance Card: Express Pass (+1 Roll & +10×)' : 'Chance Card: +10×'
              deltaText = bonusRollOk ? '+1 ROLL' : `+${boost}×`
              bannerText = bonusRollOk ? `CHANCE CARD: +1 EXTRA ROLL & +${boost}×!` : `CHANCE CARD: +${boost}×!`
              cardModal = { title: 'CHANCE · EXPRESS PASS', body: `+1 Extra Dice Roll & +${boost}×!`, tone: 'emerald' }
              playSound('slotJackpot')
            }
            triggerHaptic('teasePulse')
            setHostMood('overdrive')
            break
          }
          case 'vault': {
            const boost = (12 + fairInt(`metropolis:vault-val:${rollNum}`, 5) * 8) * bonusBoard.carryBoost
            nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + boost))
            eventText = 'Community Vault Payout'
            deltaText = `+${boost}×`
            bannerText = `COMMUNITY VAULT! Unlocked +${boost}×!`
            cardModal = { title: 'COMMUNITY VAULT', body: `Vault unlocked +${boost}× Bonus Multiplier!`, tone: 'emerald' }
            playSound('caseRare')
            triggerHaptic('win')
            setHostMood('celebrate')
            break
          }
          case 'jail': {
            eventText = 'Just Visiting Metro Jail'
            deltaText = '+2×'
            nextTotal = Math.min(MAX_BONUS_MULT, round2(nextTotal + 2))
            bannerText = 'Just Visiting Jail — Safe passage (+2×)!'
            playSound('click')
            break
          }
          case 'go-to-jail': {
            finalPos = 6
            finalInJail = true
            eventText = 'Sent to Metro Jail! Roll Doubles to escape'
            deltaText = 'JAIL'
            bannerText = 'GO TO JAIL! Roll Doubles on your next turn to break out!'
            cardModal = { title: 'SENT TO METRO JAIL', body: 'Roll DOUBLES to break out & keep moving!', tone: 'rose' }
            playSound('lose')
            setHostMood('near-miss')
            setHostCallout('GO TO JAIL — ROLL DOUBLES TO ESCAPE!')
            break
          }
        }

        const finalRollsLeft = Math.max(0, baseNextRollsLeft + bonusRollsFromCard)
        const logItem: BoardRollLogEntry = {
          id: `roll-${rollNum}`,
          rollNum,
          d1,
          d2,
          isDoubles,
          tileName: landedTile.name,
          eventText,
          deltaText,
          totalAfter: nextTotal,
        }

        const nextBoardState: BonusBoardState = {
          ...bonusBoard,
          tiles: workingTiles,
          tokenPos: finalPos,
          visitedTrail: [...bonusBoard.visitedTrail.slice(-8), finalPos],
          rollsLeft: finalRollsLeft,
          rollsUsed: rollNum,
          totalMult: nextTotal,
          goPasses: workingGoPasses,
          inJail: finalInJail,
          jailAttempts: 0,
          dice: [d1, d2],
          diceRolling: false,
          isHopping: false,
          stage: finalRollsLeft > 0 ? 'ready' : 'finished',
          activeBanner: bannerText,
          activeCard: cardModal,
          log: [logItem, ...bonusBoard.log],
        }

        setBonusBoard(nextBoardState)

        if (finalRollsLeft <= 0) {
          scheduleTimeout(() => settleBonusBoard(nextBoardState), turboMode ? 450 : 950)
        }
      }, (hopSteps.length + 1) * stepMs)
    }, rollDelay)
  }, [bonusBoard, scheduleTimeout, settleBonusBoard, turboMode])

  const handleExitBonusBoard = useCallback(() => {
    playSound('click')
    setBonusBoard(null)
    setPhase('settled')
    setHostMood('idle')
    setHostCallout('BACK AT THE 54-SEGMENT METROPOLIS WHEEL!')
  }, [])

  // Universal Spacebar = Spin Wheel / Roll Dice (never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin) return
    if (phase === 'bonus-board' && bonusBoard) {
      if (bonusBoard.stage === 'ready' && bonusBoard.rollsLeft > 0) {
        handleRollDice()
      } else if (bonusBoard.stage === 'finished') {
        handleExitBonusBoard()
      }
      return
    }
    if (phase === 'chance-reveal' && chanceCard) {
      playSound('click')
      setChanceCard(null)
      setPhase('settled')
      return
    }
    if (canSpin && totalStake > 0 && (isCarrySpinPending || totalStake <= balance)) {
      handleSpinWheel()
    }
  }, true)

  const sessionEvPct =
    sessionStats.totalStaked > 0
      ? round2((sessionStats.totalReturned / sessionStats.totalStaked) * 100)
      : null

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={!canSpin} results={results}>
      <div className="mx-auto flex w-full min-w-0 max-w-[1380px] flex-col gap-2 overflow-x-clip md:gap-2.5">
        {/* Studio Header: WebGL Live2D Host + Rolling Odometer + 20-Result History Ribbon */}
        <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-amber-400/25 bg-[radial-gradient(circle_at_top_left,rgba(16,185,129,0.2),transparent_48%),linear-gradient(180deg,#081d17_0%,#050d0c_100%)] p-2 shadow-xl sm:p-3 md:gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Compact WebGL <PixiLive2DMascot compactCameo /> Metropolis Studio Host */}
            {(() => {
              const activeCallout = hostHypeQuip ?? hostCallout
              const effectiveMood: MetropolisHostMood =
                hostHypeQuip !== null && hostMood === 'idle' ? 'celebrate' : hostMood
              const moodMeta = METROPOLIS_MOOD_META[effectiveMood]
              const isExcited =
                hostHypeQuip !== null ||
                effectiveMood === 'celebrate' ||
                effectiveMood === 'overdrive'
              const ringHex =
                effectiveMood === 'near-miss'
                  ? '#f43f5e'
                  : effectiveMood === 'overdrive'
                    ? '#fde047'
                    : isExcited
                      ? '#10b981'
                      : '#f5cf6b'
              return (
                <button
                  type="button"
                  onClick={handleHostHypeTap}
                  data-studio-host="metropolis-tycoon"
                  data-host-mood={effectiveMood}
                  aria-label={`Vance, Metropolis Penthouse Host. ${activeCallout}. Tap to hype.`}
                  title="Tap Vance (Penthouse Host) to hype!"
                  style={{
                    borderColor: `${ringHex}75`,
                    boxShadow: isExcited
                      ? `0 0 20px ${ringHex}45, inset 0 1px 0 rgba(255,255,255,0.2)`
                      : '0 6px 16px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.12)',
                  }}
                  className="group relative flex min-w-0 max-w-full flex-1 cursor-pointer items-center gap-2 rounded-2xl border bg-[linear-gradient(145deg,rgba(7,34,24,0.94)_0%,rgba(4,18,13,0.97)_100%)] px-2 py-1.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  <div
                    className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border-2 bg-black/55 sm:h-14 sm:w-14"
                    style={{
                      borderColor: ringHex,
                      boxShadow: isExcited ? `0 0 16px ${ringHex}88` : `0 0 8px ${ringHex}33`,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 opacity-75"
                      style={{
                        background: `radial-gradient(circle at 50% 28%, ${ringHex}44 0%, transparent 72%)`,
                      }}
                    />
                    {!hostImgFailed ? (
                      <div className="pointer-events-none absolute left-1/2 top-0 h-[152%] w-[122%] -translate-x-1/2">
                        <PixiLive2DMascot
                          src="/assets/games/slots/mascots/vault-rush.webp"
                          winPoseAsset="/assets/games/slots/mascots/vault-rush-win.webp"
                          alt="Vance — Metropolis Penthouse Host"
                          mood={effectiveMood}
                          accentHex="#f5cf6b"
                          secondaryHex="#10b981"
                          hypePulseSeq={hostHypeSeq}
                          streakLevel={
                            effectiveMood === 'overdrive' ? 3 : effectiveMood === 'celebrate' ? 1 : 0
                          }
                          enablePointerTracking
                          reducedMotion={reducedMotion}
                          compactCameo
                          onError={() => setHostImgFailed(true)}
                          className="h-full w-full"
                        />
                      </div>
                    ) : (
                      <div className="grid h-full w-full place-items-center text-amber-300">
                        <Crown className="h-4 w-4" />
                      </div>
                    )}
                    {!reducedMotion && effectiveMood === 'overdrive' && (
                      <motion.span
                        aria-hidden="true"
                        animate={{ opacity: [0.25, 0.85, 0.25] }}
                        transition={{ duration: 0.85, repeat: Infinity, ease: 'easeInOut' }}
                        className="pointer-events-none absolute inset-0 rounded-[10px] ring-2 ring-inset ring-amber-300"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-black leading-none text-white">
                        Vance
                      </span>
                      <span className="shrink-0 rounded-full border border-amber-400/50 bg-amber-400/15 px-1.5 py-0.5 text-[8.5px] font-black uppercase leading-none tracking-wider text-amber-300">
                        Penthouse Host
                      </span>
                      <span className="ml-auto hidden shrink-0 items-center gap-1 text-[8.5px] font-black uppercase tracking-wider text-slate-300/85 sm:inline-flex">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor: moodMeta.dotHex,
                            boxShadow: `0 0 6px ${moodMeta.dotHex}`,
                          }}
                        />
                        {moodMeta.label}
                      </span>
                    </div>
                    <div className="relative min-h-[20px]">
                      <AnimatePresence mode="wait">
                        <motion.div
                          key={`${activeCallout}-${hostHypeSeq}`}
                          initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, x: -4 }}
                          animate={{ opacity: 1, scale: 1, x: 0 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.16 }}
                          className="inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5"
                          style={{
                            borderColor: `${ringHex}75`,
                            backgroundColor: 'rgba(4, 16, 12, 0.88)',
                          }}
                        >
                          {isExcited && (
                            <Sparkles className="h-2.5 w-2.5 shrink-0 text-amber-300" />
                          )}
                          <span className="truncate text-[10px] font-black uppercase tracking-[0.05em] text-amber-100">
                            {activeCallout}
                          </span>
                        </motion.div>
                      </AnimatePresence>
                    </div>
                  </div>
                </button>
              )
            })()}

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {carryMultiplier > 1 && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300/80 bg-amber-400/20 px-2.5 py-1 text-[10.5px] font-black text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.35)]">
                  <Zap className="h-3.5 w-3.5" />
                  CHANCE {carryMultiplier}× LOCKED
                </span>
              )}

              <span
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-black tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}55`,
                  backgroundColor: `${oddsCfg.accentHex}18`,
                  color: oddsCfg.accentHex,
                }}
              >
                <Sparkles className="h-3 w-3" />
                {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
              </span>

              <div
                className={`rounded-xl border px-3 py-1 text-right transition ${
                  lastPayout && lastPayout > 0
                    ? 'border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                    : 'border-white/10 bg-black/45'
                }`}
              >
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Last Return
                </span>
                <strong className="text-xs font-black text-emerald-300 tabular-nums">
                  {lastPayout === null ? '—' : formatCompactGc(rollingPayout)}
                </strong>
              </div>
            </div>
          </div>

          {/* Last 20 Wheel Results Ribbon + Session EV */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300/80">
                Last 20
              </span>
              <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                {wheelHistory.length === 0 ? (
                  <span className="text-[11px] font-semibold text-slate-400">
                    Spin the 54-segment Emerald &amp; Gold wheel to record live results
                  </span>
                ) : (
                  wheelHistory.map((item) => {
                    const meta = SEGMENT_META[item.segment]
                    return (
                      <span
                        key={item.id}
                        title={item.note}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tabular-nums"
                        style={{
                          borderColor: meta.color,
                          backgroundColor: `${meta.color}26`,
                          color: '#ffffff',
                        }}
                      >
                        {meta.short}
                        {item.finalMult > 0 && (item.segment === '2-rolls' || item.segment === '4-rolls' || item.carryMult > 1 || item.segment === 'chance') && (
                          <span className="text-amber-300">{item.finalMult}×</span>
                        )}
                      </span>
                    )
                  })
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-[10px] font-bold text-slate-300 tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/35 px-2 py-0.5">
                <BarChart3 className="h-3 w-3 text-amber-300" />
                Spins: {sessionStats.spins}
              </span>
              <span className="rounded-md border border-white/10 bg-black/35 px-2 py-0.5">
                Session Return: {sessionEvPct === null ? '—' : `${sessionEvPct.toFixed(1)}%`}
              </span>
              {sessionStats.bestBonusMult > 0 && (
                <span className="hidden rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-amber-200 sm:inline">
                  Best City: {sessionStats.bestBonusMult}×
                </span>
              )}
            </div>
          </div>
        </div>

        {/* PHASE 2 FULL TAKEOVER: ISOMETRIC 3D METROPOLIS PROPERTY BONUS BOARD */}
        <AnimatePresence mode="wait">
          {phase === 'bonus-board' && bonusBoard ? (
            <motion.div
              key="bonus-board-arena"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid min-w-0 grid-cols-1 gap-3.5 lg:grid-cols-12"
            >
              {/* Left 8 Cols: Isometric 3D 24-Tile City Board */}
              <div className="min-w-0 lg:col-span-8">
                <IsometricMetropolisBoard board={bonusBoard} reducedMotion={reducedMotion} />
              </div>

              {/* Right 4 Cols: Twin Ruby Dice Console, Active Card, Roll Log & Final Banner */}
              <div className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-amber-400/35 bg-[linear-gradient(180deg,#091f19_0%,#050d0c_100%)] p-3.5 shadow-2xl lg:col-span-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                        <Building2 className="h-3.5 w-3.5" />
                        Metropolis 3D Board
                      </span>
                      <h2 className="text-base font-black text-white">
                        {bonusBoard.tiles[bonusBoard.tokenPos]?.name}
                      </h2>
                    </div>
                    <div className="rounded-xl border border-amber-400/35 bg-black/50 px-2.5 py-1 text-right">
                      <span className="block text-[9px] font-bold uppercase text-slate-400">
                        Projected Return
                      </span>
                      <strong className="text-sm font-black text-amber-300 tabular-nums">
                        {formatCompactGc(round2(bonusBoard.baseStake * bonusBoard.totalMult))}
                      </strong>
                    </div>
                  </div>

                  {/* Twin 3D Ruby Dice Stage */}
                  <div className="rounded-xl border border-white/10 bg-black/45 p-3">
                    <div className="flex items-center justify-center gap-4">
                      <RubyDie
                        value={bonusBoard.dice[0]}
                        rolling={bonusBoard.diceRolling}
                        index={0}
                        rollSeq={bonusBoard.rollsUsed}
                        reducedMotion={reducedMotion}
                      />
                      <div className="text-center">
                        <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          Sum
                        </span>
                        <strong className="text-2xl font-black text-amber-300 tabular-nums">
                          {bonusBoard.dice[0] + bonusBoard.dice[1]}
                        </strong>
                        {bonusBoard.dice[0] === bonusBoard.dice[1] && bonusBoard.rollsUsed > 0 && (
                          <span className="mt-0.5 block rounded bg-amber-400 px-1.5 py-0.5 text-[8.5px] font-black text-slate-950">
                            DOUBLES!
                          </span>
                        )}
                      </div>
                      <RubyDie
                        value={bonusBoard.dice[1]}
                        rolling={bonusBoard.diceRolling}
                        index={1}
                        rollSeq={bonusBoard.rollsUsed}
                        reducedMotion={reducedMotion}
                      />
                    </div>

                    <div className="mt-3">
                      {bonusBoard.stage !== 'finished' ? (
                        <button
                          type="button"
                          disabled={bonusBoard.stage !== 'ready'}
                          onClick={handleRollDice}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-emerald-400 px-4 py-3 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.38)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Dices className="h-4 w-4" />
                          <span>
                            {bonusBoard.stage === 'upgrades'
                              ? 'Dropping Houses & Hotels...'
                              : bonusBoard.stage === 'rolling'
                                ? 'Tycoon Moving...'
                                : bonusBoard.inJail
                                  ? `Roll Doubles for Jailbreak (${bonusBoard.rollsLeft} left)`
                                  : `Roll Twin Ruby Dice (${bonusBoard.rollsLeft} left)`}
                          </span>
                          <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                            Space
                          </kbd>
                        </button>
                      ) : (
                        <div className="space-y-2 rounded-xl border-2 border-amber-300/80 bg-gradient-to-b from-amber-400/20 to-emerald-950/80 p-3 text-center">
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-300 px-2.5 py-0.5 text-[9.5px] font-black uppercase text-slate-950">
                            <Trophy className="h-3 w-3" />
                            {bonusBoard.mode === 'preview' ? 'Preview Finished' : 'Bonus Settled'}
                          </span>
                          <div className="text-xl font-black text-white tabular-nums">
                            {bonusBoard.totalMult.toLocaleString('en-US')}× →{' '}
                            <span className="text-amber-300">
                              {formatCompactGc(rollingBoardPayout)}
                            </span>
                          </div>
                          <p className="text-[11px] font-semibold text-emerald-200/85">
                            {bonusBoard.rollsUsed} rolls · {bonusBoard.goPasses} GO board double
                            {bonusBoard.goPasses === 1 ? '' : 's'}
                          </p>
                          <button
                            type="button"
                            onClick={handleExitBonusBoard}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-2.5 text-xs font-black text-slate-950 shadow-lg hover:brightness-110"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>Return to 54-Segment Wheel</span>
                            <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                              Space
                            </kbd>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Active Card Popout (fixed reserved slot so Chance/Vault cards never shift legend) */}
                  <div className="flex min-h-[58px] items-center">
                    <AnimatePresence mode="wait">
                      {bonusBoard.activeCard ? (
                        <motion.div
                          key={bonusBoard.activeCard.title + bonusBoard.rollsUsed}
                          initial={{ opacity: 0, scale: 0.96 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.96 }}
                          className={`w-full rounded-xl border p-2.5 text-xs ${
                            bonusBoard.activeCard.tone === 'rose'
                              ? 'border-rose-400/60 bg-rose-950/60 text-rose-100'
                              : bonusBoard.activeCard.tone === 'emerald'
                                ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-100'
                                : 'border-amber-400/60 bg-amber-950/55 text-amber-100'
                          }`}
                        >
                          <strong className="block text-[10px] font-black uppercase tracking-wider">
                            {bonusBoard.activeCard.title}
                          </strong>
                          <p className="mt-0.5 font-semibold">{bonusBoard.activeCard.body}</p>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="idle-board-card"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-center text-[11px] font-semibold text-slate-400"
                        >
                          Land on Chance or Vault to draw a bonus card
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Board Legend */}
                  <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] font-bold">
                    <div className="rounded-lg border border-white/10 bg-black/35 px-1.5 py-1.5">
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <Home className="h-3 w-3" /> House
                      </span>
                      <span className="block text-[9px] text-slate-400">+10×..+30×</span>
                    </div>
                    <div className="rounded-lg border border-white/10 bg-black/35 px-1.5 py-1.5">
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <Crown className="h-3 w-3" /> Hotel
                      </span>
                      <span className="block text-[9px] text-slate-400">+80×..+245×</span>
                    </div>
                    <div className="rounded-lg border border-white/10 bg-black/35 px-1.5 py-1.5">
                      <span className="inline-flex items-center gap-1 text-yellow-200">
                        <Landmark className="h-3 w-3" /> Pass GO
                      </span>
                      <span className="block text-[9px] text-slate-400">2× All Estates</span>
                    </div>
                  </div>
                </div>

                {/* Live Roll History Log */}
                <div className="min-w-0 rounded-xl border border-white/10 bg-black/45 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-slate-400">
                    <span>Roll Log</span>
                    <span>Cap 10,000×</span>
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5 text-[11px]">
                    {bonusBoard.log.length === 0 ? (
                      <p className="text-slate-500">Roll the dice to explore the 24 luxury estates.</p>
                    ) : (
                      bonusBoard.log.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2 py-1"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-black text-amber-300">
                              [{entry.d1}+{entry.d2}]
                            </span>{' '}
                            <span className="text-slate-200">{entry.eventText}</span>
                          </div>
                          <span className="shrink-0 font-black text-emerald-300 tabular-nums">
                            {entry.deltaText}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          ) : (
            /* PHASE 1: 54-SEGMENT EMERALD & GOLD WHEEL + MULTI-SPOT BETTING BOARD */
            <motion.div
              key="wheel-stage"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="grid min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-12"
            >
              {/* Left 5 Cols: 54-Segment Money Wheel Stage */}
              <div className="relative flex min-w-0 flex-col items-center justify-between gap-2 rounded-2xl border border-amber-400/25 bg-[radial-gradient(circle_at_50%_32%,rgba(16,185,129,0.16),transparent_62%),linear-gradient(180deg,#082019_0%,#040c0a_100%)] p-2.5 shadow-2xl sm:p-3 lg:col-span-5">
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-amber-200">
                    <Crown className="h-3 w-3" />
                    54-Segment Tycoon Wheel
                  </span>
                  <span className="text-[10px] font-bold text-emerald-300/85">
                    CHANCE · 2 ROLLS · 4 ROLLS
                  </span>
                </div>

                {/* Canvas 2D Wheel */}
                <div className="relative flex w-full max-w-[232px] items-center justify-center sm:max-w-[264px] md:max-w-[294px] xl:max-w-[326px]">
                  <canvas
                    ref={wheelCanvasRef}
                    aria-label="54-segment Emerald and Gold Metropolis Tycoon wheel"
                    className="aspect-square w-full select-none"
                  />

                  {/* Chance Card Dramatic Flip Overlay */}
                  <AnimatePresence>
                    {phase === 'chance-reveal' && chanceCard && (
                      <motion.div
                        initial={{ opacity: 0, rotateY: 90, scale: 0.85 }}
                        animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ duration: 0.36 }}
                        className="absolute inset-4 flex flex-col items-center justify-center rounded-2xl border-2 border-amber-300 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.34),rgba(18,12,4,0.96))] p-4 text-center shadow-[0_0_40px_rgba(251,191,36,0.55)]"
                      >
                        <span className="rounded-full bg-amber-300 px-3 py-0.5 text-[10px] font-black uppercase tracking-widest text-slate-950">
                          Metropolis Chance Card
                        </span>
                        <h3 className="mt-2 text-xl font-black text-amber-200">
                          {chanceCard.headline}
                        </h3>
                        <p className="mt-1.5 text-xs font-semibold text-slate-200">
                          {chanceCard.subline}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            playSound('click')
                            setChanceCard(null)
                            setPhase('settled')
                          }}
                          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-300 px-4 py-2 text-xs font-black text-slate-950 shadow-lg hover:brightness-110"
                        >
                          {chanceCard.kind === 'multiplier'
                            ? `Ready for ${chanceCard.multiplier}× Free Re-Spin!`
                            : 'Continue'}
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Rolling Win Odometer Payout Banner (floating out-of-flow) + Live Studio Status Bar */}
                <div className="relative w-full">
                  <AnimatePresence>
                    {phase === 'settled' && lastPayout !== null && lastPayout > 0 && (
                      <motion.div
                        key={`mt-payout-${lastPayout}-${wheelHistory.length}`}
                        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0 }}
                        className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+6px)] z-30 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/60 bg-slate-950/92 px-3 py-1.5 shadow-[0_0_22px_rgba(16,185,129,0.35)] backdrop-blur-md"
                      >
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-200">
                          <Trophy className="h-3.5 w-3.5 text-amber-300" />
                          Payout
                        </span>
                        <strong className="text-sm font-black text-amber-300 tabular-nums sm:text-base">
                          +{formatCredits(rollingPayout)}
                          {lastWinMult > 0 && (
                            <span className="ml-1.5 text-[11px] text-emerald-300">
                              ({lastWinMult.toFixed(2)}×)
                            </span>
                          )}
                        </strong>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <div className="w-full rounded-xl border border-white/10 bg-black/55 px-3 py-1.5 text-center text-[11.5px] font-bold text-slate-200">
                    {statusMessage}
                  </div>
                </div>
              </div>

              {/* Right 7 Cols: Multi-Spot Betting Board + Adaptive Chips + Direct Board Practice */}
              <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-xl sm:p-3 lg:col-span-7">
                {/* Multi-Spot Grid */}
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                      Emerald &amp; Gold Betting Board · Tap Spots to Stack Chips
                    </span>
                    <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                      Active Stake:{' '}
                      <strong className="text-emerald-300">{formatCompactGc(totalStake)}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 sm:gap-2">
                    {BET_SPOTS.map((spot) => {
                      const staked = activeBets[spot.id] ?? 0
                      const isLanded = phase === 'settled' && landedSegment === spot.id
                      return (
                        <div key={spot.id} className="relative min-w-0">
                          <button
                            type="button"
                            disabled={!canEditBets}
                            onClick={() => placeChipOnSpot(spot.id)}
                            className={`group relative flex w-full flex-col items-center justify-between overflow-hidden rounded-xl border-2 px-2 py-2 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                              isLanded
                                ? 'ring-2 ring-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.5)]'
                                : 'hover:brightness-110'
                            }`}
                            style={{
                              borderColor: isLanded
                                ? '#fde047'
                                : staked > 0
                                  ? spot.color
                                  : `${spot.color}65`,
                              background: spot.isBonus
                                ? `linear-gradient(155deg, ${spot.color}36 0%, ${spot.accent}24 55%, rgba(6,20,16,0.95) 100%)`
                                : `linear-gradient(180deg, ${spot.color}24 0%, rgba(6,16,14,0.95) 100%)`,
                            }}
                          >
                            <span className="absolute right-1.5 top-1.5 text-[9px] font-bold text-slate-400 tabular-nums">
                              {spot.count}/54
                            </span>

                            {carryMultiplier > 1 && staked > 0 && (
                              <span className="absolute left-1.5 top-1.5 rounded-full bg-amber-300 px-1.5 py-0.5 text-[8.5px] font-black text-slate-950">
                                ×{carryMultiplier}
                              </span>
                            )}

                            <span
                              className="mt-2 text-lg font-black tracking-tight"
                              style={{ color: spot.isBonus ? '#fef08a' : spot.color }}
                            >
                              {spot.label}
                            </span>
                            <span className="mt-0.5 text-[10px] font-bold text-slate-300">
                              {spot.payoutText}
                            </span>

                            <div className="mt-2 flex h-6 items-center justify-center">
                              {staked > 0 ? (
                                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-400 px-2.5 py-0.5 text-[10px] font-black text-slate-950 shadow tabular-nums">
                                  {formatCompactGc(staked)}
                                </span>
                              ) : (
                                <span className="text-[9.5px] font-semibold text-slate-500 group-hover:text-slate-300">
                                  + {formatCompactGc(selectedChip, false)}
                                </span>
                              )}
                            </div>
                          </button>

                          {staked > 0 && canEditBets && (
                            <button
                              type="button"
                              aria-label={`Clear ${spot.label} stake`}
                              onClick={(e) => {
                                e.stopPropagation()
                                removeSpotBet(spot.id)
                              }}
                              className="absolute -right-1.5 -top-1.5 z-20 grid h-5 w-5 place-items-center rounded-full border border-slate-600 bg-slate-950 text-[10px] font-black text-slate-300 hover:border-rose-400 hover:text-rose-300"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Adaptive High-Roller Quick Stakes & One-Click Controls */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Adaptive GC quick bets"
                    >
                      {adaptiveChips.map((chip) => {
                        const active = selectedChip === chip.amount
                        return (
                          <button
                            key={chip.label}
                            type="button"
                            disabled={!canEditBets}
                            onClick={() => {
                              playSound('chip')
                              triggerHaptic('tap')
                              setSelectedChip(chip.amount)
                            }}
                            aria-pressed={active}
                            title={`Stake chip: ${formatCredits(chip.amount)}`}
                            className={`grid h-9 min-w-[38px] place-items-center rounded-full border-2 px-2 text-[10px] font-black shadow-md transition tabular-nums disabled:opacity-40 ${
                              active
                                ? '-translate-y-0.5 scale-105 ring-2 ring-amber-300 ring-offset-2 ring-offset-slate-950'
                                : 'opacity-85 hover:opacity-100'
                            }`}
                            style={{
                              backgroundColor: chip.bg,
                              borderColor: chip.edge,
                              color: chip.text,
                            }}
                          >
                            {chip.label}
                          </button>
                        )
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!canEditBets}
                        onClick={handleCoverBonus}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-400/55 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-black text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40"
                      >
                        <Flame className="h-3.5 w-3.5" />
                        Cover Bonus
                      </button>
                      <button
                        type="button"
                        disabled={!canEditBets || totalStake <= 0}
                        onClick={handleDoubleBets}
                        className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-200 transition hover:border-amber-400/50 disabled:opacity-40"
                      >
                        2× Double
                      </button>
                      <button
                        type="button"
                        disabled={!canEditBets || Object.keys(lastBets).length === 0}
                        onClick={handleRebet}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-200 transition hover:border-amber-400/50 disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Rebet
                      </button>
                      <button
                        type="button"
                        disabled={!canEditBets || totalStake <= 0}
                        onClick={handleClearBets}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-300 transition hover:border-rose-400/50 hover:text-rose-300 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                        Clear
                      </button>
                    </div>
                  </div>
                </div>

                {/* Bonus Preview & Direct 3D Board Strip */}
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-950/25 p-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                        <Building2 className="h-3.5 w-3.5" />
                        Direct 3D City Board
                      </span>
                      <p className="text-[10.5px] font-semibold text-slate-400">
                        Jump straight onto the 24-tile Isometric City Board (Free Preview or Live GC)
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={phase === 'spinning'}
                        onClick={() => handleLaunchPreviewBoard(4)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1.5 text-[10.5px] font-black text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40"
                      >
                        <Eye className="h-3 w-3" />
                        Free Preview (4R)
                      </button>
                      <button
                        type="button"
                        disabled={!canEditBets}
                        onClick={() => handleLaunchDirectBoard(2)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/15 px-2.5 py-1.5 text-[10.5px] font-black text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40 tabular-nums"
                      >
                        <Dices className="h-3 w-3" />
                        2R Live ({formatCompactGc(round2(selectedChip * 22))})
                      </button>
                      <button
                        type="button"
                        disabled={!canEditBets}
                        onClick={() => handleLaunchDirectBoard(4)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-400/45 bg-rose-500/15 px-2.5 py-1.5 text-[10.5px] font-black text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-40 tabular-nums"
                      >
                        <Crown className="h-3 w-3" />
                        4R Live ({formatCompactGc(round2(selectedChip * 55))})
                      </button>
                    </div>
                  </div>
                </div>

                {/* Primary Spin CTA */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="text-xs font-semibold text-slate-400 tabular-nums">
                    Bankroll: <strong className="text-white">{formatCompactGc(balance)}</strong> · Virtual GC
                  </div>
                  <button
                    type="button"
                    disabled={
                      !canSpin ||
                      totalStake <= 0 ||
                      (!isCarrySpinPending && totalStake > balance)
                    }
                    onClick={handleSpinWheel}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#10b981] to-[#f5cf6b] px-5 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_26px_rgba(16,185,129,0.38)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                  >
                    <Trophy className="h-4 w-4" />
                    <span>
                      {phase === 'spinning'
                        ? 'Wheel Spinning...'
                        : isCarrySpinPending
                          ? `Spin Free ${carryMultiplier}× Boosted Wheel!`
                          : totalStake > 0
                            ? `Spin Tycoon Wheel (${formatCompactGc(totalStake)})`
                            : 'Place Chips to Spin'}
                    </span>
                    <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                      Space
                    </kbd>
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Sticky Mobile Thumb-First Dock (< md) */}
        <div
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-auto w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md md:hidden"
        >
          {phase === 'bonus-board' && bonusBoard ? (
            <>
              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-black tabular-nums">
                <span className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 text-emerald-200">
                  Total: {bonusBoard.totalMult}×
                </span>
                <span className="rounded-lg border border-amber-400/40 bg-black/50 px-2 py-1 text-amber-300">
                  {formatCompactGc(round2(bonusBoard.baseStake * bonusBoard.totalMult))}
                </span>
              </div>
              {bonusBoard.stage !== 'finished' ? (
                <button
                  type="button"
                  disabled={bonusBoard.stage !== 'ready'}
                  onClick={handleRollDice}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-emerald-400 px-4 py-2.5 text-sm font-black text-slate-950 shadow-lg active:scale-[0.98] disabled:opacity-45"
                >
                  <Dices className="h-4 w-4" />
                  <span>
                    {bonusBoard.stage === 'upgrades'
                      ? 'Dropping Estates...'
                      : bonusBoard.stage === 'rolling'
                        ? 'Moving...'
                        : `Roll Dice (${bonusBoard.rollsLeft} Left)`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleExitBonusBoard}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-black text-slate-950 active:scale-[0.98]"
                >
                  <Play className="h-4 w-4" />
                  <span>Return to Wheel</span>
                </button>
              )}
            </>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {adaptiveChips.map((chip) => {
                    const active = selectedChip === chip.amount
                    return (
                      <button
                        key={`mob-mt-${chip.label}`}
                        type="button"
                        disabled={!canEditBets}
                        onClick={() => {
                          playSound('chip')
                          triggerHaptic('tap')
                          setSelectedChip(chip.amount)
                        }}
                        className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                          active
                            ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                        }`}
                      >
                        {chip.label}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    disabled={!canEditBets}
                    onClick={handleCoverBonus}
                    className="shrink-0 rounded-lg border border-amber-400/55 bg-amber-500/20 px-2 py-1 text-[10px] font-black text-amber-200 disabled:opacity-40"
                  >
                    2R+4R
                  </button>
                </div>
                <span className="shrink-0 rounded-lg border border-emerald-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-emerald-300 tabular-nums">
                  {formatCompactGc(totalStake)}
                </span>
              </div>

              <button
                type="button"
                disabled={
                  !canSpin ||
                  totalStake <= 0 ||
                  (!isCarrySpinPending && totalStake > balance)
                }
                onClick={handleSpinWheel}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#10b981] to-[#f5cf6b] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(16,185,129,0.35)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trophy className="h-4 w-4" />
                <span>
                  {phase === 'spinning'
                    ? 'Spinning Wheel...'
                    : isCarrySpinPending
                      ? `Spin Free ${carryMultiplier}× Wheel`
                      : totalStake > 0
                        ? `Spin Wheel · Roll Dice (${formatCompactGc(totalStake)})`
                        : 'Tap Spots to Spin'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      <AnimeCutInOverlay
        payload={cutIn}
        onComplete={() => setCutIn(null)}
        reducedMotion={reducedMotion}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="metropolis-tycoon"
        gameTitle="Metropolis Tycoon Live"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default MetropolisTycoonGame
