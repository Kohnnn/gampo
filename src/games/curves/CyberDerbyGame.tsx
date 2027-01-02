import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Camera,
  Crown,
  Flag,
  Flame,
  Gauge,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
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
import { nextFloat, nextRoll, shuffle } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { useWalletStore, walletStore } from '../../core/walletStore'

const GAME_SLUG = 'derby-live' as GameSlug
const BASE_RTP_PCT = 96.0
const MAX_EXACTA_ODDS = 120

export type DerbySteedId =
  | 'neon-comet'
  | 'emerald-bolt'
  | 'obsidian-fury'
  | 'gold-sovereign'
  | 'prism-nova'
  | 'crimson-phantom'

export type DerbyBetType = 'win' | 'place' | 'exacta'

export interface DerbySteedSpec {
  id: DerbySteedId
  lane: number
  name: string
  tag: string
  primaryHex: string
  secondaryHex: string
  glowRgba: string
}

export const CYBER_STEEDS: readonly DerbySteedSpec[] = [
  {
    id: 'neon-comet',
    lane: 1,
    name: 'Neon Comet',
    tag: 'COMET',
    primaryHex: '#22d3ee',
    secondaryHex: '#e0f2fe',
    glowRgba: 'rgba(34, 211, 238, 0.55)',
  },
  {
    id: 'emerald-bolt',
    lane: 2,
    name: 'Emerald Bolt',
    tag: 'BOLT',
    primaryHex: '#10b981',
    secondaryHex: '#d1fae5',
    glowRgba: 'rgba(16, 185, 129, 0.55)',
  },
  {
    id: 'obsidian-fury',
    lane: 3,
    name: 'Obsidian Fury',
    tag: 'FURY',
    primaryHex: '#a855f7',
    secondaryHex: '#f3e8ff',
    glowRgba: 'rgba(168, 85, 247, 0.55)',
  },
  {
    id: 'gold-sovereign',
    lane: 4,
    name: 'Gold Sovereign',
    tag: 'GOLD',
    primaryHex: '#facc15',
    secondaryHex: '#fef9c3',
    glowRgba: 'rgba(250, 204, 21, 0.55)',
  },
  {
    id: 'prism-nova',
    lane: 5,
    name: 'Prism Nova',
    tag: 'NOVA',
    primaryHex: '#f472b6',
    secondaryHex: '#fce7f3',
    glowRgba: 'rgba(244, 114, 182, 0.55)',
  },
  {
    id: 'crimson-phantom',
    lane: 6,
    name: 'Crimson Phantom',
    tag: 'PHANTOM',
    primaryHex: '#fb7185',
    secondaryHex: '#ffe4e6',
    glowRgba: 'rgba(251, 113, 133, 0.55)',
  },
] as const

export interface DerbyRunner extends DerbySteedSpec {
  winProb: number
  placeProb: number
  winOdds: number
  placeOdds: number
  formRating: number // 1..5 stars
  staminaRating: number // 70..99
}

export interface DerbySurgeEvent {
  runnerId: DerbySteedId
  startProgress: number
  endProgress: number
  intensity: number
}

export interface DerbyRaceOutcome {
  finishOrder: DerbySteedId[]
  finishTimesMs: Record<DerbySteedId, number>
  winnerId: DerbySteedId
  runnerUpId: DerbySteedId
  thirdId: DerbySteedId
  marginMs: number
  photoFinish: boolean
  surgeEvents: DerbySurgeEvent[]
  midRaceCurves: Record<DerbySteedId, [number, number, number]>
}

export interface DerbyTicketInput {
  betType: DerbyBetType
  firstId: DerbySteedId
  secondId?: DerbySteedId
  stake: number
}

export interface DerbyTicketSettlement {
  betType: DerbyBetType
  firstId: DerbySteedId
  secondId?: DerbySteedId
  stake: number
  won: boolean
  baseMultiplier: number
  appliedMultiplier: number
  payout: number
  net: number
}

// Calibrated probability tiers spanning ~2.2× favorite to ~18.5× longshot at 96.0% RTP
const BASE_PROB_TIERS = [0.428, 0.236, 0.141, 0.091, 0.052, 0.052] as const

/**
 * Computes exact Plackett-Luce Exacta multiplier for 1st -> 2nd exact order, capped at 120×.
 */
export function computeExactaOdds(
  first: Pick<DerbyRunner, 'id' | 'winProb'>,
  second: Pick<DerbyRunner, 'id' | 'winProb'>,
  targetRtpPct = BASE_RTP_PCT,
): number {
  if (first.id === second.id) return 0
  const rtp = Math.max(0.85, Math.min(0.995, targetRtpPct / 100))
  const pExacta = first.winProb * (second.winProb / Math.max(1e-6, 1 - first.winProb))
  if (pExacta <= 0) return MAX_EXACTA_ODDS
  return Math.min(MAX_EXACTA_ODDS, Math.max(2.0, round2(rtp / pExacta)))
}

/**
 * Generates a fresh 6-steed Cyber Derby lineup with dynamic calibrated odds (2.2×–18.5×)
 * targeting strict 96.0% RTP across Win, Place (Top 2), and Exacta markets via rng.ts.
 */
export function generateDerbyLineup(
  scope = 'derby-live:lineup',
  targetRtpPct = BASE_RTP_PCT,
): DerbyRunner[] {
  const rtp = Math.max(0.85, Math.min(0.995, targetRtpPct / 100))

  // Apply gentle RNG variation to tier weights, keep within 2.2×..18.5× bounds, and normalize
  const jittered = BASE_PROB_TIERS.map((base, idx) => {
    const jitter = 0.94 + nextFloat(`${scope}:tier:${idx}`) * 0.12
    return base * jitter
  })
  const rawSum = jittered.reduce((a, b) => a + b, 0)
  const normalized = jittered.map((w) => w / rawSum)

  // Clamp extreme bounds so favorite >= 2.20× and longshot <= 18.50×, then re-normalize
  const maxP = rtp / 2.2
  const minP = rtp / 18.5
  const clamped = normalized.map((p) => Math.min(maxP, Math.max(minP, p)))
  const clampedSum = clamped.reduce((a, b) => a + b, 0)
  const finalProbs = clamped.map((p) => p / clampedSum)

  // Shuffle tier assignments across the 6 steeds using rng.ts
  const shuffledProbs = shuffle(`${scope}:assign`, finalProbs)

  return CYBER_STEEDS.map((steed, idx) => {
    const winProb = shuffledProbs[idx]
    // Exact Plackett-Luce Top-2 probability: P(1st=i) + sum_{k!=i} P(1st=k) * P(2nd=i | 1st=k)
    let placeProb = winProb
    for (let k = 0; k < shuffledProbs.length; k += 1) {
      if (k === idx) continue
      const pk = shuffledProbs[k]
      placeProb += pk * (winProb / Math.max(1e-6, 1 - pk))
    }
    placeProb = Math.min(0.96, Math.max(winProb, placeProb))

    const winOdds = Math.min(18.5, Math.max(2.2, round2(rtp / winProb)))
    const placeOdds = Math.max(1.12, round2(rtp / placeProb))
    const formRating =
      winProb >= 0.34 ? 5 : winProb >= 0.2 ? 4 : winProb >= 0.12 ? 3 : winProb >= 0.075 ? 2 : 1
    const staminaRating = Math.min(
      99,
      Math.max(72, Math.round(74 + winProb * 52 + nextFloat(`${scope}:stam:${idx}`) * 8)),
    )

    return {
      ...steed,
      winProb,
      placeProb,
      winOdds,
      placeOdds,
      formRating,
      staminaRating,
    }
  })
}

/**
 * Samples a Plackett-Luce race finish order via rng.ts and synthesizes realistic race timing,
 * stamina surges, mid-race overtake splines, and photo-finish freeze metadata.
 */
export function simulateDerbyRaceOutcome(
  lineup: readonly DerbyRunner[],
  scope = 'derby-live:race',
): DerbyRaceOutcome {
  const remaining = [...lineup]
  const finishOrder: DerbySteedId[] = []

  // Sequential Plackett-Luce weighted draw (guarantees exact winProb, placeProb & exactaProb!)
  for (let pos = 0; pos < lineup.length; pos += 1) {
    if (remaining.length === 1) {
      finishOrder.push(remaining.pop()!.id)
      break
    }
    const totalWeight = remaining.reduce((sum, r) => sum + r.winProb, 0)
    const u = nextFloat(`${scope}:pl:${pos}`) * totalWeight
    let acc = 0
    let chosenIdx = remaining.length - 1
    for (let i = 0; i < remaining.length; i += 1) {
      acc += remaining[i].winProb
      if (u <= acc) {
        chosenIdx = i
        break
      }
    }
    const [picked] = remaining.splice(chosenIdx, 1)
    finishOrder.push(picked.id)
  }

  // Derive visual race timing, mid-race overtake splines & stamina surges from one fair digest
  const visualSeed = nextRoll(`${scope}:visual`).digest ?? '0123456789abcdef'.repeat(4)
  const hexByte = (slot: number): number => {
    const off = (slot * 2) % Math.max(2, visualSeed.length - 1)
    const parsed = Number.parseInt(visualSeed.slice(off, off + 2), 16)
    return Number.isFinite(parsed) ? parsed / 255 : 0.5
  }

  // Synthesize dramatic race finish times & photo-finish margin
  const baseWinnerTimeMs = 7400 + Math.round(hexByte(0) * 450)
  const isCloseFinish = hexByte(1) < 0.42
  const firstGapMs = isCloseFinish
    ? 18 + Math.round(hexByte(2) * 62) // 18ms..80ms nose-to-nose photo finish!
    : 95 + Math.round(hexByte(2) * 220)

  const finishTimesMs = {} as Record<DerbySteedId, number>
  let runningTime = baseWinnerTimeMs
  finishOrder.forEach((id, rankIdx) => {
    if (rankIdx === 0) {
      finishTimesMs[id] = runningTime
    } else if (rankIdx === 1) {
      runningTime += firstGapMs
      finishTimesMs[id] = runningTime
    } else {
      runningTime += 65 + Math.round(hexByte(2 + rankIdx) * 210)
      finishTimesMs[id] = runningTime
    }
  })

  // Generate mid-race overtake curves & stamina surges for vivid 60fps canvas drama
  const midRaceCurves = {} as Record<DerbySteedId, [number, number, number]>
  const surgeEvents: DerbySurgeEvent[] = []
  finishOrder.forEach((id, rankIdx) => {
    const baseSlot = 8 + rankIdx * 4
    const earlyBias = (hexByte(baseSlot) - 0.5) * 0.14
    const midBias = (hexByte(baseSlot + 1) - 0.5) * 0.16
    const lateKick =
      rankIdx === 0
        ? 0.04 + hexByte(baseSlot + 2) * 0.05
        : (hexByte(baseSlot + 2) - 0.5) * 0.08
    midRaceCurves[id] = [earlyBias, midBias, lateKick]

    // Top 3 runners + 1 wildcard get visible plasma stamina surge boosts during the stretch
    if (rankIdx <= 2 || hexByte(baseSlot + 3) < 0.45) {
      const startProgress = 0.48 + hexByte(baseSlot + 3) * 0.28
      const endProgress = Math.min(0.95, startProgress + 0.15 + hexByte(baseSlot + 1) * 0.08)
      surgeEvents.push({
        runnerId: id,
        startProgress,
        endProgress,
        intensity: rankIdx === 0 ? 1 : 0.75,
      })
    }
  })

  return {
    finishOrder,
    finishTimesMs,
    winnerId: finishOrder[0],
    runnerUpId: finishOrder[1],
    thirdId: finishOrder[2],
    marginMs: firstGapMs,
    photoFinish: firstGapMs <= 85,
    surgeEvents,
    midRaceCurves,
  }
}

/**
 * Settles a Win, Place (Top 2), or Exacta (1st + 2nd exact order) Cyber Derby ticket.
 */
export function evaluateDerbyTicket(
  ticket: DerbyTicketInput,
  lineup: readonly DerbyRunner[],
  outcome: DerbyRaceOutcome,
  oddsMode: OddsMode = 'strict',
): DerbyTicketSettlement {
  const stake = Math.max(0, round2(ticket.stake))
  const firstRunner = lineup.find((r) => r.id === ticket.firstId)
  const secondRunner = ticket.secondId ? lineup.find((r) => r.id === ticket.secondId) : undefined

  let won = false
  let baseMultiplier = 0

  if (ticket.betType === 'win' && firstRunner) {
    baseMultiplier = firstRunner.winOdds
    won = outcome.finishOrder[0] === ticket.firstId
  } else if (ticket.betType === 'place' && firstRunner) {
    baseMultiplier = firstRunner.placeOdds
    won = outcome.finishOrder[0] === ticket.firstId || outcome.finishOrder[1] === ticket.firstId
  } else if (ticket.betType === 'exacta' && firstRunner && secondRunner && firstRunner.id !== secondRunner.id) {
    baseMultiplier = computeExactaOdds(firstRunner, secondRunner, BASE_RTP_PCT)
    won = outcome.finishOrder[0] === ticket.firstId && outcome.finishOrder[1] === ticket.secondId
  }

  const appliedMultiplier = won
    ? oddsPayoutMultiplier(baseMultiplier, BASE_RTP_PCT / 100, oddsMode)
    : 0
  const payout = won ? round2(stake * appliedMultiplier) : 0

  return {
    betType: ticket.betType,
    firstId: ticket.firstId,
    secondId: ticket.secondId,
    stake,
    won,
    baseMultiplier,
    appliedMultiplier,
    payout,
    net: round2(payout - stake),
  }
}

// ---------------------------------------------------------------------------
// High-DPI 60fps Canvas Broadcast Cyber-Turf Stadium & Sculpted Cyber-Steeds
// ---------------------------------------------------------------------------

const STADIUM_BACKDROP_SRC = '/assets/games/covers/derby-live.webp'

let cachedStadiumBackdrop: HTMLImageElement | null = null
let stadiumBackdropLoaded = false
const stadiumBackdropCallbacks = new Set<() => void>()

function getStadiumBackdrop(onReady?: () => void): HTMLImageElement | null {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return null
  if (onReady && !stadiumBackdropLoaded) {
    stadiumBackdropCallbacks.add(onReady)
  }
  if (!cachedStadiumBackdrop) {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      stadiumBackdropLoaded = img.naturalWidth > 0 && img.naturalHeight > 0
      stadiumBackdropCallbacks.forEach((cb) => cb())
      stadiumBackdropCallbacks.clear()
    }
    img.src = STADIUM_BACKDROP_SRC
    cachedStadiumBackdrop = img
  }
  return stadiumBackdropLoaded ? cachedStadiumBackdrop : null
}

function unsubscribeStadiumBackdrop(cb: () => void): void {
  stadiumBackdropCallbacks.delete(cb)
}

interface TurfSpark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  color: string
  size: number
  streak: boolean
}

interface StadiumCrowdNode {
  xNorm: number
  tier: number
  phase: number
  accent: string
  radius: number
}

// Pure deterministic stadium crowd bokeh & light-pod layout (zero non-deterministic calls)
const STADIUM_CROWD_NODES: readonly StadiumCrowdNode[] = Array.from({ length: 48 }, (_, idx) => {
  const h1 = Math.abs(Math.sin(idx * 19.7 + 1.3) * 43758.5453) % 1
  const h2 = Math.abs(Math.cos(idx * 37.1 + 2.9) * 19283.1234) % 1
  const palette = ['#38bdf8', '#c084fc', '#f472b6', '#34d399', '#fde047', '#e0f2fe']
  return {
    xNorm: (idx + 0.3 + h1 * 0.45) / 48,
    tier: idx % 3,
    phase: h2 * Math.PI * 2,
    accent: palette[idx % palette.length],
    radius: 1.0 + (idx % 3) * 0.45,
  }
})

const LED_RIBBON_CALLOUTS = [
  'CYBER DERBY LIVE',
  'NEON TURF ARENA',
  'PHOTO FINISH LASER',
  'EXACTA UP TO 120×',
] as const

/**
 * Evaluates normalized track progress [0..1.04] at elapsedMs for a runner so that every runner
 * crosses 1.00 at its exact RNG-determined `finishTimesMs[runner.id]` with dramatic lead changes.
 */
function runnerProgressAtTime(
  elapsedMs: number,
  finishMs: number,
  curve: readonly [number, number, number],
  surge: DerbySurgeEvent | undefined,
): { progress: number; surging: boolean } {
  if (elapsedMs <= 0) return { progress: 0, surging: false }
  const u = Math.min(1.06, elapsedMs / Math.max(1, finishMs))
  const clampedU = Math.min(1, u)

  // Smooth zero-endpoint perturbation (vanishes at u=0 and u=1 so exact finish order is preserved!)
  const env1 = Math.sin(clampedU * Math.PI)
  const env2 = Math.sin(clampedU * Math.PI * 2)
  const env3 = Math.sin(clampedU * Math.PI * 3) * (1 - clampedU)
  const wave = curve[0] * env2 * 0.42 + curve[1] * env1 * 0.34 + curve[2] * env3 * 0.25

  // Slight acceleration curve out of starting gate
  const baseProg = clampedU < 1 ? Math.pow(clampedU, 0.96) + wave : 1 + (u - 1) * 0.72
  const surging = Boolean(
    surge && baseProg >= surge.startProgress && baseProg <= surge.endProgress && clampedU < 0.99,
  )

  return {
    progress: Math.max(0, Math.min(1.06, baseProg)),
    surging,
  }
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5))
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

function drawTaperedSegment(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  w1: number,
  w2: number,
  fillStyle: string | CanvasGradient,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len

  ctx.fillStyle = fillStyle
  ctx.beginPath()
  ctx.moveTo(x1 + nx * w1, y1 + ny * w1)
  ctx.lineTo(x2 + nx * w2, y2 + ny * w2)
  ctx.lineTo(x2 - nx * w2, y2 - ny * w2)
  ctx.lineTo(x1 - nx * w1, y1 - ny * w1)
  ctx.closePath()
  ctx.fill()
}

function paintArticulatedLeg(
  ctx: CanvasRenderingContext2D,
  hipX: number,
  hipY: number,
  phase: number,
  isFront: boolean,
  isNear: boolean,
  runner: DerbyRunner,
  surging: boolean,
) {
  const swing = Math.sin(phase) * (isFront ? 0.76 : 0.72)
  const lift = Math.max(0, Math.cos(phase))
  const upperLen = isFront ? 8.2 : 8.6
  const lowerLen = isFront ? 7.8 : 8.0

  const upperAngle = swing + (isFront ? 0.14 : -0.18)
  const kneeX = hipX + Math.sin(upperAngle) * upperLen
  const kneeY = hipY + Math.cos(upperAngle) * upperLen - lift * 1.1

  const kneeBend = isFront ? -0.58 - lift * 0.45 : -0.35 + lift * 0.32
  const lowerAngle = upperAngle + kneeBend
  const hoofX = kneeX + Math.sin(lowerAngle) * lowerLen
  const hoofY = kneeY + Math.cos(lowerAngle) * lowerLen

  // Upper muscular metallic limb
  const upperGrad = ctx.createLinearGradient(hipX, hipY, kneeX, kneeY)
  if (isNear) {
    upperGrad.addColorStop(0, '#334155')
    upperGrad.addColorStop(0.55, '#94a3b8')
    upperGrad.addColorStop(1, '#1e293b')
  } else {
    upperGrad.addColorStop(0, '#0f172a')
    upperGrad.addColorStop(0.55, '#475569')
    upperGrad.addColorStop(1, '#0f172a')
  }
  drawTaperedSegment(
    ctx,
    hipX,
    hipY,
    kneeX,
    kneeY,
    isNear ? 2.45 : 2.05,
    isNear ? 1.45 : 1.2,
    upperGrad,
  )

  // Lower armored shin/cannon
  const lowerGrad = ctx.createLinearGradient(kneeX, kneeY, hoofX, hoofY)
  if (isNear) {
    lowerGrad.addColorStop(0, '#cbd5e1')
    lowerGrad.addColorStop(1, '#475569')
  } else {
    lowerGrad.addColorStop(0, '#64748b')
    lowerGrad.addColorStop(1, '#1e293b')
  }
  drawTaperedSegment(
    ctx,
    kneeX,
    kneeY,
    hoofX,
    hoofY,
    isNear ? 1.35 : 1.1,
    isNear ? 0.95 : 0.8,
    lowerGrad,
  )

  // Glowing neon knee/hock joint ring
  ctx.save()
  ctx.globalAlpha = isNear ? 0.95 : 0.62
  ctx.fillStyle = runner.primaryHex
  ctx.beginPath()
  ctx.arc(kneeX, kneeY, isNear ? 1.75 : 1.35, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(kneeX, kneeY, isNear ? 0.72 : 0.5, 0, Math.PI * 2)
  ctx.fill()

  // High-energy neon hoof thruster cap
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.ellipse(hoofX + 0.6, hoofY + 0.3, isNear ? 2.1 : 1.7, 1.35, lowerAngle * 0.25, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = surging ? '#ffffff' : runner.primaryHex
  ctx.beginPath()
  ctx.arc(hoofX, hoofY + 0.6, isNear ? (surging ? 1.85 : 1.45) : 1.1, 0, Math.PI * 2)
  ctx.fill()

  // Subtle thruster jet trail off near hooves at gallop push-off
  if (isNear && Math.sin(phase) < -0.15) {
    const thrustLen = surging ? 7.5 : 4.2
    const thrustGrad = ctx.createLinearGradient(hoofX, hoofY, hoofX - thrustLen, hoofY + 1.5)
    thrustGrad.addColorStop(0, surging ? '#ffffff' : runner.secondaryHex)
    thrustGrad.addColorStop(0.5, runner.primaryHex)
    thrustGrad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.strokeStyle = thrustGrad
    ctx.lineWidth = surging ? 2.0 : 1.35
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(hoofX - 0.5, hoofY + 0.4)
    ctx.lineTo(hoofX - thrustLen, hoofY + 1.5)
    ctx.stroke()
  }
  ctx.restore()
}

function traceSculptedHorseBody(ctx: CanvasRenderingContext2D) {
  ctx.beginPath()
  // Hindquarter croup & upper back
  ctx.moveTo(-17.8, -3.5)
  ctx.bezierCurveTo(-16.5, -10.0, -9.2, -11.0, -1.5, -9.2)
  // Muscular withers & arched stallion neck crest
  ctx.bezierCurveTo(4.2, -8.2, 8.8, -10.5, 13.8, -16.8)
  ctx.quadraticCurveTo(17.2, -19.8, 21.0, -17.6)
  // Angular armored cyber-head brow -> muzzle -> jaw
  ctx.lineTo(27.8, -12.8)
  ctx.lineTo(26.6, -9.2)
  ctx.lineTo(22.6, -8.6)
  ctx.lineTo(17.5, -6.4)
  // Deep muscular armored chest & brisket
  ctx.bezierCurveTo(16.6, -1.4, 15.2, 3.2, 10.6, 4.6)
  // Athletic tucked belly & flank
  ctx.bezierCurveTo(4.0, 6.2, -4.5, 6.0, -11.5, 4.6)
  // Rounded hind thigh back to croup
  ctx.bezierCurveTo(-16.2, 3.6, -19.0, 0.8, -17.8, -3.5)
  ctx.closePath()
}

function paintCyberSteed(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  runner: DerbyRunner,
  stridePhase: number,
  surging: boolean,
  isSelected: boolean,
  rankPos: number,
  scale: number,
  canvasWidth: number,
  reducedMotion: boolean,
  selectionTag: 'PICK' | '1ST' | '2ND' | null,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)

  const gallopBob = reducedMotion ? 0 : Math.sin(stridePhase * 2) * 0.9
  ctx.translate(0, gallopBob)

  // 1. Ground contact shadow + vibrant cyber-turf neon underglow
  ctx.fillStyle = 'rgba(2, 6, 23, 0.56)'
  ctx.beginPath()
  ctx.ellipse(1, 16.2 - gallopBob, 21, 3.6, 0, 0, Math.PI * 2)
  ctx.fill()

  const glowRad = surging ? 34 : isSelected ? 27 : 22
  const glowGrad = ctx.createRadialGradient(-2, 15.2 - gallopBob, 2, -2, 15.2 - gallopBob, glowRad)
  glowGrad.addColorStop(0, surging ? '#ffffff88' : runner.glowRgba)
  glowGrad.addColorStop(0.45, runner.glowRgba)
  glowGrad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glowGrad
  ctx.beginPath()
  ctx.ellipse(-2, 15.2 - gallopBob, glowRad, 6.2, 0, 0, Math.PI * 2)
  ctx.fill()

  // 2. Stamina Surge afterimage ghosts & plasma speed streaks!
  if (surging) {
    if (!reducedMotion) {
      const ghostOffsets = [-11, -21]
      ghostOffsets.forEach((gx, idx) => {
        ctx.save()
        ctx.translate(gx, 0)
        ctx.globalAlpha = idx === 0 ? 0.28 : 0.13
        traceSculptedHorseBody(ctx)
        ctx.fillStyle = runner.primaryHex
        ctx.fill()
        ctx.strokeStyle = runner.secondaryHex
        ctx.lineWidth = 0.9
        ctx.stroke()
        ctx.restore()
      })
    }

    // Multi-layered plasma surge exhaust cone + horizontal velocity lines
    const flameLen = 28 + (reducedMotion ? 0 : Math.sin(stridePhase * 3.4) * 7)
    const flameGrad = ctx.createLinearGradient(-15, -2.5, -15 - flameLen, -2.5)
    flameGrad.addColorStop(0, '#ffffff')
    flameGrad.addColorStop(0.28, runner.secondaryHex)
    flameGrad.addColorStop(0.62, runner.primaryHex)
    flameGrad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = flameGrad
    ctx.beginPath()
    ctx.moveTo(-15, -8.5)
    ctx.lineTo(-15 - flameLen, -2.5)
    ctx.lineTo(-15, 3.8)
    ctx.closePath()
    ctx.fill()

    // Crisp horizontal speed lines
    ctx.strokeStyle = runner.secondaryHex
    ctx.lineWidth = 1.1
    ctx.globalAlpha = 0.72
    const streakYs = [-12, -5.5, 1.5, 7.5]
    streakYs.forEach((sy, sIdx) => {
      const len = 14 + (sIdx % 2) * 11
      const shift = reducedMotion ? 0 : ((stridePhase * 5 + sIdx * 7) % 10)
      ctx.beginPath()
      ctx.moveTo(-17 - shift, sy)
      ctx.lineTo(-17 - shift - len, sy)
      ctx.stroke()
    })
    ctx.globalAlpha = 1
  }

  // 3. Multi-layered flowing twin-ribbon holographic plasma tail
  const tailWaveA = reducedMotion ? 0 : Math.sin(stridePhase * 1.9) * 3.4
  const tailWaveB = reducedMotion ? 0 : Math.cos(stridePhase * 1.7 + 0.8) * 3.2
  const tailReach = surging ? 41 : 33

  // Outer energy ribbon
  ctx.lineCap = 'round'
  const tailGradOuter = ctx.createLinearGradient(-16, -4, -tailReach, -2)
  tailGradOuter.addColorStop(0, runner.secondaryHex)
  tailGradOuter.addColorStop(0.45, runner.primaryHex)
  tailGradOuter.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.strokeStyle = tailGradOuter
  ctx.lineWidth = surging ? 3.8 : 2.7
  ctx.beginPath()
  ctx.moveTo(-16.8, -4.2)
  ctx.bezierCurveTo(
    -23,
    -8.2 + tailWaveA * 0.7,
    -29,
    -1.0 - tailWaveA * 0.6,
    -tailReach,
    -3.2 + tailWaveA,
  )
  ctx.stroke()

  // Second lower luminous ribbon
  const tailGradInner = ctx.createLinearGradient(-16.5, -2.5, -tailReach + 4, 2)
  tailGradInner.addColorStop(0, '#ffffff')
  tailGradInner.addColorStop(0.4, runner.primaryHex)
  tailGradInner.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.strokeStyle = tailGradInner
  ctx.lineWidth = surging ? 2.1 : 1.5
  ctx.beginPath()
  ctx.moveTo(-16.5, -2.6)
  ctx.bezierCurveTo(
    -22.5,
    -2.2 + tailWaveB * 0.7,
    -28.5,
    3.0 - tailWaveB * 0.5,
    -tailReach + 3.5,
    1.2 + tailWaveB,
  )
  ctx.stroke()

  // 4. Far articulated muscular cyber-legs (drawn behind chassis for true 3D depth)
  paintArticulatedLeg(ctx, -12.6, 3.0, stridePhase, false, false, runner, surging)
  paintArticulatedLeg(ctx, 8.8, 2.6, stridePhase + Math.PI, true, false, runner, surging)

  // 5. Flowing holographic plasma mane along the arched stallion neck crest
  const maneLocks = 5
  for (let m = 0; m < maneLocks; m += 1) {
    const t = m / (maneLocks - 1)
    const mx = 18.2 - t * 9.8
    const my = -17.6 + t * 7.8
    const mWave = reducedMotion ? 0 : Math.sin(stridePhase * 2.2 + m * 0.9) * 1.9
    const mLen = (surging ? 10.5 : 7.4) + (m % 2) * 1.8

    const maneGrad = ctx.createLinearGradient(mx, my, mx - mLen, my + 1.2)
    maneGrad.addColorStop(0, '#ffffff')
    maneGrad.addColorStop(0.35, runner.primaryHex)
    maneGrad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.strokeStyle = maneGrad
    ctx.lineWidth = surging ? 2.2 : 1.65
    ctx.beginPath()
    ctx.moveTo(mx, my)
    ctx.quadraticCurveTo(mx - mLen * 0.55, my - 1.5 + mWave * 0.5, mx - mLen, my + 0.8 + mWave)
    ctx.stroke()
  }

  // 6. Sculpted dark-titanium & brushed-chrome biomechanical horse chassis
  const bodyGrad = ctx.createLinearGradient(-18, -16, 22, 7)
  bodyGrad.addColorStop(0, '#090f20')
  bodyGrad.addColorStop(0.28, '#1e293b')
  bodyGrad.addColorStop(0.54, '#475569')
  bodyGrad.addColorStop(0.76, '#1e293b')
  bodyGrad.addColorStop(1, '#0b1324')

  traceSculptedHorseBody(ctx)
  ctx.fillStyle = bodyGrad
  ctx.fill()

  // Brushed chrome rim bevel along topline & chest
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.42)'
  ctx.lineWidth = 0.85
  ctx.stroke()

  // Sculpted pectoral chest armor plate
  const chestGrad = ctx.createLinearGradient(6, -8, 16, 4)
  chestGrad.addColorStop(0, '#64748b')
  chestGrad.addColorStop(0.45, '#334155')
  chestGrad.addColorStop(1, '#0f172a')
  ctx.fillStyle = chestGrad
  ctx.beginPath()
  ctx.moveTo(7.0, -7.2)
  ctx.quadraticCurveTo(13.8, -5.8, 15.8, -0.5)
  ctx.quadraticCurveTo(14.0, 3.6, 8.8, 4.2)
  ctx.quadraticCurveTo(5.8, 0.5, 7.0, -7.2)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)'
  ctx.lineWidth = 0.65
  ctx.stroke()

  // Sculpted hindquarter armor shell
  const haunchGrad = ctx.createLinearGradient(-17, -9, -6, 4)
  haunchGrad.addColorStop(0, '#475569')
  haunchGrad.addColorStop(0.55, '#1e293b')
  haunchGrad.addColorStop(1, '#090f20')
  ctx.fillStyle = haunchGrad
  ctx.beginPath()
  ctx.moveTo(-16.8, -3.5)
  ctx.quadraticCurveTo(-13.8, -9.2, -6.5, -8.2)
  ctx.quadraticCurveTo(-5.6, -1.0, -9.5, 4.2)
  ctx.quadraticCurveTo(-15.8, 3.2, -16.8, -3.5)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)'
  ctx.lineWidth = 0.65
  ctx.stroke()

  // Glowing neon circuit dorsal spine vein
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = 1.35
  ctx.beginPath()
  ctx.moveTo(-16.2, -3.8)
  ctx.quadraticCurveTo(-4.0, -9.2, 8.8, -8.8)
  ctx.lineTo(16.6, -16.4)
  ctx.stroke()

  // Glowing neon reactor ribs along the flank (intensify during Stamina Surge!)
  for (let r = 0; r < 4; r += 1) {
    const rx = -3.4 + r * 3.1
    ctx.strokeStyle = surging ? '#ffffff' : runner.primaryHex
    ctx.lineWidth = surging ? 1.55 : 1.15
    ctx.beginPath()
    ctx.moveTo(rx + 0.9, -4.6)
    ctx.lineTo(rx - 0.8, 2.2)
    ctx.stroke()
  }

  // Twin pointed armored cyber-ears
  ctx.fillStyle = '#334155'
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = 0.7
  // Back ear
  ctx.beginPath()
  ctx.moveTo(16.8, -17.5)
  ctx.lineTo(18.5, -21.8)
  ctx.lineTo(19.6, -17.4)
  ctx.closePath()
  ctx.fill()
  // Front pointed ear
  ctx.beginPath()
  ctx.moveTo(18.6, -17.8)
  ctx.lineTo(21.2, -22.2)
  ctx.lineTo(21.4, -17.0)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Angular armored cyber-head cheek plate + piercing optical visor
  ctx.fillStyle = '#475569'
  ctx.beginPath()
  ctx.moveTo(18.8, -16.2)
  ctx.lineTo(26.8, -12.6)
  ctx.lineTo(25.2, -9.8)
  ctx.lineTo(18.5, -11.4)
  ctx.closePath()
  ctx.fill()

  // Piercing neon optical visor slit
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = 2.4
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(20.6, -14.8)
  ctx.lineTo(24.7, -13.1)
  ctx.stroke()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1.05
  ctx.beginPath()
  ctx.moveTo(21.1, -14.6)
  ctx.lineTo(24.4, -13.2)
  ctx.stroke()

  // 7. Near articulated muscular cyber-legs (foreground depth)
  paintArticulatedLeg(ctx, -8.8, 3.0, stridePhase + 1.15, false, true, runner, surging)
  paintArticulatedLeg(ctx, 12.2, 2.4, stridePhase + Math.PI + 1.1, true, true, runner, surging)

  // 8. Crisp illuminated saddlecloth lane badge
  ctx.fillStyle = runner.primaryHex
  traceRoundedRect(ctx, -7.2, -8.6, 11.4, 8.8, 2.0)
  ctx.fill()
  ctx.strokeStyle = runner.secondaryHex
  ctx.lineWidth = 0.8
  ctx.stroke()

  ctx.fillStyle = '#020617'
  traceRoundedRect(ctx, -5.6, -7.2, 8.2, 6.0, 1.2)
  ctx.fill()
  ctx.fillStyle = runner.secondaryHex
  ctx.font = '900 6.8px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(runner.lane), -1.5, -4.1)

  // 9. Sleek aerodynamic cyber-jockey in luminous racing suit & visor helmet
  // Glowing energy reins to bridle
  ctx.strokeStyle = `${runner.primaryHex}cc`
  ctx.lineWidth = 0.85
  ctx.beginPath()
  ctx.moveTo(9.2, -12.2)
  ctx.lineTo(22.2, -10.8)
  ctx.stroke()

  // Jockey crouched torso & luminous back spine
  const suitGrad = ctx.createLinearGradient(-4, -16, 8, -9)
  suitGrad.addColorStop(0, '#0f172a')
  suitGrad.addColorStop(0.6, '#1e293b')
  suitGrad.addColorStop(1, runner.primaryHex)
  ctx.fillStyle = suitGrad
  ctx.beginPath()
  ctx.ellipse(0.6, -12.2, 7.2, 3.6, -0.22, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = 1.0
  ctx.beginPath()
  ctx.moveTo(-4.8, -11.4)
  ctx.quadraticCurveTo(0.8, -15.4, 6.0, -14.2)
  ctx.stroke()

  // Jockey armored knee & boot braced in stirrup
  ctx.strokeStyle = '#cbd5e1'
  ctx.lineWidth = 1.8
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(-1.8, -10.6)
  ctx.lineTo(2.4, -8.8)
  ctx.lineTo(-0.5, -5.8)
  ctx.stroke()

  // Forward racing arm holding reins
  ctx.strokeStyle = runner.secondaryHex
  ctx.lineWidth = 1.45
  ctx.beginPath()
  ctx.moveTo(4.2, -12.6)
  ctx.lineTo(9.4, -12.1)
  ctx.stroke()

  // Sculpted aerodynamic jockey helmet + luminous visor streak
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.ellipse(7.2, -15.0, 4.1, 3.2, -0.15, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = 1.05
  ctx.stroke()

  // Helmet visor streak
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(7.4, -16.1)
  ctx.lineTo(11.1, -15.4)
  ctx.lineTo(10.5, -13.9)
  ctx.lineTo(7.2, -14.4)
  ctx.closePath()
  ctx.fill()

  // 10. Animated golden selection beacon above backed runner
  if (isSelected) {
    const bob = reducedMotion ? 0 : Math.sin(stridePhase * 1.5) * 1.6
    const beaconY = -21.2 + bob

    ctx.fillStyle = 'rgba(250, 204, 21, 0.25)'
    ctx.beginPath()
    ctx.arc(3.5, beaconY - 2.6, 5.2, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#fde047'
    ctx.beginPath()
    ctx.moveTo(3.5, beaconY + 0.6)
    ctx.lineTo(-0.8, beaconY - 4.8)
    ctx.lineTo(7.8, beaconY - 4.8)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 0.65
    ctx.stroke()

    if (selectionTag) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.84)'
      traceRoundedRect(ctx, -10.5, beaconY - 9.8, 12.2, 6.0, 1.8)
      ctx.fill()
      ctx.fillStyle = '#fde047'
      ctx.font = '900 4.8px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(selectionTag, -4.4, beaconY - 6.7)
    }
  }

  // 11. Glowing golden 1ST crown badge on current leader (clamped cleanly inside right edge!)
  if (rankPos === 1) {
    const nearRightEdge = x + 46 * scale > canvasWidth - 6
    const bx = nearRightEdge ? 4 : 29
    const by = nearRightEdge ? -26.5 : -19.5

    ctx.save()
    ctx.shadowColor = 'rgba(250, 204, 21, 0.65)'
    ctx.shadowBlur = 7
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
    traceRoundedRect(ctx, bx, by, 23, 10.5, 3)
    ctx.fill()
    ctx.strokeStyle = '#facc15'
    ctx.lineWidth = 1.05
    ctx.stroke()
    ctx.restore()

    // Drawn mini golden crown icon
    ctx.fillStyle = '#fde047'
    ctx.beginPath()
    ctx.moveTo(bx + 2.6, by + 7.4)
    ctx.lineTo(bx + 2.6, by + 3.6)
    ctx.lineTo(bx + 4.4, by + 5.2)
    ctx.lineTo(bx + 5.7, by + 2.8)
    ctx.lineTo(bx + 7.0, by + 5.2)
    ctx.lineTo(bx + 8.8, by + 3.6)
    ctx.lineTo(bx + 8.8, by + 7.4)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = '#fef08a'
    ctx.font = '900 6.2px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText('1ST', bx + 10.3, by + 5.5)
  }

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Main Component: Cyber Derby Live
// ---------------------------------------------------------------------------

type DerbyPhase = 'betting' | 'racing' | 'photo-freeze' | 'settled'

interface DerbyHistoryItem {
  id: string
  raceNumber: number
  winner: DerbyRunner
  runnerUp: DerbyRunner
  third: DerbyRunner
  photoFinish: boolean
  marginMs: number
  net: number
}

const QUICK_STAKES = [10, 25, 100, 250, 1000] as const

export function CyberDerbyGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const [raceNumber, setRaceNumber] = useState(1)
  const [lineup, setLineup] = useState<DerbyRunner[]>(() =>
    generateDerbyLineup('derby-live:init:1', BASE_RTP_PCT),
  )
  const [betType, setBetType] = useState<DerbyBetType>('win')
  const [firstPick, setFirstPick] = useState<DerbySteedId>('neon-comet')
  const [secondPick, setSecondPick] = useState<DerbySteedId>('emerald-bolt')
  const [stake, setStake] = useState<number>(25)

  const [phase, setPhase] = useState<DerbyPhase>('betting')
  const [livePositions, setLivePositions] = useState<DerbySteedId[]>(() =>
    CYBER_STEEDS.map((s) => s.id),
  )
  const [raceClockSec, setRaceClockSec] = useState(0)
  const [lastOutcome, setLastOutcome] = useState<DerbyRaceOutcome | null>(null)
  const [lastSettlement, setLastSettlement] = useState<DerbyTicketSettlement | null>(null)
  const [calloutBanner, setCalloutBanner] = useState<{
    headline: string
    subline: string
    tone: 'win' | 'lose' | 'mega'
  } | null>(null)

  const [history, setHistory] = useState<DerbyHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string | null>(
    '6 Cyber-Steeds loaded in the gates! Pick Win, Place, or Exacta up to 120×.',
  )
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const sparksRef = useRef<TurfSpark[]>([])
  const sparkSeedRef = useRef(0)
  const receiptRef = useRef<FairnessReceipt | null>(null)
  const phaseRef = useRef<DerbyPhase>(phase)
  phaseRef.current = phase

  const isRunning = phase === 'racing' || phase === 'photo-freeze'

  const firstRunner = useMemo(
    () => lineup.find((r) => r.id === firstPick) ?? lineup[0],
    [firstPick, lineup],
  )
  const secondRunner = useMemo(
    () => lineup.find((r) => r.id === secondPick && r.id !== firstPick) ?? lineup.find((r) => r.id !== firstPick) ?? lineup[1],
    [firstPick, lineup, secondPick],
  )

  // Keep secondPick distinct from firstPick
  useEffect(() => {
    if (secondPick === firstPick) {
      const alt = lineup.find((r) => r.id !== firstPick)
      if (alt) setSecondPick(alt.id)
    }
  }, [firstPick, lineup, secondPick])

  const previewMultiplier = useMemo(() => {
    if (betType === 'win') {
      return oddsPayoutMultiplier(firstRunner.winOdds, BASE_RTP_PCT / 100, oddsMode)
    }
    if (betType === 'place') {
      return oddsPayoutMultiplier(firstRunner.placeOdds, BASE_RTP_PCT / 100, oddsMode)
    }
    const raw = computeExactaOdds(firstRunner, secondRunner, BASE_RTP_PCT)
    return oddsPayoutMultiplier(raw, BASE_RTP_PCT / 100, oddsMode)
  }, [betType, firstRunner, oddsMode, secondRunner])

  const potentialReturn = round2(stake * previewMultiplier)

  // Paint idle gate frame or live 60fps race frame
  const drawTrackScene = useCallback(
    (
      elapsedMs: number,
      outcome: DerbyRaceOutcome | null,
      freezeFlashAlpha: number,
      slowMoActive: boolean,
    ) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const rect = canvas.getBoundingClientRect()
      if (rect.width < 10 || rect.height < 10) return
      const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
      const targetW = Math.round(rect.width * dpr)
      const targetH = Math.round(rect.height * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      const W = rect.width
      const H = rect.height
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      // Compute runner progress & leader
      const leaderFinishMs = outcome ? outcome.finishTimesMs[outcome.winnerId] : 7500
      const runnerStates = lineup.map((runner) => {
        if (!outcome) {
          return { runner, progress: 0, surging: false }
        }
        const fMs = outcome.finishTimesMs[runner.id]
        const curve = outcome.midRaceCurves[runner.id]
        const surge = outcome.surgeEvents.find((s) => s.runnerId === runner.id)
        const { progress, surging } = runnerProgressAtTime(elapsedMs, fMs, curve, surge)
        return { runner, progress, surging }
      })

      const sortedByProg = [...runnerStates].sort((a, b) => b.progress - a.progress)
      const leaderProg = sortedByProg[0]?.progress ?? 0
      const rankMap = new Map<DerbySteedId, number>()
      sortedByProg.forEach((s, idx) => rankMap.set(s.runner.id, idx + 1))

      // 1. Broadcast Stadium Upper Atmosphere (cover backdrop + sweeping floodlights + neon trusses + LED ribbon)
      const skyH = Math.max(76, Math.min(116, H * 0.245))
      const skyGrad = ctx.createLinearGradient(0, 0, 0, skyH)
      skyGrad.addColorStop(0, '#030613')
      skyGrad.addColorStop(0.58, '#08122b')
      skyGrad.addColorStop(1, '#101d3e')
      ctx.fillStyle = skyGrad
      ctx.fillRect(0, 0, W, skyH)

      // Preloaded stadium backdrop blended softly with smooth vertical horizon fade
      const backdropImg = getStadiumBackdrop()
      if (backdropImg) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 0, W, skyH)
        ctx.clip()

        const imgAspect = backdropImg.naturalWidth / Math.max(1, backdropImg.naturalHeight)
        const boxAspect = W / Math.max(1, skyH)
        let drawW = W
        let drawH = W / imgAspect
        if (drawH < skyH) {
          drawH = skyH
          drawW = skyH * imgAspect
        }
        const dx = (W - drawW) * 0.5
        const dy = boxAspect > imgAspect ? (skyH - drawH) * 0.28 : (skyH - drawH) * 0.5
        ctx.globalAlpha = 0.28
        ctx.drawImage(backdropImg, dx, dy, drawW, drawH)
        ctx.globalAlpha = 1

        // Smooth vertical horizon fade to blend backdrop into the broadcast stadium night sky
        const fadeGrad = ctx.createLinearGradient(0, 0, 0, skyH)
        fadeGrad.addColorStop(0, 'rgba(3, 6, 19, 0.55)')
        fadeGrad.addColorStop(0.48, 'rgba(8, 17, 41, 0.25)')
        fadeGrad.addColorStop(1, 'rgba(7, 16, 36, 0.94)')
        ctx.fillStyle = fadeGrad
        ctx.fillRect(0, 0, W, skyH)
        ctx.restore()
      }

      // Illuminated Stadium Canopy Arches & Steel/Neon Grandstand Trusses
      const trussDeckY = skyH - 18
      const canopyMidY = skyH * 0.36
      ctx.save()
      // Sweeping stadium bowl silhouette
      const bowlGrad = ctx.createLinearGradient(0, canopyMidY, 0, trussDeckY)
      bowlGrad.addColorStop(0, 'rgba(7, 13, 30, 0.55)')
      bowlGrad.addColorStop(1, 'rgba(5, 11, 24, 0.92)')
      ctx.fillStyle = bowlGrad
      ctx.beginPath()
      ctx.moveTo(0, trussDeckY)
      ctx.lineTo(0, canopyMidY + 8)
      ctx.quadraticCurveTo(W * 0.5, canopyMidY - 12, W, canopyMidY + 8)
      ctx.lineTo(W, trussDeckY)
      ctx.closePath()
      ctx.fill()

      // Curved roof truss spine + neon cyan/violet accent ribs
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(0, canopyMidY + 8)
      ctx.quadraticCurveTo(W * 0.5, canopyMidY - 12, W, canopyMidY + 8)
      ctx.stroke()

      ctx.strokeStyle = 'rgba(168, 85, 247, 0.28)'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.moveTo(0, canopyMidY + 17)
      ctx.quadraticCurveTo(W * 0.5, canopyMidY - 2, W, canopyMidY + 17)
      ctx.stroke()

      // Diagonal structural grandstand lattice trusses (subtle parallax shift while racing)
      const trussStep = Math.max(36, W / 16)
      const trussParallax = reducedMotion ? 0 : (leaderProg * 220) % trussStep
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.24)'
      ctx.lineWidth = 1
      for (let tx = -trussParallax; tx < W + trussStep; tx += trussStep) {
        const normX = Math.max(0, Math.min(1, tx / Math.max(1, W)))
        const archOffset = Math.sin(normX * Math.PI) * 10
        const topY = canopyMidY + 8 - archOffset
        ctx.beginPath()
        ctx.moveTo(tx, topY)
        ctx.lineTo(tx + trussStep * 0.5, trussDeckY)
        ctx.moveTo(tx + trussStep * 0.5, topY)
        ctx.lineTo(tx, trussDeckY)
        ctx.stroke()
      }

      // Tiered stadium crowd light shimmer (deterministic bokeh points)
      for (const node of STADIUM_CROWD_NODES) {
        const cx = ((node.xNorm * W - (reducedMotion ? 0 : leaderProg * 90)) % W + W) % W
        const cy = canopyMidY + 18 + node.tier * ((trussDeckY - canopyMidY - 22) / 3)
        const pulse = reducedMotion
          ? 0.42
          : 0.26 + 0.45 * (0.5 + 0.5 * Math.sin(elapsedMs * 0.004 + node.phase))
        ctx.globalAlpha = pulse
        ctx.fillStyle = node.accent
        ctx.beginPath()
        ctx.arc(cx, cy, node.radius, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
      ctx.restore()

      // Animated Sweeping Broadcast Stadium Floodlight Beams & Overhead Light Pods
      const towerCount = W < 500 ? 4 : 5
      for (let i = 0; i < towerCount; i += 1) {
        const frac = (i + 0.5) / towerCount
        const sx = W * frac
        const sway = reducedMotion
          ? (i % 2 === 0 ? 18 : -18)
          : Math.sin(elapsedMs * 0.0014 + i * 1.45) * 34
        const beamGrad = ctx.createLinearGradient(sx, 0, sx + sway, skyH + 10)
        const isViolet = i % 2 === 1
        beamGrad.addColorStop(0, isViolet ? 'rgba(192, 132, 252, 0.22)' : 'rgba(56, 189, 248, 0.24)')
        beamGrad.addColorStop(0.65, isViolet ? 'rgba(168, 85, 247, 0.08)' : 'rgba(34, 211, 238, 0.09)')
        beamGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
        ctx.fillStyle = beamGrad
        ctx.beginPath()
        ctx.moveTo(sx - 9, 0)
        ctx.lineTo(sx + 9, 0)
        ctx.lineTo(sx + sway + 54, skyH + 6)
        ctx.lineTo(sx + sway - 54, skyH + 6)
        ctx.closePath()
        ctx.fill()

        // Overhead stadium halogen/LED pod cluster
        ctx.fillStyle = '#0f172a'
        ctx.fillRect(sx - 14, 1, 28, 5)
        ctx.fillStyle = isViolet ? '#e9d5ff' : '#e0f2fe'
        ctx.fillRect(sx - 11, 3, 22, 2.2)
      }

      // Holographic Trackside LED Ribbon Board
      const ribbonH = 15
      const ribbonY = skyH - ribbonH
      const ribbonBg = ctx.createLinearGradient(0, ribbonY, 0, skyH)
      ribbonBg.addColorStop(0, '#091127')
      ribbonBg.addColorStop(1, '#040814')
      ctx.fillStyle = ribbonBg
      ctx.fillRect(0, ribbonY, W, ribbonH)

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.moveTo(0, ribbonY + 0.5)
      ctx.lineTo(W, ribbonY + 0.5)
      ctx.stroke()

      const segW = 190
      const ribbonScroll = reducedMotion ? 0 : (leaderProg * 950 + elapsedMs * 0.025) % (segW * LED_RIBBON_CALLOUTS.length)
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, ribbonY + 1, W, ribbonH - 2)
      ctx.clip()
      const totalRibbonSpan = segW * LED_RIBBON_CALLOUTS.length
      for (let rep = -1; rep <= Math.ceil(W / segW) + 1; rep += 1) {
        const idx = ((rep % LED_RIBBON_CALLOUTS.length) + LED_RIBBON_CALLOUTS.length) % LED_RIBBON_CALLOUTS.length
        const rx = ((rep * segW - ribbonScroll) % totalRibbonSpan + totalRibbonSpan) % totalRibbonSpan - segW
        const accent = idx % 2 === 0 ? '#22d3ee' : idx === 1 ? '#c084fc' : '#facc15'

        ctx.fillStyle = `${accent}26`
        ctx.fillRect(rx + 6, ribbonY + 2.5, segW - 14, ribbonH - 5)
        ctx.fillStyle = accent
        ctx.fillRect(rx + 6, ribbonY + 2.5, 3, ribbonH - 5)

        ctx.fillStyle = '#e2e8f0'
        ctx.font = '800 8.2px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(LED_RIBBON_CALLOUTS[idx], rx + 14, ribbonY + ribbonH * 0.52)
      }
      ctx.restore()

      // 2. Gleaming Illuminated Upper Stadium Safety Rail
      const railH = 9
      const railGrad = ctx.createLinearGradient(0, skyH, 0, skyH + railH)
      railGrad.addColorStop(0, '#1e293b')
      railGrad.addColorStop(0.45, '#0b142c')
      railGrad.addColorStop(1, '#040814')
      ctx.fillStyle = railGrad
      ctx.fillRect(0, skyH, W, railH)

      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(0, skyH + 0.8)
      ctx.lineTo(W, skyH + 0.8)
      ctx.stroke()

      const chevronSpacing = 38
      const railShift = reducedMotion ? 0 : (leaderProg * 1850) % chevronSpacing
      ctx.fillStyle = 'rgba(34, 211, 238, 0.58)'
      for (let cx = -railShift; cx < W + chevronSpacing; cx += chevronSpacing) {
        ctx.fillRect(cx, skyH + 3.5, 14, 2.2)
      }

      // 3. Illuminated 6-Lane Cyber-Turf Track
      const bottomRailH = 6
      const progressBarH = 4
      const turfTop = skyH + railH
      const turfBottom = H - bottomRailH - progressBarH
      const turfH = Math.max(120, turfBottom - turfTop)
      const laneH = turfH / 6
      const startX = Math.max(46, Math.min(72, W * 0.088))
      const finishX = W - Math.max(46, Math.min(72, W * 0.082))
      const trackSpan = Math.max(80, finishX - startX)
      const steedScale = Math.max(1.12, Math.min(1.55, (laneH / 38.5) * (W < 460 ? 0.88 : 1.0)))

      // Subtle scrolling mowed-grass / cyber-grid depth stripes across the turf
      const stripeW = 46
      const stripeShift = reducedMotion ? 0 : (leaderProg * 1650) % (stripeW * 2)

      for (let laneIdx = 0; laneIdx < 6; laneIdx += 1) {
        const y0 = turfTop + laneIdx * laneH
        const laneRunner = lineup[laneIdx]
        const isFirstPickLane = laneRunner.id === firstPick
        const isSecondPickLane = betType === 'exacta' && laneRunner.id === secondPick
        const isPicked = isFirstPickLane || isSecondPickLane

        // Rich cyber-turf base gradient per lane
        const turfGrad = ctx.createLinearGradient(0, y0, 0, y0 + laneH)
        if (isPicked) {
          turfGrad.addColorStop(0, '#0a2f33')
          turfGrad.addColorStop(0.5, '#0f3c41')
          turfGrad.addColorStop(1, '#08272b')
        } else if (laneIdx % 2 === 0) {
          turfGrad.addColorStop(0, '#051a1d')
          turfGrad.addColorStop(0.5, '#072226')
          turfGrad.addColorStop(1, '#041618')
        } else {
          turfGrad.addColorStop(0, '#062023')
          turfGrad.addColorStop(0.5, '#092a2e')
          turfGrad.addColorStop(1, '#051b1e')
        }
        ctx.fillStyle = turfGrad
        ctx.fillRect(0, y0, W, laneH)

        // Mowed cyber-turf depth striping (scrolling with velocity!)
        ctx.fillStyle = isPicked ? 'rgba(34, 211, 238, 0.055)' : 'rgba(16, 185, 129, 0.04)'
        for (let sx = -stripeShift; sx < W + stripeW; sx += stripeW * 2) {
          ctx.fillRect(sx, y0, stripeW, laneH)
        }

        // Dynamic highlight glow wash on player's selected lane(s)
        if (isPicked) {
          const laneAura = ctx.createLinearGradient(0, y0, W, y0)
          laneAura.addColorStop(0, `${laneRunner.primaryHex}34`)
          laneAura.addColorStop(0.5, `${laneRunner.primaryHex}1c`)
          laneAura.addColorStop(1, `${laneRunner.primaryHex}30`)
          ctx.fillStyle = laneAura
          ctx.fillRect(0, y0, W, laneH)

          // Glowing top & bottom selection border rails
          ctx.strokeStyle = `${laneRunner.primaryHex}aa`
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.moveTo(0, y0 + 0.8)
          ctx.lineTo(W, y0 + 0.8)
          ctx.moveTo(0, y0 + laneH - 0.8)
          ctx.lineTo(W, y0 + laneH - 0.8)
          ctx.stroke()
        }

        // Perspective-angled scrolling speed chevrons down lane center
        const chevStep = 64
        const chevShift = reducedMotion ? 0 : (leaderProg * 2100) % chevStep
        const laneMidY = y0 + laneH * 0.5
        ctx.strokeStyle = isPicked
          ? `${laneRunner.primaryHex}42`
          : 'rgba(45, 212, 191, 0.12)'
        ctx.lineWidth = 1.25
        for (let vx = startX + chevStep - chevShift; vx < finishX - 10; vx += chevStep) {
          ctx.beginPath()
          ctx.moveTo(vx - 6, laneMidY - 5)
          ctx.lineTo(vx, laneMidY)
          ctx.lineTo(vx - 6, laneMidY + 5)
          ctx.stroke()
        }

        // Sculpted electronic starting gate stall on the left
        ctx.fillStyle = 'rgba(2, 6, 23, 0.82)'
        ctx.fillRect(0, y0 + 1, Math.min(34, startX - 10), laneH - 2)
        ctx.fillStyle = laneRunner.primaryHex
        ctx.fillRect(0, y0 + 1.5, 4.5, laneH - 3)

        // Glowing lane number badge
        const badgeX = 8
        const badgeY = laneMidY - 10
        ctx.fillStyle = isPicked ? `${laneRunner.primaryHex}30` : 'rgba(15, 23, 42, 0.9)'
        traceRoundedRect(ctx, badgeX, badgeY, 20, 20, 4)
        ctx.fill()
        ctx.strokeStyle = isPicked ? laneRunner.secondaryHex : `${laneRunner.primaryHex}99`
        ctx.lineWidth = isPicked ? 1.4 : 1
        ctx.stroke()
        ctx.fillStyle = isPicked ? '#ffffff' : laneRunner.primaryHex
        ctx.font = '900 10.5px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(laneIdx + 1), badgeX + 10, laneMidY + 0.5)

        // Crisp illuminated lane border divider rail
        if (laneIdx < 5) {
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)'
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.moveTo(0, y0 + laneH)
          ctx.lineTo(W, y0 + laneH)
          ctx.stroke()

          ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)'
          ctx.lineWidth = 1
          ctx.setLineDash([14, 16])
          ctx.lineDashOffset = reducedMotion ? 0 : leaderProg * 1550
          ctx.beginPath()
          ctx.moveTo(startX, y0 + laneH)
          ctx.lineTo(finishX, y0 + laneH)
          ctx.stroke()
          ctx.setLineDash([])
        }
      }

      // Bottom illuminated trackside safety rail
      const bRailGrad = ctx.createLinearGradient(0, turfBottom, 0, turfBottom + bottomRailH)
      bRailGrad.addColorStop(0, '#1e293b')
      bRailGrad.addColorStop(1, '#040814')
      ctx.fillStyle = bRailGrad
      ctx.fillRect(0, turfBottom, W, bottomRailH)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.moveTo(0, turfBottom + 0.5)
      ctx.lineTo(W, turfBottom + 0.5)
      ctx.stroke()

      // 4. Glowing Holographic Distance Gate Pylons (600m, 400m, 200m)
      const distanceGates = [
        { frac: 0.25, label: '600m' },
        { frac: 0.5, label: '400m' },
        { frac: 0.75, label: '200m' },
      ] as const
      for (const gate of distanceGates) {
        const mx = startX + trackSpan * gate.frac
        const gateLit = leaderProg >= gate.frac - 0.03 && leaderProg <= gate.frac + 0.14

        // Vertical holographic light curtain
        const gateGrad = ctx.createLinearGradient(mx - 8, 0, mx + 8, 0)
        gateGrad.addColorStop(0, 'rgba(34, 211, 238, 0)')
        gateGrad.addColorStop(0.5, gateLit ? 'rgba(56, 189, 248, 0.34)' : 'rgba(56, 189, 248, 0.13)')
        gateGrad.addColorStop(1, 'rgba(34, 211, 238, 0)')
        ctx.fillStyle = gateGrad
        ctx.fillRect(mx - 8, turfTop, 16, turfH)

        ctx.strokeStyle = gateLit ? 'rgba(125, 211, 252, 0.78)' : 'rgba(148, 163, 184, 0.24)'
        ctx.lineWidth = gateLit ? 1.5 : 1
        ctx.beginPath()
        ctx.moveTo(mx, turfTop)
        ctx.lineTo(mx, turfBottom)
        ctx.stroke()

        // Upper & lower emitter pylons on rails
        ctx.fillStyle = gateLit ? '#7dd3fc' : '#38bdf8'
        ctx.fillRect(mx - 3, turfTop - 4, 6, 4)
        ctx.fillRect(mx - 3, turfBottom, 6, 4)

        // Holographic floating distance pill
        ctx.fillStyle = gateLit ? 'rgba(8, 47, 73, 0.94)' : 'rgba(7, 15, 34, 0.88)'
        traceRoundedRect(ctx, mx - 18, turfTop + 2, 36, 13, 4)
        ctx.fill()
        ctx.strokeStyle = gateLit ? '#38bdf8' : 'rgba(56, 189, 248, 0.42)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = gateLit ? '#e0f2fe' : '#94a3b8'
        ctx.font = '800 8.5px monospace'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(gate.label, mx, turfTop + 8.6)
      }

      // 5. Twin-Pylon Holographic Laser Finish Gantry + Checkered Luminous Light Strips
      const laserActive = slowMoActive || leaderProg >= 0.9
      const checkTileSize = 6
      const checkCols = 2
      const checkRows = Math.ceil(turfH / checkTileSize)
      for (let r = 0; r < checkRows; r += 1) {
        const ty = turfTop + r * checkTileSize
        const th = Math.min(checkTileSize, turfBottom - ty)
        if (th <= 0) break
        for (let c = 0; c < checkCols; c += 1) {
          const isLight = (r + c) % 2 === 0
          ctx.fillStyle = isLight
            ? laserActive
              ? 'rgba(255, 241, 242, 0.82)'
              : 'rgba(226, 232, 240, 0.45)'
            : 'rgba(15, 23, 42, 0.72)'
          ctx.fillRect(finishX - checkTileSize + c * checkTileSize, ty, checkTileSize, th)
        }
      }

      // Photo-Finish Holographic Laser Curtain & Animated Scanline
      const laserGrad = ctx.createLinearGradient(finishX - 14, 0, finishX + 14, 0)
      laserGrad.addColorStop(0, 'rgba(244, 63, 94, 0)')
      laserGrad.addColorStop(0.5, laserActive ? 'rgba(251, 113, 133, 0.92)' : 'rgba(251, 113, 133, 0.45)')
      laserGrad.addColorStop(1, 'rgba(244, 63, 94, 0)')
      ctx.fillStyle = laserGrad
      ctx.fillRect(finishX - 14, turfTop, 28, turfH)

      ctx.strokeStyle = laserActive ? '#fff1f2' : '#fb7185'
      ctx.lineWidth = laserActive ? 2.6 : 1.6
      ctx.beginPath()
      ctx.moveTo(finishX, turfTop)
      ctx.lineTo(finishX, turfBottom)
      ctx.stroke()

      // Animated Photo-Finish Laser Scanline Reticle during final stretch / photo-freeze
      if (laserActive) {
        const scanNorm = reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(elapsedMs * 0.015))
        const scanY = turfTop + scanNorm * turfH
        const scanGrad = ctx.createRadialGradient(finishX, scanY, 1, finishX, scanY, 20)
        scanGrad.addColorStop(0, '#ffffff')
        scanGrad.addColorStop(0.45, 'rgba(251, 113, 133, 0.85)')
        scanGrad.addColorStop(1, 'rgba(244, 63, 94, 0)')
        ctx.fillStyle = scanGrad
        ctx.beginPath()
        ctx.arc(finishX, scanY, 20, 0, Math.PI * 2)
        ctx.fill()
      }

      // Twin-Pylon Finish Gantry Emitters (top & bottom) + Glowing FINISH Crest
      ctx.fillStyle = '#1e293b'
      ctx.fillRect(finishX - 6, turfTop - 9, 12, 11)
      ctx.fillRect(finishX - 6, turfBottom - 2, 12, 8)
      ctx.fillStyle = laserActive ? '#fff1f2' : '#fb7185'
      ctx.fillRect(finishX - 4, turfTop - 7, 8, 3)
      ctx.fillRect(finishX - 4, turfBottom + 1, 8, 3)

      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)'
      traceRoundedRect(ctx, finishX - 26, turfTop + 2, 52, 14, 4)
      ctx.fill()
      ctx.strokeStyle = laserActive ? '#fda4af' : '#fb7185'
      ctx.lineWidth = 1.2
      ctx.stroke()
      ctx.fillStyle = '#ffe4e6'
      ctx.font = '900 8.5px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('FINISH', finishX, turfTop + 9.2)

      // Golden Winner Podium Flare on Crossing / Settled Finish!
      if (outcome && leaderProg >= 0.992) {
        const winnerRunner = lineup.find((r) => r.id === outcome.winnerId)
        if (winnerRunner) {
          const wy = turfTop + (winnerRunner.lane - 0.5) * laneH
          const flareR = Math.max(58, laneH * 1.45)
          const podiumFlare = ctx.createRadialGradient(finishX, wy, 4, finishX, wy, flareR)
          podiumFlare.addColorStop(0, 'rgba(254, 240, 138, 0.65)')
          podiumFlare.addColorStop(0.35, 'rgba(250, 204, 21, 0.28)')
          podiumFlare.addColorStop(1, 'rgba(250, 204, 21, 0)')
          ctx.fillStyle = podiumFlare
          ctx.beginPath()
          ctx.arc(finishX, wy, flareR, 0, Math.PI * 2)
          ctx.fill()

          ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)'
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.ellipse(finishX, wy, laneH * 0.72, laneH * 0.42, 0, 0, Math.PI * 2)
          ctx.stroke()
        }
      }

      // 6. Update & draw high-energy neon turf particle plumes (pure deterministic dispersion)
      const activeSparks = sparksRef.current
      const maxSparks = reducedMotion ? 40 : 180
      if (outcome && elapsedMs > 0 && leaderProg < 1.03) {
        for (const st of runnerStates) {
          sparkSeedRef.current += 1
          const seed = sparkSeedRef.current
          const emitMod = reducedMotion ? 4 : st.surging ? 1 : 2
          if (seed % emitMod === 0 && activeSparks.length < maxSparks) {
            const sx = startX + st.progress * trackSpan - 14 * steedScale
            const sy = turfTop + (st.runner.lane - 0.5) * laneH + 12 * steedScale
            const hashA = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1
            const hashB = Math.abs(Math.cos(seed * 78.233) * 24634.6345) % 1
            activeSparks.push({
              x: sx,
              y: sy,
              vx: -(2.0 + hashA * (st.surging ? 4.8 : 2.6)),
              vy: -(0.5 + hashB * 1.9),
              life: 0,
              maxLife: 15 + hashA * 15,
              color: st.surging && seed % 2 === 0 ? '#ffffff' : st.runner.primaryHex,
              size: st.surging ? 2.6 : 1.9,
              streak: st.surging || hashB > 0.55,
            })
          }
        }
      }

      for (let i = activeSparks.length - 1; i >= 0; i -= 1) {
        const sp = activeSparks[i]
        sp.x += sp.vx * (slowMoActive ? 0.35 : 1)
        sp.y += sp.vy * (slowMoActive ? 0.35 : 1)
        sp.vy += 0.085
        sp.life += slowMoActive ? 0.45 : 1
        if (sp.life >= sp.maxLife) {
          activeSparks.splice(i, 1)
          continue
        }
        const alpha = Math.max(0, 1 - sp.life / sp.maxLife)
        ctx.globalAlpha = alpha
        if (sp.streak) {
          ctx.strokeStyle = sp.color
          ctx.lineWidth = sp.size * 0.85
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(sp.x, sp.y)
          ctx.lineTo(sp.x - sp.vx * 2.1, sp.y - sp.vy * 1.5)
          ctx.stroke()
        } else {
          ctx.fillStyle = sp.color
          ctx.beginPath()
          ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.globalAlpha = 1

      // 7. Paint all 6 Sculpted Biomechanical Cyber-Steeds (~1.5× scale)!
      for (const st of runnerStates) {
        const rx = startX + st.progress * trackSpan
        const ry = turfTop + (st.runner.lane - 0.5) * laneH + 1
        const stridePhase = outcome
          ? (elapsedMs / 1000) * (st.surging ? 21 : 15) + st.runner.lane * 1.1
          : st.runner.lane * 0.8
        const isFirstSel = st.runner.id === firstPick
        const isSecondSel = betType === 'exacta' && st.runner.id === secondPick
        const isSelected = isFirstSel || isSecondSel
        const selectionTag: 'PICK' | '1ST' | '2ND' | null = isFirstSel
          ? betType === 'exacta'
            ? '1ST'
            : 'PICK'
          : isSecondSel
            ? '2ND'
            : null

        paintCyberSteed(
          ctx,
          rx,
          ry,
          st.runner,
          stridePhase,
          st.surging,
          isSelected,
          outcome ? (rankMap.get(st.runner.id) ?? 6) : 0,
          steedScale,
          W,
          reducedMotion,
          selectionTag,
        )
      }

      // 8. Slow-Mo Photo-Finish Vignette & Brief White Strobe Camera Flash
      if (slowMoActive) {
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.78)'
        ctx.lineWidth = 3
        ctx.strokeRect(1.5, 1.5, W - 3, H - 3)
      }

      if (freezeFlashAlpha > 0.01) {
        const cappedFlash = reducedMotion ? Math.min(0.18, freezeFlashAlpha * 0.22) : freezeFlashAlpha * 0.62
        const flashGrad = ctx.createRadialGradient(finishX, turfTop + turfH * 0.5, 12, finishX, turfTop + turfH * 0.5, W * 0.85)
        flashGrad.addColorStop(0, `rgba(255, 255, 255, ${cappedFlash})`)
        flashGrad.addColorStop(1, `rgba(224, 242, 254, ${cappedFlash * 0.45})`)
        ctx.fillStyle = flashGrad
        ctx.fillRect(0, 0, W, H)
      }

      // 9. Race progress telemetry bar at very bottom of canvas
      const pct = Math.min(1, elapsedMs / Math.max(1, leaderFinishMs))
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
      ctx.fillRect(0, H - progressBarH, W, progressBarH)
      const barGrad = ctx.createLinearGradient(0, 0, Math.max(1, W * pct), 0)
      barGrad.addColorStop(0, '#22d3ee')
      barGrad.addColorStop(0.5, '#a855f7')
      barGrad.addColorStop(1, '#fb7185')
      ctx.fillStyle = barGrad
      ctx.fillRect(0, H - progressBarH, W * pct, progressBarH)
    },
    [betType, firstPick, lineup, reducedMotion, secondPick],
  )

  // Redraw idle/settled scene on lineup or selection change, backdrop load & resize
  useEffect(() => {
    if (isRunning) return
    const drawCurrent = () => {
      if (phase === 'settled' && lastOutcome) {
        const winnerTime = lastOutcome.finishTimesMs[lastOutcome.winnerId]
        drawTrackScene(winnerTime, lastOutcome, 0, false)
      } else {
        drawTrackScene(0, null, 0, false)
      }
    }
    getStadiumBackdrop(drawCurrent)
    drawCurrent()
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') {
      return () => unsubscribeStadiumBackdrop(drawCurrent)
    }
    const ro = new ResizeObserver(drawCurrent)
    ro.observe(canvas)
    return () => {
      ro.disconnect()
      unsubscribeStadiumBackdrop(drawCurrent)
    }
  }, [drawTrackScene, isRunning, lastOutcome, phase])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const finishAndSettleRace = useCallback(
    (
      outcome: DerbyRaceOutcome,
      ticket: DerbyTicketInput,
      activeLineup: DerbyRunner[],
      rNum: number,
    ) => {
      const settlement = evaluateDerbyTicket(ticket, activeLineup, outcome, oddsMode)
      setPhase('settled')
      setLastOutcome(outcome)
      setLastSettlement(settlement)
      setLivePositions(outcome.finishOrder)

      if (settlement.payout > 0) {
        creditReturn(settlement.payout, GAME_SLUG, {
          betType: ticket.betType,
          winner: outcome.winnerId,
          runnerUp: outcome.runnerUpId,
          multiplier: settlement.appliedMultiplier,
        })
      }

      const winner = activeLineup.find((r) => r.id === outcome.winnerId) ?? activeLineup[0]
      const runnerUp = activeLineup.find((r) => r.id === outcome.runnerUpId) ?? activeLineup[1]
      const third = activeLineup.find((r) => r.id === outcome.thirdId) ?? activeLineup[2]
      const receipt = receiptRef.current

      setHistory((prev) =>
        [
          {
            id: `derby-${rNum}-${receipt?.nonce ?? Date.now()}`,
            raceNumber: rNum,
            winner,
            runnerUp,
            third,
            photoFinish: outcome.photoFinish,
            marginMs: outcome.marginMs,
            net: settlement.net,
          },
          ...prev,
        ].slice(0, 20),
      )

      setResults((prev) =>
        [
          {
            id: `derby-res-${rNum}`,
            game: GAME_SLUG,
            stake: settlement.stake,
            payout: settlement.payout,
            net: settlement.net,
            multiplier: settlement.appliedMultiplier,
            won: settlement.won,
            nonce: receipt?.nonce,
            roll: receipt?.roll,
            fairness: receipt ?? undefined,
            createdAt: Date.now(),
            meta: {
              betType: ticket.betType,
              winner: winner.name,
              runnerUp: runnerUp.name,
              photoFinish: outcome.photoFinish,
            },
          },
          ...prev,
        ].slice(0, 40),
      )

      const bigThresholdMult = getBigWinThreshold(GAME_SLUG)
      if (settlement.won) {
        if (settlement.appliedMultiplier >= Math.max(bigThresholdMult, 10)) {
          playSound('bigwin')
          playSound('crowdCheer', { volumeScale: 0.92 })
          triggerHaptic('bigWin')
          setHostMood('bigwin')
          setHostCallout(
            `${winner.name.toUpperCase()} STORMING FINISH! ${settlement.appliedMultiplier.toFixed(2)}×!`,
          )
          setCutIn({
            id: `derby-cut-${rNum}`,
            title:
              ticket.betType === 'exacta'
                ? 'EXACTA JACKPOT!'
                : `${winner.name.toUpperCase()} WINS!`,
            subtitle: `${settlement.appliedMultiplier.toFixed(2)}× · +${formatCompactGc(settlement.net)} GC`,
            badge: outcome.photoFinish ? 'PHOTO FINISH' : 'DERBY LIVE',
            mascotSrc: '/assets/games/hosts/host-gameshow-win.webp?v=2120',
            accentHex: winner.primaryHex,
            secondaryHex: '#facc15',
          })
          setBigWin({
            amount: settlement.payout,
            multiplier: settlement.appliedMultiplier,
            hitContext: `${ticket.betType.toUpperCase()} HIT · ${winner.name}`,
            hitSubdetail: `1st ${winner.name} · 2nd ${runnerUp.name} (${
              outcome.photoFinish ? `Photo Finish +0.${String(outcome.marginMs).padStart(3, '0')}s` : 'Clean Finish'
            })`,
          })
          setCalloutBanner({
            headline: `${ticket.betType.toUpperCase()} HIT · ${settlement.appliedMultiplier.toFixed(2)}×!`,
            subline: `1st ${winner.name} · 2nd ${runnerUp.name} · +${formatCredits(settlement.net)} GC`,
            tone: 'mega',
          })
        } else {
          playSound('win')
          playSound('crowdCheer', { volumeScale: outcome.photoFinish ? 0.9 : 0.72 })
          triggerHaptic('win')
          setHostMood('win')
          setHostCallout(
            `${winner.name} takes Race #${rNum}! +${formatCompactGc(settlement.net)} GC.`,
          )
          setCalloutBanner({
            headline: `${winner.name.toUpperCase()} WINS RACE #${rNum}!`,
            subline: `${ticket.betType.toUpperCase()} paid ${settlement.appliedMultiplier.toFixed(2)}× (+${formatCredits(settlement.net)} GC)`,
            tone: 'win',
          })
        }
      } else {
        playSound('lose')
        setHostMood('bust')
        setHostCallout(
          `${winner.name} edged ${runnerUp.name} by ${(outcome.marginMs / 1000).toFixed(3)}s. Next gates open!`,
        )
        setCalloutBanner({
          headline: `1ST ${winner.name.toUpperCase()} · 2ND ${runnerUp.name.toUpperCase()}`,
          subline: outcome.photoFinish
            ? `Photo finish by +${(outcome.marginMs / 1000).toFixed(3)}s`
            : `3rd ${third.name} — Fresh odds ready`,
          tone: 'lose',
        })
      }
    },
    [creditReturn, oddsMode],
  )

  const handleStartRace = useCallback(() => {
    if (isRunning) return
    const safeStake = round2(stake)
    if (!Number.isFinite(safeStake) || safeStake < 1) {
      playSound('lose')
      setHostCallout('Enter at least 1 GC stake to lock your derby ticket.')
      return
    }
    const liveBal = walletStore.getState().balance
    if (safeStake > liveBal) {
      playSound('lose')
      setHostCallout('Insufficient GC balance for this race ticket.')
      return
    }

    const receipt = nextRoll(GAME_SLUG)
    receiptRef.current = receipt
    const activeTicket: DerbyTicketInput = {
      betType,
      firstId: firstPick,
      secondId: betType === 'exacta' ? secondRunner.id : undefined,
      stake: safeStake,
    }

    const ok = placeStake(safeStake, GAME_SLUG)
    if (!ok) return

    const activeLineup = lineup
    const outcome = simulateDerbyRaceOutcome(activeLineup, `derby-live:race:${receipt.nonce}`)

    sparksRef.current = []
    setCalloutBanner(null)
    setBigWin(null)
    setLastOutcome(outcome)
    setLastSettlement(null)
    setPhase('racing')
    setHostMood('deal')
    setHostCallout(`AND THEY'RE OFF in Cyber Derby #${raceNumber}!`)
    playSound('jetTakeoff')
    playSound('derbyBell')
    triggerHaptic('spinKick')

    const winnerFinishMs = outcome.finishTimesMs[outcome.winnerId]
    const speedFactor = storeTurbo ? 2.45 : 1.0
    const slowMoStartMs = winnerFinishMs * 0.92
    let simElapsedMs = 0
    let lastFrameTime = performance.now()
    let freezeStartedAt: number | null = null
    let lastTickBroadcast = 0
    let firedSlowMoCue = false

    const tick = (now: number) => {
      const dtReal = Math.min(50, Math.max(4, now - lastFrameTime))
      lastFrameTime = now

      if (freezeStartedAt !== null) {
        const freezeAge = now - freezeStartedAt
        const freezeDuration = storeTurbo ? 420 : 1250
        const flashAlpha = Math.max(0, 1 - freezeAge / 260)
        drawTrackScene(winnerFinishMs, outcome, flashAlpha, true)

        if (freezeAge >= freezeDuration) {
          rafRef.current = null
          finishAndSettleRace(outcome, activeTicket, activeLineup, raceNumber)
          return
        }
        rafRef.current = requestAnimationFrame(tick)
        return
      }

      // Dramatic Photo-Finish Slow-Mo dilation in the final 8% stretch!
      const inSlowMo = !storeTurbo && simElapsedMs >= slowMoStartMs
      if (inSlowMo && !firedSlowMoCue) {
        firedSlowMoCue = true
        setHostMood('tension')
        setHostCallout(
          outcome.photoFinish
            ? 'NECK AND NECK AT THE LASER! PHOTO FINISH SLOW-MO!'
            : 'FINAL STRETCH! ENTERING THE FINISH LASER!',
        )
        playSound('tensionPulse', { rate: 1.25, volumeScale: 0.55 })
        triggerHaptic('teasePulse')
      }

      const timeScale = inSlowMo ? 0.28 : speedFactor
      simElapsedMs = Math.min(winnerFinishMs, simElapsedMs + dtReal * timeScale)
      drawTrackScene(simElapsedMs, outcome, 0, inSlowMo)

      // Update React HUD live positions ~10x/sec (no 60fps React thrash!)
      if (now - lastTickBroadcast > 95) {
        lastTickBroadcast = now
        setRaceClockSec(simElapsedMs / 1000)
        const ranked = [...activeLineup]
          .map((r) => ({
            id: r.id,
            p: runnerProgressAtTime(
              simElapsedMs,
              outcome.finishTimesMs[r.id],
              outcome.midRaceCurves[r.id],
              outcome.surgeEvents.find((s) => s.runnerId === r.id),
            ).progress,
          }))
          .sort((a, b) => b.p - a.p)
          .map((x) => x.id)
        setLivePositions(ranked)
      }

      if (simElapsedMs >= winnerFinishMs) {
        freezeStartedAt = now
        setPhase('photo-freeze')
        setLivePositions(outcome.finishOrder)
        setRaceClockSec(winnerFinishMs / 1000)
        playSound('wheelLand')
        triggerHaptic('slamStop')
        drawTrackScene(winnerFinishMs, outcome, 1, true)
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(tick)
  }, [
    betType,
    drawTrackScene,
    finishAndSettleRace,
    firstPick,
    isRunning,
    lineup,
    placeStake,
    raceNumber,
    secondRunner.id,
    stake,
    storeTurbo,
  ])

  const handleNextRaceCard = useCallback(() => {
    if (isRunning) return
    const nextNum = raceNumber + 1
    setRaceNumber(nextNum)
    setLineup(generateDerbyLineup(`derby-live:card:${nextNum}:${Date.now()}`, BASE_RTP_PCT))
    setPhase('betting')
    setLastOutcome(null)
    setLastSettlement(null)
    setCalloutBanner(null)
    setRaceClockSec(0)
    setLivePositions(CYBER_STEEDS.map((s) => s.id))
    setHostMood('idle')
    setHostCallout(`Race #${nextNum} odds posted! Inspect the new favorite & longshot.`)
    playSound('click')
  }, [isRunning, raceNumber])

  useGameSpacebar(() => {
    if (isRunning) return
    handleStartRace()
  }, true)

  const topThreeRunners = useMemo(
    () =>
      livePositions
        .slice(0, 3)
        .map((id) => lineup.find((r) => r.id === id) ?? lineup[0]),
    [lineup, livePositions],
  )

  return (
    <GameWorkspace
      game={GAME_SLUG}
      results={results}
      hideBetDock
      activeRound={isRunning}
      hotkeyEnabled={false}
    >
      <div className="flex flex-col gap-3 overflow-x-clip">
        {/* TOP LIVE BROADCAST HEADER + NOVA SHOW HOST */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-cyan-400/25 bg-gradient-to-r from-[#091229]/95 via-[#0e0b24]/95 to-[#150b24]/95 px-3 py-2 shadow-[0_12px_30px_rgba(0,0,0,0.48)]">
          <div className="min-w-0 flex-1">
            <Live2DTableHost hostId="gameshow" mood={hostMood} callout={hostCallout} compact />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-black/50 px-2.5 py-1.5">
              <Flag className="h-3.5 w-3.5 text-cyan-300" />
              <span className="font-black tracking-wide text-cyan-200">RACE #{raceNumber}</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono font-bold text-emerald-300">
                {effectiveRtpPct.toFixed(1)}% RTP
              </span>
            </div>
            <div className="hidden items-center gap-1.5 rounded-xl border border-white/10 bg-black/45 px-2.5 py-1.5 sm:flex">
              <ShieldCheck className="h-3.5 w-3.5 text-fuchsia-300" />
              <span className="font-semibold text-slate-300">Exacta up to 120×</span>
            </div>
            <span
              className="rounded-lg border px-2 py-1 text-[10px] font-black uppercase tracking-wider"
              style={{
                borderColor: `${oddsCfg.accentHex}55`,
                color: oddsCfg.accentHex,
                backgroundColor: `${oddsCfg.accentHex}15`,
              }}
            >
              {oddsCfg.shortLabel}
            </span>
          </div>
        </div>

        {/* 60FPS HIGH-DPI HTML5 CANVAS CYBER DERBY ARENA */}
        <div className="relative overflow-hidden rounded-3xl border border-cyan-400/30 bg-[#050915] shadow-[0_24px_55px_rgba(0,0,0,0.68)]">
          {/* LIVE POSITION TICKER (1ST / 2ND / 3RD) + RACE CLOCK */}
          <div className="pointer-events-none absolute inset-x-3 top-2.5 z-20 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/75 px-2.5 py-1 backdrop-blur-md">
              {topThreeRunners.map((runner, idx) => (
                <div key={runner.id} className="flex items-center gap-1 text-[10.5px]">
                  <span className="font-mono text-[9.5px] font-black text-amber-300">
                    {idx === 0 ? '1ST' : idx === 1 ? '2ND' : '3RD'}
                  </span>
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: runner.primaryHex }}
                  />
                  <span className="font-black text-white">{runner.tag}</span>
                  {idx < 2 && <span className="mx-0.5 text-slate-500">›</span>}
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 rounded-xl border border-cyan-400/30 bg-black/75 px-2.5 py-1 font-mono text-[11px] font-black text-cyan-200 backdrop-blur-md tabular-nums">
              {phase === 'photo-freeze' ? (
                <span className="flex items-center gap-1 text-rose-300">
                  <Camera className={`h-3.5 w-3.5 ${reducedMotion ? '' : 'animate-pulse'}`} />
                  PHOTO FREEZE
                </span>
              ) : (
                <span className="flex items-center gap-1">
                  <Gauge className="h-3.5 w-3.5 text-cyan-300" />
                  {raceClockSec.toFixed(2)}s
                </span>
              )}
            </div>
          </div>

          {/* OUT-OF-FLOW SETTLEMENT / PHOTO-FINISH BANNER */}
          <AnimatePresence>
            {calloutBanner && phase === 'settled' && (
              <motion.div
                key={calloutBanner.headline}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: reducedMotion ? 0 : 0.2 }}
                className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center"
              >
                <div
                  className={`flex max-w-full flex-col items-center rounded-2xl border px-4 py-1.5 text-center shadow-[0_12px_30px_rgba(0,0,0,0.75)] backdrop-blur-md ${
                    calloutBanner.tone === 'mega'
                      ? 'border-[#fde047] bg-gradient-to-r from-amber-950/95 via-fuchsia-950/95 to-cyan-950/95 text-[#fef08a]'
                      : calloutBanner.tone === 'win'
                        ? 'border-emerald-300/80 bg-emerald-950/92 text-emerald-100'
                        : 'border-rose-400/75 bg-slate-950/92 text-rose-100'
                  }`}
                >
                  <span className="text-xs font-black uppercase tracking-[0.14em] sm:text-sm">
                    {calloutBanner.headline}
                  </span>
                  <span className="text-[10.5px] font-semibold opacity-90">
                    {calloutBanner.subline}
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <canvas
            ref={canvasRef}
            data-testid="cyber-derby-canvas"
            aria-label="Cyber Derby Live 6-Lane Neon Race Track"
            className="block h-[370px] w-full sm:h-[430px] lg:h-[465px]"
          />
        </div>

        {/* BETTING MARKET TABS + 6-STEED ODDS BOARD */}
        <div className="rounded-2xl border border-cyan-400/20 bg-[#080f20]/95 p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            {/* BET TYPE SWITCHER */}
            <div className="inline-flex max-w-full flex-wrap rounded-xl border border-white/10 bg-black/50 p-1 sm:flex-nowrap">
              {(
                [
                  { id: 'win', label: 'Win (1st)', sub: '2.2×–18.5×' },
                  { id: 'place', label: 'Place (Top 2)', sub: 'Safer Hit' },
                  { id: 'exacta', label: 'Exacta (1st→2nd)', sub: 'Up to 120×' },
                ] as const
              ).map((tab) => {
                const active = betType === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    disabled={isRunning}
                    data-testid={`derby-market-${tab.id}`}
                    onClick={() => {
                      playSound('click')
                      setBetType(tab.id)
                    }}
                    className={`rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-50 sm:px-3 ${
                      active
                        ? 'bg-gradient-to-r from-cyan-500/30 to-fuchsia-500/30 text-white ring-1 ring-cyan-300/60'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-[11px] font-black leading-none">{tab.label}</div>
                    <div className="mt-0.5 text-[9px] font-semibold opacity-80">{tab.sub}</div>
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleNextRaceCard}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-[11px] font-bold text-slate-200 transition hover:bg-white/[0.08] disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>New Race Odds</span>
            </button>
          </div>

          {/* 6 CYBER-STEED SELECTION CARDS */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {lineup.map((runner) => {
              const isFirst = firstPick === runner.id
              const isSecond = betType === 'exacta' && secondRunner.id === runner.id
              const displayOdds =
                betType === 'place'
                  ? oddsPayoutMultiplier(runner.placeOdds, BASE_RTP_PCT / 100, oddsMode)
                  : oddsPayoutMultiplier(runner.winOdds, BASE_RTP_PCT / 100, oddsMode)

              return (
                <div
                  key={runner.id}
                  data-testid={`derby-runner-${runner.id}`}
                  className={`flex items-center justify-between gap-2 rounded-2xl border p-2.5 transition ${
                    isFirst
                      ? 'border-cyan-300/85 bg-cyan-950/45 shadow-[0_0_20px_rgba(34,211,238,0.2)]'
                      : isSecond
                        ? 'border-fuchsia-300/80 bg-fuchsia-950/35 shadow-[0_0_18px_rgba(244,114,182,0.2)]'
                        : 'border-white/10 bg-black/35 hover:border-white/25'
                  }`}
                >
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => {
                      triggerHaptic('tap')
                      playSound('chip')
                      setFirstPick(runner.id)
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-not-allowed"
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border font-mono text-sm font-black text-slate-950 shadow"
                      style={{
                        backgroundColor: runner.primaryHex,
                        borderColor: runner.secondaryHex,
                      }}
                    >
                      {runner.lane}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-black text-white">
                          {runner.name}
                        </span>
                        {isFirst && (
                          <span className="rounded bg-cyan-400/25 px-1.5 py-0.5 text-[9px] font-black text-cyan-200">
                            {betType === 'exacta' ? '1ST' : 'PICK'}
                          </span>
                        )}
                        {isSecond && (
                          <span className="rounded bg-fuchsia-400/25 px-1.5 py-0.5 text-[9px] font-black text-fuchsia-200">
                            2ND
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] text-slate-400">
                        <span>Stamina {runner.staminaRating}</span>
                        <span>·</span>
                        <span className="text-amber-300">
                          {'★'.repeat(runner.formRating)}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="font-mono text-sm font-black text-[#fde68a] tabular-nums">
                      {displayOdds.toFixed(2)}×
                    </span>
                    {betType === 'exacta' && !isFirst && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => {
                          triggerHaptic('tap')
                          playSound('chip')
                          setSecondPick(runner.id)
                        }}
                        className={`rounded-md border px-2 py-0.5 text-[9.5px] font-black uppercase transition ${
                          isSecond
                            ? 'border-fuchsia-300 bg-fuchsia-500/30 text-fuchsia-100'
                            : 'border-white/15 bg-white/[0.05] text-slate-300 hover:border-fuchsia-300/60'
                        }`}
                      >
                        {isSecond ? '2nd Locked' : 'Set 2nd'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* DESKTOP STAKE & LAUNCH CONTROLS */}
          <div className="mt-4 hidden flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-400/20 bg-black/55 px-3.5 py-2.5 md:flex">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400">
                  Stake
                </span>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, Math.floor(balance))}
                  step={1}
                  disabled={isRunning}
                  value={stake}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (Number.isFinite(v) && v >= 0) setStake(v)
                  }}
                  className="h-9 w-24 rounded-xl border border-white/15 bg-slate-950 px-2.5 font-mono text-xs font-black text-white focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1">
                {QUICK_STAKES.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    disabled={isRunning}
                    onClick={() => {
                      playSound('chip')
                      setStake(amt)
                    }}
                    className={`h-8 rounded-lg border px-2 font-mono text-[11px] font-black transition ${
                      stake === amt
                        ? 'border-cyan-300 bg-cyan-400/20 text-cyan-100'
                        : 'border-white/12 bg-white/[0.04] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {amt >= 1000 ? `${amt / 1000}K` : amt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {betType === 'exacta'
                    ? `${firstRunner.tag} → ${secondRunner.tag}`
                    : `${betType.toUpperCase()} · ${firstRunner.name}`}
                </div>
                <div className="font-mono text-xs font-black text-emerald-300 tabular-nums">
                  {previewMultiplier.toFixed(2)}× → {formatCompactGc(potentialReturn)} GC
                </div>
              </div>

              <button
                type="button"
                data-testid="derby-start-btn"
                disabled={isRunning || stake < 1 || stake > balance}
                onClick={handleStartRace}
                className="gampo-cta-primary inline-flex h-11 min-w-[200px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-black uppercase tracking-wider shadow-[0_8px_24px_rgba(0,231,1,0.32)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
              >
                <Zap className="h-4 w-4" />
                <span>
                  {isRunning ? 'RACING...' : `RACE · ${formatCompactGc(stake)}`}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* RECENT PODIUM RESULTS LOG */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-black/45 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-[0.16em] text-cyan-200">
                <Trophy className="h-3.5 w-3.5 text-[#fde68a]" />
                Latest Podium &amp; Photo Finishes ({history.length})
              </span>
              {lastSettlement && (
                <span
                  className={`font-mono text-[10.5px] font-black ${
                    lastSettlement.won ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  Last: {lastSettlement.won ? `+${formatCompactGc(lastSettlement.net)}` : formatCompactGc(lastSettlement.net)}
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              {history.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  Start Race #1 to record live podium finishes, photo-finish gaps, and Exacta hits.
                </p>
              ) : (
                history.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5 truncate">
                      <span className="font-mono text-[10px] font-black text-slate-400">
                        #{item.raceNumber}
                      </span>
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: item.winner.primaryHex }}
                      />
                      <span className="truncate font-bold text-white">{item.winner.name}</span>
                      <span className="text-slate-500">›</span>
                      <span className="truncate text-slate-300">{item.runnerUp.tag}</span>
                      {item.photoFinish && (
                        <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[9px] font-black text-rose-200">
                          PHOTO +{(item.marginMs / 1000).toFixed(3)}s
                        </span>
                      )}
                    </div>
                    <span
                      className={`shrink-0 font-mono text-[11px] font-black tabular-nums ${
                        item.net > 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {item.net > 0 ? `+${formatCompactGc(item.net)}` : formatCompactGc(item.net)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-black/45 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-[0.16em] text-fuchsia-200">
              <Crown className="h-3.5 w-3.5 text-fuchsia-300" />
              Live Exacta Quick Matrix (Top Pairings)
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {lineup
                .filter((r) => r.id !== firstPick)
                .map((partner) => {
                  const exMult = oddsPayoutMultiplier(
                    computeExactaOdds(firstRunner, partner, BASE_RTP_PCT),
                    BASE_RTP_PCT / 100,
                    oddsMode,
                  )
                  const activePair = betType === 'exacta' && secondRunner.id === partner.id
                  return (
                    <button
                      key={`ex-${partner.id}`}
                      type="button"
                      disabled={isRunning}
                      onClick={() => {
                        triggerHaptic('tap')
                        playSound('chip')
                        setBetType('exacta')
                        setSecondPick(partner.id)
                      }}
                      className={`flex items-center justify-between rounded-xl border px-2 py-1.5 text-[10.5px] transition ${
                        activePair
                          ? 'border-fuchsia-300 bg-fuchsia-500/25 text-white'
                          : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-fuchsia-400/50'
                      }`}
                    >
                      <span className="truncate font-bold">
                        {firstRunner.lane}→{partner.lane} {partner.tag}
                      </span>
                      <span className="font-mono font-black text-[#fde68a] tabular-nums">
                        {exMult.toFixed(1)}×
                      </span>
                    </button>
                  )
                })}
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400">
              <Flame className="h-3 w-3 text-amber-300" />
              Tap any Exacta box to lock 1st → 2nd order (calibrated ~96.0% RTP, capped at 120×).
            </p>
          </div>
        </div>
      </div>

      {/* STICKY < md MOBILE THUMB DOCK */}
      <div
        data-mobile-thumb-bar="derby-live-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.68)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-5 gap-1" role="group" aria-label="Quick stake amounts">
          {QUICK_STAKES.map((amt) => (
            <button
              key={`derby-m-st-${amt}`}
              type="button"
              disabled={isRunning}
              onClick={() => {
                triggerHaptic('tap')
                playSound('chip')
                setStake(amt)
              }}
              className={`h-7 rounded-lg border font-mono text-[10px] font-black tabular-nums transition active:scale-95 disabled:opacity-45 ${
                stake === amt
                  ? 'border-cyan-300 bg-cyan-400/20 text-cyan-100'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {amt >= 1000 ? `${amt / 1000}K` : amt}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between px-1 text-[10px] font-bold text-slate-300">
          <span className="truncate">
            {betType === 'exacta'
              ? `EXACTA: #${firstRunner.lane} ${firstRunner.tag} → #${secondRunner.lane} ${secondRunner.tag}`
              : `${betType.toUpperCase()}: #${firstRunner.lane} ${firstRunner.name}`}
          </span>
          <span className="shrink-0 font-mono font-black text-emerald-300 tabular-nums">
            {previewMultiplier.toFixed(2)}× ({formatCompactGc(potentialReturn)})
          </span>
        </div>

        <button
          type="button"
          disabled={isRunning || stake < 1 || stake > balance}
          onClick={handleStartRace}
          className="gampo-cta-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {isRunning ? 'RACE IN PROGRESS...' : `START DERBY · ${formatCompactGc(stake)}`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug={GAME_SLUG}
        gameTitle="Cyber Derby Live"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}

export default CyberDerbyGame
