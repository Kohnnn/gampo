import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flame, RefreshCw, Sparkles, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { nextFloat, nextInt, nextRoll } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { pentatonicRateForStep, playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const GAME_SLUG = 'lightning-plinko' as GameSlug
const BASE_RTP_PCT = 97.2
const STRICT_MAX_MULTIPLIER = 2500

export type LightningPlinkoRisk = 'low' | 'medium' | 'high'
export type LightningPlinkoRows = 12 | 16

const RISKS: readonly LightningPlinkoRisk[] = ['low', 'medium', 'high']
const ROW_OPTIONS: readonly LightningPlinkoRows[] = [12, 16]
const BALL_BURSTS = [1, 5, 10, 25] as const

const LP_MARIMBA_PENTATONIC_HZ = [
  523.25, 587.33, 659.25, 783.99, 880.0,
  1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0,
] as const

let lpMarimbaCtx: AudioContext | null = null

function playLpMarimbaTone(step: number, pan: number, muted: boolean, volume: number) {
  if (muted || volume <= 0 || typeof window === 'undefined') return
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return
    if (!lpMarimbaCtx) lpMarimbaCtx = new AudioCtor()
    if (lpMarimbaCtx.state === 'suspended') {
      void lpMarimbaCtx.resume().catch(() => {})
    }
    const ctx = lpMarimbaCtx
    const now = ctx.currentTime
    const freq = LP_MARIMBA_PENTATONIC_HZ[Math.max(0, Math.min(LP_MARIMBA_PENTATONIC_HZ.length - 1, step))]
    const osc = ctx.createOscillator()
    const over = ctx.createOscillator()
    const gain = ctx.createGain()
    const overGain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, now)
    over.type = 'triangle'
    over.frequency.setValueAtTime(freq * 4, now)
    const peak = Math.min(0.11, volume * 0.12)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(peak, now + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.13)
    overGain.gain.setValueAtTime(peak * 0.28, now)
    overGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.032)
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner()
      panner.pan.setValueAtTime(Math.max(-0.7, Math.min(0.7, pan)), now)
      osc.connect(gain)
      over.connect(overGain)
      overGain.connect(gain)
      gain.connect(panner)
      panner.connect(ctx.destination)
    } else {
      osc.connect(gain)
      over.connect(overGain)
      overGain.connect(gain)
      gain.connect(ctx.destination)
    }
    osc.start(now)
    over.start(now)
    osc.stop(now + 0.14)
    over.stop(now + 0.04)
  } catch {
    // Optional WebAudio marimba layer
  }
}

/**
 * Calibrated Strict-mode base pocket tables (expected Strict RTP ~97.1–97.2%
 * inclusive of 3–5 Lightning Bumper Pegs and 2,500× Strict max win cap).
 */
export const LIGHTNING_PLINKO_BASE_MULTIPLIERS: Record<
  LightningPlinkoRows,
  Record<LightningPlinkoRisk, readonly number[]>
> = {
  12: {
    low: [4.05, 1.21, 0.65, 0.57, 0.45, 0.4, 0.2, 0.4, 0.45, 0.57, 0.65, 1.21, 4.05],
    medium: [13.6, 4.53, 1.65, 0.82, 0.45, 0.25, 0.12, 0.25, 0.45, 0.82, 1.65, 4.53, 13.6],
    high: [66.85, 9.44, 3.18, 0.79, 0.28, 0.1, 0.1, 0.1, 0.28, 0.79, 3.18, 9.44, 66.85],
  },
  16: {
    low: [7.4, 4.16, 0.92, 0.65, 0.65, 0.55, 0.51, 0.46, 0.23, 0.46, 0.51, 0.55, 0.65, 0.65, 0.92, 4.16, 7.4],
    medium: [51.58, 19.23, 4.69, 2.34, 1.41, 0.7, 0.47, 0.23, 0.14, 0.23, 0.47, 0.7, 1.41, 2.34, 4.69, 19.23, 51.58],
    high: [477.5, 62.07, 12.41, 4.3, 1.91, 0.95, 0.1, 0.1, 0.1, 0.1, 0.1, 0.95, 1.91, 4.3, 12.41, 62.07, 477.5],
  },
}

export const LIGHTNING_BUMPER_TIERS = [2, 3, 5, 10, 25, 50] as const
type LightningBumperTier = (typeof LIGHTNING_BUMPER_TIERS)[number]

const BUMPER_CUMULATIVE_WEIGHTS: ReadonlyArray<{ mult: LightningBumperTier; cum: number }> = [
  { mult: 2, cum: 0.64 },
  { mult: 3, cum: 0.86 },
  { mult: 5, cum: 0.95 },
  { mult: 10, cum: 0.982 },
  { mult: 25, cum: 0.995 },
  { mult: 50, cum: 1.0 },
]

export interface LightningBumper {
  id: string
  /** Pyramid row index in [4, rows - 1] */
  row: number
  /** Reachable path column index k in [0, row] (visual peg col = k + 1) */
  pathCol: number
  multiplier: LightningBumperTier
  spawnMs: number
}

interface ActiveLightningBall {
  id: string
  directions: Array<0 | 1>
  bucket: number
  baseMultiplier: number
  lightningMultiplier: number
  finalMultiplier: number
  stake: number
  bumperHitsByRow: Record<number, LightningBumperTier>
  step: number
  t: number
  chargedMult: number
  hitCount: number
  trail: Array<{ x: number; y: number }>
  sampleAccumMs: number
}

interface ElectricArcEffect {
  x: number
  y: number
  multiplier: number
  ageMs: number
  durationMs: number
  seed: number
  rays: number
}

interface PinRippleEffect {
  row: number
  visualCol: number
  ageMs: number
  durationMs: number
  electric: boolean
}

interface FloatingCalloutEffect {
  x: number
  y: number
  label: string
  color: string
  ageMs: number
  durationMs: number
}

interface PocketBounceState {
  bounce: number
  flash: number
  electric: boolean
}

interface HistoryTapeItem {
  id: string
  finalMultiplier: number
  baseMultiplier: number
  lightningMultiplier: number
  bucket: number
  totalBuckets: number
  colorHex: string
  payout: number
}

const RISK_ACCENT: Record<LightningPlinkoRisk, { ball: string; trail: string; glow: string }> = {
  low: { ball: '#22d3ee', trail: '#38bdf8', glow: 'rgba(34, 211, 238, 0.65)' },
  medium: { ball: '#facc15', trail: '#fbbf24', glow: 'rgba(250, 204, 21, 0.68)' },
  high: { ball: '#fb7185', trail: '#f43f5e', glow: 'rgba(244, 63, 94, 0.72)' },
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function bumperTierPalette(mult: number): { fill: string; ring: string; glow: string; text: string } {
  if (mult >= 50) {
    return { fill: '#fef08a', ring: '#f59e0b', glow: '#facc15', text: '#1c1202' }
  }
  if (mult >= 25) {
    return { fill: '#f0abfc', ring: '#e879f9', glow: '#d946ef', text: '#240529' }
  }
  if (mult >= 10) {
    return { fill: '#fde047', ring: '#eab308', glow: '#facc15', text: '#1a1203' }
  }
  if (mult >= 5) {
    return { fill: '#67e8f9', ring: '#06b6d4', glow: '#22d3ee', text: '#041e26' }
  }
  if (mult >= 3) {
    return { fill: '#7dd3fc', ring: '#38bdf8', glow: '#0ea5e9', text: '#051a2e' }
  }
  return { fill: '#a5f3fc', ring: '#22d3ee', glow: '#06b6d4', text: '#041a21' }
}

function pocketHeatHex(bucketIndex: number, totalBuckets: number): string {
  const edge =
    Math.abs(bucketIndex - (totalBuckets - 1) / 2) / Math.max(1, (totalBuckets - 1) / 2)
  if (edge < 0.5) {
    const t = edge * 2
    const r = 255
    const g = Math.round(206 - t * 86)
    const b = Math.round(24 - t * 24)
    return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
  }
  const t = (edge - 0.5) * 2
  const r = 255
  const g = Math.round(120 * (1 - t))
  const b = Math.round(t * 78)
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

function formatMult(mult: number): string {
  if (mult >= 100) return `${Math.round(mult).toLocaleString('en-US')}×`
  if (Number.isInteger(mult)) return `${mult}×`
  return `${Number(mult.toFixed(2))}×`
}

function sampleBumperTier(scope: string): LightningBumperTier {
  const u = nextFloat(scope)
  for (const entry of BUMPER_CUMULATIVE_WEIGHTS) {
    if (u < entry.cum) return entry.mult
  }
  return 50
}

/**
 * Generates 3 to 5 distinct glowing Lightning Bumper Pegs on interior reachable
 * pyramid pegs (rows 4..rows-1) via provably fair RNG.
 */
export function generateLightningBumpers(
  rows: LightningPlinkoRows,
  roundSeq: number,
): LightningBumper[] {
  const countRoll = nextFloat(`lightning-plinko:bumper-count:${rows}:${roundSeq}`)
  const count = countRoll < 0.45 ? 3 : countRoll < 0.8 ? 4 : 5

  const pool: Array<{ row: number; pathCol: number }> = []
  for (let r = 4; r < rows; r += 1) {
    for (let k = 0; k <= r; k += 1) {
      pool.push({ row: r, pathCol: k })
    }
  }

  const chosen: LightningBumper[] = []
  const used = new Set<string>()
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  let attempt = 0

  while (chosen.length < count && attempt < 64 && pool.length > 0) {
    attempt += 1
    const idx = nextInt(`lightning-plinko:bumper-pos:${rows}:${roundSeq}:${attempt}`, pool.length)
    const candidate = pool[idx]
    const key = `${candidate.row}:${candidate.pathCol}`
    if (used.has(key)) continue
    used.add(key)
    const multiplier = sampleBumperTier(
      `lightning-plinko:bumper-mult:${rows}:${roundSeq}:${chosen.length}`,
    )
    chosen.push({
      id: `lb-${roundSeq}-${candidate.row}-${candidate.pathCol}`,
      row: candidate.row,
      pathCol: candidate.pathCol,
      multiplier,
      spawnMs: now,
    })
  }

  return chosen.sort((a, b) => a.row - b.row || a.pathCol - b.pathCol)
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${GAME_SLUG}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function computeBoardGeometry(w: number, h: number, rows: LightningPlinkoRows) {
  const bottomCols = rows + 2
  const horizontalPad = Math.max(10, w * 0.03)
  const maxBoardW = Math.min(w - horizontalPad * 2, 740)
  const dxByW = maxBoardW / Math.max(1, bottomCols - 1)
  const topMargin = Math.max(24, h * 0.06)
  const bucketAreaH = Math.max(42, Math.min(54, h * 0.115))
  const availablePegH = Math.max(170, h - topMargin - bucketAreaH - 16)
  const dyByH = availablePegH / Math.max(1, rows)
  const dx = clampNum(Math.min(dxByW, dyByH * 1.18), 16, 52)
  const dy = clampNum(Math.min(dyByH, dx * 0.9), 15, 42)
  const totalPyramidH = (rows - 1) * dy
  const totalVisualH = totalPyramidH + dy * 0.9 + bucketAreaH
  const topY = Math.max(22, (h - totalVisualH) / 2 + 8)
  const pegRadius = clampNum(dx * 0.125, 2.5, 4.8)
  const bumperRadius = clampNum(dx * 0.34, 6.2, 13.5)
  const ballRadius = clampNum(dx * 0.22, 4.2, 8)
  const bucketY = topY + rows * dy + 2
  const bucketH = clampNum(dx * 0.84, 24, 34)
  return { cx: w / 2, topY, dx, dy, pegRadius, bumperRadius, ballRadius, bucketY, bucketH }
}

/** Deterministic pseudo-noise helper strictly for jagged lightning bolt vertices (non-outcome). */
function deterministicBoltOffset(seed: number, step: number): number {
  const raw = Math.sin(seed * 12.9898 + step * 78.233) * 43758.5453
  return (raw - Math.floor(raw)) * 2 - 1
}

export function LightningPlinkoGame() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)

  const [risk, setRisk] = useState<LightningPlinkoRisk>('medium')
  const [rows, setRows] = useState<LightningPlinkoRows>(12)
  const [balls, setBalls] = useState<(typeof BALL_BURSTS)[number]>(1)
  const [inFlight, setInFlight] = useState(0)
  const [bumpers, setBumpers] = useState<LightningBumper[]>(() => generateLightningBumpers(12, 1))
  const [historyTape, setHistoryTape] = useState<HistoryTapeItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bucketHits, setBucketHits] = useState<Record<number, number>>({})
  const [lastLanded, setLastLanded] = useState<{
    bucket: number
    finalMultiplier: number
    lightningMultiplier: number
  } | null>(null)
  const [stormBanner, setStormBanner] = useState<string | null>(null)
  const [barrageAlert, setBarrageAlert] = useState<string | null>(null)
  const [burstTelemetry, setBurstTelemetry] = useState<{
    totalBalls: number
    landedBalls: number
    totalStake: number
    totalReturn: number
  } | null>(null)
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(
    null,
  )
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)

  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const soundMuted = useWalletStore((s) => s.soundMuted)
  const volume = useWalletStore((s) => s.volume)

  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const baseMultipliers = useMemo(
    () =>
      LIGHTNING_PLINKO_BASE_MULTIPLIERS[rows][risk].map((m) =>
        oddsMode === 'strict' ? m : oddsPayoutMultiplier(m, BASE_RTP_PCT / 100, oddsMode),
      ),
    [rows, risk, oddsMode],
  )

  const maxDisplayMultiplier = useMemo(
    () =>
      oddsMode === 'strict'
        ? STRICT_MAX_MULTIPLIER
        : Math.round(oddsPayoutMultiplier(STRICT_MAX_MULTIPLIER, BASE_RTP_PCT / 100, oddsMode)),
    [oddsMode],
  )

  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const roundSeqRef = useRef(1)
  const dropSeqRef = useRef(0)
  const outcomeSeqRef = useRef(0)
  const lastSoundMsRef = useRef(0)
  const alertTimerRef = useRef<number | null>(null)
  const stormTimerRef = useRef<number | null>(null)
  const burstTimersRef = useRef<number[]>([])

  const activeBallsRef = useRef<ActiveLightningBall[]>([])
  const arcsRef = useRef<ElectricArcEffect[]>([])
  const ripplesRef = useRef<PinRippleEffect[]>([])
  const calloutsRef = useRef<FloatingCalloutEffect[]>([])
  const pocketStatesRef = useRef<PocketBounceState[]>([])
  const bumpersRef = useRef<LightningBumper[]>(bumpers)
  const rowsRef = useRef<LightningPlinkoRows>(rows)
  const riskRef = useRef<LightningPlinkoRisk>(risk)
  const baseMultsRef = useRef<readonly number[]>(baseMultipliers)
  const turboRef = useRef<boolean>(turboMode)
  const reducedMotionRef = useRef<boolean>(reducedMotion)
  const soundMutedRef = useRef<boolean>(soundMuted)
  const volumeRef = useRef<number>(volume)
  const dropBatchesRef = useRef<
    Map<string, { remaining: number; stake: number; payout: number }>
  >(new Map())
  const autoPendingRef = useRef<{
    ids: Set<string>
    stake: number
    payout: number
    resolve: (res: { profit: number; won: boolean }) => void
  } | null>(null)

  bumpersRef.current = bumpers
  rowsRef.current = rows
  riskRef.current = risk
  baseMultsRef.current = baseMultipliers
  turboRef.current = turboMode
  reducedMotionRef.current = reducedMotion
  soundMutedRef.current = soundMuted
  volumeRef.current = volume

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    lastStakeRef.current = safe
    setStrategyStake(safe)
  }, [])

  const showAlert = useCallback((msg: string) => {
    setBarrageAlert(msg)
    if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current)
    alertTimerRef.current = window.setTimeout(() => {
      setBarrageAlert(null)
      alertTimerRef.current = null
    }, 2400)
  }, [])

  const flashStormBanner = useCallback((msg: string) => {
    setStormBanner(msg)
    if (stormTimerRef.current !== null) window.clearTimeout(stormTimerRef.current)
    stormTimerRef.current = window.setTimeout(() => {
      setStormBanner(null)
      stormTimerRef.current = null
    }, 1800)
  }, [])

  // Refresh bumpers cleanly when rows or risk change (when idle)
  useEffect(() => {
    roundSeqRef.current += 1
    const fresh = generateLightningBumpers(rows, roundSeqRef.current)
    setBumpers(fresh)
    setBucketHits({})
    setLastLanded(null)
    pocketStatesRef.current = Array.from({ length: rows + 1 }, () => ({
      bounce: 0,
      flash: 0,
      electric: false,
    }))
  }, [rows, risk])

  useEffect(() => {
    return () => {
      burstTimersRef.current.forEach((id) => window.clearTimeout(id))
      burstTimersRef.current = []
      if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current)
      if (stormTimerRef.current !== null) window.clearTimeout(stormTimerRef.current)
    }
  }, [])

  const settleBall = useCallback(
    (ball: ActiveLightningBall) => {
      setInFlight((c) => Math.max(0, c - 1))
      const payout = round2(ball.stake * ball.finalMultiplier)
      creditReturn(payout, GAME_SLUG, {
        risk: riskRef.current,
        rows: rowsRef.current,
        bucket: ball.bucket,
        baseMultiplier: ball.baseMultiplier,
        lightningMultiplier: ball.lightningMultiplier,
        multiplier: ball.finalMultiplier,
      })

      const totalBuckets = rowsRef.current + 1
      const edgeDist = Math.abs(ball.bucket - (totalBuckets - 1) / 2)
      const bucketStep = Math.min(8, Math.round(edgeDist))
      playSound('plinkoBucket', { step: bucketStep })

      const hitThreshold = getBigWinThreshold('plinko')
      if (ball.finalMultiplier >= hitThreshold) {
        setBigWin({
          amount: payout,
          multiplier: ball.finalMultiplier,
          hitContext:
            ball.lightningMultiplier > 1
              ? `⚡ ${ball.lightningMultiplier}× LIGHTNING SURGE`
              : `EDGE POCKET ${formatMult(ball.finalMultiplier)}`,
          hitSubdetail: `Base ${formatMult(ball.baseMultiplier)} × ${ball.lightningMultiplier}× Bumpers`,
        })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else if (ball.lightningMultiplier > 1 && ball.finalMultiplier >= 2) {
        playSound('win')
        triggerHaptic('win')
      } else if (ball.finalMultiplier >= 2) {
        playSound('win', { volumeScale: 0.85 })
        triggerHaptic('win')
      }

      const colorHex = pocketHeatHex(ball.bucket, totalBuckets)
      setLastLanded({
        bucket: ball.bucket,
        finalMultiplier: ball.finalMultiplier,
        lightningMultiplier: ball.lightningMultiplier,
      })
      setBucketHits((prev) => ({
        ...prev,
        [ball.bucket]: (prev[ball.bucket] ?? 0) + 1,
      }))
      setBurstTelemetry((prev) =>
        prev
          ? {
              ...prev,
              landedBalls: Math.min(prev.totalBalls, prev.landedBalls + 1),
              totalReturn: round2(prev.totalReturn + payout),
            }
          : null,
      )
      setHistoryTape((prev) =>
        [
          {
            id: ball.id,
            finalMultiplier: ball.finalMultiplier,
            baseMultiplier: ball.baseMultiplier,
            lightningMultiplier: ball.lightningMultiplier,
            bucket: ball.bucket,
            totalBuckets,
            colorHex,
            payout,
          },
          ...prev,
        ].slice(0, 14),
      )

      const receipt = nextRoll(GAME_SLUG)
      const betResult: BetResult = {
        id: `lplinko-${receipt.nonce}-${ball.id}`,
        game: GAME_SLUG,
        stake: ball.stake,
        payout,
        net: round2(payout - ball.stake),
        multiplier: ball.finalMultiplier,
        won: payout >= ball.stake,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: {
          risk: riskRef.current,
          rows: rowsRef.current,
          bucket: ball.bucket,
          baseMultiplier: ball.baseMultiplier,
          lightningMultiplier: ball.lightningMultiplier,
        },
      }
      setResults((cur) => [betResult, ...cur].slice(0, 14))

      const pending = autoPendingRef.current
      if (pending && pending.ids.has(ball.id)) {
        pending.ids.delete(ball.id)
        pending.payout = round2(pending.payout + payout)
        if (pending.ids.size === 0) {
          autoPendingRef.current = null
          const net = round2(pending.payout - pending.stake)
          pending.resolve({ profit: net, won: net >= 0 })
        }
      }

      const batch = dropBatchesRef.current.get(ball.id)
      if (batch) {
        dropBatchesRef.current.delete(ball.id)
        batch.payout = round2(batch.payout + payout)
        batch.remaining -= 1
        if (batch.remaining <= 0) {
          const batchNet = round2(batch.payout - batch.stake)
          outcomeSeqRef.current += 1
          setLastOutcome({
            id: outcomeSeqRef.current,
            won: batchNet >= 0,
            profit: batchNet,
          })
        }
      }
    },
    [creditReturn],
  )

  const settleBallRef = useRef(settleBall)
  settleBallRef.current = settleBall

  // High-DPI RAF Canvas Physics + Electric Arc Particle Renderer
  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()

    const renderFrame = (now: number) => {
      const canvas = canvasRef.current
      const stage = stageRef.current
      if (canvas && stage) {
        const ctx = canvas.getContext('2d')
        if (ctx) {
          const dtMs = Math.min(44, Math.max(4, now - lastTs))
          lastTs = now

          const w = Math.max(240, Math.round(stage.clientWidth))
          const h = Math.max(300, Math.round(stage.clientHeight))
          const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
          const targetW = Math.round(w * dpr)
          const targetH = Math.round(h * dpr)
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW
            canvas.height = targetH
          }

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)

          const curRows = rowsRef.current
          const curRisk = riskRef.current
          const curBumpers = bumpersRef.current
          const curBaseMults = baseMultsRef.current
          const isTurbo = turboRef.current
          const isReduced = reducedMotionRef.current
          const geom = computeBoardGeometry(w, h, curRows)
          const riskPalette = RISK_ACCENT[curRisk]

          // Build quick lookup map for energized Lightning Bumpers
          const bumperMap = new Map<string, LightningBumper>()
          for (const b of curBumpers) {
            bumperMap.set(`${b.row}:${b.pathCol + 1}`, b)
          }

          // Subtle electric ambient radial aura behind pyramid
          const bgGrad = ctx.createRadialGradient(
            geom.cx,
            geom.topY + (curRows * geom.dy) * 0.45,
            10,
            geom.cx,
            geom.topY + (curRows * geom.dy) * 0.5,
            Math.max(w, h) * 0.55,
          )
          bgGrad.addColorStop(0, 'rgba(34, 211, 238, 0.08)')
          bgGrad.addColorStop(0.55, 'rgba(124, 58, 237, 0.04)')
          bgGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
          ctx.fillStyle = bgGrad
          ctx.fillRect(0, 0, w, h)

          // Top entry funnel ring
          ctx.save()
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)'
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.arc(geom.cx, Math.max(10, geom.topY - geom.dy * 0.72), geom.ballRadius * 1.15, 0, Math.PI * 2)
          ctx.stroke()
          ctx.restore()

          // 1. Draw all pyramid pegs & glowing Lightning Bumper Pegs
          const pulse = isReduced ? 0.5 : (Math.sin(now * 0.0075) + 1) * 0.5
          for (let r = 0; r < curRows; r += 1) {
            const pegCount = r + 3
            const py = geom.topY + r * geom.dy
            for (let c = 0; c < pegCount; c += 1) {
              const px = geom.cx + (c - (pegCount - 1) / 2) * geom.dx
              const bumper = bumperMap.get(`${r}:${c}`)

              if (bumper) {
                const pal = bumperTierPalette(bumper.multiplier)
                const spawnProg = clampNum((now - bumper.spawnMs) / 260, 0, 1)
                const rad = geom.bumperRadius * (0.85 + 0.15 * spawnProg + (isReduced ? 0 : pulse * 0.08))

                // Outer corona aura
                ctx.save()
                ctx.globalAlpha = 0.28 + pulse * 0.25
                ctx.fillStyle = pal.glow
                ctx.beginPath()
                ctx.arc(px, py, rad * 1.55, 0, Math.PI * 2)
                ctx.fill()

                // Pulsing electric ring
                ctx.globalAlpha = 0.9
                ctx.strokeStyle = pal.ring
                ctx.lineWidth = 1.8
                ctx.shadowColor = pal.glow
                ctx.shadowBlur = isReduced ? 4 : 14
                ctx.beginPath()
                ctx.arc(px, py, rad * 1.18, 0, Math.PI * 2)
                ctx.stroke()

                // Solid bumper medallion
                ctx.fillStyle = pal.fill
                ctx.beginPath()
                ctx.arc(px, py, rad, 0, Math.PI * 2)
                ctx.fill()

                // Crisp multiplier badge text inside Lightning Bumper
                ctx.shadowBlur = 0
                ctx.fillStyle = pal.text
                ctx.font = `900 ${Math.max(8, Math.round(rad * 0.88))}px Inter, system-ui, sans-serif`
                ctx.textAlign = 'center'
                ctx.textBaseline = 'middle'
                ctx.fillText(`${bumper.multiplier}×`, px, py + 0.5)
                ctx.restore()
              } else {
                // Standard studio steel-ivory peg
                ctx.save()
                ctx.fillStyle = 'rgba(226, 232, 240, 0.82)'
                ctx.beginPath()
                ctx.arc(px, py, geom.pegRadius, 0, Math.PI * 2)
                ctx.fill()
                ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
                ctx.beginPath()
                ctx.arc(px - geom.pegRadius * 0.28, py - geom.pegRadius * 0.28, geom.pegRadius * 0.35, 0, Math.PI * 2)
                ctx.fill()
                ctx.restore()
              }
            }
          }

          // 2. Draw Pin Impact Ripples
          const ripples = ripplesRef.current
          for (let i = ripples.length - 1; i >= 0; i -= 1) {
            const rip = ripples[i]
            rip.ageMs += dtMs
            if (rip.ageMs >= rip.durationMs) {
              ripples.splice(i, 1)
              continue
            }
            const prog = rip.ageMs / rip.durationMs
            const inv = 1 - prog
            const pegCount = rip.row + 3
            const px = geom.cx + (rip.visualCol - (pegCount - 1) / 2) * geom.dx
            const py = geom.topY + rip.row * geom.dy
            const ringR = geom.pegRadius * (1.4 + prog * (rip.electric ? 6.8 : 4.8))
            ctx.save()
            ctx.globalAlpha = inv * (rip.electric ? 0.96 : 0.78)
            ctx.strokeStyle = rip.electric ? '#fde047' : riskPalette.trail
            ctx.lineWidth = rip.electric ? 2.5 : 1.7
            ctx.shadowColor = rip.electric ? '#22d3ee' : riskPalette.ball
            ctx.shadowBlur = rip.electric ? 16 : 8
            ctx.beginPath()
            ctx.arc(px, py, ringR, 0, Math.PI * 2)
            ctx.stroke()

            if (!isReduced && prog > 0.1) {
              const innerR = geom.pegRadius * (1.0 + (prog - 0.1) * (rip.electric ? 4.1 : 2.8))
              ctx.globalAlpha = inv * 0.55
              ctx.strokeStyle = rip.electric ? '#67e8f9' : '#ffffff'
              ctx.lineWidth = 1.1
              ctx.beginPath()
              ctx.arc(px, py, innerR, 0, Math.PI * 2)
              ctx.stroke()
            }
            ctx.restore()
          }

          // 3. Draw Electric Arc Particle Bursts on Lightning Bumper strikes
          const arcs = arcsRef.current
          for (let i = arcs.length - 1; i >= 0; i -= 1) {
            const arc = arcs[i]
            arc.ageMs += dtMs
            if (arc.ageMs >= arc.durationMs) {
              arcs.splice(i, 1)
              continue
            }
            const prog = arc.ageMs / arc.durationMs
            const inv = 1 - prog
            const reach = geom.dx * (1.2 + prog * 1.45)

            ctx.save()
            ctx.globalAlpha = inv
            ctx.strokeStyle = prog < 0.35 ? '#ffffff' : '#38bdf8'
            ctx.lineWidth = Math.max(1.2, 2.8 * inv)
            ctx.shadowColor = '#facc15'
            ctx.shadowBlur = isReduced ? 4 : 16

            for (let r = 0; r < arc.rays; r += 1) {
              const baseAngle = (r / arc.rays) * Math.PI * 2 + arc.seed * 0.7
              ctx.beginPath()
              ctx.moveTo(arc.x, arc.y)
              const segs = 4
              for (let s = 1; s <= segs; s += 1) {
                const frac = s / segs
                const jitter =
                  s < segs ? deterministicBoltOffset(arc.seed + r * 13, s) * 0.34 : 0
                const ang = baseAngle + jitter
                const dist = reach * frac
                ctx.lineTo(arc.x + Math.cos(ang) * dist, arc.y + Math.sin(ang) * dist)
              }
              ctx.stroke()
            }

            // Spark particles flying outward
            for (let p = 0; p < 8; p += 1) {
              const ang = (p / 8) * Math.PI * 2 + arc.seed * 1.3
              const dist = reach * (0.45 + prog * 0.95)
              const sx = arc.x + Math.cos(ang) * dist
              const sy = arc.y + Math.sin(ang) * dist
              ctx.fillStyle = p % 2 === 0 ? '#fde047' : '#67e8f9'
              ctx.beginPath()
              ctx.arc(sx, sy, Math.max(1.2, 3.2 * inv), 0, Math.PI * 2)
              ctx.fill()
            }
            ctx.restore()
          }

          // 4. Draw Pocket Buckets with Recoil Bounce & Electric Glow
          const totalBuckets = curRows + 1
          if (pocketStatesRef.current.length !== totalBuckets) {
            pocketStatesRef.current = Array.from({ length: totalBuckets }, () => ({
              bounce: 0,
              flash: 0,
              electric: false,
            }))
          }
          const pocketW = Math.max(14, geom.dx - 3)
          for (let b = 0; b < totalBuckets; b += 1) {
            const pState = pocketStatesRef.current[b]
            pState.bounce = Math.max(0, pState.bounce - dtMs * 0.0085)
            pState.flash = Math.max(0, pState.flash - dtMs * 0.0026)

            const bx = geom.cx + (b - curRows / 2) * geom.dx
            const by = geom.bucketY + Math.sin(pState.bounce * Math.PI) * 5.5
            const mult = curBaseMults[b] ?? 0.2
            const fillHex = pocketHeatHex(b, totalBuckets)
            const edge = Math.abs(b - (totalBuckets - 1) / 2) / Math.max(1, (totalBuckets - 1) / 2)
            const isLightText = edge > 0.72

            ctx.save()
            if (pState.flash > 0.02) {
              ctx.shadowColor = pState.electric ? '#38bdf8' : fillHex
              ctx.shadowBlur = 16 * pState.flash
            }
            // Pocket rounded rect
            const rx = bx - pocketW / 2
            const ry = by
            const rad = Math.min(6, pocketW * 0.22)
            ctx.fillStyle = fillHex
            ctx.beginPath()
            ctx.roundRect(rx, ry, pocketW, geom.bucketH, rad)
            ctx.fill()

            // Highlight flash border
            if (pState.flash > 0.02) {
              ctx.strokeStyle = pState.electric
                ? `rgba(254, 240, 138, ${pState.flash})`
                : `rgba(255, 255, 255, ${pState.flash * 0.9})`
              ctx.lineWidth = pState.electric ? 2.2 : 1.5
              ctx.stroke()
            }

            // Pocket multiplier label
            ctx.shadowBlur = 0
            ctx.fillStyle = isLightText ? '#ffffff' : '#08111a'
            const fontSize =
              curRows === 16
                ? Math.max(7.5, Math.min(10, pocketW * 0.36))
                : Math.max(8.5, Math.min(11.5, pocketW * 0.36))
            ctx.font = `900 ${fontSize}px Inter, system-ui, sans-serif`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            const label =
              mult >= 100
                ? `${Math.round(mult)}`
                : mult >= 10
                  ? `${Number(mult.toFixed(1))}`
                  : `${Number(mult.toFixed(2))}`
            ctx.fillText(label, bx, ry + geom.bucketH / 2 + 0.5)
            ctx.restore()
          }

          // 5. Advance & Draw Active Falling Balls
          const stepDurationMs = isTurbo ? 54 : 112
          const ballsList = activeBallsRef.current
          for (let i = ballsList.length - 1; i >= 0; i -= 1) {
            const ball = ballsList[i]
            ball.t += dtMs / stepDurationMs
            const totalSegments = ball.directions.length + 1

            while (ball.t >= 1 && ball.step < totalSegments) {
              ball.t -= 1
              ball.step += 1

              // Just struck peg at row = ball.step - 1
              if (ball.step >= 1 && ball.step <= ball.directions.length) {
                const hitRow = ball.step - 1
                let k = 0
                for (let r = 0; r < hitRow; r += 1) {
                  k += ball.directions[r] ?? 0
                }
                const visualCol = k + 1
                const hitBumperMult = ball.bumperHitsByRow[hitRow]
                const pegCount = hitRow + 3
                const px = geom.cx + (visualCol - (pegCount - 1) / 2) * geom.dx
                const py = geom.topY + hitRow * geom.dy

                if (hitBumperMult) {
                  ball.chargedMult = Math.min(
                    STRICT_MAX_MULTIPLIER,
                    round2(ball.chargedMult * hitBumperMult),
                  )
                  ball.hitCount += 1
                  arcsRef.current.push({
                    x: px,
                    y: py,
                    multiplier: hitBumperMult,
                    ageMs: 0,
                    durationMs: isTurbo ? 280 : 460,
                    seed: hitRow * 31 + visualCol * 17 + ball.hitCount * 7,
                    rays: hitBumperMult >= 10 ? 8 : 6,
                  })
                  calloutsRef.current.push({
                    x: px,
                    y: py - 10,
                    label: `⚡ ${hitBumperMult}×`,
                    color: hitBumperMult >= 10 ? '#fde047' : '#67e8f9',
                    ageMs: 0,
                    durationMs: isTurbo ? 550 : 900,
                  })
                  ripplesRef.current.push({
                    row: hitRow,
                    visualCol,
                    ageMs: 0,
                    durationMs: isTurbo ? 280 : 440,
                    electric: true,
                  })
                  playSound('thunder', {
                    rate: clampNum(0.95 + ball.hitCount * 0.14, 0.95, 1.5),
                    volumeScale: 0.55,
                  })
                  triggerHaptic('scatter')
                } else {
                  if (ripplesRef.current.length < 48) {
                    ripplesRef.current.push({
                      row: hitRow,
                      visualCol,
                      ageMs: 0,
                      durationMs: isTurbo ? 210 : 320,
                      electric: false,
                    })
                  }
                  const soundGap = isTurbo ? 52 : 38
                  if (now - lastSoundMsRef.current >= soundGap) {
                    lastSoundMsRef.current = now
                    const scaleStep = Math.min(10, Math.round((hitRow / Math.max(1, curRows - 1)) * 10))
                    const pan = pegCount > 1 ? (visualCol / (pegCount - 1) - 0.5) * 0.65 : 0
                    playLpMarimbaTone(scaleStep, pan, soundMutedRef.current, volumeRef.current)
                    playSound('minesReveal', {
                      step: scaleStep,
                      rate: pentatonicRateForStep(scaleStep),
                      pan,
                      volumeScale: 0.15,
                    })
                  }
                }
              }
            }

            if (ball.step >= totalSegments) {
              // Ball landed in pocket!
              const pState = pocketStatesRef.current[ball.bucket]
              if (pState) {
                pState.bounce = 1
                pState.flash = 1
                pState.electric = ball.lightningMultiplier > 1
              }
              const bx = geom.cx + (ball.bucket - curRows / 2) * geom.dx
              calloutsRef.current.push({
                x: bx,
                y: geom.bucketY - 6,
                label:
                  ball.lightningMultiplier > 1
                    ? `⚡ ${formatMult(ball.finalMultiplier)}`
                    : formatMult(ball.finalMultiplier),
                color: ball.lightningMultiplier > 1 ? '#fde047' : '#ffffff',
                ageMs: 0,
                durationMs: isTurbo ? 680 : 1050,
              })
              ballsList.splice(i, 1)
              settleBallRef.current(ball)
              continue
            }

            // Compute waypoint interpolation
            const waypointAt = (stepIdx: number): { x: number; y: number } => {
              if (stepIdx <= 0) {
                return { x: geom.cx, y: Math.max(10, geom.topY - geom.dy * 0.72) }
              }
              if (stepIdx > ball.directions.length) {
                return {
                  x: geom.cx + (ball.bucket - curRows / 2) * geom.dx,
                  y: geom.bucketY + geom.bucketH * 0.35,
                }
              }
              let pos = 0
              for (let r = 0; r < stepIdx - 1; r += 1) {
                pos += (ball.directions[r] ?? 0) === 1 ? 0.5 : -0.5
              }
              return {
                x: geom.cx + pos * geom.dx,
                y: geom.topY + (stepIdx - 1) * geom.dy,
              }
            }

            const from = waypointAt(ball.step)
            const to = waypointAt(ball.step + 1)
            const t = clampNum(ball.t, 0, 1)
            const easeX = t * (2 - t)
            const gravityY = t * t
            const hop = ball.step === 0 ? 0 : Math.sin(t * Math.PI) * -(geom.dy * 0.28)
            const curX = from.x + (to.x - from.x) * easeX
            const curY = from.y + (to.y - from.y) * gravityY + hop

            ball.sampleAccumMs += dtMs
            const sampleGap = isTurbo ? 9 : 14
            if (ball.sampleAccumMs >= sampleGap || ball.trail.length === 0) {
              ball.sampleAccumMs %= sampleGap
              ball.trail.push({ x: curX, y: curY })
              if (ball.trail.length > 7) ball.trail.shift()
            }

            const isCharged = ball.chargedMult > 1
            const ballColor = isCharged ? '#fde047' : riskPalette.ball
            const trailColor = isCharged ? '#38bdf8' : riskPalette.trail

            // Draw tapered silky trail
            if (!isReduced && ball.trail.length >= 2) {
              for (let p = 0; p < ball.trail.length; p += 1) {
                const pt0 = ball.trail[p]
                const pt1 = p + 1 < ball.trail.length ? ball.trail[p + 1] : { x: curX, y: curY }
                const frac = (p + 1) / (ball.trail.length + 1)
                ctx.save()
                ctx.globalAlpha = frac * frac * (isCharged ? 0.72 : 0.52)
                ctx.strokeStyle = trailColor
                ctx.lineCap = 'round'
                ctx.lineWidth = geom.ballRadius * (0.3 + frac * 1.1)
                ctx.beginPath()
                ctx.moveTo(pt0.x, pt0.y)
                ctx.lineTo(pt1.x, pt1.y)
                ctx.stroke()
                ctx.restore()
              }
            }

            // Draw ball core + charged aura
            ctx.save()
            ctx.shadowColor = isCharged ? '#facc15' : riskPalette.glow
            ctx.shadowBlur = isCharged ? 18 : 10
            if (isCharged) {
              ctx.strokeStyle = '#67e8f9'
              ctx.lineWidth = 1.6
              ctx.beginPath()
              ctx.arc(curX, curY, geom.ballRadius * 1.48, 0, Math.PI * 2)
              ctx.stroke()
            }
            ctx.fillStyle = ballColor
            ctx.beginPath()
            ctx.arc(curX, curY, geom.ballRadius, 0, Math.PI * 2)
            ctx.fill()
            ctx.fillStyle = '#ffffff'
            ctx.beginPath()
            ctx.arc(
              curX - geom.ballRadius * 0.28,
              curY - geom.ballRadius * 0.28,
              geom.ballRadius * 0.34,
              0,
              Math.PI * 2,
            )
            ctx.fill()

            // Live charge pill above charged falling ball
            if (isCharged) {
              ctx.shadowBlur = 0
              ctx.fillStyle = '#fef08a'
              ctx.font = '900 10px Inter, system-ui, sans-serif'
              ctx.textAlign = 'center'
              ctx.fillText(`⚡${ball.chargedMult}×`, curX, curY - geom.ballRadius - 5)
            }
            ctx.restore()
          }

          // 6. Floating Electric Hit Callouts
          const callouts = calloutsRef.current
          for (let i = callouts.length - 1; i >= 0; i -= 1) {
            const c = callouts[i]
            c.ageMs += dtMs
            if (c.ageMs >= c.durationMs) {
              callouts.splice(i, 1)
              continue
            }
            const prog = c.ageMs / c.durationMs
            const alpha = prog < 0.7 ? 1 : (1 - prog) / 0.3
            ctx.save()
            ctx.globalAlpha = clampNum(alpha, 0, 1)
            ctx.font = '900 12px Inter, system-ui, sans-serif'
            ctx.textAlign = 'center'
            ctx.shadowColor = 'rgba(0,0,0,0.85)'
            ctx.shadowBlur = 6
            ctx.fillStyle = c.color
            ctx.fillText(c.label, c.x, c.y - prog * 26)
            ctx.restore()
          }
        }
      }
      rafId = window.requestAnimationFrame(renderFrame)
    }

    rafId = window.requestAnimationFrame(renderFrame)
    return () => window.cancelAnimationFrame(rafId)
  }, [])

  const reSparkBumpers = useCallback(() => {
    if (inFlight > 0) return
    roundSeqRef.current += 1
    const nextBumpers = generateLightningBumpers(rows, roundSeqRef.current)
    setBumpers(nextBumpers)
    playSound('thunder', { volumeScale: 0.42, rate: 1.15 })
    triggerHaptic('tap')
    flashStormBanner(
      `${nextBumpers.length} Lightning Bumpers Charged · Max ${Math.max(...nextBumpers.map((b) => b.multiplier))}×`,
    )
  }, [flashStormBanner, inFlight, rows])

  const launchDrop = useCallback(
    (
      amount: number,
      trackAuto?: boolean,
      ballCountOverride?: (typeof BALL_BURSTS)[number],
    ): string[] | null => {
      const count = ballCountOverride ?? balls
      const totalStake = round2(amount * count)
      const liveBalance = useWalletStore.getState().balance
      if (totalStake > liveBalance) {
        playSound('lose', { volumeScale: 0.35 })
        showAlert(`Need ${formatCredits(totalStake)} for ${count}× drop`)
        return null
      }
      if (!placeStake(totalStake, GAME_SLUG)) return null

      lastStakeRef.current = amount
      strategyStakeRef.current = amount
      setStrategyStake(amount)

      // Spark fresh Lightning Bumpers on a new round when no balls are currently in flight
      let activeBumpers = bumpersRef.current
      if (activeBallsRef.current.length === 0) {
        roundSeqRef.current += 1
        activeBumpers = generateLightningBumpers(rows, roundSeqRef.current)
        bumpersRef.current = activeBumpers
        setBumpers(activeBumpers)
        const peakBumper = Math.max(...activeBumpers.map((b) => b.multiplier))
        flashStormBanner(`${activeBumpers.length}⚡ Storm Active · Peak ${peakBumper}× Bumper`)
        playSound('slotThunder', { volumeScale: 0.32, rate: 1.1 })
      }

      const bumperLookup = new Map<string, LightningBumperTier>()
      for (const b of activeBumpers) {
        bumperLookup.set(`${b.row}:${b.pathCol}`, b.multiplier)
      }

      const currentBaseMults = LIGHTNING_PLINKO_BASE_MULTIPLIERS[rows][risk]
      const droppedIds: string[] = []
      const staggerMs =
        count >= 25
          ? turboMode
            ? 20
            : 40
          : turboMode
            ? 42
            : 86
      const batch = { remaining: count, stake: totalStake, payout: 0 }

      setInFlight((c) => c + count)
      setBurstTelemetry((prev) =>
        activeBallsRef.current.length > 0 && prev
          ? {
              totalBalls: prev.totalBalls + count,
              landedBalls: prev.landedBalls,
              totalStake: round2(prev.totalStake + totalStake),
              totalReturn: prev.totalReturn,
            }
          : {
              totalBalls: count,
              landedBalls: 0,
              totalStake,
              totalReturn: 0,
            },
      )
      playSound('chip', { rate: count >= 25 ? 1.26 : count >= 10 ? 1.18 : count >= 5 ? 1.08 : 1 })
      triggerHaptic(count > 1 ? 'spinKick' : 'tap')

      for (let b = 0; b < count; b += 1) {
        const seq = ++dropSeqRef.current
        const id = `lplinko-${Date.now()}-${seq}`
        droppedIds.push(id)
        dropBatchesRef.current.set(id, batch)

        // True unbiased 50/50 binomial path via provably fair nextFloat
        const directions: Array<0 | 1> = Array.from({ length: rows }, (_, r) =>
          nextFloat(`lightning-plinko:${risk}:${rows}:${seq}:r${r}`) < 0.5 ? 0 : 1,
        )

        let pathCol = 0
        let lightningMult = 1
        const bumperHitsByRow: Record<number, LightningBumperTier> = {}
        for (let r = 0; r < rows; r += 1) {
          const hit = bumperLookup.get(`${r}:${pathCol}`)
          if (hit) {
            bumperHitsByRow[r] = hit
            lightningMult = Math.min(STRICT_MAX_MULTIPLIER, round2(lightningMult * hit))
          }
          pathCol += directions[r]
        }

        const bucket = pathCol
        const strictBase = currentBaseMults[bucket] ?? 0.2
        const strictFinal = Math.min(STRICT_MAX_MULTIPLIER, round2(strictBase * lightningMult))
        const finalMultiplier =
          oddsMode === 'strict'
            ? strictFinal
            : oddsPayoutMultiplier(strictFinal, BASE_RTP_PCT / 100, oddsMode)
        const displayBase =
          oddsMode === 'strict'
            ? strictBase
            : oddsPayoutMultiplier(strictBase, BASE_RTP_PCT / 100, oddsMode)

        const ballObj: ActiveLightningBall = {
          id,
          directions,
          bucket,
          baseMultiplier: displayBase,
          lightningMultiplier: lightningMult,
          finalMultiplier,
          stake: amount,
          bumperHitsByRow,
          step: 0,
          t: 0,
          chargedMult: 1,
          hitCount: 0,
          trail: [],
          sampleAccumMs: 0,
        }

        const spawn = () => {
          activeBallsRef.current.push(ballObj)
        }

        if (b === 0) {
          spawn()
        } else {
          const timerId = window.setTimeout(spawn, b * staggerMs)
          burstTimersRef.current.push(timerId)
        }
      }

      if (trackAuto) return droppedIds
      return droppedIds
    },
    [balls, flashStormBanner, oddsMode, placeStake, risk, rows, showAlert, turboMode],
  )

  const onPlay = useCallback(
    (amount: number) => {
      launchDrop(amount, false)
    },
    [launchDrop],
  )

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, true)

  const onAutoTick = useCallback(async () => {
    const amount = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      const ids = launchDrop(amount, true)
      if (!ids || ids.length === 0) {
        resolve({ profit: 0, won: false })
        return
      }
      autoPendingRef.current = {
        ids: new Set(ids),
        stake: round2(amount * ids.length),
        payout: 0,
        resolve,
      }
    })
  }, [launchDrop])

  const triggerStrategyRound = useCallback(() => {
    return Boolean(launchDrop(strategyStakeRef.current, false))
  }, [launchDrop])

  const lockBoardConfig = inFlight > 0
  const barrageCost = round2(strategyStake * balls)
  const totalDrops = useMemo(
    () => Object.values(bucketHits).reduce((sum, n) => sum + n, 0),
    [bucketHits],
  )
  const maxBucketHit = useMemo(
    () => Math.max(1, ...Object.values(bucketHits)),
    [bucketHits],
  )

  const dockChildren = (
    <div className="space-y-2.5">
      {/* Risk Segmented Control */}
      <div>
        <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
          Risk Level
        </span>
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-1">
          {RISKS.map((item) => (
            <button
              key={item}
              type="button"
              disabled={lockBoardConfig}
              onClick={() => {
                playSound('click')
                setRisk(item)
              }}
              className={`rounded-md py-1.5 text-xs font-bold capitalize transition ${
                risk === item
                  ? 'bg-[var(--bg-surface)] text-white shadow-sm ring-1 ring-cyan-400/40'
                  : 'text-[var(--text-secondary)] hover:text-white'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {/* Rows Selector (12 | 16) */}
      <div>
        <div className="mb-1 flex items-center justify-between text-[11px] font-semibold">
          <span className="text-[var(--text-secondary)]">Pyramid Rows</span>
          <span className="tabular-nums text-[var(--text-muted)]">
            {rows} rows · {rows + 1} pockets
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Lightning Plinko rows">
          {ROW_OPTIONS.map((count) => (
            <button
              key={count}
              type="button"
              disabled={lockBoardConfig}
              aria-pressed={rows === count}
              onClick={() => {
                playSound('click')
                setRows(count)
              }}
              className={`rounded-lg border py-1.5 text-xs font-black tabular-nums transition ${
                rows === count
                  ? 'border-cyan-400/80 bg-cyan-400/16 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.2)]'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {count} Rows
            </button>
          ))}
        </div>
      </div>

      {/* Multi-Ball Rapid Burst Drop (1× | 5× | 10× | 25× cascade) */}
      <div className="relative space-y-2 rounded-xl border border-cyan-400/25 bg-[var(--bg-canvas)]/75 p-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 font-bold text-cyan-200">
            <Zap className="h-3.5 w-3.5 text-amber-300" />
            <span>Rapid Burst Cascade</span>
          </span>
          <span
            className={`font-extrabold tabular-nums ${
              barrageCost > balance ? 'text-rose-400' : 'text-[var(--text-muted)]'
            }`}
          >
            {formatCredits(barrageCost)}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Multi-ball burst count">
          {BALL_BURSTS.map((count) => {
            const cost = round2(strategyStake * count)
            const affordable = cost <= balance
            return (
              <button
                key={count}
                type="button"
                aria-pressed={balls === count}
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setBalls(count)
                }}
                className={`rounded-lg border py-1.5 text-xs font-extrabold tabular-nums transition ${
                  balls === count
                    ? 'border-amber-400/85 bg-amber-400/18 text-amber-200 shadow-[0_0_12px_rgba(250,204,21,0.24)]'
                    : affordable
                      ? 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                      : 'border-rose-500/25 bg-[var(--bg-input)]/60 text-slate-500'
                }`}
              >
                {count}×
              </button>
            )
          })}
        </div>

        <div className="grid grid-cols-3 gap-1">
          {([5, 10, 25] as const).map((burst) => {
            const stakeNow = readDockStake(strategyStake)
            const disabled = round2(stakeNow * burst) > balance
            return (
              <button
                key={`fire-${burst}`}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setBalls(burst)
                  launchDrop(stakeNow, false, burst)
                }}
                className="rounded-lg border border-amber-400/40 bg-amber-400/12 py-1.5 text-[10px] font-black uppercase tracking-wide text-amber-200 transition hover:bg-amber-400/22 disabled:cursor-not-allowed disabled:opacity-40"
              >
                ⚡ {burst}×
              </button>
            )
          })}
        </div>

        {barrageAlert && (
          <p
            role="alert"
            className="pointer-events-none absolute -top-7 right-0 z-20 whitespace-nowrap rounded-md border border-rose-500/60 bg-[#2a0914]/95 px-2.5 py-0.5 text-[10.5px] font-bold text-rose-200 shadow-lg"
          >
            {barrageAlert}
          </p>
        )}
      </div>

      {/* Re-Spark Lightning Bumpers */}
      <button
        type="button"
        disabled={lockBoardConfig}
        onClick={reSparkBumpers}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/10 py-2 text-xs font-extrabold text-cyan-200 transition hover:border-cyan-300/70 hover:bg-cyan-500/18 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        <span>Re-Spark Lightning Pegs</span>
      </button>

      {/* Max Win & Odds Summary */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-1.5 text-[11px]">
          <span className="text-[var(--text-muted)]">Max Lightning Win</span>
          <span className="font-extrabold tabular-nums text-[var(--accent-gold)]">
            {maxDisplayMultiplier.toLocaleString('en-US')}×
          </span>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: oddsCfg.accentHex }}
            />
            {oddsCfg.shortLabel} Odds · Virtual GC
          </span>
          <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
            {effectiveRtpPct.toFixed(1)}% RTP
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <GameWorkspace
      game={GAME_SLUG}
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      expectedMultiplier={maxDisplayMultiplier}
      results={results}
      activeRound={false}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={dockChildren}
    >
      <div className="mx-auto flex w-full max-w-4xl min-w-0 max-w-full flex-col gap-2 overflow-x-clip">
        {/* Top Live Lightning Telemetry Bar */}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 rounded-xl border border-cyan-400/30 bg-gradient-to-r from-[#091524]/95 via-[#0c1a2e]/95 to-[#16102b]/95 px-2.5 py-1.5 shadow-[0_0_24px_rgba(34,211,238,0.12)]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-200">
              <Zap className="h-3 w-3 fill-current text-amber-300" />
              <span>Lightning Live</span>
            </span>

            {/* Active Lightning Bumpers Chips */}
            <div
              aria-label="Active lightning bumper multipliers"
              className="flex flex-wrap items-center gap-1"
            >
              {bumpers.map((b) => {
                const pal = bumperTierPalette(b.multiplier)
                return (
                  <span
                    key={b.id}
                    className="inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-black tabular-nums leading-none"
                    style={{
                      borderColor: `${pal.ring}88`,
                      backgroundColor: `${pal.glow}22`,
                      color: pal.fill,
                    }}
                  >
                    ⚡{b.multiplier}×
                  </span>
                )
              })}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] font-black tabular-nums">
            {/* Quick Mobile/Desktop 1× | 5× | 10× Burst Switcher */}
            <div
              role="group"
              aria-label="Quick burst drop selector"
              className="inline-flex items-center gap-0.5 rounded-full border border-cyan-400/35 bg-black/45 p-0.5"
            >
              {BALL_BURSTS.map((burst) => {
                const stakeNow = readDockStake(strategyStake)
                const affordable = round2(stakeNow * burst) <= balance
                const selected = balls === burst
                return (
                  <button
                    key={`top-burst-${burst}`}
                    type="button"
                    aria-pressed={selected}
                    disabled={!affordable}
                    onClick={() => {
                      playSound('click')
                      triggerHaptic('tap')
                      setBalls(burst)
                      if (selected) launchDrop(stakeNow, false, burst)
                    }}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black transition active:scale-95 disabled:opacity-35 ${
                      selected
                        ? 'bg-amber-400 text-slate-950 shadow-[0_0_10px_rgba(250,204,21,0.5)]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {burst}×
                  </button>
                )
              })}
            </div>

            {burstTelemetry && (
              <span
                data-lp-burst-readout="true"
                className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tabular-nums sm:inline-flex ${
                  burstTelemetry.totalReturn >= burstTelemetry.totalStake
                    ? 'border-[#00e701]/50 bg-[#00e701]/14 text-[#86efac]'
                    : 'border-cyan-400/45 bg-cyan-500/12 text-cyan-200'
                }`}
              >
                <span>
                  {burstTelemetry.landedBalls}/{burstTelemetry.totalBalls}
                </span>
                <span className="opacity-60">·</span>
                <span>{formatCredits(burstTelemetry.totalReturn)}</span>
              </span>
            )}
            {inFlight > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/50 bg-cyan-400/15 px-2 py-0.5 text-cyan-200">
                <Sparkles className="h-3 w-3" />
                <span>{inFlight}</span>
              </span>
            )}
          </div>
        </div>

        {/* Main High-DPI Canvas Plinko Pyramid Stage */}
        <div
          ref={stageRef}
          className="relative flex h-[370px] w-full min-w-0 max-w-full items-center justify-center overflow-hidden rounded-2xl border border-cyan-400/25 bg-[radial-gradient(ellipse_at_50%_18%,#11263f_0%,#081221_55%,#050a14_100%)] shadow-[inset_0_0_54px_rgba(0,0,0,0.65)] sm:h-[460px]"
        >
          <canvas
            ref={canvasRef}
            aria-label={`Lightning Plinko ${rows}-row pyramid board`}
            className="block h-full w-full"
          />

          {/* Non-blocking Storm Alert Banner */}
          {stormBanner && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute left-1/2 top-2.5 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-amber-300/70 bg-[#1a1304]/92 px-3 py-1 text-[10.5px] font-black tracking-wide text-amber-200 shadow-[0_0_20px_rgba(250,204,21,0.35)]"
            >
              {stormBanner}
            </div>
          )}

          {/* Quick-Tap Floating Mobile Drop Chip Badge (Top-Right) */}
          <div className="pointer-events-none absolute right-2.5 top-2.5 z-10 hidden items-center gap-1 rounded-full border border-white/10 bg-black/50 px-2.5 py-0.5 text-[10px] font-bold text-slate-300 sm:inline-flex">
            <span>Cap {maxDisplayMultiplier.toLocaleString('en-US')}×</span>
            <span>·</span>
            <span>{totalDrops} drops</span>
          </div>
        </div>

        {/* Compact Live Bucket Hit-Distribution Mini-Histogram beneath Lightning pockets */}
        <div
          data-lp-histogram="true"
          aria-label="Live Lightning Plinko bucket hit distribution mini histogram"
          className="w-full min-w-0 max-w-full rounded-xl border border-cyan-400/20 bg-[var(--bg-panel)]/85 px-2.5 py-2"
        >
          <div className="mb-1.5 flex min-h-[16px] flex-wrap items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1 text-cyan-200">
              <Zap className="h-3 w-3 text-amber-300" />
              <span>Live Bucket Hit-Distribution</span>
            </span>
            <div className="flex items-center gap-2 tabular-nums">
              {burstTelemetry && (
                <span className="text-emerald-300">
                  Burst Return: {formatCredits(burstTelemetry.totalReturn)} / {formatCredits(burstTelemetry.totalStake)}
                </span>
              )}
              <span>{totalDrops} drops</span>
            </div>
          </div>

          <div className="no-scrollbar flex w-full items-end gap-1 overflow-x-auto pb-0.5">
            {baseMultipliers.map((mult, idx) => {
              const hits = bucketHits[idx] ?? 0
              const heatColor = pocketHeatHex(idx, baseMultipliers.length)
              const isLatest = lastLanded?.bucket === idx
              const isHot = hits >= 2 && hits >= maxBucketHit * 0.65
              const barPct = totalDrops > 0 ? Math.max(hits > 0 ? 12 : 4, Math.round((hits / maxBucketHit) * 100)) : 4
              const sharePct = totalDrops > 0 ? Math.round((hits / totalDrops) * 100) : 0

              return (
                <div
                  key={`lp-hist-${rows}-${idx}`}
                  title={`Pocket #${idx + 1} (${formatMult(mult)}): ${hits} hits (${sharePct}%)`}
                  className={`relative flex min-w-[30px] flex-1 flex-col items-center justify-end rounded-lg border px-0.5 py-1 text-center transition-all duration-200 ${
                    isLatest
                      ? 'scale-[1.03] border-amber-300/90 bg-amber-400/12'
                      : isHot
                        ? 'border-cyan-400/50 bg-cyan-500/10'
                        : 'border-white/10 bg-[var(--bg-canvas)]/75'
                  }`}
                  style={
                    isLatest || isHot
                      ? { boxShadow: `0 0 ${isLatest ? 14 : 9}px ${heatColor}66` }
                      : undefined
                  }
                >
                  <div className="mb-1 flex h-7 w-full items-end justify-center rounded bg-black/35 px-0.5 pt-1">
                    <span
                      className="block w-full rounded-t transition-[height] duration-300"
                      style={{
                        height: `${barPct}%`,
                        backgroundColor: heatColor,
                        boxShadow: hits > 0 ? `0 0 8px ${heatColor}88` : undefined,
                        opacity: hits > 0 ? 0.95 : 0.2,
                      }}
                    />
                  </div>
                  <span
                    className="text-[9px] font-black leading-none tabular-nums"
                    style={{ color: heatColor }}
                  >
                    {mult >= 100 ? `${Math.round(mult)}` : mult >= 10 ? `${mult.toFixed(0)}×` : `${mult.toFixed(1)}×`}
                  </span>
                  <span
                    className={`mt-1 inline-flex min-w-[20px] items-center justify-center rounded-full px-1 py-0.5 text-[8.5px] font-black leading-none tabular-nums ${
                      hits >= 3
                        ? 'bg-amber-400 text-slate-950'
                        : hits > 0
                          ? 'bg-white/15 text-white'
                          : 'bg-white/5 text-slate-500'
                    }`}
                  >
                    ×{hits}
                  </span>
                </div>
              )
            })}
          </div>
        </div>

        {/* Live Hit History Tape */}
        <div
          aria-label="Live Lightning Plinko hit history"
          className="w-full min-w-0 max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-2.5 py-2"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3 w-3 text-amber-400" />
              <span>Live Hit Tape</span>
            </span>
            {lastLanded ? (
              <span className="truncate text-amber-200 tabular-nums">
                Last: {formatMult(lastLanded.finalMultiplier)}
                {lastLanded.lightningMultiplier > 1
                  ? ` (⚡${lastLanded.lightningMultiplier}×)`
                  : ''}
              </span>
            ) : (
              <span>Press Space or Bet to Drop</span>
            )}
          </div>

          <div className="no-scrollbar flex w-full items-center gap-1.5 overflow-x-auto pb-0.5">
            {historyTape.length === 0 ? (
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                Hit a glowing Lightning Bumper Peg (2×–50×) to supercharge your pocket payout up to{' '}
                {maxDisplayMultiplier.toLocaleString('en-US')}×!
              </span>
            ) : (
              historyTape.map((item, idx) => {
                const isLightning = item.lightningMultiplier > 1
                const edge =
                  Math.abs(item.bucket - (item.totalBuckets - 1) / 2) /
                  Math.max(1, (item.totalBuckets - 1) / 2)
                const lightText = edge > 0.72 || isLightning
                return (
                  <div
                    key={item.id}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-black tabular-nums transition ${
                      isLightning
                        ? 'border-amber-300/80 bg-gradient-to-r from-amber-500/30 via-yellow-400/25 to-cyan-500/30 text-amber-100 shadow-[0_0_12px_rgba(250,204,21,0.3)]'
                        : 'border-white/10'
                    }`}
                    style={
                      isLightning
                        ? { opacity: Math.max(0.55, 1 - idx * 0.05) }
                        : {
                            backgroundColor: item.colorHex,
                            color: lightText ? '#ffffff' : '#08111a',
                            opacity: Math.max(0.5, 1 - idx * 0.05),
                          }
                    }
                  >
                    {isLightning && <Zap className="h-3 w-3 fill-current text-amber-300" />}
                    <span>{formatMult(item.finalMultiplier)}</span>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Risk Toggle + Burst Drop CTA */}
      <div
        data-mobile-thumb-bar="lightning-plinko-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1">
          {RISKS.map((level) => (
            <button
              key={`mobile-lp-risk-${level}`}
              type="button"
              disabled={lockBoardConfig}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setRisk(level)
              }}
              className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black capitalize transition active:scale-[0.97] disabled:opacity-45 ${
                risk === level
                  ? 'border-amber-400/80 bg-amber-400/18 text-amber-200'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {level}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={lockBoardConfig}
            onClick={() => {
              triggerHaptic('tap')
              reSparkBumpers()
            }}
            aria-label="Re-spark lightning pegs"
            className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/12 px-3 py-2 text-xs font-extrabold text-cyan-200 active:scale-[0.97] disabled:opacity-40"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => launchDrop(readDockStake(strategyStake), false, balls)}
            className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
          >
            <Zap className="h-4 w-4 shrink-0" />
            <span className="truncate">
              Drop {balls}× · {formatCredits(round2(strategyStake * balls))}
            </span>
          </button>
        </div>
      </div>

      <AutoStrategyPanel
        game={GAME_SLUG}
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={inFlight > 0}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        gameSlug={GAME_SLUG}
        gameTitle="Lightning Plinko Live"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default LightningPlinkoGame
