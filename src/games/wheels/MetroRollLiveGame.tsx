import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Building2,
  Crown,
  Dices,
  Flame,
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
import { nextFloat, nextInt, nextRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'

// ---------------------------------------------------------------------------
// Constants & Strict RTP Math Specification (~96.3% RTP)
// ---------------------------------------------------------------------------

const GAME_SLUG = 'metro-roll' as GameSlug
const BASE_RTP_PCT = 96.3
const MAX_BOARD_MULT = 5000
const MAX_BOARD_ROLLS = 14

type WheelSegmentId = '1' | '2' | '5' | '10' | 'chance' | '2-rolls' | '4-rolls'
type GamePhase = 'betting' | 'spinning' | 'chance-reveal' | 'bonus-board' | 'settled'
type BoardTileKind = 'go' | 'property' | 'chance' | 'tax' | 'jail' | 'parking' | 'go-to-jail'

interface WheelBetSpot {
  id: WheelSegmentId
  label: string
  short: string
  count: number
  isBonus: boolean
  isChance?: boolean
  basePayoutMult?: number // total return multiplier (stake + profit)
  rolls?: 2 | 4
  color: string
  accent: string
  textColor: string
  payoutText: string
}

interface WheelHistoryItem {
  id: string
  segment: WheelSegmentId
  carryMult: number
  finalMult: number
  wonGc: number
  note: string
}

interface ChanceRevealCard {
  kind: 'multiplier' | 'cash'
  multiplier: number
  instantAwardGc: number
  headline: string
  subline: string
}

interface NeonTileSpec {
  index: number
  row: number // 0..6 perimeter grid
  col: number // 0..6 perimeter grid
  name: string
  shortName: string
  kind: BoardTileKind
  districtColor: string
  baseMult: number
}

interface LiveNeonTile extends NeonTileSpec {
  currentMult: number
  level: number // 0 = base, 1 = neon tower, 2 = apex skyscraper
}

interface BoardLogEntry {
  id: string
  rollNum: number
  d1: number
  d2: number
  isDoubles: boolean
  tileName: string
  summary: string
  totalAfter: number
}

interface NeonBoardState {
  mode: 'wheel' | 'bonus-buy'
  triggerLabel: string
  baseStake: number
  entryPaid: number
  carryBoost: number
  tiles: LiveNeonTile[]
  pawnPos: number
  visited: number[]
  rollsLeft: number
  rollsUsed: number
  totalMult: number
  goPasses: number
  inJail: boolean
  jailTries: number
  dice: [number, number]
  diceRolling: boolean
  rollSeq: number
  isHopping: boolean
  stage: 'upgrades' | 'ready' | 'rolling' | 'finished'
  banner: string
  cardModal: { title: string; body: string; tone: 'cyan' | 'amber' | 'rose' } | null
  log: BoardLogEntry[]
  finalPayoutGc: number
  receipt: FairnessReceipt
}

interface ChipOption {
  label: string
  amount: number
  bg: string
  border: string
  text: string
}

// All 7 wheel segments are bettable!
// 54-segment distribution: 1× (22), 2× (15), 5× (7), 10× (4), CHANCE (2), 2 ROLLS (3), 4 ROLLS (1) = 54
const WHEEL_BET_SPOTS: readonly WheelBetSpot[] = [
  {
    id: '1',
    label: '1×',
    short: '1',
    count: 22,
    isBonus: false,
    basePayoutMult: 2,
    color: '#38bdf8',
    accent: '#0369a1',
    textColor: '#031525',
    payoutText: '1:1',
  },
  {
    id: '2',
    label: '2×',
    short: '2',
    count: 15,
    isBonus: false,
    basePayoutMult: 3,
    color: '#10b981',
    accent: '#047857',
    textColor: '#022c22',
    payoutText: '2:1',
  },
  {
    id: '5',
    label: '5×',
    short: '5',
    count: 7,
    isBonus: false,
    basePayoutMult: 6,
    color: '#a855f7',
    accent: '#6b21a8',
    textColor: '#faf5ff',
    payoutText: '5:1',
  },
  {
    id: '10',
    label: '10×',
    short: '10',
    count: 4,
    isBonus: false,
    basePayoutMult: 11,
    color: '#f43f5e',
    accent: '#9f1239',
    textColor: '#fff1f2',
    payoutText: '10:1',
  },
  {
    id: 'chance',
    label: 'CHANCE',
    short: '?',
    count: 2,
    isBonus: false,
    isChance: true,
    basePayoutMult: 26,
    color: '#f59e0b',
    accent: '#b45309',
    textColor: '#1f1002',
    payoutText: '25:1 + Boost',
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
    payoutText: 'City · 2 Rolls',
  },
  {
    id: '4-rolls',
    label: '4 ROLLS',
    short: '4R',
    count: 1,
    isBonus: true,
    rolls: 4,
    color: '#ec4899',
    accent: '#9d174d',
    textColor: '#fef9c3',
    payoutText: 'City · 4 Rolls',
  },
]

const SPOT_MAP: Record<WheelSegmentId, WheelBetSpot> = Object.fromEntries(
  WHEEL_BET_SPOTS.map((s) => [s.id, s]),
) as Record<WheelSegmentId, WheelBetSpot>

// Exact 54-segment balanced neon wheel sequence:
// 1×(22), 2×(15), 5×(7), 10×(4), chance(2), 2-rolls(3), 4-rolls(1) = 54
const WHEEL_SEGMENTS: readonly WheelSegmentId[] = [
  '4-rolls', '1', '2', '1', '5', '1', '2', '10', '1',
  '2-rolls', '1', '2', '5', '1', '2', '1', '2', '5',
  'chance',  '1', '2', '1', '10', '1', '2', '5', '1',
  '2-rolls', '1', '2', '1', '5', '2', '1', '2', '1',
  'chance',  '1', '2', '10', '1', '2', '1', '5', '2',
  '2-rolls', '1', '2', '1', '5', '1', '10', '2', '1',
]

const CHANCE_MULT_POOL = [3, 4, 5, 6, 8, 10] as const
const CHANCE_CASH_POOL = [3, 4, 5, 8] as const

// 24 Perimeter Tiles around a 7×7 Neon City Grid
// Traversal: Bottom-Right GO (6,6) -> Bottom edge left -> JAIL (6,0) -> Left edge up -> FREE PARKING (0,0) -> Top edge right -> GO TO JAIL (0,6) -> Right edge down -> back to GO
const NEON_BOARD_TILES: readonly NeonTileSpec[] = [
  { index: 0, row: 6, col: 6, name: 'GO · Neon Gate', shortName: 'GO 2×', kind: 'go', districtColor: '#facc15', baseMult: 10 },
  { index: 1, row: 6, col: 5, name: 'Cyber Alley', shortName: 'CYBER', kind: 'property', districtColor: '#22d3ee', baseMult: 2 },
  { index: 2, row: 6, col: 4, name: 'Neon Row', shortName: 'NEON', kind: 'property', districtColor: '#22d3ee', baseMult: 4 },
  { index: 3, row: 6, col: 3, name: 'Pulse Plaza', shortName: 'PULSE', kind: 'property', districtColor: '#34d399', baseMult: 6 },
  { index: 4, row: 6, col: 2, name: 'Chance Card', shortName: 'CHANCE', kind: 'chance', districtColor: '#f59e0b', baseMult: 0 },
  { index: 5, row: 6, col: 1, name: 'Chrome Heights', shortName: 'CHROME', kind: 'property', districtColor: '#34d399', baseMult: 8 },
  { index: 6, row: 6, col: 0, name: 'Metro Jail', shortName: 'JAIL', kind: 'jail', districtColor: '#94a3b8', baseMult: 0 },
  { index: 7, row: 5, col: 0, name: 'Laser Wharf', shortName: 'LASER', kind: 'property', districtColor: '#38bdf8', baseMult: 10 },
  { index: 8, row: 4, col: 0, name: 'City Tax', shortName: 'TAX -10%', kind: 'tax', districtColor: '#f43f5e', baseMult: 0 },
  { index: 9, row: 3, col: 0, name: 'Synth Square', shortName: 'SYNTH', kind: 'property', districtColor: '#38bdf8', baseMult: 14 },
  { index: 10, row: 2, col: 0, name: 'Prism Strip', shortName: 'PRISM', kind: 'property', districtColor: '#a855f7', baseMult: 18 },
  { index: 11, row: 1, col: 0, name: 'Velvet Mile', shortName: 'VELVET', kind: 'property', districtColor: '#a855f7', baseMult: 24 },
  { index: 12, row: 0, col: 0, name: 'Free Parking', shortName: 'PARK +20×', kind: 'parking', districtColor: '#10b981', baseMult: 20 },
  { index: 13, row: 0, col: 1, name: 'Nova Terrace', shortName: 'NOVA', kind: 'property', districtColor: '#ec4899', baseMult: 30 },
  { index: 14, row: 0, col: 2, name: 'Chance Card', shortName: 'CHANCE', kind: 'chance', districtColor: '#f59e0b', baseMult: 0 },
  { index: 15, row: 0, col: 3, name: 'Arcadia Row', shortName: 'ARCADIA', kind: 'property', districtColor: '#ec4899', baseMult: 40 },
  { index: 16, row: 0, col: 4, name: 'Quantum Spire', shortName: 'QUANTUM', kind: 'property', districtColor: '#fb7185', baseMult: 55 },
  { index: 17, row: 0, col: 5, name: 'Helios Loft', shortName: 'HELIOS', kind: 'property', districtColor: '#fb7185', baseMult: 75 },
  { index: 18, row: 0, col: 6, name: 'Go To Jail', shortName: 'TO JAIL', kind: 'go-to-jail', districtColor: '#ef4444', baseMult: 0 },
  { index: 19, row: 1, col: 6, name: 'Apex Tower', shortName: 'APEX', kind: 'property', districtColor: '#f59e0b', baseMult: 100 },
  { index: 20, row: 2, col: 6, name: 'Luxury Tax', shortName: 'TAX -10%', kind: 'tax', districtColor: '#f43f5e', baseMult: 0 },
  { index: 21, row: 3, col: 6, name: 'Skyline Villa', shortName: 'SKYLINE', kind: 'property', districtColor: '#facc15', baseMult: 150 },
  { index: 22, row: 4, col: 6, name: 'Diamond Crown', shortName: 'DIAMOND', kind: 'property', districtColor: '#38bdf8', baseMult: 250 },
  { index: 23, row: 5, col: 6, name: 'Metro Citadel', shortName: 'CITADEL', kind: 'property', districtColor: '#fde047', baseMult: 500 },
]

// ---------------------------------------------------------------------------
// Helpers (100% Provably Fair RNG via src/core/rng.ts)
// ---------------------------------------------------------------------------

function getChipOptions(balance: number): ChipOption[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', amount: 1_000, bg: '#0c2738', border: '#38bdf8', text: '#bae6fd' },
      { label: '10K', amount: 10_000, bg: '#2e1065', border: '#c084fc', text: '#f3e8ff' },
      { label: '50K', amount: 50_000, bg: '#4c0519', border: '#fb7185', text: '#ffe4e6' },
      { label: '100K', amount: 100_000, bg: '#451a03', border: '#facc15', text: '#fef9c3' },
    ]
  }
  if (balance >= 50_000) {
    return [
      { label: '25', amount: 25, bg: '#064e3b', border: '#34d399', text: '#a7f3d0' },
      { label: '100', amount: 100, bg: '#0c2738', border: '#38bdf8', text: '#bae6fd' },
      { label: '500', amount: 500, bg: '#2e1065', border: '#c084fc', text: '#f3e8ff' },
      { label: '2.5K', amount: 2_500, bg: '#451a03', border: '#facc15', text: '#fef9c3' },
    ]
  }
  return [
    { label: '5', amount: 5, bg: '#064e3b', border: '#34d399', text: '#a7f3d0' },
    { label: '25', amount: 25, bg: '#0c2738', border: '#38bdf8', text: '#bae6fd' },
    { label: '100', amount: 100, bg: '#2e1065', border: '#c084fc', text: '#f3e8ff' },
    { label: '500', amount: 500, bg: '#451a03', border: '#facc15', text: '#fef9c3' },
  ]
}

function easeOutNeonWheel(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  const base = 1 - Math.pow(1 - c, 4.3)
  const settle = c > 0.89 ? Math.sin(((c - 0.89) / 0.11) * Math.PI) * 0.0022 : 0
  return base + settle
}

function buildNeonBoardTiles(carryBoost: number): {
  tiles: LiveNeonTile[]
  summary: string
} {
  const tiles: LiveNeonTile[] = NEON_BOARD_TILES.map((t) => ({
    ...t,
    currentMult:
      t.kind === 'property'
        ? Math.min(MAX_BOARD_MULT, Math.round(t.baseMult * carryBoost))
        : t.baseMult,
    level: 0,
  }))

  const propIds = tiles.filter((t) => t.kind === 'property').map((t) => t.index)
  let towers = 0
  for (let i = 0; i < 3; i += 1) {
    const pick = propIds[nextInt(`metroroll:tower:${i}`, propIds.length)]
    const tile = tiles[pick]
    if (!tile) continue
    const add = (10 + nextInt(`metroroll:tower-v:${i}`, 4) * 8) * carryBoost
    tile.level = Math.max(tile.level, 1)
    tile.currentMult = Math.min(MAX_BOARD_MULT, Math.round(tile.currentMult + add))
    towers += 1
  }

  const highIds = propIds.filter((idx) => idx >= 13)
  const apexIdx = highIds[nextInt('metroroll:apex', highIds.length)]
  if (typeof apexIdx === 'number' && tiles[apexIdx]) {
    tiles[apexIdx].level = 2
    tiles[apexIdx].currentMult = Math.min(
      MAX_BOARD_MULT,
      Math.round(tiles[apexIdx].currentMult + 75 * carryBoost),
    )
  }

  return {
    tiles,
    summary: `${towers} Neon Towers & 1 Apex Skyscraper upgraded on the Skyline Board!`,
  }
}

// ---------------------------------------------------------------------------
// Canvas 2D HiDPI 54-Segment Neon Money Wheel Renderer
// ---------------------------------------------------------------------------

function drawNeonMoneyWheel(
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
  const cssSize = canvas.clientWidth || 320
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
  const wheelR = cssSize * 0.43
  const hubR = cssSize * 0.155
  const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length

  // Outer Cyber-Neon Rim
  const rimGrad = ctx.createRadialGradient(cx, cy, wheelR, cx, cy, outerR)
  rimGrad.addColorStop(0, '#0f172a')
  rimGrad.addColorStop(0.42, '#06b6d4')
  rimGrad.addColorStop(0.68, '#ec4899')
  rimGrad.addColorStop(0.9, '#1e1b4b')
  rimGrad.addColorStop(1, '#020617')
  ctx.beginPath()
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2)
  ctx.fillStyle = rimGrad
  ctx.fill()
  ctx.lineWidth = 2.2
  ctx.strokeStyle = carryMult > 1 ? '#fde047' : '#67e8f9'
  ctx.stroke()

  // 27 Chasing Studio Neon Bulbs
  const bulbCount = 27
  const bulbOrbit = (outerR + wheelR) * 0.504
  for (let b = 0; b < bulbCount; b += 1) {
    const a = (b / bulbCount) * Math.PI * 2 - Math.PI / 2
    const bx = cx + Math.cos(a) * bulbOrbit
    const by = cy + Math.sin(a) * bulbOrbit
    const lit = (b + ledPhase) % 3 === 0
    ctx.beginPath()
    ctx.arc(bx, by, lit ? 3.2 : 2.1, 0, Math.PI * 2)
    ctx.fillStyle = lit
      ? b % 2 === 0
        ? '#fde047'
        : '#67e8f9'
      : 'rgba(148, 163, 184, 0.35)'
    ctx.fill()
  }

  // 54 Wheel Segments
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const segId = WHEEL_SEGMENTS[i]
    const spec = SPOT_MAP[segId]
    const startA = -Math.PI / 2 + rotation + i * sliceAngle - sliceAngle / 2
    const endA = startA + sliceAngle
    const midA = (startA + endA) / 2

    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, wheelR, startA, endA)
    ctx.closePath()

    const segGrad = ctx.createRadialGradient(cx, cy, hubR, cx, cy, wheelR)
    if (segId === '4-rolls') {
      segGrad.addColorStop(0, '#831843')
      segGrad.addColorStop(0.55, '#ec4899')
      segGrad.addColorStop(1, '#fde047')
    } else if (segId === '2-rolls') {
      segGrad.addColorStop(0, '#92400e')
      segGrad.addColorStop(0.65, '#f59e0b')
      segGrad.addColorStop(1, '#fef08a')
    } else if (segId === 'chance') {
      segGrad.addColorStop(0, '#7c2d12')
      segGrad.addColorStop(0.6, '#ea580c')
      segGrad.addColorStop(1, '#fbbf24')
    } else {
      segGrad.addColorStop(0, spec.accent)
      segGrad.addColorStop(1, spec.color)
    }

    ctx.fillStyle = segGrad
    ctx.fill()
    ctx.lineWidth = carryMult > 1 ? 1.15 : 0.75
    ctx.strokeStyle = carryMult > 1 ? 'rgba(253, 224, 71, 0.8)' : 'rgba(2, 6, 23, 0.78)'
    ctx.stroke()

    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(midA)
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = spec.textColor
    const isSpecial = segId === '2-rolls' || segId === '4-rolls' || segId === 'chance'
    const fontSize = Math.max(8, Math.round(cssSize * (isSpecial ? 0.025 : 0.028)))
    ctx.font = `900 ${fontSize}px ui-sans-serif, system-ui, sans-serif`
    ctx.fillText(spec.short, wheelR - 10, 0)
    ctx.restore()
  }

  // Rim Divider Pegs
  for (let i = 0; i < WHEEL_SEGMENTS.length; i += 1) {
    const pegA = -Math.PI / 2 + rotation + i * sliceAngle + sliceAngle / 2
    const px = cx + Math.cos(pegA) * (wheelR - 3.5)
    const py = cy + Math.sin(pegA) * (wheelR - 3.5)
    ctx.beginPath()
    ctx.arc(px, py, 2.2, 0, Math.PI * 2)
    ctx.fillStyle = '#f8fafc'
    ctx.fill()
    ctx.lineWidth = 0.8
    ctx.strokeStyle = '#0f172a'
    ctx.stroke()
  }

  // Center Neon Hub
  const hubGrad = ctx.createRadialGradient(cx - 6, cy - 6, 3, cx, cy, hubR)
  hubGrad.addColorStop(0, '#1e1b4b')
  hubGrad.addColorStop(0.7, '#0f172a')
  hubGrad.addColorStop(1, '#020617')
  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.fillStyle = hubGrad
  ctx.fill()
  ctx.lineWidth = 3.8
  ctx.strokeStyle = carryMult > 1 ? '#fde047' : '#22d3ee'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = carryMult > 1 ? '#fef08a' : '#67e8f9'
  ctx.font = `900 ${Math.max(11, Math.round(cssSize * 0.042))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(carryMult > 1 ? `${carryMult}× LIVE` : centerTitle, cx, cy - 7)
  ctx.fillStyle = '#f0abfc'
  ctx.font = `800 ${Math.max(8, Math.round(cssSize * 0.022))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(centerSub, cx, cy + 12)

  // Overhead 12-o'clock Neon Pointer Flapper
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
  ptrGrad.addColorStop(1, '#ec4899')
  ctx.fillStyle = ptrGrad
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2)
  ctx.fillStyle = '#22d3ee'
  ctx.fill()
  ctx.restore()

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Twin Neon Dice SVG Component
// ---------------------------------------------------------------------------

const PIP_MAP: Record<number, Array<[number, number]>> = {
  1: [[28, 28]],
  2: [[16, 16], [40, 40]],
  3: [[16, 16], [28, 28], [40, 40]],
  4: [[16, 16], [40, 16], [16, 40], [40, 40]],
  5: [[16, 16], [40, 16], [28, 28], [16, 40], [40, 40]],
  6: [[16, 15], [40, 15], [16, 28], [40, 28], [16, 41], [40, 41]],
}

function NeonDie({
  value,
  rolling,
  index,
  rollSeq,
}: {
  value: number
  rolling: boolean
  index: number
  rollSeq: number
}) {
  const pips = PIP_MAP[value] ?? PIP_MAP[1]
  const dir = index === 0 ? 1 : -1
  return (
    <motion.div
      key={`die-${index}-${rollSeq}-${rolling ? 'r' : 's'}`}
      initial={rolling ? { rotate: 0, scale: 1 } : { scale: 1.12, rotate: dir * 12 }}
      animate={
        rolling
          ? { rotate: [0, dir * 180, dir * 360], y: [0, -14, 0], scale: [1, 1.12, 1] }
          : { rotate: 0, y: 0, scale: 1 }
      }
      transition={rolling ? { duration: 0.55, ease: 'easeOut' } : { type: 'spring', stiffness: 360, damping: 20 }}
      className="h-12 w-12 shrink-0 sm:h-14 sm:w-14"
    >
      <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-[0_0_14px_rgba(34,211,238,0.65)]">
        <defs>
          <linearGradient id={`neon-die-${index}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={index === 0 ? '#22d3ee' : '#f472b6'} />
            <stop offset="100%" stopColor={index === 0 ? '#0369a1' : '#9d174d'} />
          </linearGradient>
        </defs>
        <rect x="6" y="7" width="52" height="52" rx="12" fill="#020617" />
        <rect
          x="4"
          y="4"
          width="52"
          height="52"
          rx="12"
          fill={`url(#neon-die-${index})`}
          stroke="#e0f2fe"
          strokeWidth="2"
        />
        {pips.map(([px, py], i) => (
          <circle key={i} cx={px + 2} cy={py + 2} r="4.5" fill="#fef9c3" />
        ))}
      </svg>
    </motion.div>
  )
}

// ---------------------------------------------------------------------------
// 24-Tile Neon City Property Perimeter Board Component
// ---------------------------------------------------------------------------

function NeonCityPropertyBoard({
  board,
  onRollDice,
  onFinishBoard,
  reducedMotion,
}: {
  board: NeonBoardState
  onRollDice: () => void
  onFinishBoard: () => void
  reducedMotion: boolean
}) {
  const tileByCoord = useMemo(() => {
    const map = new Map<string, LiveNeonTile>()
    for (const t of board.tiles) {
      map.set(`${t.row}-${t.col}`, t)
    }
    return map
  }, [board.tiles])

  const activeTile = board.tiles[board.pawnPos]
  const canRoll = board.stage === 'ready' && !board.diceRolling && !board.isHopping && board.rollsLeft > 0

  return (
    <div className="relative flex flex-col gap-3 rounded-2xl border border-cyan-400/35 bg-[radial-gradient(ellipse_at_center,rgba(34,211,238,0.16),transparent_65%),linear-gradient(180deg,#070d1e_0%,#030612_100%)] p-2.5 shadow-[0_0_45px_rgba(34,211,238,0.18)] sm:p-4">
      {/* Top Board Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/50 bg-fuchsia-500/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-fuchsia-200">
            <Building2 className="h-3 w-3" />
            {board.triggerLabel}
          </span>
          {board.goPasses > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-400/20 px-2 py-0.5 text-[10px] font-black text-amber-200">
              PASS GO ×{Math.pow(2, board.goPasses)}
            </span>
          )}
          {board.inJail && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/60 bg-rose-500/20 px-2 py-0.5 text-[10px] font-black text-rose-200">
              <Lock className="h-3 w-3" /> IN JAIL (DOUBLES TO ESCAPE)
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs font-black tabular-nums">
          <span className="text-cyan-300">
            ROLLS LEFT: <strong className="text-white">{board.rollsLeft}</strong>
          </span>
          <span className="text-amber-300">
            TOTAL: <strong className="text-amber-200">{board.totalMult.toLocaleString('en-US')}×</strong>
          </span>
          <span className="hidden text-emerald-300 sm:inline">
            EST. PAYOUT: {formatCredits(round2(board.baseStake * board.totalMult))}
          </span>
        </div>
      </div>

      {/* 7×7 Perimeter Neon Grid */}
      <div className="relative mx-auto w-full max-w-[660px]">
        <div
          className="grid grid-cols-7 gap-1 sm:gap-1.5"
          aria-label="24-tile Neon City Property Board"
        >
          {Array.from({ length: 49 }).map((_, cellIdx) => {
            const r = Math.floor(cellIdx / 7)
            const c = cellIdx % 7

            // Central 5×5 Neon Skyline & Twin Dice Cockpit
            if (r === 1 && c === 1) {
              return (
                <div
                  key="center-arena"
                  className="col-span-5 row-span-5 relative flex flex-col items-center justify-between overflow-hidden rounded-xl border border-cyan-400/35 bg-[radial-gradient(circle_at_50%_20%,rgba(236,72,153,0.22),transparent_58%),radial-gradient(circle_at_50%_85%,rgba(34,211,238,0.20),transparent_62%),#050a18] p-2.5 text-center sm:p-4"
                >
                  {/* Holographic City Skyline Glow */}
                  <div className="space-y-0.5">
                    <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.16em] text-cyan-200">
                      NEON CITY PROPERTY BONUS
                    </span>
                    <div className="text-2xl font-black tracking-tight text-amber-300 tabular-nums sm:text-4xl">
                      {board.totalMult.toLocaleString('en-US')}×
                    </div>
                    <p className="text-[10px] font-bold text-slate-300 sm:text-xs">
                      {activeTile.name}
                    </p>
                  </div>

                  {/* Twin Neon Dice Stage */}
                  <div className="my-1.5 flex items-center justify-center gap-3 sm:gap-4">
                    <NeonDie value={board.dice[0]} rolling={board.diceRolling} index={0} rollSeq={board.rollSeq} />
                    <NeonDie value={board.dice[1]} rolling={board.diceRolling} index={1} rollSeq={board.rollSeq} />
                  </div>

                  {/* Action / Status Banner */}
                  <div className="w-full space-y-2">
                    <p className="min-h-[28px] text-[10.5px] font-bold leading-snug text-cyan-100 sm:text-xs">
                      {board.banner}
                    </p>

                    {board.stage === 'finished' ? (
                      <button
                        type="button"
                        onClick={onFinishBoard}
                        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-amber-200/80 bg-gradient-to-r from-amber-300 via-yellow-400 to-emerald-400 px-3 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_24px_rgba(250,204,21,0.45)] transition hover:brightness-110 active:scale-95"
                      >
                        <Trophy className="h-4 w-4" />
                        Collect {formatCredits(board.finalPayoutGc)}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canRoll}
                        onClick={onRollDice}
                        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-200/80 bg-gradient-to-r from-cyan-400 via-sky-400 to-fuchsia-400 px-3 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.45)] transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Dices className="h-4 w-4" />
                        {board.stage === 'upgrades'
                          ? 'Upgrading Skyline…'
                          : board.diceRolling || board.isHopping
                            ? 'Advancing Pawn…'
                            : `Roll Twin Dice (${board.rollsLeft})`}
                      </button>
                    )}
                  </div>

                  {/* Floating Chance / Event Card Modal */}
                  <AnimatePresence>
                    {board.cardModal && (
                      <motion.div
                        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.88 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.92 }}
                        className={`absolute inset-x-3 top-1/2 z-20 -translate-y-1/2 rounded-xl border-2 p-3 shadow-2xl backdrop-blur-md ${
                          board.cardModal.tone === 'amber'
                            ? 'border-amber-300 bg-amber-950/92 text-amber-100'
                            : board.cardModal.tone === 'rose'
                              ? 'border-rose-400 bg-rose-950/92 text-rose-100'
                              : 'border-cyan-300 bg-slate-950/92 text-cyan-100'
                        }`}
                      >
                        <p className="text-[10px] font-black uppercase tracking-[0.16em]">
                          {board.cardModal.title}
                        </p>
                        <p className="mt-1 text-xs font-bold">{board.cardModal.body}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )
            }

            // Skip interior cells covered by col-span-5 row-span-5
            if (r >= 1 && r <= 5 && c >= 1 && c <= 5) return null

            const tile = tileByCoord.get(`${r}-${c}`)
            if (!tile) return null

            const isCurrent = board.pawnPos === tile.index
            const wasVisited = board.visited.includes(tile.index)
            const isCorner =
              tile.kind === 'go' ||
              tile.kind === 'jail' ||
              tile.kind === 'parking' ||
              tile.kind === 'go-to-jail'

            return (
              <div
                key={tile.index}
                data-board-tile={tile.index}
                className={`relative flex min-h-[54px] flex-col items-center justify-between overflow-hidden rounded-lg border p-1 text-center transition-all sm:min-h-[68px] sm:p-1.5 ${
                  isCurrent
                    ? 'z-10 scale-[1.06] border-amber-300 bg-cyan-950/95 shadow-[0_0_20px_rgba(250,204,21,0.75)]'
                    : wasVisited
                      ? 'border-cyan-400/55 bg-slate-900/90'
                      : isCorner
                        ? 'border-fuchsia-400/45 bg-indigo-950/75'
                        : 'border-white/12 bg-slate-950/85'
                }`}
              >
                {/* Neon District Bar */}
                <span
                  className="h-1.5 w-full rounded-full"
                  style={{
                    backgroundColor: tile.districtColor,
                    boxShadow: `0 0 8px ${tile.districtColor}`,
                  }}
                />

                {/* Tile Name */}
                <span className="truncate w-full text-[7.5px] font-black uppercase leading-tight tracking-tight text-slate-200 sm:text-[9px]">
                  {tile.shortName}
                </span>

                {/* Multiplier or Icon */}
                {tile.kind === 'property' ? (
                  <span className="text-[9.5px] font-black tabular-nums text-amber-300 sm:text-[11px]">
                    {tile.currentMult}×
                  </span>
                ) : tile.kind === 'go' ? (
                  <span className="text-[8.5px] font-black text-emerald-300">+10×</span>
                ) : tile.kind === 'parking' ? (
                  <span className="text-[8.5px] font-black text-emerald-300">+20×</span>
                ) : tile.kind === 'chance' ? (
                  <Sparkles className="h-3 w-3 text-amber-300" />
                ) : (
                  <span className="text-[8px] font-black text-rose-300">
                    {tile.kind === 'jail' ? 'VISIT' : tile.kind === 'go-to-jail' ? 'LOCK' : '-10%'}
                  </span>
                )}

                {/* Upgrade Pips */}
                {tile.level > 0 && (
                  <span
                    className={`absolute right-0.5 top-2 rounded px-0.5 text-[7px] font-black leading-none ${
                      tile.level === 2
                        ? 'bg-amber-300 text-slate-950'
                        : 'bg-cyan-400 text-slate-950'
                    }`}
                  >
                    {tile.level === 2 ? '★' : '▲'}
                  </span>
                )}

                {/* Glowing Holographic Pawn */}
                {isCurrent && (
                  <motion.div
                    layoutId="metro-roll-holo-pawn"
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    className="pointer-events-none absolute inset-0 flex items-center justify-center bg-cyan-400/15"
                  >
                    <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-gradient-to-br from-cyan-300 via-fuchsia-400 to-amber-300 text-[10px] font-black text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.95)] sm:h-7 sm:w-7">
                      ▲
                    </span>
                  </motion.div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Compact Recent Board Rolls Feed */}
      {board.log.length > 0 && (
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pt-0.5">
          {board.log.slice(0, 6).map((entry) => (
            <div
              key={entry.id}
              className="shrink-0 rounded-lg border border-white/10 bg-slate-950/75 px-2.5 py-1 text-[10px] font-bold text-slate-200"
            >
              <span className="text-cyan-300">
                R{entry.rollNum}: [{entry.d1}+{entry.d2}]
                {entry.isDoubles ? ' 2×' : ''}
              </span>{' '}
              · {entry.tileName} · <strong className="text-amber-300">{entry.summary}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main Component: MetroRollLiveGame
// ---------------------------------------------------------------------------

export function MetroRollLiveGame() {
  const balance = useWalletStore((s) => s.balance)
  const turboMode = useWalletStore((s) => s.turboMode)
  const storeReduced = useWalletStore((s) => s.reducedMotion)
  const osReduced = useReducedMotion()
  const reducedMotion = Boolean(osReduced || storeReduced)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const chipOptions = useMemo(() => getChipOptions(balance), [balance])
  const [selectedChip, setSelectedChip] = useState<number>(() => chipOptions[1]?.amount ?? 25)

  useEffect(() => {
    if (!chipOptions.some((c) => c.amount === selectedChip)) {
      setSelectedChip(chipOptions[1]?.amount ?? chipOptions[0].amount)
    }
  }, [chipOptions, selectedChip])

  const [bets, setBets] = useState<Partial<Record<WheelSegmentId, number>>>({})
  const [lastBets, setLastBets] = useState<Partial<Record<WheelSegmentId, number>>>({})
  const [phase, setPhase] = useState<GamePhase>('betting')
  const [carryMult, setCarryMult] = useState<number>(1)
  const [landedSegment, setLandedSegment] = useState<WheelSegmentId | null>(null)
  const [chanceCard, setChanceCard] = useState<ChanceRevealCard | null>(null)
  const [board, setBoard] = useState<NeonBoardState | null>(null)
  const [lastPayout, setLastPayout] = useState<number | null>(null)
  const [statusNote, setStatusNote] = useState(
    'Place Virtual GC chips on any of the 7 neon wheel segments and spin!',
  )
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>('METRO ROLL LIVE — CHIPS ON THE WHEEL!')
  const [history, setHistory] = useState<WheelHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rotationRef = useRef<number>(0)
  const flapperRef = useRef<number>(0)
  const ledPhaseRef = useRef<number>(0)
  const rafRef = useRef<number | null>(null)
  const timersRef = useRef<number[]>([])
  const activeBetsRef = useRef<Partial<Record<WheelSegmentId, number>>>({})
  const activeStakeRef = useRef<number>(0)
  const carryMultRef = useRef<number>(1)
  const boardRef = useRef<NeonBoardState | null>(null)
  boardRef.current = board

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id)
      fn()
    }, ms)
    timersRef.current.push(id)
    return id
  }, [])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const totalBet = useMemo(
    () => round2(Object.values(bets).reduce((sum, v) => sum + (v ?? 0), 0)),
    [bets],
  )
  const canEditBets = phase === 'betting' || phase === 'settled'

  // Redraw wheel idle loop / LED chase
  useEffect(() => {
    const redraw = () => {
      if (!canvasRef.current) return
      const label = landedSegment ? SPOT_MAP[landedSegment].label : 'METRO'
      const sub = landedSegment ? 'LAST HIT' : '54 SEG'
      drawNeonMoneyWheel(
        canvasRef.current,
        rotationRef.current,
        flapperRef.current,
        ledPhaseRef.current,
        carryMult,
        label,
        sub,
      )
    }
    redraw()
    const iv = window.setInterval(() => {
      ledPhaseRef.current = (ledPhaseRef.current + 1) % 3
      if (phase !== 'spinning') redraw()
    }, 340)
    return () => window.clearInterval(iv)
  }, [carryMult, landedSegment, phase])

  // ---------------------------------------------------------------------------
  // Betting Actions
  // ---------------------------------------------------------------------------

  const placeChipOnSegment = useCallback(
    (segId: WheelSegmentId) => {
      if (!canEditBets) return
      const remaining = round2(balance - totalBet)
      const add = Math.min(selectedChip, remaining)
      if (add <= 0) {
        playSound('lose')
        setHostCallout('INSUFFICIENT VIRTUAL GC!')
        return
      }
      playSound('chip')
      triggerHaptic('tap')
      setBets((prev) => ({ ...prev, [segId]: round2((prev[segId] ?? 0) + add) }))
      setHostMood('idle')
      setHostCallout(`${SPOT_MAP[segId].label} BACKED WITH ${formatCompactGc(add)}!`)
    },
    [balance, canEditBets, selectedChip, totalBet],
  )

  const handleClearBets = useCallback(() => {
    if (!canEditBets || totalBet <= 0) return
    playSound('click')
    setBets({})
  }, [canEditBets, totalBet])

  const handleDoubleBets = useCallback(() => {
    if (!canEditBets || totalBet <= 0) return
    if (round2(totalBet * 2) > balance) {
      playSound('lose')
      return
    }
    playSound('chip')
    triggerHaptic('tap')
    setBets((prev) => {
      const next: Partial<Record<WheelSegmentId, number>> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (v && v > 0) next[k as WheelSegmentId] = round2(v * 2)
      }
      return next
    })
  }, [balance, canEditBets, totalBet])

  const handleRebet = useCallback(() => {
    if (!canEditBets) return
    const prevSum = round2(Object.values(lastBets).reduce((s, v) => s + (v ?? 0), 0))
    if (prevSum <= 0 || prevSum > balance) return
    playSound('chip')
    triggerHaptic('tap')
    setBets({ ...lastBets })
  }, [balance, canEditBets, lastBets])

  const handleBetAllBonus = useCallback(() => {
    if (!canEditBets) return
    const targets: WheelSegmentId[] = ['chance', '2-rolls', '4-rolls']
    const needed = round2(selectedChip * targets.length)
    if (round2(totalBet + needed) > balance) {
      playSound('lose')
      return
    }
    playSound('chip')
    triggerHaptic('tap')
    setBets((prev) => {
      const next = { ...prev }
      for (const id of targets) next[id] = round2((next[id] ?? 0) + selectedChip)
      return next
    })
    setHostCallout('ALL BONUS SEGMENTS LOCKED IN!')
  }, [balance, canEditBets, selectedChip, totalBet])

  // ---------------------------------------------------------------------------
  // Settlement Helper
  // ---------------------------------------------------------------------------

  const settleOutcome = useCallback(
    (params: {
      segment: WheelSegmentId
      stakeUsed: number
      payout: number
      finalMult: number
      carryUsed: number
      note: string
      receipt: FairnessReceipt
      isBonus?: boolean
    }) => {
      const { segment, stakeUsed, payout, finalMult, carryUsed, note, receipt, isBonus } = params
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
      setStatusNote(note)

      if (payout > 0) {
        if (effectiveMult >= 8 || finalMult >= 35) {
          playSound('bigwin')
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(`MEGA METRO HIT! +${formatCompactGc(payout)}!`)
          confetti({ particleCount: 110, spread: 80, origin: { y: 0.55 } })
          setBigWin({
            amount: payout,
            multiplier: effectiveMult,
            hitContext: `${isBonus ? 'NEON CITY BOARD' : SPOT_MAP[segment].label} · ${finalMult.toLocaleString('en-US')}×`,
            hitSubdetail: note,
          })
        } else {
          playSound('win')
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(`PAID ${formatCompactGc(payout)}!`)
          confetti({ particleCount: 40, spread: 58, origin: { y: 0.6 } })
        }
      } else {
        playSound('lose')
        setHostMood('bust')
        setHostCallout(`${SPOT_MAP[segment].label} HIT — SPIN AGAIN!`)
      }

      setHistory((prev) =>
        [
          {
            id: `mr-${Date.now().toString(36)}-${receipt.nonce}`,
            segment,
            carryMult: carryUsed,
            finalMult,
            wonGc: payout,
            note,
          },
          ...prev,
        ].slice(0, 14),
      )

      setResults((prev) =>
        [
          {
            id: `mr-res-${Date.now().toString(36)}-${receipt.nonce}`,
            game: GAME_SLUG,
            stake: stakeUsed,
            payout,
            net,
            multiplier: effectiveMult,
            won: payout >= stakeUsed && payout > 0,
            nonce: receipt.nonce,
            roll: receipt.roll,
            fairness: receipt,
            createdAt: Date.now(),
            meta: { segment, finalMult, carryUsed },
          },
          ...prev,
        ].slice(0, 20),
      )

      setCarryMult(1)
      carryMultRef.current = 1
      setPhase('settled')
    },
    [],
  )

  // ---------------------------------------------------------------------------
  // Launch Neon City Property Board Bonus
  // ---------------------------------------------------------------------------

  const launchNeonBoard = useCallback(
    (params: {
      mode: 'wheel' | 'bonus-buy'
      rolls: 2 | 4
      baseStake: number
      entryPaid: number
      carryBoost: number
      receipt: FairnessReceipt
    }) => {
      clearTimers()
      const { tiles, summary } = buildNeonBoardTiles(params.carryBoost)
      playSound('slotBonusIntro')
      triggerHaptic('scatter')
      setPhase('bonus-board')
      setHostMood('bigwin')
      setHostCallout(`NEON CITY BONUS LIVE — ${params.rolls} ROLLS!`)

      setBoard({
        mode: params.mode,
        triggerLabel: `${params.rolls} ROLLS BONUS`,
        baseStake: params.baseStake,
        entryPaid: params.entryPaid,
        carryBoost: params.carryBoost,
        tiles,
        pawnPos: 0,
        visited: [0],
        rollsLeft: params.rolls,
        rollsUsed: 0,
        totalMult: 2 * params.carryBoost,
        goPasses: 0,
        inJail: false,
        jailTries: 0,
        dice: [3, 4],
        diceRolling: false,
        rollSeq: 0,
        isHopping: false,
        stage: 'upgrades',
        banner: summary,
        cardModal: null,
        log: [],
        finalPayoutGc: 0,
        receipt: params.receipt,
      })

      scheduleTimer(() => {
        playSound('slotHoldFill')
        setBoard((prev) =>
          prev
            ? {
                ...prev,
                stage: 'ready',
                banner: 'Roll the Twin Neon Dice! Doubles award +1 FREE ROLL!',
              }
            : null,
        )
      }, turboMode ? 450 : 1050)
    },
    [clearTimers, scheduleTimer, turboMode],
  )

  // Instant Bonus Buy (2 ROLLS = 18× chip, 4 ROLLS = 54× chip -> ~96.3% RTP)
  const handleBonusBuy = useCallback(
    (rolls: 2 | 4) => {
      if (!canEditBets) return
      const cost = round2(selectedChip * (rolls === 4 ? 54 : 18))
      if (cost > balance) {
        playSound('lose')
        setHostCallout(`NEED ${formatCompactGc(cost)} FOR ${rolls} ROLLS BUY!`)
        return
      }
      if (!walletStore.getState().placeStake(cost, GAME_SLUG)) return
      triggerHaptic('spinKick')
      const receipt = nextRoll('metro-roll:bonus-buy')
      setBigWin(null)
      setLastPayout(null)
      launchNeonBoard({
        mode: 'bonus-buy',
        rolls,
        baseStake: selectedChip,
        entryPaid: cost,
        carryBoost: 1,
        receipt,
      })
    },
    [balance, canEditBets, launchNeonBoard, selectedChip],
  )

  // ---------------------------------------------------------------------------
  // Neon City Board Dice Roll & Hop Loop
  // ---------------------------------------------------------------------------

  const runPawnWalk = useCallback(
    (
      snap: NeonBoardState,
      d1: number,
      d2: number,
      isDoubles: boolean,
      escapedJail: boolean,
      rollNum: number,
    ) => {
      const steps = d1 + d2
      const hopMs = turboMode ? 75 : 145
      let passedGo = false

      setBoard((prev) =>
        prev
          ? {
              ...prev,
              dice: [d1, d2],
              diceRolling: false,
              isHopping: true,
              inJail: false,
              jailTries: 0,
              banner: escapedJail
                ? `JAILBREAK! Rolled Doubles [${d1}+${d2}] — advancing ${steps} tiles!`
                : isDoubles
                  ? `DOUBLES [${d1}+${d2}]! Advancing ${steps} tiles + FREE ROLL!`
                  : `Rolled ${d1} + ${d2} = ${steps} — advancing across Neon City!`,
            }
          : null,
      )

      for (let s = 1; s <= steps; s += 1) {
        const nextPos = (snap.pawnPos + s) % NEON_BOARD_TILES.length
        if (nextPos === 0 && s < steps) {
          passedGo = true
        }
        scheduleTimer(() => {
          playSound('tick', { step: s % 8 })
          setBoard((prev) =>
            prev
              ? {
                  ...prev,
                  pawnPos: nextPos,
                  visited: prev.visited.includes(nextPos) ? prev.visited : [...prev.visited, nextPos],
                }
              : null,
          )
        }, s * hopMs)
      }

      // Resolve landing tile after final hop
      scheduleTimer(() => {
        const finalPos = (snap.pawnPos + steps) % NEON_BOARD_TILES.length
        const crossedGo = passedGo || (snap.pawnPos + steps >= NEON_BOARD_TILES.length)

        setBoard((prev) => {
          if (!prev) return null
          let nextTiles = prev.tiles
          let nextTotal = prev.totalMult
          let nextGoPasses = prev.goPasses
          let nextInJail = false
          let nextPawnPos = finalPos
          const grantExtra = isDoubles && prev.rollsUsed + prev.rollsLeft < MAX_BOARD_ROLLS
          let nextRollsLeft = Math.max(0, prev.rollsLeft - 1 + (grantExtra ? 1 : 0))
          let summary = ''
          let banner = ''
          let cardModal: NeonBoardState['cardModal'] = null

          // Pass-GO 2× Board Doubler!
          if (crossedGo) {
            nextGoPasses += 1
            nextTiles = prev.tiles.map((t) =>
              t.kind === 'property'
                ? { ...t, currentMult: Math.min(MAX_BOARD_MULT, t.currentMult * 2) }
                : t,
            )
            nextTotal = Math.min(MAX_BOARD_MULT, nextTotal + 10)
            playSound('slotSpotDouble')
            triggerHaptic('cascade')
          }

          const tile = nextTiles[finalPos]

          if (tile.kind === 'property') {
            nextTotal = Math.min(MAX_BOARD_MULT, nextTotal + tile.currentMult)
            summary = `+${tile.currentMult}×`
            banner = `${crossedGo ? 'PASSED GO (2× BOARD)! ' : ''}Landed on ${tile.name} (+${tile.currentMult}×)!`
            playSound(tile.currentMult >= 50 ? 'caseRare' : 'win')
            triggerHaptic(tile.currentMult >= 50 ? 'bigWin' : 'win')
          } else if (tile.kind === 'go') {
            summary = 'GO 2× +10×'
            banner = 'Direct hit on GO! All Neon Properties DOUBLED + 10× bonus!'
            playSound('slotSpotDouble')
          } else if (tile.kind === 'parking') {
            nextTotal = Math.min(MAX_BOARD_MULT, nextTotal + 20)
            summary = '+20× PARKING'
            banner = 'Free Parking Neon Jackpot! +20× added!'
            playSound('win')
            triggerHaptic('win')
          } else if (tile.kind === 'chance') {
            const pick = nextInt(`metroroll:bchance:${rollNum}`, 3)
            if (pick === 0) {
              const boost = 15 + nextInt(`metroroll:bchance-v:${rollNum}`, 4) * 10
              nextTotal = Math.min(MAX_BOARD_MULT, nextTotal + boost)
              summary = `CHANCE +${boost}×`
              banner = `Neon Chance Card awarded +${boost}× instant boost!`
              cardModal = { title: 'NEON CHANCE SURGE', body: `+${boost}× added to your bonus pot!`, tone: 'amber' }
            } else if (pick === 1 && prev.rollsUsed + nextRollsLeft < MAX_BOARD_ROLLS) {
              nextRollsLeft += 1
              summary = '+1 EXTRA ROLL'
              banner = 'Neon Chance Card granted +1 FREE DICE ROLL!'
              cardModal = { title: 'EXTRA DICE ROLL', body: '+1 Free Roll added to your Neon City run!', tone: 'cyan' }
            } else {
              nextTiles = nextTiles.map((t) =>
                t.kind === 'property'
                  ? { ...t, currentMult: Math.min(MAX_BOARD_MULT, Math.round(t.currentMult * 1.5)) }
                  : t,
              )
              summary = 'CITY 1.5× BOOST'
              banner = 'Neon Grid Overcharge! Every property boosted 1.5×!'
              cardModal = { title: 'CITY OVERCHARGE', body: 'Every skyline district boosted by 1.5×!', tone: 'cyan' }
            }
            playSound('slotMystery')
            triggerHaptic('scatter')
          } else if (tile.kind === 'tax') {
            const taxDrop = Math.max(1, Math.floor(nextTotal * 0.1))
            nextTotal = Math.max(2, nextTotal - taxDrop)
            summary = `TAX -${taxDrop}×`
            banner = `${tile.name}: deducted ${taxDrop}× (-10%) from bonus meter.`
            cardModal = { title: tile.name.toUpperCase(), body: `City tax deducted -${taxDrop}×.`, tone: 'rose' }
            playSound('lose')
          } else if (tile.kind === 'go-to-jail') {
            nextPawnPos = 6
            nextInJail = true
            summary = 'SENT TO JAIL'
            banner = 'Security Lockdown! Teleported to Metro Jail — roll Doubles to break free!'
            cardModal = { title: 'METRO JAIL LOCKDOWN', body: 'Roll Doubles on your next turn to escape + get a free roll!', tone: 'rose' }
            playSound('lose')
          } else {
            summary = 'JUST VISITING'
            banner = 'Just Visiting Metro Jail — clear for next roll!'
            playSound('click')
          }

          if (grantExtra && !nextInJail) {
            banner += ' · DOUBLES +1 ROLL!'
          }

          const finished = nextRollsLeft <= 0
          const boostedMult = oddsPayoutMultiplier(nextTotal, BASE_RTP_PCT / 100)
          const finalPayoutGc = round2(prev.baseStake * boostedMult)

          if (finished) {
            setHostMood(boostedMult >= 25 ? 'bigwin' : 'win')
            setHostCallout(`BOARD COMPLETE! ${nextTotal}× COLLECTED!`)
          }

          return {
            ...prev,
            tiles: nextTiles,
            pawnPos: nextPawnPos,
            rollsLeft: nextRollsLeft,
            rollsUsed: rollNum,
            totalMult: nextTotal,
            goPasses: nextGoPasses,
            inJail: nextInJail,
            isHopping: false,
            stage: finished ? 'finished' : 'ready',
            banner: finished
              ? `Neon City Run Complete! Total ${nextTotal.toLocaleString('en-US')}× → ${formatCredits(finalPayoutGc)}!`
              : banner,
            cardModal,
            finalPayoutGc: finished ? finalPayoutGc : 0,
            log: [
              {
                id: `mr-log-${rollNum}`,
                rollNum,
                d1,
                d2,
                isDoubles,
                tileName: tile.name,
                summary,
                totalAfter: nextTotal,
              },
              ...prev.log,
            ],
          }
        })
      }, steps * hopMs + 140)
    },
    [scheduleTimer, turboMode],
  )

  const handleRollBoardDice = useCallback(() => {
    const current = boardRef.current
    if (!current || current.stage !== 'ready' || current.diceRolling || current.isHopping || current.rollsLeft <= 0) {
      return
    }

    const rollNum = current.rollsUsed + 1
    const d1 = nextInt(`metroroll:d1:${rollNum}`, 6) + 1
    const d2 = nextInt(`metroroll:d2:${rollNum}`, 6) + 1
    const isDoubles = d1 === d2

    playSound('diceRoll')
    triggerHaptic('spinKick')

    setBoard((prev) =>
      prev
        ? {
            ...prev,
            dice: [d1, d2],
            diceRolling: true,
            rollSeq: prev.rollSeq + 1,
            stage: 'rolling',
            cardModal: null,
            banner: 'Rolling Twin Neon Dice…',
          }
        : null,
    )

    const rollMs = turboMode ? 320 : 620
    scheduleTimer(() => {
      playSound('diceLand')
      triggerHaptic('reelStop')

      if (current.inJail) {
        if (isDoubles) {
          setHostMood('win')
          setHostCallout('DOUBLES! JAILBREAK + FREE ROLL!')
          runPawnWalk(current, d1, d2, true, true, rollNum)
        } else {
          const tries = current.jailTries + 1
          const autoBail = tries >= 2
          const nextRollsLeft = Math.max(0, current.rollsLeft - 1)
          setBoard((prev) => {
            if (!prev) return null
            const finished = nextRollsLeft <= 0
            const finalPayoutGc = round2(
              prev.baseStake * oddsPayoutMultiplier(prev.totalMult, BASE_RTP_PCT / 100),
            )
            return {
              ...prev,
              dice: [d1, d2],
              diceRolling: false,
              rollsLeft: nextRollsLeft,
              rollsUsed: rollNum,
              inJail: !autoBail,
              jailTries: autoBail ? 0 : tries,
              stage: finished ? 'finished' : 'ready',
              finalPayoutGc: finished ? finalPayoutGc : 0,
              banner: autoBail
                ? `Rolled ${d1}+${d2} — Bail posted! Free to roll next turn.`
                : `Rolled ${d1}+${d2} in Jail — need Doubles to break out!`,
              log: [
                {
                  id: `mr-log-${rollNum}`,
                  rollNum,
                  d1,
                  d2,
                  isDoubles: false,
                  tileName: 'Metro Jail',
                  summary: autoBail ? 'Bailed Out' : 'Held in Jail',
                  totalAfter: prev.totalMult,
                },
                ...prev.log,
              ],
            }
          })
          if (nextRollsLeft <= 0) playSound('win')
        }
        return
      }

      runPawnWalk(current, d1, d2, isDoubles, false, rollNum)
    }, rollMs)
  }, [runPawnWalk, scheduleTimer, turboMode])

  const handleCollectBoard = useCallback(() => {
    if (!board || board.stage !== 'finished') return
    const seg: WheelSegmentId = board.triggerLabel.startsWith('4') ? '4-rolls' : '2-rolls'
    const payout = board.finalPayoutGc
    const stakeUsed = board.entryPaid
    const totalMult = board.totalMult
    const carryUsed = board.carryBoost
    const receipt = board.receipt
    setBoard(null)
    settleOutcome({
      segment: seg,
      stakeUsed,
      payout,
      finalMult: totalMult,
      carryUsed,
      note: `Neon City Property Bonus (${board.rollsUsed} rolls, ${board.goPasses}× GO) paid ${totalMult}×`,
      receipt,
      isBonus: true,
    })
  }, [board, settleOutcome])

  // ---------------------------------------------------------------------------
  // 54-Segment Neon Wheel Spin Execution
  // ---------------------------------------------------------------------------

  const executeWheelSpin = useCallback(
    (isFreeChanceRespin: boolean) => {
      const currentBets = isFreeChanceRespin ? activeBetsRef.current : { ...bets }
      const stakeUsed = isFreeChanceRespin
        ? activeStakeRef.current
        : round2(Object.values(currentBets).reduce((s, v) => s + (v ?? 0), 0))

      if (stakeUsed <= 0) return

      if (!isFreeChanceRespin) {
        if (stakeUsed > balance) {
          playSound('lose')
          setHostCallout('INSUFFICIENT VIRTUAL GC!')
          return
        }
        if (!walletStore.getState().placeStake(stakeUsed, GAME_SLUG)) return
        activeBetsRef.current = currentBets
        activeStakeRef.current = stakeUsed
        setLastBets(currentBets)
        setBigWin(null)
        setLastPayout(null)
      }

      clearTimers()
      setChanceCard(null)
      setPhase('spinning')
      setHostMood('deal')
      setHostCallout(
        isFreeChanceRespin
          ? `FREE ${carryMultRef.current}× CHANCE RE-SPIN!`
          : 'WHEEL SPINNING — EYES ON 4 ROLLS!',
      )
      playSound('spin')
      triggerHaptic('spinKick')

      const receipt = nextRoll('metro-roll:wheel')
      const targetIndex = Math.min(
        WHEEL_SEGMENTS.length - 1,
        Math.floor(receipt.roll * WHEEL_SEGMENTS.length),
      )
      const landed = WHEEL_SEGMENTS[targetIndex]

      const sliceAngle = (Math.PI * 2) / WHEEL_SEGMENTS.length
      const startRot = rotationRef.current
      const currentMod = ((startRot % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
      const desiredMod = (((-targetIndex * sliceAngle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
      let delta = desiredMod - currentMod
      if (delta <= 0) delta += Math.PI * 2
      const extraSpins = (turboMode ? 3 : 5) * Math.PI * 2
      const totalDelta = extraSpins + delta

      const durationMs = reducedMotion ? 320 : turboMode ? 1500 : 3400
      const startTime = performance.now()
      let lastPegIdx = -1

      const animate = (now: number) => {
        const elapsed = now - startTime
        const t = Math.min(1, elapsed / durationMs)
        const eased = easeOutNeonWheel(t)
        const rot = startRot + totalDelta * eased
        rotationRef.current = rot

        const pegIdx = Math.floor((rot + sliceAngle / 2) / sliceAngle)
        if (pegIdx !== lastPegIdx) {
          lastPegIdx = pegIdx
          flapperRef.current = -0.34 * (1 - t * 0.45)
          if (t < 0.98) playSound('tick', { step: pegIdx % 6 })
        } else {
          flapperRef.current *= 0.82
        }

        if (canvasRef.current) {
          drawNeonMoneyWheel(
            canvasRef.current,
            rot,
            flapperRef.current,
            ledPhaseRef.current,
            carryMultRef.current,
            'SPIN',
            'LIVE',
          )
        }

        if (t < 1) {
          rafRef.current = window.requestAnimationFrame(animate)
          return
        }

        rafRef.current = null
        flapperRef.current = 0
        setLandedSegment(landed)
        playSound('wheelLand')
        triggerHaptic('reelStop')

        // Resolve landed segment
        if (landed === 'chance') {
          const directChanceBet = currentBets.chance ?? 0
          const isMultCard = nextFloat('metroroll:chance-kind') < 0.58
          const directChancePay = directChanceBet > 0
            ? round2(directChanceBet * oddsPayoutMultiplier(26, BASE_RTP_PCT / 100))
            : 0

          if (isMultCard) {
            const multPick = CHANCE_MULT_POOL[nextInt('metroroll:chance-mult', CHANCE_MULT_POOL.length)]
            const nextCarry = Math.min(100, carryMultRef.current * multPick)
            carryMultRef.current = nextCarry
            setCarryMult(nextCarry)
            setPhase('chance-reveal')
            setHostMood('tension')
            setHostCallout(`CHANCE ${multPick}× MULTIPLIER LOCKED!`)
            playSound('slotMystery')
            triggerHaptic('scatter')

            if (directChancePay > 0) {
              walletStore.getState().creditReturn(directChancePay, GAME_SLUG, {
                segment: 'chance',
                multiplier: 26,
                nonce: receipt.nonce,
              })
            }

            setChanceCard({
              kind: 'multiplier',
              multiplier: multPick,
              instantAwardGc: directChancePay,
              headline: `${multPick}× NEON MULTIPLIER SURGE!`,
              subline:
                directChancePay > 0
                  ? `Direct CHANCE hit paid ${formatCredits(directChancePay)} + FREE ${nextCarry}× Re-Spin!`
                  : `All bets stay locked for an automatic FREE ${nextCarry}× Re-Spin!`,
            })

            scheduleTimer(() => {
              executeWheelSpin(true)
            }, turboMode ? 850 : 1750)
          } else {
            const cashMult = CHANCE_CASH_POOL[nextInt('metroroll:chance-cash', CHANCE_CASH_POOL.length)]
            const nonChanceStake = round2(stakeUsed - directChanceBet)
            const cashDrop = nonChanceStake > 0
              ? round2(nonChanceStake * oddsPayoutMultiplier(cashMult, BASE_RTP_PCT / 100))
              : 0
            const totalAward = round2(directChancePay + cashDrop)

            setPhase('chance-reveal')
            setHostMood('win')
            setHostCallout(`NEON CHANCE CASH DROP ${cashMult}×!`)
            playSound('slotCoinShower')
            triggerHaptic('win')

            setChanceCard({
              kind: 'cash',
              multiplier: cashMult,
              instantAwardGc: totalAward,
              headline: `NEON CASH DROP · ${cashMult}×!`,
              subline: `Instant Virtual GC payout of ${formatCredits(totalAward)} across active bets!`,
            })

            scheduleTimer(() => {
              setChanceCard(null)
              settleOutcome({
                segment: 'chance',
                stakeUsed,
                payout: totalAward,
                finalMult: cashMult,
                carryUsed: carryMultRef.current,
                note: `CHANCE Cash Drop paid ${formatCredits(totalAward)}`,
                receipt,
              })
            }, turboMode ? 900 : 1700)
          }
          return
        }

        // Bonus Segments: 2 ROLLS / 4 ROLLS
        if (landed === '2-rolls' || landed === '4-rolls') {
          const bonusStake = currentBets[landed] ?? 0
          const rolls: 2 | 4 = landed === '4-rolls' ? 4 : 2
          if (bonusStake > 0) {
            launchNeonBoard({
              mode: 'wheel',
              rolls,
              baseStake: bonusStake,
              entryPaid: stakeUsed,
              carryBoost: carryMultRef.current,
              receipt,
            })
          } else {
            settleOutcome({
              segment: landed,
              stakeUsed,
              payout: 0,
              finalMult: 0,
              carryUsed: carryMultRef.current,
              note: `${SPOT_MAP[landed].label} triggered — no chip placed on ${SPOT_MAP[landed].label}.`,
              receipt,
            })
          }
          return
        }

        // Standard Number Segments: 1×, 2×, 5×, 10×
        const spec = SPOT_MAP[landed]
        const betOnSpot = currentBets[landed] ?? 0
        const carry = carryMultRef.current
        const baseMult = spec.basePayoutMult ?? 2
        const effectiveSegMult = carry > 1 ? 1 + (baseMult - 1) * carry : baseMult
        const boostedMult = oddsPayoutMultiplier(effectiveSegMult, BASE_RTP_PCT / 100)
        const payout = betOnSpot > 0 ? round2(betOnSpot * boostedMult) : 0

        settleOutcome({
          segment: landed,
          stakeUsed,
          payout,
          finalMult: effectiveSegMult,
          carryUsed: carry,
          note:
            payout > 0
              ? `${spec.label} hit${carry > 1 ? ` with ${carry}× Chance Carry` : ''}! Paid ${formatCredits(payout)}.`
              : `${spec.label} landed — no chips on ${spec.label}.`,
          receipt,
        })
      }

      rafRef.current = window.requestAnimationFrame(animate)
    },
    [balance, bets, clearTimers, launchNeonBoard, reducedMotion, scheduleTimer, settleOutcome, turboMode],
  )

  const handlePrimarySpin = useCallback(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (phase === 'bonus-board' && board) {
      if (board.stage === 'ready') handleRollBoardDice()
      else if (board.stage === 'finished') handleCollectBoard()
      return
    }
    if (!canEditBets) return
    if (totalBet <= 0) {
      // If player had previous bets, rebet & spin; otherwise nudge
      const prevSum = round2(Object.values(lastBets).reduce((s, v) => s + (v ?? 0), 0))
      if (prevSum > 0 && prevSum <= balance) {
        setBets({ ...lastBets })
        return
      }
      playSound('click')
      setHostCallout('TAP ANY WHEEL SEGMENT TO PLACE CHIPS!')
      return
    }
    executeWheelSpin(false)
  }, [
    balance,
    bigWin,
    board,
    canEditBets,
    executeWheelSpin,
    handleCollectBoard,
    handleRollBoardDice,
    lastBets,
    phase,
    totalBet,
  ])

  useGameSpacebar(
    handlePrimarySpin,
    phase !== 'spinning' && phase !== 'chance-reveal',
  )

  const buy2Cost = round2(selectedChip * 18)
  const buy4Cost = round2(selectedChip * 54)

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock results={results}>
      <div className="relative flex w-full flex-col gap-2.5 overflow-x-clip text-slate-100">
        {/* TOP LIVE SHOW HEADER: Nova Live2D Host + RTP + Recent Wheel Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-cyan-400/25 bg-gradient-to-r from-[#070d1e] via-[#0c1428] to-[#190a24] p-2 shadow-[0_12px_32px_rgba(0,0,0,0.48)]">
          <Live2DTableHost
            hostId="gameshow"
            mood={hostMood}
            callout={hostCallout}
            compact
            className="min-w-0 flex-1 sm:max-w-[330px]"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider tabular-nums"
              style={{
                borderColor: `${oddsCfg.accentHex}55`,
                backgroundColor: `${oddsCfg.accentHex}18`,
                color: oddsCfg.accentHex,
              }}
            >
              <Sparkles className="h-3 w-3" />
              {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
            </span>

            {carryMult > 1 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-400/25 px-2.5 py-1 text-[10px] font-black text-amber-200 shadow-[0_0_16px_rgba(250,204,21,0.45)]">
                <Flame className="h-3 w-3" />
                {carryMult}× CHANCE CARRY
              </span>
            )}

            {lastPayout !== null && lastPayout > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/18 px-2.5 py-1 text-[10px] font-black text-emerald-200 tabular-nums">
                LAST WIN {formatCredits(lastPayout)}
              </span>
            )}
          </div>
        </div>

        {/* RECENT LANDING STRIP */}
        {history.length > 0 && (
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-xl border border-white/10 bg-slate-950/65 px-2.5 py-1.5">
            <span className="shrink-0 text-[9.5px] font-black uppercase tracking-wider text-slate-400">
              RECENT
            </span>
            {history.map((item) => {
              const meta = SPOT_MAP[item.segment]
              return (
                <span
                  key={item.id}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black"
                  style={{
                    borderColor: `${meta.color}88`,
                    backgroundColor: `${meta.color}22`,
                    color: meta.color,
                  }}
                >
                  {meta.short}
                  {item.carryMult > 1 && <span className="text-amber-300">×{item.carryMult}</span>}
                </span>
              )
            })}
          </div>
        )}

        {/* MAIN STAGE: Smooth transition between 54-Segment Neon Wheel AND 24-Tile Neon City Board */}
        <AnimatePresence mode="wait">
          {phase === 'bonus-board' && board ? (
            <motion.div
              key="neon-board-stage"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.28 }}
            >
              <NeonCityPropertyBoard
                board={board}
                onRollDice={handleRollBoardDice}
                onFinishBoard={handleCollectBoard}
                reducedMotion={reducedMotion}
              />
            </motion.div>
          ) : (
            <motion.div
              key="neon-wheel-stage"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)]"
            >
              {/* LEFT: 54-Segment Neon Money Wheel Stage */}
              <div className="relative flex flex-col items-center justify-center rounded-2xl border border-cyan-400/30 bg-[radial-gradient(circle_at_50%_42%,rgba(34,211,238,0.22),transparent_62%),radial-gradient(circle_at_50%_90%,rgba(236,72,153,0.16),transparent_60%),#060b18] p-3 shadow-[0_14px_38px_rgba(0,0,0,0.5)]">
                <div className="relative aspect-square w-full max-w-[320px] sm:max-w-[348px]">
                  <canvas
                    ref={canvasRef}
                    className="h-full w-full select-none"
                    aria-label="54-segment Metro Roll Live Neon Money Wheel"
                  />

                  {/* Chance Card Dramatic Overlay */}
                  <AnimatePresence>
                    {chanceCard && (
                      <motion.div
                        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.82 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        className="absolute inset-x-3 top-1/2 z-20 -translate-y-1/2 rounded-2xl border-2 border-amber-300 bg-slate-950/94 p-4 text-center shadow-[0_0_40px_rgba(250,204,21,0.55)] backdrop-blur-md"
                      >
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-300">
                          <Zap className="h-3 w-3" /> NEON CHANCE CARD
                        </span>
                        <h3 className="mt-1.5 text-lg font-black text-white">
                          {chanceCard.headline}
                        </h3>
                        <p className="mt-1 text-xs font-semibold text-amber-200">
                          {chanceCard.subline}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <p className="mt-2 text-center text-[11px] font-semibold text-slate-300">
                  {statusNote}
                </p>
              </div>

              {/* RIGHT: 7-Segment Chip Bet Board + Instant Bonus Buy + Desktop Spin Controls */}
              <div className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-white/12 bg-[#091122]/90 p-3 sm:p-4">
                {/* Chip Rack + Quick Table Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Virtual GC chip selector">
                    {chipOptions.map((chip) => {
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
                          style={{
                            backgroundColor: chip.bg,
                            borderColor: active ? '#fde047' : chip.border,
                            color: chip.text,
                          }}
                          className={`grid h-10 w-10 place-items-center rounded-full border-2 text-[11px] font-black tabular-nums transition active:scale-95 disabled:opacity-45 ${
                            active ? 'scale-105 shadow-[0_0_16px_rgba(253,224,71,0.55)]' : 'opacity-85 hover:opacity-100'
                          }`}
                        >
                          {chip.label}
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!canEditBets || Object.keys(lastBets).length === 0}
                      onClick={handleRebet}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 text-[11px] font-bold text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" /> Rebet
                    </button>
                    <button
                      type="button"
                      disabled={!canEditBets || totalBet <= 0}
                      onClick={handleDoubleBets}
                      className="inline-flex h-8 items-center rounded-lg border border-white/15 bg-white/[0.04] px-2.5 text-[11px] font-black text-amber-300 transition hover:bg-white/10 disabled:opacity-40"
                    >
                      2×
                    </button>
                    <button
                      type="button"
                      disabled={!canEditBets}
                      onClick={handleBetAllBonus}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/15 px-2.5 text-[11px] font-black text-fuchsia-200 transition hover:bg-fuchsia-500/25 disabled:opacity-40"
                    >
                      <Crown className="h-3 w-3" /> All Bonus
                    </button>
                    <button
                      type="button"
                      disabled={!canEditBets || totalBet <= 0}
                      onClick={handleClearBets}
                      aria-label="Clear bets"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-40"
                    >
                      <Trash2 className="h-3 w-3" /> Clear
                    </button>
                  </div>
                </div>

                {/* 7 Bettable Wheel Segments Grid */}
                <div className="space-y-2">
                  {/* Top Row: 4 Number Segments (1×, 2×, 5×, 10×) */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {WHEEL_BET_SPOTS.slice(0, 4).map((spot) => {
                      const stake = bets[spot.id] ?? 0
                      const isWinner = landedSegment === spot.id && phase === 'settled'
                      return (
                        <button
                          key={spot.id}
                          type="button"
                          disabled={!canEditBets}
                          onClick={() => placeChipOnSegment(spot.id)}
                          style={{
                            borderColor: isWinner ? '#fde047' : stake > 0 ? spot.color : `${spot.color}55`,
                            background: `linear-gradient(180deg, ${spot.accent}55 0%, rgba(7,13,28,0.92) 100%)`,
                          }}
                          className={`relative flex min-h-[76px] flex-col items-center justify-between rounded-xl border-2 p-2.5 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                            isWinner ? 'shadow-[0_0_24px_rgba(253,224,71,0.6)]' : 'hover:brightness-110'
                          }`}
                        >
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-300">
                            {spot.count}/54 · {spot.payoutText}
                          </span>
                          <span className="text-xl font-black text-white">{spot.label}</span>
                          <span
                            className={`inline-flex min-h-[18px] items-center rounded-full px-2 text-[10px] font-black tabular-nums ${
                              stake > 0
                                ? 'bg-amber-300 text-slate-950'
                                : 'bg-white/8 text-slate-400'
                            }`}
                          >
                            {stake > 0 ? formatCompactGc(stake) : 'Tap to bet'}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  {/* Bottom Row: 3 Special / Bonus Segments (CHANCE, 2 ROLLS, 4 ROLLS) */}
                  <div className="grid grid-cols-3 gap-2">
                    {WHEEL_BET_SPOTS.slice(4).map((spot) => {
                      const stake = bets[spot.id] ?? 0
                      const isWinner = landedSegment === spot.id && phase === 'settled'
                      return (
                        <button
                          key={spot.id}
                          type="button"
                          disabled={!canEditBets}
                          onClick={() => placeChipOnSegment(spot.id)}
                          style={{
                            borderColor: isWinner ? '#fde047' : stake > 0 ? spot.color : `${spot.color}70`,
                            background: `linear-gradient(155deg, ${spot.accent}80 0%, rgba(12,10,28,0.95) 100%)`,
                          }}
                          className={`relative flex min-h-[82px] flex-col items-center justify-between rounded-xl border-2 p-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                            isWinner ? 'shadow-[0_0_24px_rgba(253,224,71,0.65)]' : 'hover:brightness-110'
                          }`}
                        >
                          <span className="text-[9.5px] font-black uppercase tracking-wider text-amber-200/90">
                            {spot.count}/54 · {spot.payoutText}
                          </span>
                          <span className="text-sm font-black tracking-tight text-white sm:text-base">
                            {spot.label}
                          </span>
                          <span
                            className={`inline-flex min-h-[18px] items-center rounded-full px-2 text-[10px] font-black tabular-nums ${
                              stake > 0
                                ? 'bg-amber-300 text-slate-950'
                                : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {stake > 0 ? formatCompactGc(stake) : 'Tap to bet'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Instant Bonus Buy Strip (Direct Neon City Board Entry) */}
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-fuchsia-400/25 bg-fuchsia-950/20 p-2">
                  <button
                    type="button"
                    disabled={!canEditBets || buy2Cost > balance}
                    onClick={() => handleBonusBuy(2)}
                    className="flex flex-col items-center justify-center rounded-lg border border-amber-400/45 bg-amber-500/15 px-2 py-2 text-center transition hover:bg-amber-500/25 active:scale-[0.98] disabled:opacity-40"
                  >
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-200">
                      Instant 2 ROLLS Board
                    </span>
                    <span className="text-xs font-black text-white tabular-nums">
                      Buy · {formatCredits(buy2Cost)}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!canEditBets || buy4Cost > balance}
                    onClick={() => handleBonusBuy(4)}
                    className="flex flex-col items-center justify-center rounded-lg border border-fuchsia-400/55 bg-fuchsia-500/20 px-2 py-2 text-center transition hover:bg-fuchsia-500/30 active:scale-[0.98] disabled:opacity-40"
                  >
                    <span className="text-[10px] font-black uppercase tracking-wider text-fuchsia-200">
                      Instant 4 ROLLS Board
                    </span>
                    <span className="text-xs font-black text-white tabular-nums">
                      Buy · {formatCredits(buy4Cost)}
                    </span>
                  </button>
                </div>

                {/* Desktop Primary Spin CTA */}
                <div className="hidden items-center justify-between gap-3 md:flex">
                  <div className="text-xs font-bold text-slate-300 tabular-nums">
                    Total Bet:{' '}
                    <strong className="text-amber-300">{formatCredits(totalBet)}</strong>
                    <span className="ml-2 text-[10.5px] text-slate-500">[Space to Spin]</span>
                  </div>
                  <button
                    type="button"
                    disabled={!canEditBets || totalBet <= 0 || totalBet > balance}
                    onClick={() => executeWheelSpin(false)}
                    className="inline-flex h-12 min-w-[220px] items-center justify-center gap-2 rounded-xl border border-cyan-200/80 bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-300 px-6 text-sm font-black uppercase tracking-wider text-slate-950 shadow-[0_0_26px_rgba(34,211,238,0.4)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Spin Neon Wheel · {formatCredits(totalBet)}
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* STICKY < md MOBILE 1-THUMB PLAY BAR (0px horizontal overflow at 360px/390px) */}
        <div
          data-mobile-thumb-bar="metroroll-actions"
          className="sticky bottom-0 z-30 mt-1 flex flex-col gap-1.5 rounded-t-2xl border-t border-cyan-400/35 bg-[#060b18]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.78)] backdrop-blur-md md:hidden"
        >
          {phase === 'bonus-board' && board ? (
            <button
              type="button"
              disabled={board.stage !== 'ready' && board.stage !== 'finished'}
              onClick={board.stage === 'finished' ? handleCollectBoard : handleRollBoardDice}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-cyan-200/80 bg-gradient-to-r from-cyan-400 via-sky-400 to-fuchsia-400 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_22px_rgba(34,211,238,0.45)] active:scale-[0.98] disabled:opacity-45"
            >
              {board.stage === 'finished' ? (
                <>
                  <Trophy className="h-4 w-4" />
                  Collect {formatCredits(board.finalPayoutGc)}
                </>
              ) : (
                <>
                  <Dices className="h-4 w-4" />
                  Roll Twin Dice ({board.rollsLeft} Left) · {board.totalMult}×
                </>
              )}
            </button>
          ) : (
            <>
              <div className="grid grid-cols-4 gap-1" role="group" aria-label="Mobile chip selector">
                {chipOptions.map((chip) => {
                  const active = selectedChip === chip.amount
                  return (
                    <button
                      key={`mob-${chip.label}`}
                      type="button"
                      disabled={!canEditBets}
                      onClick={() => {
                        playSound('chip')
                        triggerHaptic('tap')
                        setSelectedChip(chip.amount)
                      }}
                      className={`h-8 rounded-lg border text-[11px] font-black tabular-nums transition active:scale-95 ${
                        active
                          ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                          : 'border-white/15 bg-black/45 text-slate-200'
                      }`}
                    >
                      {chip.label}
                    </button>
                  )
                })}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5">
                <button
                  type="button"
                  disabled={!canEditBets || totalBet <= 0 || totalBet > balance}
                  onClick={() => executeWheelSpin(false)}
                  className="flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-cyan-200/80 bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-300 px-3 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.38)] active:scale-[0.98] disabled:opacity-45"
                >
                  <Play className="h-4 w-4 shrink-0 fill-current" />
                  <span className="truncate">
                    Spin · {formatCredits(totalBet)}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!canEditBets || Object.keys(lastBets).length === 0}
                  onClick={handleRebet}
                  aria-label="Rebet previous round"
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-3 text-[11px] font-black text-slate-100 active:scale-95 disabled:opacity-40"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="metro-roll"
        gameTitle="Metro Roll Live"
        mascotUrl="/assets/games/hosts/host-gameshow-win.webp?v=2120"
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default MetroRollLiveGame
