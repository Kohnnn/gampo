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
// High-DPI 60fps Canvas Cyber Horse Racing Renderer Helpers
// ---------------------------------------------------------------------------

interface TurfSpark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  color: string
  size: number
}

interface SkylineBuilding {
  xNorm: number
  wNorm: number
  hNorm: number
  accent: string
}

// Pure deterministic cyberpunk skyline (zero non-deterministic calls)
const SKYLINE: readonly SkylineBuilding[] = Array.from({ length: 24 }, (_, idx) => {
  const h1 = Math.abs(Math.sin(idx * 17.3 + 2.1) * 43758.5453) % 1
  const h2 = Math.abs(Math.sin(idx * 41.7 + 0.9) * 19283.1234) % 1
  const accents = ['#22d3ee', '#a855f7', '#f472b6', '#10b981', '#facc15']
  return {
    xNorm: idx / 24,
    wNorm: 0.032 + h1 * 0.025,
    hNorm: 0.25 + h2 * 0.58,
    accent: accents[idx % accents.length],
  }
})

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

function paintCyberSteed(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  runner: DerbyRunner,
  stridePhase: number,
  surging: boolean,
  isSelected: boolean,
  rankPos: number,
) {
  ctx.save()
  ctx.translate(x, y)

  // Soft neon underglow shadow on cyber turf
  const glowGrad = ctx.createRadialGradient(-4, 13, 2, -4, 13, surging ? 34 : 24)
  glowGrad.addColorStop(0, runner.glowRgba)
  glowGrad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glowGrad
  ctx.beginPath()
  ctx.ellipse(-4, 13, surging ? 32 : 22, 7, 0, 0, Math.PI * 2)
  ctx.fill()

  // Stamina Surge plasma afterburner cone!
  if (surging) {
    const flameLen = 28 + Math.sin(stridePhase * 3) * 8
    const flameGrad = ctx.createLinearGradient(-16, -2, -16 - flameLen, -2)
    flameGrad.addColorStop(0, '#ffffff')
    flameGrad.addColorStop(0.35, runner.primaryHex)
    flameGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = flameGrad
    ctx.beginPath()
    ctx.moveTo(-16, -8)
    ctx.lineTo(-16 - flameLen, -2)
    ctx.lineTo(-16, 4)
    ctx.closePath()
    ctx.fill()
  }

  // Streaming holographic plasma tail
  ctx.beginPath()
  ctx.moveTo(-17, -4)
  ctx.quadraticCurveTo(
    -26,
    -7 + Math.sin(stridePhase * 1.8) * 4,
    -33 - (surging ? 8 : 0),
    -1 + Math.cos(stridePhase * 1.6) * 3,
  )
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = surging ? 3.2 : 2.2
  ctx.lineCap = 'round'
  ctx.stroke()

  // Articulated 4 galloping cyber-legs
  const legDefs: ReadonlyArray<[number, number, number, number]> = [
    [-12, 4, stridePhase, 0.72], // back far
    [-8, 4, stridePhase + 1.15, 1.0], // back near
    [9, 4, stridePhase + Math.PI, 0.72], // front far
    [13, 4, stridePhase + Math.PI + 1.1, 1.0], // front near
  ]

  for (const [hipX, hipY, ph, alpha] of legDefs) {
    const swing = Math.sin(ph) * 0.68
    const kneeX = hipX + Math.sin(swing) * 8
    const kneeY = hipY + Math.cos(swing) * 6.5
    const hoofX = kneeX + Math.sin(swing - 0.55) * 7.5
    const hoofY = kneeY + Math.cos(swing - 0.45) * 6.5

    ctx.strokeStyle = alpha < 0.9 ? 'rgba(148, 163, 184, 0.65)' : '#e2e8f0'
    ctx.lineWidth = alpha < 0.9 ? 2.1 : 2.6
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(hipX, hipY)
    ctx.lineTo(kneeX, kneeY)
    ctx.lineTo(hoofX, hoofY)
    ctx.stroke()

    // Glowing cyber hoof tip
    ctx.fillStyle = runner.primaryHex
    ctx.beginPath()
    ctx.arc(hoofX, hoofY, 1.8, 0, Math.PI * 2)
    ctx.fill()
  }

  // Sleek aerodynamic carbon horse torso
  const bodyGrad = ctx.createLinearGradient(-18, -10, 18, 6)
  bodyGrad.addColorStop(0, '#0f172a')
  bodyGrad.addColorStop(0.55, '#1e293b')
  bodyGrad.addColorStop(1, '#334155')
  ctx.fillStyle = bodyGrad
  ctx.beginPath()
  ctx.moveTo(-18, -2)
  ctx.quadraticCurveTo(-8, -10, 10, -8)
  ctx.lineTo(18, -14) // neck crest
  ctx.lineTo(26, -11) // muzzle
  ctx.lineTo(24, -6) // jaw
  ctx.lineTo(15, 2) // chest
  ctx.quadraticCurveTo(0, 6, -15, 4)
  ctx.closePath()
  ctx.fill()

  // Neon circuit spine trim along chassis
  ctx.strokeStyle = runner.primaryHex
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.moveTo(-16, -2)
  ctx.quadraticCurveTo(-2, -7, 13, -7)
  ctx.lineTo(20, -13)
  ctx.stroke()

  // Glowing visor eye on cyber-steed head
  ctx.fillStyle = runner.secondaryHex
  ctx.beginPath()
  ctx.arc(21.5, -10.5, 1.7, 0, Math.PI * 2)
  ctx.fill()

  // Neon saddlecloth with lane number
  ctx.fillStyle = runner.primaryHex
  ctx.fillRect(-7, -7.5, 11, 8)
  ctx.fillStyle = '#020617'
  ctx.font = '900 7.5px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(runner.lane), -1.5, -3.5)

  // Aero cyber-jockey crouched forward
  ctx.fillStyle = '#0f172a'
  ctx.beginPath()
  ctx.ellipse(0, -11.5, 6.5, 3.6, -0.25, 0, Math.PI * 2)
  ctx.fill()
  // Jockey helmet with neon visor
  ctx.fillStyle = runner.primaryHex
  ctx.beginPath()
  ctx.arc(6, -13.5, 3.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(6.5, -14.5, 2.8, 1.6)

  // Selected ticket beacon chevron above runner
  if (isSelected) {
    const bob = Math.sin(stridePhase * 1.4) * 2
    ctx.fillStyle = '#fde047'
    ctx.beginPath()
    ctx.moveTo(2, -23 + bob)
    ctx.lineTo(-3, -29 + bob)
    ctx.lineTo(7, -29 + bob)
    ctx.closePath()
    ctx.fill()
  }

  // Live rank tag for current leader
  if (rankPos === 1) {
    ctx.fillStyle = 'rgba(2, 6, 23, 0.82)'
    ctx.fillRect(28, -16, 22, 12)
    ctx.strokeStyle = '#fde047'
    ctx.lineWidth = 1
    ctx.strokeRect(28, -16, 22, 12)
    ctx.fillStyle = '#fde047'
    ctx.font = '900 8px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('1ST', 39, -10)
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

      // 1. Deep cyberpunk night stadium backdrop
      const skyH = Math.max(64, H * 0.22)
      const skyGrad = ctx.createLinearGradient(0, 0, 0, skyH)
      skyGrad.addColorStop(0, '#040714')
      skyGrad.addColorStop(0.65, '#0b1128')
      skyGrad.addColorStop(1, '#121b3a')
      ctx.fillStyle = skyGrad
      ctx.fillRect(0, 0, W, skyH)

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

      // Parallax stadium skyline scrolling smoothly with race progress
      const parallaxScroll = (leaderProg * 420) % W
      for (const b of SKYLINE) {
        const bx = ((b.xNorm * W - parallaxScroll * 0.35) % W + W) % W
        const bw = b.wNorm * W
        const bh = b.hNorm * (skyH - 12)
        ctx.fillStyle = '#070d20'
        ctx.fillRect(bx, skyH - bh, bw, bh)
        ctx.fillStyle = `${b.accent}55`
        ctx.fillRect(bx, skyH - bh, bw, 2)
      }

      // Stadium spotlight beams
      for (let i = 0; i < 4; i += 1) {
        const sx = W * (0.14 + i * 0.24)
        const sway = Math.sin(elapsedMs * 0.0014 + i * 1.7) * 24
        const beamGrad = ctx.createLinearGradient(sx, 0, sx + sway, skyH)
        beamGrad.addColorStop(0, 'rgba(56, 189, 248, 0.16)')
        beamGrad.addColorStop(1, 'rgba(56, 189, 248, 0)')
        ctx.fillStyle = beamGrad
        ctx.beginPath()
        ctx.moveTo(sx - 8, 0)
        ctx.lineTo(sx + 8, 0)
        ctx.lineTo(sx + sway + 44, skyH)
        ctx.lineTo(sx + sway - 44, skyH)
        ctx.closePath()
        ctx.fill()
      }

      // 2. Parallax neon stadium rail separating sky & turf
      const railH = 12
      ctx.fillStyle = '#0a1229'
      ctx.fillRect(0, skyH, W, railH)
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(0, skyH + 1)
      ctx.lineTo(W, skyH + 1)
      ctx.stroke()

      const chevronSpacing = 36
      const railShift = (leaderProg * 1850) % chevronSpacing
      ctx.fillStyle = 'rgba(34, 211, 238, 0.45)'
      for (let cx = -railShift; cx < W + chevronSpacing; cx += chevronSpacing) {
        ctx.fillRect(cx, skyH + 4, 14, 3)
      }

      // 3. 6-Lane Neon Cyber Turf
      const turfTop = skyH + railH
      const turfH = H - turfTop
      const laneH = turfH / 6
      const startX = Math.max(46, W * 0.085)
      const finishX = W - Math.max(38, W * 0.075)
      const trackSpan = Math.max(80, finishX - startX)

      for (let laneIdx = 0; laneIdx < 6; laneIdx += 1) {
        const y0 = turfTop + laneIdx * laneH
        const laneRunner = lineup[laneIdx]
        const isPicked =
          laneRunner.id === firstPick || (betType === 'exacta' && laneRunner.id === secondPick)

        // Alternating deep cyber-emerald / obsidian lane tint
        ctx.fillStyle = isPicked
          ? 'rgba(14, 48, 52, 0.92)'
          : laneIdx % 2 === 0
            ? '#061a1c'
            : '#082124'
        ctx.fillRect(0, y0, W, laneH)

        // Subtle colored lane highlight bar on left gate
        ctx.fillStyle = laneRunner.primaryHex
        ctx.fillRect(0, y0 + 2, 4, laneH - 4)

        // Lane number badge on starting gate
        ctx.fillStyle = 'rgba(2, 6, 23, 0.72)'
        ctx.fillRect(8, y0 + laneH / 2 - 9, 20, 18)
        ctx.strokeStyle = `${laneRunner.primaryHex}88`
        ctx.lineWidth = 1
        ctx.strokeRect(8, y0 + laneH / 2 - 9, 20, 18)
        ctx.fillStyle = laneRunner.primaryHex
        ctx.font = '900 10px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(laneIdx + 1), 18, y0 + laneH / 2)

        // Dashed glowing speed turf lines
        ctx.strokeStyle = isPicked
          ? `${laneRunner.primaryHex}44`
          : 'rgba(16, 185, 129, 0.16)'
        ctx.lineWidth = 1
        ctx.setLineDash([12, 16])
        ctx.lineDashOffset = leaderProg * 1400
        ctx.beginPath()
        ctx.moveTo(startX, y0 + laneH - 0.5)
        ctx.lineTo(W, y0 + laneH - 0.5)
        ctx.stroke()
        ctx.setLineDash([])
      }

      // 4. Distance Furlong Markers (200m, 400m, 600m) + Neon Finish Laser
      const markers = [
        { frac: 0.25, label: '600m' },
        { frac: 0.5, label: '400m' },
        { frac: 0.75, label: '200m' },
      ]
      for (const m of markers) {
        const mx = startX + trackSpan * m.frac
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(mx, turfTop)
        ctx.lineTo(mx, H)
        ctx.stroke()

        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)'
        ctx.font = '700 9px monospace'
        ctx.textAlign = 'center'
        ctx.fillText(m.label, mx, turfTop + 10)
      }

      // Glowing Finish Laser Line
      const laserActive = slowMoActive || leaderProg >= 0.92
      const laserGrad = ctx.createLinearGradient(finishX - 10, 0, finishX + 10, 0)
      laserGrad.addColorStop(0, 'rgba(244, 63, 94, 0)')
      laserGrad.addColorStop(0.5, laserActive ? 'rgba(251, 113, 133, 0.85)' : 'rgba(251, 113, 133, 0.42)')
      laserGrad.addColorStop(1, 'rgba(244, 63, 94, 0)')
      ctx.fillStyle = laserGrad
      ctx.fillRect(finishX - 10, turfTop, 20, turfH)

      ctx.strokeStyle = laserActive ? '#fff1f2' : '#fb7185'
      ctx.lineWidth = laserActive ? 2.4 : 1.5
      ctx.beginPath()
      ctx.moveTo(finishX, turfTop)
      ctx.lineTo(finishX, H)
      ctx.stroke()

      // Checkered mini header badge at finish laser
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)'
      ctx.fillRect(finishX - 24, turfTop + 2, 48, 14)
      ctx.strokeStyle = '#fb7185'
      ctx.lineWidth = 1
      ctx.strokeRect(finishX - 24, turfTop + 2, 48, 14)
      ctx.fillStyle = '#fecdd3'
      ctx.font = '900 8.5px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('FINISH', finishX, turfTop + 9)

      // 5. Update & draw neon hoof sparks (deterministic pseudo-dispersion for visuals)
      const activeSparks = sparksRef.current
      if (outcome && elapsedMs > 0 && leaderProg < 1.03) {
        for (const st of runnerStates) {
          sparkSeedRef.current += 1
          const seed = sparkSeedRef.current
          if (seed % (st.surging ? 1 : 2) === 0 && activeSparks.length < 140) {
            const sx = startX + st.progress * trackSpan - 12
            const sy = turfTop + (st.runner.lane - 0.5) * laneH + 10
            const hashA = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1
            const hashB = Math.abs(Math.cos(seed * 78.233) * 24634.6345) % 1
            activeSparks.push({
              x: sx,
              y: sy,
              vx: -(1.6 + hashA * (st.surging ? 3.8 : 2.1)),
              vy: -(0.3 + hashB * 1.4),
              life: 0,
              maxLife: 16 + hashA * 14,
              color: st.surging ? '#ffffff' : st.runner.primaryHex,
              size: st.surging ? 2.4 : 1.7,
            })
          }
        }
      }

      for (let i = activeSparks.length - 1; i >= 0; i -= 1) {
        const sp = activeSparks[i]
        sp.x += sp.vx * (slowMoActive ? 0.35 : 1)
        sp.y += sp.vy * (slowMoActive ? 0.35 : 1)
        sp.vy += 0.08
        sp.life += slowMoActive ? 0.45 : 1
        if (sp.life >= sp.maxLife) {
          activeSparks.splice(i, 1)
          continue
        }
        const alpha = Math.max(0, 1 - sp.life / sp.maxLife)
        ctx.globalAlpha = alpha
        ctx.fillStyle = sp.color
        ctx.beginPath()
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1

      // 6. Paint all 6 Cyber-Steeds!
      for (const st of runnerStates) {
        const rx = startX + st.progress * trackSpan
        const ry = turfTop + (st.runner.lane - 0.5) * laneH + 1
        const stridePhase = outcome
          ? (elapsedMs / 1000) * (st.surging ? 21 : 15) + st.runner.lane * 1.1
          : st.runner.lane * 0.8
        const isSelected =
          st.runner.id === firstPick || (betType === 'exacta' && st.runner.id === secondPick)

        paintCyberSteed(
          ctx,
          rx,
          ry,
          st.runner,
          stridePhase,
          st.surging,
          isSelected,
          outcome ? (rankMap.get(st.runner.id) ?? 6) : 0,
        )
      }

      // 7. Slow-Mo Photo-Finish Vignette & Camera Flash
      if (slowMoActive) {
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.72)'
        ctx.lineWidth = 3
        ctx.strokeRect(1.5, 1.5, W - 3, H - 3)
      }

      if (freezeFlashAlpha > 0.01) {
        ctx.fillStyle = `rgba(255, 255, 255, ${freezeFlashAlpha * 0.58})`
        ctx.fillRect(0, 0, W, H)
      }

      // Subtle race progress indicator bar at very bottom of canvas
      const pct = Math.min(1, elapsedMs / Math.max(1, leaderFinishMs))
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)'
      ctx.fillRect(0, H - 4, W, 4)
      const barGrad = ctx.createLinearGradient(0, 0, W * pct, 0)
      barGrad.addColorStop(0, '#22d3ee')
      barGrad.addColorStop(0.5, '#a855f7')
      barGrad.addColorStop(1, '#fb7185')
      ctx.fillStyle = barGrad
      ctx.fillRect(0, H - 4, W * pct, 4)
    },
    [betType, firstPick, lineup, secondPick],
  )

  // Redraw idle/settled scene on lineup or selection change & resize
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
    drawCurrent()
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(drawCurrent)
    ro.observe(canvas)
    return () => ro.disconnect()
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
                  <Camera className="h-3.5 w-3.5 animate-pulse" />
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
                initial={{ opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.2 }}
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
            className="block h-[330px] w-full sm:h-[390px]"
          />
        </div>

        {/* BETTING MARKET TABS + 6-STEED ODDS BOARD */}
        <div className="rounded-2xl border border-cyan-400/20 bg-[#080f20]/95 p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            {/* BET TYPE SWITCHER */}
            <div className="inline-flex rounded-xl border border-white/10 bg-black/50 p-1">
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
                    className={`rounded-lg px-3 py-1.5 text-left transition disabled:opacity-50 ${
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
