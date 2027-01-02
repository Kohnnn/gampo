import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Coins,
  Crosshair,
  Crown,
  Disc3,
  Flame,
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
import { nextInt, nextRoll, shuffle } from '../../core/rng'
import type { BetResult, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { PixiLive2DMascot, type PixiLive2DMascotProps } from '../../engines/slot/PixiLive2DMascot'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

type ShowHostMood = PixiLive2DMascotProps['mood']

const SHOWDOWN_HOST_QUIPS = [
  'TOP SLOT LOCKED IN!',
  'FEEL THAT 54-WEDGE FLAP!',
  'CHASE THE 2,500× MEGA WHEEL!',
  'ALL 4 BONUSES ELECTRIC!',
  'STUDIO LIGHTS ON MAX!',
] as const

const SHOWDOWN_MOOD_META: Record<ShowHostMood, { label: string; dotHex: string }> = {
  idle: { label: 'LIVE', dotHex: '#34d399' },
  tease: { label: 'FLAP', dotHex: '#f59e0b' },
  attack: { label: 'ROLL', dotHex: '#38bdf8' },
  win: { label: 'WIN', dotHex: '#10d978' },
  celebrate: { label: 'WIN', dotHex: '#10d978' },
  overdrive: { label: 'HOT', dotHex: '#fde047' },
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

type SpotId =
  | '1'
  | '2'
  | '5'
  | '10'
  | 'coin-flip'
  | 'cash-hunt'
  | 'pachinko'
  | 'crazy-wheel'

type BonusSpotId = 'coin-flip' | 'cash-hunt' | 'pachinko' | 'crazy-wheel'
type GamePhase = 'betting' | 'top-slot' | 'spinning' | 'bonus' | 'settled'
type FlapperColor = 'green' | 'blue' | 'yellow'

interface SpotSpec {
  id: SpotId
  label: string
  short: string
  isBonus: boolean
  count: number
  baseNumberValue?: number
  color: string
  accent: string
  textColor: string
  payoutText: string
}

interface TopSlotBoost {
  spot: SpotId
  multiplier: number
}

interface SpinHistoryItem {
  id: string
  spot: SpotId
  topSlotMatched: boolean
  topSlotMult: number
  finalMult: number
  wonGc: number
}

interface CoinFlipBonusState {
  kind: 'coin-flip'
  redMult: number
  blueMult: number
  winningSide: 'red' | 'blue'
  stage: 'ready' | 'flipping' | 'revealed'
  topBoost: number
}

interface CashHuntBonusState {
  kind: 'cash-hunt'
  previewValues: number[]
  values: number[]
  icons: string[]
  stage: 'preview' | 'pick' | 'revealed'
  pickedIndex: number | null
  topBoost: number
}

interface PachinkoBonusState {
  kind: 'pachinko'
  slots: Array<{ label: string; value: number | 'DOUBLE' }>
  dropNumber: number
  puckPath: number[] // x-position [0..7] per row (8 rows: 0..7)
  currentRow: number
  landedSlot: number | null
  stage: 'ready' | 'dropping' | 'doubling' | 'revealed'
  finalMult: number | null
  topBoost: number
}

interface MegaWheelWedge {
  label: string
  kind: 'mult' | 'double' | 'triple'
  value: number
  color: string
}

interface CrazyMegaBonusState {
  kind: 'crazy-wheel'
  wedges: MegaWheelWedge[]
  chosenFlapper: FlapperColor
  stage: 'pick-flapper' | 'spinning' | 'boosted' | 'revealed'
  spinCount: number
  scaleFactor: number
  targetCenterIndex: number
  finalMult: number | null
  lastHitLabel: string | null
  topBoost: number
}

type ActiveBonusState =
  | CoinFlipBonusState
  | CashHuntBonusState
  | PachinkoBonusState
  | CrazyMegaBonusState

const GAME_SLUG = 'crazy-wheel' as GameSlug

const SPOTS: readonly SpotSpec[] = [
  {
    id: '1',
    label: '1×',
    short: '1',
    isBonus: false,
    count: 21,
    baseNumberValue: 1,
    color: '#38bdf8',
    accent: '#0284c7',
    textColor: '#04121f',
    payoutText: 'Pays 1:1',
  },
  {
    id: '2',
    label: '2×',
    short: '2',
    isBonus: false,
    count: 13,
    baseNumberValue: 2,
    color: '#fbbf24',
    accent: '#d97706',
    textColor: '#1f1203',
    payoutText: 'Pays 2:1',
  },
  {
    id: '5',
    label: '5×',
    short: '5',
    isBonus: false,
    count: 7,
    baseNumberValue: 5,
    color: '#f43f5e',
    accent: '#be123c',
    textColor: '#ffffff',
    payoutText: 'Pays 5:1',
  },
  {
    id: '10',
    label: '10×',
    short: '10',
    isBonus: false,
    count: 4,
    baseNumberValue: 10,
    color: '#a855f7',
    accent: '#7e22ce',
    textColor: '#ffffff',
    payoutText: 'Pays 10:1',
  },
  {
    id: 'coin-flip',
    label: 'Coin Flip',
    short: 'CF',
    isBonus: true,
    count: 4,
    color: '#2563eb',
    accent: '#ef4444',
    textColor: '#ffffff',
    payoutText: '5×–100×',
  },
  {
    id: 'cash-hunt',
    label: 'Cash Hunt',
    short: 'CH',
    isBonus: true,
    count: 2,
    color: '#10b981',
    accent: '#047857',
    textColor: '#031711',
    payoutText: '10×–500×',
  },
  {
    id: 'pachinko',
    label: 'Pachinko',
    short: 'PK',
    isBonus: true,
    count: 2,
    color: '#ec4899',
    accent: '#be185d',
    textColor: '#ffffff',
    payoutText: '10×–500×+',
  },
  {
    id: 'crazy-wheel',
    label: 'Crazy Mega',
    short: 'CW',
    isBonus: true,
    count: 1,
    color: '#dc2626',
    accent: '#facc15',
    textColor: '#fef08a',
    payoutText: 'Up to 2,500×',
  },
]

const SPOT_BY_ID: Record<SpotId, SpotSpec> = Object.fromEntries(
  SPOTS.map((s) => [s.id, s]),
) as Record<SpotId, SpotSpec>

const BONUS_SPOTS: readonly BonusSpotId[] = ['coin-flip', 'cash-hunt', 'pachinko', 'crazy-wheel']

// Exact 54-segment studio wheel sequence:
// 1× (21), 2× (13), 5× (7), 10× (4), Coin Flip (4), Cash Hunt (2), Pachinko (2), Crazy Mega Wheel (1) = 54
const WHEEL_SEGMENTS: readonly SpotId[] = [
  'crazy-wheel', '1', '2', '1', '5', '1',
  'coin-flip', '2', '1', '10', '1', '2',
  'pachinko', '5', '1', '2', '1', '5',
  'coin-flip', '1', '2', '1', '10', '1',
  'cash-hunt', '2', '1', '5', '1', '2',
  'coin-flip', '5', '1', '2', '1', '2',
  'pachinko', '1', '10', '1', '2', '1',
  'coin-flip', '2', '1', '5', '1', '2',
  'cash-hunt', '5', '1', '10', '1', '2',
]

const TOP_SLOT_MULTIPLIER_POOL = [
  2, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5, 7, 7, 10, 10, 15, 20, 25,
] as const

const COIN_FLIP_POOL = [5, 7, 8, 10, 12, 15, 20, 25, 35, 50, 75, 100] as const
const CASH_HUNT_BASE_VALUES = [10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 250, 500] as const
const CASH_HUNT_ICONS = ['★', '🎩', '🌵', '👑', '💎', '🎯', '🚀', '🎁', '⚡', '🏆', '🍀', '🔥'] as const
const PACHINKO_INITIAL_SLOTS: ReadonlyArray<{ label: string; value: number | 'DOUBLE' }> = [
  { label: '10×', value: 10 },
  { label: '25×', value: 25 },
  { label: 'DOUBLE', value: 'DOUBLE' },
  { label: '50×', value: 50 },
  { label: '150×', value: 150 },
  { label: '500×', value: 500 },
  { label: 'DOUBLE', value: 'DOUBLE' },
  { label: '20×', value: 20 },
]

// 64-segment Crazy Mega Wheel builder
function buildMegaWheelWedges(): MegaWheelWedge[] {
  const palette: Record<number, string> = {
    15: '#0ea5e9',
    20: '#10b981',
    25: '#f59e0b',
    30: '#8b5cf6',
    40: '#ec4899',
    50: '#f97316',
    100: '#ef4444',
    200: '#eab308',
  }
  const counts: Array<{ kind: 'mult' | 'double' | 'triple'; value: number; count: number }> = [
    { kind: 'mult', value: 15, count: 16 },
    { kind: 'mult', value: 20, count: 14 },
    { kind: 'mult', value: 25, count: 10 },
    { kind: 'mult', value: 30, count: 7 },
    { kind: 'mult', value: 40, count: 5 },
    { kind: 'mult', value: 50, count: 4 },
    { kind: 'mult', value: 100, count: 2 },
    { kind: 'mult', value: 200, count: 1 },
  ]
  const numericPool: MegaWheelWedge[] = []
  for (const c of counts) {
    for (let i = 0; i < c.count; i += 1) {
      numericPool.push({
        label: `${c.value}×`,
        kind: 'mult',
        value: c.value,
        color: palette[c.value] ?? '#38bdf8',
      })
    }
  }
  // Interleave deterministically and insert 4 DOUBLE + 1 TRIPLE wedges evenly
  const out: MegaWheelWedge[] = []
  let numCursor = 0
  const stride = [0, 3, 1, 5, 2, 4, 6, 7]
  const orderedNums: MegaWheelWedge[] = []
  const buckets = new Map<number, MegaWheelWedge[]>()
  for (const w of numericPool) {
    const arr = buckets.get(w.value) ?? []
    arr.push(w)
    buckets.set(w.value, arr)
  }
  const keys = [15, 20, 25, 30, 40, 50, 100, 200]
  while (orderedNums.length < numericPool.length) {
    for (const idx of stride) {
      const k = keys[idx]
      const b = buckets.get(k)
      if (b && b.length > 0) {
        orderedNums.push(b.pop()!)
      }
    }
  }

  const specialPositions: Record<number, MegaWheelWedge> = {
    0: { label: 'DOUBLE', kind: 'double', value: 2, color: '#fde047' },
    16: { label: 'DOUBLE', kind: 'double', value: 2, color: '#fde047' },
    24: { label: 'TRIPLE', kind: 'triple', value: 3, color: '#f43f5e' },
    32: { label: 'DOUBLE', kind: 'double', value: 2, color: '#fde047' },
    48: { label: 'DOUBLE', kind: 'double', value: 2, color: '#fde047' },
  }

  for (let i = 0; i < 64; i += 1) {
    if (specialPositions[i]) {
      out.push(specialPositions[i])
    } else {
      out.push(orderedNums[numCursor % orderedNums.length])
      numCursor += 1
    }
  }
  return out
}

const MEGA_WHEEL_BASE_WEDGES = buildMegaWheelWedges()

interface AdaptiveChipSpec {
  value: number
  label: string
  bg: string
  edge: string
  text: string
}

function getAdaptiveChips(balance: number): AdaptiveChipSpec[] {
  if (balance >= 1_000_000) {
    return [
      { value: 100, label: '100', bg: '#1e293b', edge: '#facc15', text: '#fde68a' },
      { value: 1_000, label: '1K', bg: '#6d28d9', edge: '#d8b4fe', text: '#f5f3ff' },
      { value: 10_000, label: '10K', bg: '#be123c', edge: '#fda4af', text: '#fff1f2' },
      { value: 50_000, label: '50K', bg: '#047857', edge: '#6ee7b7', text: '#ecfdf5' },
      { value: 100_000, label: '100K', bg: '#b45309', edge: '#fde047', text: '#fef9c3' },
    ]
  }
  if (balance >= 50_000) {
    return [
      { value: 25, label: '25', bg: '#0c8a4b', edge: '#6ee7b7', text: '#ecfdf5' },
      { value: 100, label: '100', bg: '#1e293b', edge: '#facc15', text: '#fde68a' },
      { value: 500, label: '500', bg: '#6b21a8', edge: '#d8b4fe', text: '#faf5ff' },
      { value: 1_000, label: '1K', bg: '#be123c', edge: '#fda4af', text: '#fff1f2' },
      { value: 5_000, label: '5K', bg: '#b45309', edge: '#fde047', text: '#fef9c3' },
    ]
  }
  if (balance >= 5_000) {
    return [
      { value: 5, label: '5', bg: '#c81e3a', edge: '#fda4af', text: '#fff5f7' },
      { value: 25, label: '25', bg: '#0c8a4b', edge: '#6ee7b7', text: '#ecfdf5' },
      { value: 100, label: '100', bg: '#1e293b', edge: '#facc15', text: '#fde68a' },
      { value: 500, label: '500', bg: '#6b21a8', edge: '#d8b4fe', text: '#faf5ff' },
      { value: 1_000, label: '1K', bg: '#b45309', edge: '#fde047', text: '#fef9c3' },
    ]
  }
  return [
    { value: 1, label: '1', bg: '#e2e8f0', edge: '#475569', text: '#0f172a' },
    { value: 5, label: '5', bg: '#c81e3a', edge: '#fda4af', text: '#fff5f7' },
    { value: 25, label: '25', bg: '#0c8a4b', edge: '#6ee7b7', text: '#ecfdf5' },
    { value: 100, label: '100', bg: '#1e293b', edge: '#facc15', text: '#fde68a' },
    { value: 500, label: '500', bg: '#6b21a8', edge: '#d8b4fe', text: '#faf5ff' },
  ]
}

function compactChipLabel(amount: number): string {
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(1)}M`
  if (amount >= 1_000) return `${(amount / 1_000).toFixed(amount % 1000 === 0 ? 0 : 1)}K`
  return String(Math.round(amount))
}

function easeOutQuintSpring(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  // Smooth spring deceleration with tiny studio peg-settle bounce near t=1
  const base = 1 - Math.pow(1 - clamped, 4.2)
  const settle = clamped > 0.88 ? Math.sin(((clamped - 0.88) / 0.12) * Math.PI) * 0.0028 : 0
  return base + settle
}

function drawMainShowdownWheel(
  canvas: HTMLCanvasElement,
  rotation: number,
  flapperAngle: number,
  ledPhase: number,
  boostedSpot: SpotId | null,
  centerText: string,
  centerSubtext: string,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const cssSize = canvas.clientWidth || 360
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
  const outerR = cssSize * 0.475
  const wheelR = cssSize * 0.432
  const hubR = cssSize * 0.145
  const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length

  // Outer Crimson-Gold Studio Rim
  const rimGrad = ctx.createRadialGradient(cx, cy, wheelR, cx, cy, outerR)
  rimGrad.addColorStop(0, '#78350f')
  rimGrad.addColorStop(0.45, '#f59e0b')
  rimGrad.addColorStop(0.75, '#7c2d12')
  rimGrad.addColorStop(1, '#450a0a')
  ctx.beginPath()
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2)
  ctx.fillStyle = rimGrad
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#fde68a'
  ctx.stroke()

  // Theater Chasing LED Bulbs around outer bezel (27 bulbs)
  const bulbCount = 27
  const bulbOrbit = (outerR + wheelR) * 0.505
  for (let b = 0; b < bulbCount; b += 1) {
    const a = (b / bulbCount) * Math.PI * 2 - Math.PI / 2
    const bx = cx + Math.cos(a) * bulbOrbit
    const by = cy + Math.sin(a) * bulbOrbit
    const lit = (b + ledPhase) % 3 === 0
    ctx.beginPath()
    ctx.arc(bx, by, lit ? 3.2 : 2.3, 0, Math.PI * 2)
    ctx.fillStyle = lit ? '#fef08a' : 'rgba(254, 215, 170, 0.35)'
    ctx.fill()
  }

  // Draw all 54 Wheel Segments
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const spotId = WHEEL_SEGMENTS[i]
    const spec = SPOT_BY_ID[spotId]
    const startA = -Math.PI / 2 + rotation + i * sliceAngle - sliceAngle / 2
    const endA = startA + sliceAngle
    const midA = (startA + endA) / 2

    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, wheelR, startA, endA)
    ctx.closePath()

    const isBoosted = boostedSpot === spotId
    const segGrad = ctx.createRadialGradient(cx, cy, hubR, cx, cy, wheelR)
    if (spotId === 'crazy-wheel') {
      segGrad.addColorStop(0, '#991b1b')
      segGrad.addColorStop(0.55, '#dc2626')
      segGrad.addColorStop(1, '#facc15')
    } else if (isBoosted) {
      segGrad.addColorStop(0, spec.accent)
      segGrad.addColorStop(0.7, spec.color)
      segGrad.addColorStop(1, '#fef08a')
    } else {
      segGrad.addColorStop(0, spec.accent)
      segGrad.addColorStop(1, spec.color)
    }
    ctx.fillStyle = segGrad
    ctx.fill()
    ctx.lineWidth = isBoosted ? 1.4 : 0.75
    ctx.strokeStyle = isBoosted ? '#fef08a' : 'rgba(10, 14, 24, 0.65)'
    ctx.stroke()

    // Segment Radial Label
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(midA)
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = spec.textColor
    const fontSize = Math.max(8, Math.round(cssSize * (spec.isBonus ? 0.024 : 0.029)))
    ctx.font = `900 ${fontSize}px ui-sans-serif, system-ui, sans-serif`
    ctx.fillText(spec.short, wheelR - 11, 0)
    ctx.restore()
  }

  // Brass Divider Pegs on Rim Edge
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

  // Inner Gold Studio Hub
  const hubGrad = ctx.createRadialGradient(cx - 8, cy - 8, 4, cx, cy, hubR)
  hubGrad.addColorStop(0, '#1e293b')
  hubGrad.addColorStop(0.75, '#090f1a')
  hubGrad.addColorStop(1, '#020617')
  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.fillStyle = hubGrad
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = '#f59e0b'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fef08a'
  ctx.font = `900 ${Math.max(11, Math.round(cssSize * 0.044))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(centerText, cx, cy - 6)
  ctx.fillStyle = '#94a3b8'
  ctx.font = `800 ${Math.max(8, Math.round(cssSize * 0.023))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(centerSubtext, cx, cy + 12)

  // 12-o'clock Brass Studio Flapper Pointer (deflects dynamically as pegs sweep by!)
  ctx.save()
  ctx.translate(cx, cy - outerR + 3)
  ctx.rotate(flapperAngle)
  ctx.beginPath()
  ctx.moveTo(-10, -4)
  ctx.lineTo(10, -4)
  ctx.lineTo(0, 24)
  ctx.closePath()
  const ptrGrad = ctx.createLinearGradient(0, -4, 0, 24)
  ptrGrad.addColorStop(0, '#fef08a')
  ptrGrad.addColorStop(0.5, '#f59e0b')
  ptrGrad.addColorStop(1, '#b45309')
  ctx.fillStyle = ptrGrad
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2)
  ctx.fillStyle = '#fef9c3'
  ctx.fill()
  ctx.restore()

  ctx.restore()
}

function drawCrazyMegaWheel(
  canvas: HTMLCanvasElement,
  rotation: number,
  wedges: readonly MegaWheelWedge[],
  scaleFactor: number,
  chosenFlapper: FlapperColor,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const cssSize = canvas.clientWidth || 300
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
  const wheelR = cssSize * 0.44
  const hubR = cssSize * 0.14
  const sliceAngle = (Math.PI * 2) / wedges.length

  // Outer Neon Glow Rim
  ctx.beginPath()
  ctx.arc(cx, cy, wheelR + 8, 0, Math.PI * 2)
  ctx.fillStyle = '#1e1033'
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = '#facc15'
  ctx.stroke()

  for (let i = 0; i < wedges.length; i += 1) {
    const w = wedges[i]
    const startA = -Math.PI / 2 + rotation + i * sliceAngle - sliceAngle / 2
    const endA = startA + sliceAngle
    const midA = (startA + endA) / 2

    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, wheelR, startA, endA)
    ctx.closePath()
    ctx.fillStyle = w.color
    ctx.fill()
    ctx.lineWidth = 0.65
    ctx.strokeStyle = 'rgba(10,12,24,0.72)'
    ctx.stroke()

    const displayLabel =
      w.kind === 'mult'
        ? `${Math.min(2500, Math.round(w.value * scaleFactor))}×`
        : w.kind === 'double'
          ? '2×'
          : '3×'

    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(midA)
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = w.kind === 'double' ? '#1e1b4b' : '#ffffff'
    ctx.font = `900 ${Math.max(7, Math.round(cssSize * 0.025))}px ui-sans-serif, system-ui, sans-serif`
    ctx.fillText(displayLabel, wheelR - 7, 0)
    ctx.restore()
  }

  // Hub
  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.fillStyle = '#09071a'
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = '#fde047'
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fde047'
  ctx.font = '900 11px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('MEGA', cx, cy - 5)
  ctx.fillStyle = '#f472b6'
  ctx.font = '800 9px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('64 SEG', cx, cy + 8)

  // 3 Colored Flappers at -2 wedges (Green), 0 (Blue), +2 wedges (Yellow)
  const flappers: Array<{ id: FlapperColor; angle: number; fill: string }> = [
    { id: 'green', angle: -2 * sliceAngle, fill: '#22c55e' },
    { id: 'blue', angle: 0, fill: '#38bdf8' },
    { id: 'yellow', angle: 2 * sliceAngle, fill: '#facc15' },
  ]

  for (const f of flappers) {
    const selected = f.id === chosenFlapper
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(f.angle)
    ctx.translate(0, -wheelR - 6)
    ctx.beginPath()
    ctx.moveTo(selected ? -9 : -7, -4)
    ctx.lineTo(selected ? 9 : 7, -4)
    ctx.lineTo(0, selected ? 20 : 15)
    ctx.closePath()
    ctx.fillStyle = f.fill
    ctx.fill()
    ctx.lineWidth = selected ? 2.2 : 1.1
    ctx.strokeStyle = selected ? '#ffffff' : 'rgba(255,255,255,0.55)'
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
}

interface NeonPachinkoWallCanvasProps {
  puckPath: number[]
  currentRow: number
  stage: PachinkoBonusState['stage']
  landedSlot: number | null
  dropNumber: number
  reducedMotion: boolean
}

function NeonPachinkoWallCanvas({
  puckPath,
  currentRow,
  stage,
  landedSlot,
  dropNumber,
  reducedMotion,
}: NeonPachinkoWallCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animStateRef = useRef({
    fromX: 160,
    fromY: 12,
    toX: 160,
    toY: 12,
    curX: 160,
    curY: 12,
    hopStart: 0,
    lastRow: -1,
    lastDrop: -1,
    trail: [] as Array<{ x: number; y: number }>,
    ripples: [] as Array<{ x: number; y: number; born: number; color: string }>,
    pegGlow: new Map<string, number>(),
  })

  useEffect(() => {
    const curPos = puckPath[Math.min(currentRow, puckPath.length - 1)] ?? 4
    const targetX = (curPos / 8) * 320
    const targetY = 12 + currentRow * 22
    const st = animStateRef.current
    const now = performance.now()

    if (st.lastDrop !== dropNumber || currentRow <= 0 || st.lastRow < 0) {
      st.fromX = targetX
      st.fromY = targetY
      st.toX = targetX
      st.toY = targetY
      st.curX = targetX
      st.curY = targetY
      st.hopStart = now
      st.trail = [{ x: targetX, y: targetY }]
      st.ripples = []
      st.pegGlow.clear()
    } else if (st.lastRow !== currentRow || st.toX !== targetX || st.toY !== targetY) {
      st.fromX = st.curX
      st.fromY = st.curY
      st.toX = targetX
      st.toY = targetY
      st.hopStart = now

      // Emit shockwave rings on nearest struck pegs along this hop
      const hitRow = Math.min(5, Math.max(0, currentRow - 1))
      const pegCount = hitRow % 2 === 0 ? 8 : 7
      const py = 24 + hitRow * 24
      const offsetX = hitRow % 2 === 0 ? 20 : 40
      let bestDist = Infinity
      let bestKey = ''
      let bestPx = targetX
      for (let p = 0; p < pegCount; p += 1) {
        const px = offsetX + p * 40
        const d = Math.hypot(px - (st.fromX + targetX) * 0.5, py - (st.fromY + targetY) * 0.5)
        if (d < bestDist) {
          bestDist = d
          bestKey = `${hitRow}-${p}`
          bestPx = px
        }
      }
      if (bestKey) {
        st.pegGlow.set(bestKey, now)
        st.ripples.push({
          x: bestPx,
          y: py,
          born: now,
          color: hitRow % 2 === 0 ? '#22d3ee' : '#f472b6',
        })
        if (st.ripples.length > 14) {
          st.ripples.splice(0, st.ripples.length - 14)
        }
      }
    }

    st.lastRow = currentRow
    st.lastDrop = dropNumber
  }, [puckPath, currentRow, dropNumber])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId: number | null = null
    let cssW = 320
    let cssH = 176

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect()
      cssW = rect.width > 8 ? rect.width : 320
      cssH = rect.height > 8 ? rect.height : 176
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const bw = Math.max(1, Math.round(cssW * dpr))
      const bh = Math.max(1, Math.round(cssH * dpr))
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const draw = (now: number) => {
      const st = animStateRef.current
      const sx = cssW / 320
      const sy = cssH / 180

      ctx.save()
      ctx.clearRect(0, 0, cssW, cssH)
      ctx.scale(sx, sy)

      // Deep neon synthwave pegboard backdrop
      const bgGrad = ctx.createLinearGradient(0, 0, 0, 180)
      bgGrad.addColorStop(0, '#180729')
      bgGrad.addColorStop(0.55, '#10041c')
      bgGrad.addColorStop(1, '#1d072b')
      ctx.fillStyle = bgGrad
      ctx.fillRect(0, 0, 320, 180)

      // Subtle vertical column guide rails matching the 8 bottom slots
      for (let col = 0; col <= 8; col += 1) {
        const gx = col * 40
        ctx.strokeStyle = col === 0 || col === 8 ? 'rgba(244, 114, 182, 0.25)' : 'rgba(168, 85, 247, 0.1)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(gx, 4)
        ctx.lineTo(gx, 178)
        ctx.stroke()
      }

      // Compute physics-arc puck position
      const hopDur = reducedMotion ? 1 : 210
      const rawT = Math.min(1, Math.max(0, (now - st.hopStart) / hopDur))
      const easeX = 1 - Math.pow(1 - rawT, 2.4)
      const easeY = rawT * rawT * (3 - 2 * rawT)
      const arcLift = reducedMotion ? 0 : -Math.sin(rawT * Math.PI) * 8.5
      st.curX = st.fromX + (st.toX - st.fromX) * easeX
      st.curY = st.fromY + (st.toY - st.fromY) * easeY + arcLift

      // Record luminous plasma ribbon trail
      if (!reducedMotion) {
        const last = st.trail[st.trail.length - 1]
        if (!last || Math.hypot(last.x - st.curX, last.y - st.curY) > 1.8) {
          st.trail.push({ x: st.curX, y: st.curY })
          if (st.trail.length > 18) st.trail.shift()
        }
      }

      // Subtle bottom neon cabinet glow aligned under puck / landed slot
      const glowCenterX =
        landedSlot !== null ? landedSlot * 40 + 20 : st.curX
      const bottomColor =
        stage === 'doubling'
          ? 'rgba(232, 121, 249, 0.42)'
          : stage === 'revealed'
            ? 'rgba(250, 204, 21, 0.42)'
            : 'rgba(34, 211, 238, 0.24)'
      const floorGrad = ctx.createRadialGradient(glowCenterX, 180, 4, glowCenterX, 180, 96)
      floorGrad.addColorStop(0, bottomColor)
      floorGrad.addColorStop(0.55, 'rgba(244, 114, 182, 0.14)')
      floorGrad.addColorStop(1, 'rgba(18, 6, 30, 0)')
      ctx.fillStyle = floorGrad
      ctx.fillRect(0, 108, 320, 72)

      // Expanding neon shockwave rings on struck pegs
      for (let i = st.ripples.length - 1; i >= 0; i -= 1) {
        const rp = st.ripples[i]
        const age = (now - rp.born) / 560
        if (age >= 1) {
          st.ripples.splice(i, 1)
          continue
        }
        const inv = 1 - age
        const rad = 5 + age * 26
        ctx.beginPath()
        ctx.arc(rp.x, rp.y, rad, 0, Math.PI * 2)
        ctx.strokeStyle = rp.color === '#22d3ee'
          ? `rgba(34, 211, 238, ${(inv * 0.85).toFixed(3)})`
          : `rgba(244, 114, 182, ${(inv * 0.85).toFixed(3)})`
        ctx.lineWidth = 2.2 * inv + 0.5
        ctx.stroke()

        // Deterministic micro-sparks radiating from impact
        for (let s = 0; s < 5; s += 1) {
          const ang = (s * Math.PI * 2) / 5 + rp.x * 0.05 + age * 1.4
          const dist = 5 + age * 18
          ctx.beginPath()
          ctx.arc(rp.x + Math.cos(ang) * dist, rp.y + Math.sin(ang) * dist, 1.4 * inv, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(254, 240, 138, ${(inv * 0.9).toFixed(3)})`
          ctx.fill()
        }
      }

      // 6 Staggered Neon Magenta / Cyan LED Peg Rows
      for (let row = 0; row < 6; row += 1) {
        const pegCount = row % 2 === 0 ? 8 : 7
        const py = 24 + row * 24
        const offsetX = row % 2 === 0 ? 20 : 40
        for (let p = 0; p < pegCount; p += 1) {
          const px = offsetX + p * 40
          const key = `${row}-${p}`
          const hitBorn = st.pegGlow.get(key)
          const hitEnergy = hitBorn !== undefined ? Math.max(0, 1 - (now - hitBorn) / 620) : 0
          const prox = Math.max(0, 1 - Math.hypot(px - st.curX, py - st.curY) / 34)
          const energy = Math.max(hitEnergy, prox * 0.75)

          const isCyan = (row + p) % 2 === 0
          const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.004 + row * 0.9 + p * 0.7)

          // Outer LED halo
          const haloR = 7.5 + energy * 7
          const halo = ctx.createRadialGradient(px, py, 1, px, py, haloR)
          if (isCyan) {
            halo.addColorStop(0, `rgba(34, 211, 238, ${(0.38 + energy * 0.5 + pulse * 0.12).toFixed(3)})`)
            halo.addColorStop(1, 'rgba(34, 211, 238, 0)')
          } else {
            halo.addColorStop(0, `rgba(244, 114, 182, ${(0.42 + energy * 0.5 + pulse * 0.12).toFixed(3)})`)
            halo.addColorStop(1, 'rgba(244, 114, 182, 0)')
          }
          ctx.fillStyle = halo
          ctx.beginPath()
          ctx.arc(px, py, haloR, 0, Math.PI * 2)
          ctx.fill()

          // Solid glowing peg cap
          ctx.beginPath()
          ctx.arc(px, py, 3.2 + energy * 1.1, 0, Math.PI * 2)
          ctx.fillStyle = energy > 0.45 ? '#fef08a' : isCyan ? '#67e8f9' : '#f472b6'
          ctx.fill()

          // Tiny chrome specular dot
          ctx.beginPath()
          ctx.arc(px - 1, py - 1, 1.05, 0, Math.PI * 2)
          ctx.fillStyle = '#ffffff'
          ctx.fill()
        }
      }

      // Luminous plasma ribbon trail behind puck
      if (st.trail.length > 1) {
        for (let i = 1; i < st.trail.length; i += 1) {
          const frac = i / st.trail.length
          const prev = st.trail[i - 1]
          const curr = st.trail[i]
          ctx.beginPath()
          ctx.moveTo(prev.x, prev.y)
          ctx.lineTo(curr.x, curr.y)
          ctx.strokeStyle =
            i > st.trail.length - 5
              ? `rgba(254, 240, 138, ${(frac * 0.78).toFixed(3)})`
              : `rgba(244, 114, 182, ${(frac * 0.55).toFixed(3)})`
          ctx.lineWidth = Math.max(1.2, frac * 8.5)
          ctx.lineCap = 'round'
          ctx.stroke()
        }
      }

      // Luminous Plasma Puck
      const puckPulse = reducedMotion ? 1 : 0.94 + 0.1 * Math.sin(now * 0.012)
      const auraGrad = ctx.createRadialGradient(st.curX, st.curY, 2, st.curX, st.curY, 19 * puckPulse)
      auraGrad.addColorStop(0, 'rgba(254, 240, 138, 0.85)')
      auraGrad.addColorStop(0.45, 'rgba(244, 114, 182, 0.38)')
      auraGrad.addColorStop(1, 'rgba(244, 114, 182, 0)')
      ctx.fillStyle = auraGrad
      ctx.beginPath()
      ctx.arc(st.curX, st.curY, 19 * puckPulse, 0, Math.PI * 2)
      ctx.fill()

      const coreGrad = ctx.createRadialGradient(st.curX - 2, st.curY - 2, 1, st.curX, st.curY, 7.2)
      coreGrad.addColorStop(0, '#ffffff')
      coreGrad.addColorStop(0.45, '#fef08a')
      coreGrad.addColorStop(1, '#f59e0b')
      ctx.beginPath()
      ctx.arc(st.curX, st.curY, 7, 0, Math.PI * 2)
      ctx.fillStyle = coreGrad
      ctx.fill()
      ctx.lineWidth = 1.6
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()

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
  }, [stage, landedSlot, reducedMotion, currentRow, dropNumber])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Pachinko peg wall"
      className="block h-44 w-full select-none rounded-lg"
    />
  )
}

export function CrazyWheelGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const storeReducedMotion = useWalletStore((s) => s.reducedMotion)
  const osReducedMotion = useReducedMotion()
  const reducedMotion = Boolean(osReducedMotion || storeReducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96.1, oddsMode)

  const adaptiveChips = useMemo(() => getAdaptiveChips(balance), [balance])
  const [selectedChip, setSelectedChip] = useState<number>(() => adaptiveChips[1]?.value ?? 5)

  useEffect(() => {
    if (!adaptiveChips.some((c) => c.value === selectedChip)) {
      setSelectedChip(adaptiveChips[1]?.value ?? adaptiveChips[0].value)
    }
  }, [adaptiveChips, selectedChip])

  const [bets, setBets] = useState<Partial<Record<SpotId, number>>>({})
  const [lastBets, setLastBets] = useState<Partial<Record<SpotId, number>>>({})
  const [phase, setPhase] = useState<GamePhase>('betting')
  const [topSlot, setTopSlot] = useState<TopSlotBoost | null>(null)
  const [topSlotDisplay, setTopSlotDisplay] = useState<{ spot: SpotId; mult: number }>({
    spot: 'crazy-wheel',
    mult: 10,
  })
  const [landedSpot, setLandedSpot] = useState<SpotId | null>(null)
  const [lastPayout, setLastPayout] = useState<number | null>(null)
  const [lastWinMult, setLastWinMult] = useState<number>(0)
  const [statusMessage, setStatusMessage] = useState(
    'Place GC chips on numbers or Bonus Rounds, then spin the 54-segment Showdown Wheel!',
  )
  const [hostMood, setHostMood] = useState<ShowHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>('PLACE YOUR CHIPS — TOP SLOT LIVE!')
  const [hostHypeSeq, setHostHypeSeq] = useState(0)
  const [hostHypeQuip, setHostHypeQuip] = useState<string | null>(null)
  const [hostImgFailed, setHostImgFailed] = useState(false)
  const hostHypeTimerRef = useRef<number | null>(null)
  const [spinHistory, setSpinHistory] = useState<SpinHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [activeBonus, setActiveBonus] = useState<ActiveBonusState | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const rollingPayout = useRollingOdometer(lastPayout ?? 0, turboMode ? 420 : 780, reducedMotion)

  const handleHostHypeTap = useCallback(() => {
    playSound('chip')
    triggerHaptic('tap')
    setHostHypeSeq((prev) => {
      const next = prev + 1
      setHostHypeQuip(SHOWDOWN_HOST_QUIPS[prev % SHOWDOWN_HOST_QUIPS.length])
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

  // Wheel canvas animation refs
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const megaCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const wheelRotRef = useRef<number>(0)
  const flapperAngleRef = useRef<number>(0)
  const ledPhaseRef = useRef<number>(0)
  const mainRafRef = useRef<number | null>(null)
  const megaRafRef = useRef<number | null>(null)
  const megaRotRef = useRef<number>(0)
  const timerIdsRef = useRef<number[]>([])
  const mountedRef = useRef(true)

  // Active round state stored in refs for clean settlement
  const roundContextRef = useRef<{
    bets: Partial<Record<SpotId, number>>
    totalStake: number
    landedIndex: number
    landedSpot: SpotId
    topSlot: TopSlotBoost
    topSlotMatched: boolean
    receipt: ReturnType<typeof nextRoll>
  } | null>(null)

  const clearTimers = useCallback(() => {
    for (const id of timerIdsRef.current) {
      window.clearTimeout(id)
    }
    timerIdsRef.current = []
    if (mainRafRef.current !== null) {
      window.cancelAnimationFrame(mainRafRef.current)
      mainRafRef.current = null
    }
    if (megaRafRef.current !== null) {
      window.cancelAnimationFrame(megaRafRef.current)
      megaRafRef.current = null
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

  // Redraw main wheel whenever static props or viewport width change
  useEffect(() => {
    const redrawMain = () => {
      if (!mainCanvasRef.current) return
      const spec = landedSpot ? SPOT_BY_ID[landedSpot] : null
      drawMainShowdownWheel(
        mainCanvasRef.current,
        wheelRotRef.current,
        flapperAngleRef.current,
        ledPhaseRef.current,
        topSlot?.spot ?? null,
        spec ? spec.short : '54',
        spec ? spec.label.toUpperCase() : 'SHOWDOWN',
      )
    }
    redrawMain()
    if (typeof window === 'undefined') return undefined
    window.addEventListener('resize', redrawMain)
    return () => window.removeEventListener('resize', redrawMain)
  }, [landedSpot, topSlot, phase])

  // Redraw Mega Wheel when modal opens, flapper changes, or viewport resizes
  useEffect(() => {
    if (activeBonus?.kind !== 'crazy-wheel') return undefined
    const redrawMega = () => {
      if (!megaCanvasRef.current) return
      drawCrazyMegaWheel(
        megaCanvasRef.current,
        megaRotRef.current,
        activeBonus.wedges,
        activeBonus.scaleFactor,
        activeBonus.chosenFlapper,
      )
    }
    redrawMega()
    if (typeof window === 'undefined') return undefined
    window.addEventListener('resize', redrawMega)
    return () => window.removeEventListener('resize', redrawMega)
  }, [activeBonus])

  const totalStake = useMemo(
    () => round2(Object.values(bets).reduce<number>((sum, v) => sum + (v ?? 0), 0)),
    [bets],
  )

  const canBet = phase === 'betting' || phase === 'settled'

  const placeChipOnSpot = useCallback(
    (spotId: SpotId) => {
      if (!canBet) return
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
    [balance, bets, canBet, selectedChip],
  )

  const removeSpotBet = useCallback(
    (spotId: SpotId) => {
      if (!canBet) return
      playSound('click')
      setBets((prev) => {
        const next = { ...prev }
        delete next[spotId]
        return next
      })
    },
    [canBet],
  )

  const handleAllBonuses = useCallback(() => {
    if (!canBet) return
    const currentTotal = Object.values(bets).reduce<number>((s, v) => s + (v ?? 0), 0)
    const needed = selectedChip * BONUS_SPOTS.length
    if (currentTotal + needed > balance) {
      playSound('lose')
      setHostCallout('LOWER CHIP SIZE FOR ALL BONUSES!')
      return
    }
    playSound('chip')
    triggerHaptic('tap')
    setBets((prev) => {
      const next = { ...prev }
      for (const b of BONUS_SPOTS) {
        next[b] = round2((next[b] ?? 0) + selectedChip)
      }
      return next
    })
    setHostCallout('ALL 4 BONUS ROUNDS COVERED!')
  }, [balance, bets, canBet, selectedChip])

  const handleClearBets = useCallback(() => {
    if (!canBet) return
    playSound('click')
    setBets({})
  }, [canBet])

  const handleRebet = useCallback(() => {
    if (!canBet || Object.keys(lastBets).length === 0) return
    const needed = Object.values(lastBets).reduce<number>((s, v) => s + (v ?? 0), 0)
    if (needed > balance) {
      playSound('lose')
      setHostCallout('NOT ENOUGH GC TO REBET!')
      return
    }
    playSound('chip')
    setBets({ ...lastBets })
  }, [balance, canBet, lastBets])

  const handleDoubleBets = useCallback(() => {
    if (!canBet || totalStake <= 0) return
    if (totalStake * 2 > balance) {
      playSound('lose')
      setHostCallout('DOUBLE EXCEEDS BALANCE!')
      return
    }
    playSound('chip')
    setBets((prev) => {
      const next: Partial<Record<SpotId, number>> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (v && v > 0) next[k as SpotId] = round2(v * 2)
      }
      return next
    })
  }, [balance, canBet, totalStake])

  const settleRound = useCallback(
    (finalMultiplierOnSpot: number, detailNote: string) => {
      const ctx = roundContextRef.current
      if (!ctx) return
      roundContextRef.current = null

      const spotBet = ctx.bets[ctx.landedSpot] ?? 0
      const spec = SPOT_BY_ID[ctx.landedSpot]
      let payout = 0
      if (spotBet > 0 && finalMultiplierOnSpot > 0) {
        if (spec.isBonus) {
          const boosted = oddsPayoutMultiplier(finalMultiplierOnSpot, 0.961, oddsMode)
          payout = round2(spotBet * boosted)
        } else {
          // Number segment pays N:1 (total return = stake * (N + 1))
          const boostedReturn = oddsPayoutMultiplier(finalMultiplierOnSpot + 1, 0.961, oddsMode)
          payout = round2(spotBet * boostedReturn)
        }
      }

      const net = round2(payout - ctx.totalStake)
      const effectiveMult = ctx.totalStake > 0 ? round2(payout / ctx.totalStake) : 0

      walletStore.getState().creditReturn(payout, GAME_SLUG, {
        spot: ctx.landedSpot,
        topSlotSpot: ctx.topSlot.spot,
        topSlotMult: ctx.topSlot.multiplier,
        topSlotMatched: ctx.topSlotMatched,
        finalSpotMult: finalMultiplierOnSpot,
        multiplier: effectiveMult,
        nonce: ctx.receipt.nonce,
      })

      if (payout > 0) {
        if (effectiveMult >= 15 || finalMultiplierOnSpot >= 15) {
          setCutIn({
            id: `cw-win-${Date.now()}-${ctx.receipt.nonce}`,
            badge: 'SHOWDOWN HIT',
            title: `${finalMultiplierOnSpot.toLocaleString('en-US')}× WIN!`,
            subtitle: `${spec.label.toUpperCase()} · +${formatCredits(payout)}`,
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
            accentHex: '#facc15',
            secondaryHex: '#f43f5e',
          })
        }
        if (effectiveMult >= 8 || finalMultiplierOnSpot >= 25) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          setBigWin({
            amount: payout,
            multiplier: effectiveMult,
            hitContext: `${spec.label.toUpperCase()} · ${finalMultiplierOnSpot.toLocaleString('en-US')}×`,
            hitSubdetail: ctx.topSlotMatched
              ? `Top Slot ${ctx.topSlot.multiplier}× Boost Matched · ${detailNote}`
              : detailNote,
          })
          setHostMood('overdrive')
          setHostCallout(`MONSTER SHOWDOWN! +${formatCredits(payout)}!`)
          confetti({ particleCount: 120, spread: 80, origin: { y: 0.54 } })
        } else {
          playSound('win')
          triggerHaptic('win')
          setHostMood('celebrate')
          setHostCallout(`NICE HIT! ${formatCredits(payout)} PAID!`)
          confetti({ particleCount: 55, spread: 60, origin: { y: 0.58 } })
        }
      } else {
        playSound('lose')
        setHostMood('near-miss')
        setHostCallout(`${spec.label.toUpperCase()} LANDED — TRY AGAIN!`)
      }

      setLastPayout(payout)
      setLastWinMult(effectiveMult)
      setStatusMessage(detailNote)
      setActiveBonus(null)
      setPhase('settled')

      const historyItem: SpinHistoryItem = {
        id: `cw-${Date.now().toString(36)}-${ctx.receipt.nonce}`,
        spot: ctx.landedSpot,
        topSlotMatched: ctx.topSlotMatched,
        topSlotMult: ctx.topSlot.multiplier,
        finalMult: finalMultiplierOnSpot,
        wonGc: payout,
      }
      setSpinHistory((prev) => [historyItem, ...prev].slice(0, 14))

      const betResult: BetResult = {
        id: historyItem.id,
        game: GAME_SLUG,
        stake: ctx.totalStake,
        payout,
        net,
        multiplier: effectiveMult,
        won: payout > 0,
        nonce: ctx.receipt.nonce,
        roll: ctx.receipt.roll,
        fairness: ctx.receipt,
        createdAt: Date.now(),
        meta: {
          spot: spec.label,
          topSlot: `${SPOT_BY_ID[ctx.topSlot.spot].label} ${ctx.topSlot.multiplier}×`,
          finalMult: finalMultiplierOnSpot,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 14))
    },
    [oddsMode],
  )

  const launchBonusMiniGame = useCallback(
    (bonusSpot: BonusSpotId, topBoost: number) => {
      playSound('slotBonusIntro')
      triggerHaptic('teasePulse')
      setPhase('bonus')
      setHostMood('attack')
      const bonusSpec = SPOT_BY_ID[bonusSpot]
      setCutIn({
        id: `cw-bonus-${Date.now()}-${bonusSpot}`,
        badge: 'BONUS ROUND',
        title: `${bonusSpec.label.toUpperCase()}!`,
        subtitle: topBoost > 1 ? `TOP SLOT ${topBoost}× BOOST LOCKED!` : bonusSpec.payoutText,
        mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
        accentHex: '#facc15',
        secondaryHex: bonusSpec.color,
      })

      if (bonusSpot === 'coin-flip') {
        const redBase = COIN_FLIP_POOL[nextInt('crazy-wheel:cf:red', COIN_FLIP_POOL.length)]
        let blueBase = COIN_FLIP_POOL[nextInt('crazy-wheel:cf:blue', COIN_FLIP_POOL.length)]
        if (blueBase === redBase) {
          blueBase = COIN_FLIP_POOL[(COIN_FLIP_POOL.indexOf(redBase) + 3) % COIN_FLIP_POOL.length]
        }
        const redMult = Math.min(2500, redBase * topBoost)
        const blueMult = Math.min(2500, blueBase * topBoost)
        const winningSide = nextInt('crazy-wheel:cf:side', 2) === 0 ? 'red' : 'blue'
        setHostCallout(`COIN FLIP! RED ${redMult}× vs BLUE ${blueMult}×!`)
        setActiveBonus({
          kind: 'coin-flip',
          redMult,
          blueMult,
          winningSide,
          stage: 'ready',
          topBoost,
        })
        return
      }

      if (bonusSpot === 'cash-hunt') {
        const scaled = CASH_HUNT_BASE_VALUES.map((v) => Math.min(2500, v * topBoost))
        const shuffledValues = shuffle('crazy-wheel:cashhunt:vals', scaled)
        const shuffledIcons = shuffle('crazy-wheel:cashhunt:icons', CASH_HUNT_ICONS)
        setHostCallout('CASH HUNT! SCRAMBLING TARGETS — LOCK & FIRE!')
        setActiveBonus({
          kind: 'cash-hunt',
          previewValues: scaled,
          values: shuffledValues,
          icons: shuffledIcons,
          stage: 'preview',
          pickedIndex: null,
          topBoost,
        })
        scheduleTimeout(() => {
          playSound('slotMystery')
          setActiveBonus((prev) =>
            prev?.kind === 'cash-hunt' ? { ...prev, stage: 'pick' } : prev,
          )
        }, turboMode ? 450 : 1150)
        return
      }

      if (bonusSpot === 'pachinko') {
        const scaledSlots = PACHINKO_INITIAL_SLOTS.map((slot) =>
          slot.value === 'DOUBLE'
            ? { label: 'DOUBLE', value: 'DOUBLE' as const }
            : {
                label: `${Math.min(2500, slot.value * topBoost)}×`,
                value: Math.min(2500, slot.value * topBoost),
              },
        )
        setHostCallout('PACHINKO! WATCH THE PUCK BOUNCE FOR DOUBLE!')
        setActiveBonus({
          kind: 'pachinko',
          slots: scaledSlots,
          dropNumber: 1,
          puckPath: [3.5],
          currentRow: 0,
          landedSlot: null,
          stage: 'ready',
          finalMult: null,
          topBoost,
        })
        return
      }

      // Crazy Mega Wheel (64-segment wheel + 3 flappers)
      megaRotRef.current = 0
      setHostCallout('CRAZY MEGA WHEEL! PICK GREEN, BLUE, OR YELLOW FLAPPER!')
      setActiveBonus({
        kind: 'crazy-wheel',
        wedges: MEGA_WHEEL_BASE_WEDGES,
        chosenFlapper: 'blue',
        stage: 'pick-flapper',
        spinCount: 0,
        scaleFactor: topBoost,
        targetCenterIndex: 0,
        finalMult: null,
        lastHitLabel: null,
        topBoost,
      })
    },
    [scheduleTimeout, turboMode],
  )

  const handleSpinWheel = useCallback(() => {
    if (!canBet || totalStake <= 0) return
    if (totalStake > walletStore.getState().balance) {
      playSound('lose')
      setHostCallout('INSUFFICIENT PRACTICE GC!')
      return
    }
    if (!walletStore.getState().placeStake(totalStake, GAME_SLUG)) {
      playSound('lose')
      return
    }

    clearTimers()
    setBigWin(null)
    setActiveBonus(null)
    setLastPayout(null)
    setLastWinMult(0)
    setLastBets({ ...bets })
    setPhase('top-slot')
    setHostMood('attack')
    setHostCallout('SPINNING THE TOP SLOT MULTIPLIER...')
    setStatusMessage('Top Slot rolling segment & multiplier booster...')
    playSound('spin')
    triggerHaptic('spinKick')

    // Deterministic rolls for Top Slot + 54-segment wheel stop
    const receipt = nextRoll('crazy-wheel:main')
    const landedIndex = Math.min(
      WHEEL_SEGMENTS.length - 1,
      Math.floor(receipt.roll * WHEEL_SEGMENTS.length),
    )
    const targetSpot = WHEEL_SEGMENTS[landedIndex]

    const topSpotIdx = nextInt('crazy-wheel:top-slot-spot', SPOTS.length)
    const topMultIdx = nextInt('crazy-wheel:top-slot-mult', TOP_SLOT_MULTIPLIER_POOL.length)
    const lockedTopSlot: TopSlotBoost = {
      spot: SPOTS[topSpotIdx].id,
      multiplier: TOP_SLOT_MULTIPLIER_POOL[topMultIdx],
    }
    const topSlotMatched = lockedTopSlot.spot === targetSpot

    roundContextRef.current = {
      bets: { ...bets },
      totalStake,
      landedIndex,
      landedSpot: targetSpot,
      topSlot: lockedTopSlot,
      topSlotMatched,
      receipt,
    }

    // Phase 1: Top Slot reel flickers briefly, then locks in
    const topSlotTicks = turboMode ? 5 : 10
    const tickInterval = turboMode ? 45 : 70
    for (let t = 0; t < topSlotTicks; t += 1) {
      scheduleTimeout(() => {
        const previewSpot = SPOTS[(topSpotIdx + t + 3) % SPOTS.length].id
        const previewMult = TOP_SLOT_MULTIPLIER_POOL[(topMultIdx + t * 3) % TOP_SLOT_MULTIPLIER_POOL.length]
        setTopSlotDisplay({ spot: previewSpot, mult: previewMult })
        playSound('tick', { rate: 1 + t * 0.04, volumeScale: 0.55 })
      }, t * tickInterval)
    }

    const launchWheelAtMs = topSlotTicks * tickInterval + (turboMode ? 60 : 140)
    scheduleTimeout(() => {
      setTopSlot(lockedTopSlot)
      setTopSlotDisplay({ spot: lockedTopSlot.spot, mult: lockedTopSlot.multiplier })
      setPhase('spinning')
      setHostMood('tease')
      const boostSpec = SPOT_BY_ID[lockedTopSlot.spot]
      if (boostSpec.isBonus || lockedTopSlot.multiplier >= 10) {
        triggerHaptic('teasePulse')
      }
      setHostCallout(`TOP SLOT LOCKED: ${boostSpec.label.toUpperCase()} ×${lockedTopSlot.multiplier}!`)
      setStatusMessage(
        `Top Slot locked ${boostSpec.label} ×${lockedTopSlot.multiplier}! Wheel spinning...`,
      )
      playSound('slotStop')

      // Phase 2: 60fps Canvas Spring-Deceleration Spin to exact target index
      const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length
      const startRot = wheelRotRef.current
      const jitterUnit = nextInt('crazy-wheel:jitter', 100) / 100 - 0.5 // [-0.5, 0.5)
      const jitterAngle = jitterUnit * sliceAngle * 0.45
      const fullSpins = turboMode ? 3 : 6
      const desiredMod = ((-landedIndex * sliceAngle + jitterAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
      const currentMod = ((startRot % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
      let delta = desiredMod - currentMod
      if (delta <= 0) delta += Math.PI * 2
      const targetRot = startRot + fullSpins * Math.PI * 2 + delta

      const durationMs = turboMode ? 1400 : 3900
      const startTime = performance.now()
      let lastPegBucket = Math.floor((startRot + sliceAngle / 2) / sliceAngle)
      let finalFlapHapticFired = false

      const step = (now: number) => {
        if (!mountedRef.current) return
        const elapsed = now - startTime
        const t = Math.min(1, elapsed / durationMs)
        const eased = easeOutQuintSpring(t)
        const rot = startRot + (targetRot - startRot) * eased
        wheelRotRef.current = rot

        if (!finalFlapHapticFired && t >= 0.78) {
          finalFlapHapticFired = true
          triggerHaptic('teasePulse')
        }

        const pegBucket = Math.floor((rot + sliceAngle / 2) / sliceAngle)
        if (pegBucket !== lastPegBucket) {
          lastPegBucket = pegBucket
          flapperAngleRef.current = -0.34 * (1 - t * 0.55)
          ledPhaseRef.current = (ledPhaseRef.current + 1) % 3
          playSound('tick', { rate: 0.92 + (1 - t) * 0.45, volumeScale: 0.45 })
        } else {
          flapperAngleRef.current *= 0.82
        }

        if (mainCanvasRef.current) {
          drawMainShowdownWheel(
            mainCanvasRef.current,
            rot,
            flapperAngleRef.current,
            ledPhaseRef.current,
            lockedTopSlot.spot,
            t < 1 ? 'LIVE' : SPOT_BY_ID[targetSpot].short,
            t < 1 ? 'SPINNING' : SPOT_BY_ID[targetSpot].label.toUpperCase(),
          )
        }

        if (t < 1) {
          mainRafRef.current = window.requestAnimationFrame(step)
        } else {
          mainRafRef.current = null
          flapperAngleRef.current = 0
          setLandedSpot(targetSpot)
          playSound('wheelLand')

          const spotSpec = SPOT_BY_ID[targetSpot]
          const topBoost = topSlotMatched ? lockedTopSlot.multiplier : 1
          const betOnLanded = bets[targetSpot] ?? 0

          if (spotSpec.isBonus) {
            if (betOnLanded > 0) {
              setStatusMessage(
                `BONUS TRIGGERED: ${spotSpec.label}${topSlotMatched ? ` (Top Slot ${topBoost}× BOOST!)` : ''}!`,
              )
              scheduleTimeout(() => {
                launchBonusMiniGame(targetSpot as BonusSpotId, topBoost)
              }, turboMode ? 220 : 520)
            } else {
              // Spectator miss (did not bet on this bonus spot)
              settleRound(
                0,
                `Wheel hit ${spotSpec.label} Bonus! Place chips on Bonus spots to play interactive rounds.`,
              )
            }
          } else {
            const finalNumMult = (spotSpec.baseNumberValue ?? 1) * topBoost
            settleRound(
              finalNumMult,
              topSlotMatched
                ? `TOP SLOT MATCH! ${spotSpec.label} boosted ×${topBoost} → ${finalNumMult}:1!`
                : `Wheel landed on ${spotSpec.label} (${spotSpec.payoutText}).`,
            )
          }
        }
      }

      mainRafRef.current = window.requestAnimationFrame(step)
    }, launchWheelAtMs)
  }, [bets, canBet, clearTimers, launchBonusMiniGame, scheduleTimeout, settleRound, totalStake, turboMode])

  // --- INTERACTIVE BONUS HANDLERS ---

  // 1. Coin Flip trigger
  const handleTriggerCoinFlip = useCallback(() => {
    if (activeBonus?.kind !== 'coin-flip' || activeBonus.stage !== 'ready') return
    playSound('flip')
    triggerHaptic('spinKick')
    setHostMood('attack')
    setActiveBonus({ ...activeBonus, stage: 'flipping' })
    const winMult =
      activeBonus.winningSide === 'red' ? activeBonus.redMult : activeBonus.blueMult
    scheduleTimeout(() => {
      playSound('slotCoinShower')
      setActiveBonus((prev) =>
        prev?.kind === 'coin-flip' ? { ...prev, stage: 'revealed' } : prev,
      )
      scheduleTimeout(() => {
        settleRound(
          winMult,
          `COIN FLIP landed ${activeBonus.winningSide.toUpperCase()} for ${winMult}×!`,
        )
      }, turboMode ? 650 : 1200)
    }, turboMode ? 550 : 1150)
  }, [activeBonus, scheduleTimeout, settleRound, turboMode])

  // 2. Cash Hunt target selection
  const handlePickCashHuntTarget = useCallback(
    (idx: number) => {
      if (activeBonus?.kind !== 'cash-hunt' || activeBonus.stage !== 'pick') return
      playSound('slotDuelShot')
      triggerHaptic('spinKick')
      setHostMood('attack')
      const wonMult = activeBonus.values[idx] ?? 10
      setActiveBonus({ ...activeBonus, stage: 'revealed', pickedIndex: idx })
      scheduleTimeout(() => {
        settleRound(wonMult, `CASH HUNT bullseye! Target #${idx + 1} revealed ${wonMult}×!`)
      }, turboMode ? 900 : 1650)
    },
    [activeBonus, scheduleTimeout, settleRound, turboMode],
  )

  // 3. Pachinko puck drop (supports automatic DOUBLE re-drop!)
  const runPachinkoDrop = useCallback(
    (
      slots: Array<{ label: string; value: number | 'DOUBLE' }>,
      dropNum: number,
      topBoost: number,
    ) => {
      // Deterministic peg trajectory from row 0..7 ending in slot 0..7
      const startCol = 2 + nextInt(`crazy-wheel:pachinko:start:${dropNum}`, 4) // 2..5
      let pos = startCol + 0.5
      const path: number[] = [pos]
      for (let r = 1; r <= 7; r += 1) {
        const dir = nextInt(`crazy-wheel:pachinko:d${dropNum}:r${r}`, 2) === 0 ? -0.5 : 0.5
        pos = Math.max(0.5, Math.min(7.5, pos + dir))
        path.push(pos)
      }
      // On drop 4+, ensure non-DOUBLE landing so loop is guaranteed finite
      let landedSlot = Math.max(0, Math.min(7, Math.floor(pos)))
      if (dropNum >= 4 && slots[landedSlot].value === 'DOUBLE') {
        landedSlot = slots.findIndex((s) => s.value !== 'DOUBLE')
        path[path.length - 1] = landedSlot + 0.5
      }

      setHostMood('tease')
      triggerHaptic('spinKick')
      setActiveBonus({
        kind: 'pachinko',
        slots,
        dropNumber: dropNum,
        puckPath: path,
        currentRow: 0,
        landedSlot: null,
        stage: 'dropping',
        finalMult: null,
        topBoost,
      })

      const stepMs = turboMode ? 95 : 190
      for (let r = 1; r < path.length; r += 1) {
        scheduleTimeout(() => {
          playSound('plinkoPeg', { rate: 0.95 + r * 0.05 })
          setActiveBonus((prev) =>
            prev?.kind === 'pachinko' ? { ...prev, currentRow: r } : prev,
          )
        }, r * stepMs)
      }

      scheduleTimeout(() => {
        playSound('plinkoBucket')
        const hitSlot = slots[landedSlot]
        if (hitSlot.value === 'DOUBLE') {
          playSound('slotThunder')
          triggerHaptic('teasePulse')
          setHostMood('overdrive')
          const doubledSlots = slots.map((s) => {
            if (s.value === 'DOUBLE') return s
            const nextVal = Math.min(2500, s.value * 2)
            return { label: `${nextVal}×`, value: nextVal }
          })
          setHostCallout('PACHINKO DOUBLE! ALL SLOTS 2× — FREE RE-DROP!')
          setActiveBonus((prev) =>
            prev?.kind === 'pachinko'
              ? { ...prev, landedSlot, slots: doubledSlots, stage: 'doubling' }
              : prev,
          )
          scheduleTimeout(() => {
            runPachinkoDrop(doubledSlots, dropNum + 1, topBoost)
          }, turboMode ? 550 : 1050)
        } else {
          const wonMult = hitSlot.value
          setActiveBonus((prev) =>
            prev?.kind === 'pachinko'
              ? { ...prev, landedSlot, finalMult: wonMult, stage: 'revealed' }
              : prev,
          )
          scheduleTimeout(() => {
            settleRound(wonMult, `PACHINKO puck landed in ${wonMult}× slot!`)
          }, turboMode ? 700 : 1300)
        }
      }, path.length * stepMs + 120)
    },
    [scheduleTimeout, settleRound, turboMode],
  )

  const handleStartPachinko = useCallback(() => {
    if (activeBonus?.kind !== 'pachinko' || activeBonus.stage !== 'ready') return
    runPachinkoDrop(activeBonus.slots, activeBonus.dropNumber, activeBonus.topBoost)
  }, [activeBonus, runPachinkoDrop])

  // 4. Crazy Mega Wheel 64-segment spin (supports DOUBLE / TRIPLE re-spins up to 2,500×!)
  const runMegaWheelSpin = useCallback(
    (
      wedges: MegaWheelWedge[],
      chosenFlapper: FlapperColor,
      scaleFactor: number,
      spinCount: number,
      topBoost: number,
    ) => {
      playSound('spin')
      triggerHaptic('spinKick')
      setHostMood('attack')
      const nextSpinNum = spinCount + 1
      let centerIdx = nextInt(`crazy-wheel:mega:s${nextSpinNum}`, wedges.length)
      const flapperOffset = chosenFlapper === 'green' ? -2 : chosenFlapper === 'yellow' ? 2 : 0
      let landedIdx = (centerIdx + flapperOffset + wedges.length) % wedges.length

      // Guarantee finite finish on 4th re-spin or once capped at 2,500×
      if ((nextSpinNum >= 4 || scaleFactor >= 64) && wedges[landedIdx].kind !== 'mult') {
        while (wedges[landedIdx].kind !== 'mult') {
          centerIdx = (centerIdx + 1) % wedges.length
          landedIdx = (centerIdx + flapperOffset + wedges.length) % wedges.length
        }
      }

      setActiveBonus({
        kind: 'crazy-wheel',
        wedges,
        chosenFlapper,
        stage: 'spinning',
        spinCount: nextSpinNum,
        scaleFactor,
        targetCenterIndex: centerIdx,
        finalMult: null,
        lastHitLabel: null,
        topBoost,
      })

      const sliceAngle = (Math.PI * 2) / wedges.length
      const startRot = megaRotRef.current
      const fullSpins = turboMode ? 2 : 4
      const desiredMod = ((-centerIdx * sliceAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
      const currentMod = ((startRot % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
      let delta = desiredMod - currentMod
      if (delta <= 0) delta += Math.PI * 2
      const targetRot = startRot + fullSpins * Math.PI * 2 + delta

      const durationMs = turboMode ? 1200 : 2800
      const startTime = performance.now()
      let lastTickBucket = Math.floor((startRot + sliceAngle / 2) / sliceAngle)

      const stepMega = (now: number) => {
        if (!mountedRef.current) return
        const t = Math.min(1, (now - startTime) / durationMs)
        const eased = easeOutQuintSpring(t)
        const rot = startRot + (targetRot - startRot) * eased
        megaRotRef.current = rot

        const bucket = Math.floor((rot + sliceAngle / 2) / sliceAngle)
        if (bucket !== lastTickBucket) {
          lastTickBucket = bucket
          playSound('tick', { rate: 1.05 + (1 - t) * 0.35, volumeScale: 0.4 })
        }

        if (megaCanvasRef.current) {
          drawCrazyMegaWheel(megaCanvasRef.current, rot, wedges, scaleFactor, chosenFlapper)
        }

        if (t < 1) {
          megaRafRef.current = window.requestAnimationFrame(stepMega)
        } else {
          megaRafRef.current = null
          playSound('wheelLand')
          const landedWedge = wedges[landedIdx]
          if (landedWedge.kind === 'double' || landedWedge.kind === 'triple') {
            playSound('slotThunder')
            triggerHaptic('teasePulse')
            setHostMood('overdrive')
            const boostMult = landedWedge.kind === 'triple' ? 3 : 2
            const nextScale = Math.min(160, scaleFactor * boostMult)
            const hitText = landedWedge.kind === 'triple' ? 'TRIPLE! ALL WEDGES 3×!' : 'DOUBLE! ALL WEDGES 2×!'
            setHostCallout(`${chosenFlapper.toUpperCase()} HIT ${hitText}`)
            setActiveBonus({
              kind: 'crazy-wheel',
              wedges,
              chosenFlapper,
              stage: 'boosted',
              spinCount: nextSpinNum,
              scaleFactor: nextScale,
              targetCenterIndex: centerIdx,
              finalMult: null,
              lastHitLabel: hitText,
              topBoost,
            })
            scheduleTimeout(() => {
              runMegaWheelSpin(wedges, chosenFlapper, nextScale, nextSpinNum, topBoost)
            }, turboMode ? 550 : 1100)
          } else {
            const finalMult = Math.min(2500, Math.round(landedWedge.value * scaleFactor))
            setActiveBonus({
              kind: 'crazy-wheel',
              wedges,
              chosenFlapper,
              stage: 'revealed',
              spinCount: nextSpinNum,
              scaleFactor,
              targetCenterIndex: centerIdx,
              finalMult,
              lastHitLabel: `${finalMult}×`,
              topBoost,
            })
            scheduleTimeout(() => {
              settleRound(
                finalMult,
                `CRAZY MEGA WHEEL (${chosenFlapper.toUpperCase()} flapper) hit ${finalMult}×!`,
              )
            }, turboMode ? 800 : 1400)
          }
        }
      }

      megaRafRef.current = window.requestAnimationFrame(stepMega)
    },
    [scheduleTimeout, settleRound, turboMode],
  )

  // Universal Spacebar = Spin Showdown Wheel / Trigger Active Bonus Action (never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin) return
    if (phase === 'bonus' && activeBonus) {
      if (activeBonus.kind === 'coin-flip' && activeBonus.stage === 'ready') {
        handleTriggerCoinFlip()
      } else if (activeBonus.kind === 'pachinko' && activeBonus.stage === 'ready') {
        handleStartPachinko()
      } else if (activeBonus.kind === 'crazy-wheel' && activeBonus.stage === 'pick-flapper') {
        runMegaWheelSpin(
          activeBonus.wedges,
          activeBonus.chosenFlapper,
          activeBonus.scaleFactor,
          activeBonus.spinCount,
          activeBonus.topBoost,
        )
      }
      return
    }
    if (canBet && totalStake > 0 && totalStake <= balance) {
      handleSpinWheel()
    }
  }, true)

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={!canBet}
      results={results}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1360px] flex-col gap-2 overflow-x-clip md:gap-2.5">
        {/* Studio Stage Header with WebGL Live2D Show Host + Rolling Odometer + History Ribbon */}
        <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-amber-400/25 bg-[radial-gradient(circle_at_top_left,rgba(244,63,94,0.16),transparent_48%),linear-gradient(180deg,#181226_0%,#0c111e_100%)] p-2 shadow-xl sm:p-3 md:gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Compact WebGL <PixiLive2DMascot compactCameo /> Showdown Studio Host */}
            {(() => {
              const activeCallout = hostHypeQuip ?? hostCallout
              const effectiveMood: ShowHostMood =
                hostHypeQuip !== null && hostMood === 'idle' ? 'celebrate' : hostMood
              const moodMeta = SHOWDOWN_MOOD_META[effectiveMood]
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
                      ? '#f43f5e'
                      : '#fbbf24'
              return (
                <button
                  type="button"
                  onClick={handleHostHypeTap}
                  data-studio-host="crazy-wheel"
                  data-host-mood={effectiveMood}
                  aria-label={`Celeste, Showdown Wheel Host. ${activeCallout}. Tap to hype.`}
                  title="Tap Celeste (Showdown Host) to hype!"
                  style={{
                    borderColor: `${ringHex}75`,
                    boxShadow: isExcited
                      ? `0 0 20px ${ringHex}45, inset 0 1px 0 rgba(255,255,255,0.2)`
                      : '0 6px 16px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.12)',
                  }}
                  className="group relative flex min-w-0 max-w-full flex-1 cursor-pointer items-center gap-2 rounded-2xl border bg-[linear-gradient(145deg,rgba(36,15,28,0.95)_0%,rgba(14,10,22,0.97)_100%)] px-2 py-1.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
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
                          src="/assets/games/slots/mascots/celestial-princess.webp"
                          winPoseAsset="/assets/games/slots/mascots/celestial-princess-win.webp"
                          alt="Celeste — Showdown Wheel Host"
                          mood={effectiveMood}
                          accentHex="#fbbf24"
                          secondaryHex="#f43f5e"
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
                        Celeste
                      </span>
                      <span className="shrink-0 rounded-full border border-amber-400/50 bg-amber-400/15 px-1.5 py-0.5 text-[8.5px] font-black uppercase leading-none tracking-wider text-amber-300">
                        Showdown Host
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
                            backgroundColor: 'rgba(8, 10, 20, 0.88)',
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
                  {lastPayout === null ? '—' : formatCredits(rollingPayout)}
                </strong>
              </div>
            </div>
          </div>

          {/* Live Recent Spin History Strip */}
          <div className="flex min-w-0 items-center gap-2 border-t border-white/10 pt-1.5">
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Recent
            </span>
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
              {spinHistory.length === 0 ? (
                <span className="truncate text-[11px] font-semibold text-slate-500">
                  Spin the 54-segment studio wheel to log results
                </span>
              ) : (
                spinHistory.map((item) => {
                  const sp = SPOT_BY_ID[item.spot]
                  return (
                    <span
                      key={item.id}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-black tabular-nums"
                      style={{
                        borderColor: sp.color,
                        backgroundColor: `${sp.color}28`,
                        color: '#ffffff',
                      }}
                    >
                      {sp.short}
                      {item.finalMult > 0 && (sp.isBonus || item.topSlotMatched) && (
                        <span className="text-amber-300">{item.finalMult}×</span>
                      )}
                    </span>
                  )
                })
              )}
            </div>
          </div>
        </div>

        {/* Main Studio Grid: Left Wheel + Top Slot Stage | Right Multi-Spot Betting Board */}
        <div className="grid min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-12">
          {/* Studio Wheel & Pre-Spin Top-Slot Stage (5 cols) */}
          <div className="relative flex min-w-0 flex-col items-center justify-between gap-2 rounded-2xl border border-amber-400/25 bg-[radial-gradient(circle_at_50%_30%,rgba(251,191,36,0.12),transparent_62%),linear-gradient(180deg,#1a1026_0%,#090e18_100%)] p-2.5 shadow-2xl sm:p-3 lg:col-span-5">
            {/* 2-Reel Pre-Spin Top Slot Multiplier Booster */}
            <div className="w-full max-w-[320px] rounded-2xl border-2 border-amber-400/60 bg-gradient-to-b from-[#2b143b] via-[#170c24] to-[#0d0816] p-2 shadow-[0_0_24px_rgba(251,191,36,0.22)]">
              <div className="mb-1 flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                  <Zap className="h-3 w-3" />
                  Top Slot Booster
                </span>
                <span className="text-[9.5px] font-bold text-slate-300">
                  {phase === 'top-slot'
                    ? 'Rolling...'
                    : topSlot
                      ? 'Aligned · Active'
                      : '2×–25× Every Spin'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {/* Reel 1: Target Segment */}
                <div
                  className="flex h-10 flex-col items-center justify-center rounded-xl border bg-slate-950/90 px-2 text-center shadow-inner"
                  style={{
                    borderColor: `${SPOT_BY_ID[topSlotDisplay.spot].color}99`,
                  }}
                >
                  <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">
                    Segment
                  </span>
                  <strong
                    className="truncate text-xs font-black uppercase"
                    style={{ color: SPOT_BY_ID[topSlotDisplay.spot].color }}
                  >
                    {SPOT_BY_ID[topSlotDisplay.spot].label}
                  </strong>
                </div>

                {/* Reel 2: Multiplier */}
                <div className="flex h-10 flex-col items-center justify-center rounded-xl border border-amber-400/75 bg-gradient-to-b from-amber-500/20 to-slate-950/90 px-2 text-center shadow-inner">
                  <span className="text-[8px] font-bold uppercase tracking-wider text-amber-200/80">
                    Multiplier
                  </span>
                  <strong className="text-sm font-black text-amber-300 tabular-nums">
                    {topSlotDisplay.mult}×
                  </strong>
                </div>
              </div>
            </div>

            {/* 54-Segment Canvas Studio Wheel */}
            <div className="relative flex w-full max-w-[232px] items-center justify-center sm:max-w-[264px] md:max-w-[292px] xl:max-w-[324px]">
              <canvas
                ref={mainCanvasRef}
                aria-label="54-segment Crazy Showdown studio wheel"
                className="aspect-square w-full select-none"
              />
            </div>

            {/* Rolling Win Odometer Payout Banner (floating out-of-flow) + Studio Status Bar */}
            <div className="relative w-full">
              <AnimatePresence>
                {phase === 'settled' && lastPayout !== null && lastPayout > 0 && (
                  <motion.div
                    key={`cw-payout-${lastPayout}-${spinHistory.length}`}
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
              <div className="w-full rounded-xl border border-white/10 bg-slate-950/75 px-3 py-1.5 text-center text-[11.5px] font-bold text-slate-200">
                {statusMessage}
              </div>
            </div>
          </div>

          {/* Right: Multi-Spot Studio Betting Board + Adaptive Chips + Interactive Bonus Arena (7 cols) */}
          <div className="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-xl sm:p-3 lg:col-span-7">
            {/* Active Interactive Bonus Takeover OR Betting Board */}
            <AnimatePresence mode="wait">
              {phase === 'bonus' && activeBonus ? (
                <motion.div
                  key={activeBonus.kind}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  className="flex flex-1 flex-col justify-between gap-3 rounded-2xl border-2 border-amber-400/70 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.16),transparent_60%),#0b0d1b] p-4 shadow-[0_0_36px_rgba(251,191,36,0.2)]"
                >
                  {/* BONUS 1: COIN FLIP */}
                  {activeBonus.kind === 'coin-flip' && (
                    <div className="flex flex-1 flex-col items-center justify-between gap-4 text-center">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded-full border border-blue-400/50 bg-blue-500/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-blue-200">
                          <Coins className="h-3.5 w-3.5" />
                          Bonus Round · Coin Flip
                        </span>
                        <h3 className="mt-1 text-lg font-black text-white">
                          Red vs Blue Multiplier Showdown
                        </h3>
                        {activeBonus.topBoost > 1 && (
                          <span className="mt-1 inline-block rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black text-amber-300">
                            TOP SLOT {activeBonus.topBoost}× BOOST APPLIED!
                          </span>
                        )}
                      </div>

                      {/* Red vs Blue Multipliers */}
                      <div className="grid w-full max-w-md grid-cols-2 gap-3">
                        <div
                          className={`rounded-2xl border-2 p-3 transition ${
                            activeBonus.stage === 'revealed' && activeBonus.winningSide === 'red'
                              ? 'scale-105 border-amber-300 bg-rose-600/35 shadow-[0_0_24px_rgba(244,63,94,0.65)]'
                              : 'border-rose-500/60 bg-rose-950/60'
                          }`}
                        >
                          <span className="block text-[10px] font-black uppercase tracking-widest text-rose-200">
                            Red Face
                          </span>
                          <strong className="mt-1 block text-2xl font-black text-white tabular-nums">
                            {activeBonus.redMult}×
                          </strong>
                        </div>

                        <div
                          className={`rounded-2xl border-2 p-3 transition ${
                            activeBonus.stage === 'revealed' && activeBonus.winningSide === 'blue'
                              ? 'scale-105 border-amber-300 bg-blue-600/35 shadow-[0_0_24px_rgba(59,130,246,0.65)]'
                              : 'border-blue-500/60 bg-blue-950/60'
                          }`}
                        >
                          <span className="block text-[10px] font-black uppercase tracking-widest text-blue-200">
                            Blue Face
                          </span>
                          <strong className="mt-1 block text-2xl font-black text-white tabular-nums">
                            {activeBonus.blueMult}×
                          </strong>
                        </div>
                      </div>

                      {/* Glowing Metallic 3D Coin */}
                      <motion.div
                        animate={
                          activeBonus.stage === 'flipping'
                            ? { rotateY: [0, 360, 720, 1080], scale: [1, 1.22, 1.15, 1] }
                            : activeBonus.stage === 'revealed'
                              ? { scale: [1, 1.12, 1] }
                              : { y: [0, -5, 0] }
                        }
                        transition={
                          activeBonus.stage === 'flipping'
                            ? { duration: turboMode ? 0.52 : 1.05, ease: 'easeInOut' }
                            : { duration: 1.6, repeat: activeBonus.stage === 'ready' ? Infinity : 0 }
                        }
                        className="grid h-28 w-28 place-items-center rounded-full border-4 border-amber-300 shadow-[0_0_32px_rgba(251,191,36,0.45)]"
                        style={{
                          background:
                            activeBonus.stage === 'revealed'
                              ? activeBonus.winningSide === 'red'
                                ? 'radial-gradient(circle at 30% 30%, #fda4af, #e11d48 60%, #881337)'
                                : 'radial-gradient(circle at 30% 30%, #93c5fd, #2563eb 60%, #1e3a8a)'
                              : 'conic-gradient(from 0deg, #ef4444 0deg 180deg, #2563eb 180deg 360deg)',
                        }}
                      >
                        <span className="text-xl font-black text-white drop-shadow">
                          {activeBonus.stage === 'revealed'
                            ? `${
                                activeBonus.winningSide === 'red'
                                  ? activeBonus.redMult
                                  : activeBonus.blueMult
                              }×`
                            : 'FLIP'}
                        </span>
                      </motion.div>

                      <button
                        type="button"
                        disabled={activeBonus.stage !== 'ready'}
                        onClick={handleTriggerCoinFlip}
                        className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 px-6 py-3 text-sm font-black text-slate-950 shadow-lg transition hover:brightness-110 disabled:opacity-45"
                      >
                        <Coins className="h-4 w-4" />
                        <span>
                          {activeBonus.stage === 'ready'
                            ? 'Flip the Coin!'
                            : activeBonus.stage === 'flipping'
                              ? 'Flipping...'
                              : `${activeBonus.winningSide.toUpperCase()} WINS!`}
                        </span>
                        <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                          Space
                        </kbd>
                      </button>
                    </div>
                  )}

                  {/* BONUS 2: CASH HUNT (4×3 Shooting Gallery) */}
                  {activeBonus.kind === 'cash-hunt' && (
                    <div className="flex flex-1 flex-col justify-between gap-3">
                      <div className="text-center">
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-emerald-200">
                          <Crosshair className="h-3.5 w-3.5" />
                          Bonus Round · Cash Hunt
                        </span>
                        <h3 className="mt-1 text-base font-black text-white sm:text-lg">
                          {activeBonus.stage === 'preview'
                            ? 'Memorize the Multipliers — Shuffling Wall...'
                            : activeBonus.stage === 'pick'
                              ? 'Pick 1 of 12 Masked Targets to Fire!'
                              : `Bullseye! You revealed ${activeBonus.values[activeBonus.pickedIndex ?? 0]}×!`}
                        </h3>
                      </div>

                      <div className="grid grid-cols-4 gap-2">
                        {(activeBonus.stage === 'preview'
                          ? activeBonus.previewValues
                          : activeBonus.values
                        ).map((val, idx) => {
                          const isPicked = activeBonus.pickedIndex === idx
                          const showVal = activeBonus.stage !== 'pick'
                          return (
                            <motion.button
                              key={idx}
                              type="button"
                              disabled={activeBonus.stage !== 'pick'}
                              whileHover={activeBonus.stage === 'pick' ? { scale: 1.05 } : undefined}
                              whileTap={activeBonus.stage === 'pick' ? { scale: 0.95 } : undefined}
                              onClick={() => handlePickCashHuntTarget(idx)}
                              className={`relative flex aspect-[4/3] flex-col items-center justify-center rounded-xl border-2 text-center transition ${
                                isPicked
                                  ? 'border-amber-300 bg-emerald-500/35 shadow-[0_0_22px_rgba(16,185,129,0.7)]'
                                  : activeBonus.stage === 'pick'
                                    ? 'cursor-crosshair border-emerald-400/45 bg-emerald-950/70 hover:border-amber-300 hover:bg-emerald-900/70'
                                    : 'border-white/15 bg-slate-900/80 opacity-85'
                              }`}
                            >
                              {showVal ? (
                                <span
                                  className={`text-sm font-black tabular-nums sm:text-base ${
                                    isPicked
                                      ? 'text-amber-300'
                                      : val >= 100
                                        ? 'text-emerald-300'
                                        : 'text-slate-200'
                                  }`}
                                >
                                  {val}×
                                </span>
                              ) : (
                                <span className="text-xl" aria-label={`Target ${idx + 1}`}>
                                  {activeBonus.icons[idx]}
                                </span>
                              )}
                              {isPicked && (
                                <span className="absolute -right-1 -top-1 rounded-full bg-amber-300 px-1.5 text-[8px] font-black text-slate-950">
                                  HIT
                                </span>
                              )}
                            </motion.button>
                          )
                        })}
                      </div>

                      <p className="text-center text-[11px] font-semibold text-slate-400">
                        {activeBonus.topBoost > 1
                          ? `Top Slot ${activeBonus.topBoost}× applied to all 12 hidden targets!`
                          : 'All 12 targets reveal immediately after your shot.'}
                      </p>
                    </div>
                  )}

                  {/* BONUS 3: PACHINKO */}
                  {activeBonus.kind === 'pachinko' && (
                    <div className="flex flex-1 flex-col justify-between gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="inline-flex items-center gap-1 rounded-full border border-pink-400/50 bg-pink-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] text-pink-200">
                            <Sparkles className="h-3 w-3" />
                            Bonus Round · Pachinko
                          </span>
                          <h3 className="mt-0.5 text-base font-black text-white">
                            {activeBonus.stage === 'doubling'
                              ? 'DOUBLE HIT! All Slots 2× — Re-Dropping!'
                              : activeBonus.stage === 'revealed'
                                ? `Puck Landed in ${activeBonus.finalMult}×!`
                                : `Drop #${activeBonus.dropNumber} — Hit DOUBLE to 2× Every Slot!`}
                          </h3>
                        </div>
                        {activeBonus.stage === 'ready' && (
                          <button
                            type="button"
                            onClick={handleStartPachinko}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-pink-500 to-fuchsia-500 px-4 py-2 text-xs font-black text-white shadow-lg hover:brightness-110"
                          >
                            <span>Drop Glowing Puck!</span>
                            <kbd className="hidden sm:inline-flex items-center rounded border border-white/30 bg-black/20 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase tracking-wide text-white/90">
                              Space
                            </kbd>
                          </button>
                        )}
                      </div>

                      {/* Glowing 60fps HTML5 Canvas Neon Pachinko Peg Wall */}
                      <div className="relative overflow-hidden rounded-xl border border-pink-400/35 bg-[#12061e] p-2">
                        <NeonPachinkoWallCanvas
                          puckPath={activeBonus.puckPath}
                          currentRow={activeBonus.currentRow}
                          stage={activeBonus.stage}
                          landedSlot={activeBonus.landedSlot}
                          dropNumber={activeBonus.dropNumber}
                          reducedMotion={reducedMotion}
                        />

                        {/* 8 Bottom Multiplier & DOUBLE Slots aligned 1:1 with peg columns */}
                        <div className="mt-1 grid grid-cols-8 gap-1">
                          {activeBonus.slots.map((slot, idx) => {
                            const landed = activeBonus.landedSlot === idx
                            const isDouble = slot.value === 'DOUBLE'
                            return (
                              <div
                                key={idx}
                                className={`truncate rounded-lg border px-0.5 py-1.5 text-center text-[8.5px] font-black tabular-nums transition sm:text-[10px] ${
                                  landed
                                    ? 'scale-105 border-amber-300 bg-amber-400 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.8)]'
                                    : isDouble
                                      ? 'border-fuchsia-400/70 bg-fuchsia-500/25 text-fuchsia-200'
                                      : 'border-pink-400/35 bg-slate-950/85 text-white'
                                }`}
                              >
                                {isDouble ? (
                                  <>
                                    <span className="sm:hidden">DBL</span>
                                    <span className="hidden sm:inline">DOUBLE</span>
                                  </>
                                ) : (
                                  slot.label
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* BONUS 4: CRAZY MEGA WHEEL (64-Segment + 3 Flappers) */}
                  {activeBonus.kind === 'crazy-wheel' && (
                    <div className="flex flex-1 flex-col items-center justify-between gap-3">
                      <div className="text-center">
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-500/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-200">
                          <Crown className="h-3.5 w-3.5" />
                          Colossal 64-Segment · Crazy Mega Wheel
                        </span>
                        <h3 className="mt-1 text-base font-black text-white">
                          {activeBonus.stage === 'pick-flapper'
                            ? 'Pick Your Flapper (Green, Blue, or Yellow) & Spin!'
                            : activeBonus.lastHitLabel
                              ? activeBonus.lastHitLabel
                              : 'Spinning the 64-Segment Mega Wheel...'}
                        </h3>
                      </div>

                      <div className="flex w-full flex-col items-center gap-3 sm:flex-row sm:justify-center">
                        <canvas
                          ref={megaCanvasRef}
                          aria-label="64-segment Crazy Mega Wheel"
                          className="aspect-square w-full max-w-[260px]"
                        />

                        <div className="flex w-full max-w-[220px] flex-col gap-2">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Choose Flapper
                          </span>
                          {(
                            [
                              { id: 'green', label: 'Green Flapper', ring: '#22c55e' },
                              { id: 'blue', label: 'Blue Flapper', ring: '#38bdf8' },
                              { id: 'yellow', label: 'Yellow Flapper', ring: '#facc15' },
                            ] as const
                          ).map((flapper) => (
                            <button
                              key={flapper.id}
                              type="button"
                              disabled={activeBonus.stage !== 'pick-flapper'}
                              onClick={() => {
                                playSound('click')
                                setActiveBonus((prev) =>
                                  prev?.kind === 'crazy-wheel'
                                    ? { ...prev, chosenFlapper: flapper.id }
                                    : prev,
                                )
                              }}
                              className={`flex items-center justify-between rounded-xl border-2 px-3 py-2 text-xs font-black transition disabled:opacity-60 ${
                                activeBonus.chosenFlapper === flapper.id
                                  ? 'bg-white/10 text-white'
                                  : 'border-white/15 bg-slate-950/75 text-slate-400 hover:text-white'
                              }`}
                              style={
                                activeBonus.chosenFlapper === flapper.id
                                  ? { borderColor: flapper.ring, boxShadow: `0 0 14px ${flapper.ring}55` }
                                  : undefined
                              }
                            >
                              <span className="inline-flex items-center gap-2">
                                <span
                                  className="h-3 w-3 rounded-full"
                                  style={{ backgroundColor: flapper.ring }}
                                />
                                {flapper.label}
                              </span>
                              {activeBonus.chosenFlapper === flapper.id && <span>✓</span>}
                            </button>
                          ))}

                          <button
                            type="button"
                            disabled={activeBonus.stage !== 'pick-flapper'}
                            onClick={() =>
                              runMegaWheelSpin(
                                activeBonus.wedges,
                                activeBonus.chosenFlapper,
                                activeBonus.scaleFactor,
                                activeBonus.spinCount,
                                activeBonus.topBoost,
                              )
                            }
                            className="mt-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-rose-500 px-4 py-2.5 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110 disabled:opacity-45"
                          >
                            <Disc3 className="h-4 w-4" />
                            <span>Spin Mega Wheel!</span>
                            <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase tracking-wide text-slate-950/85">
                              Space
                            </kbd>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="betting-board"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex flex-1 flex-col justify-between gap-2.5"
                >
                  {/* Multi-Spot Betting Grid (4 Numbers + 4 Bonus Games) */}
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                        Multi-Spot Studio Board · Tap to Place Chips
                      </span>
                      <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                        Total Bet:{' '}
                        <strong className="text-[var(--accent-primary)]">
                          {formatCredits(totalStake)}
                        </strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-2">
                      {SPOTS.map((spot) => {
                        const staked = bets[spot.id] ?? 0
                        const isTopBoosted = topSlot?.spot === spot.id
                        const isLanded = phase === 'settled' && landedSpot === spot.id
                        return (
                          <div key={spot.id} className="relative min-w-0">
                            <button
                              type="button"
                              disabled={!canBet}
                              onClick={() => placeChipOnSpot(spot.id)}
                              className={`group relative flex w-full flex-col items-center justify-between overflow-hidden rounded-xl border-2 px-2 py-2 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                                isLanded
                                  ? 'ring-2 ring-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.5)]'
                                  : isTopBoosted
                                    ? 'shadow-[0_0_18px_rgba(251,191,36,0.3)]'
                                    : 'hover:brightness-110'
                              }`}
                              style={{
                                borderColor: isLanded
                                  ? '#fde047'
                                  : isTopBoosted
                                    ? '#fbbf24'
                                    : staked > 0
                                      ? spot.color
                                      : `${spot.color}65`,
                                background: spot.isBonus
                                  ? `linear-gradient(155deg, ${spot.color}38 0%, ${spot.accent}24 55%, rgba(10,15,28,0.94) 100%)`
                                  : `linear-gradient(180deg, ${spot.color}28 0%, rgba(10,16,28,0.94) 100%)`,
                              }}
                            >
                              {/* Top Slot Boost Pill */}
                              {isTopBoosted && topSlot && (
                                <span className="absolute left-1.5 top-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[8.5px] font-black text-slate-950 shadow">
                                  {topSlot.multiplier}×
                                </span>
                              )}

                              {/* Wedge count badge */}
                              <span className="absolute right-1.5 top-1.5 text-[9px] font-bold text-slate-400 tabular-nums">
                                {spot.count}/54
                              </span>

                              <span
                                className="mt-2 text-base font-black tracking-tight sm:text-lg"
                                style={{ color: spot.isBonus ? '#ffffff' : spot.color }}
                              >
                                {spot.label}
                              </span>
                              <span className="mt-0.5 text-[10px] font-bold text-slate-300">
                                {spot.payoutText}
                              </span>

                              {/* Placed Clay Chip Pill */}
                              <div className="mt-2 flex h-6 items-center justify-center">
                                {staked > 0 ? (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-400 px-2.5 py-0.5 text-[10px] font-black text-slate-950 shadow tabular-nums"
                                  >
                                    {compactChipLabel(staked)} GC
                                  </span>
                                ) : (
                                  <span className="text-[9.5px] font-semibold text-slate-500 group-hover:text-slate-300">
                                    + {compactChipLabel(selectedChip)} GC
                                  </span>
                                )}
                              </div>
                            </button>

                            {staked > 0 && canBet && (
                              <button
                                type="button"
                                aria-label={`Clear ${spot.label} bet`}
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

                  {/* Adaptive High-Roller Chip Tray & Quick Pills */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Adaptive chip tray">
                        {adaptiveChips.map((chip) => {
                          const active = selectedChip === chip.value
                          return (
                            <button
                              key={chip.value}
                              type="button"
                              disabled={!canBet}
                              onClick={() => {
                                playSound('chip')
                                triggerHaptic('tap')
                                setSelectedChip(chip.value)
                              }}
                              aria-pressed={active}
                              className={`grid h-9 w-9 place-items-center rounded-full border-2 text-[10px] font-black shadow-md transition tabular-nums disabled:opacity-40 ${
                                active
                                  ? '-translate-y-1 scale-110 ring-2 ring-amber-300 ring-offset-2 ring-offset-slate-950'
                                  : 'opacity-85 hover:-translate-y-0.5 hover:opacity-100'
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
                          disabled={!canBet}
                          onClick={handleAllBonuses}
                          className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/15 px-2.5 py-1.5 text-[11px] font-black text-fuchsia-200 transition hover:bg-fuchsia-500/25 disabled:opacity-40"
                        >
                          <Flame className="h-3.5 w-3.5" />
                          All Bonuses
                        </button>
                        <button
                          type="button"
                          disabled={!canBet || Object.keys(lastBets).length === 0}
                          onClick={handleRebet}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-200 transition hover:border-amber-400/50 disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Rebet
                        </button>
                        <button
                          type="button"
                          disabled={!canBet || totalStake <= 0}
                          onClick={handleDoubleBets}
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-200 transition hover:border-amber-400/50 disabled:opacity-40"
                        >
                          2×
                        </button>
                        <button
                          type="button"
                          disabled={!canBet || totalStake <= 0}
                          onClick={handleClearBets}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-300 transition hover:border-rose-400/50 hover:text-rose-300 disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" />
                          Clear
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Primary Spin CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="text-xs font-semibold text-slate-400 tabular-nums">
                      Balance: <strong className="text-white">{formatCredits(balance)}</strong> · Virtual GC
                    </div>
                    <button
                      type="button"
                      disabled={!canBet || totalStake <= 0 || totalStake > balance}
                      onClick={handleSpinWheel}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#00b84c] px-5 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_26px_rgba(0,231,1,0.35)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                    >
                      <Trophy className="h-4 w-4" />
                      <span>
                        {!canBet
                          ? phase === 'top-slot'
                            ? 'Top Slot Rolling...'
                            : 'Wheel Spinning...'
                          : totalStake > 0
                            ? `Spin Showdown Wheel (${formatCredits(totalStake)})`
                            : 'Place Chips to Spin'}
                      </span>
                      <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                        Space
                      </kbd>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Sticky Mobile Thumb-First Dock (< md) */}
        <div
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-auto w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md md:hidden"
        >
          <div className="mb-2 flex items-center justify-between gap-1.5">
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {adaptiveChips.map((chip) => {
                const active = selectedChip === chip.value
                return (
                  <button
                    key={`mob-cw-${chip.value}`}
                    type="button"
                    disabled={!canBet}
                    onClick={() => {
                      playSound('chip')
                      triggerHaptic('tap')
                      setSelectedChip(chip.value)
                    }}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                      active
                        ? 'border-amber-300 bg-amber-400/25 text-amber-200 shadow'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
              <button
                type="button"
                disabled={!canBet}
                onClick={handleAllBonuses}
                className="shrink-0 rounded-lg border border-fuchsia-400/55 bg-fuchsia-500/20 px-2 py-1 text-[10px] font-black text-fuchsia-200 disabled:opacity-40"
              >
                4 Bonus
              </button>
            </div>
            <span className="shrink-0 rounded-lg border border-amber-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
              {formatCredits(totalStake)}
            </span>
          </div>

          {phase === 'bonus' && activeBonus ? (
            <button
              type="button"
              disabled={
                (activeBonus.kind === 'coin-flip' && activeBonus.stage !== 'ready') ||
                (activeBonus.kind === 'pachinko' && activeBonus.stage !== 'ready') ||
                (activeBonus.kind === 'crazy-wheel' && activeBonus.stage !== 'pick-flapper') ||
                activeBonus.kind === 'cash-hunt'
              }
              onClick={() => {
                if (activeBonus.kind === 'coin-flip') handleTriggerCoinFlip()
                else if (activeBonus.kind === 'pachinko') handleStartPachinko()
                else if (activeBonus.kind === 'crazy-wheel') {
                  runMegaWheelSpin(
                    activeBonus.wedges,
                    activeBonus.chosenFlapper,
                    activeBonus.scaleFactor,
                    activeBonus.spinCount,
                    activeBonus.topBoost,
                  )
                }
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-rose-500 px-4 py-2.5 text-sm font-black text-slate-950 shadow-lg active:scale-[0.98] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {activeBonus.kind === 'coin-flip'
                  ? activeBonus.stage === 'ready'
                    ? 'Flip Coin'
                    : 'Flipping...'
                  : activeBonus.kind === 'pachinko'
                    ? activeBonus.stage === 'ready'
                      ? 'Drop Puck'
                      : 'Puck Dropping...'
                    : activeBonus.kind === 'crazy-wheel'
                      ? activeBonus.stage === 'pick-flapper'
                        ? 'Spin Mega Wheel'
                        : 'Mega Spinning...'
                      : 'Tap a Cash Hunt Target Above'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canBet || totalStake <= 0 || totalStake > balance}
              onClick={handleSpinWheel}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#00b84c] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(0,231,1,0.35)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trophy className="h-4 w-4" />
              <span>
                {!canBet
                  ? phase === 'top-slot'
                    ? 'Top Slot Rolling...'
                    : 'Spinning Wheel...'
                  : totalStake > 0
                    ? `Spin Wheel (${formatCredits(totalStake)})`
                    : 'Tap Spots to Spin Wheel'}
              </span>
            </button>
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
        gameSlug="crazy-wheel"
        gameTitle="Crazy Showdown Wheel"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default CrazyWheelGame
