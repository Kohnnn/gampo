import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Crown,
  Disc3,
  Flame,
  Heart,
  Music,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  Wine,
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
import type { BetResult, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'

type BetSpotId =
  | '1'
  | 'play'
  | 'funk'
  | 'time'
  | 'bar'
  | 'stayin-alive'
  | 'disco'
  | 'vip-disco'

type BonusSpotId = 'bar' | 'stayin-alive' | 'disco' | 'vip-disco'
type GamePhase = 'betting' | 'dropping' | 'spinning' | 'bonus' | 'settled'
type LadderTeam = 'cyan' | 'magenta' | 'gold'
type CompassDir = 'N' | 'S' | 'E' | 'W'

interface WheelSegment {
  index: number
  spotId: BetSpotId
  glyph: string
  label: string
  color: string
  glow: string
  textColor: string
  isBonus: boolean
}

interface SpotSpec {
  id: BetSpotId
  label: string
  short: string
  isBonus: boolean
  count: number
  baseReturnMult: number
  color: string
  accent: string
  payoutText: string
  subtitle: string
}

interface SegmentDrop {
  segmentIndex: number
  spotId: BetSpotId
  glyph: string
  multiplier: number
}

interface SpinHistoryItem {
  id: string
  spotId: BetSpotId
  glyph: string
  dropMult: number
  finalMult: number
  wonGc: number
}

interface QuickStakeOption {
  label: string
  value: number
  isPct?: boolean
}

interface BarDrink {
  id: number
  name: string
  color: string
  rimColor: string
  baseMult: number
  hasSplash: boolean
  finalMult: number
}

interface BarBonusState {
  kind: 'bar'
  drinks: BarDrink[]
  pickedIndex: number | null
  stage: 'pick' | 'pouring' | 'revealed'
  dropMult: number
}

interface StayinAliveDraw {
  id: number
  kind: 'step1' | 'step2' | 'stop'
  team?: LadderTeam
  label: string
}

interface StayinAliveBonusState {
  kind: 'stayin-alive'
  chosenTeam: LadderTeam
  stage: 'pick-team' | 'drawing' | 'revealed'
  positions: Record<LadderTeam, number>
  lives: number
  drawCount: number
  lastDraw: StayinAliveDraw | null
  dropMult: number
  finalMult: number | null
}

interface DanceTile {
  row: number
  col: number
  kind: 'mult' | 'double'
  value: number
  visited: boolean
}

interface DiscoFloorBonusState {
  kind: 'disco' | 'vip-disco'
  gridSize: 5 | 7
  tiles: DanceTile[]
  dancerRow: number
  dancerCol: number
  collectedMult: number
  stepCount: number
  turntableAngle: number
  lastDir: CompassDir | null
  lastEventText: string
  stage: 'ready' | 'dancing' | 'revealed'
  dropMult: number
  finalMult: number | null
}

type ActiveBonusState = BarBonusState | StayinAliveBonusState | DiscoFloorBonusState

const GAME_SLUG = 'funky-disco' as GameSlug
const BASE_RTP_PCT = 96.0
const MAX_BONUS_MULT = 5000

const SPOTS: readonly SpotSpec[] = [
  {
    id: '1',
    label: '1×',
    short: '1',
    isBonus: false,
    count: 28,
    baseReturnMult: 2,
    color: '#38bdf8',
    accent: '#0284c7',
    payoutText: 'Pays 2× (1:1)',
    subtitle: '28 LED Wedges',
  },
  {
    id: 'play',
    label: 'PLAY',
    short: 'PLAY',
    isBonus: false,
    count: 8,
    baseReturnMult: 7,
    color: '#22d3ee',
    accent: '#0891b2',
    payoutText: 'Pays 7× (6:1)',
    subtitle: 'P · L · A · Y (×2)',
  },
  {
    id: 'funk',
    label: 'FUNK',
    short: 'FUNK',
    isBonus: false,
    count: 8,
    baseReturnMult: 7,
    color: '#e879f9',
    accent: '#a21caf',
    payoutText: 'Pays 7× (6:1)',
    subtitle: 'F · U · N · K (×2)',
  },
  {
    id: 'time',
    label: 'TIME',
    short: 'TIME',
    isBonus: false,
    count: 8,
    baseReturnMult: 7,
    color: '#a3e635',
    accent: '#4d7c0f',
    payoutText: 'Pays 7× (6:1)',
    subtitle: 'T · I · M · E (×2)',
  },
  {
    id: 'bar',
    label: 'BAR',
    short: 'BAR',
    isBonus: true,
    count: 6,
    baseReturnMult: 1,
    color: '#fb923c',
    accent: '#c2410c',
    payoutText: '5×–100×',
    subtitle: 'Robot Bartender Pick',
  },
  {
    id: 'stayin-alive',
    label: "STAYIN' ALIVE",
    short: 'ALIVE',
    isBonus: true,
    count: 2,
    baseReturnMult: 1,
    color: '#f43f5e',
    accent: '#be123c',
    payoutText: 'Up to 500×',
    subtitle: '20-Step Neon Ladder',
  },
  {
    id: 'disco',
    label: 'DISCO',
    short: 'DISCO',
    isBonus: true,
    count: 3,
    baseReturnMult: 1,
    color: '#a855f7',
    accent: '#6d28d9',
    payoutText: '5×5 Dance Floor',
    subtitle: 'Vinyl DJ Grid + 2×',
  },
  {
    id: 'vip-disco',
    label: 'VIP DISCO',
    short: 'VIP',
    isBonus: true,
    count: 1,
    baseReturnMult: 1,
    color: '#facc15',
    accent: '#b45309',
    payoutText: 'Up to 5,000×',
    subtitle: '7×7 Golden Floor',
  },
]

const SPOT_BY_ID: Record<BetSpotId, SpotSpec> = Object.fromEntries(
  SPOTS.map((s) => [s.id, s]),
) as Record<BetSpotId, SpotSpec>

const BONUS_SPOTS: readonly BonusSpotId[] = ['bar', 'stayin-alive', 'disco', 'vip-disco']

// Weighted DigiWheel pre-spin multiplier pool (2× to 50×)
const DIGI_DROP_POOL = [
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  3, 3, 3, 3, 3, 3,
  4, 4, 4,
  5, 5, 5,
  8, 10, 15, 25, 50,
] as const

const BAR_DRINK_MULT_POOL = [5, 8, 10, 12, 15, 18, 20, 25, 30, 40, 50] as const

const STAYIN_ALIVE_LADDER = [
  5, 7, 10, 12, 15,
  20, 25, 35, 45, 60,
  75, 100, 125, 150, 200,
  250, 300, 350, 425, 500,
] as const

const DISCO_TILE_POOL = [2, 3, 4, 5, 6, 8, 10, 15, 25] as const
const VIP_DISCO_TILE_POOL = [5, 10, 15, 20, 25, 40, 50, 75, 100] as const

const COMPASS_DIRS: readonly CompassDir[] = ['N', 'E', 'S', 'W']
const DIR_DELTAS: Record<CompassDir, { dr: number; dc: number; deg: number; label: string }> = {
  N: { dr: -1, dc: 0, deg: 0, label: 'NORTH ↑' },
  E: { dr: 0, dc: 1, deg: 90, label: 'EAST →' },
  S: { dr: 1, dc: 0, deg: 180, label: 'SOUTH ↓' },
  W: { dr: 0, dc: -1, deg: 270, label: 'WEST ←' },
}

// Pure deterministic 64-segment builder:
// 28 × '1', 8 × PLAY (P,L,A,Y ×2), 8 × FUNK (F,U,N,K ×2), 8 × TIME (T,I,M,E ×2),
// 6 × BAR, 3 × DISCO, 2 × STAYIN' ALIVE, 1 × VIP DISCO = 64 segments exact.
function buildDigiWheelSegments(): readonly WheelSegment[] {
  const bonusPlacements: Record<number, BonusSpotId> = {
    0: 'vip-disco',
    5: 'bar',
    10: 'disco',
    16: 'bar',
    21: 'stayin-alive',
    26: 'bar',
    32: 'disco',
    37: 'bar',
    42: 'bar',
    48: 'disco',
    53: 'stayin-alive',
    58: 'bar',
  }

  const letterSequence: Array<{ glyph: string; spotId: 'play' | 'funk' | 'time' }> = [
    { glyph: 'P', spotId: 'play' },
    { glyph: 'F', spotId: 'funk' },
    { glyph: 'T', spotId: 'time' },
    { glyph: 'L', spotId: 'play' },
    { glyph: 'U', spotId: 'funk' },
    { glyph: 'I', spotId: 'time' },
    { glyph: 'A', spotId: 'play' },
    { glyph: 'N', spotId: 'funk' },
    { glyph: 'M', spotId: 'time' },
    { glyph: 'Y', spotId: 'play' },
    { glyph: 'K', spotId: 'funk' },
    { glyph: 'E', spotId: 'time' },
    { glyph: 'P', spotId: 'play' },
    { glyph: 'F', spotId: 'funk' },
    { glyph: 'T', spotId: 'time' },
    { glyph: 'L', spotId: 'play' },
    { glyph: 'U', spotId: 'funk' },
    { glyph: 'I', spotId: 'time' },
    { glyph: 'A', spotId: 'play' },
    { glyph: 'N', spotId: 'funk' },
    { glyph: 'M', spotId: 'time' },
    { glyph: 'Y', spotId: 'play' },
    { glyph: 'K', spotId: 'funk' },
    { glyph: 'E', spotId: 'time' },
  ]

  const out: WheelSegment[] = []
  let nonBonusIdx = 0
  let letterCursor = 0

  for (let i = 0; i < 64; i += 1) {
    const bonusId = bonusPlacements[i]
    if (bonusId) {
      const spec = SPOT_BY_ID[bonusId]
      out.push({
        index: i,
        spotId: bonusId,
        glyph: spec.short,
        label: spec.label,
        color: spec.color,
        glow: spec.accent,
        textColor: bonusId === 'vip-disco' ? '#1c1002' : '#ffffff',
        isBonus: true,
      })
      continue
    }

    // Out of 52 non-bonus slots: 26 even slots + 2 extra odd slots (13, 39) => 28 '1's, 24 letters
    const isNumberOne = nonBonusIdx % 2 === 0 || nonBonusIdx === 13 || nonBonusIdx === 39
    nonBonusIdx += 1

    if (isNumberOne) {
      out.push({
        index: i,
        spotId: '1',
        glyph: '1',
        label: '1×',
        color: '#1e3a8a',
        glow: '#38bdf8',
        textColor: '#e0f2fe',
        isBonus: false,
      })
    } else {
      const letter = letterSequence[letterCursor]
      letterCursor += 1
      const spec = SPOT_BY_ID[letter.spotId]
      out.push({
        index: i,
        spotId: letter.spotId,
        glyph: letter.glyph,
        label: `${spec.label} (${letter.glyph})`,
        color: spec.color,
        glow: spec.accent,
        textColor: '#050814',
        isBonus: false,
      })
    }
  }

  return out
}

const WHEEL_SEGMENTS: readonly WheelSegment[] = buildDigiWheelSegments()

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

function easeOutDiscoWheel(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  const base = 1 - Math.pow(1 - clamped, 4.35)
  const settle = clamped > 0.89 ? Math.sin(((clamped - 0.89) / 0.11) * Math.PI) * 0.0024 : 0
  return base + settle
}

function buildDanceFloorTiles(size: 5 | 7, dropMult: number, scopePrefix: string): DanceTile[] {
  const total = size * size
  const centerIdx = Math.floor(size / 2) * size + Math.floor(size / 2)
  const doubleCount = size === 7 ? 6 : 3
  const doubleIndices = new Set<number>()

  let guard = 0
  while (doubleIndices.size < doubleCount && guard < 40) {
    guard += 1
    const candidate = drawInt(`${scopePrefix}:dbl:${guard}`, total)
    if (candidate !== centerIdx) {
      doubleIndices.add(candidate)
    }
  }

  const pool = size === 7 ? VIP_DISCO_TILE_POOL : DISCO_TILE_POOL
  const tiles: DanceTile[] = []
  for (let i = 0; i < total; i += 1) {
    const row = Math.floor(i / size)
    const col = i % size
    if (doubleIndices.has(i)) {
      tiles.push({
        row,
        col,
        kind: 'double',
        value: 2,
        visited: false,
      })
    } else {
      const raw = pool[drawInt(`${scopePrefix}:tile:${i}`, pool.length)]
      tiles.push({
        row,
        col,
        kind: 'mult',
        value: Math.min(MAX_BONUS_MULT, raw * dropMult),
        visited: i === centerIdx,
      })
    }
  }
  return tiles
}

function drawDigiWheelCanvas(
  canvas: HTMLCanvasElement,
  rotation: number,
  flapperAngle: number,
  ledPhase: number,
  dropsByIndex: ReadonlyMap<number, number>,
  highlightedIndex: number | null,
  centerTitle: string,
  centerSub: string,
  isSpinning: boolean,
  strobeFlash = false,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const cssSize = Math.max(220, canvas.clientWidth || 360)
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
  const outerR = cssSize * 0.482
  const bezelR = cssSize * 0.448
  const wheelR = cssSize * 0.432
  const hubR = cssSize * 0.145
  const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length

  // Outer Disco Club Halo (vivid neon strobe boost during multiplier drop ignition!)
  const haloGrad = ctx.createRadialGradient(cx, cy, wheelR * 0.82, cx, cy, outerR)
  if (strobeFlash) {
    haloGrad.addColorStop(0, 'rgba(254, 240, 138, 0.72)')
    haloGrad.addColorStop(0.45, 'rgba(232, 121, 249, 0.52)')
    haloGrad.addColorStop(0.78, 'rgba(34, 211, 238, 0.34)')
    haloGrad.addColorStop(1, 'rgba(10, 8, 28, 0)')
  } else {
    haloGrad.addColorStop(0, 'rgba(232, 121, 249, 0.28)')
    haloGrad.addColorStop(0.55, 'rgba(34, 211, 238, 0.16)')
    haloGrad.addColorStop(1, 'rgba(10, 8, 28, 0)')
  }
  ctx.beginPath()
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2)
  ctx.fillStyle = haloGrad
  ctx.fill()

  // Dark Chrome LED Bezel Ring
  const rimGrad = ctx.createRadialGradient(cx, cy, wheelR, cx, cy, bezelR)
  rimGrad.addColorStop(0, '#0f172a')
  rimGrad.addColorStop(0.5, strobeFlash ? '#86198f' : '#3b0764')
  rimGrad.addColorStop(0.82, strobeFlash ? '#0e7490' : '#1e1b4b')
  rimGrad.addColorStop(1, '#09071a')
  ctx.beginPath()
  ctx.arc(cx, cy, bezelR, 0, Math.PI * 2)
  ctx.fillStyle = rimGrad
  ctx.fill()
  ctx.lineWidth = strobeFlash ? 3.8 : 2.2
  ctx.strokeStyle = strobeFlash ? '#fef08a' : isSpinning ? '#22d3ee' : '#e879f9'
  ctx.stroke()

  // 32 Chasing Neon Disco Bulbs on Bezel
  const bulbCount = 32
  const bulbOrbit = (bezelR + wheelR) * 0.503
  const bulbPalette = ['#22d3ee', '#e879f9', '#facc15', '#a3e635']
  for (let b = 0; b < bulbCount; b += 1) {
    const a = (b / bulbCount) * Math.PI * 2 - Math.PI / 2
    const bx = cx + Math.cos(a) * bulbOrbit
    const by = cy + Math.sin(a) * bulbOrbit
    const lit = (b + ledPhase) % 2 === 0
    ctx.beginPath()
    ctx.arc(bx, by, lit ? 2.7 : 1.8, 0, Math.PI * 2)
    ctx.fillStyle = lit ? bulbPalette[(b + ledPhase) % bulbPalette.length] : 'rgba(148, 163, 184, 0.28)'
    ctx.fill()
  }

  // Draw all 64 DigiWheel LED Segments
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const seg = WHEEL_SEGMENTS[i]
    const startA = -Math.PI / 2 + rotation + i * sliceAngle - sliceAngle / 2
    const endA = startA + sliceAngle
    const midA = (startA + endA) / 2
    const dropMult = dropsByIndex.get(i)
    const isHit = highlightedIndex === i

    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, wheelR, startA, endA)
    ctx.closePath()

    const segGrad = ctx.createRadialGradient(cx, cy, hubR, cx, cy, wheelR)
    if (isHit) {
      segGrad.addColorStop(0, '#fef08a')
      segGrad.addColorStop(0.55, seg.color)
      segGrad.addColorStop(1, '#ffffff')
    } else if (dropMult) {
      segGrad.addColorStop(0, '#1e1b4b')
      segGrad.addColorStop(0.45, seg.color)
      segGrad.addColorStop(1, '#fef08a')
    } else if (seg.spotId === '1') {
      segGrad.addColorStop(0, '#0f172a')
      segGrad.addColorStop(0.65, '#172554')
      segGrad.addColorStop(1, '#1d4ed8')
    } else if (seg.spotId === 'vip-disco') {
      segGrad.addColorStop(0, '#b45309')
      segGrad.addColorStop(0.55, '#facc15')
      segGrad.addColorStop(1, '#fef08a')
    } else {
      segGrad.addColorStop(0, seg.glow)
      segGrad.addColorStop(0.82, seg.color)
      segGrad.addColorStop(1, seg.color)
    }
    ctx.fillStyle = segGrad
    ctx.fill()

    ctx.lineWidth = dropMult || isHit ? 1.35 : 0.6
    ctx.strokeStyle = isHit
      ? '#ffffff'
      : dropMult
        ? '#fef08a'
        : 'rgba(6, 10, 26, 0.82)'
    ctx.stroke()

    // Segment LED Glyph near outer edge
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(midA)
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = dropMult && seg.spotId === '1' ? '#ffffff' : seg.textColor
    const fontPx = Math.max(
      6.5,
      Math.round(cssSize * (seg.glyph.length > 2 ? 0.0175 : seg.spotId === '1' ? 0.024 : 0.026)),
    )
    ctx.font = `900 ${fontPx}px ui-sans-serif, system-ui, sans-serif`
    ctx.fillText(seg.glyph, wheelR - 8, 0)

    // Pre-Spin DigiWheel Multiplier Badge stamped radially inside boosted wedge
    if (dropMult) {
      const badgeR = wheelR * 0.67
      ctx.beginPath()
      ctx.roundRect(badgeR - 18, -5.5, 22, 11, 4)
      ctx.fillStyle = '#09071a'
      ctx.fill()
      ctx.lineWidth = 1
      ctx.strokeStyle = '#fef08a'
      ctx.stroke()

      ctx.fillStyle = '#fef08a'
      ctx.textAlign = 'center'
      ctx.font = `900 ${Math.max(6.5, Math.round(cssSize * 0.019))}px ui-sans-serif, system-ui, sans-serif`
      ctx.fillText(`${dropMult}×`, badgeR - 7, 0.5)
    }
    ctx.restore()
  }

  // Outer Chrome LED Pins (64 micro-pegs)
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const pegA = -Math.PI / 2 + rotation + i * sliceAngle + sliceAngle / 2
    const px = cx + Math.cos(pegA) * (wheelR - 2.5)
    const py = cy + Math.sin(pegA) * (wheelR - 2.5)
    ctx.beginPath()
    ctx.arc(px, py, 1.75, 0, Math.PI * 2)
    ctx.fillStyle = '#e0f2fe'
    ctx.fill()
  }

  // Inner Rotating Disco Mirror-Ball Hub
  const hubGrad = ctx.createRadialGradient(cx - hubR * 0.3, cy - hubR * 0.3, 3, cx, cy, hubR)
  hubGrad.addColorStop(0, '#312e81')
  hubGrad.addColorStop(0.55, '#0f172a')
  hubGrad.addColorStop(1, '#030712')
  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.fillStyle = hubGrad
  ctx.fill()

  // Subtle mirror facets inside the hub
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, hubR - 2, 0, Math.PI * 2)
  ctx.clip()
  const facetStep = hubR * 0.42
  const shift = ((rotation * 24) % facetStep + facetStep) % facetStep
  ctx.strokeStyle = 'rgba(232, 121, 249, 0.18)'
  ctx.lineWidth = 0.8
  for (let fx = cx - hubR - facetStep; fx <= cx + hubR + facetStep; fx += facetStep) {
    ctx.beginPath()
    ctx.moveTo(fx + shift, cy - hubR)
    ctx.lineTo(fx + shift, cy + hubR)
    ctx.stroke()
  }
  for (let fy = cy - hubR; fy <= cy + hubR; fy += facetStep) {
    ctx.beginPath()
    ctx.moveTo(cx - hubR, fy)
    ctx.lineTo(cx + hubR, fy)
    ctx.stroke()
  }
  ctx.restore()

  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.lineWidth = 3.2
  ctx.strokeStyle = '#e879f9'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fef08a'
  ctx.font = `900 ${Math.max(11, Math.round(cssSize * 0.043))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(centerTitle, cx, cy - 6)
  ctx.fillStyle = '#67e8f9'
  ctx.font = `800 ${Math.max(7.5, Math.round(cssSize * 0.022))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(centerSub, cx, cy + 11)

  // 12-o'clock Neon Laser Flapper Pointer
  ctx.save()
  ctx.translate(cx, cy - bezelR + 2)
  ctx.rotate(flapperAngle)
  ctx.beginPath()
  ctx.moveTo(-9, -4)
  ctx.lineTo(9, -4)
  ctx.lineTo(0, 23)
  ctx.closePath()
  const ptrGrad = ctx.createLinearGradient(0, -4, 0, 23)
  ptrGrad.addColorStop(0, '#fef08a')
  ptrGrad.addColorStop(0.5, '#e879f9')
  ptrGrad.addColorStop(1, '#22d3ee')
  ctx.fillStyle = ptrGrad
  ctx.fill()
  ctx.lineWidth = 1.6
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 4, 0, Math.PI * 2)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.restore()

  ctx.restore()
}

interface ChromeBartenderStageCanvasProps {
  stage: BarBonusState['stage']
  pickedIndex: number | null
  dropMult: number
  reducedMotion: boolean
}

function drawRoundedPanel(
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

function ChromeBartenderStageCanvas({
  stage,
  pickedIndex,
  dropMult,
  reducedMotion,
}: ChromeBartenderStageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId: number | null = null
    let cssW = 240
    let cssH = 96

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect()
      cssW = rect.width > 8 ? rect.width : 240
      cssH = rect.height > 8 ? rect.height : 96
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
      const t = reducedMotion ? 0.65 : now * 0.001
      const sx = cssW / 240
      const sy = cssH / 100

      ctx.save()
      ctx.clearRect(0, 0, cssW, cssH)
      ctx.scale(sx, sy)

      // Ambient disco neon stage glow
      const stageGlow = ctx.createRadialGradient(120, 46, 8, 120, 50, 120)
      if (stage === 'revealed') {
        stageGlow.addColorStop(0, 'rgba(250, 204, 21, 0.28)')
        stageGlow.addColorStop(0.5, 'rgba(232, 121, 249, 0.16)')
      } else if (stage === 'pouring') {
        stageGlow.addColorStop(0, 'rgba(34, 211, 238, 0.3)')
        stageGlow.addColorStop(0.5, 'rgba(232, 121, 249, 0.18)')
      } else {
        stageGlow.addColorStop(0, 'rgba(232, 121, 249, 0.22)')
        stageGlow.addColorStop(0.55, 'rgba(34, 211, 238, 0.1)')
      }
      stageGlow.addColorStop(1, 'rgba(10, 9, 26, 0)')
      ctx.fillStyle = stageGlow
      ctx.fillRect(0, 0, 240, 100)

      // Cocktail Laser Beams reacting to activeBonus.stage
      const targetLaneX =
        pickedIndex === 0 ? 44 : pickedIndex === 2 ? 196 : 120
      const laserCount = stage === 'revealed' ? 6 : 4
      for (let i = 0; i < laserCount; i += 1) {
        const originX = i % 2 === 0 ? 18 : 222
        const originY = 6
        let aimX = 40 + i * 52 + Math.sin(t * 2.1 + i * 1.3) * 28
        let aimY = 98
        if (stage === 'pouring') {
          aimX = targetLaneX + Math.sin(t * 7.5 + i * 1.7) * 16
          aimY = 100
        } else if (stage === 'revealed') {
          aimX = 24 + i * 38 + Math.cos(t * 4.4 + i) * 22
          aimY = 100
        }

        const beamGrad = ctx.createLinearGradient(originX, originY, aimX, aimY)
        const beamColor =
          stage === 'revealed'
            ? i % 2 === 0
              ? '250, 204, 21'
              : '232, 121, 249'
            : i % 2 === 0
              ? '34, 211, 238'
              : '232, 121, 249'
        beamGrad.addColorStop(0, `rgba(${beamColor}, 0.55)`)
        beamGrad.addColorStop(0.7, `rgba(${beamColor}, 0.18)`)
        beamGrad.addColorStop(1, `rgba(${beamColor}, 0)`)

        ctx.beginPath()
        ctx.moveTo(originX, originY)
        ctx.lineTo(aimX - 11, aimY)
        ctx.lineTo(aimX + 11, aimY)
        ctx.closePath()
        ctx.fillStyle = beamGrad
        ctx.fill()
      }

      // Animated Pulsing Disco Equalizer Bars flanking left & right
      const barCount = 16
      const barSpeed = stage === 'pouring' ? 7.8 : stage === 'revealed' ? 6.2 : 3.2
      for (let b = 0; b < barCount; b += 1) {
        const isLeft = b < 8
        const idx = isLeft ? b : b - 8
        const bx = isLeft ? 10 + idx * 8.4 : 164 + idx * 8.4
        const wave =
          0.5 +
          0.5 * Math.sin(t * barSpeed + b * 0.72) * Math.cos(t * (barSpeed * 0.45) + idx * 0.5)
        const boost = stage === 'pouring' ? 0.32 : stage === 'revealed' ? 0.4 : 0.12
        const segments = Math.max(2, Math.min(8, Math.round((0.25 + wave * 0.65 + boost) * 7.5)))
        for (let seg = 0; seg < segments; seg += 1) {
          const syPos = 72 - seg * 6.5
          const col =
            seg >= 6
              ? '#fde047'
              : seg >= 3
                ? '#e879f9'
                : '#22d3ee'
          ctx.fillStyle = col
          ctx.globalAlpha = 0.42 + (seg / 8) * 0.55
          ctx.fillRect(bx, syPos, 5.4, 4.2)
        }
      }
      ctx.globalAlpha = 1

      // Sleek Chrome Robot Bartender (Centered)
      const headBob = reducedMotion
        ? 0
        : stage === 'pouring'
          ? Math.sin(t * 9) * 1.8
          : Math.sin(t * 3.1) * 1.4
      const headTilt =
        stage === 'pouring'
          ? (pickedIndex === 0 ? -0.14 : pickedIndex === 2 ? 0.14 : 0)
          : reducedMotion
            ? 0
            : Math.sin(t * 1.8) * 0.05

      // Chrome Shoulders & Torso Arch
      const torsoGrad = ctx.createLinearGradient(76, 54, 164, 78)
      torsoGrad.addColorStop(0, '#475569')
      torsoGrad.addColorStop(0.28, '#f1f5f9')
      torsoGrad.addColorStop(0.55, '#64748b')
      torsoGrad.addColorStop(0.82, '#cbd5e1')
      torsoGrad.addColorStop(1, '#1e293b')

      ctx.beginPath()
      ctx.moveTo(78, 76)
      ctx.bezierCurveTo(78, 56, 162, 56, 162, 76)
      ctx.closePath()
      ctx.fillStyle = torsoGrad
      ctx.fill()
      ctx.lineWidth = 1.4
      ctx.strokeStyle = '#22d3ee'
      ctx.stroke()

      // Chest Hologram Bowtie / Equalizer Crest
      ctx.beginPath()
      ctx.moveTo(112, 65)
      ctx.lineTo(120, 69)
      ctx.lineTo(128, 65)
      ctx.lineTo(128, 73)
      ctx.lineTo(120, 69)
      ctx.lineTo(112, 73)
      ctx.closePath()
      ctx.fillStyle = stage === 'revealed' ? '#fde047' : '#e879f9'
      ctx.fill()

      // Articulated Head with Holographic Visor
      ctx.save()
      ctx.translate(120, 36 + headBob)
      ctx.rotate(headTilt)

      // Golden Disco Antenna Beacon
      ctx.strokeStyle = '#fde047'
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.moveTo(0, -21)
      ctx.lineTo(0, -30)
      ctx.stroke()

      const beaconPulse = reducedMotion ? 1 : 0.75 + 0.35 * Math.sin(t * 7)
      const beaconGlow = ctx.createRadialGradient(0, -31, 1, 0, -31, 10 * beaconPulse)
      beaconGlow.addColorStop(0, '#fef08a')
      beaconGlow.addColorStop(0.5, 'rgba(250, 204, 21, 0.45)')
      beaconGlow.addColorStop(1, 'rgba(250, 204, 21, 0)')
      ctx.fillStyle = beaconGlow
      ctx.beginPath()
      ctx.arc(0, -31, 10 * beaconPulse, 0, Math.PI * 2)
      ctx.fill()

      ctx.beginPath()
      ctx.arc(0, -31, 3.2, 0, Math.PI * 2)
      ctx.fillStyle = '#fef9c3'
      ctx.fill()

      // Liquid-Chrome Head Shell
      const headGrad = ctx.createLinearGradient(-30, -20, 30, 20)
      headGrad.addColorStop(0, '#f8fafc')
      headGrad.addColorStop(0.32, '#94a3b8')
      headGrad.addColorStop(0.55, '#e2e8f0')
      headGrad.addColorStop(0.85, '#334155')
      headGrad.addColorStop(1, '#64748b')

      drawRoundedPanel(ctx, -30, -21, 60, 40, 12)
      ctx.fillStyle = headGrad
      ctx.fill()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = stage === 'revealed' ? '#fde047' : '#f0abfc'
      ctx.stroke()

      // Overhead chrome highlight strip
      drawRoundedPanel(ctx, -23, -18, 46, 5, 3)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
      ctx.fill()

      // Deep Obsidian Holographic Visor Screen
      drawRoundedPanel(ctx, -22, -9, 44, 18, 7)
      ctx.fillStyle = '#070514'
      ctx.fill()
      ctx.lineWidth = 1.3
      ctx.strokeStyle = '#22d3ee'
      ctx.stroke()

      // Visor Hologram Eyes & Waveform Scanline
      ctx.save()
      drawRoundedPanel(ctx, -21, -8, 42, 16, 6)
      ctx.clip()

      // Hologram scanlines
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)'
      ctx.lineWidth = 0.8
      for (let syLine = -6; syLine <= 8; syLine += 3) {
        ctx.beginPath()
        ctx.moveTo(-21, syLine)
        ctx.lineTo(21, syLine)
        ctx.stroke()
      }

      if (stage === 'revealed') {
        // Joyful Golden Star-Eyes + Victory Waveform
        for (const ex of [-10, 10]) {
          ctx.beginPath()
          ctx.arc(ex, 0, 5.2, 0, Math.PI * 2)
          ctx.fillStyle = 'rgba(250, 204, 21, 0.25)'
          ctx.fill()
          ctx.fillStyle = '#fef08a'
          ctx.beginPath()
          ctx.moveTo(ex, -4.5)
          ctx.lineTo(ex + 1.5, -1.2)
          ctx.lineTo(ex + 4.5, 0)
          ctx.lineTo(ex + 1.5, 1.2)
          ctx.lineTo(ex, 4.5)
          ctx.lineTo(ex - 1.5, 1.2)
          ctx.lineTo(ex - 4.5, 0)
          ctx.lineTo(ex - 1.5, -1.2)
          ctx.closePath()
          ctx.fill()
        }
      } else {
        // Scanning Dual Hologram Cyber-Eyes + Audio Wave
        const scanOffset =
          stage === 'pouring'
            ? (pickedIndex === 0 ? -4 : pickedIndex === 2 ? 4 : 0)
            : Math.sin(t * 2.4) * 3.5

        ctx.beginPath()
        for (let wx = -19; wx <= 19; wx += 2) {
          const amp = stage === 'pouring' ? 4.4 : 2.2
          const wy = Math.sin(wx * 0.45 + t * (stage === 'pouring' ? 14 : 6)) * amp
          if (wx === -19) ctx.moveTo(wx, wy)
          else ctx.lineTo(wx, wy)
        }
        ctx.strokeStyle = stage === 'pouring' ? 'rgba(250, 204, 21, 0.7)' : 'rgba(232, 121, 249, 0.55)'
        ctx.lineWidth = 1.2
        ctx.stroke()

        for (const [ex, col] of [
          [-9 + scanOffset, '#22d3ee'],
          [9 + scanOffset, '#e879f9'],
        ] as const) {
          ctx.beginPath()
          ctx.arc(ex, 0, 5.4, 0, Math.PI * 2)
          ctx.fillStyle = col === '#22d3ee' ? 'rgba(34,211,238,0.28)' : 'rgba(232,121,249,0.28)'
          ctx.fill()
          ctx.beginPath()
          ctx.arc(ex, 0, 3.1, 0, Math.PI * 2)
          ctx.fillStyle = col
          ctx.fill()
          ctx.beginPath()
          ctx.arc(ex - 1, -1, 1, 0, Math.PI * 2)
          ctx.fillStyle = '#ffffff'
          ctx.fill()
        }
      }
      ctx.restore() // end visor clip
      ctx.restore() // end head transform

      // Neon Disco Bar Counter Foreground
      drawRoundedPanel(ctx, 14, 76, 212, 18, 6)
      const barGrad = ctx.createLinearGradient(14, 76, 14, 94)
      barGrad.addColorStop(0, '#312e81')
      barGrad.addColorStop(0.45, '#1e1b4b')
      barGrad.addColorStop(1, '#0b0920')
      ctx.fillStyle = barGrad
      ctx.fill()
      ctx.lineWidth = 1.6
      ctx.strokeStyle = stage === 'revealed' ? '#fde047' : '#22d3ee'
      ctx.stroke()

      // Glowing Neon Under-Counter Trim Strip
      const stripGrad = ctx.createLinearGradient(22, 85, 218, 85)
      stripGrad.addColorStop(0, '#22d3ee')
      stripGrad.addColorStop(0.5, '#e879f9')
      stripGrad.addColorStop(1, '#fde047')
      ctx.fillStyle = stripGrad
      ctx.fillRect(24, 83.5, 192, 2.5)

      if (dropMult > 1) {
        ctx.font = '900 7.5px ui-sans-serif, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = '#fef08a'
        ctx.fillText(`BAR BOOST ×${dropMult}`, 120, 89.5)
      }

      // Pouring plasma stream sparkles when pouring
      if (stage === 'pouring') {
        for (let p = 0; p < 7; p += 1) {
          const frac = (t * 2.2 + p / 7) % 1
          const px = 120 + (targetLaneX - 120) * frac + Math.sin(frac * 9 + p) * 3
          const py = 54 + frac * 44
          ctx.beginPath()
          ctx.arc(px, py, 2.2 * (1 - frac * 0.4), 0, Math.PI * 2)
          ctx.fillStyle = p % 2 === 0 ? '#67e8f9' : '#fde047'
          ctx.fill()
        }
      }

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
  }, [stage, pickedIndex, dropMult, reducedMotion])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Chrome robot bartender"
      className="block h-24 w-full max-w-[250px] select-none"
    />
  )
}

export function FunkyDiscoGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const [selectedChip, setSelectedChip] = useState<number>(() => quickStakes[0]?.value ?? 10)

  useEffect(() => {
    if (balance >= 1 && balance < 10) {
      setSelectedChip(Math.max(1, Math.floor(balance)))
      return
    }
    if (!quickStakes.some((q) => q.value === selectedChip)) {
      setSelectedChip(quickStakes[0]?.value ?? 10)
    }
  }, [balance, quickStakes, selectedChip])

  const [bets, setBets] = useState<Partial<Record<BetSpotId, number>>>({})
  const [lastBets, setLastBets] = useState<Partial<Record<BetSpotId, number>>>({})
  const [phase, setPhase] = useState<GamePhase>('betting')
  const [activeDrops, setActiveDrops] = useState<SegmentDrop[]>([])
  const [landedSegment, setLandedSegment] = useState<WheelSegment | null>(null)
  const [lastReturn, setLastReturn] = useState<number | null>(null)
  const [statusMessage, setStatusMessage] = useState(
    'Drop GC chips on 1×, letter clusters, or the 4 Neon Disco Bonuses to spin the 64-segment DigiWheel!',
  )
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>('DIGIWHEEL LIVE — 3–6 NEON DROPS EVERY SPIN!')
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
  const [dropStrobeSeq, setDropStrobeSeq] = useState(0)
  const [dropStrobeColor, setDropStrobeColor] = useState<string>('#e879f9')

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wheelRotRef = useRef(0)
  const flapperAngleRef = useRef(0)
  const ledPhaseRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const timersRef = useRef<number[]>([])
  const mountedRef = useRef(true)

  const roundRef = useRef<{
    bets: Partial<Record<BetSpotId, number>>
    totalStake: number
    landedSegment: WheelSegment
    dropMult: number
    drops: SegmentDrop[]
    receipt: ReturnType<typeof nextRoll>
  } | null>(null)

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id)
    }
    timersRef.current = []
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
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
      clearTimers()
    }
  }, [clearTimers])

  const dropsByIndex = useMemo(() => {
    const map = new Map<number, number>()
    for (const d of activeDrops) {
      map.set(d.segmentIndex, d.multiplier)
    }
    return map
  }, [activeDrops])

  const maxDropBySpot = useMemo(() => {
    const map: Partial<Record<BetSpotId, number>> = {}
    for (const d of activeDrops) {
      const prev = map[d.spotId] ?? 0
      if (d.multiplier > prev) map[d.spotId] = d.multiplier
    }
    return map
  }, [activeDrops])

  // Redraw DigiWheel canvas cleanly on state changes & viewport resizes
  useEffect(() => {
    const redraw = () => {
      if (!canvasRef.current) return
      drawDigiWheelCanvas(
        canvasRef.current,
        wheelRotRef.current,
        flapperAngleRef.current,
        ledPhaseRef.current,
        dropsByIndex,
        phase === 'settled' ? (landedSegment?.index ?? null) : null,
        landedSegment ? landedSegment.glyph : '64',
        landedSegment ? SPOT_BY_ID[landedSegment.spotId].short : 'DIGIWHEEL',
        phase === 'spinning',
        phase === 'dropping' && activeDrops.length > 0,
      )
    }
    redraw()
    if (typeof window === 'undefined') return undefined
    const ro = typeof ResizeObserver !== 'undefined' && canvasRef.current
      ? new ResizeObserver(() => redraw())
      : null
    if (ro && canvasRef.current) ro.observe(canvasRef.current)
    window.addEventListener('resize', redraw)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', redraw)
    }
  }, [dropsByIndex, landedSegment, phase])

  const totalStake = useMemo(
    () => round2(Object.values(bets).reduce<number>((sum, val) => sum + (val ?? 0), 0)),
    [bets],
  )

  const canBet = phase === 'betting' || phase === 'settled'

  const placeChipOnSpot = useCallback(
    (spotId: BetSpotId) => {
      if (!canBet) return
      const currentTotal = Object.values(bets).reduce<number>((s, v) => s + (v ?? 0), 0)
      if (selectedChip <= 0 || currentTotal + selectedChip > balance) {
        playSound('lose')
        setHostCallout('INSUFFICIENT PRACTICE GC FOR THAT CHIP!')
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
    (spotId: BetSpotId) => {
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

  const handleCoverAllBonuses = useCallback(() => {
    if (!canBet) return
    const currentTotal = Object.values(bets).reduce<number>((s, v) => s + (v ?? 0), 0)
    const needed = selectedChip * BONUS_SPOTS.length
    if (currentTotal + needed > balance) {
      playSound('lose')
      setHostCallout('LOWER CHIP SIZE TO COVER ALL 4 BONUSES!')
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
    setHostCallout('ALL 4 DISCO BONUSES COVERED — READY TO GROOVE!')
  }, [balance, bets, canBet, selectedChip])

  const handleRebet = useCallback(() => {
    if (!canBet || Object.keys(lastBets).length === 0) return
    const needed = Object.values(lastBets).reduce<number>((s, v) => s + (v ?? 0), 0)
    if (needed > balance) {
      playSound('lose')
      setHostCallout('BANKROLL TOO LOW TO REBET!')
      return
    }
    playSound('chip')
    setBets({ ...lastBets })
  }, [balance, canBet, lastBets])

  const handleDoubleBets = useCallback(() => {
    if (!canBet || totalStake <= 0) return
    if (totalStake * 2 > balance) {
      playSound('lose')
      setHostCallout('2× EXCEEDS AVAILABLE PRACTICE GC!')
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
  }, [balance, canBet, totalStake])

  const handleClearBets = useCallback(() => {
    if (!canBet) return
    playSound('click')
    setBets({})
  }, [canBet])

  const settleRound = useCallback(
    (finalSpotReturnMult: number, detailNote: string) => {
      const ctx = roundRef.current
      if (!ctx) return
      roundRef.current = null

      const spotId = ctx.landedSegment.spotId
      const spotStake = ctx.bets[spotId] ?? 0
      const spec = SPOT_BY_ID[spotId]

      let returnGc = 0
      if (spotStake > 0 && finalSpotReturnMult > 0) {
        const boostedMult = oddsPayoutMultiplier(finalSpotReturnMult, BASE_RTP_PCT / 100, oddsMode)
        returnGc = round2(spotStake * boostedMult)
      }

      const net = round2(returnGc - ctx.totalStake)
      const effectiveMult = ctx.totalStake > 0 ? round2(returnGc / ctx.totalStake) : 0

      if (returnGc > 0) {
        walletStore.getState().creditReturn(returnGc, GAME_SLUG, {
          spot: spotId,
          glyph: ctx.landedSegment.glyph,
          dropMult: ctx.dropMult,
          finalSpotReturnMult,
          multiplier: effectiveMult,
          nonce: ctx.receipt.nonce,
        })
      }

      if (returnGc > 0) {
        if (effectiveMult >= 15 || finalSpotReturnMult >= 15) {
          setCutIn({
            id: `fd-win-${Date.now()}-${ctx.receipt.nonce}`,
            badge: 'DISCO BIG HIT',
            title: `${finalSpotReturnMult.toLocaleString('en-US')}× GROOVE!`,
            subtitle: `${spec.label} · +${formatCompactGc(returnGc)}`,
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
            accentHex: '#facc15',
            secondaryHex: '#e879f9',
          })
        }
        if (effectiveMult >= 5 || finalSpotReturnMult >= 25) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          setBigWin({
            amount: returnGc,
            multiplier: Math.max(effectiveMult, finalSpotReturnMult),
            hitContext: `${spec.label.toUpperCase()} (${ctx.landedSegment.glyph}) · ${finalSpotReturnMult.toLocaleString('en-US')}×`,
            hitSubdetail:
              ctx.dropMult > 1
                ? `Stayin' Alive ${ctx.dropMult}× Drop Boost · ${detailNote}`
                : detailNote,
          })
          setHostMood('bigwin')
          setHostCallout(`DISCO FEVER! +${formatCompactGc(returnGc)} RETURNED!`)
          confetti({ particleCount: 110, spread: 82, origin: { y: 0.54 } })
        } else {
          playSound('win')
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(`GROOVY HIT! ${formatCompactGc(returnGc)} RETURN!`)
          confetti({ particleCount: 48, spread: 60, origin: { y: 0.58 } })
        }
      } else {
        playSound('lose')
        setHostMood('bust')
        setHostCallout(`${spec.label} (${ctx.landedSegment.glyph}) LANDED — SPIN AGAIN!`)
      }

      setLastReturn(returnGc)
      setStatusMessage(detailNote)
      setActiveBonus(null)
      setPhase('settled')

      const historyItem: SpinHistoryItem = {
        id: `fd-${Date.now().toString(36)}-${ctx.receipt.nonce}`,
        spotId,
        glyph: ctx.landedSegment.glyph,
        dropMult: ctx.dropMult,
        finalMult: finalSpotReturnMult,
        wonGc: returnGc,
      }
      setSpinHistory((prev) => [historyItem, ...prev].slice(0, 20))

      const betResult: BetResult = {
        id: historyItem.id,
        game: GAME_SLUG,
        stake: ctx.totalStake,
        payout: returnGc,
        net,
        multiplier: effectiveMult,
        won: returnGc > 0,
        nonce: ctx.receipt.nonce,
        roll: ctx.receipt.roll,
        fairness: ctx.receipt,
        createdAt: Date.now(),
        meta: {
          segment: ctx.landedSegment.label,
          dropMult: ctx.dropMult,
          finalMult: finalSpotReturnMult,
        },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 16))
    },
    [oddsMode],
  )

  const launchBonusRound = useCallback(
    (bonusSpot: BonusSpotId, dropMult: number) => {
      playSound('slotBonusIntro')
      triggerHaptic('teasePulse')
      setPhase('bonus')
      setHostMood('bigwin')
      if (bonusSpot === 'vip-disco' || bonusSpot === 'disco') {
        const bSpec = SPOT_BY_ID[bonusSpot]
        setCutIn({
          id: `fd-bonus-${Date.now()}-${bonusSpot}`,
          badge: bonusSpot === 'vip-disco' ? 'VIP DISCO BONUS' : 'DISCO BONUS',
          title: `${bSpec.label}!`,
          subtitle: dropMult > 1 ? `${dropMult}× DIGIWHEEL DROP ACTIVE!` : bSpec.subtitle,
          mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
          accentHex: bonusSpot === 'vip-disco' ? '#facc15' : '#e879f9',
          secondaryHex: '#06b6d4',
        })
      }

      if (bonusSpot === 'bar') {
        const drinkMeta = [
          { name: 'Electric Blue', color: '#06b6d4', rimColor: '#67e8f9' },
          { name: 'Neon Berry', color: '#ec4899', rimColor: '#f9a8d4' },
          { name: 'Solar Gold', color: '#f59e0b', rimColor: '#fde047' },
        ]
        // Deterministic 35% chance of 2× chrome mixer splash on one random glass
        const hasAnySplash = nextFloat('funky-disco:bar:splash-roll') < 0.38
        const splashGlassIdx = hasAnySplash ? drawInt('funky-disco:bar:splash-glass', 3) : -1

        const drinks: BarDrink[] = drinkMeta.map((meta, idx) => {
          const base = BAR_DRINK_MULT_POOL[drawInt(`funky-disco:bar:mult:${idx}`, BAR_DRINK_MULT_POOL.length)]
          const scaled = Math.min(MAX_BONUS_MULT, base * dropMult)
          const hasSplash = idx === splashGlassIdx
          return {
            id: idx,
            name: meta.name,
            color: meta.color,
            rimColor: meta.rimColor,
            baseMult: scaled,
            hasSplash,
            finalMult: Math.min(MAX_BONUS_MULT, hasSplash ? scaled * 2 : scaled),
          }
        })
        setHostCallout('BAR BONUS! ROBOT BARTENDER POURING — PICK YOUR GLASS!')
        setActiveBonus({
          kind: 'bar',
          drinks,
          pickedIndex: null,
          stage: 'pick',
          dropMult,
        })
        return
      }

      if (bonusSpot === 'stayin-alive') {
        setHostCallout("STAYIN' ALIVE! PICK TEAM CYAN, MAGENTA, OR GOLD!")
        setActiveBonus({
          kind: 'stayin-alive',
          chosenTeam: 'cyan',
          stage: 'pick-team',
          positions: { cyan: 0, magenta: 0, gold: 0 },
          lives: 3,
          drawCount: 0,
          lastDraw: null,
          dropMult,
          finalMult: null,
        })
        return
      }

      const gridSize: 5 | 7 = bonusSpot === 'vip-disco' ? 7 : 5
      const center = Math.floor(gridSize / 2)
      const tiles = buildDanceFloorTiles(
        gridSize,
        dropMult,
        `funky-disco:${bonusSpot}:${Date.now()}`,
      )
      const centerTile = tiles[center * gridSize + center]
      const initialCollected = centerTile?.kind === 'mult' ? centerTile.value : 5 * dropMult

      setHostCallout(
        bonusSpot === 'vip-disco'
          ? 'VIP DISCO 7×7 GOLDEN FLOOR! SPIN THE VINYL TURNTABLE!'
          : 'DISCO 5×5 DANCE FLOOR! SPIN THE DJ TURNTABLE!',
      )
      setActiveBonus({
        kind: bonusSpot,
        gridSize,
        tiles,
        dancerRow: center,
        dancerCol: center,
        collectedMult: initialCollected,
        stepCount: 0,
        turntableAngle: 0,
        lastDir: null,
        lastEventText: `Center tile collected: +${initialCollected}× — Hit Spin Turntable to dance!`,
        stage: 'ready',
        dropMult,
        finalMult: null,
      })
    },
    [],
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
    setLastReturn(null)
    setLastBets({ ...bets })
    setPhase('dropping')
    setHostMood('deal')
    setHostCallout('DROPPING 3–6 NEON DIGIWHEEL MULTIPLIERS...')
    setStatusMessage('DigiWheel LED matrix charging random segment multipliers...')
    playSound('spin')
    triggerHaptic('spinKick')

    // 1. Deterministic Pre-Spin Drop: 3 to 6 distinct segments get 2×–50×
    const dropCount = 3 + drawInt('funky-disco:drop-count', 4) // 3..6
    const chosenIndices = new Set<number>()
    const drops: SegmentDrop[] = []
    let safety = 0
    while (drops.length < dropCount && safety < 40) {
      safety += 1
      const segIdx = drawInt(`funky-disco:drop-seg:${safety}`, WHEEL_SEGMENTS.length)
      if (chosenIndices.has(segIdx)) continue
      chosenIndices.add(segIdx)
      const seg = WHEEL_SEGMENTS[segIdx]
      const mult = DIGI_DROP_POOL[drawInt(`funky-disco:drop-mult:${safety}`, DIGI_DROP_POOL.length)]
      drops.push({
        segmentIndex: segIdx,
        spotId: seg.spotId,
        glyph: seg.glyph,
        multiplier: mult,
      })
    }

    // 2. Deterministic 64-segment wheel stop using nextFloat + fairness commitment
    const stopU = nextFloat('funky-disco:wheel-stop')
    const proofMeta = nextRoll('funky-disco:proof')
    const receipt = {
      ...proofMeta,
      nonce: Math.max(1, proofMeta.nonce - 1),
      roll: stopU,
      game: GAME_SLUG,
    }
    const landedIndex = Math.min(WHEEL_SEGMENTS.length - 1, Math.floor(stopU * WHEEL_SEGMENTS.length))
    const targetSegment = WHEEL_SEGMENTS[landedIndex]
    const matchedDrop = drops.find((d) => d.segmentIndex === landedIndex)
    const dropMult = matchedDrop?.multiplier ?? 1

    roundRef.current = {
      bets: { ...bets },
      totalStake,
      landedSegment: targetSegment,
      dropMult,
      drops,
      receipt,
    }

    // Sequentially flash the dropped neon multipliers onto the DigiWheel before spin
    setActiveDrops([])
    const stepDelay = turboMode ? 55 : 115
    drops.forEach((drop, i) => {
      scheduleTimeout(() => {
        playSound('slotSpotDouble', { step: i, volumeScale: 0.6 })
        ledPhaseRef.current = (ledPhaseRef.current + 1) % 4
        setDropStrobeColor(SPOT_BY_ID[drop.spotId].color)
        setDropStrobeSeq((prev) => prev + 1)
        setActiveDrops((prev) => [...prev, drop])
      }, i * stepDelay)
    })

    const startSpinAtMs = drops.length * stepDelay + (turboMode ? 90 : 220)
    scheduleTimeout(() => {
      setPhase('spinning')
      setHostMood('tension')
      setHostCallout(`${drops.length} NEON MULTIPLIERS LOCKED — DIGIWHEEL SPINNING!`)
      setStatusMessage(
        `${drops.length} neon multipliers locked onto the 64-segment wheel — pointer spinning...`,
      )
      playSound('slotStop')

      const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length
      const startRot = wheelRotRef.current
      const jitter = (nextFloat('funky-disco:jitter') - 0.5) * sliceAngle * 0.42
      const fullSpins = turboMode ? 3 : 6
      const desiredMod =
        ((-landedIndex * sliceAngle + jitter) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
      const currentMod = ((startRot % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
      let delta = desiredMod - currentMod
      if (delta <= 0) delta += Math.PI * 2
      const targetRot = startRot + fullSpins * Math.PI * 2 + delta

      const durationMs = turboMode ? 1350 : 3800
      const startTime = performance.now()
      let lastBucket = Math.floor((startRot + sliceAngle / 2) / sliceAngle)
      const dropMap = new Map<number, number>(drops.map((d) => [d.segmentIndex, d.multiplier]))

      const frame = (now: number) => {
        if (!mountedRef.current) return
        const t = Math.min(1, (now - startTime) / durationMs)
        const eased = easeOutDiscoWheel(t)
        const rot = startRot + (targetRot - startRot) * eased
        wheelRotRef.current = rot

        const bucket = Math.floor((rot + sliceAngle / 2) / sliceAngle)
        if (bucket !== lastBucket) {
          lastBucket = bucket
          flapperAngleRef.current = -0.32 * (1 - t * 0.5)
          ledPhaseRef.current = (ledPhaseRef.current + 1) % 4
          playSound('tick', { rate: 0.94 + (1 - t) * 0.48, volumeScale: 0.42 })
        } else {
          flapperAngleRef.current *= 0.82
        }

        if (canvasRef.current) {
          drawDigiWheelCanvas(
            canvasRef.current,
            rot,
            flapperAngleRef.current,
            ledPhaseRef.current,
            dropMap,
            t >= 1 ? landedIndex : null,
            t < 1 ? 'LIVE' : targetSegment.glyph,
            t < 1 ? 'SPINNING' : SPOT_BY_ID[targetSegment.spotId].short,
            t < 1,
          )
        }

        if (t < 1) {
          rafRef.current = window.requestAnimationFrame(frame)
        } else {
          rafRef.current = null
          flapperAngleRef.current = 0
          setLandedSegment(targetSegment)
          playSound('wheelLand')

          const spec = SPOT_BY_ID[targetSegment.spotId]
          const stakeOnSpot = bets[targetSegment.spotId] ?? 0

          if (targetSegment.isBonus) {
            if (stakeOnSpot > 0) {
              setStatusMessage(
                `BONUS HIT: ${spec.label}${dropMult > 1 ? ` with ${dropMult}× DIGIWHEEL DROP!` : ''}!`,
              )
              scheduleTimeout(() => {
                launchBonusRound(targetSegment.spotId as BonusSpotId, dropMult)
              }, turboMode ? 220 : 520)
            } else {
              settleRound(
                0,
                `DigiWheel hit ${spec.label} Bonus! Place chips on bonus spots to play interactive rounds.`,
              )
            }
          } else {
            const totalReturnMult =
              targetSegment.spotId === '1'
                ? dropMult > 1
                  ? dropMult + 1
                  : spec.baseReturnMult
                : spec.baseReturnMult * dropMult

            settleRound(
              totalReturnMult,
              dropMult > 1
                ? `NEON DROP MATCH! ${targetSegment.label} boosted ${dropMult}× → ${totalReturnMult}× return!`
                : `DigiWheel landed on ${targetSegment.label} (${spec.payoutText}).`,
            )
          }
        }
      }

      rafRef.current = window.requestAnimationFrame(frame)
    }, startSpinAtMs)
  }, [bets, canBet, clearTimers, launchBonusRound, scheduleTimeout, settleRound, totalStake, turboMode])

  // --- BONUS 1: BAR ROBOT BARTENDER PICK ---
  const handlePickBarDrink = useCallback(
    (drinkIdx: number) => {
      if (activeBonus?.kind !== 'bar' || activeBonus.stage !== 'pick') return
      playSound('drop')
      setActiveBonus({ ...activeBonus, pickedIndex: drinkIdx, stage: 'pouring' })

      const picked = activeBonus.drinks[drinkIdx]
      scheduleTimeout(() => {
        if (picked.hasSplash) {
          playSound('slotThunder')
          setHostCallout(`2× MIXER SPLASH! ${picked.name.toUpperCase()} DOUBLED TO ${picked.finalMult}×!`)
        } else {
          playSound('slotCoinShower')
          setHostCallout(`${picked.name.toUpperCase()} POURED ${picked.finalMult}×!`)
        }
        setActiveBonus((prev) =>
          prev?.kind === 'bar' ? { ...prev, stage: 'revealed' } : prev,
        )
        scheduleTimeout(() => {
          settleRound(
            picked.finalMult,
            `BAR BONUS: ${picked.name} revealed ${picked.baseMult}×${
              picked.hasSplash ? ` × 2× Mixer Splash = ${picked.finalMult}×!` : '!'
            }`,
          )
        }, turboMode ? 750 : 1450)
      }, turboMode ? 480 : 1050)
    },
    [activeBonus, scheduleTimeout, settleRound, turboMode],
  )

  // --- BONUS 2: STAYIN' ALIVE 20-STEP LADDER ---
  const runStayinAliveLoop = useCallback(
    (chosenTeam: LadderTeam, dropMult: number) => {
      let positions: Record<LadderTeam, number> = { cyan: 0, magenta: 0, gold: 0 }
      let lives = 3
      let drawIdx = 0
      const teams: readonly LadderTeam[] = ['cyan', 'magenta', 'gold']
      const teamLabel: Record<LadderTeam, string> = {
        cyan: 'CYAN',
        magenta: 'MAGENTA',
        gold: 'GOLD',
      }

      setActiveBonus({
        kind: 'stayin-alive',
        chosenTeam,
        stage: 'drawing',
        positions: { ...positions },
        lives,
        drawCount: 0,
        lastDraw: null,
        dropMult,
        finalMult: null,
      })

      const stepDraw = () => {
        drawIdx += 1
        const r = nextFloat(`funky-disco:alive:draw:${drawIdx}`)
        let draw: StayinAliveDraw

        // 24% STOP ball, 22% +2 STEP ball, 54% +1 STEP ball (and guard max 45 draws)
        if (r < 0.24 || drawIdx >= 45) {
          lives = Math.max(0, lives - 1)
          draw = {
            id: drawIdx,
            kind: 'stop',
            label: `STOP BALL! (${lives} ${lives === 1 ? 'life' : 'lives'} left)`,
          }
          playSound('lose')
        } else {
          const team = teams[drawInt(`funky-disco:alive:team:${drawIdx}`, 3)]
          const stepAmt = r < 0.46 ? 2 : 1
          positions = {
            ...positions,
            [team]: Math.min(STAYIN_ALIVE_LADDER.length - 1, positions[team] + stepAmt),
          }
          draw = {
            id: drawIdx,
            kind: stepAmt === 2 ? 'step2' : 'step1',
            team,
            label: `${teamLabel[team]} +${stepAmt} ${stepAmt === 2 ? 'STEPS!' : 'STEP'}`,
          }
          playSound(stepAmt === 2 ? 'slotSpotDouble' : 'tick', {
            step: Math.min(10, positions[chosenTeam]),
          })
        }

        const reachedTop = positions[chosenTeam] >= STAYIN_ALIVE_LADDER.length - 1
        const done = lives <= 0 || reachedTop

        if (done) {
          const rawLadderMult = STAYIN_ALIVE_LADDER[positions[chosenTeam]]
          const finalMult = Math.min(MAX_BONUS_MULT, rawLadderMult * dropMult)
          setActiveBonus({
            kind: 'stayin-alive',
            chosenTeam,
            stage: 'revealed',
            positions: { ...positions },
            lives,
            drawCount: drawIdx,
            lastDraw: draw,
            dropMult,
            finalMult,
          })
          setHostCallout(`TEAM ${teamLabel[chosenTeam]} FINISHED AT ${finalMult}×!`)
          scheduleTimeout(() => {
            settleRound(
              finalMult,
              `STAYIN' ALIVE: Team ${teamLabel[chosenTeam]} climbed to Step ${
                positions[chosenTeam] + 1
              }/20 for ${finalMult}×!`,
            )
          }, turboMode ? 750 : 1450)
          return
        }

        setActiveBonus({
          kind: 'stayin-alive',
          chosenTeam,
          stage: 'drawing',
          positions: { ...positions },
          lives,
          drawCount: drawIdx,
          lastDraw: draw,
          dropMult,
          finalMult: null,
        })

        scheduleTimeout(stepDraw, turboMode ? 170 : 390)
      }

      scheduleTimeout(stepDraw, turboMode ? 160 : 320)
    },
    [scheduleTimeout, settleRound, turboMode],
  )

  // --- BONUS 3 & 4: DISCO (5×5) & VIP DISCO (7×7) DANCE FLOOR ---
  const runDanceFloorLoop = useCallback(
    (initial: DiscoFloorBonusState) => {
      const size = initial.gridSize
      let tiles = initial.tiles.map((t) => ({ ...t }))
      let row = initial.dancerRow
      let col = initial.dancerCol
      let collected = initial.collectedMult
      let steps = 0
      let angle = initial.turntableAngle

      setActiveBonus({ ...initial, stage: 'dancing' })

      const stepDance = () => {
        steps += 1
        const dir = COMPASS_DIRS[drawInt(`funky-disco:floor:dir:${steps}`, 4)]
        const dMeta = DIR_DELTAS[dir]
        angle += 360 + dMeta.deg
        const nextRow = row + dMeta.dr
        const nextCol = col + dMeta.dc

        const fellOff = nextRow < 0 || nextRow >= size || nextCol < 0 || nextCol >= size
        if (fellOff || steps >= 36) {
          const finalMult = Math.min(MAX_BONUS_MULT, collected)
          playSound('slotCoinShower')
          setActiveBonus({
            kind: initial.kind,
            gridSize: size,
            tiles,
            dancerRow: row,
            dancerCol: col,
            collectedMult: finalMult,
            stepCount: steps,
            turntableAngle: angle,
            lastDir: dir,
            lastEventText: `DJ spun ${dMeta.label} — Dancer slid off the floor! Banked ${finalMult}×!`,
            stage: 'revealed',
            dropMult: initial.dropMult,
            finalMult,
          })
          setHostCallout(`${initial.kind === 'vip-disco' ? 'VIP DISCO' : 'DISCO'} BANKED ${finalMult}×!`)
          scheduleTimeout(() => {
            settleRound(
              finalMult,
              `${initial.kind === 'vip-disco' ? 'VIP DISCO 7×7' : 'DISCO 5×5'} Floor banked ${finalMult}× across ${steps} vinyl spins!`,
            )
          }, turboMode ? 800 : 1500)
          return
        }

        row = nextRow
        col = nextCol
        const tileIdx = row * size + col
        const landedTile = tiles[tileIdx]
        let eventText = `DJ spun ${dMeta.label}`

        if (landedTile && !landedTile.visited) {
          if (landedTile.kind === 'double') {
            playSound('slotThunder')
            tiles = tiles.map((t, idx) => {
              if (idx === tileIdx) return { ...t, visited: true }
              if (t.kind === 'mult' && !t.visited) {
                return { ...t, value: Math.min(MAX_BONUS_MULT, t.value * 2) }
              }
              return t
            })
            eventText = `DJ spun ${dMeta.label} → 2× DOUBLE ALL FLOOR TILES!`
            setHostCallout('2× DOUBLE ALL! EVERY REMAINING FLOOR TILE DOUBLED!')
          } else {
            playSound('slotSpotDouble', { step: Math.min(10, steps) })
            collected = Math.min(MAX_BONUS_MULT, collected + landedTile.value)
            tiles = tiles.map((t, idx) => (idx === tileIdx ? { ...t, visited: true } : t))
            eventText = `DJ spun ${dMeta.label} → Collected +${landedTile.value}× (Total ${collected}×)`
          }
        } else {
          playSound('tick', { rate: 1.08 })
          eventText = `DJ spun ${dMeta.label} → Grooved over cleared tile (${collected}×)`
        }

        setActiveBonus({
          kind: initial.kind,
          gridSize: size,
          tiles,
          dancerRow: row,
          dancerCol: col,
          collectedMult: collected,
          stepCount: steps,
          turntableAngle: angle,
          lastDir: dir,
          lastEventText: eventText,
          stage: 'dancing',
          dropMult: initial.dropMult,
          finalMult: null,
        })

        scheduleTimeout(stepDance, turboMode ? 240 : 540)
      }

      scheduleTimeout(stepDance, turboMode ? 180 : 380)
    },
    [scheduleTimeout, settleRound, turboMode],
  )

  // Universal Spacebar = Spin DigiWheel / Launch Active Bonus Stage (never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin) return
    if (phase === 'bonus' && activeBonus) {
      if (activeBonus.kind === 'stayin-alive' && activeBonus.stage === 'pick-team') {
        runStayinAliveLoop(activeBonus.chosenTeam, activeBonus.dropMult)
      } else if (
        (activeBonus.kind === 'disco' || activeBonus.kind === 'vip-disco') &&
        activeBonus.stage === 'ready'
      ) {
        runDanceFloorLoop(activeBonus)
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
      <div className="mx-auto flex w-full min-w-0 max-w-[1360px] flex-col gap-2.5 overflow-x-clip md:gap-3.5">
        {/* Neon Studio Header + Live2D DJ Host + 20-Spin Neon History Bar */}
        <div className="flex flex-col gap-2 rounded-2xl border border-fuchsia-400/30 bg-[radial-gradient(circle_at_top_left,rgba(232,121,249,0.2),transparent_48%),radial-gradient(circle_at_top_right,rgba(34,211,238,0.14),transparent_45%),linear-gradient(180deg,#150c2b_0%,#090d1c_100%)] p-2 shadow-2xl sm:p-3.5 md:gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <Live2DTableHost
                hostId="roulette"
                mood={hostMood}
                callout={hostCallout}
                compact
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-black tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}55`,
                  backgroundColor: `${oddsCfg.accentHex}18`,
                  color: oddsCfg.accentHex,
                }}
              >
                <Music className="h-3 w-3" />
                {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
              </span>
              <div className="rounded-xl border border-fuchsia-400/25 bg-black/45 px-3 py-1.5 text-right">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Last Return
                </span>
                <strong className="text-xs font-black text-emerald-300 tabular-nums">
                  {lastReturn === null ? '—' : formatCompactGc(lastReturn)}
                </strong>
              </div>
            </div>
          </div>

          {/* 20-Spin Neon History Bar */}
          <div className="flex items-center gap-2 border-t border-white/10 pt-2">
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-fuchsia-300/90">
              Last 20
            </span>
            <div
              aria-label="20-spin DigiWheel history"
              className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto"
            >
              {spinHistory.length === 0 ? (
                <span className="text-[11px] font-semibold text-slate-400">
                  Spin the 64-segment Neon DigiWheel to populate the 20-spin strip
                </span>
              ) : (
                spinHistory.map((item) => {
                  const sp = SPOT_BY_ID[item.spotId]
                  return (
                    <span
                      key={item.id}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-black tabular-nums shadow-sm"
                      style={{
                        borderColor: sp.color,
                        backgroundColor: `${sp.color}28`,
                        color: '#ffffff',
                      }}
                    >
                      <span>{item.glyph}</span>
                      {(item.dropMult > 1 || sp.isBonus) && item.finalMult > 0 && (
                        <span className="text-amber-300">{item.finalMult}×</span>
                      )}
                    </span>
                  )
                })
              )}
            </div>
          </div>
        </div>

        {/* Main Stage: Left 64-Segment DigiWheel | Right Betting Grid or Interactive Bonus Arena */}
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
          {/* Left: 64-Segment Neon DigiWheel + Pre-Spin Multiplier Drop Strip (5 cols) */}
          <div
            className={`relative flex flex-col items-center justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-200 lg:col-span-5 ${
              phase === 'dropping' && activeDrops.length > 0
                ? 'border-amber-300/90 bg-[radial-gradient(circle_at_50%_28%,rgba(232,121,249,0.28),transparent_58%),radial-gradient(circle_at_50%_80%,rgba(34,211,238,0.22),transparent_55%),linear-gradient(180deg,#220d42_0%,#080b18_100%)] shadow-[0_0_46px_rgba(232,121,249,0.48),inset_0_0_32px_rgba(34,211,238,0.24)]'
                : 'border-fuchsia-400/25 bg-[radial-gradient(circle_at_50%_28%,rgba(232,121,249,0.16),transparent_60%),radial-gradient(circle_at_50%_80%,rgba(34,211,238,0.12),transparent_55%),linear-gradient(180deg,#180c30_0%,#080b18_100%)] shadow-2xl'
            }`}
          >
            {/* Pre-Spin DigiWheel Multiplier Drop Banner */}
            <div className="w-full rounded-xl border border-cyan-400/40 bg-slate-950/85 p-2.5 shadow-[0_0_20px_rgba(34,211,238,0.14)]">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-cyan-300">
                  <Zap className="h-3 w-3 text-amber-300" />
                  DigiWheel Neon Drops
                </span>
                <span className="text-[9.5px] font-bold text-slate-400">
                  {activeDrops.length > 0 ? `${activeDrops.length} Active (2×–50×)` : '3–6 Drops Every Spin'}
                </span>
              </div>

              <div className="flex min-h-[26px] flex-wrap items-center gap-1.5">
                {activeDrops.length === 0 ? (
                  <span className="text-[10.5px] font-semibold text-slate-500">
                    Random 2×–50× neon multipliers illuminate live wheel segments on spin
                  </span>
                ) : (
                  activeDrops.map((d) => {
                    const sp = SPOT_BY_ID[d.spotId]
                    return (
                      <motion.span
                        key={d.segmentIndex}
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black tabular-nums"
                        style={{
                          borderColor: `${sp.color}aa`,
                          backgroundColor: `${sp.color}24`,
                          color: '#fef08a',
                        }}
                      >
                        <span className="text-white">{d.glyph}</span>
                        <span>{d.multiplier}×</span>
                      </motion.span>
                    )
                  })
                )}
              </div>
            </div>

            {/* 64-Segment High-DPI Canvas 2D Neon DigiWheel */}
            <div className="relative flex w-full max-w-[236px] items-center justify-center sm:max-w-[288px] md:max-w-[368px]">
              <AnimatePresence>
                {phase === 'dropping' && dropStrobeSeq > 0 && (
                  <motion.div
                    key={`disco-strobe-${dropStrobeSeq}`}
                    aria-hidden="true"
                    initial={{ opacity: 0.95, scale: 0.92 }}
                    animate={{ opacity: 0, scale: 1.07 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.42, ease: 'easeOut' }}
                    className="pointer-events-none absolute inset-1 rounded-full border-[3px]"
                    style={{
                      borderColor: dropStrobeColor,
                      boxShadow: `0 0 38px ${dropStrobeColor}, inset 0 0 28px ${dropStrobeColor}`,
                    }}
                  />
                )}
              </AnimatePresence>
              <canvas
                ref={canvasRef}
                aria-label="64-segment Funky Disco Neon DigiWheel"
                className="relative z-10 aspect-square w-full max-w-[356px] select-none"
              />
            </div>

            {/* Status Telemetry Pill */}
            <div className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-3 py-2 text-center text-xs font-bold text-slate-200">
              {statusMessage}
            </div>
          </div>

          {/* Right: Multi-Spot Betting Console OR Active Interactive Disco Bonus (7 cols) */}
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 shadow-xl lg:col-span-7">
            <AnimatePresence mode="wait">
              {phase === 'bonus' && activeBonus ? (
                <motion.div
                  key={activeBonus.kind}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  className="flex flex-1 flex-col justify-between gap-3 rounded-2xl border-2 border-fuchsia-400/70 bg-[radial-gradient(circle_at_top,rgba(232,121,249,0.2),transparent_58%),#0a091a] p-4 shadow-[0_0_38px_rgba(232,121,249,0.22)]"
                >
                  {/* BONUS 1: BAR — ROBOT BARTENDER DRINK PICK */}
                  {activeBonus.kind === 'bar' && (
                    <div className="flex flex-1 flex-col items-center justify-between gap-4 text-center">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded-full border border-orange-400/60 bg-orange-500/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-orange-200">
                          <Wine className="h-3.5 w-3.5" />
                          BAR Bonus · Chrome Robot Bartender
                        </span>
                        <h3 className="mt-1 text-lg font-black text-white">
                          {activeBonus.stage === 'pick'
                            ? 'Pick 1 of 3 Neon Cocktails (Watch for 2× Mixer Splash!)'
                            : activeBonus.stage === 'pouring'
                              ? 'Chrome Bartender Pouring Your Glass...'
                              : `Served! Your Glass Paid ${
                                  activeBonus.drinks[activeBonus.pickedIndex ?? 0]?.finalMult ?? 0
                                }×!`}
                        </h3>
                        {activeBonus.dropMult > 1 && (
                          <span className="mt-1 inline-block rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black text-amber-300">
                            DIGIWHEEL {activeBonus.dropMult}× DROP BOOST ACTIVE!
                          </span>
                        )}
                      </div>

                      {/* 60fps HTML5 Canvas Chrome Robot Bartender & Neon Disco EQ Stage */}
                      <div className="flex w-full items-center justify-center">
                        <ChromeBartenderStageCanvas
                          stage={activeBonus.stage}
                          pickedIndex={activeBonus.pickedIndex}
                          dropMult={activeBonus.dropMult}
                          reducedMotion={reducedMotion}
                        />
                      </div>

                      {/* 3 Neon Cocktail Glasses */}
                      <div className="grid w-full grid-cols-3 gap-2.5 sm:gap-3.5">
                        {activeBonus.drinks.map((drink, idx) => {
                          const isPicked = activeBonus.pickedIndex === idx
                          const showReveal = activeBonus.stage === 'revealed'
                          return (
                            <motion.button
                              key={drink.id}
                              type="button"
                              disabled={activeBonus.stage !== 'pick'}
                              whileHover={activeBonus.stage === 'pick' ? { y: -4, scale: 1.03 } : undefined}
                              whileTap={activeBonus.stage === 'pick' ? { scale: 0.96 } : undefined}
                              onClick={() => handlePickBarDrink(idx)}
                              className={`relative flex flex-col items-center justify-between gap-2 rounded-2xl border-2 p-3 transition ${
                                isPicked
                                  ? 'border-amber-300 bg-amber-400/15 shadow-[0_0_26px_rgba(251,191,36,0.5)]'
                                  : activeBonus.stage === 'pick'
                                    ? 'cursor-pointer border-white/20 bg-slate-950/85 hover:border-cyan-300'
                                    : 'border-white/10 bg-slate-950/60 opacity-75'
                              }`}
                            >
                              <span className="text-[10px] font-black uppercase tracking-wider text-slate-200">
                                {drink.name}
                              </span>

                              {/* Glass Vessel with Animated Neon Pour */}
                              <div className="relative flex h-24 w-16 items-end justify-center overflow-hidden rounded-b-2xl rounded-t-md border-2 border-white/35 bg-slate-950/90">
                                <motion.div
                                  initial={{ height: '18%' }}
                                  animate={{
                                    height:
                                      activeBonus.stage === 'pick'
                                        ? '24%'
                                        : isPicked || showReveal
                                          ? '84%'
                                          : '35%',
                                  }}
                                  transition={{ duration: turboMode ? 0.35 : 0.75 }}
                                  className="w-full"
                                  style={{
                                    background: `linear-gradient(180deg, ${drink.rimColor} 0%, ${drink.color} 100%)`,
                                  }}
                                />
                                <span className="absolute inset-0 flex items-center justify-center text-base font-black text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] tabular-nums">
                                  {showReveal ? `${drink.finalMult}×` : isPicked ? '...' : '?'}
                                </span>
                              </div>

                              {showReveal && drink.hasSplash ? (
                                <span className="rounded-full bg-amber-300 px-2 py-0.5 text-[9px] font-black text-slate-950">
                                  2× SPLASH!
                                </span>
                              ) : (
                                <span className="text-[9.5px] font-bold text-slate-400">
                                  {isPicked ? 'YOUR PICK' : showReveal ? `${drink.baseMult}×` : 'Tap Glass'}
                                </span>
                              )}
                            </motion.button>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* BONUS 2: STAYIN' ALIVE — 20-STEP NEON MULTIPLIER LADDER */}
                  {activeBonus.kind === 'stayin-alive' && (
                    <div className="flex flex-1 flex-col justify-between gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/60 bg-rose-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] text-rose-200">
                            <Sparkles className="h-3 w-3" />
                            Stayin&apos; Alive · 20-Step Neon Ladder
                          </span>
                          <h3 className="mt-0.5 text-base font-black text-white">
                            {activeBonus.stage === 'pick-team'
                              ? 'Choose Your Disco Team & Launch the Ball Blower!'
                              : activeBonus.finalMult !== null
                                ? `Team ${activeBonus.chosenTeam.toUpperCase()} Banked ${activeBonus.finalMult}×!`
                                : activeBonus.lastDraw?.label ?? 'Drawing Glowing Disco Balls...'}
                          </h3>
                        </div>

                        {/* 3-Lives Shield Indicator */}
                        <div className="flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-slate-950/85 px-2.5 py-1.5">
                          <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400">
                            Lives
                          </span>
                          {[0, 1, 2].map((lifeIdx) => (
                            <Heart
                              key={lifeIdx}
                              className={`h-4 w-4 transition ${
                                lifeIdx < activeBonus.lives
                                  ? 'fill-rose-500 text-rose-400 drop-shadow-[0_0_6px_rgba(244,63,94,0.8)]'
                                  : 'text-slate-700'
                              }`}
                            />
                          ))}
                        </div>
                      </div>

                      {/* 3-Team Live Ladder Meters */}
                      <div className="grid grid-cols-3 gap-2.5">
                        {(
                          [
                            { id: 'cyan', name: 'Team Cyan', hex: '#22d3ee' },
                            { id: 'magenta', name: 'Team Magenta', hex: '#e879f9' },
                            { id: 'gold', name: 'Team Gold', hex: '#facc15' },
                          ] as const
                        ).map((team) => {
                          const pos = activeBonus.positions[team.id]
                          const isMine = activeBonus.chosenTeam === team.id
                          const curMult = Math.min(
                            MAX_BONUS_MULT,
                            STAYIN_ALIVE_LADDER[pos] * activeBonus.dropMult,
                          )
                          const pct = ((pos + 1) / STAYIN_ALIVE_LADDER.length) * 100
                          return (
                            <button
                              key={team.id}
                              type="button"
                              disabled={activeBonus.stage !== 'pick-team'}
                              onClick={() => {
                                playSound('click')
                                setActiveBonus((prev) =>
                                  prev?.kind === 'stayin-alive'
                                    ? { ...prev, chosenTeam: team.id }
                                    : prev,
                                )
                              }}
                              className={`flex flex-col justify-between gap-2 rounded-xl border-2 p-2.5 text-left transition ${
                                isMine
                                  ? 'bg-white/10 shadow-lg'
                                  : 'border-white/15 bg-slate-950/75 opacity-80 hover:opacity-100'
                              }`}
                              style={
                                isMine
                                  ? { borderColor: team.hex, boxShadow: `0 0 18px ${team.hex}44` }
                                  : undefined
                              }
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span
                                  className="truncate text-[10.5px] font-black uppercase"
                                  style={{ color: team.hex }}
                                >
                                  {team.name}
                                </span>
                                {isMine && (
                                  <span className="rounded bg-white/20 px-1 text-[8px] font-black text-white">
                                    YOU
                                  </span>
                                )}
                              </div>

                              <strong className="text-xl font-black text-white tabular-nums">
                                {curMult}×
                              </strong>

                              {/* 20-Rung Progress Ladder */}
                              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                                <motion.div
                                  animate={{ width: `${pct}%` }}
                                  transition={{ duration: 0.2 }}
                                  className="h-full rounded-full"
                                  style={{ backgroundColor: team.hex }}
                                />
                              </div>
                              <span className="text-[9.5px] font-bold text-slate-400 tabular-nums">
                                Step {pos + 1} / 20 · Max{' '}
                                {Math.min(MAX_BONUS_MULT, 500 * activeBonus.dropMult)}×
                              </span>
                            </button>
                          )
                        })}
                      </div>

                      {/* Compact 20-Step Rung Ribbon */}
                      <div className="grid grid-cols-5 gap-1 sm:grid-cols-10">
                        {STAYIN_ALIVE_LADDER.map((val, rungIdx) => {
                          const myPos = activeBonus.positions[activeBonus.chosenTeam]
                          const reached = rungIdx <= myPos
                          const isCurrent = rungIdx === myPos
                          return (
                            <div
                              key={rungIdx}
                              className={`rounded-md border px-1 py-1 text-center text-[9px] font-black tabular-nums ${
                                isCurrent
                                  ? 'border-amber-300 bg-amber-400 text-slate-950 shadow'
                                  : reached
                                    ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                                    : 'border-white/10 bg-slate-950/75 text-slate-500'
                              }`}
                            >
                              {Math.min(MAX_BONUS_MULT, val * activeBonus.dropMult)}×
                            </div>
                          )
                        })}
                      </div>

                      {activeBonus.stage === 'pick-team' && (
                        <button
                          type="button"
                          onClick={() =>
                            runStayinAliveLoop(activeBonus.chosenTeam, activeBonus.dropMult)
                          }
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 via-fuchsia-500 to-cyan-400 px-5 py-2.5 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110"
                        >
                          <Disc3 className="h-4 w-4" />
                          <span>Start Ball Draw (Team {activeBonus.chosenTeam.toUpperCase()})</span>
                          <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                            Space
                          </kbd>
                        </button>
                      )}
                    </div>
                  )}

                  {/* BONUS 3 & 4: DISCO (5×5) & VIP DISCO (7×7) ILLUMINATED DANCE FLOOR */}
                  {(activeBonus.kind === 'disco' || activeBonus.kind === 'vip-disco') && (
                    <div className="flex flex-1 flex-col justify-between gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] ${
                              activeBonus.kind === 'vip-disco'
                                ? 'border-amber-300/70 bg-amber-400/20 text-amber-200'
                                : 'border-purple-400/60 bg-purple-500/20 text-purple-200'
                            }`}
                          >
                            <Crown className="h-3 w-3" />
                            {activeBonus.kind === 'vip-disco'
                              ? 'VIP DISCO · 7×7 Golden Dance Floor'
                              : 'DISCO · 5×5 Neon Dance Floor'}
                          </span>
                          <p className="mt-0.5 text-xs font-bold text-slate-200">
                            {activeBonus.lastEventText}
                          </p>
                        </div>

                        <div className="rounded-xl border border-amber-300/50 bg-slate-950/90 px-3 py-1.5 text-right">
                          <span className="block text-[9px] font-black uppercase tracking-wider text-slate-400">
                            Banked Total
                          </span>
                          <strong className="text-lg font-black text-amber-300 tabular-nums">
                            {activeBonus.collectedMult}×
                          </strong>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-12">
                        {/* Illuminated 5×5 or 7×7 Dance Floor Grid */}
                        <div className="sm:col-span-8">
                          <div
                            className="grid gap-1 rounded-xl border border-fuchsia-400/35 bg-[#090617] p-2 shadow-inner"
                            style={{
                              gridTemplateColumns: `repeat(${activeBonus.gridSize}, minmax(0, 1fr))`,
                            }}
                          >
                            {activeBonus.tiles.map((tile) => {
                              const isDancer =
                                tile.row === activeBonus.dancerRow &&
                                tile.col === activeBonus.dancerCol
                              const isVip = activeBonus.kind === 'vip-disco'
                              return (
                                <div
                                  key={`${tile.row}-${tile.col}`}
                                  className={`relative flex aspect-square items-center justify-center rounded-md border text-center font-black tabular-nums transition ${
                                    isDancer
                                      ? 'scale-105 border-white bg-gradient-to-br from-amber-300 via-fuchsia-400 to-cyan-300 text-slate-950 shadow-[0_0_16px_rgba(250,204,21,0.9)]'
                                      : tile.visited
                                        ? 'border-white/10 bg-slate-900/70 text-slate-600'
                                        : tile.kind === 'double'
                                          ? 'border-amber-300/80 bg-amber-400/25 text-amber-200 shadow-[0_0_10px_rgba(250,204,21,0.3)]'
                                          : isVip
                                            ? 'border-amber-400/35 bg-amber-950/50 text-amber-100'
                                            : 'border-fuchsia-400/35 bg-purple-950/55 text-cyan-200'
                                  } ${activeBonus.gridSize === 7 ? 'text-[8.5px] sm:text-[9.5px]' : 'text-[10px] sm:text-xs'}`}
                                >
                                  {isDancer ? (
                                    <span aria-label="Disco dancer">★</span>
                                  ) : tile.visited ? (
                                    '·'
                                  ) : tile.kind === 'double' ? (
                                    '2×'
                                  ) : (
                                    `${tile.value}×`
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>

                        {/* Live DJ 4-Direction Vinyl Turntable */}
                        <div className="flex flex-col items-center justify-center gap-2.5 sm:col-span-4">
                          <div className="relative flex h-28 w-28 items-center justify-center">
                            <span className="absolute -top-1 text-[9px] font-black text-cyan-300">N</span>
                            <span className="absolute -bottom-1 text-[9px] font-black text-cyan-300">S</span>
                            <span className="absolute -left-1 text-[9px] font-black text-cyan-300">W</span>
                            <span className="absolute -right-1 text-[9px] font-black text-cyan-300">E</span>

                            <motion.div
                              animate={{ rotate: activeBonus.turntableAngle }}
                              transition={{ duration: turboMode ? 0.2 : 0.42, ease: 'easeOut' }}
                              className="relative grid h-20 w-20 place-items-center rounded-full border-2 border-fuchsia-400 bg-[radial-gradient(circle,#3b0764_0%,#09071a_48%,#1e1b4b_75%,#030712_100%)] shadow-[0_0_20px_rgba(232,121,249,0.45)]"
                            >
                              <div className="absolute top-1 h-3 w-1 rounded-full bg-amber-300" />
                              <div className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-amber-300 to-fuchsia-500 text-[9px] font-black text-slate-950">
                                DJ
                              </div>
                            </motion.div>
                          </div>

                          <span className="rounded-lg border border-white/15 bg-slate-950/85 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
                            {activeBonus.lastDir
                              ? DIR_DELTAS[activeBonus.lastDir].label
                              : 'READY TO SPIN'}
                          </span>

                          {activeBonus.stage === 'ready' && (
                            <button
                              type="button"
                              onClick={() => runDanceFloorLoop(activeBonus)}
                              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-300 via-fuchsia-400 to-cyan-400 px-3 py-2 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110"
                            >
                              <Disc3 className="h-3.5 w-3.5" />
                              <span>Spin Vinyl DJ!</span>
                              <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase tracking-wide text-slate-950/85">
                                Space
                              </kbd>
                            </button>
                          )}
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
                  className="flex flex-1 flex-col justify-between gap-3.5"
                >
                  {/* 8-Spot Neon Betting Board */}
                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                        64-Segment DigiWheel Board · Tap Spots to Stack GC
                      </span>
                      <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                        Total Stake:{' '}
                        <strong className="text-[var(--accent-primary)]">
                          {formatCompactGc(totalStake)}
                        </strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {SPOTS.map((spot) => {
                        const staked = bets[spot.id] ?? 0
                        const boostedMax = maxDropBySpot[spot.id]
                        const isLanded = phase === 'settled' && landedSegment?.spotId === spot.id
                        return (
                          <div key={spot.id} className="relative">
                            <button
                              type="button"
                              disabled={!canBet}
                              onClick={() => placeChipOnSpot(spot.id)}
                              className={`group relative flex w-full flex-col items-center justify-between overflow-hidden rounded-xl border-2 px-2 py-2.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed ${
                                isLanded
                                  ? 'ring-2 ring-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.55)]'
                                  : boostedMax
                                    ? 'shadow-[0_0_16px_rgba(250,204,21,0.28)]'
                                    : 'hover:brightness-110'
                              }`}
                              style={{
                                borderColor: isLanded
                                  ? '#fde047'
                                  : boostedMax
                                    ? '#facc15'
                                    : staked > 0
                                      ? spot.color
                                      : `${spot.color}60`,
                                background: spot.isBonus
                                  ? `linear-gradient(155deg, ${spot.color}38 0%, ${spot.accent}24 58%, rgba(10,12,26,0.95) 100%)`
                                  : `linear-gradient(180deg, ${spot.color}26 0%, rgba(10,14,28,0.95) 100%)`,
                              }}
                            >
                              {boostedMax && (
                                <span className="absolute left-1.5 top-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[8.5px] font-black text-slate-950 shadow">
                                  ⚡{boostedMax}×
                                </span>
                              )}

                              <span className="absolute right-1.5 top-1.5 text-[8.5px] font-bold text-slate-400 tabular-nums">
                                {spot.count}/64
                              </span>

                              <span
                                className="mt-2.5 truncate max-w-full text-sm font-black tracking-tight sm:text-base"
                                style={{ color: spot.isBonus ? '#ffffff' : spot.color }}
                              >
                                {spot.label}
                              </span>
                              <span className="mt-0.5 text-[9.5px] font-bold text-slate-300">
                                {spot.payoutText}
                              </span>
                              <span className="text-[8.5px] font-semibold text-slate-400">
                                {spot.subtitle}
                              </span>

                              <div className="mt-1.5 flex h-6 items-center justify-center">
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

                            {staked > 0 && canBet && (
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

                  {/* Adaptive High-Roller Quick-Stake Selector & Board Shortcuts */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-3">
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <span className="mb-1.5 block text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">
                          Chip Stake ({balance >= 1_000_000 ? 'High-Roller Tier' : 'Standard Tier'})
                        </span>
                        <div
                          role="group"
                          aria-label="Adaptive quick practice stakes"
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          {quickStakes.map((opt) => {
                            const active = selectedChip === opt.value
                            const unaffordable = opt.value > balance
                            return (
                              <button
                                key={opt.label}
                                type="button"
                                disabled={!canBet || unaffordable}
                                onClick={() => {
                                  playSound('chip')
                                  triggerHaptic('tap')
                                  setSelectedChip(opt.value)
                                }}
                                aria-pressed={active}
                                title={`Select ${formatCredits(opt.value)} chip`}
                                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-black tabular-nums transition disabled:cursor-not-allowed disabled:opacity-35 ${
                                  active
                                    ? 'border-fuchsia-400 bg-fuchsia-500/25 text-white shadow-[0_0_14px_rgba(232,121,249,0.4)]'
                                    : opt.isPct
                                      ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-300 hover:border-emerald-300'
                                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-200 hover:border-cyan-400/60'
                                }`}
                              >
                                {opt.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!canBet}
                          onClick={handleCoverAllBonuses}
                          className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/55 bg-fuchsia-500/18 px-2.5 py-1.5 text-[11px] font-black text-fuchsia-200 transition hover:bg-fuchsia-500/30 disabled:opacity-40"
                        >
                          <Flame className="h-3.5 w-3.5" />
                          Cover All Bonuses
                        </button>
                        <button
                          type="button"
                          disabled={!canBet || Object.keys(lastBets).length === 0}
                          onClick={handleRebet}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-200 transition hover:border-cyan-400/50 disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Rebet
                        </button>
                        <button
                          type="button"
                          disabled={!canBet || totalStake <= 0}
                          onClick={handleDoubleBets}
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-200 transition hover:border-cyan-400/50 disabled:opacity-40"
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
                      Bankroll:{' '}
                      <strong title={formatCredits(balance)} className="text-white">
                        {formatCompactGc(balance)}
                      </strong>{' '}
                      · Virtual GC
                    </div>
                    <button
                      type="button"
                      disabled={!canBet || totalStake <= 0 || totalStake > balance}
                      onClick={handleSpinWheel}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#e879f9] px-6 py-3 text-sm font-black text-slate-950 shadow-[0_0_28px_rgba(232,121,249,0.35)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                    >
                      <Trophy className="h-4 w-4" />
                      <span>
                        {!canBet
                          ? phase === 'dropping'
                            ? 'Dropping Multipliers...'
                            : 'DigiWheel Spinning...'
                          : totalStake > 0
                            ? `Spin DigiWheel (${formatCompactGc(totalStake)})`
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
              {quickStakes.map((opt) => {
                const active = selectedChip === opt.value
                return (
                  <button
                    key={`mob-fd-${opt.label}`}
                    type="button"
                    disabled={!canBet || opt.value > balance}
                    onClick={() => {
                      playSound('chip')
                      triggerHaptic('tap')
                      setSelectedChip(opt.value)
                    }}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-35 ${
                      active
                        ? 'border-fuchsia-400 bg-fuchsia-500/25 text-white'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
              <button
                type="button"
                disabled={!canBet}
                onClick={handleCoverAllBonuses}
                className="shrink-0 rounded-lg border border-fuchsia-400/55 bg-fuchsia-500/20 px-2 py-1 text-[10px] font-black text-fuchsia-200 disabled:opacity-40"
              >
                All 4
              </button>
            </div>
            <span className="shrink-0 rounded-lg border border-fuchsia-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
              {formatCompactGc(totalStake)}
            </span>
          </div>

          {phase === 'bonus' && activeBonus ? (
            <button
              type="button"
              disabled={
                activeBonus.kind === 'bar' ||
                (activeBonus.kind === 'stayin-alive' && activeBonus.stage !== 'pick-team') ||
                ((activeBonus.kind === 'disco' || activeBonus.kind === 'vip-disco') &&
                  activeBonus.stage !== 'ready')
              }
              onClick={() => {
                triggerHaptic('spinKick')
                if (activeBonus.kind === 'stayin-alive') {
                  runStayinAliveLoop(activeBonus.chosenTeam, activeBonus.dropMult)
                } else if (activeBonus.kind === 'disco' || activeBonus.kind === 'vip-disco') {
                  runDanceFloorLoop(activeBonus)
                }
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-fuchsia-400 to-cyan-400 px-4 py-2.5 text-sm font-black text-slate-950 shadow-lg active:scale-[0.98] disabled:opacity-50"
            >
              <Disc3 className="h-4 w-4" />
              <span>
                {activeBonus.kind === 'bar'
                  ? 'Tap a Neon Cocktail Above'
                  : activeBonus.kind === 'stayin-alive'
                    ? activeBonus.stage === 'pick-team'
                      ? 'Start Ball Draw'
                      : 'Drawing Ladder...'
                    : activeBonus.stage === 'ready'
                      ? 'Spin Vinyl DJ'
                      : 'Dancing...'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canBet || totalStake <= 0 || totalStake > balance}
              onClick={handleSpinWheel}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#e879f9] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(232,121,249,0.35)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trophy className="h-4 w-4" />
              <span>
                {!canBet
                  ? phase === 'dropping'
                    ? 'Dropping Multipliers...'
                    : 'Spinning Disco...'
                  : totalStake > 0
                    ? `Spin Disco (${formatCompactGc(totalStake)})`
                    : 'Tap Spots to Spin Disco'}
              </span>
            </button>
          )}
        </div>
      </div>

      <AnimeCutInOverlay
        payload={cutIn}
        onComplete={() => setCutIn(null)}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="funky-disco"
        gameTitle="Funky Disco DigiWheel"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default FunkyDiscoGame
