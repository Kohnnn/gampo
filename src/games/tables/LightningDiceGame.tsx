import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Dices,
  Flame,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  type OddsMode,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat, nextRoll, verifyRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { ChipStack, chipDenominationForAmount } from '../../engines/table/ChipStack'

const GAME_SLUG = 'lightning-dice' as GameSlug
const BASE_RTP_PCT = 96.0

export type LightningDiceSideBetId = 'low' | 'high' | 'any-double' | 'any-triple'
export type LightningDiceTotalSpotId =
  | 'total-3'
  | 'total-4'
  | 'total-5'
  | 'total-6'
  | 'total-7'
  | 'total-8'
  | 'total-9'
  | 'total-10'
  | 'total-11'
  | 'total-12'
  | 'total-13'
  | 'total-14'
  | 'total-15'
  | 'total-16'
  | 'total-17'
  | 'total-18'
export type LightningDiceBetSpotId = LightningDiceTotalSpotId | LightningDiceSideBetId

export type LightningDiceBetMap = Record<LightningDiceBetSpotId, number>

export const LIGHTNING_DICE_TOTALS = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
] as const

/**
 * Authentic Lightning Dice base total return multipliers (totals 3..18).
 * Combined with calibrated 1-4 Lightning Multipliers (50x..1,000x), every total
 * resolves at ~96.0% theoretical RTP in Strict mode.
 */
export const LIGHTNING_DICE_BASE_PAYOUTS: Readonly<Record<number, number>> = {
  3: 150,
  4: 50,
  5: 25,
  6: 15,
  7: 10,
  8: 7,
  9: 6,
  10: 5,
  11: 5,
  12: 6,
  13: 7,
  14: 10,
  15: 15,
  16: 25,
  17: 50,
  18: 150,
}

/** Side bet total return multipliers calibrated to ~96.0% RTP in Strict mode. */
export const LIGHTNING_DICE_SIDE_PAYOUTS: Readonly<Record<LightningDiceSideBetId, number>> = {
  low: 1.92,
  high: 1.92,
  'any-double': 2.16,
  'any-triple': 34.5,
}

interface SideBetMeta {
  id: LightningDiceSideBetId
  label: string
  subtitle: string
  mult: number
}

const SIDE_BETS: readonly SideBetMeta[] = [
  { id: 'low', label: 'Low 3–10', subtitle: 'Totals 3 through 10', mult: LIGHTNING_DICE_SIDE_PAYOUTS.low },
  { id: 'high', label: 'High 11–18', subtitle: 'Totals 11 through 18', mult: LIGHTNING_DICE_SIDE_PAYOUTS.high },
  { id: 'any-double', label: 'Any Double', subtitle: '2+ matching dice', mult: LIGHTNING_DICE_SIDE_PAYOUTS['any-double'] },
  { id: 'any-triple', label: 'Any Triple', subtitle: 'All 3 dice match', mult: LIGHTNING_DICE_SIDE_PAYOUTS['any-triple'] },
] as const

const ALL_SPOTS: readonly LightningDiceBetSpotId[] = [
  'total-3',
  'total-4',
  'total-5',
  'total-6',
  'total-7',
  'total-8',
  'total-9',
  'total-10',
  'total-11',
  'total-12',
  'total-13',
  'total-14',
  'total-15',
  'total-16',
  'total-17',
  'total-18',
  'low',
  'high',
  'any-double',
  'any-triple',
]

const EMPTY_BETS: LightningDiceBetMap = {
  'total-3': 0,
  'total-4': 0,
  'total-5': 0,
  'total-6': 0,
  'total-7': 0,
  'total-8': 0,
  'total-9': 0,
  'total-10': 0,
  'total-11': 0,
  'total-12': 0,
  'total-13': 0,
  'total-14': 0,
  'total-15': 0,
  'total-16': 0,
  'total-17': 0,
  'total-18': 0,
  low: 0,
  high: 0,
  'any-double': 0,
  'any-triple': 0,
}

const QUICK_CHIPS = [
  { label: '10', amount: 10 },
  { label: '50', amount: 50 },
  { label: '250', amount: 250 },
  { label: '1K', amount: 1_000 },
  { label: '5K', amount: 5_000 },
] as const

/**
 * Calibrated strike weights & per-total lightning multiplier tables (all 50x..1,000x).
 * Weights produce per-total strike frequencies tuned to ~96.0% RTP in Strict mode
 * while striking 1 to 4 random totals each round.
 */
const STRIKE_COUNT_DISTRIBUTION: ReadonlyArray<{ count: number; weight: number }> = [
  { count: 1, weight: 0.36 },
  { count: 2, weight: 0.42 },
  { count: 3, weight: 0.16 },
  { count: 4, weight: 0.06 },
]

const TOTAL_STRIKE_WEIGHTS: Readonly<Record<number, number>> = {
  3: 24,
  4: 20,
  5: 16,
  6: 11.5,
  7: 8.5,
  8: 6.5,
  9: 5.2,
  10: 6.0,
  11: 6.0,
  12: 5.2,
  13: 6.5,
  14: 8.5,
  15: 11.5,
  16: 16,
  17: 20,
  18: 24,
}

type WeightedMult = { readonly mult: number; readonly weight: number }

const LIGHTNING_MULTIPLIER_POOLS: Readonly<Record<number, readonly WeightedMult[]>> = {
  3: [
    { mult: 200, weight: 0.34 },
    { mult: 300, weight: 0.30 },
    { mult: 500, weight: 0.24 },
    { mult: 1000, weight: 0.12 },
  ],
  4: [
    { mult: 100, weight: 0.46 },
    { mult: 150, weight: 0.28 },
    { mult: 250, weight: 0.18 },
    { mult: 500, weight: 0.08 },
  ],
  5: [
    { mult: 50, weight: 0.44 },
    { mult: 75, weight: 0.28 },
    { mult: 100, weight: 0.18 },
    { mult: 150, weight: 0.06 },
    { mult: 250, weight: 0.04 },
  ],
  6: [
    { mult: 50, weight: 0.56 },
    { mult: 75, weight: 0.30 },
    { mult: 100, weight: 0.14 },
  ],
  7: [
    { mult: 50, weight: 0.78 },
    { mult: 75, weight: 0.22 },
  ],
  8: [{ mult: 50, weight: 1 }],
  9: [{ mult: 50, weight: 1 }],
  10: [{ mult: 50, weight: 1 }],
  11: [{ mult: 50, weight: 1 }],
  12: [{ mult: 50, weight: 1 }],
  13: [{ mult: 50, weight: 1 }],
  14: [
    { mult: 50, weight: 0.78 },
    { mult: 75, weight: 0.22 },
  ],
  15: [
    { mult: 50, weight: 0.56 },
    { mult: 75, weight: 0.30 },
    { mult: 100, weight: 0.14 },
  ],
  16: [
    { mult: 50, weight: 0.44 },
    { mult: 75, weight: 0.28 },
    { mult: 100, weight: 0.18 },
    { mult: 150, weight: 0.06 },
    { mult: 250, weight: 0.04 },
  ],
  17: [
    { mult: 100, weight: 0.46 },
    { mult: 150, weight: 0.28 },
    { mult: 250, weight: 0.18 },
    { mult: 500, weight: 0.08 },
  ],
  18: [
    { mult: 200, weight: 0.34 },
    { mult: 300, weight: 0.30 },
    { mult: 500, weight: 0.24 },
    { mult: 1000, weight: 0.12 },
  ],
}

export interface LightningDiceRoundOutcome {
  dice: readonly [number, number, number]
  total: number
  isDouble: boolean
  isTriple: boolean
  lightningMultipliers: Record<number, number>
  struckTotals: number[]
  receipt: FairnessReceipt
}

export interface LightningDiceBetEvaluation {
  spot: LightningDiceBetSpotId
  stake: number
  won: boolean
  baseMultiplier: number
  appliedMultiplier: number
  lightningHit: boolean
  payout: number
  net: number
}

interface LightningRollHistory {
  id: string
  roundNumber: number
  dice: readonly [number, number, number]
  total: number
  lightningMultipliers: Record<number, number>
  lightningHit: boolean
  appliedHitMult: number
  net: number
  receipt: FairnessReceipt
}

type TowerPhase = 'idle' | 'lightning' | 'tumbling' | 'settled'

function rollToDie(roll: number): number {
  const clamped = Math.min(0.999999999, Math.max(0, roll))
  return Math.floor(clamped * 6) + 1
}

function pickWeighted<T extends { weight: number }>(items: readonly T[], unit: number): T {
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0)
  let threshold = Math.min(0.999999999, Math.max(0, unit)) * totalWeight
  for (const item of items) {
    threshold -= item.weight
    if (threshold <= 0) return item
  }
  return items[items.length - 1]
}

export function verifyLightningDie(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  dieScope: 'd1' | 'd2' | 'd3',
): number {
  return rollToDie(verifyRoll(serverSeed, clientSeed, nonce, `lightning-dice:${dieScope}`))
}

/**
 * Rolls one provably fair Lightning Dice round via `src/core/rng.ts`:
 * 1) Generates 1-4 random Lightning Multipliers (50x..1,000x) on distinct totals 3..18.
 * 2) Rolls 3 fair d6 dice and computes total, double, and triple flags.
 */
export function rollLightningDiceRound(scopePrefix = 'lightning-dice'): LightningDiceRoundOutcome {
  // 1. Pick 1-4 distinct totals for Lightning Multipliers
  const strikeCount = pickWeighted(
    STRIKE_COUNT_DISTRIBUTION,
    nextFloat(`${scopePrefix}:strike-count`),
  ).count

  const pool: Array<{ total: number; weight: number }> = LIGHTNING_DICE_TOTALS.map((total) => ({
    total,
    weight: TOTAL_STRIKE_WEIGHTS[total] ?? 5,
  }))

  const lightningMultipliers: Record<number, number> = {}
  const struckTotals: number[] = []

  for (let i = 0; i < strikeCount && pool.length > 0; i += 1) {
    const chosen = pickWeighted(pool, nextFloat(`${scopePrefix}:strike-total:${i}`))
    const idx = pool.findIndex((entry) => entry.total === chosen.total)
    if (idx >= 0) pool.splice(idx, 1)

    const multPool = LIGHTNING_MULTIPLIER_POOLS[chosen.total] ?? [{ mult: 50, weight: 1 }]
    const pickedMult = pickWeighted(multPool, nextFloat(`${scopePrefix}:strike-mult:${i}`)).mult
    lightningMultipliers[chosen.total] = pickedMult
    struckTotals.push(chosen.total)
  }
  struckTotals.sort((a, b) => a - b)

  // 2. Roll 3 fair dice via provably fair RNG
  const r1 = nextRoll(`${scopePrefix}:d1`)
  const r2 = nextRoll(`${scopePrefix}:d2`)
  const r3 = nextRoll(`${scopePrefix}:d3`)
  const d1 = rollToDie(r1.roll)
  const d2 = rollToDie(r2.roll)
  const d3 = rollToDie(r3.roll)
  const dice: readonly [number, number, number] = [d1, d2, d3]
  const total = d1 + d2 + d3
  const isTriple = d1 === d2 && d2 === d3
  const isDouble = new Set(dice).size < 3

  return {
    dice,
    total,
    isDouble,
    isTriple,
    lightningMultipliers,
    struckTotals,
    receipt: r3,
  }
}

/**
 * Evaluates a single Lightning Dice bet spot against a round outcome.
 * Lightning Multipliers override the base total multiplier on matching exact-total bets.
 */
export function evaluateLightningDiceBet(
  spot: LightningDiceBetSpotId,
  stake: number,
  outcome: Pick<LightningDiceRoundOutcome, 'dice' | 'total' | 'lightningMultipliers'>,
  oddsMode: OddsMode = 'strict',
): LightningDiceBetEvaluation {
  const safeStake = Number.isFinite(stake) && stake > 0 ? round2(stake) : 0
  const [d1, d2, d3] = outcome.dice
  const total = outcome.total
  const isTriple = d1 === d2 && d2 === d3
  const isDouble = new Set(outcome.dice).size < 3

  const scaleMult = (raw: number): number =>
    oddsMode === 'strict' ? raw : oddsPayoutMultiplier(raw, 0.96, oddsMode)

  if (spot.startsWith('total-')) {
    const target = Number.parseInt(spot.slice(6), 10)
    const baseMultiplier = LIGHTNING_DICE_BASE_PAYOUTS[target] ?? 0
    const struckMult = outcome.lightningMultipliers[target]
    const won = total === target
    const lightningHit = won && typeof struckMult === 'number' && struckMult > 0
    const rawApplied = lightningHit ? struckMult : baseMultiplier
    const appliedMultiplier = won ? scaleMult(rawApplied) : 0
    const payout = won ? round2(safeStake * appliedMultiplier) : 0
    return {
      spot,
      stake: safeStake,
      won,
      baseMultiplier,
      appliedMultiplier,
      lightningHit,
      payout,
      net: round2(payout - safeStake),
    }
  }

  const sideSpot = spot as LightningDiceSideBetId
  const baseMultiplier = LIGHTNING_DICE_SIDE_PAYOUTS[sideSpot] ?? 0
  let won = false
  if (sideSpot === 'low') won = total >= 3 && total <= 10
  else if (sideSpot === 'high') won = total >= 11 && total <= 18
  else if (sideSpot === 'any-double') won = isDouble
  else if (sideSpot === 'any-triple') won = isTriple

  const appliedMultiplier = won ? scaleMult(baseMultiplier) : 0
  const payout = won ? round2(safeStake * appliedMultiplier) : 0
  return {
    spot,
    stake: safeStake,
    won,
    baseMultiplier,
    appliedMultiplier,
    lightningHit: false,
    payout,
    net: round2(payout - safeStake),
  }
}

function sumBets(map: LightningDiceBetMap): number {
  let acc = 0
  for (const key of ALL_SPOTS) acc += map[key]
  return round2(acc)
}

/** Pure deterministic hash in [0, 1) for visual canvas particles and lightning bolts. */
function detUnit(seed: number): number {
  const raw = Math.sin(seed * 12.9898 + 78.233) * 43758.5453123
  return raw - Math.floor(raw)
}

const DIE_PIPS: Readonly<Record<number, ReadonlyArray<readonly [number, number]>>> = {
  1: [[0, 0]],
  2: [
    [-0.27, -0.27],
    [0.27, 0.27],
  ],
  3: [
    [-0.27, -0.27],
    [0, 0],
    [0.27, 0.27],
  ],
  4: [
    [-0.27, -0.27],
    [0.27, -0.27],
    [-0.27, 0.27],
    [0.27, 0.27],
  ],
  5: [
    [-0.27, -0.27],
    [0.27, -0.27],
    [0, 0],
    [-0.27, 0.27],
    [0.27, 0.27],
  ],
  6: [
    [-0.27, -0.3],
    [0.27, -0.3],
    [-0.27, 0],
    [0.27, 0],
    [-0.27, 0.3],
    [0.27, 0.3],
  ],
}

interface AcrylicLightningTowerProps {
  phase: TowerPhase
  dice: readonly [number, number, number]
  lightningMultipliers: Record<number, number>
  roundSeq: number
  turbo: boolean
  reducedMotion: boolean
}

const TOWER_BACKDROP_SRC = '/assets/games/covers/lightning-dice.webp'
let towerBackdropImage: HTMLImageElement | null = null
let towerBackdropReady = false
const towerBackdropListeners = new Set<() => void>()

function getTowerBackdropImage(onReady?: () => void): HTMLImageElement | null {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return null
  if (!towerBackdropImage) {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      towerBackdropReady = true
      for (const listener of towerBackdropListeners) listener()
      towerBackdropListeners.clear()
    }
    img.onerror = () => {
      towerBackdropReady = false
      towerBackdropListeners.clear()
    }
    img.src = TOWER_BACKDROP_SRC
    towerBackdropImage = img
  }
  if (!towerBackdropReady && onReady) {
    towerBackdropListeners.add(onReady)
  }
  return towerBackdropReady && towerBackdropImage.naturalWidth > 0 ? towerBackdropImage : null
}

/**
 * Broadcast Studio 3D Crystal Lightning Tower (HTML5 Canvas):
 * - Photorealistic vignetted studio backdrop with volumetric spotlights & floating dust motes
 * - 3D perspective crystal acrylic prism housing with recessed back wall, 4 brushed gold/chrome
 *   pillars, beveled Tesla coil crown with glowing copper/gold insulator rings & corona arcs
 * - 3D extruded beveled glass baffle plates that flash electric cyan sparks on die bounce
 * - 3D-faceted translucent sapphire/molten-gold casino dice with motion trails & velvet tray shadows
 * - High-voltage branching Tesla lightning arcs with studio flash pulse & impact rings
 */
function AcrylicLightningTowerCanvas({
  phase,
  dice,
  lightningMultipliers,
  roundSeq,
  turbo,
  reducedMotion,
}: AcrylicLightningTowerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const phaseStartRef = useRef<number>(0)

  useEffect(() => {
    phaseStartRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now()
  }, [phase, roundSeq])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0
    let active = true
    const W = 540
    const H = 330
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
    }

    // 3D Crystal Prism coordinates (front face + recessed perspective back face)
    const towerLeft = 148
    const towerRight = 392
    const towerW = towerRight - towerLeft
    const towerTop = 44
    const towerBottom = 302
    const trayY = 266

    const backInsetX = 24
    const backInsetTop = 14
    const backInsetBot = 24
    const backLeft = towerLeft + backInsetX
    const backRight = towerRight - backInsetX
    const backTop = towerTop + backInsetTop
    const backBottom = towerBottom - backInsetBot

    // 4 3D beveled angled crystal baffle plates inside the prism
    const baffles: ReadonlyArray<{
      x1: number
      y1: number
      x2: number
      y2: number
      side: 'left' | 'right'
    }> = [
      { x1: towerLeft + 8, y1: 86, x2: towerLeft + towerW * 0.6, y2: 108, side: 'left' },
      { x1: towerRight - 8, y1: 126, x2: towerLeft + towerW * 0.36, y2: 148, side: 'right' },
      { x1: towerLeft + 8, y1: 168, x2: towerLeft + towerW * 0.62, y2: 190, side: 'left' },
      { x1: towerRight - 8, y1: 208, x2: towerLeft + towerW * 0.38, y2: 228, side: 'right' },
    ]

    const drawCoverImage = (img: HTMLImageElement, alpha: number) => {
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight)
      const stageAspect = W / H
      let drawW = W
      let drawH = H
      let dx = 0
      let dy = 0
      if (imgAspect > stageAspect) {
        drawW = H * imgAspect
        dx = (W - drawW) * 0.5
      } else {
        drawH = W / imgAspect
        dy = (H - drawH) * 0.5
      }
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.drawImage(img, dx, dy, drawW, drawH)
      ctx.restore()
    }

    const drawImpactRing = (cx: number, cy: number, radius: number, color: string, alpha: number) => {
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.translate(cx, cy)
      ctx.scale(1, 0.36)
      ctx.beginPath()
      ctx.arc(0, 0, radius, 0, Math.PI * 2)
      ctx.strokeStyle = color
      ctx.lineWidth = 2.4
      ctx.shadowColor = color
      ctx.shadowBlur = 14
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(0, 0, radius * 0.55, 0, Math.PI * 2)
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.2
      ctx.stroke()
      ctx.restore()
    }

    const drawLightningBolt = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      seed: number,
      coreColor: string,
      glowColor: string,
      alpha: number,
      width: number,
      withBranches = true,
    ) => {
      const segments = 11
      const pts: Array<[number, number]> = [[x1, y1]]
      for (let i = 1; i < segments; i += 1) {
        const t = i / segments
        const bx = x1 + (x2 - x1) * t
        const by = y1 + (y2 - y1) * t
        const envelope = Math.sin(t * Math.PI)
        const jitterX = (detUnit(seed + i * 7.31) - 0.5) * (36 * envelope + 10)
        const jitterY = (detUnit(seed + i * 13.17) - 0.5) * 14
        pts.push([bx + jitterX, by + jitterY])
      }
      pts.push([x2, y2])

      const strokePolyline = (
        points: ReadonlyArray<readonly [number, number]>,
        w: number,
        a: number,
      ) => {
        ctx.save()
        ctx.globalAlpha = a
        ctx.beginPath()
        ctx.moveTo(points[0][0], points[0][1])
        for (let i = 1; i < points.length; i += 1) {
          ctx.lineTo(points[i][0], points[i][1])
        }
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        // Wide outer plasma bloom
        ctx.strokeStyle = glowColor
        ctx.lineWidth = w * 3.8
        ctx.shadowColor = glowColor
        ctx.shadowBlur = 22
        ctx.stroke()
        // Mid electric sheath
        ctx.strokeStyle = coreColor
        ctx.lineWidth = w * 1.6
        ctx.shadowBlur = 10
        ctx.stroke()
        // White-hot plasma filament
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = Math.max(0.9, w * 0.65)
        ctx.shadowBlur = 4
        ctx.stroke()
        ctx.restore()
      }

      strokePolyline(pts, width, alpha)

      if (withBranches) {
        const branchIndices = [3, 6, 8]
        for (let bi = 0; bi < branchIndices.length; bi += 1) {
          const idx = branchIndices[bi]
          if (idx >= pts.length - 1) continue
          const [ox, oy] = pts[idx]
          const dir = detUnit(seed + bi * 29.7) > 0.5 ? 1 : -1
          const branchLen = 28 + detUnit(seed + bi * 41.3) * 34
          const bPts: Array<[number, number]> = [[ox, oy]]
          for (let s = 1; s <= 4; s += 1) {
            const frac = s / 4
            bPts.push([
              ox + dir * branchLen * frac + (detUnit(seed + bi * 19 + s * 11) - 0.5) * 14,
              oy + branchLen * 0.68 * frac + (detUnit(seed + bi * 23 + s * 7) - 0.5) * 9,
            ])
          }
          strokePolyline(bPts, width * 0.52, alpha * 0.72)
        }
      }
    }

    const drawPillar = (x: number, yTop: number, yBot: number, w: number, isFront: boolean) => {
      ctx.save()
      const grad = ctx.createLinearGradient(x - w / 2, yTop, x + w / 2, yTop)
      if (isFront) {
        grad.addColorStop(0, '#473612')
        grad.addColorStop(0.24, '#f5d06c')
        grad.addColorStop(0.45, '#fff7d6')
        grad.addColorStop(0.68, '#b47c1c')
        grad.addColorStop(1, '#261b08')
      } else {
        grad.addColorStop(0, 'rgba(30, 41, 59, 0.7)')
        grad.addColorStop(0.45, 'rgba(148, 163, 184, 0.65)')
        grad.addColorStop(1, 'rgba(15, 23, 42, 0.85)')
      }
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.roundRect(x - w / 2, yTop, w, yBot - yTop, 2.5)
      ctx.fill()

      // Metallic rim specular edge
      ctx.strokeStyle = isFront ? 'rgba(254, 240, 138, 0.5)' : 'rgba(186, 230, 253, 0.25)'
      ctx.lineWidth = 0.8
      ctx.stroke()

      // Decorative studio collars on front pillars
      if (isFront) {
        for (const collarFrac of [0.16, 0.5, 0.84]) {
          const cy = yTop + (yBot - yTop) * collarFrac
          ctx.fillStyle = '#fef3c7'
          ctx.fillRect(x - w * 0.62, cy - 2, w * 1.24, 4)
        }
      }
      ctx.restore()
    }

    const drawTeslaCrown = (now: number, hot: boolean) => {
      ctx.save()
      const crownLeft = towerLeft - 14
      const crownRight = towerRight + 14

      // Upper beveled brushed-gold + obsidian chassis
      const chassisGrad = ctx.createLinearGradient(crownLeft, 12, crownLeft, 48)
      chassisGrad.addColorStop(0, '#1e293b')
      chassisGrad.addColorStop(0.45, '#0b1220')
      chassisGrad.addColorStop(1, '#020617')
      ctx.fillStyle = chassisGrad
      ctx.beginPath()
      ctx.moveTo(crownLeft + 14, 14)
      ctx.lineTo(crownRight - 14, 14)
      ctx.lineTo(crownRight, 28)
      ctx.lineTo(crownRight - 6, 46)
      ctx.lineTo(crownLeft + 6, 46)
      ctx.lineTo(crownLeft, 28)
      ctx.closePath()
      ctx.fill()

      // Brushed gold chamfer stroke
      const trimGrad = ctx.createLinearGradient(crownLeft, 14, crownRight, 14)
      trimGrad.addColorStop(0, '#92400e')
      trimGrad.addColorStop(0.25, '#fde047')
      trimGrad.addColorStop(0.5, '#fef9c3')
      trimGrad.addColorStop(0.75, '#f59e0b')
      trimGrad.addColorStop(1, '#78350f')
      ctx.strokeStyle = trimGrad
      ctx.lineWidth = 1.8
      ctx.stroke()

      // Dual Tesla copper/gold insulator coils on left & right shoulders of the crown
      const coilXs = [towerLeft + 18, towerRight - 18]
      const pulse = reducedMotion ? 1 : 0.78 + 0.22 * Math.sin(now * 0.012)
      for (let c = 0; c < coilXs.length; c += 1) {
        const cx = coilXs[c]
        // 3 stacked copper/gold toroidal insulator rings
        for (let ring = 0; ring < 3; ring += 1) {
          const ry = 21 - ring * 5
          const rw = 26 - ring * 3.5
          const ringGrad = ctx.createLinearGradient(cx - rw / 2, ry, cx + rw / 2, ry)
          ringGrad.addColorStop(0, '#7c2d12')
          ringGrad.addColorStop(0.35, '#fbbf24')
          ringGrad.addColorStop(0.55, '#fef3c7')
          ringGrad.addColorStop(1, '#9a3412')
          ctx.fillStyle = ringGrad
          ctx.beginPath()
          ctx.roundRect(cx - rw / 2, ry, rw, 4, 2)
          ctx.fill()
        }

        // Top glowing Tesla plasma emitter sphere
        const sphereY = 8
        ctx.save()
        ctx.shadowColor = hot ? '#38bdf8' : '#fbbf24'
        ctx.shadowBlur = (hot ? 20 : 12) * pulse
        const sGrad = ctx.createRadialGradient(cx - 2, sphereY - 2, 1, cx, sphereY, 7)
        sGrad.addColorStop(0, '#ffffff')
        sGrad.addColorStop(0.45, hot ? '#67e8f9' : '#fde047')
        sGrad.addColorStop(1, hot ? '#0284c7' : '#d97706')
        ctx.fillStyle = sGrad
        ctx.beginPath()
        ctx.arc(cx, sphereY, 6, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // Animated electric corona arc bridging the two Tesla crown spheres
      const coronaBucket = reducedMotion ? 1 : Math.floor(now / (hot ? 65 : 150))
      drawLightningBolt(
        coilXs[0] + 6,
        8,
        coilXs[1] - 6,
        8,
        coronaBucket * 37 + roundSeq * 13,
        hot ? '#e0f2fe' : '#fef3c7',
        hot ? '#22d3ee' : '#f59e0b',
        hot ? 0.96 : 0.42,
        hot ? 1.8 : 1.05,
        false,
      )

      // Hopper release latch status LEDs
      const latchOpen = phase === 'tumbling'
      for (let i = 0; i < 3; i += 1) {
        const lx = towerLeft + towerW * (0.28 + i * 0.22)
        ctx.save()
        const ledColor = hot ? '#67e8f9' : latchOpen ? '#00e701' : '#fbbf24'
        ctx.fillStyle = ledColor
        ctx.shadowColor = ledColor
        ctx.shadowBlur = 10
        ctx.beginPath()
        ctx.arc(lx, 31, 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(lx - 1, 30, 1.3, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      ctx.restore()
    }

    const drawBeveledBaffle = (
      b: (typeof baffles)[number],
      energy: number,
      seed: number,
    ) => {
      const dx = b.side === 'left' ? 14 : -14
      const dy = -9
      const thick = 8

      const bx1 = b.x1 + dx
      const by1 = b.y1 + dy
      const bx2 = b.x2 + dx
      const by2 = b.y2 + dy

      ctx.save()

      // 1. Dark refracted underside extrusion face
      ctx.beginPath()
      ctx.moveTo(b.x1, b.y1 + thick)
      ctx.lineTo(b.x2, b.y2 + thick)
      ctx.lineTo(bx2, by2 + thick)
      ctx.lineTo(bx1, by1 + thick)
      ctx.closePath()
      ctx.fillStyle = 'rgba(6, 24, 48, 0.72)'
      ctx.fill()

      // 2. Translucent tilted crystal glass shelf surface
      const topGrad = ctx.createLinearGradient(b.x1, b.y1, bx2, by2)
      topGrad.addColorStop(
        0,
        energy > 0.1
          ? `rgba(103, 232, 249, ${0.42 + energy * 0.4})`
          : 'rgba(186, 230, 253, 0.34)',
      )
      topGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.18)')
      topGrad.addColorStop(1, 'rgba(224, 242, 254, 0.42)')
      ctx.beginPath()
      ctx.moveTo(b.x1, b.y1)
      ctx.lineTo(b.x2, b.y2)
      ctx.lineTo(bx2, by2)
      ctx.lineTo(bx1, by1)
      ctx.closePath()
      ctx.fillStyle = topGrad
      ctx.fill()
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.42)'
      ctx.lineWidth = 1
      ctx.stroke()

      // 3. Front beveled crystal chamfer face
      const frontGrad = ctx.createLinearGradient(b.x1, b.y1, b.x2, b.y2 + thick)
      frontGrad.addColorStop(0, energy > 0.1 ? '#a5f3fc' : 'rgba(125, 211, 252, 0.85)')
      frontGrad.addColorStop(0.5, energy > 0.1 ? '#22d3ee' : 'rgba(14, 116, 144, 0.75)')
      frontGrad.addColorStop(1, energy > 0.1 ? '#fef08a' : 'rgba(186, 230, 253, 0.82)')
      ctx.beginPath()
      ctx.moveTo(b.x1, b.y1)
      ctx.lineTo(b.x2, b.y2)
      ctx.lineTo(b.x2, b.y2 + thick)
      ctx.lineTo(b.x1, b.y1 + thick)
      ctx.closePath()
      ctx.fillStyle = frontGrad
      ctx.shadowColor = energy > 0.1 ? '#22d3ee' : 'rgba(56, 189, 248, 0.45)'
      ctx.shadowBlur = energy > 0.1 ? 18 : 7
      ctx.fill()

      // 4. Crisp luminous top edge gleam
      ctx.beginPath()
      ctx.moveTo(b.x1, b.y1)
      ctx.lineTo(b.x2, b.y2)
      ctx.strokeStyle = energy > 0.1 ? '#ffffff' : 'rgba(240, 249, 255, 0.92)'
      ctx.lineWidth = energy > 0.1 ? 2.4 : 1.5
      ctx.stroke()

      // 5. Electric cyan spark burst on die impact
      if (energy > 0.12) {
        const mx = (b.x1 + b.x2) * 0.55
        const my = (b.y1 + b.y2) * 0.55
        const halo = ctx.createRadialGradient(mx, my, 2, mx, my, 32 * energy)
        halo.addColorStop(0, `rgba(255, 255, 255, ${0.85 * energy})`)
        halo.addColorStop(0.45, `rgba(34, 211, 238, ${0.55 * energy})`)
        halo.addColorStop(1, 'rgba(34, 211, 238, 0)')
        ctx.fillStyle = halo
        ctx.beginPath()
        ctx.arc(mx, my, 32 * energy, 0, Math.PI * 2)
        ctx.fill()

        for (let s = 0; s < 8; s += 1) {
          const ang = -Math.PI + (s / 7) * Math.PI + (detUnit(seed + s * 9.3) - 0.5) * 0.35
          const len = (10 + detUnit(seed + s * 17.1) * 18) * energy
          ctx.beginPath()
          ctx.moveTo(mx, my)
          ctx.lineTo(mx + Math.cos(ang) * len, my + Math.sin(ang) * len)
          ctx.strokeStyle = s % 2 === 0 ? '#67e8f9' : '#fef08a'
          ctx.lineWidth = 1.6
          ctx.stroke()
        }
      }

      ctx.restore()
    }

    const drawDie = (
      cx: number,
      cy: number,
      size: number,
      angle: number,
      face: number,
      glowIntensity: number,
      isGold: boolean,
      shadowAlpha = 0,
    ) => {
      // Soft realistic tray shadow when near or resting on emerald velvet tray
      if (shadowAlpha > 0.02) {
        ctx.save()
        ctx.translate(cx, trayY + size * 0.52)
        ctx.scale(1, 0.28)
        const sh = ctx.createRadialGradient(0, 0, 2, 0, 0, size * 0.72)
        sh.addColorStop(0, `rgba(0, 0, 0, ${0.72 * shadowAlpha})`)
        sh.addColorStop(1, 'rgba(0, 0, 0, 0)')
        ctx.fillStyle = sh
        ctx.beginPath()
        ctx.arc(0, 0, size * 0.72, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(angle)
      const half = size / 2
      const r = size * 0.23

      // Extruded 3D side bevel slab rotating subtly with angle
      const extX = Math.cos(-angle + 0.9) * 3.8
      const extY = Math.sin(-angle + 0.9) * 3.8 + 2.6
      ctx.save()
      ctx.shadowColor = isGold ? 'rgba(251, 191, 36, 0.92)' : 'rgba(56, 189, 248, 0.88)'
      ctx.shadowBlur = 12 + glowIntensity * 16
      ctx.beginPath()
      ctx.roundRect(-half + extX, -half + extY, size, size, r)
      const sideGrad = ctx.createLinearGradient(-half, -half, half, half)
      if (isGold) {
        sideGrad.addColorStop(0, '#b45309')
        sideGrad.addColorStop(0.5, '#78350f')
        sideGrad.addColorStop(1, '#451a03')
      } else {
        sideGrad.addColorStop(0, '#0369a1')
        sideGrad.addColorStop(0.5, '#1e3a8a')
        sideGrad.addColorStop(1, '#0c1938')
      }
      ctx.fillStyle = sideGrad
      ctx.fill()
      ctx.strokeStyle = isGold ? 'rgba(253, 224, 71, 0.65)' : 'rgba(125, 211, 252, 0.65)'
      ctx.lineWidth = 1.1
      ctx.stroke()
      ctx.restore()

      // Main 3D-faceted translucent sapphire or molten-gold front face
      ctx.beginPath()
      ctx.roundRect(-half, -half, size, size, r)
      const faceGrad = ctx.createRadialGradient(-half * 0.35, -half * 0.35, 2, 0, 0, size * 0.88)
      if (isGold) {
        faceGrad.addColorStop(0, '#fffbeb')
        faceGrad.addColorStop(0.32, '#fde047')
        faceGrad.addColorStop(0.72, '#d97706')
        faceGrad.addColorStop(1, '#78350f')
      } else {
        faceGrad.addColorStop(0, '#bae6fd')
        faceGrad.addColorStop(0.28, '#38bdf8')
        faceGrad.addColorStop(0.68, '#1d4ed8')
        faceGrad.addColorStop(1, '#0f172a')
      }
      ctx.fillStyle = faceGrad
      ctx.fill()

      // Crisp chamfered outer acrylic border
      ctx.lineWidth = 1.8
      ctx.strokeStyle = isGold ? '#fef08a' : '#7dd3fc'
      ctx.stroke()

      // Recessed machined inner bevel facet
      ctx.beginPath()
      ctx.roundRect(-half + 3.5, -half + 3.5, size - 7, size - 7, r * 0.72)
      ctx.strokeStyle = isGold ? 'rgba(255, 251, 235, 0.48)' : 'rgba(224, 242, 254, 0.38)'
      ctx.lineWidth = 1
      ctx.stroke()

      // Glossy curved acrylic dome highlight across upper half
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(-half + 2, -half + 2, size - 4, size * 0.46, r * 0.8)
      const sheenGrad = ctx.createLinearGradient(0, -half, 0, 0)
      sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.56)')
      sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0.04)')
      ctx.fillStyle = sheenGrad
      ctx.fill()
      ctx.restore()

      // Recessed luminous pips with dark bevel shadow + glowing enamel core
      const safeFace = Math.min(6, Math.max(1, Math.round(face)))
      const pips = DIE_PIPS[safeFace] ?? DIE_PIPS[1]
      const pipR = size * 0.098
      for (const [px, py] of pips) {
        const x = px * size
        const y = py * size
        // Recessed shadow pocket
        ctx.beginPath()
        ctx.arc(x, y + 1, pipR * 1.14, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(2, 6, 23, 0.58)'
        ctx.fill()

        // Luminous enamel pip
        ctx.beginPath()
        ctx.arc(x, y, pipR, 0, Math.PI * 2)
        if (isGold) {
          ctx.fillStyle = safeFace === 1 || safeFace === 4 ? '#991b1b' : '#0f172a'
        } else {
          ctx.fillStyle = safeFace === 1 || safeFace === 4 ? '#fde047' : '#f8fafc'
          ctx.shadowColor = safeFace === 1 || safeFace === 4 ? '#fbbf24' : '#e0f2fe'
          ctx.shadowBlur = 5
        }
        ctx.fill()
        ctx.shadowBlur = 0

        // Micro specular pinpoint on pip
        ctx.beginPath()
        ctx.arc(x - pipR * 0.28, y - pipR * 0.28, pipR * 0.28, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)'
        ctx.fill()
      }

      ctx.restore()
    }

    const computeDieState = (index: number, progress: number) => {
      const startX = towerLeft + towerW * (0.28 + index * 0.22)
      const endX = towerLeft + towerW * (0.24 + index * 0.26)
      const delay = index * 0.08
      const localT = Math.min(1, Math.max(0, (progress - delay) / (1 - delay)))

      const waypoints: ReadonlyArray<readonly [number, number]> = [
        [startX, towerTop + 18],
        [towerLeft + towerW * (0.44 + (index - 1) * 0.14), 92],
        [towerLeft + towerW * (0.64 - index * 0.06), 132],
        [towerLeft + towerW * (0.34 + index * 0.1), 174],
        [towerLeft + towerW * (0.6 - index * 0.08), 214],
        [endX, trayY],
      ]

      if (localT >= 1) {
        return { x: endX, y: trayY, rot: 0, face: dice[index], bounceGlow: 0.45, localT }
      }

      const segCount = waypoints.length - 1
      const scaled = localT * segCount
      const segIdx = Math.min(segCount - 1, Math.floor(scaled))
      const segT = scaled - segIdx

      const [ax, ay] = waypoints[segIdx]
      const [bx, by] = waypoints[segIdx + 1]

      const easeX = ax + (bx - ax) * segT
      const arcLift = Math.sin(segT * Math.PI) * (segIdx === segCount - 1 ? 18 : 11)
      const easeY = ay + (by - ay) * (segT * segT) - arcLift

      let finalY = easeY
      let bounceGlow = 0.3
      if (localT > 0.84) {
        const bt = (localT - 0.84) / 0.16
        finalY = trayY - Math.abs(Math.sin(bt * Math.PI * 2)) * (1 - bt) * 18
        bounceGlow = 0.95 * (1 - bt)
      }

      const spinSpeed = (index === 1 ? -1 : 1) * (12 + index * 3)
      const rot = (1 - localT) * spinSpeed + Math.sin(localT * 14 + index) * 0.35
      const animatedFace =
        localT > 0.86
          ? dice[index]
          : ((Math.floor(localT * 16 + index * 2 + roundSeq) % 6) + 1)

      return { x: easeX, y: finalY, rot, face: animatedFace, bounceGlow, localT }
    }

    const render = (now: number) => {
      if (!active) return
      ctx.save()
      ctx.scale(dpr, dpr)

      const elapsed = Math.max(0, now - phaseStartRef.current)
      const tumbleDuration = reducedMotion ? 10 : turbo ? 320 : 1080
      const tumbleProgress =
        phase === 'tumbling' ? Math.min(1, elapsed / tumbleDuration) : phase === 'settled' ? 1 : 0
      const lightningHot = phase === 'lightning'
      const totalStruck = Object.prototype.hasOwnProperty.call(
        lightningMultipliers,
        dice[0] + dice[1] + dice[2],
      )

      // 1. Real Studio Backdrop (obsidian-gold fallback + preloaded studio cover art + spotlights)
      ctx.clearRect(0, 0, W, H)
      const baseGrad = ctx.createLinearGradient(0, 0, 0, H)
      baseGrad.addColorStop(0, '#070d19')
      baseGrad.addColorStop(0.55, '#0b1222')
      baseGrad.addColorStop(1, '#04070e')
      ctx.fillStyle = baseGrad
      ctx.fillRect(0, 0, W, H)

      const backdrop = getTowerBackdropImage(() => {
        if (active && reducedMotion) {
          rafId = window.requestAnimationFrame(render)
        }
      })
      if (backdrop) {
        drawCoverImage(backdrop, 0.34)
      }

      // Soft studio vignette + phase atmospheric wash
      const vignette = ctx.createRadialGradient(W / 2, H * 0.46, 36, W / 2, H * 0.5, 315)
      vignette.addColorStop(
        0,
        lightningHot
          ? 'rgba(56, 189, 248, 0.28)'
          : phase === 'settled' && totalStruck
            ? 'rgba(251, 191, 36, 0.26)'
            : 'rgba(14, 24, 42, 0.25)',
      )
      vignette.addColorStop(0.58, 'rgba(6, 11, 22, 0.68)')
      vignette.addColorStop(1, 'rgba(3, 6, 13, 0.92)')
      ctx.fillStyle = vignette
      ctx.fillRect(0, 0, W, H)

      // Layered volumetric diagonal studio spotlight cones
      ctx.save()
      const leftCone = ctx.createLinearGradient(20, 0, W * 0.5, H)
      leftCone.addColorStop(0, 'rgba(34, 211, 238, 0.16)')
      leftCone.addColorStop(1, 'rgba(34, 211, 238, 0)')
      ctx.fillStyle = leftCone
      ctx.beginPath()
      ctx.moveTo(28, 0)
      ctx.lineTo(130, 0)
      ctx.lineTo(295, H)
      ctx.lineTo(120, H)
      ctx.closePath()
      ctx.fill()

      const rightCone = ctx.createLinearGradient(W - 20, 0, W * 0.5, H)
      rightCone.addColorStop(0, 'rgba(251, 191, 36, 0.15)')
      rightCone.addColorStop(1, 'rgba(251, 191, 36, 0)')
      ctx.fillStyle = rightCone
      ctx.beginPath()
      ctx.moveTo(W - 130, 0)
      ctx.lineTo(W - 28, 0)
      ctx.lineTo(W - 120, H)
      ctx.lineTo(W - 295, H)
      ctx.closePath()
      ctx.fill()
      ctx.restore()

      // Floating golden & cyan atmospheric dust motes (deterministic)
      const driftT = reducedMotion ? 0 : now * 0.00045
      for (let m = 0; m < 22; m += 1) {
        const mx = detUnit(m * 11.7 + 3.1) * W
        const baseY = detUnit(m * 19.3 + 7.4) * H
        const my = ((baseY - driftT * (18 + (m % 5) * 8)) % H + H) % H
        const mr = 0.9 + detUnit(m * 5.9) * 1.6
        const twinkle = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(now * 0.003 + m * 1.7))
        ctx.beginPath()
        ctx.arc(mx, my, mr, 0, Math.PI * 2)
        ctx.fillStyle =
          m % 2 === 0
            ? `rgba(253, 224, 71, ${twinkle * 0.55})`
            : `rgba(103, 232, 249, ${twinkle * 0.55})`
        ctx.fill()
      }

      // 2. Side Studio Multiplier Readouts (left & right of the crystal prism)
      const struckEntries = Object.entries(lightningMultipliers)
        .map(([k, v]) => ({ total: Number(k), mult: v }))
        .sort((a, b) => a.total - b.total)

      struckEntries.forEach((entry, idx) => {
        const isLeft = idx % 2 === 0
        const row = Math.floor(idx / 2)
        const cardX = isLeft ? 18 : W - 122
        const cardY = 74 + row * 84
        const pulse = reducedMotion ? 1 : 0.82 + 0.18 * Math.sin(now * 0.008 + idx * 1.4)
        const isMega = entry.mult >= 250

        ctx.save()
        const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX, cardY + 64)
        cardGrad.addColorStop(0, 'rgba(14, 24, 46, 0.92)')
        cardGrad.addColorStop(1, 'rgba(6, 11, 22, 0.94)')
        ctx.fillStyle = cardGrad
        ctx.strokeStyle = isMega
          ? `rgba(251, 191, 36, ${0.8 * pulse})`
          : `rgba(56, 189, 248, ${0.82 * pulse})`
        ctx.lineWidth = 1.8
        ctx.shadowColor = isMega ? '#fbbf24' : '#38bdf8'
        ctx.shadowBlur = 14 * pulse
        ctx.beginPath()
        ctx.roundRect(cardX, cardY, 104, 64, 11)
        ctx.fill()
        ctx.stroke()

        ctx.shadowBlur = 0
        ctx.fillStyle = '#cbd5e1'
        ctx.font = '800 10px ui-sans-serif, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(`TOTAL ${entry.total}`, cardX + 52, cardY + 21)

        ctx.fillStyle = isMega ? '#fde047' : '#67e8f9'
        ctx.font = '900 20px ui-monospace, SFMono-Regular, monospace'
        ctx.fillText(`⚡${entry.mult}×`, cardX + 52, cardY + 49)
        ctx.restore()
      })

      // 3. 3D Perspective Crystal Acrylic Prism Housing
      // 3a. Recessed back glass wall
      ctx.save()
      const backGrad = ctx.createLinearGradient(backLeft, backTop, backRight, backBottom)
      backGrad.addColorStop(0, 'rgba(8, 17, 34, 0.84)')
      backGrad.addColorStop(0.5, 'rgba(15, 29, 52, 0.66)')
      backGrad.addColorStop(1, 'rgba(4, 11, 24, 0.88)')
      ctx.fillStyle = backGrad
      ctx.fillRect(backLeft, backTop, backRight - backLeft, backBottom - backTop)
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.24)'
      ctx.lineWidth = 1
      ctx.strokeRect(backLeft, backTop, backRight - backLeft, backBottom - backTop)

      // Perspective left & right glass side walls
      const leftWallGrad = ctx.createLinearGradient(towerLeft, towerTop, backLeft, backTop)
      leftWallGrad.addColorStop(0, 'rgba(186, 230, 253, 0.22)')
      leftWallGrad.addColorStop(1, 'rgba(15, 23, 42, 0.34)')
      ctx.fillStyle = leftWallGrad
      ctx.beginPath()
      ctx.moveTo(towerLeft, towerTop)
      ctx.lineTo(backLeft, backTop)
      ctx.lineTo(backLeft, backBottom)
      ctx.lineTo(towerLeft, towerBottom)
      ctx.closePath()
      ctx.fill()

      const rightWallGrad = ctx.createLinearGradient(towerRight, towerTop, backRight, backTop)
      rightWallGrad.addColorStop(0, 'rgba(56, 189, 248, 0.24)')
      rightWallGrad.addColorStop(1, 'rgba(15, 23, 42, 0.34)')
      ctx.fillStyle = rightWallGrad
      ctx.beginPath()
      ctx.moveTo(towerRight, towerTop)
      ctx.lineTo(backRight, backTop)
      ctx.lineTo(backRight, backBottom)
      ctx.lineTo(towerRight, towerBottom)
      ctx.closePath()
      ctx.fill()
      ctx.restore()

      // Back 2 chrome vertical corner pillars
      drawPillar(backLeft, backTop, backBottom, 4, false)
      drawPillar(backRight, backTop, backBottom, 4, false)

      // 4. 3D Perspective Emerald-Gold Velvet Landing Tray
      ctx.save()
      const velvetGrad = ctx.createLinearGradient(towerLeft, backBottom, towerRight, towerBottom)
      velvetGrad.addColorStop(0, '#064e3b')
      velvetGrad.addColorStop(0.5, '#065f46')
      velvetGrad.addColorStop(1, '#022c22')
      ctx.beginPath()
      ctx.moveTo(backLeft, backBottom)
      ctx.lineTo(backRight, backBottom)
      ctx.lineTo(towerRight - 4, towerBottom - 6)
      ctx.lineTo(towerLeft + 4, towerBottom - 6)
      ctx.closePath()
      ctx.fillStyle = velvetGrad
      ctx.fill()

      // Subtle emerald glow shimmer on felt
      const feltGlow = ctx.createRadialGradient(
        W / 2,
        trayY + 8,
        12,
        W / 2,
        trayY + 8,
        towerW * 0.56,
      )
      feltGlow.addColorStop(
        0,
        phase === 'settled' && totalStruck
          ? 'rgba(251, 191, 36, 0.34)'
          : 'rgba(16, 185, 129, 0.28)',
      )
      feltGlow.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = feltGlow
      ctx.fill()

      // Brushed gold front tray apron bezel
      const apronGrad = ctx.createLinearGradient(towerLeft, towerBottom - 8, towerRight, towerBottom)
      apronGrad.addColorStop(0, '#78350f')
      apronGrad.addColorStop(0.3, '#fde047')
      apronGrad.addColorStop(0.55, '#fef9c3')
      apronGrad.addColorStop(0.8, '#d97706')
      apronGrad.addColorStop(1, '#451a03')
      ctx.fillStyle = apronGrad
      ctx.beginPath()
      ctx.roundRect(towerLeft - 4, towerBottom - 9, towerW + 8, 12, 5)
      ctx.fill()
      ctx.restore()

      // Compute dice states first so baffles know when a die is bouncing nearby
      const dieStates =
        phase === 'tumbling' || phase === 'settled'
          ? [0, 1, 2].map((i) => computeDieState(i, tumbleProgress))
          : null

      // 5. 3D Extruded Beveled Glass Baffle Plates (with bounce spark detection!)
      for (let i = 0; i < baffles.length; i += 1) {
        const b = baffles[i]
        let energy = lightningHot ? 0.45 : 0
        if (phase === 'tumbling' && dieStates) {
          const midX = (b.x1 + b.x2) * 0.5
          const midY = (b.y1 + b.y2) * 0.5
          for (const ds of dieStates) {
            const dist = Math.hypot(ds.x - midX, ds.y - midY)
            if (dist < 48) {
              energy = Math.max(energy, 1 - dist / 48)
            }
          }
        }
        drawBeveledBaffle(b, energy, Math.floor(now / 60) * 19 + i * 31 + roundSeq * 7)
      }

      // 6. High-Voltage Branching Tesla Lightning Arcs & Impact Rings
      if (phase === 'lightning') {
        const frameBucket = reducedMotion ? 1 : Math.floor(now / 65)
        const boltCount = Math.max(2, struckEntries.length)
        for (let b = 0; b < boltCount; b += 1) {
          const sx = towerLeft + towerW * (0.2 + (b / Math.max(1, boltCount - 1)) * 0.6)
          const ex = towerLeft + 26 + detUnit(frameBucket * 17 + b * 31) * (towerW - 52)
          const isGoldBolt = b % 2 === 1
          drawLightningBolt(
            sx,
            towerTop + 2,
            ex,
            trayY + 8,
            frameBucket * 53 + b * 19 + roundSeq * 7,
            isGoldBolt ? '#fef08a' : '#bae6fd',
            isGoldBolt ? '#f59e0b' : '#22d3ee',
            0.96,
            2.4,
            true,
          )
          // Electric impact ring on tray + mid-baffle strike ring
          drawImpactRing(
            ex,
            trayY + 10,
            22 + detUnit(frameBucket + b * 13) * 14,
            isGoldBolt ? '#fbbf24' : '#38bdf8',
            0.85,
          )
          const hitBaffle = baffles[b % baffles.length]
          drawImpactRing(
            (hitBaffle.x1 + hitBaffle.x2) * 0.5,
            (hitBaffle.y1 + hitBaffle.y2) * 0.5,
            15,
            '#67e8f9',
            0.55,
          )
        }
      } else if (phase === 'tumbling' && !reducedMotion) {
        const sparkBucket = Math.floor(now / 85)
        for (let s = 0; s < 8; s += 1) {
          const sx = towerLeft + 24 + detUnit(sparkBucket * 11 + s * 23) * (towerW - 48)
          const sy = towerTop + 36 + detUnit(sparkBucket * 19 + s * 41) * (trayY - towerTop - 36)
          ctx.save()
          ctx.beginPath()
          ctx.arc(sx, sy, 2.2, 0, Math.PI * 2)
          ctx.fillStyle = s % 2 === 0 ? '#67e8f9' : '#fde047'
          ctx.shadowColor = ctx.fillStyle
          ctx.shadowBlur = 10
          ctx.fill()
          ctx.restore()
        }
      }

      // 7. 3D-Faceted Translucent Sapphire/Gold Casino Dice (with motion trails while tumbling)
      const dieSize = 37
      for (let i = 0; i < 3; i += 1) {
        if (phase === 'idle' || phase === 'lightning') {
          const hoverY =
            phase === 'lightning' && !reducedMotion
              ? towerTop + 26 + Math.sin(now * 0.03 + i * 2) * 3.5
              : towerTop + 28
          const hoverX = towerLeft + towerW * (0.26 + i * 0.24)
          drawDie(
            hoverX,
            hoverY,
            dieSize - 4,
            phase === 'lightning' && !reducedMotion ? Math.sin(now * 0.025 + i) * 0.22 : 0,
            dice[i],
            phase === 'lightning' ? 1 : 0.4,
            phase === 'lightning',
            0,
          )
        } else if (dieStates) {
          const st = dieStates[i]
          // Motion trail ghosts during fast tumble
          if (phase === 'tumbling' && !reducedMotion && st.localT > 0.05 && st.localT < 0.94) {
            for (let g = 2; g >= 1; g -= 1) {
              const prevState = computeDieState(i, Math.max(0, tumbleProgress - g * 0.045))
              ctx.save()
              ctx.globalAlpha = g === 1 ? 0.24 : 0.11
              ctx.translate(prevState.x, prevState.y)
              ctx.rotate(prevState.rot)
              ctx.fillStyle = '#38bdf8'
              ctx.beginPath()
              ctx.roundRect(-dieSize * 0.45, -dieSize * 0.45, dieSize * 0.9, dieSize * 0.9, 7)
              ctx.fill()
              ctx.restore()
            }
          }
          const trayProximity = Math.max(0, 1 - Math.abs(trayY - st.y) / 90)
          drawDie(
            st.x,
            st.y,
            dieSize,
            st.rot,
            st.face,
            st.bounceGlow,
            phase === 'settled' && totalStruck,
            trayProximity,
          )
        }
      }

      // 8. Front Translucent Crystal Glass Sheen + Front 2 Brushed-Gold Corner Pillars
      ctx.save()
      const frontGlassGrad = ctx.createLinearGradient(towerLeft, towerTop, towerRight, towerTop)
      frontGlassGrad.addColorStop(0, 'rgba(224, 242, 254, 0.16)')
      frontGlassGrad.addColorStop(0.12, 'rgba(255, 255, 255, 0.04)')
      frontGlassGrad.addColorStop(0.88, 'rgba(255, 255, 255, 0.03)')
      frontGlassGrad.addColorStop(1, 'rgba(103, 232, 249, 0.18)')
      ctx.fillStyle = frontGlassGrad
      ctx.fillRect(towerLeft, towerTop, towerW, towerBottom - towerTop - 8)

      // Diagonal studio specular reflection streak on front acrylic pane
      ctx.beginPath()
      ctx.moveTo(towerLeft + 16, towerTop + 4)
      ctx.lineTo(towerLeft + 52, towerTop + 4)
      ctx.lineTo(towerLeft + 26, towerBottom - 10)
      ctx.lineTo(towerLeft + 8, towerBottom - 10)
      ctx.closePath()
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(towerLeft + 62, towerTop + 4)
      ctx.lineTo(towerLeft + 74, towerTop + 4)
      ctx.lineTo(towerLeft + 48, towerBottom - 10)
      ctx.lineTo(towerLeft + 38, towerBottom - 10)
      ctx.closePath()
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)'
      ctx.fill()
      ctx.restore()

      // Front 2 brushed-gold vertical corner pillars
      drawPillar(towerLeft, towerTop, towerBottom - 4, 7.5, true)
      drawPillar(towerRight, towerTop, towerBottom - 4, 7.5, true)

      // 9. Top Beveled Tesla Coil Crown (rendered on top of pillars)
      drawTeslaCrown(now, lightningHot)

      // 10. Brief dramatic studio flash pulse during 'lightning' phase
      if (lightningHot && !reducedMotion) {
        const flashCycle = Math.exp(-((elapsed % 260) / 85))
        if (flashCycle > 0.04) {
          ctx.save()
          ctx.fillStyle = `rgba(186, 230, 253, ${0.22 * flashCycle})`
          ctx.fillRect(0, 0, W, H)
          ctx.restore()
        }
      }

      ctx.restore()

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(render)
      }
    }

    rafId = window.requestAnimationFrame(render)
    return () => {
      active = false
      window.cancelAnimationFrame(rafId)
    }
  }, [dice, lightningMultipliers, phase, reducedMotion, roundSeq, turbo])

  return (
    <div className="relative mx-auto w-full max-w-[540px] overflow-hidden rounded-2xl border border-cyan-400/35 bg-[#050a14] shadow-[0_20px_52px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(103,232,249,0.24)]">
      <canvas
        ref={canvasRef}
        aria-label={`Lightning Dice acrylic tower showing dice ${dice.join(', ')}`}
        className="block h-[240px] w-full sm:h-[300px]"
      />
    </div>
  )
}

export function LightningDiceGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [selectedChip, setSelectedChip] = useState<number>(50)
  const [bets, setBets] = useState<LightningDiceBetMap>(EMPTY_BETS)
  const [lastBets, setLastBets] = useState<LightningDiceBetMap | null>(null)

  const [phase, setPhase] = useState<TowerPhase>('idle')
  const [dice, setDice] = useState<readonly [number, number, number]>([4, 5, 2])
  const [lightningMultipliers, setLightningMultipliers] = useState<Record<number, number>>({})
  const [winningSpots, setWinningSpots] = useState<Set<LightningDiceBetSpotId>>(new Set())
  const [roundSeq, setRoundSeq] = useState(0)

  const [calloutBanner, setCalloutBanner] = useState<{
    headline: string
    subline: string
    tone: 'lightning' | 'win' | 'lose'
  } | null>(null)

  const [history, setHistory] = useState<LightningRollHistory[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    'Lightning Tower live! Pick totals 3–18 for up to 1,000× strikes!',
  )
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const busy = phase === 'lightning' || phase === 'tumbling'
  const busyRef = useRef(false)
  busyRef.current = busy
  const timersRef = useRef<number[]>([])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const totalStaked = useMemo(() => sumBets(bets), [bets])
  const lastBetsTotal = useMemo(() => (lastBets ? sumBets(lastBets) : 0), [lastBets])

  const displayMult = useCallback(
    (baseMult: number) =>
      oddsMode === 'strict' ? baseMult : oddsPayoutMultiplier(baseMult, 0.96, oddsMode),
    [oddsMode],
  )

  const addChipToSpot = useCallback(
    (spot: LightningDiceBetSpotId) => {
      if (busyRef.current) return
      const liveBalance = walletStore.getState().balance
      const available = round2(Math.max(0, liveBalance - sumBets(bets)))
      if (available < 1) {
        playSound('lose')
        setHostCallout('Bankroll fully staged — drop the dice!')
        return
      }
      const addAmt = round2(Math.min(selectedChip, available))
      triggerHaptic('tap')
      playSound('chip')
      setBets((prev) => ({ ...prev, [spot]: round2(prev[spot] + addAmt) }))
      setCalloutBanner(null)
    },
    [bets, selectedChip],
  )

  const clearSpot = useCallback((spot: LightningDiceBetSpotId) => {
    if (busyRef.current) return
    playSound('click')
    setBets((prev) => ({ ...prev, [spot]: 0 }))
  }, [])

  const handleClear = useCallback(() => {
    if (busyRef.current) return
    playSound('click')
    setBets(EMPTY_BETS)
    setCalloutBanner(null)
  }, [])

  const handleDouble = useCallback(() => {
    if (busyRef.current) return
    const current = sumBets(bets)
    if (current < 1) return
    const liveBalance = walletStore.getState().balance
    const scale = current * 2 <= liveBalance ? 2 : liveBalance > current ? liveBalance / current : 1
    if (scale <= 1) {
      playSound('lose')
      return
    }
    playSound('chip')
    const next: LightningDiceBetMap = { ...EMPTY_BETS }
    for (const key of ALL_SPOTS) next[key] = round2(bets[key] * scale)
    setBets(next)
  }, [bets])

  const handleRebet = useCallback(() => {
    if (busyRef.current || !lastBets) return
    const prevTotal = sumBets(lastBets)
    if (prevTotal < 1) return
    const liveBalance = walletStore.getState().balance
    if (liveBalance < 1) {
      playSound('lose')
      return
    }
    const scale = prevTotal <= liveBalance ? 1 : liveBalance / prevTotal
    const next: LightningDiceBetMap = { ...EMPTY_BETS }
    for (const key of ALL_SPOTS) next[key] = round2(lastBets[key] * scale)
    playSound('chip')
    setBets(next)
    setCalloutBanner(null)
  }, [lastBets])

  const executeDrop = useCallback(
    (incomingBets: LightningDiceBetMap) => {
      if (busyRef.current) return
      const stakeTotal = sumBets(incomingBets)
      if (stakeTotal < 1) {
        playSound('click')
        setHostCallout('Select totals 3–18 or side bets to charge the tower!')
        return
      }

      if (!placeStake(stakeTotal, GAME_SLUG)) {
        playSound('lose')
        setHostCallout('Insufficient GC balance for staged bets.')
        return
      }

      clearTimers()
      setLastBets(incomingBets)
      setWinningSpots(new Set())
      setCalloutBanner(null)

      // Provably fair Lightning Dice outcome
      const outcome = rollLightningDiceRound('lightning-dice')
      const nextSeq = roundSeq + 1
      setRoundSeq(nextSeq)
      setLightningMultipliers(outcome.lightningMultipliers)
      setPhase('lightning')
      setHostMood('tension')

      const strikeSummary = outcome.struckTotals
        .map((t) => `${t} (${outcome.lightningMultipliers[t]}×)`)
        .join(' · ')
      setHostCallout(`⚡ LIGHTNING STRIKE: ${strikeSummary}!`)
      playSound('thunder')
      triggerHaptic('scatter')

      const fast = storeTurbo || reducedMotion
      const lightningMs = reducedMotion ? 60 : fast ? 240 : 720
      const tumbleMs = reducedMotion ? 40 : fast ? 320 : 1080

      const t1 = window.setTimeout(() => {
        setDice(outcome.dice)
        setPhase('tumbling')
        setHostMood('deal')
        setHostCallout('Dice released into the acrylic tower…')
        playSound('diceRoll')
        playSound('diceTower')
        triggerHaptic('spinKick')
      }, lightningMs)

      const t2 = window.setTimeout(() => {
        playSound('diceLand')
        triggerHaptic('slamStop')

        let totalReturn = 0
        let hitLightningMult = 0
        const wonSpotSet = new Set<LightningDiceBetSpotId>()

        for (const spot of ALL_SPOTS) {
          const spotStake = incomingBets[spot]
          if (spotStake <= 0) continue
          const evaluation = evaluateLightningDiceBet(spot, spotStake, outcome, oddsMode)
          if (evaluation.won) {
            wonSpotSet.add(spot)
            totalReturn = round2(totalReturn + evaluation.payout)
            if (evaluation.lightningHit) {
              hitLightningMult = Math.max(hitLightningMult, evaluation.appliedMultiplier)
            }
          }
        }

        const effectiveMult = stakeTotal > 0 ? round2(totalReturn / stakeTotal) : 0
        const net = round2(totalReturn - stakeTotal)

        if (totalReturn > 0) {
          creditReturn(totalReturn, GAME_SLUG, {
            dice: outcome.dice,
            total: outcome.total,
            lightningMultipliers: outcome.lightningMultipliers,
            lightningHit: hitLightningMult > 0,
            multiplier: effectiveMult,
          })
        }

        setPhase('settled')
        setWinningSpots(wonSpotSet)

        const entry: LightningRollHistory = {
          id: `ld-${nextSeq}-${outcome.receipt.nonce}`,
          roundNumber: nextSeq,
          dice: outcome.dice,
          total: outcome.total,
          lightningMultipliers: outcome.lightningMultipliers,
          lightningHit: Object.prototype.hasOwnProperty.call(
            outcome.lightningMultipliers,
            outcome.total,
          ),
          appliedHitMult:
            outcome.lightningMultipliers[outcome.total] ??
            LIGHTNING_DICE_BASE_PAYOUTS[outcome.total],
          net,
          receipt: outcome.receipt,
        }

        setHistory((prev) => [entry, ...prev].slice(0, 48))
        setResults((prev) =>
          [
            {
              id: entry.id,
              game: GAME_SLUG,
              stake: stakeTotal,
              payout: totalReturn,
              net,
              multiplier: effectiveMult,
              won: totalReturn > 0 && totalReturn >= stakeTotal,
              nonce: outcome.receipt.nonce,
              roll: outcome.receipt.roll,
              fairness: outcome.receipt,
              createdAt: Date.now(),
              meta: {
                dice: outcome.dice,
                total: outcome.total,
                struckTotals: outcome.struckTotals,
                lightningHit: hitLightningMult > 0,
              },
            },
            ...prev,
          ].slice(0, 40),
        )

        const bigWinThreshold = getBigWinThreshold(GAME_SLUG)

        if (hitLightningMult > 0) {
          playSound('slotJackpot')
          playSound('bigwin')
          playSound('crowdCheer', { volumeScale: 0.92 })
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(
            `⚡ ${hitLightningMult}× LIGHTNING HIT ON ${outcome.total}! +${formatCompactGc(totalReturn)}!`,
          )
          setCalloutBanner({
            headline: `⚡ LIGHTNING ${hitLightningMult}× ON TOTAL ${outcome.total}!`,
            subline: `[${outcome.dice.join(' + ')}] · +${formatCredits(totalReturn)} credited`,
            tone: 'lightning',
          })
          setCutIn({
            id: `ld-strike-${nextSeq}`,
            title: `${hitLightningMult}× LIGHTNING!`,
            subtitle: `TOTAL ${outcome.total} · +${formatCompactGc(totalReturn)}`,
            badge: 'HIGH-VOLTAGE TOWER STRIKE',
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp?v=2120',
            accentHex: '#38bdf8',
            secondaryHex: '#3b0764',
            durationMs: 920,
          })
          setBigWin({
            amount: totalReturn,
            multiplier: Math.max(hitLightningMult, effectiveMult),
            hitContext: `⚡ ${hitLightningMult}× LIGHTNING TOTAL ${outcome.total}`,
            hitSubdetail: `Dice [${outcome.dice.join(' + ')} = ${outcome.total}]`,
          })
        } else if (totalReturn > 0 && effectiveMult >= bigWinThreshold) {
          playSound('bigwin')
          playSound('crowdCheer', { volumeScale: 0.8 })
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(
            `MASSIVE ${effectiveMult.toFixed(1)}× ON TOTAL ${outcome.total}! +${formatCompactGc(totalReturn)}!`,
          )
          setCalloutBanner({
            headline: `TOTAL ${outcome.total} · ${effectiveMult.toFixed(1)}× HIT!`,
            subline: `[${outcome.dice.join(' + ')}] · +${formatCredits(totalReturn)}`,
            tone: 'win',
          })
          setBigWin({
            amount: totalReturn,
            multiplier: effectiveMult,
            hitContext: `TOTAL ${outcome.total} (${outcome.dice.join('-')})`,
            hitSubdetail: `Total return ${formatCredits(totalReturn)}`,
          })
        } else if (totalReturn > 0) {
          playSound('win')
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(
            `Total ${outcome.total} [${outcome.dice.join('-')}] — +${formatCompactGc(totalReturn)} paid!`,
          )
          setCalloutBanner({
            headline: `TOTAL ${outcome.total} HIT!`,
            subline: `[${outcome.dice.join(' + ')}] · +${formatCredits(totalReturn)} returned`,
            tone: 'win',
          })
        } else {
          playSound('lose')
          setHostMood('bust')
          setHostCallout(
            `Total ${outcome.total} [${outcome.dice.join('-')}] — charge your grid for the next drop!`,
          )
          setCalloutBanner({
            headline: `TOTAL ${outcome.total} (${outcome.dice.join('-')})`,
            subline: 'Adjust chips or tap Rebet & Drop',
            tone: 'lose',
          })
        }
      }, lightningMs + tumbleMs)

      timersRef.current = [t1, t2]
    },
    [clearTimers, creditReturn, oddsMode, placeStake, reducedMotion, roundSeq, storeTurbo],
  )

  const handleDropAction = useCallback(() => {
    if (busyRef.current) return
    if (totalStaked >= 1) {
      executeDrop(bets)
      return
    }
    if (lastBets && lastBetsTotal >= 1) {
      const liveBalance = walletStore.getState().balance
      if (liveBalance < 1) {
        playSound('lose')
        return
      }
      const scale = lastBetsTotal <= liveBalance ? 1 : liveBalance / lastBetsTotal
      const next: LightningDiceBetMap = { ...EMPTY_BETS }
      for (const key of ALL_SPOTS) next[key] = round2(lastBets[key] * scale)
      if (sumBets(next) >= 1) {
        setBets(next)
        executeDrop(next)
        return
      }
    }
    // Quick 1-tap default: stake selectedChip on Low 3-10 if grid empty
    const liveBalance = walletStore.getState().balance
    if (liveBalance >= 1) {
      const stake = round2(Math.min(selectedChip, liveBalance))
      const quickBets: LightningDiceBetMap = { ...EMPTY_BETS, low: stake }
      setBets(quickBets)
      executeDrop(quickBets)
    }
  }, [bets, executeDrop, lastBets, lastBetsTotal, selectedChip, totalStaked])

  useGameSpacebar(handleDropAction, !busy)

  const currentTotal = dice[0] + dice[1] + dice[2]

  const renderChipBadge = (amount: number) => {
    if (amount <= 0) return null
    const denom = chipDenominationForAmount(amount)
    return (
      <div className="pointer-events-none">
        <ChipStack
          value={denom}
          count={Math.min(3, Math.max(1, Math.ceil(amount / denom)))}
          size="sm"
          label={formatCompactGc(amount, false)}
        />
      </div>
    )
  }

  return (
    <GameWorkspace game={GAME_SLUG} hideBetDock activeRound={busy} results={results}>
      {/* Obsidian & Electric Cyan/Gold Live Studio Arena */}
      <div
        className="relative mx-auto w-full max-w-[1180px] overflow-x-clip rounded-2xl border border-cyan-400/30 p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.8)] sm:p-4"
        style={{
          backgroundImage: `
            radial-gradient(ellipse at 50% 0%, rgba(56, 189, 248, 0.22), transparent 54%),
            radial-gradient(ellipse at 85% 92%, rgba(251, 191, 36, 0.14), transparent 50%),
            linear-gradient(180deg, #0b101d 0%, #07131a 52%, #050a12 100%)
          `,
        }}
      >
        {/* Top Studio Telemetry Header */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-black/55 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-cyan-400/50 bg-cyan-500/15 text-cyan-300">
              <Zap className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-xs font-black uppercase tracking-[0.16em] text-cyan-200 sm:text-sm">
                  Lightning Dice
                </h2>
                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-300 ring-1 ring-amber-400/40">
                  Up to 1,000×
                </span>
              </div>
              <p className="text-[10px] font-semibold text-slate-400">
                1–4 Lightning Multipliers (50×–1,000×) Strike Before Every Drop
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
            <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-slate-200">
              Balance:{' '}
              <strong className="text-[#fde68a]">{formatCompactGc(balance)}</strong>
            </span>
            <span
              className="hidden items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black sm:inline-flex"
              style={{
                borderColor: `${oddsCfg.accentHex}45`,
                backgroundColor: `${oddsCfg.accentHex}15`,
                color: oddsCfg.accentHex,
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>

        {/* Live2D Studio Host: Nova (gameshow) */}
        <div className="mb-3">
          <Live2DTableHost
            hostId="gameshow"
            mood={hostMood}
            callout={hostCallout}
            compact
          />
        </div>

        {/* LIGHTNING TOWER STAGE + LIVE OUTCOME TELEMETRY */}
        <div className="relative mb-3 grid grid-cols-1 items-center gap-3 rounded-2xl border border-cyan-400/25 bg-black/45 p-3 lg:grid-cols-[minmax(0,1fr)_270px] sm:p-4">
          {/* Out-of-flow floating settlement banner (zero layout drift) */}
          <div className="pointer-events-none absolute inset-x-0 top-2.5 z-20 flex justify-center px-3">
            <AnimatePresence>
              {calloutBanner && !busy && (
                <motion.div
                  key={calloutBanner.headline}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className={`inline-flex flex-col items-center rounded-xl border px-3.5 py-1.5 text-center shadow-2xl backdrop-blur-md ${
                    calloutBanner.tone === 'lightning'
                      ? 'border-cyan-300 bg-slate-950/95 text-cyan-100 shadow-[0_0_28px_rgba(56,189,248,0.62)]'
                      : calloutBanner.tone === 'win'
                        ? 'border-emerald-300/80 bg-emerald-950/92 text-emerald-100 shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                        : 'border-rose-400/55 bg-rose-950/90 text-rose-100'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-wider">
                    {calloutBanner.headline}
                  </span>
                  <span className="text-[10px] font-bold opacity-90 tabular-nums">
                    {calloutBanner.subline}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Transparent Acrylic Lightning Tower Canvas */}
          <AcrylicLightningTowerCanvas
            phase={phase}
            dice={dice}
            lightningMultipliers={lightningMultipliers}
            roundSeq={roundSeq}
            turbo={storeTurbo}
            reducedMotion={reducedMotion}
          />

          {/* Right Tower Readout Pod (fixed height slots to prevent layout shift) */}
          <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-white/10 bg-gradient-to-b from-slate-900/90 to-black/85 p-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">
                Tower Telemetry
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                  phase === 'lightning'
                    ? 'bg-cyan-400/25 text-cyan-200'
                    : phase === 'tumbling'
                      ? 'bg-amber-400/20 text-amber-200'
                      : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {phase === 'lightning'
                  ? '⚡ CHARGING'
                  : phase === 'tumbling'
                    ? 'DROPPING'
                    : phase === 'settled'
                      ? 'SETTLED'
                      : 'READY'}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/45 px-3 py-2.5">
              <div>
                <p className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                  3d6 Total
                </p>
                <p className="font-mono text-3xl font-black leading-none text-white tabular-nums">
                  {busy ? '…' : currentTotal}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                  Dice Faces
                </p>
                <p className="font-mono text-sm font-black text-cyan-200 tabular-nums">
                  {busy ? '? · ? · ?' : `${dice[0]} + ${dice[1]} + ${dice[2]}`}
                </p>
              </div>
            </div>

            {/* Active Lightning Strikes Readout (fixed min-height prevents CLS) */}
            <div className="min-h-[82px] rounded-xl border border-amber-400/25 bg-amber-500/[0.06] p-2.5">
              <div className="mb-1.5 flex items-center gap-1 text-[9.5px] font-black uppercase tracking-wider text-amber-300">
                <Flame className="h-3 w-3 text-amber-400" />
                <span>Active Lightning Multipliers</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.keys(lightningMultipliers).length === 0 ? (
                  <span className="text-[10.5px] font-medium text-slate-400">
                    1–4 totals strike up to 1,000× when you drop.
                  </span>
                ) : (
                  Object.entries(lightningMultipliers)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([tot, mult]) => (
                      <span
                        key={`pod-bolt-${tot}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300/60 bg-amber-400/20 px-2 py-0.5 font-mono text-[11px] font-black text-amber-100 tabular-nums"
                      >
                        <Zap className="h-2.5 w-2.5 text-cyan-300" />
                        <span>#{tot}</span>
                        <span className="text-cyan-200">{displayMult(mult)}×</span>
                      </span>
                    ))
                )}
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <span className="text-slate-400">Grid Stake</span>
              <span className="text-emerald-300">{formatCredits(totalStaked)}</span>
            </div>
          </div>
        </div>

        {/* INTERACTIVE NEON BETTING GRID (TOTALS 3–18 + QUICK SIDE BETS) */}
        <div className="mb-3 space-y-3 rounded-2xl border border-cyan-400/25 bg-[radial-gradient(ellipse_at_50%_15%,rgba(12,68,54,0.42),rgba(5,16,22,0.96)_72%)] p-2.5 shadow-[inset_0_4px_24px_rgba(0,0,0,0.65)] sm:p-4">
          {/* Totals 3..18 Grid */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
              <span className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-200">
                Exact Totals (3 – 18) · Lightning Overrides Base Payout
              </span>
              <span className="hidden text-[9.5px] font-semibold text-slate-400 sm:inline">
                Right-click any tile to clear
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8 sm:gap-2">
              {LIGHTNING_DICE_TOTALS.map((num) => {
                const spotId = `total-${num}` as LightningDiceTotalSpotId
                const staked = bets[spotId]
                const baseMult = LIGHTNING_DICE_BASE_PAYOUTS[num]
                const struckMult = lightningMultipliers[num]
                const isStruck = typeof struckMult === 'number' && struckMult > 0
                const shownMult = displayMult(isStruck ? struckMult : baseMult)
                const isWin = winningSpots.has(spotId)
                const isResultTotal = phase === 'settled' && currentTotal === num

                return (
                  <button
                    key={spotId}
                    type="button"
                    data-testid={`lightning-total-${num}`}
                    disabled={busy}
                    onClick={() => addChipToSpot(spotId)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      clearSpot(spotId)
                    }}
                    className={`relative flex min-h-[78px] flex-col items-center justify-between rounded-xl border-2 px-1.5 py-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                      isWin
                        ? 'border-emerald-300 bg-emerald-500/30 shadow-[0_0_24px_rgba(16,185,129,0.58)]'
                        : isStruck
                          ? 'border-cyan-300 bg-gradient-to-b from-cyan-950/90 via-indigo-950/85 to-amber-950/60 shadow-[0_0_22px_rgba(56,189,248,0.48)]'
                          : isResultTotal
                            ? 'border-amber-300 bg-amber-500/20'
                            : staked > 0
                              ? 'border-amber-300/85 bg-[#0e392d]/95'
                              : 'border-white/15 bg-[#071923]/90 hover:border-cyan-300/75'
                    }`}
                  >
                    {isStruck && (
                      <span className="absolute -top-2 right-1 inline-flex items-center gap-0.5 rounded-full border border-cyan-200 bg-gradient-to-r from-cyan-400 to-amber-300 px-1.5 py-0.5 text-[8px] font-black text-slate-950 shadow">
                        <Zap className="h-2.5 w-2.5 fill-current" />
                        {shownMult}×
                      </span>
                    )}

                    <span className="text-lg font-black leading-none text-white tabular-nums">
                      {num}
                    </span>

                    <div className="my-0.5 flex min-h-[28px] items-center justify-center">
                      {staked > 0 ? (
                        renderChipBadge(staked)
                      ) : (
                        <span
                          className={`font-mono text-[10.5px] font-black tabular-nums ${
                            isStruck ? 'text-amber-300' : 'text-cyan-200/90'
                          }`}
                        >
                          {shownMult}×
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Quick Side Bets Row: Low 3-10 | High 11-18 | Any Double | Any Triple */}
          <div>
            <p className="mb-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-[#fde68a]">
              Quick Side Bets
            </p>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-2">
              {SIDE_BETS.map((sb) => {
                const staked = bets[sb.id]
                const isWin = winningSpots.has(sb.id)
                const mult = displayMult(sb.mult)
                return (
                  <button
                    key={sb.id}
                    type="button"
                    data-testid={`lightning-side-${sb.id}`}
                    disabled={busy}
                    onClick={() => addChipToSpot(sb.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      clearSpot(sb.id)
                    }}
                    className={`flex min-h-[72px] flex-col items-center justify-between rounded-xl border-2 px-2.5 py-2 text-center transition active:scale-[0.97] disabled:cursor-not-allowed ${
                      isWin
                        ? 'border-emerald-300 bg-emerald-500/30 shadow-[0_0_22px_rgba(16,185,129,0.5)]'
                        : staked > 0
                          ? 'border-[#fde047] bg-[#0e3f30]/95'
                          : 'border-emerald-400/30 bg-black/45 hover:border-amber-300/75'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                      <span className="text-emerald-100">{sb.label}</span>
                      <span className="rounded bg-black/55 px-1.5 py-0.5 font-mono text-[#fde68a] tabular-nums">
                        {mult}×
                      </span>
                    </div>
                    <div className="my-0.5 flex min-h-[28px] items-center justify-center">
                      {staked > 0 ? (
                        renderChipBadge(staked)
                      ) : (
                        <span className="text-[10px] font-semibold text-slate-400">
                          {sb.subtitle}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Desktop Chip Rack & Drop CTA (hidden on < md) */}
          <div className="hidden flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 md:flex">
            <div className="flex items-center gap-1.5" role="group" aria-label="Select chip value">
              <span className="mr-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
                Chip
              </span>
              {QUICK_CHIPS.map((chip) => {
                const active = selectedChip === chip.amount
                return (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      triggerHaptic('tap')
                      playSound('chip')
                      setSelectedChip(chip.amount)
                    }}
                    className={`h-9 min-w-[46px] rounded-xl border px-2.5 text-xs font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                      active
                        ? 'border-cyan-300 bg-cyan-400/20 text-cyan-100 shadow-[0_0_14px_rgba(56,189,248,0.35)]'
                        : 'border-white/12 bg-black/45 text-slate-200 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || totalStaked < 1}
                onClick={handleClear}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
              <button
                type="button"
                disabled={busy || !lastBets || lastBetsTotal < 1}
                onClick={handleRebet}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Rebet
              </button>
              <button
                type="button"
                disabled={busy || totalStaked < 1}
                onClick={handleDouble}
                className="inline-flex h-10 items-center rounded-xl border border-white/12 bg-black/45 px-3 text-xs font-black text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                2×
              </button>
              <button
                type="button"
                data-testid="lightning-drop-btn"
                disabled={busy}
                onClick={handleDropAction}
                className="gampo-cta-primary inline-flex h-11 min-w-[204px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
              >
                <Zap className="h-4 w-4" />
                <span>
                  {phase === 'lightning'
                    ? 'Lightning Striking…'
                    : phase === 'tumbling'
                      ? 'Dice Dropping…'
                      : totalStaked >= 1
                        ? `DROP DICE · ${formatCompactGc(totalStaked)}`
                        : `DROP DICE (+${selectedChip} Low)`}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* ROLL HISTORY FEED */}
        <div className="rounded-xl border border-cyan-400/20 bg-black/50 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-cyan-200">
              <Sparkles className="h-3 w-3 text-amber-300" />
              Lightning Tower Feed ({history.length})
            </span>
            <span className="text-[10px] font-semibold text-slate-400">
              Spacebar drops the dice
            </span>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {history.length === 0 ? (
              <span className="text-[11px] font-medium text-slate-400">
                Drop the 3 dice down the acrylic tower to record live totals and lightning strikes.
              </span>
            ) : (
              history.slice(0, 30).map((item, idx) => (
                <span
                  key={item.id}
                  title={`#${item.roundNumber}: [${item.dice.join('+')}=${item.total}] · ${item.appliedHitMult}×`}
                  className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 font-mono text-[11px] font-black tabular-nums ${
                    item.lightningHit
                      ? 'border-cyan-300 bg-cyan-500/25 text-cyan-100 shadow-[0_0_10px_rgba(56,189,248,0.4)]'
                      : item.total <= 10
                        ? 'border-emerald-400/40 bg-emerald-950/70 text-emerald-100'
                        : 'border-amber-400/40 bg-amber-950/60 text-amber-100'
                  } ${idx === 0 ? 'ring-2 ring-white/75' : ''}`}
                >
                  {item.lightningHit && <Zap className="h-2.5 w-2.5 text-amber-300" />}
                  <span>{item.total}</span>
                  <span className="text-[9px] opacity-75">
                    {item.lightningHit ? `${item.appliedHitMult}×` : `(${item.dice.join('-')})`}
                  </span>
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB DOCK */}
      <div
        data-mobile-thumb-bar="lightning-dice-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        {/* Row 1: Chip Pills (10 | 50 | 250 | 1K | 5K) */}
        <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick chip values">
          {QUICK_CHIPS.map((chip) => {
            const active = selectedChip === chip.amount
            return (
              <button
                key={`ld-m-chip-${chip.label}`}
                type="button"
                disabled={busy}
                onClick={() => {
                  triggerHaptic('tap')
                  playSound('chip')
                  setSelectedChip(chip.amount)
                }}
                className={`h-7 rounded-lg border text-[10px] font-black tabular-nums transition active:scale-95 disabled:opacity-40 ${
                  active
                    ? 'border-cyan-300 bg-cyan-400/20 text-cyan-100'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                }`}
              >
                {chip.label}
              </button>
            )
          })}
        </div>

        {/* Row 2: Quick Low | High | Clear | Rebet */}
        <div className="grid grid-cols-4 gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => addChipToSpot('low')}
            className="flex min-h-[36px] items-center justify-center rounded-xl border border-emerald-400/45 bg-emerald-950/75 px-1.5 text-[10px] font-black text-emerald-100 active:scale-[0.97] disabled:opacity-40"
          >
            Low
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => addChipToSpot('high')}
            className="flex min-h-[36px] items-center justify-center rounded-xl border border-amber-400/45 bg-amber-950/70 px-1.5 text-[10px] font-black text-amber-100 active:scale-[0.97] disabled:opacity-40"
          >
            High
          </button>
          <button
            type="button"
            disabled={busy || !lastBets || lastBetsTotal < 1}
            onClick={handleRebet}
            className="flex min-h-[36px] items-center justify-center gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 text-[10px] font-black text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Rebet</span>
          </button>
          <button
            type="button"
            disabled={busy || totalStaked < 1}
            onClick={handleClear}
            className="flex min-h-[36px] items-center justify-center gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 text-[10px] font-black text-[var(--text-secondary)] active:scale-[0.97] disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span>Clear</span>
          </button>
        </div>

        {/* Row 3: DROP DICE CTA */}
        <button
          type="button"
          disabled={busy}
          onClick={handleDropAction}
          className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Dices className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {phase === 'lightning'
              ? 'Lightning Striking…'
              : phase === 'tumbling'
                ? 'Dice Tumbling…'
                : totalStaked >= 1
                  ? `DROP DICE · ${formatCompactGc(totalStaked)}`
                  : `DROP DICE (+${selectedChip} Low)`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="lightning-dice"
        gameTitle="Lightning Dice"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default LightningDiceGame
