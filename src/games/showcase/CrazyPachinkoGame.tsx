import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Crown,
  Flame,
  RotateCcw,
  Sparkles,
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

type PachinkoHostMood = PixiLive2DMascotProps['mood']

const PACHINKO_HOST_QUIPS = [
  'CHASE THE GLOWING DOUBLE BUCKETS!',
  'STICKY SCATTERS NUDGING HOT!',
  'TOP-UP WHEEL JUICING THE WALL!',
  '10,000× NEON WALL LIVE!',
  'PLASMA PUCK READY TO DROP!',
] as const

const PACHINKO_MOOD_META: Record<PachinkoHostMood, { label: string; dotHex: string }> = {
  idle: { label: 'LIVE', dotHex: '#34d399' },
  tease: { label: 'DROP', dotHex: '#f59e0b' },
  attack: { label: 'SPIN', dotHex: '#38bdf8' },
  win: { label: 'WIN', dotHex: '#10d978' },
  celebrate: { label: 'WIN', dotHex: '#10d978' },
  overdrive: { label: '2× DBL', dotHex: '#fde047' },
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
// Constants & Types
// ---------------------------------------------------------------------------

const GAME_SLUG: GameSlug = 'crazy-pachinko'
const BASE_RTP_PCT = 96.1
const MAX_PACHINKO_MULT = 10_000

const DIRECT_DROP_COST_MULT = 15
const SUPER_DROP_COST_MULT = 40
const TOP_UP_COST_MULT = 2
const MAX_TOP_UPS_PER_BONUS = 5

const SLOT_COLS = 5
const SLOT_ROWS = 3

type ShowPhase = 'slot' | 'top-up' | 'dropping' | 'settled'

type SlotSymbolId =
  | 'scatter'
  | 'crown'
  | 'diamond'
  | 'seven'
  | 'bell'
  | 'bar'
  | 'cherry'

interface SlotSymbolSpec {
  id: SlotSymbolId
  glyph: string
  label: string
  color: string
  bg: string
  pay3: number
  pay4: number
  pay5: number
}

const SLOT_SYMBOLS: Record<SlotSymbolId, SlotSymbolSpec> = {
  scatter: {
    id: 'scatter',
    glyph: '★',
    label: 'PACHINKO',
    color: '#fde047',
    bg: 'linear-gradient(145deg, rgba(234,179,8,0.34), rgba(217,70,239,0.28))',
    pay3: 0,
    pay4: 0,
    pay5: 0,
  },
  crown: {
    id: 'crown',
    glyph: '♛',
    label: 'CROWN',
    color: '#fbbf24',
    bg: 'linear-gradient(145deg, rgba(245,158,11,0.22), rgba(15,23,42,0.9))',
    pay3: 2.0,
    pay4: 5.0,
    pay5: 15.0,
  },
  diamond: {
    id: 'diamond',
    glyph: '◆',
    label: 'PRISM',
    color: '#38bdf8',
    bg: 'linear-gradient(145deg, rgba(56,189,248,0.22), rgba(15,23,42,0.9))',
    pay3: 1.5,
    pay4: 3.5,
    pay5: 10.0,
  },
  seven: {
    id: 'seven',
    glyph: '7',
    label: 'NEON 7',
    color: '#f43f5e',
    bg: 'linear-gradient(145deg, rgba(244,63,94,0.22), rgba(15,23,42,0.9))',
    pay3: 1.2,
    pay4: 2.5,
    pay5: 8.0,
  },
  bell: {
    id: 'bell',
    glyph: '◈',
    label: 'ORBIT',
    color: '#e879f9',
    bg: 'linear-gradient(145deg, rgba(232,121,249,0.20), rgba(15,23,42,0.9))',
    pay3: 0.8,
    pay4: 1.8,
    pay5: 5.0,
  },
  bar: {
    id: 'bar',
    glyph: '≡',
    label: 'BAR',
    color: '#34d399',
    bg: 'linear-gradient(145deg, rgba(52,211,153,0.20), rgba(15,23,42,0.9))',
    pay3: 0.5,
    pay4: 1.2,
    pay5: 3.5,
  },
  cherry: {
    id: 'cherry',
    glyph: '●',
    label: 'RUBY',
    color: '#fb7185',
    bg: 'linear-gradient(145deg, rgba(251,113,133,0.18), rgba(15,23,42,0.9))',
    pay3: 0.4,
    pay4: 1.0,
    pay5: 2.5,
  },
}

const REGULAR_SYMBOL_POOL: readonly SlotSymbolId[] = [
  'cherry',
  'cherry',
  'cherry',
  'bar',
  'bar',
  'bar',
  'bell',
  'bell',
  'bell',
  'seven',
  'seven',
  'diamond',
  'diamond',
  'crown',
]

// 5 clean studio paylines across the 5×3 grid (row index per column)
const SLOT_PAYLINES: readonly (readonly [number, number, number, number, number])[] = [
  [1, 1, 1, 1, 1], // Middle
  [0, 0, 0, 0, 0], // Top
  [2, 2, 2, 2, 2], // Bottom
  [0, 1, 2, 1, 0], // V-wave
  [2, 1, 0, 1, 2], // Inverted V
]

// Scatter multiplier pool (2×–25×)
const SCATTER_MULT_POOL = [2, 2, 2, 3, 3, 3, 5, 5, 8, 10, 15, 25] as const

// Top-Up wheel wedges (+2×..+20×)
const TOP_UP_WHEEL_SEGMENTS = [
  { addMult: 2, label: '+2×', color: '#0284c7' },
  { addMult: 3, label: '+3×', color: '#0891b2' },
  { addMult: 5, label: '+5×', color: '#10b981' },
  { addMult: 8, label: '+8×', color: '#8b5cf6' },
  { addMult: 10, label: '+10×', color: '#d946ef' },
  { addMult: 15, label: '+15×', color: '#f97316' },
  { addMult: 20, label: '+20×', color: '#eab308' },
  { addMult: 4, label: '+4×', color: '#06b6d4' },
] as const

// Exact 16 bottom Pachinko Wall buckets from specification
interface PachinkoBucket {
  index: number
  kind: 'mult' | 'double'
  baseMult: number
  currentMult: number
  topUpAdded: number
}

const BASE_BUCKET_SPEC: readonly ({ kind: 'mult'; value: number } | { kind: 'double' })[] = [
  { kind: 'mult', value: 3 },
  { kind: 'mult', value: 5 },
  { kind: 'mult', value: 8 },
  { kind: 'mult', value: 12 },
  { kind: 'double' },
  { kind: 'mult', value: 20 },
  { kind: 'mult', value: 35 },
  { kind: 'mult', value: 100 },
  { kind: 'double' },
  { kind: 'mult', value: 50 },
  { kind: 'mult', value: 25 },
  { kind: 'mult', value: 15 },
  { kind: 'double' },
  { kind: 'mult', value: 10 },
  { kind: 'mult', value: 6 },
  { kind: 'mult', value: 4 },
]

interface SlotCell {
  symbol: SlotSymbolId
  scatterMult: number | null // 2..25 on scatter symbols (or null for 1× standard)
  sticky: boolean
  nudgedFromAbove: boolean
  winning: boolean
}

interface QuickStakeOption {
  label: string
  value: number
  isPct?: boolean
}

interface DropHistoryItem {
  id: string
  bucketMult: number
  doublesHit: number
  slotBoost: number
  returnGc: number
  totalStakeGc: number
  entryMode: 'slot' | 'direct-15x' | 'super-40x'
}

// ---------------------------------------------------------------------------
// Pachinko 2D Rigid-Body Canvas Geometry & Physics Constants
// ---------------------------------------------------------------------------

const WALL_W = 640
const WALL_H = 548
const WALL_MARGIN = 24
const INNER_W = WALL_W - WALL_MARGIN * 2 // 592
const BUCKET_COUNT = 16
const BUCKET_W = INNER_W / BUCKET_COUNT // 37
const DROP_RAIL_Y = 38
const PEG_START_Y = 86
const PEG_ROWS = 11
const PEG_ROW_DY = 33
const BUCKET_TOP_Y = 456
const BUCKET_FLOOR_Y = 534
const PUCK_R = 8.8
const PEG_R = 4.4

interface PegNode {
  id: number
  x: number
  y: number
  flash: number // 0..1 glow decay on hit
}

interface SparkParticle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  color: string
  size: number
}

interface FlashRing {
  x: number
  y: number
  r: number
  maxR: number
  alpha: number
  color: string
}

interface PuckState {
  active: boolean
  x: number
  y: number
  vx: number
  vy: number
  trail: Array<{ x: number; y: number }>
  impulses: number[]
  impulseCursor: number
  simTime: number
  dropZoneIdx: number
  pegHitCount: number
  settledBucket: number | null
}

function createWallPegs(): PegNode[] {
  const pegs: PegNode[] = []
  let id = 0
  for (let row = 0; row < PEG_ROWS; row += 1) {
    const y = PEG_START_Y + row * PEG_ROW_DY
    const isEven = row % 2 === 0
    if (isEven) {
      // 15 interior pegs aligned on bucket boundaries + 2 wall deflectors
      for (let c = 0; c <= BUCKET_COUNT; c += 1) {
        const x = WALL_MARGIN + c * BUCKET_W
        pegs.push({ id: id++, x, y, flash: 0 })
      }
    } else {
      // 16 staggered pegs aligned on bucket centers
      for (let c = 0; c < BUCKET_COUNT; c += 1) {
        const x = WALL_MARGIN + (c + 0.5) * BUCKET_W
        pegs.push({ id: id++, x, y, flash: 0 })
      }
    }
  }
  return pegs
}

function buildBuckets(scaleMult: number): PachinkoBucket[] {
  const safeScale = Math.max(1, scaleMult)
  return BASE_BUCKET_SPEC.map((spec, idx) => {
    if (spec.kind === 'double') {
      return {
        index: idx,
        kind: 'double',
        baseMult: 0,
        currentMult: 0,
        topUpAdded: 0,
      }
    }
    const scaled = Math.min(MAX_PACHINKO_MULT, Math.round(spec.value * safeScale))
    return {
      index: idx,
      kind: 'mult',
      baseMult: spec.value,
      currentMult: scaled,
      topUpAdded: 0,
    }
  })
}

function formatBucketShort(val: number): string {
  if (val >= 10_000) return '10K'
  if (val >= 1_000) {
    const k = val / 1_000
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`
  }
  return `${val}×`
}

function drawInt(scope: string, max: number): number {
  const safeMax = Math.max(1, Math.floor(max))
  return Math.min(safeMax - 1, Math.floor(nextFloat(scope) * safeMax))
}

function getAdaptiveQuickStakes(balance: number): QuickStakeOption[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', value: 1_000 },
      { label: '10K', value: 10_000 },
      { label: '50K', value: 50_000 },
      { label: '100K', value: 100_000 },
      { label: '1%', value: Math.max(1, Math.round(balance * 0.01)), isPct: true },
      { label: '5%', value: Math.max(1, Math.round(balance * 0.05)), isPct: true },
    ]
  }
  return [
    { label: '10', value: 10 },
    { label: '50', value: 50 },
    { label: '250', value: 250 },
    { label: '1K', value: 1_000 },
  ]
}

function buildInitialGrid(): SlotCell[][] {
  const pattern: SlotSymbolId[][] = [
    ['diamond', 'crown', 'seven', 'bell', 'bar'],
    ['bar', 'scatter', 'crown', 'scatter', 'diamond'],
    ['cherry', 'bell', 'diamond', 'seven', 'cherry'],
  ]
  return pattern.map((row, r) =>
    row.map((sym, c) => ({
      symbol: sym,
      scatterMult: sym === 'scatter' ? (c === 1 ? 3 : 5) : null,
      sticky: false,
      nudgedFromAbove: false,
      winning: false,
    })),
  )
}

function bucketPalette(bucket: PachinkoBucket, highlighted: boolean): {
  top: string
  bottom: string
  border: string
  text: string
} {
  if (highlighted) {
    return {
      top: '#fef08a',
      bottom: '#f59e0b',
      border: '#ffffff',
      text: '#09090b',
    }
  }
  if (bucket.kind === 'double') {
    return {
      top: '#e879f9',
      bottom: '#7e22ce',
      border: '#f5d0fe',
      text: '#ffffff',
    }
  }
  if (bucket.currentMult >= 250) {
    return {
      top: '#f43f5e',
      bottom: '#9f1239',
      border: '#fda4af',
      text: '#fff1f2',
    }
  }
  if (bucket.currentMult >= 50) {
    return {
      top: '#f59e0b',
      bottom: '#92400e',
      border: '#fde68a',
      text: '#fffbeb',
    }
  }
  if (bucket.currentMult >= 15) {
    return {
      top: '#0ea5e9',
      bottom: '#075985',
      border: '#7dd3fc',
      text: '#f0f9ff',
    }
  }
  return {
    top: '#10b981',
    bottom: '#065f46',
    border: '#6ee7b7',
    text: '#ecfdf5',
  }
}

function renderPachinkoWallCanvas(
  canvas: HTMLCanvasElement,
  pegs: readonly PegNode[],
  buckets: readonly PachinkoBucket[],
  puck: PuckState | null,
  sparks: readonly SparkParticle[],
  rings: readonly FlashRing[],
  highlightedBucket: number | null,
  activeDropZone: number,
  doubleSurgeAlpha: number,
  ambientPhase: number,
  shakeX = 0,
  shakeY = 0,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const targetW = Math.round(WALL_W * dpr)
  const targetH = Math.round(WALL_H * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }

  ctx.save()
  ctx.scale(dpr, dpr)
  if (shakeX !== 0 || shakeY !== 0) {
    ctx.translate(shakeX, shakeY)
  }

  // 1. Towering Obsidian-and-Gold Studio Backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, 0, WALL_H)
  bgGrad.addColorStop(0, '#130b24')
  bgGrad.addColorStop(0.45, '#090913')
  bgGrad.addColorStop(1, '#120d1e')
  ctx.fillStyle = bgGrad
  ctx.fillRect(0, 0, WALL_W, WALL_H)

  // Studio Spotlight Glows behind wall
  const topSpot = ctx.createRadialGradient(WALL_W / 2, 55, 16, WALL_W / 2, 220, 320)
  topSpot.addColorStop(0, 'rgba(250, 204, 21, 0.16)')
  topSpot.addColorStop(0.5, 'rgba(217, 70, 239, 0.08)')
  topSpot.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = topSpot
  ctx.fillRect(0, 0, WALL_W, WALL_H)

  // Subtle vertical fluted gold studio ribs
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.055)'
  ctx.lineWidth = 1
  for (let i = 0; i <= BUCKET_COUNT; i += 1) {
    const gx = WALL_MARGIN + i * BUCKET_W
    ctx.beginPath()
    ctx.moveTo(gx, DROP_RAIL_Y + 18)
    ctx.lineTo(gx, BUCKET_TOP_Y)
    ctx.stroke()
  }

  // DOUBLE Cascade Neon Surge Overlay
  if (doubleSurgeAlpha > 0.01) {
    const surgeGrad = ctx.createRadialGradient(
      WALL_W / 2,
      WALL_H / 2,
      30,
      WALL_W / 2,
      WALL_H / 2,
      WALL_W * 0.65,
    )
    surgeGrad.addColorStop(0, `rgba(232, 121, 249, ${0.42 * doubleSurgeAlpha})`)
    surgeGrad.addColorStop(0.6, `rgba(250, 204, 21, ${0.24 * doubleSurgeAlpha})`)
    surgeGrad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = surgeGrad
    ctx.fillRect(0, 0, WALL_W, WALL_H)
  }

  // 2. Outer Gold-and-Obsidian Frame Rails
  ctx.strokeStyle = '#eab308'
  ctx.lineWidth = 2.5
  ctx.strokeRect(WALL_MARGIN - 2, 12, INNER_W + 4, WALL_H - 22)

  // Side neon accent strips
  const stripGlow = 0.55 + Math.sin(ambientPhase * 2.4) * 0.25
  ctx.fillStyle = `rgba(234, 179, 8, ${stripGlow})`
  ctx.fillRect(WALL_MARGIN - 6, 18, 3, WALL_H - 34)
  ctx.fillRect(WALL_W - WALL_MARGIN + 3, 18, 3, WALL_H - 34)

  // 3. Top Drop Zone Rail (16 Illuminated Gates)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)'
  ctx.fillRect(WALL_MARGIN, 14, INNER_W, 38)
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.35)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(WALL_MARGIN, 52)
  ctx.lineTo(WALL_W - WALL_MARGIN, 52)
  ctx.stroke()

  for (let i = 0; i < BUCKET_COUNT; i += 1) {
    const gx = WALL_MARGIN + (i + 0.5) * BUCKET_W
    const isTarget = i === activeDropZone
    ctx.beginPath()
    ctx.roundRect(WALL_MARGIN + i * BUCKET_W + 3, 20, BUCKET_W - 6, 24, 5)
    ctx.fillStyle = isTarget ? 'rgba(250, 204, 21, 0.35)' : 'rgba(30, 41, 59, 0.6)'
    ctx.fill()
    ctx.strokeStyle = isTarget ? '#fde047' : 'rgba(148, 163, 184, 0.22)'
    ctx.lineWidth = isTarget ? 1.8 : 0.8
    ctx.stroke()

    ctx.fillStyle = isTarget ? '#fef08a' : '#94a3b8'
    ctx.font = `900 ${isTarget ? 10 : 8.5}px ui-sans-serif, system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(isTarget ? '▼' : `${i + 1}`, gx, 32)
  }

  // 4. Staggered Glowing Crystal Pegs
  for (let i = 0; i < pegs.length; i += 1) {
    const peg = pegs[i]
    const f = peg.flash

    if (f > 0.04) {
      const aura = ctx.createRadialGradient(peg.x, peg.y, 1, peg.x, peg.y, PEG_R * (3.2 + f * 2))
      aura.addColorStop(0, `rgba(254, 240, 138, ${0.85 * f})`)
      aura.addColorStop(0.55, `rgba(232, 121, 249, ${0.45 * f})`)
      aura.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.beginPath()
      ctx.arc(peg.x, peg.y, PEG_R * (3.2 + f * 2), 0, Math.PI * 2)
      ctx.fillStyle = aura
      ctx.fill()
    }

    // Crystal peg body
    const pegGrad = ctx.createRadialGradient(
      peg.x - 1.3,
      peg.y - 1.3,
      0.5,
      peg.x,
      peg.y,
      PEG_R + f * 1.4,
    )
    if (f > 0.08) {
      pegGrad.addColorStop(0, '#ffffff')
      pegGrad.addColorStop(0.45, '#fef08a')
      pegGrad.addColorStop(1, '#e879f9')
    } else {
      pegGrad.addColorStop(0, '#fffbeb')
      pegGrad.addColorStop(0.55, '#f59e0b')
      pegGrad.addColorStop(1, '#78350f')
    }

    ctx.beginPath()
    ctx.arc(peg.x, peg.y, PEG_R + f * 1.2, 0, Math.PI * 2)
    ctx.fillStyle = pegGrad
    ctx.fill()
    ctx.lineWidth = 0.85
    ctx.strokeStyle = f > 0.08 ? '#ffffff' : 'rgba(254, 243, 199, 0.7)'
    ctx.stroke()
  }

  // 5. Peg Impact Flash Rings & Dramatic DOUBLE Golden Shockwaves
  for (let i = 0; i < rings.length; i += 1) {
    const ring = rings[i]
    const isShockwave = ring.maxR >= 100
    ctx.save()
    ctx.globalAlpha = Math.max(0, ring.alpha)
    ctx.beginPath()
    ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2)
    ctx.strokeStyle = ring.color
    ctx.lineWidth = isShockwave ? 4.8 : 2
    ctx.stroke()
    if (isShockwave) {
      ctx.beginPath()
      ctx.arc(ring.x, ring.y, Math.max(2, ring.r - 3.5), 0, Math.PI * 2)
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    ctx.restore()
  }

  // 6. 16 Illuminated Bottom Multiplier Buckets
  const bucketH = BUCKET_FLOOR_Y - BUCKET_TOP_Y
  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i]
    const bx = WALL_MARGIN + i * BUCKET_W
    const isHit = highlightedBucket === i
    const pal = bucketPalette(bucket, isHit)

    const bGrad = ctx.createLinearGradient(bx, BUCKET_TOP_Y, bx, BUCKET_FLOOR_Y)
    bGrad.addColorStop(0, pal.top)
    bGrad.addColorStop(1, pal.bottom)

    ctx.beginPath()
    ctx.roundRect(bx + 1.5, BUCKET_TOP_Y + 4, BUCKET_W - 3, bucketH - 6, 5)
    ctx.fillStyle = bGrad
    ctx.fill()
    ctx.lineWidth = isHit ? 2.4 : 1.15
    ctx.strokeStyle = pal.border
    ctx.stroke()

    // Top-up boosted indicator dot
    if (bucket.topUpAdded > 0 && bucket.kind === 'mult') {
      ctx.beginPath()
      ctx.arc(bx + BUCKET_W / 2, BUCKET_TOP_Y + 11, 2.5, 0, Math.PI * 2)
      ctx.fillStyle = '#67e8f9'
      ctx.fill()
    }

    // Bucket label text
    ctx.fillStyle = pal.text
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (bucket.kind === 'double') {
      ctx.font = '900 10.5px ui-sans-serif, system-ui, sans-serif'
      ctx.fillText('2×', bx + BUCKET_W / 2, BUCKET_TOP_Y + bucketH * 0.37)
      ctx.font = '900 8.5px ui-sans-serif, system-ui, sans-serif'
      ctx.fillText('DBL', bx + BUCKET_W / 2, BUCKET_TOP_Y + bucketH * 0.65)
    } else {
      const label = formatBucketShort(bucket.currentMult)
      const fontSize = label.length >= 4 ? 9.5 : 11
      ctx.font = `900 ${fontSize}px ui-sans-serif, system-ui, sans-serif`
      ctx.fillText(label, bx + BUCKET_W / 2, BUCKET_TOP_Y + bucketH * 0.54)
    }
  }

  // Bucket Divider Posts + Rounded Gold Caps
  for (let i = 0; i <= BUCKET_COUNT; i += 1) {
    const dx = WALL_MARGIN + i * BUCKET_W
    ctx.fillStyle = '#facc15'
    ctx.fillRect(dx - 1.2, BUCKET_TOP_Y, 2.4, bucketH)
    ctx.beginPath()
    ctx.arc(dx, BUCKET_TOP_Y, 3, 0, Math.PI * 2)
    ctx.fillStyle = '#fef08a'
    ctx.fill()
  }

  // 7. Blazing Golden Plasma Puck + Comet Trail
  if (puck && puck.active) {
    for (let t = 0; t < puck.trail.length; t += 1) {
      const pt = puck.trail[t]
      const frac = (t + 1) / puck.trail.length
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, PUCK_R * (0.35 + frac * 0.55), 0, Math.PI * 2)
      ctx.fillStyle = `rgba(250, 204, 21, ${frac * 0.36})`
      ctx.fill()
    }

    // Outer plasma halo
    const puckHalo = ctx.createRadialGradient(puck.x, puck.y, 2, puck.x, puck.y, PUCK_R * 2.5)
    puckHalo.addColorStop(0, 'rgba(255, 255, 255, 0.9)')
    puckHalo.addColorStop(0.35, 'rgba(250, 204, 21, 0.65)')
    puckHalo.addColorStop(0.7, 'rgba(232, 121, 249, 0.25)')
    puckHalo.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.beginPath()
    ctx.arc(puck.x, puck.y, PUCK_R * 2.5, 0, Math.PI * 2)
    ctx.fillStyle = puckHalo
    ctx.fill()

    // Core plasma disc
    const coreGrad = ctx.createRadialGradient(
      puck.x - 2.5,
      puck.y - 2.5,
      1,
      puck.x,
      puck.y,
      PUCK_R,
    )
    coreGrad.addColorStop(0, '#ffffff')
    coreGrad.addColorStop(0.45, '#fef08a')
    coreGrad.addColorStop(0.85, '#f59e0b')
    coreGrad.addColorStop(1, '#b45309')
    ctx.beginPath()
    ctx.arc(puck.x, puck.y, PUCK_R, 0, Math.PI * 2)
    ctx.fillStyle = coreGrad
    ctx.fill()
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
  }

  // 8. Neon Spark Particles
  for (let i = 0; i < sparks.length; i += 1) {
    const sp = sparks[i]
    const alpha = Math.max(0, sp.life / sp.maxLife)
    ctx.globalAlpha = alpha
    ctx.beginPath()
    ctx.arc(sp.x, sp.y, sp.size * alpha, 0, Math.PI * 2)
    ctx.fillStyle = sp.color
    ctx.fill()
  }
  ctx.globalAlpha = 1

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Main Component: CrazyPachinkoGame
// ---------------------------------------------------------------------------

export function CrazyPachinkoGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const storeReducedMotion = useWalletStore((s) => s.reducedMotion)
  const osReducedMotion = useReducedMotion()
  const reducedMotion = Boolean(osReducedMotion || storeReducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const [baseStake, setBaseStake] = useState<number>(() => quickStakes[0]?.value ?? 10)

  useEffect(() => {
    if (balance >= 1 && balance < 10 && baseStake > balance) {
      setBaseStake(Math.max(1, Math.floor(balance)))
    }
  }, [balance, baseStake])

  // Show Phase & Qualification Slot State
  const [phase, setPhase] = useState<ShowPhase>('slot')
  const [slotGrid, setSlotGrid] = useState<SlotCell[][]>(() => buildInitialGrid())
  const [slotSpinning, setSlotSpinning] = useState(false)
  const [slotSpinsCount, setSlotSpinsCount] = useState(0)
  const [lastSlotWinGc, setLastSlotWinGc] = useState<number>(0)
  const [slotBoostMult, setSlotBoostMult] = useState<number>(1)
  const [activeBaseStake, setActiveBaseStake] = useState<number>(() => quickStakes[0]?.value ?? 10)
  const [entryMode, setEntryMode] = useState<'slot' | 'direct-15x' | 'super-40x'>('slot')

  // Top-Up Wheel State
  const [topUpSpinsUsed, setTopUpSpinsUsed] = useState(0)
  const [topUpSpinning, setTopUpSpinning] = useState(false)
  const [topUpWheelAngle, setTopUpWheelAngle] = useState(0)
  const [lastTopUpNote, setLastTopUpNote] = useState<string>(
    'Spin the optional Top-Up Wheel to add +2×..+20× onto random buckets before dropping!',
  )

  // Pachinko Wall State
  const [buckets, setBuckets] = useState<PachinkoBucket[]>(() => buildBuckets(1))
  const [highlightedBucket, setHighlightedBucket] = useState<number | null>(null)
  const [doublesHit, setDoublesHit] = useState(0)
  const [doubleBannerText, setDoubleBannerText] = useState<string | null>(null)
  const [doubleShakeSeq, setDoubleShakeSeq] = useState(0)
  const [activeDropZone, setActiveDropZone] = useState<number>(7)
  const [lastReturnGc, setLastReturnGc] = useState<number | null>(null)
  const [statusMessage, setStatusMessage] = useState<string>(
    'Spin the 5×3 Qualification Slot for 3+ Sticky Scatters, or launch a Direct Pachinko Drop!',
  )

  // Live Studio Host, History & Celebration
  const [hostMood, setHostMood] = useState<PachinkoHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>(
    'CRAZY PACHINKO LIVE — HIT DOUBLE TO CASCADE UP TO 10,000×!',
  )
  const [hostHypeSeq, setHostHypeSeq] = useState(0)
  const [hostHypeQuip, setHostHypeQuip] = useState<string | null>(null)
  const [hostImgFailed, setHostImgFailed] = useState(false)
  const hostHypeTimerRef = useRef<number | null>(null)
  const [lastWinMult, setLastWinMult] = useState<number>(0)
  const [dropHistory, setDropHistory] = useState<DropHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const rollingReturnGc = useRollingOdometer(lastReturnGc ?? 0, turboMode ? 420 : 780, reducedMotion)

  const handleHostHypeTap = useCallback(() => {
    playSound('chip')
    triggerHaptic('tap')
    setHostHypeSeq((prev) => {
      const next = prev + 1
      setHostHypeQuip(PACHINKO_HOST_QUIPS[prev % PACHINKO_HOST_QUIPS.length])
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

  // Refs for 60fps Canvas Physics Engine
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pegsRef = useRef<PegNode[]>(createWallPegs())
  const bucketsRef = useRef<PachinkoBucket[]>(buckets)
  const puckRef = useRef<PuckState | null>(null)
  const sparksRef = useRef<SparkParticle[]>([])
  const ringsRef = useRef<FlashRing[]>([])
  const doubleSurgeAlphaRef = useRef(0)
  const cameraShakeRef = useRef(0)
  const ambientPhaseRef = useRef(0)
  const highlightedBucketRef = useRef<number | null>(null)
  const activeDropZoneRef = useRef<number>(7)
  const rafRef = useRef<number | null>(null)
  const timersRef = useRef<number[]>([])
  const mountedRef = useRef(true)
  const turboRef = useRef(turboMode)
  const reducedMotionRef = useRef(reducedMotion)
  const dropSeqRef = useRef(0)

  // Active bonus round context for accurate ledger/settlement
  const activeBonusRef = useRef<{
    baseStake: number
    totalStakeSpent: number
    slotBoost: number
    entryMode: 'slot' | 'direct-15x' | 'super-40x'
    doublesHit: number
    receipt: FairnessReceipt
  } | null>(null)

  useEffect(() => {
    bucketsRef.current = buckets
  }, [buckets])

  useEffect(() => {
    highlightedBucketRef.current = highlightedBucket
  }, [highlightedBucket])

  useEffect(() => {
    activeDropZoneRef.current = activeDropZone
  }, [activeDropZone])

  useEffect(() => {
    turboRef.current = turboMode
  }, [turboMode])

  useEffect(() => {
    reducedMotionRef.current = reducedMotion
  }, [reducedMotion])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id)
    }
    timersRef.current = []
  }, [])

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id)
      if (mountedRef.current) fn()
    }, ms)
    timersRef.current.push(id)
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
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [clearTimers])

  // Sticky scatter count on current 5×3 grid
  const stickyScatterCount = useMemo(() => {
    let count = 0
    for (const row of slotGrid) {
      for (const cell of row) {
        if (cell.symbol === 'scatter' && cell.sticky) count += 1
      }
    }
    return count
  }, [slotGrid])

  const launchPhysicsPuck = useCallback((tag: string) => {
    const seq = ++dropSeqRef.current
    const scope = `crazy-pachinko:drop:${seq}:${tag}`

    // Deterministic drop gate selection across all 16 gates
    const gateU = nextFloat(`${scope}:gate`)
    const dropZoneIdx = Math.min(BUCKET_COUNT - 1, Math.floor(gateU * BUCKET_COUNT))
    setActiveDropZone(dropZoneIdx)
    activeDropZoneRef.current = dropZoneIdx

    const startX =
      WALL_MARGIN +
      (dropZoneIdx + 0.5) * BUCKET_W +
      (nextFloat(`${scope}:offset`) - 0.5) * 10
    const startVx = (nextFloat(`${scope}:vx0`) - 0.5) * 76

    // Pre-seeded deterministic micro-impulse array (100% nextFloat)
    const impulses = Array.from({ length: 80 }, (_, idx) => {
      const u = nextFloat(`${scope}:imp:${idx}`)
      return (u - 0.5) * 2 // [-1, 1]
    })

    puckRef.current = {
      active: true,
      x: startX,
      y: DROP_RAIL_Y + 8,
      vx: startVx,
      vy: 35,
      trail: [],
      impulses,
      impulseCursor: 0,
      simTime: 0,
      dropZoneIdx,
      pegHitCount: 0,
      settledBucket: null,
    }
    playSound('drop')
  }, [])

  // Settle Pachinko Drop on a numeric bucket
  const settlePachinkoLanding = useCallback(
    (bucketIdx: number) => {
      const ctx = activeBonusRef.current
      const bucket = bucketsRef.current[bucketIdx]
      if (!ctx || !bucket) return

      // Handle DOUBLE Cascade!
      if (bucket.kind === 'double') {
        const allAtCap = bucketsRef.current.every(
          (b) => b.kind === 'double' || b.currentMult >= MAX_PACHINKO_MULT,
        )

        if (!allAtCap) {
          ctx.doublesHit += 1
          const nextDoubles = ctx.doublesHit
          const doubledBuckets = bucketsRef.current.map((b) =>
            b.kind === 'mult'
              ? { ...b, currentMult: Math.min(MAX_PACHINKO_MULT, b.currentMult * 2) }
              : b,
          )
          bucketsRef.current = doubledBuckets
          setBuckets(doubledBuckets)
          setDoublesHit(nextDoubles)
          setHighlightedBucket(bucketIdx)
          highlightedBucketRef.current = bucketIdx
          doubleSurgeAlphaRef.current = 1.0
          cameraShakeRef.current = 1.0
          setDoubleShakeSeq((n) => n + 1)

          // Dramatic golden shockwave rings + spark burst erupting from the DOUBLE bucket
          const bx = WALL_MARGIN + (bucketIdx + 0.5) * BUCKET_W
          const by = BUCKET_TOP_Y + 34
          ringsRef.current.push(
            { x: bx, y: by, r: 12, maxR: 290, alpha: 1, color: '#fde047' },
            { x: bx, y: by, r: 8, maxR: 185, alpha: 0.95, color: '#facc15' },
            { x: bx, y: by, r: 6, maxR: 118, alpha: 0.9, color: '#e879f9' },
          )
          for (let s = 0; s < 18; s += 1) {
            const ang = -Math.PI * (0.08 + (s / 18) * 0.84)
            const spd = 115 + (s % 5) * 48
            sparksRef.current.push({
              x: bx,
              y: by - 8,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 45,
              life: 0.72,
              maxLife: 0.72,
              color: s % 3 === 0 ? '#ffffff' : s % 2 === 0 ? '#fde047' : '#e879f9',
              size: 3.6,
            })
          }

          playSound('wheelLand')
          playSound('slotThunder')
          playSound('slotSpotDouble', { step: Math.min(8, nextDoubles * 2) })
          triggerHaptic('teasePulse')
          confetti({ particleCount: 55, spread: 70, origin: { y: 0.56 } })

          const surgeLabel =
            nextDoubles === 1
              ? 'DOUBLE! ALL WALL MULTIPLIERS 2×!'
              : `${nextDoubles}× DOUBLE CASCADE! RE-DROPPING!`
          setDoubleBannerText(surgeLabel)
          setHostMood('overdrive')
          setHostCallout(surgeLabel)
          setStatusMessage(
            `DOUBLE HIT (#${nextDoubles})! Every multiplier on the wall doubled (up to 10,000×) — dropping puck again!`,
          )

          scheduleTimeout(() => {
            setDoubleBannerText(null)
            setHighlightedBucket(null)
            highlightedBucketRef.current = null
            launchPhysicsPuck(`cascade-${nextDoubles}`)
          }, turboRef.current ? 460 : 1050)
          return
        }
      }

      // Numeric Bucket Landed (or cap fallback)
      const rawMult = bucket.kind === 'double' ? MAX_PACHINKO_MULT : bucket.currentMult
      const boostedMult = Math.min(
        MAX_PACHINKO_MULT,
        oddsPayoutMultiplier(rawMult, BASE_RTP_PCT / 100, oddsMode),
      )
      const returnGc = round2(ctx.baseStake * boostedMult)
      const effectiveMult =
        ctx.totalStakeSpent > 0 ? round2(returnGc / ctx.totalStakeSpent) : boostedMult
      const net = round2(returnGc - ctx.totalStakeSpent)

      activeBonusRef.current = null
      setHighlightedBucket(bucketIdx)
      highlightedBucketRef.current = bucketIdx

      if (returnGc > 0) {
        walletStore.getState().creditReturn(returnGc, GAME_SLUG, {
          bucketIndex: bucketIdx,
          bucketMult: rawMult,
          doublesHit: ctx.doublesHit,
          slotBoost: ctx.slotBoost,
          entryMode: ctx.entryMode,
          multiplier: effectiveMult,
          nonce: ctx.receipt.nonce,
        })
      }

      const bucketEdge = Math.abs(bucketIdx - 7.5)
      playSound('wheelLand')
      playSound('plinkoBucket', { step: Math.min(8, Math.round(8 - bucketEdge)) })

      if (returnGc > 0 && (effectiveMult >= 15 || rawMult >= 15)) {
        setCutIn({
          id: `cp-win-${Date.now()}-${ctx.receipt.nonce}`,
          badge: 'PACHINKO BIG HIT',
          title: `${rawMult.toLocaleString('en-US')}× WALL WIN!`,
          subtitle: `Bucket #${bucketIdx + 1} · +${formatCompactGc(returnGc)}`,
          mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
          accentHex: '#fde047',
          secondaryHex: '#d946ef',
        })
      }

      if (effectiveMult >= 5 || rawMult >= 35 || ctx.doublesHit > 0) {
        playSound('bigwin')
        triggerHaptic('bigWin')
        setBigWin({
          amount: returnGc,
          multiplier: Math.max(effectiveMult, rawMult),
          hitContext: `${rawMult.toLocaleString('en-US')}× PACHINKO BUCKET #${bucketIdx + 1}`,
          hitSubdetail:
            ctx.doublesHit > 0
              ? `${ctx.doublesHit}× DOUBLE Cascade · Slot Boost ${ctx.slotBoost}×`
              : `Slot Boost ${ctx.slotBoost}× · Effective ${effectiveMult.toFixed(2)}× Return`,
        })
        setHostMood('overdrive')
        setHostCallout(`PACHINKO JACKPOT! ${rawMult.toLocaleString()}× → ${formatCompactGc(returnGc)}!`)
        confetti({ particleCount: 115, spread: 85, origin: { y: 0.52 } })
      } else if (returnGc >= ctx.totalStakeSpent) {
        playSound('win')
        triggerHaptic('win')
        setHostMood('celebrate')
        setHostCallout(`CLEAN LANDING! ${rawMult}× BUCKET → ${formatCompactGc(returnGc)}!`)
        confetti({ particleCount: 42, spread: 58, origin: { y: 0.58 } })
      } else {
        playSound('win', { volumeScale: 0.65 })
        if (returnGc > 0) triggerHaptic('win')
        setHostMood('idle')
        setHostCallout(`LANDED ${rawMult}× (${formatCompactGc(returnGc)}) — READY FOR NEXT DROP!`)
      }

      setLastReturnGc(returnGc)
      setLastWinMult(rawMult)
      setStatusMessage(
        `Puck landed in Bucket #${bucketIdx + 1} (${rawMult.toLocaleString()}×${
          ctx.doublesHit > 0 ? ` after ${ctx.doublesHit}× DOUBLE cascade` : ''
        }) → Returned ${formatCompactGc(returnGc)}!`,
      )
      setPhase('settled')

      const histItem: DropHistoryItem = {
        id: `cp-${Date.now().toString(36)}-${ctx.receipt.nonce}`,
        bucketMult: rawMult,
        doublesHit: ctx.doublesHit,
        slotBoost: ctx.slotBoost,
        returnGc,
        totalStakeGc: ctx.totalStakeSpent,
        entryMode: ctx.entryMode,
      }
      setDropHistory((prev) => [histItem, ...prev].slice(0, 20))

      const betResult: BetResult = {
        id: histItem.id,
        game: GAME_SLUG,
        stake: ctx.totalStakeSpent,
        payout: returnGc,
        net,
        multiplier: effectiveMult,
        won: returnGc >= ctx.totalStakeSpent,
        nonce: ctx.receipt.nonce,
        roll: ctx.receipt.roll,
        fairness: ctx.receipt,
        createdAt: Date.now(),
        meta: {
          bucketMult: rawMult,
          doublesHit: ctx.doublesHit,
          slotBoost: ctx.slotBoost,
          entryMode: ctx.entryMode,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 16))
    },
    [launchPhysicsPuck, oddsMode, scheduleTimeout],
  )

  const settleRef = useRef(settlePachinkoLanding)
  settleRef.current = settlePachinkoLanding

  // Main 60fps Canvas 2D Physics & Visual Loop (Pure 2D Canvas)
  useEffect(() => {
    let lastTs = performance.now()

    const stepPhysics = (dt: number) => {
      const puck = puckRef.current
      if (!puck || !puck.active) return

      puck.simTime += dt
      const gravity = puck.simTime > 6.5 ? 1450 : 880
      puck.vy += gravity * dt
      puck.vx *= 1 - 0.14 * dt

      // Clamp terminal speeds for crisp, readable trajectories
      puck.vx = Math.max(-340, Math.min(340, puck.vx))
      puck.vy = Math.max(-280, Math.min(520, puck.vy))

      puck.x += puck.vx * dt
      puck.y += puck.vy * dt

      // Left / Right studio wall bounce
      const minX = WALL_MARGIN + PUCK_R + 1.5
      const maxX = WALL_W - WALL_MARGIN - PUCK_R - 1.5
      if (puck.x < minX) {
        puck.x = minX
        puck.vx = Math.abs(puck.vx) * 0.72 + 24
        playSound('plinkoPeg', { pan: -0.75, volumeScale: 0.35 })
      } else if (puck.x > maxX) {
        puck.x = maxX
        puck.vx = -Math.abs(puck.vx) * 0.72 - 24
        playSound('plinkoPeg', { pan: 0.75, volumeScale: 0.35 })
      }

      // Rigid-body circle-circle collisions against staggered crystal pegs
      const pegs = pegsRef.current
      const minDist = PUCK_R + PEG_R
      const minDistSq = minDist * minDist

      for (let i = 0; i < pegs.length; i += 1) {
        const peg = pegs[i]
        const dx = puck.x - peg.x
        const dy = puck.y - peg.y
        const distSq = dx * dx + dy * dy

        if (distSq < minDistSq) {
          const dist = Math.sqrt(distSq) || 0.001
          const nx = dx / dist
          const ny = dy / dist

          // Resolve overlap cleanly
          const overlap = minDist - dist
          puck.x += nx * (overlap + 0.35)
          puck.y += ny * (overlap + 0.35)

          const vn = puck.vx * nx + puck.vy * ny
          if (vn < 0) {
            const restitution = 0.66
            puck.vx -= (1 + restitution) * vn * nx
            puck.vy -= (1 + restitution) * vn * ny

            // Deterministic seeded micro-impulse to guarantee crisp, natural scatter
            const imp =
              puck.impulses[puck.impulseCursor % puck.impulses.length] ?? 0
            puck.impulseCursor += 1
            puck.vx += imp * 52

            // Anti-stall kick if puck lands directly on top dead-center of a peg
            if (Math.abs(nx) < 0.14 && Math.abs(puck.vx) < 28) {
              puck.vx += imp >= 0 ? 48 : -48
            }
          }

          // Visual flash, expanding neon ring, sparks & panned audio tick
          if (peg.flash < 0.45) {
            peg.flash = 1.0
            puck.pegHitCount += 1
            const pan = Math.max(-0.85, Math.min(0.85, ((peg.x - WALL_W / 2) / (INNER_W / 2))))
            playSound('plinkoPeg', {
              step: puck.pegHitCount % 9,
              pan,
              volumeScale: 0.48,
            })

            ringsRef.current.push({
              x: peg.x,
              y: peg.y,
              r: PEG_R + 2,
              maxR: 22,
              alpha: 0.9,
              color: puck.pegHitCount % 2 === 0 ? '#fef08a' : '#e879f9',
            })

            for (let s = 0; s < 6; s += 1) {
              const angle = (s / 6) * Math.PI * 2 + (impAt(puck, s) * 0.5)
              const spd = 48 + Math.abs(impAt(puck, s + 11)) * 95
              sparksRef.current.push({
                x: peg.x + nx * PEG_R,
                y: peg.y + ny * PEG_R,
                vx: Math.cos(angle) * spd,
                vy: Math.sin(angle) * spd - 20,
                life: 0.34,
                maxLife: 0.34,
                color: s % 2 === 0 ? '#fef08a' : '#38bdf8',
                size: 2.6,
              })
            }
          }
        }
      }

      // Bucket divider top caps (so puck deflects cleanly into left or right bucket)
      if (puck.y >= BUCKET_TOP_Y - PUCK_R - 4 && puck.y <= BUCKET_TOP_Y + 24) {
        const capR = 3
        const capMin = PUCK_R + capR
        for (let i = 1; i < BUCKET_COUNT; i += 1) {
          const capX = WALL_MARGIN + i * BUCKET_W
          const dx = puck.x - capX
          const dy = puck.y - BUCKET_TOP_Y
          const dSq = dx * dx + dy * dy
          if (dSq < capMin * capMin) {
            const d = Math.sqrt(dSq) || 0.001
            const nx = dx / d
            const ny = dy / d
            puck.x = capX + nx * (capMin + 0.3)
            puck.y = BUCKET_TOP_Y + ny * (capMin + 0.3)
            const vn = puck.vx * nx + puck.vy * ny
            if (vn < 0) {
              puck.vx -= 1.55 * vn * nx
              puck.vy -= 1.55 * vn * ny
            }
            if (Math.abs(dx) < 1.8) {
              const imp = puck.impulses[puck.impulseCursor % puck.impulses.length] ?? 0.5
              puck.impulseCursor += 1
              puck.vx += imp >= 0 ? 44 : -44
            }
          }
        }
      }

      // Inside bucket lane wall containment once below BUCKET_TOP_Y + 8
      if (puck.y > BUCKET_TOP_Y + 8) {
        const lane = Math.max(
          0,
          Math.min(BUCKET_COUNT - 1, Math.floor((puck.x - WALL_MARGIN) / BUCKET_W)),
        )
        const laneLeft = WALL_MARGIN + lane * BUCKET_W + PUCK_R + 2
        const laneRight = WALL_MARGIN + (lane + 1) * BUCKET_W - PUCK_R - 2
        if (puck.x < laneLeft) {
          puck.x = laneLeft
          puck.vx = Math.abs(puck.vx) * 0.4
        } else if (puck.x > laneRight) {
          puck.x = laneRight
          puck.vx = -Math.abs(puck.vx) * 0.4
        }
      }

      // Landing check at bucket catch line
      if (puck.y >= BUCKET_FLOOR_Y - PUCK_R - 6) {
        const landedIdx = Math.max(
          0,
          Math.min(BUCKET_COUNT - 1, Math.floor((puck.x - WALL_MARGIN) / BUCKET_W)),
        )
        puck.y = BUCKET_FLOOR_Y - PUCK_R - 6
        puck.active = false
        puck.settledBucket = landedIdx

        const cx = WALL_MARGIN + (landedIdx + 0.5) * BUCKET_W
        ringsRef.current.push({
          x: cx,
          y: BUCKET_TOP_Y + 34,
          r: 8,
          maxR: 46,
          alpha: 1,
          color: '#fef08a',
        })
        for (let s = 0; s < 14; s += 1) {
          const ang = -Math.PI * (0.15 + (s / 14) * 0.7)
          const spd = 85 + (s % 4) * 42
          sparksRef.current.push({
            x: cx,
            y: BUCKET_TOP_Y + 24,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            life: 0.55,
            maxLife: 0.55,
            color: s % 2 === 0 ? '#fde047' : '#e879f9',
            size: 3.2,
          })
        }

        settleRef.current(landedIdx)
      }
    }

    const tick = (now: number) => {
      if (!mountedRef.current) return
      const frameDt = Math.min(0.04, Math.max(0.004, (now - lastTs) / 1000))
      lastTs = now
      ambientPhaseRef.current += frameDt

      // Decay peg flashes, rings, sparks & double surge
      for (const peg of pegsRef.current) {
        if (peg.flash > 0) peg.flash = Math.max(0, peg.flash - frameDt * 3.4)
      }
      if (doubleSurgeAlphaRef.current > 0) {
        doubleSurgeAlphaRef.current = Math.max(0, doubleSurgeAlphaRef.current - frameDt * 1.15)
      }
      if (cameraShakeRef.current > 0) {
        cameraShakeRef.current = Math.max(0, cameraShakeRef.current - frameDt * 2.4)
      }

      const nextRings: FlashRing[] = []
      for (const r of ringsRef.current) {
        const isShockwave = r.maxR >= 100
        r.r += (r.maxR - r.r) * Math.min(1, frameDt * (isShockwave ? 6.5 : 12))
        r.alpha -= frameDt * (isShockwave ? 1.45 : 2.8)
        if (r.alpha > 0.02) nextRings.push(r)
      }
      ringsRef.current = nextRings

      const nextSparks: SparkParticle[] = []
      for (const sp of sparksRef.current) {
        sp.x += sp.vx * frameDt
        sp.y += sp.vy * frameDt
        sp.vy += 320 * frameDt
        sp.life -= frameDt
        if (sp.life > 0) nextSparks.push(sp)
      }
      sparksRef.current = nextSparks

      // Run deterministic physics substeps (faster in Turbo mode)
      const puck = puckRef.current
      if (puck && puck.active) {
        const substeps = turboRef.current ? 4 : 2
        const subDt = (frameDt * (turboRef.current ? 1.85 : 1.0)) / substeps
        for (let s = 0; s < substeps; s += 1) {
          if (!puck.active) break
          stepPhysics(subDt)
        }
        puck.trail.push({ x: puck.x, y: puck.y })
        if (puck.trail.length > 18) puck.trail.shift()
      }

      if (canvasRef.current) {
        const shakeAmp =
          !reducedMotionRef.current && cameraShakeRef.current > 0.01
            ? cameraShakeRef.current * cameraShakeRef.current * 7.5
            : 0
        const shakeX = shakeAmp > 0 ? Math.sin(ambientPhaseRef.current * 72) * shakeAmp : 0
        const shakeY = shakeAmp > 0 ? Math.cos(ambientPhaseRef.current * 59) * (shakeAmp * 0.65) : 0
        renderPachinkoWallCanvas(
          canvasRef.current,
          pegsRef.current,
          bucketsRef.current,
          puckRef.current,
          sparksRef.current,
          ringsRef.current,
          highlightedBucketRef.current,
          activeDropZoneRef.current,
          doubleSurgeAlphaRef.current,
          ambientPhaseRef.current,
          shakeX,
          shakeY,
        )
      }

      rafRef.current = window.requestAnimationFrame(tick)
    }

    rafRef.current = window.requestAnimationFrame(tick)
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [])

  // Handle stake change (clear any locked sticky scatters if stake changes so stake stays fair)
  const handleSelectBaseStake = useCallback(
    (nextVal: number) => {
      if (phase === 'dropping' || phase === 'top-up' || slotSpinning) return
      const clean = round2(Math.max(1, nextVal))
      playSound('chip')
      triggerHaptic('tap')
      setBaseStake(clean)
      if (stickyScatterCount > 0) {
        setSlotGrid((prev) =>
          prev.map((row) =>
            row.map((cell) =>
              cell.sticky ? { ...cell, sticky: false, nudgedFromAbove: false } : cell,
            ),
          ),
        )
      }
    },
    [phase, slotSpinning, stickyScatterCount],
  )

  // Enter Phase 2 Ready / Top-Up Stage
  const enterPachinkoReadyStage = useCallback(
    (
      mode: 'slot' | 'direct-15x' | 'super-40x',
      stakeBase: number,
      totalSpent: number,
      boostMult: number,
      receipt: FairnessReceipt,
    ) => {
      const scaledBuckets = buildBuckets(boostMult)
      bucketsRef.current = scaledBuckets
      setBuckets(scaledBuckets)
      setSlotBoostMult(boostMult)
      setActiveBaseStake(stakeBase)
      setEntryMode(mode)
      setDoublesHit(0)
      setTopUpSpinsUsed(0)
      setHighlightedBucket(null)
      highlightedBucketRef.current = null
      setDoubleBannerText(null)
      puckRef.current = null

      activeBonusRef.current = {
        baseStake: stakeBase,
        totalStakeSpent: totalSpent,
        slotBoost: boostMult,
        entryMode: mode,
        doublesHit: 0,
        receipt,
      }

      setPhase('top-up')
      setHostMood('overdrive')
      playSound('slotBonusIntro')
      triggerHaptic('teasePulse')
      setCutIn({
        id: `cp-bonus-${Date.now()}-${receipt.nonce}`,
        badge: 'PACHINKO BONUS',
        title: 'PACHINKO DROP!',
        subtitle: boostMult > 1 ? `${boostMult}× WALL BOOST UNLOCKED!` : '16-BUCKET NEON WALL LIVE!',
        mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
        accentHex: '#facc15',
        secondaryHex: '#e879f9',
      })
      const modeTitle =
        mode === 'super-40x'
          ? `SUPER DROP ${boostMult}× WALL BOOST!`
          : mode === 'direct-15x'
            ? `DIRECT PACHINKO DROP${boostMult > 1 ? ` (${boostMult}× BOOST)` : ''}!`
            : `QUALIFIED! ${boostMult}× SCATTER MULTIPLIER APPLIED!`
      setHostCallout(modeTitle)
      setLastTopUpNote(
        `Optional Top-Up Wheel adds +2×..+20× to random buckets (${formatCompactGc(
          round2(stakeBase * TOP_UP_COST_MULT),
        )} / spin) or drop immediately!`,
      )
      setStatusMessage(
        `${modeTitle} Spin the Top-Up Wheel to juice buckets or hit DROP PUCK NOW!`,
      )
    },
    [],
  )

  // Phase 1: Spin 5×3 Neon Qualification Slot (with Sticky Nudging Scatters!)
  const handleSpinQualifierSlot = useCallback(() => {
    if (slotSpinning || phase === 'dropping' || phase === 'top-up') return
    if (baseStake <= 0 || baseStake > walletStore.getState().balance) {
      playSound('lose')
      setHostCallout('INSUFFICIENT PRACTICE GC FOR THIS STAKE!')
      return
    }
    if (!walletStore.getState().placeStake(baseStake, GAME_SLUG)) {
      playSound('lose')
      return
    }

    clearTimers()
    setBigWin(null)
    setLastSlotWinGc(0)
    setHighlightedBucket(null)
    highlightedBucketRef.current = null
    if (phase === 'settled') {
      setPhase('slot')
      const fresh = buildBuckets(1)
      bucketsRef.current = fresh
      setBuckets(fresh)
      setSlotBoostMult(1)
    }

    setSlotSpinning(true)
    setHostMood('attack')
    setHostCallout('SPINNING QUALIFIER — STICKY SCATTERS NUDGE DOWN 1 ROW!')
    playSound('slotStart')
    triggerHaptic('spinKick')

    const nextSpinNum = slotSpinsCount + 1
    setSlotSpinsCount(nextSpinNum)
    const scopePrefix = `crazy-pachinko:slot:${Date.now().toString(36)}:${nextSpinNum}`
    const proof = nextRoll(GAME_SLUG)

    // 1. Nudge existing sticky scatters down 1 row (row 0 -> 1, row 1 -> 2; row 2 falls off)
    const nudged: Array<Array<SlotCell | null>> = Array.from({ length: SLOT_ROWS }, () =>
      Array.from({ length: SLOT_COLS }, () => null),
    )

    let nudgedCount = 0
    for (let r = 0; r < SLOT_ROWS - 1; r += 1) {
      for (let c = 0; c < SLOT_COLS; c += 1) {
        const prevCell = slotGrid[r]?.[c]
        if (prevCell && prevCell.symbol === 'scatter' && prevCell.sticky) {
          nudged[r + 1][c] = {
            symbol: 'scatter',
            scatterMult: prevCell.scatterMult,
            sticky: r + 1 < SLOT_ROWS - 1, // still sticky next spin if on row 1
            nudgedFromAbove: true,
            winning: false,
          }
          nudgedCount += 1
        }
      }
    }

    if (nudgedCount > 0) {
      playSound('slotNudge')
    }

    // 2. Fill remaining cells deterministically via nextFloat
    // Slightly higher scatter rate in Lucky/Balanced odds modes
    const scatterChance =
      oddsMode === 'lucky' ? 0.145 : oddsMode === 'balanced' ? 0.125 : 0.108
    const finalGrid: SlotCell[][] = Array.from({ length: SLOT_ROWS }, (_, r) =>
      Array.from({ length: SLOT_COLS }, (_, c) => {
        const existing = nudged[r][c]
        if (existing) return existing
        const roll = nextFloat(`${scopePrefix}:cell:${r}:${c}`)
        if (roll < scatterChance) {
          const hasMult = nextFloat(`${scopePrefix}:sm:${r}:${c}`) < 0.68
          const multVal = hasMult
            ? SCATTER_MULT_POOL[drawInt(`${scopePrefix}:smv:${r}:${c}`, SCATTER_MULT_POOL.length)]
            : null
          return {
            symbol: 'scatter',
            scatterMult: multVal,
            sticky: r < SLOT_ROWS - 1, // Row 0 and Row 1 stay sticky & nudge next spin!
            nudgedFromAbove: false,
            winning: false,
          }
        }
        const sym =
          REGULAR_SYMBOL_POOL[
            drawInt(`${scopePrefix}:sym:${r}:${c}`, REGULAR_SYMBOL_POOL.length)
          ]
        return {
          symbol: sym,
          scatterMult: null,
          sticky: false,
          nudgedFromAbove: false,
          winning: false,
        }
      }),
    )

    // 3. Evaluate Scatters & 5-line regular wins
    const scatterCells: Array<{ r: number; c: number; mult: number | null }> = []
    for (let r = 0; r < SLOT_ROWS; r += 1) {
      for (let c = 0; c < SLOT_COLS; c += 1) {
        if (finalGrid[r][c].symbol === 'scatter') {
          scatterCells.push({ r, c, mult: finalGrid[r][c].scatterMult })
        }
      }
    }

    let lineMultTotal = 0
    const winningCoords = new Set<string>()
    for (const line of SLOT_PAYLINES) {
      const firstSym = finalGrid[line[0]][0].symbol
      if (firstSym === 'scatter') continue
      let matchLen = 1
      for (let c = 1; c < SLOT_COLS; c += 1) {
        if (finalGrid[line[c]][c].symbol === firstSym) {
          matchLen += 1
        } else {
          break
        }
      }
      if (matchLen >= 3) {
        const spec = SLOT_SYMBOLS[firstSym]
        const pay = matchLen === 5 ? spec.pay5 : matchLen === 4 ? spec.pay4 : spec.pay3
        lineMultTotal += pay
        for (let c = 0; c < matchLen; c += 1) {
          winningCoords.add(`${line[c]}-${c}`)
        }
      }
    }

    const decoratedGrid = finalGrid.map((row, r) =>
      row.map((cell, c) => ({
        ...cell,
        winning:
          winningCoords.has(`${r}-${c}`) ||
          (scatterCells.length >= 3 && cell.symbol === 'scatter'),
      })),
    )

    scheduleTimeout(() => {
      setSlotGrid(decoratedGrid)
      setSlotSpinning(false)
      playSound('slotStop')

      // Credit any base line win immediately
      if (lineMultTotal > 0) {
        const boostedLineMult = oddsPayoutMultiplier(lineMultTotal, BASE_RTP_PCT / 100, oddsMode)
        const lineReturnGc = round2(baseStake * boostedLineMult)
        walletStore.getState().creditReturn(lineReturnGc, GAME_SLUG, {
          phase: 'qualifier-line',
          lineMult: boostedLineMult,
          nonce: proof.nonce,
        })
        setLastSlotWinGc(lineReturnGc)
        setLastReturnGc(lineReturnGc)
        setLastWinMult(round2(boostedLineMult))
        playSound('slotWinLine')
        triggerHaptic('win')
      }

      if (scatterCells.length >= 3) {
        // QUALIFIED FOR GIANT PACHINKO WALL!
        playSound('slotScatter')
        triggerHaptic('teasePulse')
        const scatterMultSum = scatterCells.reduce(
          (sum, sc) => sum + (sc.mult ?? 1),
          0,
        )
        const appliedBoost = Math.max(1, Math.min(25, scatterMultSum))
        // Clear sticky flags now that qualification triggered
        setSlotGrid((prev) =>
          prev.map((row) => row.map((cell) => ({ ...cell, sticky: false }))),
        )
        enterPachinkoReadyStage('slot', baseStake, baseStake, appliedBoost, proof)
      } else if (scatterCells.length > 0) {
        const stickyStillOn = decoratedGrid.flat().filter((c) => c.sticky).length
        playSound('slotStickyLock')
        triggerHaptic('teasePulse')
        setHostMood('tease')
        setHostCallout(
          `${scatterCells.length}/3 SCATTERS! ${
            stickyStillOn > 0
              ? `${stickyStillOn} STICKY NUDGING NEXT SPIN!`
              : 'SPIN AGAIN FOR 3+ SCATTERS!'
          }`,
        )
        setStatusMessage(
          `Landed ${scatterCells.length}/3 Pachinko Scatters${
            lineMultTotal > 0 ? ` + ${round2(lineMultTotal)}× line win!` : '.'
          } ${stickyStillOn > 0 ? `${stickyStillOn} scatter(s) stay sticky & nudge down next spin!` : ''}`,
        )
      } else {
        setHostMood(lineMultTotal > 0 ? 'celebrate' : 'idle')
        setHostCallout(
          lineMultTotal > 0
            ? `LINE HIT! +${formatCompactGc(round2(baseStake * lineMultTotal))} RETURN!`
            : 'NO SCATTERS YET — SPIN AGAIN OR USE DIRECT DROP!',
        )
        setStatusMessage(
          lineMultTotal > 0
            ? `Qualifier line hit paid ${round2(lineMultTotal)}×! Keep hunting 3+ Sticky Scatters.`
            : 'Spin again for 3+ Sticky Pachinko Scatters or enter Direct Pachinko Drop!',
        )
      }
    }, turboMode ? 240 : 540)
  }, [
    baseStake,
    clearTimers,
    enterPachinkoReadyStage,
    oddsMode,
    phase,
    scheduleTimeout,
    slotGrid,
    slotSpinning,
    slotSpinsCount,
    turboMode,
  ])

  // Direct Pachinko Drop (15× or 40× Super Drop)
  const handleDirectDrop = useCallback(
    (tier: 'direct-15x' | 'super-40x') => {
      if (slotSpinning || phase === 'dropping' || phase === 'top-up') return
      const costMult = tier === 'super-40x' ? SUPER_DROP_COST_MULT : DIRECT_DROP_COST_MULT
      const totalCost = round2(baseStake * costMult)

      if (totalCost <= 0 || totalCost > walletStore.getState().balance) {
        playSound('lose')
        setHostCallout(
          `NEED ${formatCompactGc(totalCost)} PRACTICE GC FOR ${
            tier === 'super-40x' ? '40× SUPER DROP' : '15× DIRECT DROP'
          }!`,
        )
        return
      }
      if (!walletStore.getState().placeStake(totalCost, GAME_SLUG)) {
        playSound('lose')
        return
      }

      clearTimers()
      setBigWin(null)
      triggerHaptic('spinKick')
      const proof = nextRoll(GAME_SLUG)

      // Roll deterministic scatter boost for direct feature entry
      const boostPool =
        tier === 'super-40x' ? ([2, 3, 3, 4, 5, 6, 8, 10] as const) : ([1, 1, 1, 2, 2, 3] as const)
      const boostMult = boostPool[drawInt(`crazy-pachinko:${tier}:${proof.nonce}`, boostPool.length)]

      // Display celebratory 3-scatter grid
      const flashGrid = buildInitialGrid().map((row, r) =>
        row.map((cell, c) =>
          r === 1 && (c === 1 || c === 2 || c === 3)
            ? {
                symbol: 'scatter' as const,
                scatterMult: boostMult > 1 && c === 2 ? boostMult : null,
                sticky: false,
                nudgedFromAbove: false,
                winning: true,
              }
            : { ...cell, sticky: false, winning: false },
        ),
      )
      setSlotGrid(flashGrid)
      enterPachinkoReadyStage(tier, baseStake, totalCost, boostMult, proof)
    },
    [baseStake, clearTimers, enterPachinkoReadyStage, phase, slotSpinning],
  )

  // Optional Quick Top-Up Wheel (+2×..+20× onto random bottom buckets)
  const handleSpinTopUpWheel = useCallback(() => {
    if (phase !== 'top-up' || topUpSpinning || topUpSpinsUsed >= MAX_TOP_UPS_PER_BONUS) return
    const ctx = activeBonusRef.current
    if (!ctx) return

    const topUpCost = round2(ctx.baseStake * TOP_UP_COST_MULT)
    if (topUpCost > walletStore.getState().balance) {
      playSound('lose')
      setHostCallout('INSUFFICIENT PRACTICE GC FOR TOP-UP WHEEL!')
      return
    }
    if (!walletStore.getState().placeStake(topUpCost, GAME_SLUG)) {
      playSound('lose')
      return
    }

    ctx.totalStakeSpent = round2(ctx.totalStakeSpent + topUpCost)
    setTopUpSpinning(true)
    setHostMood('attack')
    playSound('spin')
    triggerHaptic('spinKick')

    const segIdx = drawInt(
      `crazy-pachinko:topup:seg:${ctx.receipt.nonce}:${topUpSpinsUsed}`,
      TOP_UP_WHEEL_SEGMENTS.length,
    )
    const seg = TOP_UP_WHEEL_SEGMENTS[segIdx]
    const segAngle = 360 / TOP_UP_WHEEL_SEGMENTS.length
    const nextAngle = topUpWheelAngle + 720 + (360 - (segIdx * segAngle + segAngle / 2))
    setTopUpWheelAngle(nextAngle)

    // Pick 3 distinct numeric buckets to boost with +seg.addMult
    const numericIndices = bucketsRef.current
      .filter((b) => b.kind === 'mult')
      .map((b) => b.index)
    const chosenBuckets = new Set<number>()
    let guard = 0
    while (chosenBuckets.size < 3 && guard < 30) {
      guard += 1
      const pick =
        numericIndices[
          drawInt(`crazy-pachinko:topup:bkt:${ctx.receipt.nonce}:${topUpSpinsUsed}:${guard}`, numericIndices.length)
        ]
      chosenBuckets.add(pick)
    }

    scheduleTimeout(() => {
      const updated = bucketsRef.current.map((b) => {
        if (!chosenBuckets.has(b.index) || b.kind !== 'mult') return b
        return {
          ...b,
          currentMult: Math.min(MAX_PACHINKO_MULT, b.currentMult + seg.addMult),
          topUpAdded: b.topUpAdded + seg.addMult,
        }
      })
      bucketsRef.current = updated
      setBuckets(updated)
      setTopUpSpinning(false)
      setTopUpSpinsUsed((n) => n + 1)

      playSound('slotSpotDouble', { step: topUpSpinsUsed + 2 })
      const bucketLabels = Array.from(chosenBuckets)
        .sort((a, b) => a - b)
        .map((idx) => `#${idx + 1}`)
        .join(', ')
      const msg = `TOP-UP WHEEL HIT ${seg.label}! Boosted Buckets ${bucketLabels}!`
      setLastTopUpNote(msg)
      setHostCallout(`TOP-UP ${seg.label} ADDED TO 3 WALL BUCKETS!`)
      setStatusMessage(msg)
    }, turboMode ? 320 : 820)
  }, [phase, scheduleTimeout, topUpSpinning, topUpSpinsUsed, topUpWheelAngle, turboMode])

  // Trigger the Giant Wall Puck Drop!
  const handleLaunchWallDrop = useCallback(() => {
    if (phase !== 'top-up' || topUpSpinning || !activeBonusRef.current) return
    setPhase('dropping')
    setHostMood('tease')
    triggerHaptic('spinKick')
    setHostCallout('PUCK RELEASED — WATCH FOR THE GLOWING DOUBLE BUCKETS!')
    setStatusMessage('Golden plasma puck bouncing down the staggered crystal peg wall...')
    launchPhysicsPuck('initial')
  }, [launchPhysicsPuck, phase, topUpSpinning])

  // Reset back to Phase 1 Qualification Slot
  const handleBackToSlot = useCallback(() => {
    if (phase === 'dropping') return
    playSound('click')
    setPhase('slot')
    setHighlightedBucket(null)
    highlightedBucketRef.current = null
    setDoubleBannerText(null)
    const fresh = buildBuckets(1)
    bucketsRef.current = fresh
    setBuckets(fresh)
    setSlotBoostMult(1)
    setHostMood('idle')
    setHostCallout('QUALIFIER READY — SPIN FOR STICKY SCATTERS OR DIRECT DROP!')
    setStatusMessage('Spin the 5×3 Qualification Slot or trigger a Direct Pachinko Drop!')
  }, [phase])

  // Universal Spacebar = Spin Qualifier Slot or Drop Golden Puck (never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin) return
    if (phase === 'top-up') {
      if (!topUpSpinning && activeBonusRef.current) {
        handleLaunchWallDrop()
      }
      return
    }
    if (
      (phase === 'slot' || phase === 'settled') &&
      !slotSpinning &&
      baseStake > 0 &&
      baseStake <= balance
    ) {
      handleSpinQualifierSlot()
    }
  }, true)

  const direct15Cost = round2(baseStake * DIRECT_DROP_COST_MULT)
  const super40Cost = round2(baseStake * SUPER_DROP_COST_MULT)
  const topUpCost = round2(activeBaseStake * TOP_UP_COST_MULT)
  const maxWallMult = useMemo(
    () =>
      buckets.reduce(
        (mx, b) => (b.kind === 'mult' && b.currentMult > mx ? b.currentMult : mx),
        0,
      ),
    [buckets],
  )

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={phase === 'dropping' || phase === 'top-up' || slotSpinning}
      results={results}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1360px] flex-col gap-2 overflow-x-clip md:gap-2.5">
        {/* Studio Header: WebGL Live2D Host + Phase Stepper + Rolling Odometer + 20-Drop History Ribbon */}
        <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-amber-400/30 bg-[radial-gradient(circle_at_top_left,rgba(250,204,21,0.18),transparent_48%),radial-gradient(circle_at_top_right,rgba(232,121,249,0.16),transparent_45%),linear-gradient(180deg,#1a0f29_0%,#090a14_100%)] p-2 shadow-2xl sm:p-3 md:gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Compact WebGL <PixiLive2DMascot compactCameo /> Pachinko Studio Host */}
            {(() => {
              const activeCallout = hostHypeQuip ?? hostCallout
              const effectiveMood: PachinkoHostMood =
                hostHypeQuip !== null && hostMood === 'idle' ? 'celebrate' : hostMood
              const moodMeta = PACHINKO_MOOD_META[effectiveMood]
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
                      ? '#e879f9'
                      : '#facc15'
              return (
                <button
                  type="button"
                  onClick={handleHostHypeTap}
                  data-studio-host="crazy-pachinko"
                  data-host-mood={effectiveMood}
                  aria-label={`Miko, Pachinko Wall Host. ${activeCallout}. Tap to hype.`}
                  title="Tap Miko (Pachinko Host) to hype!"
                  style={{
                    borderColor: `${ringHex}75`,
                    boxShadow: isExcited
                      ? `0 0 20px ${ringHex}45, inset 0 1px 0 rgba(255,255,255,0.2)`
                      : '0 6px 16px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.12)',
                  }}
                  className="group relative flex min-w-0 max-w-full flex-1 cursor-pointer items-center gap-2 rounded-2xl border bg-[linear-gradient(145deg,rgba(46,14,42,0.94)_0%,rgba(16,8,24,0.97)_100%)] px-2 py-1.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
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
                          src="/assets/games/slots/mascots/miko-spirit.webp"
                          winPoseAsset="/assets/games/slots/mascots/miko-spirit-win.webp"
                          alt="Miko — Pachinko Wall Host"
                          mood={effectiveMood}
                          accentHex="#facc15"
                          secondaryHex="#e879f9"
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
                        Miko
                      </span>
                      <span className="shrink-0 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/18 px-1.5 py-0.5 text-[8.5px] font-black uppercase leading-none tracking-wider text-fuchsia-200">
                        Pachinko Host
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
                            backgroundColor: 'rgba(10, 6, 20, 0.88)',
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

              <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/45 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider">
                <span
                  className={
                    phase === 'slot' ? 'text-amber-300' : 'text-slate-500'
                  }
                >
                  1. Slot
                </span>
                <span className="text-slate-600">→</span>
                <span
                  className={
                    phase === 'top-up' ? 'text-cyan-300' : 'text-slate-500'
                  }
                >
                  Top-Up
                </span>
                <span className="text-slate-600">→</span>
                <span
                  className={
                    phase === 'dropping' || phase === 'settled'
                      ? 'text-fuchsia-300'
                      : 'text-slate-500'
                  }
                >
                  2. Wall
                </span>
              </div>

              <div
                className={`rounded-xl border px-3 py-1 text-right transition ${
                  lastReturnGc && lastReturnGc > 0
                    ? 'border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                    : 'border-amber-400/25 bg-black/45'
                }`}
              >
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Last Return
                </span>
                <strong className="text-xs font-black text-emerald-300 tabular-nums">
                  {lastReturnGc === null ? '—' : formatCompactGc(rollingReturnGc)}
                </strong>
              </div>
            </div>
          </div>

          {/* 20-Drop History Ribbon */}
          <div className="flex min-w-0 items-center gap-2 border-t border-white/10 pt-1.5">
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-amber-300/90">
              Last 20 Drops
            </span>
            <div
              aria-label="20-drop Crazy Pachinko history"
              className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto"
            >
              {dropHistory.length === 0 ? (
                <span className="truncate text-[11px] font-semibold text-slate-400">
                  Qualify via 3+ Sticky Scatters or launch a Direct Drop to populate the 20-drop ribbon
                </span>
              ) : (
                dropHistory.map((item) => (
                  <span
                    key={item.id}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-black tabular-nums ${
                      item.bucketMult >= 100
                        ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                        : item.doublesHit > 0
                          ? 'border-fuchsia-400 bg-fuchsia-500/25 text-fuchsia-100'
                          : 'border-cyan-400/50 bg-cyan-500/15 text-cyan-100'
                    }`}
                  >
                    <span>{item.bucketMult.toLocaleString()}×</span>
                    {item.doublesHit > 0 && (
                      <span className="rounded bg-fuchsia-500/80 px-1 text-[8.5px] text-white">
                        {item.doublesHit}×DBL
                      </span>
                    )}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Main Studio Arena: Left Giant 60fps Peg-Wall | Right Phase 1 Slot / Top-Up / Controls */}
        <div className="grid min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-12">
          {/* Giant 60fps Obsidian-and-Gold Physics Peg-Wall (7 cols on Desktop) */}
          <div
            className={`relative flex min-w-0 flex-col justify-between gap-2 rounded-2xl border-2 bg-[radial-gradient(circle_at_top,rgba(250,204,21,0.16),transparent_55%),linear-gradient(180deg,#120a21_0%,#070811_100%)] p-2.5 shadow-2xl transition lg:col-span-7 ${
              phase === 'dropping'
                ? 'order-1 border-amber-300/85 shadow-[0_0_38px_rgba(250,204,21,0.28)]'
                : phase === 'top-up'
                  ? 'order-1 border-cyan-400/70'
                  : 'order-2 border-amber-400/30 lg:order-1'
            }`}
          >
            {/* Wall Telemetry Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-amber-200">
                  <Crown className="h-3 w-3" />
                  Giant Pachinko Wall · 16 Buckets
                </span>
                {slotBoostMult > 1 && (
                  <span className="rounded-full bg-fuchsia-500/25 px-2 py-0.5 text-[10px] font-black text-fuchsia-200 ring-1 ring-fuchsia-400/60">
                    SLOT {slotBoostMult}× BOOST
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-[10.5px] font-black tabular-nums">
                {doublesHit > 0 && (
                  <span className="rounded-full bg-gradient-to-r from-fuchsia-500 to-amber-400 px-2 py-0.5 text-slate-950">
                    ⚡ {doublesHit}× DOUBLE
                  </span>
                )}
                <span className="text-slate-400">
                  Peak:{' '}
                  <strong className="text-amber-300">
                    {maxWallMult.toLocaleString()}×
                  </strong>
                </span>
              </div>
            </div>

            {/* 60fps Canvas 2D Physics Peg-Wall */}
            <motion.div
              key={`wall-shake-${doubleShakeSeq}`}
              animate={
                !reducedMotion && doubleShakeSeq > 0
                  ? { x: [0, -6, 6, -4, 4, -2, 0], y: [0, 3, -3, 2, -2, 0] }
                  : { x: 0, y: 0 }
              }
              transition={{ duration: 0.42, ease: 'easeOut' }}
              className="relative mx-auto w-full max-w-[360px] overflow-hidden rounded-xl border border-amber-400/30 bg-[#080712] md:max-w-[536px] xl:max-w-[576px]"
            >
              <canvas
                ref={canvasRef}
                aria-label="Crazy Pachinko 60fps physics peg wall with 16 multiplier buckets"
                className="block aspect-[640/548] w-full select-none"
              />

              {/* Golden Shockwave Ring Pulse Overlay on DOUBLE Hit */}
              <AnimatePresence>
                {doubleShakeSeq > 0 && doubleBannerText && (
                  <motion.div
                    key={`gold-shockwave-${doubleShakeSeq}`}
                    aria-hidden="true"
                    initial={{ opacity: 0.95, scale: 0.25 }}
                    animate={{ opacity: 0, scale: 1.55 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.72, ease: 'easeOut' }}
                    className="pointer-events-none absolute left-1/2 top-3/4 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-amber-300 shadow-[0_0_52px_rgba(253,224,71,0.95),inset_0_0_32px_rgba(253,224,71,0.65)]"
                  />
                )}
              </AnimatePresence>

              {/* Dramatic DOUBLE Cascade Neon Surge Overlay */}
              <AnimatePresence>
                {doubleBannerText && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.72 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 1.08 }}
                    transition={{ duration: 0.24 }}
                    className="pointer-events-none absolute inset-0 flex items-center justify-center bg-fuchsia-950/35 p-4"
                  >
                    <div className="rounded-2xl border-2 border-amber-300 bg-gradient-to-r from-fuchsia-700 via-purple-700 to-amber-600 px-5 py-3 text-center shadow-[0_0_45px_rgba(232,121,249,0.85)]">
                      <span className="block text-[10px] font-black uppercase tracking-[0.22em] text-amber-200">
                        SIGNATURE CASCADE
                      </span>
                      <strong className="text-lg font-black text-white sm:text-2xl">
                        {doubleBannerText}
                      </strong>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

            {/* Compact 16-Bucket High-Contrast Readout Strip (Guaranteed legibility on 390px iPhone!) */}
            <div className="grid grid-cols-8 gap-1 sm:grid-cols-[repeat(16,minmax(0,1fr))]">
              {buckets.map((b) => {
                const isHit = highlightedBucket === b.index
                return (
                  <div
                    key={b.index}
                    className={`flex flex-col items-center justify-center rounded-md border px-0.5 py-1 text-center font-black tabular-nums transition ${
                      isHit
                        ? 'scale-105 border-white bg-amber-300 text-slate-950 shadow-[0_0_14px_rgba(250,204,21,0.9)]'
                        : b.kind === 'double'
                          ? 'border-fuchsia-400/75 bg-fuchsia-600/35 text-fuchsia-100'
                          : b.currentMult >= 100
                            ? 'border-amber-400/70 bg-amber-500/25 text-amber-200'
                            : 'border-white/10 bg-slate-950/80 text-slate-200'
                    }`}
                  >
                    <span className="text-[9px] leading-tight">
                      {b.kind === 'double' ? 'DBL' : formatBucketShort(b.currentMult)}
                    </span>
                    {b.topUpAdded > 0 && b.kind === 'mult' && (
                      <span className="text-[7.5px] leading-none text-cyan-300">
                        +{b.topUpAdded}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Rolling Win Odometer Payout Banner (floating out-of-flow) + Wall Status Bar */}
            <div className="relative w-full">
              <AnimatePresence>
                {phase === 'settled' && lastReturnGc !== null && lastReturnGc > 0 && (
                  <motion.div
                    key={`cp-payout-${lastReturnGc}-${dropHistory.length}`}
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+6px)] z-30 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/60 bg-slate-950/92 px-3 py-1.5 shadow-[0_0_22px_rgba(16,185,129,0.35)] backdrop-blur-md"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-200">
                      <Trophy className="h-3.5 w-3.5 text-amber-300" />
                      Wall Payout
                    </span>
                    <strong className="text-sm font-black text-amber-300 tabular-nums sm:text-base">
                      +{formatCredits(rollingReturnGc)}
                      {lastWinMult > 0 && (
                        <span className="ml-1.5 text-[11px] text-emerald-300">
                          ({lastWinMult.toLocaleString()}×)
                        </span>
                      )}
                    </strong>
                  </motion.div>
                )}
              </AnimatePresence>
              <div className="rounded-xl border border-white/10 bg-slate-950/80 px-3 py-1.5 text-center text-[11.5px] font-bold text-slate-200">
                {statusMessage}
              </div>
            </div>
          </div>

          {/* Right Panel: Phase 1 Neon 5×3 Qualification Slot OR Phase 2 Top-Up & Drop Console (5 cols) */}
          <div
            className={`flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-xl sm:p-3 lg:col-span-5 ${
              phase === 'dropping' || phase === 'top-up' ? 'order-2' : 'order-1 lg:order-2'
            }`}
          >
            <AnimatePresence mode="wait">
              {phase === 'top-up' || phase === 'dropping' ? (
                <motion.div
                  key="top-up-console"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="flex flex-1 flex-col justify-between gap-3"
                >
                  {/* Top-Up Wheel Header */}
                  <div className="rounded-xl border border-cyan-400/45 bg-[radial-gradient(circle_at_top,rgba(34,211,238,0.18),transparent_60%),#090d1c] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-black uppercase tracking-[0.16em] text-cyan-300">
                        <Zap className="h-3.5 w-3.5 text-amber-300" />
                        Phase 2 · Optional Top-Up Wheel
                      </span>
                      <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                        {topUpSpinsUsed}/{MAX_TOP_UPS_PER_BONUS} Used
                      </span>
                    </div>

                    {/* Animated SVG Top-Up Wheel */}
                    <div className="my-3 flex flex-col items-center gap-2">
                      <div className="relative flex h-40 w-40 items-center justify-center">
                        {/* Pointer Triangle */}
                        <div className="pointer-events-none absolute -top-2 z-20 h-0 w-0 border-l-[8px] border-r-[8px] border-t-[14px] border-l-transparent border-r-transparent border-t-amber-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.9)]" />

                        <motion.svg
                          viewBox="0 0 200 200"
                          animate={{ rotate: topUpWheelAngle }}
                          transition={{
                            duration: turboMode ? 0.3 : 0.8,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="h-36 w-36 drop-shadow-[0_0_20px_rgba(34,211,238,0.35)]"
                          aria-label="Top-Up multiplier booster wheel"
                        >
                          {TOP_UP_WHEEL_SEGMENTS.map((seg, i) => {
                            const count = TOP_UP_WHEEL_SEGMENTS.length
                            const a0 = ((i / count) * 360 - 90) * (Math.PI / 180)
                            const a1 = (((i + 1) / count) * 360 - 90) * (Math.PI / 180)
                            const mid = (a0 + a1) / 2
                            const r = 92
                            const x0 = 100 + Math.cos(a0) * r
                            const y0 = 100 + Math.sin(a0) * r
                            const x1 = 100 + Math.cos(a1) * r
                            const y1 = 100 + Math.sin(a1) * r
                            const tx = 100 + Math.cos(mid) * 62
                            const ty = 100 + Math.sin(mid) * 62
                            return (
                              <g key={seg.label}>
                                <path
                                  d={`M 100 100 L ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1} Z`}
                                  fill={seg.color}
                                  stroke="#090d1c"
                                  strokeWidth="2.5"
                                />
                                <text
                                  x={tx}
                                  y={ty}
                                  fill="#ffffff"
                                  fontSize="13"
                                  fontWeight="900"
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                >
                                  {seg.label}
                                </text>
                              </g>
                            )
                          })}
                          <circle
                            cx="100"
                            cy="100"
                            r="26"
                            fill="#090d1c"
                            stroke="#fde047"
                            strokeWidth="3"
                          />
                          <text
                            x="100"
                            y="100"
                            fill="#fde047"
                            fontSize="11"
                            fontWeight="900"
                            textAnchor="middle"
                            dominantBaseline="central"
                          >
                            BOOST
                          </text>
                        </motion.svg>
                      </div>

                      <p className="text-center text-[11px] font-semibold text-slate-300">
                        {lastTopUpNote}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={
                        phase !== 'top-up' ||
                        topUpSpinning ||
                        topUpSpinsUsed >= MAX_TOP_UPS_PER_BONUS ||
                        topUpCost > balance
                      }
                      onClick={handleSpinTopUpWheel}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-300/60 bg-cyan-500/20 px-4 py-2.5 text-xs font-black text-cyan-100 transition hover:bg-cyan-500/30 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Zap className="h-4 w-4 text-amber-300" />
                      {topUpSpinning
                        ? 'Spinning Top-Up Wheel...'
                        : topUpSpinsUsed >= MAX_TOP_UPS_PER_BONUS
                          ? 'Max 5 Top-Ups Reached'
                          : `Spin Top-Up Wheel (+2×..+20×) · ${formatCompactGc(topUpCost)}`}
                    </button>
                  </div>

                  {/* Active Round Telemetry */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl border border-white/10 bg-[var(--bg-canvas)] p-2.5">
                      <span className="block text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                        Active Base Stake
                      </span>
                      <strong className="text-sm font-black text-white tabular-nums">
                        {formatCompactGc(activeBaseStake)}
                      </strong>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-[var(--bg-canvas)] p-2.5">
                      <span className="block text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                        Entry Mode
                      </span>
                      <strong className="text-sm font-black text-amber-300">
                        {entryMode === 'super-40x'
                          ? '40× Super Drop'
                          : entryMode === 'direct-15x'
                            ? '15× Direct Drop'
                            : '3+ Scatter Qual'}
                      </strong>
                    </div>
                  </div>

                  {/* Giant DROP PUCK CTA */}
                  <button
                    type="button"
                    disabled={phase !== 'top-up' || topUpSpinning}
                    onClick={handleLaunchWallDrop}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-fuchsia-400 to-cyan-400 px-5 py-3.5 text-sm font-black text-slate-950 shadow-[0_0_32px_rgba(250,204,21,0.45)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Flame className="h-4 w-4" />
                    <span>
                      {phase === 'dropping'
                        ? 'Plasma Puck In Flight...'
                        : 'DROP GOLDEN PUCK ON WALL!'}
                    </span>
                    <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                      Space
                    </kbd>
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="slot-console"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="flex flex-1 flex-col justify-between gap-3"
                >
                  {/* Phase 1: Neon 5×3 Qualification Slot */}
                  <div className="rounded-xl border border-fuchsia-400/35 bg-[radial-gradient(circle_at_top,rgba(232,121,249,0.16),transparent_60%),#0b0a18] p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-black uppercase tracking-[0.14em] text-fuchsia-300">
                        <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                        Phase 1 · 5×3 Qualifier Slot
                      </span>
                      <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-black text-amber-200 tabular-nums">
                        {stickyScatterCount > 0
                          ? `${stickyScatterCount} Sticky Nudging ↓`
                          : '3+ Scatters → Wall'}
                      </span>
                    </div>

                    {/* 5×3 Neon Reel Grid */}
                    <div
                      aria-label="5 by 3 Crazy Pachinko qualification slot reels"
                      className="grid grid-cols-5 gap-1.5 rounded-xl border border-white/10 bg-[#05060e] p-2 shadow-inner"
                    >
                      {slotGrid.map((row, rIdx) =>
                        row.map((cell, cIdx) => {
                          const spec = SLOT_SYMBOLS[cell.symbol]
                          const isScatter = cell.symbol === 'scatter'
                          return (
                            <motion.div
                              key={`${rIdx}-${cIdx}-${slotSpinsCount}`}
                              initial={
                                slotSpinning
                                  ? { y: -8, opacity: 0.4 }
                                  : cell.nudgedFromAbove
                                    ? { y: -14, scale: 0.96 }
                                    : { scale: 0.92, opacity: 0.85 }
                              }
                              animate={{ y: 0, scale: 1, opacity: 1 }}
                              transition={{
                                duration: turboMode ? 0.14 : 0.28,
                                delay: cIdx * (turboMode ? 0.015 : 0.035),
                              }}
                              style={{ background: spec.bg }}
                              className={`relative flex aspect-square flex-col items-center justify-center rounded-lg border text-center transition ${
                                cell.winning
                                  ? 'border-amber-300 shadow-[0_0_16px_rgba(250,204,21,0.75)]'
                                  : isScatter
                                    ? 'border-amber-400/80 shadow-[0_0_12px_rgba(234,179,8,0.4)]'
                                    : 'border-white/10'
                              }`}
                            >
                              <span
                                className="text-lg font-black leading-none sm:text-xl"
                                style={{ color: spec.color }}
                              >
                                {spec.glyph}
                              </span>
                              <span className="mt-0.5 text-[7.5px] font-black uppercase tracking-tight text-slate-200/90">
                                {isScatter ? 'SCATTER' : spec.label}
                              </span>

                              {isScatter && cell.scatterMult && (
                                <span className="absolute -right-1 -top-1 rounded-full bg-amber-300 px-1 py-0.5 text-[8px] font-black leading-none text-slate-950 shadow">
                                  {cell.scatterMult}×
                                </span>
                              )}

                              {cell.sticky && (
                                <span className="absolute bottom-0.5 rounded bg-fuchsia-500/85 px-1 text-[7px] font-black uppercase leading-tight text-white">
                                  ↓ STICKY
                                </span>
                              )}
                            </motion.div>
                          )
                        }),
                      )}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[10px] font-bold text-slate-400">
                      <span>Scatters nudge down 1 row per spin &amp; stay sticky!</span>
                      {lastSlotWinGc > 0 && (
                        <span className="font-black text-emerald-300 tabular-nums">
                          +{formatCompactGc(lastSlotWinGc)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Adaptive High-Roller Quick-Stake Selector */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">
                        Base Practice Stake ({balance >= 1_000_000 ? 'High-Roller' : 'Standard'})
                      </span>
                      <span className="text-[11px] font-black text-white tabular-nums">
                        {formatCompactGc(baseStake)}
                      </span>
                    </div>

                    <div
                      role="group"
                      aria-label="Adaptive high-roller quick stakes"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {quickStakes.map((opt) => {
                        const active = baseStake === opt.value
                        const unaffordable = opt.value > balance
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            disabled={slotSpinning || unaffordable}
                            onClick={() => handleSelectBaseStake(opt.value)}
                            aria-pressed={active}
                            title={`Set ${formatCredits(opt.value)} base stake`}
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-black tabular-nums transition disabled:cursor-not-allowed disabled:opacity-35 ${
                              active
                                ? 'border-amber-400 bg-amber-400/20 text-amber-200 shadow-[0_0_12px_rgba(250,204,21,0.35)]'
                                : opt.isPct
                                  ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-300 hover:border-emerald-300'
                                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-200 hover:border-fuchsia-400/60'
                            }`}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                      <button
                        type="button"
                        disabled={slotSpinning || baseStake <= 1}
                        onClick={() => handleSelectBaseStake(Math.max(1, round2(baseStake / 2)))}
                        className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1.5 text-[11px] font-extrabold text-slate-300 hover:text-white disabled:opacity-40"
                      >
                        ½
                      </button>
                      <button
                        type="button"
                        disabled={slotSpinning || baseStake * 2 > balance}
                        onClick={() => handleSelectBaseStake(round2(baseStake * 2))}
                        className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1.5 text-[11px] font-extrabold text-slate-300 hover:text-white disabled:opacity-40"
                      >
                        2×
                      </button>
                    </div>
                  </div>

                  {/* Primary Spin Qualifier + Direct Pachinko Drop Feature Entries */}
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={slotSpinning || baseStake <= 0 || baseStake > balance}
                      onClick={handleSpinQualifierSlot}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#a855f7] px-5 py-3 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.3)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Trophy className="h-4 w-4" />
                      <span>
                        {slotSpinning
                          ? 'Spinning 5×3 Reels...'
                          : `Spin Qualifier (${formatCompactGc(baseStake)})`}
                      </span>
                      <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                        Space
                      </kbd>
                    </button>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={slotSpinning || direct15Cost > balance}
                        onClick={() => handleDirectDrop('direct-15x')}
                        className="flex flex-col items-center justify-center rounded-xl border border-amber-400/60 bg-amber-500/15 px-3 py-2 text-center transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-200">
                          <Zap className="h-3.5 w-3.5" />
                          Direct Pachinko Drop (15×)
                        </span>
                        <span className="text-[10px] font-bold text-amber-100/80 tabular-nums">
                          Feature Entry · {formatCompactGc(direct15Cost)}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={slotSpinning || super40Cost > balance}
                        onClick={() => handleDirectDrop('super-40x')}
                        className="flex flex-col items-center justify-center rounded-xl border border-fuchsia-400/70 bg-gradient-to-r from-fuchsia-500/25 to-amber-500/20 px-3 py-2 text-center transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <span className="inline-flex items-center gap-1 text-[11px] font-black text-fuchsia-100">
                          <Flame className="h-3.5 w-3.5 text-amber-300" />
                          Super Drop (40×)
                        </span>
                        <span className="text-[10px] font-bold text-amber-200/90 tabular-nums">
                          Boosted Wall · {formatCompactGc(super40Cost)}
                        </span>
                      </button>
                    </div>

                    {phase === 'settled' && (
                      <button
                        type="button"
                        onClick={handleBackToSlot}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-slate-900/70 py-1.5 text-[11px] font-bold text-slate-300 hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset Wall Multipliers
                      </button>
                    )}

                    <div className="text-center text-[11px] font-semibold text-slate-400 tabular-nums">
                      Bankroll:{' '}
                      <strong title={formatCredits(balance)} className="text-white">
                        {formatCompactGc(balance)}
                      </strong>{' '}
                      · Virtual Practice Credits
                    </div>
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
              {quickStakes.map((opt) => {
                const active = baseStake === opt.value
                return (
                  <button
                    key={`mob-cp-${opt.label}`}
                    type="button"
                    disabled={slotSpinning || phase === 'dropping' || phase === 'top-up' || opt.value > balance}
                    onClick={() => handleSelectBaseStake(opt.value)}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-35 ${
                      active
                        ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
              {phase !== 'top-up' && phase !== 'dropping' && (
                <button
                  type="button"
                  disabled={slotSpinning || direct15Cost > balance}
                  onClick={() => {
                    triggerHaptic('spinKick')
                    handleDirectDrop('direct-15x')
                  }}
                  className="shrink-0 rounded-lg border border-amber-400/60 bg-amber-500/20 px-2 py-1 text-[10px] font-black text-amber-200 disabled:opacity-35"
                >
                  15× Drop
                </button>
              )}
            </div>
            <span className="shrink-0 rounded-lg border border-amber-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
              {formatCompactGc(baseStake)}
            </span>
          </div>

          {phase === 'top-up' || phase === 'dropping' ? (
            <button
              type="button"
              disabled={phase !== 'top-up' || topUpSpinning}
              onClick={handleLaunchWallDrop}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-fuchsia-400 to-cyan-400 px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(250,204,21,0.4)] active:scale-[0.98] disabled:opacity-50"
            >
              <Flame className="h-4 w-4" />
              <span>{phase === 'dropping' ? 'Puck Dropping...' : 'Drop Puck'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={slotSpinning || baseStake <= 0 || baseStake > balance}
              onClick={handleSpinQualifierSlot}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#a855f7] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(34,211,238,0.35)] active:scale-[0.98] disabled:opacity-45"
            >
              <Trophy className="h-4 w-4" />
              <span>
                {slotSpinning
                  ? 'Spinning Qualifier...'
                  : `Drop Puck · Spin (${formatCompactGc(baseStake)})`}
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
        gameSlug="crazy-pachinko"
        gameTitle="Crazy Pachinko Live"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

function impAt(puck: PuckState, offset: number): number {
  return puck.impulses[(puck.impulseCursor + offset) % puck.impulses.length] ?? 0
}

export default CrazyPachinkoGame
