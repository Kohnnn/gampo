import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Crown,
  Flame,
  Gauge,
  Grid2x2,
  Shuffle,
  Sparkles,
  Star,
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

type MegaBallHostMood = PixiLive2DMascotProps['mood']

const MEGABALL_HOST_QUIPS = [
  'WATCH FOR 1-AWAY MEGA CARDS!',
  '21ST GOLDEN BALL UP TO 100×!',
  'AUTO-SORTING HOTTEST CARDS FIRST!',
  'CRYSTAL BLOWER AT FULL LIFT!',
  'STACK LINES FOR 10,000× CAP!',
] as const

const MEGABALL_MOOD_META: Record<MegaBallHostMood, { label: string; dotHex: string }> = {
  idle: { label: 'LIVE', dotHex: '#34d399' },
  tease: { label: '1 AWAY', dotHex: '#f59e0b' },
  attack: { label: 'DRAW', dotHex: '#38bdf8' },
  win: { label: 'LINE', dotHex: '#10d978' },
  celebrate: { label: 'WIN', dotHex: '#10d978' },
  overdrive: { label: 'MEGA', dotHex: '#fde047' },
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

const GAME_SLUG: GameSlug = 'mega-ball'
const BASE_RTP_PCT = 96.2
const TOTAL_BALLS = 51
const REGULAR_DRAW_COUNT = 20
const MAX_CARD_MULT = 10_000

const CARD_COUNT_OPTIONS = [1, 4, 8, 12, 16] as const
type CardCountOption = (typeof CARD_COUNT_OPTIONS)[number]
type DrawSpeed = 'normal' | 'turbo'
type ShowPhase = 'betting' | 'drawing' | 'mega-wheel' | 'mega-draw' | 'settled'

// Exact Line Payout Ladder from specification
const LINE_PAYOUT_LADDER: readonly { lines: number; label: string; mult: number }[] = [
  { lines: 1, label: '1 Line', mult: 1 },
  { lines: 2, label: '2 Lines', mult: 5 },
  { lines: 3, label: '3 Lines', mult: 50 },
  { lines: 4, label: '4 Lines', mult: 250 },
  { lines: 5, label: '5 Lines', mult: 1_000 },
  { lines: 6, label: '6+ Lines', mult: 10_000 },
]

function lineBaseMultiplier(completedLines: number): number {
  if (completedLines <= 0) return 0
  if (completedLines === 1) return 1
  if (completedLines === 2) return 5
  if (completedLines === 3) return 50
  if (completedLines === 4) return 250
  if (completedLines === 5) return 1_000
  return 10_000
}

// 12 winning lines on a 5×5 Bingo grid (index 0..24, index 12 is center FREE Star)
const BINGO_LINES: readonly (readonly [number, number, number, number, number])[] = [
  // 5 rows
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8, 9],
  [10, 11, 12, 13, 14],
  [15, 16, 17, 18, 19],
  [20, 21, 22, 23, 24],
  // 5 columns
  [0, 5, 10, 15, 20],
  [1, 6, 11, 16, 21],
  [2, 7, 12, 17, 22],
  [3, 8, 13, 18, 23],
  [4, 9, 14, 19, 24],
  // 2 main diagonals
  [0, 6, 12, 18, 24],
  [4, 8, 12, 16, 20],
]

// Mega Ball Multiplier Wheel Options (5×–100×)
interface MegaWheelSegment {
  mult: number
  label: string
  color: string
  weight: number
}

const MEGA_WHEEL_SEGMENTS: readonly MegaWheelSegment[] = [
  { mult: 5, label: '5×', color: '#0284c7', weight: 28 },
  { mult: 10, label: '10×', color: '#0891b2', weight: 24 },
  { mult: 15, label: '15×', color: '#10b981', weight: 16 },
  { mult: 20, label: '20×', color: '#8b5cf6', weight: 12 },
  { mult: 25, label: '25×', color: '#d946ef', weight: 10 },
  { mult: 50, label: '50×', color: '#f97316', weight: 6 },
  { mult: 100, label: '100×', color: '#eab308', weight: 4 },
]

interface BingoCard {
  id: number // 1..16
  cells: Array<number | null> // length 25; index 12 is null (Golden FREE Star)
}

interface EvaluatedCard {
  card: BingoCard
  completedLines: number
  linesBeforeMega: number
  completedCellIndices: Set<number>
  oneAwayNumbers: number[]
  oneAwayCellIndices: Set<number>
  closestMissing: number // 0..4
  totalDabbed: number
  megaBallOnCard: boolean
  megaBallCompletedLine: boolean
  baseMult: number
  finalMult: number
  returnGc: number
}

interface QuickStakeOption {
  label: string
  value: number
  isPct?: boolean
}

interface DrawHistoryItem {
  id: string
  megaBallNumber: number
  megaMult: number
  totalLinesWon: number
  megaHitCount: number
  returnGc: number
  totalStakeGc: number
}

// ---------------------------------------------------------------------------
// Deterministic RNG Helpers (100% nextFloat — Provably Fair)
// ---------------------------------------------------------------------------

function fairShuffle<T>(scope: string, items: readonly T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(nextFloat(`${scope}:${i}`) * (i + 1)))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

const ALL_51_NUMBERS: readonly number[] = Array.from({ length: TOTAL_BALLS }, (_, i) => i + 1)

function generateBingoCard(cardId: number, scope: string): BingoCard {
  const shuffled = fairShuffle(`${scope}:card:${cardId}`, ALL_51_NUMBERS)
  const picked24 = shuffled.slice(0, 24)
  const cells: Array<number | null> = []
  let cursor = 0
  for (let i = 0; i < 25; i += 1) {
    if (i === 12) {
      cells.push(null) // Center Golden FREE Star
    } else {
      cells.push(picked24[cursor++])
    }
  }
  return { id: cardId, cells }
}

function generateCardSet(count: CardCountOption, seedTag: string): BingoCard[] {
  return Array.from({ length: count }, (_, idx) => generateBingoCard(idx + 1, seedTag))
}

function rollWeightedMegaWheelIndex(scope: string): number {
  const totalWeight = MEGA_WHEEL_SEGMENTS.reduce((sum, s) => sum + s.weight, 0)
  let r = nextFloat(scope) * totalWeight
  for (let i = 0; i < MEGA_WHEEL_SEGMENTS.length; i += 1) {
    r -= MEGA_WHEEL_SEGMENTS[i].weight
    if (r <= 0) return i
  }
  return 0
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

function ballColorHex(num: number): { fill: string; border: string; glow: string } {
  if (num <= 10) return { fill: '#06b6d4', border: '#67e8f9', glow: 'rgba(6,182,212,0.55)' }
  if (num <= 20) return { fill: '#8b5cf6', border: '#c4b5fd', glow: 'rgba(139,92,246,0.55)' }
  if (num <= 30) return { fill: '#ec4899', border: '#f9a8d4', glow: 'rgba(236,72,153,0.55)' }
  if (num <= 40) return { fill: '#10b981', border: '#6ee7b7', glow: 'rgba(16,185,129,0.55)' }
  return { fill: '#f59e0b', border: '#fde68a', glow: 'rgba(245,158,11,0.55)' }
}

function evaluateCard(
  card: BingoCard,
  regularDrawnSet: ReadonlySet<number>,
  megaBallNumber: number | null,
  megaMult: number | null,
  cardValue: number,
  oddsMode: ReturnType<typeof oddsModeStore.getState>['mode'],
): EvaluatedCard {
  const allDrawnSet = new Set<number>(regularDrawnSet)
  if (megaBallNumber !== null) allDrawnSet.add(megaBallNumber)

  const isDabbedIn = (cell: number | null, set: ReadonlySet<number>) =>
    cell === null || set.has(cell)

  let linesBeforeMega = 0
  let completedLines = 0
  const completedCellIndices = new Set<number>()
  const oneAwayNumSet = new Set<number>()
  const oneAwayCellIndices = new Set<number>()
  let closestMissing = 4

  for (const line of BINGO_LINES) {
    let beforeCount = 0
    let nowCount = 0
    let missingIndex = -1
    let missingNum: number | null = null

    for (const idx of line) {
      const val = card.cells[idx]
      if (isDabbedIn(val, regularDrawnSet)) beforeCount += 1
      if (isDabbedIn(val, allDrawnSet)) {
        nowCount += 1
      } else {
        missingIndex = idx
        missingNum = val
      }
    }

    if (beforeCount === 5) linesBeforeMega += 1
    if (nowCount === 5) {
      completedLines += 1
      for (const idx of line) completedCellIndices.add(idx)
    } else {
      const missing = 5 - nowCount
      if (missing < closestMissing) closestMissing = missing
      if (missing === 1 && missingNum !== null && missingIndex >= 0) {
        oneAwayNumSet.add(missingNum)
        oneAwayCellIndices.add(missingIndex)
      }
    }
  }

  let totalDabbed = 0
  let megaBallOnCard = false
  for (const val of card.cells) {
    if (isDabbedIn(val, allDrawnSet)) totalDabbed += 1
    if (megaBallNumber !== null && val === megaBallNumber) megaBallOnCard = true
  }

  const megaBallCompletedLine =
    megaBallNumber !== null &&
    megaMult !== null &&
    megaBallOnCard &&
    completedLines > linesBeforeMega

  const baseMult = lineBaseMultiplier(completedLines)
  const rawFinalMult =
    baseMult > 0
      ? megaBallCompletedLine && megaMult !== null
        ? Math.min(MAX_CARD_MULT, baseMult * megaMult)
        : baseMult
      : 0

  const effectiveFinalMult =
    rawFinalMult > 0
      ? Math.min(
          MAX_CARD_MULT,
          oddsPayoutMultiplier(rawFinalMult, BASE_RTP_PCT / 100, oddsMode),
        )
      : 0

  const returnGc = effectiveFinalMult > 0 ? round2(cardValue * effectiveFinalMult) : 0

  return {
    card,
    completedLines,
    linesBeforeMega,
    completedCellIndices,
    oneAwayNumbers: Array.from(oneAwayNumSet).sort((a, b) => a - b),
    oneAwayCellIndices,
    closestMissing: completedLines > 0 && closestMissing === 4 ? 0 : closestMissing,
    totalDabbed,
    megaBallOnCard,
    megaBallCompletedLine,
    baseMult,
    finalMult: rawFinalMult,
    returnGc,
  }
}

// ---------------------------------------------------------------------------
// 60fps Canvas 2D Crystal Studio Blower Chamber (Pure 2D Canvas, Deterministic)
// ---------------------------------------------------------------------------

interface ChamberBall {
  num: number
  x: number
  y: number
  vx: number
  vy: number
  r: number
}

const CHAMBER_SIZE = 280
const CHAMBER_CX = CHAMBER_SIZE / 2
const CHAMBER_CY = CHAMBER_SIZE / 2 + 8
const CHAMBER_R = 104

function createChamberBalls(scope: string): ChamberBall[] {
  return ALL_51_NUMBERS.map((num, idx) => {
    const ang = nextFloat(`${scope}:a:${idx}`) * Math.PI * 2
    const rad = Math.sqrt(nextFloat(`${scope}:r:${idx}`)) * (CHAMBER_R - 14)
    const spd = 40 + nextFloat(`${scope}:s:${idx}`) * 85
    const vAng = nextFloat(`${scope}:va:${idx}`) * Math.PI * 2
    return {
      num,
      x: CHAMBER_CX + Math.cos(ang) * rad,
      y: CHAMBER_CY + Math.sin(ang) * rad,
      vx: Math.cos(vAng) * spd,
      vy: Math.sin(vAng) * spd,
      r: 8.6,
    }
  })
}

function drawCrystalBlowerCanvas(
  canvas: HTMLCanvasElement,
  balls: readonly ChamberBall[],
  drawnSet: ReadonlySet<number>,
  activePhase: ShowPhase,
  latestBall: number | null,
  megaActive: boolean,
  timeSec: number,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const px = Math.round(CHAMBER_SIZE * dpr)
  if (canvas.width !== px || canvas.height !== px) {
    canvas.width = px
    canvas.height = px
  }

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, CHAMBER_SIZE, CHAMBER_SIZE)

  // Outer studio halo
  const haloGrad = ctx.createRadialGradient(
    CHAMBER_CX,
    CHAMBER_CY,
    CHAMBER_R * 0.55,
    CHAMBER_CX,
    CHAMBER_CY,
    CHAMBER_R + 30,
  )
  if (megaActive) {
    haloGrad.addColorStop(0, 'rgba(250, 204, 21, 0.36)')
    haloGrad.addColorStop(0.55, 'rgba(34, 211, 238, 0.24)')
    haloGrad.addColorStop(1, 'rgba(0,0,0,0)')
  } else {
    haloGrad.addColorStop(0, 'rgba(34, 211, 238, 0.24)')
    haloGrad.addColorStop(0.6, 'rgba(168, 85, 247, 0.14)')
    haloGrad.addColorStop(1, 'rgba(0,0,0,0)')
  }
  ctx.beginPath()
  ctx.arc(CHAMBER_CX, CHAMBER_CY, CHAMBER_R + 30, 0, Math.PI * 2)
  ctx.fillStyle = haloGrad
  ctx.fill()

  // Top Glass Extractor Tube
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)'
  ctx.strokeStyle = megaActive ? '#fde047' : '#38bdf8'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(CHAMBER_CX - 18, 6, 36, 46, 8)
  ctx.fill()
  ctx.stroke()

  // Bottom Air Turbine Base
  const baseGrad = ctx.createLinearGradient(CHAMBER_CX - 54, CHAMBER_CY + CHAMBER_R - 8, CHAMBER_CX + 54, CHAMBER_CY + CHAMBER_R + 22)
  baseGrad.addColorStop(0, '#0f172a')
  baseGrad.addColorStop(0.5, megaActive ? '#854d0e' : '#1e1b4b')
  baseGrad.addColorStop(1, '#0f172a')
  ctx.beginPath()
  ctx.roundRect(CHAMBER_CX - 54, CHAMBER_CY + CHAMBER_R - 10, 108, 24, 10)
  ctx.fillStyle = baseGrad
  ctx.fill()
  ctx.strokeStyle = megaActive ? '#fde047' : 'rgba(56, 189, 248, 0.65)'
  ctx.lineWidth = 1.6
  ctx.stroke()

  // Crystal Dome Interior
  const domeGrad = ctx.createRadialGradient(
    CHAMBER_CX - 32,
    CHAMBER_CY - 34,
    12,
    CHAMBER_CX,
    CHAMBER_CY,
    CHAMBER_R,
  )
  domeGrad.addColorStop(0, megaActive ? 'rgba(250, 204, 21, 0.16)' : 'rgba(56, 189, 248, 0.14)')
  domeGrad.addColorStop(0.7, 'rgba(9, 13, 28, 0.82)')
  domeGrad.addColorStop(1, 'rgba(15, 23, 42, 0.94)')

  ctx.beginPath()
  ctx.arc(CHAMBER_CX, CHAMBER_CY, CHAMBER_R, 0, Math.PI * 2)
  ctx.fillStyle = domeGrad
  ctx.fill()

  // Clip inside crystal sphere to draw tumbling balls & vortex lines
  ctx.save()
  ctx.beginPath()
  ctx.arc(CHAMBER_CX, CHAMBER_CY, CHAMBER_R - 2, 0, Math.PI * 2)
  ctx.clip()

  // Subtle air vortex arcs
  ctx.strokeStyle = megaActive ? 'rgba(250, 204, 21, 0.22)' : 'rgba(34, 211, 238, 0.16)'
  ctx.lineWidth = 1.4
  for (let v = 0; v < 3; v += 1) {
    const startA = timeSec * (activePhase === 'betting' ? 1.4 : 4.2) + v * 2.1
    ctx.beginPath()
    ctx.arc(CHAMBER_CX, CHAMBER_CY, 36 + v * 24, startA, startA + 1.15)
    ctx.stroke()
  }

  // Golden-Cyan Lightning Arcs during Mega Ball Phase!
  if (megaActive) {
    for (let bolt = 0; bolt < 4; bolt += 1) {
      const a0 = timeSec * 5.2 + bolt * (Math.PI / 2)
      const a1 = a0 + 1.35
      ctx.beginPath()
      const sx = CHAMBER_CX + Math.cos(a0) * CHAMBER_R
      const sy = CHAMBER_CY + Math.sin(a0) * CHAMBER_R
      const mx = CHAMBER_CX + Math.cos((a0 + a1) / 2) * (28 + Math.sin(timeSec * 14 + bolt) * 18)
      const my = CHAMBER_CY + Math.sin((a0 + a1) / 2) * (28 + Math.cos(timeSec * 12 + bolt) * 18)
      const ex = CHAMBER_CX + Math.cos(a1) * CHAMBER_R
      const ey = CHAMBER_CY + Math.sin(a1) * CHAMBER_R
      ctx.moveTo(sx, sy)
      ctx.lineTo(mx, my)
      ctx.lineTo(ex, ey)
      ctx.strokeStyle = bolt % 2 === 0 ? '#fde047' : '#22d3ee'
      ctx.lineWidth = 2.2
      ctx.stroke()
    }
  }

  // Remaining un-drawn numbered balls tumbling in chamber
  for (let i = 0; i < balls.length; i += 1) {
    const b = balls[i]
    if (drawnSet.has(b.num)) continue
    const pal = ballColorHex(b.num)

    const bGrad = ctx.createRadialGradient(b.x - 2.6, b.y - 2.6, 1, b.x, b.y, b.r)
    bGrad.addColorStop(0, '#ffffff')
    bGrad.addColorStop(0.35, pal.border)
    bGrad.addColorStop(1, pal.fill)

    ctx.beginPath()
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2)
    ctx.fillStyle = bGrad
    ctx.fill()

    // Inner white number circle
    ctx.beginPath()
    ctx.arc(b.x, b.y, b.r * 0.56, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255,255,255,0.92)'
    ctx.fill()

    ctx.fillStyle = '#090d1c'
    ctx.font = '900 7.2px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(b.num), b.x, b.y + 0.4)
  }

  ctx.restore()

  // Crystal Dome Glass Rim + Specular Highlight Reflection
  ctx.beginPath()
  ctx.arc(CHAMBER_CX, CHAMBER_CY, CHAMBER_R, 0, Math.PI * 2)
  ctx.lineWidth = 3.2
  ctx.strokeStyle = megaActive ? '#fde047' : '#38bdf8'
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(CHAMBER_CX, CHAMBER_CY, CHAMBER_R - 7, -Math.PI * 0.82, -Math.PI * 0.36)
  ctx.lineWidth = 3.5
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)'
  ctx.stroke()

  // Spotlight Popped Ball inside Top Extractor Tube
  if (latestBall !== null) {
    const isMega = activePhase === 'mega-draw' || (activePhase === 'settled' && megaActive)
    const pal = isMega
      ? { fill: '#f59e0b', border: '#fef08a' }
      : ballColorHex(latestBall)
    const bx = CHAMBER_CX
    const by = 27
    const br = 14.5

    const popGrad = ctx.createRadialGradient(bx - 4, by - 4, 2, bx, by, br)
    popGrad.addColorStop(0, '#ffffff')
    popGrad.addColorStop(0.35, pal.border)
    popGrad.addColorStop(1, pal.fill)
    ctx.beginPath()
    ctx.arc(bx, by, br, 0, Math.PI * 2)
    ctx.fillStyle = popGrad
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = isMega ? '#fef08a' : '#ffffff'
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(bx, by, 8.8, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()

    ctx.fillStyle = '#090d1c'
    ctx.font = '900 10.5px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(latestBall), bx, by + 0.5)
  }

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Main Component: MegaBallGame
// ---------------------------------------------------------------------------

export function MegaBallGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurboMode = useWalletStore((s) => s.turboMode)
  const storeReducedMotion = useWalletStore((s) => s.reducedMotion)
  const osReducedMotion = useReducedMotion()
  const reducedMotion = Boolean(osReducedMotion || storeReducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])
  const [cardCount, setCardCount] = useState<CardCountOption>(4)
  const [cardValue, setCardValue] = useState<number>(() => quickStakes[0]?.value ?? 10)
  const [drawSpeed, setDrawSpeed] = useState<DrawSpeed>(() =>
    storeTurboMode ? 'turbo' : 'normal',
  )

  useEffect(() => {
    setDrawSpeed(storeTurboMode ? 'turbo' : 'normal')
  }, [storeTurboMode])

  useEffect(() => {
    if (balance >= 1 && cardValue * cardCount > balance) {
      const maxAffordable = Math.max(1, Math.floor(balance / cardCount))
      if (maxAffordable < cardValue) {
        setCardValue(maxAffordable)
      }
    }
  }, [balance, cardCount, cardValue])

  const [cards, setCards] = useState<BingoCard[]>(() =>
    generateCardSet(4, 'mega-ball:init'),
  )
  const [phase, setPhase] = useState<ShowPhase>('betting')
  const [drawnBalls, setDrawnBalls] = useState<number[]>([])
  const [megaBallNumber, setMegaBallNumber] = useState<number | null>(null)
  const [megaBallMult, setMegaBallMult] = useState<number | null>(null)
  const [megaWheelAngle, setMegaWheelAngle] = useState(0)
  const [latestBall, setLatestBall] = useState<number | null>(null)
  const [lastReturnGc, setLastReturnGc] = useState<number | null>(null)
  const [statusMessage, setStatusMessage] = useState<string>(
    'Select 1–16 Bingo cards, choose Value Per Card, and Launch the 20-Ball Draw + 100× Mega Ball!',
  )

  const [hostMood, setHostMood] = useState<MegaBallHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>(
    'MEGA BALL 100× LIVE — 20 BALLS + 21ST GOLDEN MEGA BALL!',
  )
  const [hostHypeSeq, setHostHypeSeq] = useState(0)
  const [hostHypeQuip, setHostHypeQuip] = useState<string | null>(null)
  const [hostImgFailed, setHostImgFailed] = useState(false)
  const hostHypeTimerRef = useRef<number | null>(null)
  const [lastWinMult, setLastWinMult] = useState<number>(0)
  const [drawHistory, setDrawHistory] = useState<DrawHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const rollingReturnGc = useRollingOdometer(
    lastReturnGc ?? 0,
    drawSpeed === 'turbo' ? 420 : 780,
    reducedMotion,
  )

  const handleHostHypeTap = useCallback(() => {
    playSound('chip')
    triggerHaptic('tap')
    setHostHypeSeq((prev) => {
      const next = prev + 1
      setHostHypeQuip(MEGABALL_HOST_QUIPS[prev % MEGABALL_HOST_QUIPS.length])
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

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const chamberBallsRef = useRef<ChamberBall[]>(createChamberBalls('mega-ball:chamber'))
  const drawnSetRef = useRef<Set<number>>(new Set())
  const phaseRef = useRef<ShowPhase>(phase)
  const latestBallRef = useRef<number | null>(latestBall)
  const timersRef = useRef<number[]>([])
  const rafRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const shuffleSeqRef = useRef(1)

  const roundContextRef = useRef<{
    cards: BingoCard[]
    cardValue: number
    totalStake: number
    receipt: FairnessReceipt
    megaBallNumber: number
    megaMult: number
  } | null>(null)

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    latestBallRef.current = latestBall
  }, [latestBall])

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

  // Sync drawnSetRef for 60fps chamber canvas
  const regularDrawnSet = useMemo(() => new Set<number>(drawnBalls), [drawnBalls])
  useEffect(() => {
    const combined = new Set<number>(drawnBalls)
    if (megaBallNumber !== null) combined.add(megaBallNumber)
    drawnSetRef.current = combined
  }, [drawnBalls, megaBallNumber])

  // 60fps Canvas 2D Crystal Studio Blower Animation Loop
  useEffect(() => {
    let lastTs = performance.now()
    let elapsed = 0

    const tick = (now: number) => {
      if (!mountedRef.current) return
      const dt = Math.min(0.04, Math.max(0.004, (now - lastTs) / 1000))
      lastTs = now
      elapsed += dt

      const activePhase = phaseRef.current
      const isDrawing = activePhase === 'drawing'
      const isMegaPhase = activePhase === 'mega-wheel' || activePhase === 'mega-draw'
      const speedMul = isMegaPhase ? 2.5 : isDrawing ? 1.85 : 0.72
      const balls = chamberBallsRef.current
      const maxR = CHAMBER_R - 11

      for (let i = 0; i < balls.length; i += 1) {
        const b = balls[i]
        if (drawnSetRef.current.has(b.num)) continue

        // Upward air-jet lift near center bottom + swirling tangential vortex
        const dx = b.x - CHAMBER_CX
        const dy = b.y - CHAMBER_CY
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.001

        // Gentle vortex swirl + bottom air jet updraft
        const tx = -dy / dist
        const ty = dx / dist
        b.vx += tx * 115 * speedMul * dt
        b.vy += (ty * 115 * speedMul + 95) * dt
        if (Math.abs(dx) < 36 && dy > 20) {
          b.vy -= 420 * speedMul * dt
        }

        // Clamp velocity
        const spd = Math.sqrt(b.vx * b.vx + b.vy * b.vy)
        const maxSpd = isMegaPhase ? 280 : isDrawing ? 220 : 120
        if (spd > maxSpd) {
          b.vx = (b.vx / spd) * maxSpd
          b.vy = (b.vy / spd) * maxSpd
        }

        b.x += b.vx * dt
        b.y += b.vy * dt

        // Keep inside circular crystal sphere with elastic wall bounce
        const ndx = b.x - CHAMBER_CX
        const ndy = b.y - CHAMBER_CY
        const ndist = Math.sqrt(ndx * ndx + ndy * ndy)
        if (ndist > maxR) {
          const nx = ndx / ndist
          const ny = ndy / ndist
          b.x = CHAMBER_CX + nx * maxR
          b.y = CHAMBER_CY + ny * maxR
          const vn = b.vx * nx + b.vy * ny
          if (vn > 0) {
            b.vx -= 1.72 * vn * nx
            b.vy -= 1.72 * vn * ny
          }
        }
      }

      if (canvasRef.current) {
        drawCrystalBlowerCanvas(
          canvasRef.current,
          balls,
          drawnSetRef.current,
          activePhase,
          latestBallRef.current,
          isMegaPhase || (activePhase === 'settled' && megaBallNumber !== null),
          elapsed,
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
  }, [megaBallNumber])

  // Real-time Card Evaluation + Dynamic Auto-Sorting!
  const activeCardValue = cardValue
  const evaluatedCards = useMemo(() => {
    const evals = cards.map((card) =>
      evaluateCard(
        card,
        regularDrawnSet,
        megaBallNumber,
        megaBallMult,
        activeCardValue,
        oddsMode,
      ),
    )

    // Dynamic Auto-Sorting (live studio broadcast style):
    // - During draw / pre-Mega Ball: float `1 Away!` cards (especially those already on lines!) to the very top!
    // - After settlement: sort by highest payout / lines won descending!
    return [...evals].sort((a, b) => {
      if (phase === 'settled') {
        if (b.returnGc !== a.returnGc) return b.returnGc - a.returnGc
        if (b.completedLines !== a.completedLines) return b.completedLines - a.completedLines
        return a.card.id - b.card.id
      }

      const tierOf = (ev: EvaluatedCard) => {
        if (ev.oneAwayNumbers.length > 0 && ev.completedLines > 0) return 3
        if (ev.oneAwayNumbers.length > 0) return 2
        if (ev.completedLines > 0) return 1
        return 0
      }

      const ta = tierOf(a)
      const tb = tierOf(b)
      if (tb !== ta) return tb - ta
      if (b.oneAwayNumbers.length !== a.oneAwayNumbers.length) {
        return b.oneAwayNumbers.length - a.oneAwayNumbers.length
      }
      if (b.completedLines !== a.completedLines) return b.completedLines - a.completedLines
      if (a.closestMissing !== b.closestMissing) return a.closestMissing - b.closestMissing
      if (b.totalDabbed !== a.totalDabbed) return b.totalDabbed - a.totalDabbed
      return a.card.id - b.card.id
    })
  }, [activeCardValue, cards, megaBallMult, megaBallNumber, oddsMode, phase, regularDrawnSet])

  const liveStats = useMemo(() => {
    let oneAwayCards = 0
    let winningCards = 0
    let totalLines = 0
    let liveReturnGc = 0
    for (const ev of evaluatedCards) {
      if (ev.oneAwayNumbers.length > 0) oneAwayCards += 1
      if (ev.completedLines > 0) winningCards += 1
      totalLines += ev.completedLines
      liveReturnGc += ev.returnGc
    }
    return {
      oneAwayCards,
      winningCards,
      totalLines,
      liveReturnGc: round2(liveReturnGc),
    }
  }, [evaluatedCards])

  const canConfigure = phase === 'betting' || phase === 'settled'
  const totalStake = round2(cardCount * cardValue)

  const handleSelectCardCount = useCallback(
    (nextCount: CardCountOption) => {
      if (!canConfigure) return
      playSound('click')
      triggerHaptic('tap')
      setCardCount(nextCount)
      const seq = ++shuffleSeqRef.current
      setCards(generateCardSet(nextCount, `mega-ball:count:${nextCount}:${seq}`))
      setDrawnBalls([])
      setMegaBallNumber(null)
      setMegaBallMult(null)
      setLatestBall(null)
      setPhase('betting')
    },
    [canConfigure],
  )

  const handleShuffleCards = useCallback(() => {
    if (!canConfigure) return
    playSound('card')
    triggerHaptic('tap')
    const seq = ++shuffleSeqRef.current
    setCards(generateCardSet(cardCount, `mega-ball:shuffle:${seq}`))
    setDrawnBalls([])
    setMegaBallNumber(null)
    setMegaBallMult(null)
    setLatestBall(null)
    setPhase('betting')
    setHostCallout(`FRESH ${cardCount}-CARD SET DEALT — READY TO LAUNCH!`)
  }, [canConfigure, cardCount])

  const handleSelectCardValue = useCallback(
    (nextVal: number) => {
      if (!canConfigure) return
      const clean = round2(Math.max(1, nextVal))
      playSound('chip')
      triggerHaptic('tap')
      setCardValue(clean)
    },
    [canConfigure],
  )

  // Launch 20-Ball Draw + Dramatic 21st Mega Ball Sequence!
  const handleLaunchDraw = useCallback(() => {
    if (!canConfigure) return
    if (totalStake <= 0 || totalStake > walletStore.getState().balance) {
      playSound('lose')
      setHostCallout('INSUFFICIENT PRACTICE GC FOR THIS CARD SET!')
      return
    }
    if (!walletStore.getState().placeStake(totalStake, GAME_SLUG)) {
      playSound('lose')
      return
    }

    clearTimers()
    setBigWin(null)
    setDrawnBalls([])
    setMegaBallNumber(null)
    setMegaBallMult(null)
    setLatestBall(null)
    setLastReturnGc(null)
    setLastWinMult(0)
    setPhase('drawing')
    setHostMood('attack')
    setHostCallout(`LAUNCHING 20-BALL DRAW ACROSS ${cardCount} ACTIVE CARDS!`)
    setStatusMessage('Crystal studio blower spinning — popping 20 numbered neon balls (1–51)...')
    playSound('spin')
    triggerHaptic('spinKick')

    const proof = nextRoll(GAME_SLUG)
    const scope = `mega-ball:draw:${proof.nonce}`

    // Deterministic 21-ball draw without replacement from 1..51 (first 20 regular, 21st is MEGA BALL!)
    const shuffled51 = fairShuffle(`${scope}:balls`, ALL_51_NUMBERS)
    const regular20 = shuffled51.slice(0, REGULAR_DRAW_COUNT)
    const ball21 = shuffled51[REGULAR_DRAW_COUNT]

    // Deterministic Mega Ball Multiplier Wheel roll (5×, 10×, 15×, 20×, 25×, 50×, 100×)
    const wheelIdx = rollWeightedMegaWheelIndex(`${scope}:mega-wheel`)
    const rolledMegaMult = MEGA_WHEEL_SEGMENTS[wheelIdx].mult

    const activeCardsSnapshot = cards
    roundContextRef.current = {
      cards: activeCardsSnapshot,
      cardValue,
      totalStake,
      receipt: proof,
      megaBallNumber: ball21,
      megaMult: rolledMegaMult,
    }

    const ballIntervalMs = drawSpeed === 'turbo' ? 110 : 275
    let prevTotalLines = 0

    // Pop Balls #1..#20 sequentially
    regular20.forEach((ballNum, idx) => {
      scheduleTimeout(() => {
        const sliced = regular20.slice(0, idx + 1)
        const setNow = new Set<number>(sliced)
        setDrawnBalls(sliced)
        setLatestBall(ballNum)

        // Check if any new line completed on this ball for extra crisp audio chime!
        let linesNow = 0
        let oneAwayNow = 0
        for (const c of activeCardsSnapshot) {
          const ev = evaluateCard(c, setNow, null, null, cardValue, oddsMode)
          linesNow += ev.completedLines
          if (ev.oneAwayNumbers.length > 0) oneAwayNow += 1
        }

        if (linesNow > prevTotalLines) {
          prevTotalLines = linesNow
          playSound('slotWinLine', { step: Math.min(8, linesNow) })
          triggerHaptic('win')
          setHostMood('celebrate')
          setHostCallout(
            `BALL #${ballNum} COMPLETED A LINE! (${linesNow} TOTAL ${
              linesNow === 1 ? 'LINE' : 'LINES'
            })`,
          )
        } else {
          playSound('drop', {
            step: idx % 8,
            volumeScale: 0.55,
          })
          if (idx === 15 && oneAwayNow > 0) {
            triggerHaptic('teasePulse')
            setHostMood('tease')
            setHostCallout(`${oneAwayNow} CARD${oneAwayNow === 1 ? '' : 'S'} 1 AWAY — FINAL BALLS COMING!`)
          }
        }
      }, (idx + 1) * ballIntervalMs)
    })

    // After Ball #20 → Dramatic Golden-Cyan Lightning + Mega Ball Multiplier Wheel!
    const after20Ms = (REGULAR_DRAW_COUNT + 1) * ballIntervalMs + (drawSpeed === 'turbo' ? 140 : 420)
    let oneAwayAt20 = 0
    scheduleTimeout(() => {
      setPhase('mega-wheel')
      setHostMood('tease')
      playSound('slotAnticipation')
      triggerHaptic('teasePulse')

      const set20 = new Set<number>(regular20)
      let oneAwayCount = 0
      for (const c of activeCardsSnapshot) {
        if (evaluateCard(c, set20, null, null, cardValue, oddsMode).oneAwayNumbers.length > 0) {
          oneAwayCount += 1
        }
      }
      oneAwayAt20 = oneAwayCount

      // 1 Away! Heartbeat tension chime sequence as the 21st Mega Ball approaches
      if (oneAwayCount > 0) {
        playSound('tick', { rate: 0.96, volumeScale: 0.72 })
        scheduleTimeout(
          () => playSound('tick', { rate: 1.08, volumeScale: 0.82 }),
          drawSpeed === 'turbo' ? 140 : 300,
        )
        scheduleTimeout(
          () => playSound('slotBonusIntro', { volumeScale: 0.58 }),
          drawSpeed === 'turbo' ? 260 : 620,
        )
      }

      setHostCallout(
        oneAwayCount > 0
          ? `MEGA BALL TIME! ${oneAwayCount} CARD${oneAwayCount === 1 ? '' : 'S'} 1 AWAY — SPINNING 100× WHEEL!`
          : '20 BALLS DRAWN — SPINNING THE 5×–100× MEGA BALL WHEEL!',
      )
      setStatusMessage(
        'Studio dimmed in golden-cyan lightning — Mega Ball Multiplier Wheel spinning (5×–100×)...',
      )

      const segAngle = 360 / MEGA_WHEEL_SEGMENTS.length
      setMegaWheelAngle((prev) => {
        const base = Math.ceil(prev / 360) * 360
        return base + 1080 + (360 - (wheelIdx * segAngle + segAngle / 2))
      })
    }, after20Ms)

    // Wheel stops → Reveal rolled Mega Ball Multiplier, then fire 21st Golden Mega Ball!
    const wheelStopMs = after20Ms + (drawSpeed === 'turbo' ? 560 : 1450)
    scheduleTimeout(() => {
      setMegaBallMult(rolledMegaMult)
      playSound('wheelLand')
      if (rolledMegaMult >= 20 || oneAwayAt20 > 0) {
        triggerHaptic('teasePulse')
      }
      setHostMood(rolledMegaMult >= 25 ? 'attack' : 'tease')
      if (oneAwayAt20 > 0) {
        scheduleTimeout(
          () => playSound('tick', { rate: 1.2, volumeScale: 0.88 }),
          drawSpeed === 'turbo' ? 90 : 210,
        )
        scheduleTimeout(
          () => playSound('tick', { rate: 1.34, volumeScale: 0.95 }),
          drawSpeed === 'turbo' ? 190 : 450,
        )
      }
      setHostCallout(
        `MEGA BALL MULTIPLIER LOCKED: ${rolledMegaMult}×! LAUNCHING 21ST BALL...`,
      )
      setStatusMessage(
        `${rolledMegaMult}× MEGA BALL MULTIPLIER LOCKED! Shooting out the blazing golden 21st Mega Ball...`,
      )
    }, wheelStopMs)

    const fire21Ms = wheelStopMs + (drawSpeed === 'turbo' ? 320 : 820)
    scheduleTimeout(() => {
      setPhase('mega-draw')
      setMegaBallNumber(ball21)
      setLatestBall(ball21)
      playSound('slotThunder')

      const set20 = new Set<number>(regular20)
      const finalEvals = activeCardsSnapshot.map((c) =>
        evaluateCard(c, set20, ball21, rolledMegaMult, cardValue, oddsMode),
      )

      const totalReturnGc = round2(
        finalEvals.reduce((sum, ev) => sum + ev.returnGc, 0),
      )
      const totalLinesWon = finalEvals.reduce((sum, ev) => sum + ev.completedLines, 0)
      const megaHitCards = finalEvals.filter((ev) => ev.megaBallCompletedLine)
      const highestCardMult = finalEvals.reduce(
        (mx, ev) => (ev.finalMult > mx ? ev.finalMult : mx),
        0,
      )
      const effectiveMult =
        totalStake > 0 ? round2(totalReturnGc / totalStake) : 0
      const net = round2(totalReturnGc - totalStake)

      if (totalReturnGc > 0) {
        walletStore.getState().creditReturn(totalReturnGc, GAME_SLUG, {
          cardCount: activeCardsSnapshot.length,
          cardValue,
          megaBallNumber: ball21,
          megaBallMult: rolledMegaMult,
          totalLinesWon,
          megaHits: megaHitCards.length,
          multiplier: effectiveMult,
          nonce: proof.nonce,
        })
      }

      scheduleTimeout(() => {
        roundContextRef.current = null
        setPhase('settled')
        setLastReturnGc(totalReturnGc)
        setLastWinMult(Math.max(effectiveMult, highestCardMult))

        if (megaHitCards.length > 0) {
          setCutIn({
            id: `mb-mega-${Date.now()}-${proof.nonce}`,
            badge: 'MEGA BALL MULTIPLIER',
            title: `${rolledMegaMult}× MEGA HIT!`,
            subtitle: `Ball #${ball21} · +${formatCompactGc(totalReturnGc)}`,
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
            accentHex: '#facc15',
            secondaryHex: '#06b6d4',
          })
          playSound('bigwin')
          triggerHaptic('bigWin')
          setBigWin({
            amount: totalReturnGc,
            multiplier: Math.max(effectiveMult, highestCardMult),
            hitContext: `${rolledMegaMult}× MEGA BALL · ${totalLinesWon} LINE${
              totalLinesWon === 1 ? '' : 'S'
            }`,
            hitSubdetail: `Ball #${ball21} boosted ${megaHitCards.length} of ${activeCardsSnapshot.length} Card${
              activeCardsSnapshot.length === 1 ? '' : 's'
            }`,
          })
          setHostMood('overdrive')
          setHostCallout(
            `MEGA BALL #${ball21} (${rolledMegaMult}×) COMPLETED A LINE! +${formatCompactGc(totalReturnGc)}!`,
          )
          setStatusMessage(
            `MEGA BALL HIT! #${ball21} multiplied ${megaHitCards.length} card${
              megaHitCards.length === 1 ? '' : 's'
            } by ${rolledMegaMult}× → Total Return ${formatCompactGc(totalReturnGc)}!`,
          )
          confetti({ particleCount: 130, spread: 90, origin: { y: 0.5 } })
        } else if (totalReturnGc > 0) {
          if (effectiveMult >= 15 || highestCardMult >= 15) {
            setCutIn({
              id: `mb-win-${Date.now()}-${proof.nonce}`,
              badge: 'MEGA BALL HIT',
              title: `${Math.max(effectiveMult, highestCardMult).toFixed(1)}× WIN!`,
              subtitle: `${totalLinesWon} Line${totalLinesWon === 1 ? '' : 's'} · +${formatCompactGc(totalReturnGc)}`,
              mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
              accentHex: '#fde047',
              secondaryHex: '#0284c7',
            })
          }
          if (effectiveMult >= 5 || highestCardMult >= 50) {
            playSound('bigwin')
            triggerHaptic('bigWin')
            setBigWin({
              amount: totalReturnGc,
              multiplier: Math.max(effectiveMult, highestCardMult),
              hitContext: `${totalLinesWon} LINE${totalLinesWon === 1 ? '' : 'S'} COMPLETED · ${Math.max(effectiveMult, highestCardMult).toFixed(1)}×`,
              hitSubdetail: `21st Mega Ball #${ball21} (${rolledMegaMult}×) · ${activeCardsSnapshot.length} Active Card${
                activeCardsSnapshot.length === 1 ? '' : 's'
              }`,
            })
            setHostMood('overdrive')
            confetti({ particleCount: 95, spread: 75, origin: { y: 0.54 } })
          } else {
            playSound('win')
            triggerHaptic('win')
            setHostMood('celebrate')
            confetti({ particleCount: 40, spread: 58, origin: { y: 0.58 } })
          }
          setHostCallout(
            `DRAW SETTLED! ${totalLinesWon} LINE${
              totalLinesWon === 1 ? '' : 'S'
            } HIT → ${formatCompactGc(totalReturnGc)} RETURN!`,
          )
          setStatusMessage(
            `21st Mega Ball was #${ball21} (${rolledMegaMult}×). Completed ${totalLinesWon} total line${
              totalLinesWon === 1 ? '' : 's'
            } for ${formatCompactGc(totalReturnGc)}!`,
          )
        } else {
          playSound('lose')
          setHostMood('near-miss')
          setHostCallout(
            `MEGA BALL #${ball21} (${rolledMegaMult}×) MISSED — LAUNCH NEXT DRAW!`,
          )
          setStatusMessage(
            `21st Mega Ball was #${ball21} (${rolledMegaMult}×). No completed lines this round — shuffle or re-launch!`,
          )
        }

        const hist: DrawHistoryItem = {
          id: `mb-${Date.now().toString(36)}-${proof.nonce}`,
          megaBallNumber: ball21,
          megaMult: rolledMegaMult,
          totalLinesWon,
          megaHitCount: megaHitCards.length,
          returnGc: totalReturnGc,
          totalStakeGc: totalStake,
        }
        setDrawHistory((prev) => [hist, ...prev].slice(0, 18))

        const betResult: BetResult = {
          id: hist.id,
          game: GAME_SLUG,
          stake: totalStake,
          payout: totalReturnGc,
          net,
          multiplier: effectiveMult,
          won: totalReturnGc >= totalStake && totalReturnGc > 0,
          nonce: proof.nonce,
          roll: proof.roll,
          fairness: proof,
          createdAt: Date.now(),
          meta: {
            cardCount: activeCardsSnapshot.length,
            megaBallNumber: ball21,
            megaBallMult: rolledMegaMult,
            totalLinesWon,
            megaHits: megaHitCards.length,
          },
        }
        setResults((prev) => [betResult, ...prev].slice(0, 16))
      }, drawSpeed === 'turbo' ? 280 : 700)
    }, fire21Ms)
  }, [
    canConfigure,
    cardCount,
    cardValue,
    cards,
    clearTimers,
    drawSpeed,
    oddsMode,
    scheduleTimeout,
    totalStake,
  ])

  const isMegaStorm = phase === 'mega-wheel' || phase === 'mega-draw'
  const isOneAwayHeartbeat = isMegaStorm && liveStats.oneAwayCards > 0

  // Universal Spacebar = Launch 20-Ball Draw (never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin) return
    if (canConfigure && totalStake > 0 && totalStake <= balance) {
      handleLaunchDraw()
    }
  }, true)

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={!canConfigure}
      results={results}
    >
      <div
        className={`mx-auto flex w-full min-w-0 max-w-[1360px] flex-col gap-2 overflow-x-clip transition-all duration-300 md:gap-2.5 ${
          isMegaStorm
            ? 'rounded-2xl ring-2 ring-amber-300/75 shadow-[0_0_50px_rgba(250,204,21,0.22)]'
            : ''
        }`}
      >
        {/* Studio Header: WebGL Live2D Host + RTP + Rolling Odometer + Draw History Ribbon */}
        <div
          className={`flex min-w-0 flex-col gap-1.5 rounded-2xl border p-2 shadow-2xl transition-colors duration-300 sm:p-3 md:gap-2 ${
            isMegaStorm
              ? 'border-amber-300/75 bg-[radial-gradient(circle_at_top_left,rgba(250,204,21,0.28),transparent_50%),radial-gradient(circle_at_top_right,rgba(34,211,238,0.24),transparent_48%),linear-gradient(180deg,#1a142e_0%,#070b18_100%)]'
              : 'border-cyan-400/30 bg-[radial-gradient(circle_at_top_left,rgba(34,211,238,0.18),transparent_48%),radial-gradient(circle_at_top_right,rgba(250,204,21,0.14),transparent_45%),linear-gradient(180deg,#101531_0%,#080b18_100%)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Compact WebGL <PixiLive2DMascot compactCameo /> Mega Ball Studio Host */}
            {(() => {
              const activeCallout = hostHypeQuip ?? hostCallout
              const effectiveMood: MegaBallHostMood =
                hostHypeQuip !== null && hostMood === 'idle' ? 'celebrate' : hostMood
              const moodMeta = MEGABALL_MOOD_META[effectiveMood]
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
                      ? '#facc15'
                      : '#38bdf8'
              return (
                <button
                  type="button"
                  onClick={handleHostHypeTap}
                  data-studio-host="mega-ball"
                  data-host-mood={effectiveMood}
                  aria-label={`Pippa, Mega Ball Studio Host. ${activeCallout}. Tap to hype.`}
                  title="Tap Pippa (Mega Ball Host) to hype!"
                  style={{
                    borderColor: `${ringHex}75`,
                    boxShadow: isExcited
                      ? `0 0 20px ${ringHex}45, inset 0 1px 0 rgba(255,255,255,0.2)`
                      : '0 6px 16px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.12)',
                  }}
                  className="group relative flex min-w-0 max-w-full flex-1 cursor-pointer items-center gap-2 rounded-2xl border bg-[linear-gradient(145deg,rgba(14,24,52,0.95)_0%,rgba(8,12,26,0.97)_100%)] px-2 py-1.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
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
                          src="/assets/games/slots/mascots/gummy-drops.webp"
                          winPoseAsset="/assets/games/slots/mascots/gummy-drops-win.webp"
                          alt="Pippa — Mega Ball Studio Host"
                          mood={effectiveMood}
                          accentHex="#38bdf8"
                          secondaryHex="#facc15"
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
                      <div className="grid h-full w-full place-items-center text-cyan-300">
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
                        Pippa
                      </span>
                      <span className="shrink-0 rounded-full border border-cyan-400/55 bg-cyan-500/18 px-1.5 py-0.5 text-[8.5px] font-black uppercase leading-none tracking-wider text-cyan-200">
                        Mega Ball Host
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
                            backgroundColor: 'rgba(6, 12, 26, 0.88)',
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
                  lastReturnGc && lastReturnGc > 0
                    ? 'border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                    : 'border-cyan-400/25 bg-black/45'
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

          {/* Draw History Ribbon */}
          <div className="flex min-w-0 items-center gap-2 border-t border-white/10 pt-1.5">
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-cyan-300/90">
              Recent Mega Balls
            </span>
            <div
              aria-label="Recent Mega Ball draws"
              className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto"
            >
              {drawHistory.length === 0 ? (
                <span className="truncate text-[11px] font-semibold text-slate-400">
                  Launch a 20-Ball Draw + 21st Golden Mega Ball (5×–100×) to record live draw history
                </span>
              ) : (
                drawHistory.map((item) => (
                  <span
                    key={item.id}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-black tabular-nums ${
                      item.megaHitCount > 0
                        ? 'border-amber-300 bg-amber-400/25 text-amber-200 shadow-[0_0_10px_rgba(250,204,21,0.3)]'
                        : item.totalLinesWon > 0
                          ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                          : 'border-white/15 bg-slate-900/75 text-slate-300'
                    }`}
                  >
                    <span className="text-amber-300">#{item.megaBallNumber}</span>
                    <span>{item.megaMult}×</span>
                    {item.megaHitCount > 0 && (
                      <span className="rounded bg-amber-300 px-1 text-[8.5px] text-slate-950">
                        MEGA!
                      </span>
                    )}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Top Studio Deck: Left 51-Ball Crystal Blower & Mega Wheel | Right 20-Ball Rack & Controls */}
        <div className="grid min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-12">
          {/* Left: 51-Ball Crystal Studio Blower Chamber + Mega Ball Wheel Overlay (5 cols) */}
          <div
            className={`relative flex min-w-0 flex-col items-center justify-between gap-2 rounded-2xl border-2 p-2.5 shadow-2xl transition-all duration-300 sm:p-3 lg:col-span-5 ${
              isMegaStorm
                ? 'border-amber-300 bg-[radial-gradient(circle_at_50%_40%,rgba(250,204,21,0.28),transparent_62%),radial-gradient(circle_at_50%_75%,rgba(34,211,238,0.22),transparent_55%),linear-gradient(180deg,#1a1230_0%,#050712_100%)]'
                : 'border-cyan-400/25 bg-[radial-gradient(circle_at_50%_30%,rgba(34,211,238,0.16),transparent_60%),linear-gradient(180deg,#121735_0%,#070a16_100%)]'
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/45 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-cyan-200">
                <Zap className="h-3 w-3 text-amber-300" />
                51-Ball Crystal Blower
              </span>
              <span className="text-[10.5px] font-black text-slate-300 tabular-nums">
                Drawn: <strong className="text-cyan-300">{drawnBalls.length}/20</strong>
                {megaBallNumber !== null && (
                  <strong className="ml-1 text-amber-300">+ MEGA</strong>
                )}
              </span>
            </div>

            {/* Crystal Blower Canvas + Dramatic 21st Mega Ball Multiplier Wheel Overlay */}
            <div className="relative flex w-full max-w-[184px] items-center justify-center sm:max-w-[212px] md:max-w-[236px] xl:max-w-[252px]">
              <canvas
                ref={canvasRef}
                aria-label="51-ball animated crystal lottery studio blower chamber"
                className="aspect-square w-full select-none"
              />

              {/* Dramatic Golden-Cyan Mega Ball Multiplier Wheel Overlay */}
              <AnimatePresence>
                {phase === 'mega-wheel' && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.78 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl bg-slate-950/85 p-3 backdrop-blur-sm"
                  >
                    <span className="mb-1 inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-0.5 text-[9.5px] font-black uppercase tracking-[0.18em] text-amber-200">
                      <Zap className="h-3 w-3" />
                      21ST MEGA BALL WHEEL
                    </span>

                    <div className="relative flex h-44 w-44 items-center justify-center">
                      <div className="pointer-events-none absolute -top-1.5 z-20 h-0 w-0 border-l-[8px] border-r-[8px] border-t-[14px] border-l-transparent border-r-transparent border-t-amber-300 drop-shadow-[0_0_10px_rgba(250,204,21,0.95)]" />

                      <motion.svg
                        viewBox="0 0 200 200"
                        animate={{ rotate: megaWheelAngle }}
                        transition={{
                          duration: drawSpeed === 'turbo' ? 0.5 : 1.35,
                          ease: [0.16, 1, 0.3, 1],
                        }}
                        className="h-40 w-40 drop-shadow-[0_0_24px_rgba(250,204,21,0.55)]"
                        aria-label="Mega Ball 5x to 100x multiplier wheel"
                      >
                        {MEGA_WHEEL_SEGMENTS.map((seg, i) => {
                          const count = MEGA_WHEEL_SEGMENTS.length
                          const a0 = ((i / count) * 360 - 90) * (Math.PI / 180)
                          const a1 = (((i + 1) / count) * 360 - 90) * (Math.PI / 180)
                          const mid = (a0 + a1) / 2
                          const r = 92
                          const x0 = 100 + Math.cos(a0) * r
                          const y0 = 100 + Math.sin(a0) * r
                          const x1 = 100 + Math.cos(a1) * r
                          const y1 = 100 + Math.sin(a1) * r
                          const tx = 100 + Math.cos(mid) * 60
                          const ty = 100 + Math.sin(mid) * 60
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
                                fontSize="14"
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
                          r="27"
                          fill="#090d1c"
                          stroke="#fde047"
                          strokeWidth="3.2"
                        />
                        <text
                          x="100"
                          y="100"
                          fill="#fde047"
                          fontSize="12"
                          fontWeight="900"
                          textAnchor="middle"
                          dominantBaseline="central"
                        >
                          {megaBallMult ? `${megaBallMult}×` : 'MEGA'}
                        </text>
                      </motion.svg>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Rolling Win Odometer Payout Banner (floating out-of-flow) + Live Studio Status Pill */}
            <div className="relative w-full">
              <AnimatePresence>
                {phase === 'settled' && lastReturnGc !== null && lastReturnGc > 0 && (
                  <motion.div
                    key={`mb-payout-${lastReturnGc}-${drawHistory.length}`}
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+6px)] z-30 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/60 bg-slate-950/92 px-3 py-1.5 shadow-[0_0_22px_rgba(16,185,129,0.35)] backdrop-blur-md"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-200">
                      <Trophy className="h-3.5 w-3.5 text-amber-300" />
                      Draw Payout
                    </span>
                    <strong className="text-sm font-black text-amber-300 tabular-nums sm:text-base">
                      +{formatCredits(rollingReturnGc)}
                      {lastWinMult > 0 && (
                        <span className="ml-1.5 text-[11px] text-emerald-300">
                          ({lastWinMult.toFixed(1)}×)
                        </span>
                      )}
                    </strong>
                  </motion.div>
                )}
              </AnimatePresence>
              <div className="w-full rounded-xl border border-white/10 bg-slate-950/85 px-3 py-1.5 text-center text-[11.5px] font-bold text-slate-200">
                {statusMessage}
              </div>
            </div>
          </div>

          {/* Right: 20-Ball Illuminated Glass Rack + Paytable + Card & High-Roller Controls (7 cols) */}
          <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-xl sm:p-3 lg:col-span-7">
            {/* 20-Ball Glass Rack + 21st Golden Mega Ball Pedestal */}
            <div className="rounded-xl border border-cyan-400/35 bg-[linear-gradient(180deg,rgba(8,14,32,0.92),rgba(6,9,20,0.96))] p-2.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-300">
                  20-Ball Glass Rack + 21st Golden Mega Ball
                </span>
                <div className="flex items-center gap-2 text-[10px] font-black tabular-nums">
                  {liveStats.oneAwayCards > 0 && phase !== 'settled' && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-amber-200 transition ${
                        isOneAwayHeartbeat
                          ? 'animate-pulse border-amber-300 bg-amber-400/35 shadow-[0_0_20px_rgba(251,191,36,0.68)]'
                          : 'border-amber-300/70 bg-amber-400/20'
                      }`}
                    >
                      ⚡ {liveStats.oneAwayCards} Card{liveStats.oneAwayCards === 1 ? '' : 's'} 1 AWAY!
                    </span>
                  )}
                  {liveStats.totalLines > 0 && (
                    <span className="rounded-full border border-emerald-400/60 bg-emerald-500/20 px-2 py-0.5 text-emerald-200">
                      {liveStats.totalLines} Line{liveStats.totalLines === 1 ? '' : 's'} ·{' '}
                      {formatCompactGc(liveStats.liveReturnGc)}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                {/* 20 Regular Ball Slots */}
                <div
                  aria-label="20 drawn neon balls rack"
                  className="grid flex-1 grid-cols-5 gap-1.5 sm:grid-cols-10"
                >
                  {Array.from({ length: REGULAR_DRAW_COUNT }, (_, idx) => {
                    const num = drawnBalls[idx] ?? null
                    const isLatest = num !== null && num === latestBall && phase === 'drawing'
                    const pal = num !== null ? ballColorHex(num) : null
                    return (
                      <motion.div
                        key={idx}
                        initial={num !== null ? { scale: 0.55, opacity: 0 } : false}
                        animate={{ scale: isLatest ? 1.1 : 1, opacity: 1 }}
                        transition={{ duration: 0.2 }}
                        className="flex aspect-square items-center justify-center rounded-full border text-xs font-black tabular-nums"
                        style={
                          pal
                            ? {
                                background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${pal.border} 28%, ${pal.fill} 100%)`,
                                borderColor: isLatest ? '#ffffff' : pal.border,
                                boxShadow: isLatest
                                  ? `0 0 16px ${pal.glow}`
                                  : `0 2px 8px ${pal.glow}`,
                              }
                            : {
                                borderColor: 'rgba(148,163,184,0.2)',
                                backgroundColor: 'rgba(15,23,42,0.7)',
                              }
                        }
                      >
                        {num !== null ? (
                          <span className="grid h-5 w-5 place-items-center rounded-full bg-white/95 text-[10px] font-black text-slate-950">
                            {num}
                          </span>
                        ) : (
                          <span className="text-[9px] font-bold text-slate-600">
                            {idx + 1}
                          </span>
                        )}
                      </motion.div>
                    )
                  })}
                </div>

                {/* 21st Golden MEGA BALL Pedestal */}
                <div
                  className={`flex shrink-0 items-center justify-center gap-2 rounded-xl border-2 px-3 py-2 sm:flex-col sm:gap-1 ${
                    megaBallNumber !== null
                      ? 'border-amber-300 bg-gradient-to-b from-amber-500/30 to-amber-950/60 shadow-[0_0_24px_rgba(250,204,21,0.5)]'
                      : isOneAwayHeartbeat
                        ? 'animate-pulse border-amber-300 bg-gradient-to-b from-amber-500/25 to-rose-950/45 shadow-[0_0_30px_rgba(251,191,36,0.62)] ring-2 ring-amber-300/70'
                        : isMegaStorm
                          ? 'border-amber-300/80 bg-amber-500/15 animate-pulse'
                          : 'border-amber-400/35 bg-slate-950/80'
                  }`}
                >
                  <span className="text-[9px] font-black uppercase tracking-wider text-amber-300">
                    #21 MEGA
                  </span>
                  <motion.div
                    key={megaBallNumber ?? 'empty-mega'}
                    initial={megaBallNumber !== null ? { scale: 0.4, rotate: -25 } : false}
                    animate={{ scale: 1, rotate: 0 }}
                    className="grid h-11 w-11 place-items-center rounded-full border-2 border-amber-200 font-black tabular-nums shadow-lg"
                    style={
                      megaBallNumber !== null
                        ? {
                            background:
                              'radial-gradient(circle at 30% 25%, #ffffff 0%, #fef08a 35%, #f59e0b 80%, #92400e 100%)',
                          }
                        : {
                            background: 'rgba(15,23,42,0.9)',
                          }
                    }
                  >
                    {megaBallNumber !== null ? (
                      <span className="grid h-7 w-7 place-items-center rounded-full bg-white text-sm font-black text-slate-950">
                        {megaBallNumber}
                      </span>
                    ) : (
                      <Crown className="h-4 w-4 text-amber-400/70" />
                    )}
                  </motion.div>
                  <span className="rounded-full bg-amber-300 px-2 py-0.5 text-[10px] font-black text-slate-950 tabular-nums">
                    {megaBallMult !== null ? `${megaBallMult}×` : '5×–100×'}
                  </span>
                </div>
              </div>
            </div>

            {/* Line Payout Ladder Strip */}
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {LINE_PAYOUT_LADDER.map((tier) => (
                <div
                  key={tier.lines}
                  className={`rounded-lg border px-1.5 py-1 text-center tabular-nums ${
                    tier.lines >= 5
                      ? 'border-amber-400/50 bg-amber-500/15'
                      : 'border-white/10 bg-[var(--bg-canvas)]/80'
                  }`}
                >
                  <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                    {tier.label}
                  </span>
                  <strong
                    className={`text-xs font-black ${
                      tier.lines >= 5 ? 'text-amber-300' : 'text-cyan-200'
                    }`}
                  >
                    {tier.mult.toLocaleString()}×
                  </strong>
                </div>
              ))}
            </div>

            {/* Studio Card Selector + Adaptive High-Roller Value Per Card */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/85 p-2.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Card Count (1, 4, 8, 12, 16) + Shuffle */}
                <div className="min-w-0">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">
                      <Grid2x2 className="h-3 w-3 text-cyan-300" />
                      Active 5×5 Cards
                    </span>
                    <button
                      type="button"
                      disabled={!canConfigure}
                      onClick={handleShuffleCards}
                      className="inline-flex items-center gap-1 text-[10px] font-extrabold text-cyan-300 transition hover:text-cyan-200 disabled:opacity-40"
                    >
                      <Shuffle className="h-3 w-3" />
                      Shuffle Cards
                    </button>
                  </div>
                  <div
                    role="group"
                    aria-label="Number of Bingo cards"
                    className="grid grid-cols-5 gap-1.5"
                  >
                    {CARD_COUNT_OPTIONS.map((cnt) => {
                      const active = cardCount === cnt
                      return (
                        <button
                          key={cnt}
                          type="button"
                          disabled={!canConfigure}
                          onClick={() => handleSelectCardCount(cnt)}
                          aria-pressed={active}
                          className={`rounded-lg border py-1.5 text-xs font-black tabular-nums transition disabled:cursor-not-allowed disabled:opacity-40 ${
                            active
                              ? 'border-cyan-400 bg-cyan-500/25 text-white shadow-[0_0_12px_rgba(34,211,238,0.35)]'
                              : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-300 hover:border-cyan-400/50 hover:text-white'
                          }`}
                        >
                          {cnt}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Adaptive High-Roller Value Per Card */}
                <div className="min-w-0">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">
                      Value / Card ({balance >= 1_000_000 ? 'High-Roller' : 'Standard'})
                    </span>
                    <span className="text-[11px] font-black text-amber-300 tabular-nums">
                      {formatCompactGc(cardValue)}
                    </span>
                  </div>
                  <div
                    role="group"
                    aria-label="Adaptive value per card presets"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {quickStakes.map((opt) => {
                      const active = cardValue === opt.value
                      const unaffordable = round2(opt.value * cardCount) > balance
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          disabled={!canConfigure || unaffordable}
                          onClick={() => handleSelectCardValue(opt.value)}
                          aria-pressed={active}
                          title={`Set ${formatCredits(opt.value)} per card (${formatCompactGc(
                            round2(opt.value * cardCount),
                          )} total)`}
                          className={`rounded-lg border px-2 py-1 text-[10.5px] font-black tabular-nums transition disabled:cursor-not-allowed disabled:opacity-35 ${
                            active
                              ? 'border-amber-400 bg-amber-400/25 text-amber-100 shadow-[0_0_12px_rgba(250,204,21,0.35)]'
                              : opt.isPct
                                ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-300 hover:border-emerald-300'
                                : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-200 hover:border-cyan-400/60'
                          }`}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      disabled={!canConfigure || cardValue <= 1}
                      onClick={() => handleSelectCardValue(Math.max(1, round2(cardValue / 2)))}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-[10.5px] font-extrabold text-slate-300 hover:text-white disabled:opacity-40"
                    >
                      ½
                    </button>
                    <button
                      type="button"
                      disabled={!canConfigure || round2(cardValue * 2 * cardCount) > balance}
                      onClick={() => handleSelectCardValue(round2(cardValue * 2))}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-2 py-1 text-[10.5px] font-extrabold text-slate-300 hover:text-white disabled:opacity-40"
                    >
                      2×
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Draw Speed Toggle + Total Stake Readout + Launch 20-Ball Draw CTA */}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {/* Normal / Turbo Draw Speed Selector */}
                <div
                  role="group"
                  aria-label="Draw speed"
                  className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
                >
                  <button
                    type="button"
                    disabled={!canConfigure}
                    onClick={() => {
                      playSound('click')
                      setDrawSpeed('normal')
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10.5px] font-black transition ${
                      drawSpeed === 'normal'
                        ? 'bg-cyan-500/25 text-cyan-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Gauge className="h-3 w-3" />
                    Normal
                  </button>
                  <button
                    type="button"
                    disabled={!canConfigure}
                    onClick={() => {
                      playSound('click')
                      setDrawSpeed('turbo')
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10.5px] font-black transition ${
                      drawSpeed === 'turbo'
                        ? 'bg-amber-400/25 text-amber-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Zap className="h-3 w-3" />
                    Turbo
                  </button>
                </div>

                <div className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  Stake:{' '}
                  <strong className="text-white">
                    {cardCount} × {formatCompactGc(cardValue, false)} ={' '}
                    {formatCompactGc(totalStake)}
                  </strong>
                  <span className="ml-1.5 text-slate-500">
                    (Bankroll: {formatCompactGc(balance)})
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={!canConfigure || totalStake <= 0 || totalStake > balance}
                onClick={handleLaunchDraw}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#facc15] px-5 py-3 text-sm font-black text-slate-950 shadow-[0_0_28px_rgba(34,211,238,0.35)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
              >
                {!canConfigure ? (
                  <>
                    <Flame className="h-4 w-4 animate-pulse" />
                    {phase === 'drawing'
                      ? `Drawing Ball ${drawnBalls.length}/20...`
                      : phase === 'mega-wheel'
                        ? 'Spinning Mega Wheel...'
                        : 'Mega Ball Impact!'}
                  </>
                ) : (
                  <>
                    <Trophy className="h-4 w-4" />
                    <span>Launch 20-Ball Draw ({formatCompactGc(totalStake)})</span>
                    <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                      Space
                    </kbd>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Auto-Sorting Active 5×5 Bingo Cards Arena */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 shadow-xl sm:p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-black uppercase tracking-[0.14em] text-slate-200">
                Active Mega Ball Cards ({cards.length}) · Auto-Sorting Closest To Line First
              </h2>
              <span className="hidden rounded-full border border-white/10 bg-slate-900/80 px-2 py-0.5 text-[10px] font-bold text-slate-400 sm:inline-block">
                Virtual Practice Credits · Center ★ is FREE
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-black">
              <span className="inline-flex items-center gap-1 text-amber-300">
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                1 Away Highlight
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                Completed Line
              </span>
              <span className="inline-flex items-center gap-1 text-cyan-300">
                <span className="h-2 w-2 rounded-full bg-cyan-400" />
                Auto-Dabbed
              </span>
            </div>
          </div>

          <div
            aria-label="Auto-sorting 5 by 5 Mega Ball Bingo cards"
            className={
              cardCount === 1
                ? 'mx-auto grid max-w-[320px] grid-cols-1 gap-3'
                : cardCount === 4
                  ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'
                  : 'grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
            }
          >
            {evaluatedCards.map((ev) => {
              const isOneAway = ev.oneAwayNumbers.length > 0 && phase !== 'settled'
              const isCardHeartbeat = isOneAway && isMegaStorm
              const isMegaWinner = ev.megaBallCompletedLine
              const hasLines = ev.completedLines > 0

              return (
                <motion.div
                  key={ev.card.id}
                  layout
                  animate={
                    isCardHeartbeat && !reducedMotion
                      ? {
                          scale: [1, 1.018, 1, 1.012, 1],
                          boxShadow: [
                            '0 0 18px rgba(245,158,11,0.38)',
                            '0 0 38px rgba(251,191,36,0.78)',
                            '0 0 20px rgba(245,158,11,0.42)',
                            '0 0 30px rgba(244,63,94,0.52)',
                            '0 0 18px rgba(245,158,11,0.38)',
                          ],
                        }
                      : { scale: 1 }
                  }
                  transition={
                    isCardHeartbeat && !reducedMotion
                      ? {
                          layout: { duration: 0.25, ease: [0.22, 1, 0.36, 1] },
                          scale: { duration: 1.05, repeat: Infinity, ease: 'easeInOut' },
                          boxShadow: { duration: 1.05, repeat: Infinity, ease: 'easeInOut' },
                        }
                      : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
                  }
                  className={`flex min-w-0 flex-col gap-2 rounded-xl border-2 p-2.5 transition-shadow ${
                    isMegaWinner
                      ? 'border-amber-300 bg-[radial-gradient(circle_at_top,rgba(250,204,21,0.28),transparent_65%),#141024] shadow-[0_0_28px_rgba(250,204,21,0.55)]'
                      : isCardHeartbeat
                        ? 'border-amber-300 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.28),transparent_62%),#161228] ring-1 ring-amber-200/70'
                        : isOneAway
                          ? 'border-amber-400/85 bg-[radial-gradient(circle_at_top,rgba(245,158,11,0.18),transparent_62%),#101223] shadow-[0_0_20px_rgba(245,158,11,0.32)]'
                          : hasLines
                            ? 'border-emerald-400/75 bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.18),transparent_62%),#0c1622]'
                            : 'border-white/10 bg-[#0a0f1d]'
                  }`}
                >
                  {/* Card Header: Card #, Live Status & Payout */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-[10.5px] font-black text-slate-300 tabular-nums">
                        Card #{ev.card.id}
                      </span>

                      {isMegaWinner ? (
                        <span className="truncate rounded-full bg-gradient-to-r from-amber-300 to-yellow-400 px-2 py-0.5 text-[9px] font-black text-slate-950">
                          ⚡ MEGA {megaBallMult}×!
                        </span>
                      ) : isOneAway ? (
                        <span
                          className={`inline-flex items-center gap-1 truncate rounded-full px-2 py-0.5 text-[9px] font-black text-slate-950 shadow ${
                            isCardHeartbeat
                              ? 'bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 shadow-[0_0_12px_rgba(253,224,71,0.85)]'
                              : 'bg-amber-400'
                          }`}
                        >
                          {isCardHeartbeat && (
                            <span className="h-1.5 w-1.5 animate-ping rounded-full bg-rose-600" />
                          )}
                          1 AWAY!
                        </span>
                      ) : hasLines ? (
                        <span className="truncate rounded-full bg-emerald-400/20 px-2 py-0.5 text-[9px] font-black text-emerald-300 ring-1 ring-emerald-400/50">
                          {ev.completedLines} {ev.completedLines === 1 ? 'LINE' : 'LINES'}
                        </span>
                      ) : (
                        <span className="text-[9.5px] font-bold text-slate-500">
                          {ev.closestMissing} away
                        </span>
                      )}
                    </div>

                    <span
                      className={`shrink-0 text-[10.5px] font-black tabular-nums ${
                        ev.returnGc > 0 ? 'text-amber-300' : 'text-slate-500'
                      }`}
                    >
                      {ev.finalMult > 0
                        ? `${ev.finalMult.toLocaleString()}× · ${formatCompactGc(ev.returnGc, false)}`
                        : formatCompactGc(activeCardValue, false)}
                    </span>
                  </div>

                  {/* Exact Needed Ball Pills when 1 Away (fixed height so cards never jump mid-draw) */}
                  <div className="flex h-[20px] items-center gap-1 overflow-hidden">
                    {ev.oneAwayNumbers.length > 0 && phase !== 'settled' ? (
                      <>
                        <span className="shrink-0 text-[9px] font-black uppercase tracking-wider text-amber-300">
                          Need:
                        </span>
                        {ev.oneAwayNumbers.slice(0, 4).map((needNum) => (
                          <span
                            key={needNum}
                            className="inline-flex shrink-0 items-center rounded-full border border-amber-300/80 bg-amber-400/20 px-1.5 py-0.5 text-[9.5px] font-black leading-none text-amber-200 tabular-nums"
                          >
                            #{needNum}
                          </span>
                        ))}
                        {ev.oneAwayNumbers.length > 4 && (
                          <span className="shrink-0 text-[9px] font-black text-amber-300">
                            +{ev.oneAwayNumbers.length - 4}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[9px] font-semibold text-slate-500/80">
                        {phase === 'settled' ? 'Card settled' : '5×5 Card'}
                      </span>
                    )}
                  </div>

                  {/* 5×5 Bingo Numbers Grid */}
                  <div className="grid grid-cols-5 gap-1">
                    {ev.card.cells.map((val, cellIdx) => {
                      const isFree = val === null
                      const isMegaCell = val !== null && megaBallNumber === val
                      const isDabbed =
                        isFree ||
                        regularDrawnSet.has(val) ||
                        isMegaCell
                      const isLineCell = ev.completedCellIndices.has(cellIdx)
                      const isNeededOneAway =
                        !isDabbed &&
                        ev.oneAwayCellIndices.has(cellIdx) &&
                        phase !== 'settled'

                      return (
                        <div
                          key={cellIdx}
                          className={`flex aspect-square items-center justify-center rounded-md border text-[11px] font-black tabular-nums transition-all ${
                            isMegaCell
                              ? 'scale-105 border-white bg-gradient-to-br from-amber-300 via-yellow-400 to-orange-500 text-slate-950 shadow-[0_0_12px_rgba(250,204,21,0.9)]'
                              : isFree
                                ? 'border-amber-300/80 bg-amber-400/25 text-amber-300'
                                : isLineCell
                                  ? 'border-emerald-300 bg-emerald-500/35 text-white shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                                  : isDabbed
                                    ? 'border-cyan-400/75 bg-cyan-500/30 text-cyan-100'
                                    : isNeededOneAway
                                      ? 'animate-pulse border-amber-300 bg-amber-500/20 text-amber-200 ring-1 ring-amber-300/60'
                                      : 'border-white/10 bg-slate-950/75 text-slate-300'
                          }`}
                        >
                          {isFree ? (
                            <Star className="h-3.5 w-3.5 fill-amber-300 text-amber-300" />
                          ) : (
                            val
                          )}
                        </div>
                      )
                    })}
                  </div>
                </motion.div>
              )
            })}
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
                const active = cardValue === opt.value
                const unaffordable = round2(opt.value * cardCount) > balance
                return (
                  <button
                    key={`mob-mb-${opt.label}`}
                    type="button"
                    disabled={!canConfigure || unaffordable}
                    onClick={() => handleSelectCardValue(opt.value)}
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
              <button
                type="button"
                disabled={!canConfigure}
                onClick={handleShuffleCards}
                className="shrink-0 rounded-lg border border-cyan-400/45 bg-cyan-500/15 px-2 py-1 text-[10px] font-black text-cyan-200 disabled:opacity-35"
              >
                {cardCount} Cards
              </button>
            </div>
            <span className="shrink-0 rounded-lg border border-cyan-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
              {formatCompactGc(totalStake)}
            </span>
          </div>

          <button
            type="button"
            disabled={!canConfigure || totalStake <= 0 || totalStake > balance}
            onClick={handleLaunchDraw}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#facc15] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.35)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {!canConfigure ? (
              <>
                <Flame className="h-4 w-4 animate-pulse" />
                <span>
                  {phase === 'drawing'
                    ? `Drawing ${drawnBalls.length}/20...`
                    : phase === 'mega-wheel'
                      ? 'Mega Wheel...'
                      : 'Mega Ball!'}
                </span>
              </>
            ) : (
              <>
                <Trophy className="h-4 w-4" />
                <span>Draw Balls ({formatCompactGc(totalStake)})</span>
              </>
            )}
          </button>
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
        gameSlug="mega-ball"
        gameTitle="Mega Ball 100× Live"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default MegaBallGame
