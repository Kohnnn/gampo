import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flame, Music2, Zap } from 'lucide-react'
import {
  PixiPlinkoBoard,
  getPlinkoMultipliers,
  plinkoHeatHex,
  type PixiPlinkoBoardHandle,
  type PlinkoDropPayload,
  type PlinkoRisk,
  type PlinkoRows,
} from '../../engines/showcase/PixiPlinkoBoard'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { nextFloat, nextRoll } from '../../core/rng'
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
import type { BetResult } from '../../core/types'

const RISKS: readonly PlinkoRisk[] = ['low', 'medium', 'high']
const ROW_OPTIONS: readonly PlinkoRows[] = [8, 9, 10, 11, 12, 13, 14, 15, 16]
const BALL_BURSTS = [1, 5, 10, 25] as const

// C-major pentatonic frequency ladder (Hz) for crisp pitch-rising marimba peg hits
const MARIMBA_PENTATONIC_HZ = [
  523.25, 587.33, 659.25, 783.99, 880.0,
  1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0,
] as const

let plinkoMarimbaCtx: AudioContext | null = null

function playMarimbaPegTone(step: number, pan: number, muted: boolean, volume: number) {
  if (muted || volume <= 0 || typeof window === 'undefined') return
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return
    if (!plinkoMarimbaCtx) plinkoMarimbaCtx = new AudioCtor()
    if (plinkoMarimbaCtx.state === 'suspended') {
      void plinkoMarimbaCtx.resume().catch(() => {})
    }
    const ctx = plinkoMarimbaCtx
    const now = ctx.currentTime
    const freq = MARIMBA_PENTATONIC_HZ[Math.max(0, Math.min(MARIMBA_PENTATONIC_HZ.length - 1, step))]

    // Fundamental warm sine + woody 4th-harmonic marimba attack transient
    const osc = ctx.createOscillator()
    const overtone = ctx.createOscillator()
    const gain = ctx.createGain()
    const overGain = ctx.createGain()

    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, now)
    overtone.type = 'triangle'
    overtone.frequency.setValueAtTime(freq * 4, now)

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
      overtone.connect(overGain)
      overGain.connect(gain)
      gain.connect(panner)
      panner.connect(ctx.destination)
    } else {
      osc.connect(gain)
      overtone.connect(overGain)
      overGain.connect(gain)
      gain.connect(ctx.destination)
    }

    osc.start(now)
    overtone.start(now)
    osc.stop(now + 0.14)
    overtone.stop(now + 0.04)
  } catch {
    // Optional WebAudio marimba layer
  }
}

type RecentPill = {
  id: string
  multiplier: number
  colorHex: string
  bucket: number
  totalBuckets: number
}

type PinRippleEffect = {
  row: number
  col: number
  ageMs: number
  durationMs: number
}

type BallTrailEffect = {
  id: string
  directions: Array<0 | 1>
  bucket: number
  step: number
  t: number
  points: Array<{ x: number; y: number }>
  sampleAccumMs: number
}

const PLINKO_RISK_COLORS: Record<PlinkoRisk, { main: string; glow: string; ripple: string }> = {
  low: { main: '#00e701', glow: 'rgba(0, 231, 1, 0.55)', ripple: '#34d399' },
  medium: { main: '#ffce00', glow: 'rgba(255, 206, 0, 0.58)', ripple: '#38bdf8' },
  high: { main: '#ff335c', glow: 'rgba(255, 51, 92, 0.62)', ripple: '#fb7185' },
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function computePlinkoGeometry(w: number, h: number, rows: number) {
  const safeRows = clampNum(Math.round(rows), 8, 16)
  const bottomCols = safeRows + 2
  const horizontalPad = Math.max(16, w * 0.04)
  const maxBoardW = Math.min(w - horizontalPad * 2, 720)
  const dxByW = maxBoardW / Math.max(1, bottomCols - 1)
  const topMargin = Math.max(24, h * 0.065)
  const bucketAreaH = Math.max(46, Math.min(54, h * 0.12))
  const availablePegH = Math.max(160, h - topMargin - bucketAreaH - 18)
  const dyByH = availablePegH / Math.max(1, safeRows)
  const dx = clampNum(Math.min(dxByW, dyByH * 1.18), 20, 56)
  const dy = clampNum(Math.min(dyByH, dx * 0.9), 18, 46)
  const totalPyramidH = (safeRows - 1) * dy
  const totalVisualH = totalPyramidH + dy * 0.85 + 36
  const topY = Math.max(22, (h - totalVisualH) / 2 + 8)
  const pegRadius = clampNum(dx * 0.115, 2.8, 5.2)
  const ballRadius = clampNum(dx * 0.21, 4.5, 8.2)
  const bucketY = topY + safeRows * dy + 2
  const bucketH = clampNum(dx * 0.78, 25, 34)
  return { cx: w / 2, topY, dx, dy, pegRadius, ballRadius, bucketY, bucketH, safeRows }
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function formatPillMultiplier(mult: number): string {
  if (mult >= 100) return `${mult}×`
  if (Number.isInteger(mult)) return `${mult}×`
  return `${mult}×`
}

export function PlinkoGame() {
  const boardRef = useRef<PixiPlinkoBoardHandle>(null)
  const stageContainerRef = useRef<HTMLDivElement>(null)
  const fxCanvasRef = useRef<HTMLCanvasElement>(null)
  const [risk, setRisk] = useState<PlinkoRisk>('medium')
  const [rows, setRows] = useState<PlinkoRows>(12)
  const [balls, setBalls] = useState<(typeof BALL_BURSTS)[number]>(1)
  const [inFlight, setInFlight] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [recentPills, setRecentPills] = useState<RecentPill[]>([])
  const [bucketHits, setBucketHits] = useState<Record<number, number>>({})
  const [lastLanded, setLastLanded] = useState<{ bucket: number; seq: number; multiplier: number } | null>(null)
  const [activePegRow, setActivePegRow] = useState<number | null>(null)
  const [barrageAlert, setBarrageAlert] = useState<string | null>(null)
  const [burstTelemetry, setBurstTelemetry] = useState<{
    totalBalls: number
    landedBalls: number
    totalStake: number
    totalReturn: number
  } | null>(null)
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)

  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const dropSeqRef = useRef(0)
  const landingSeqRef = useRef(0)
  const lastHarmonicMsRef = useRef(0)
  const pegRowResetTimerRef = useRef<number | null>(null)
  const alertTimerRef = useRef<number | null>(null)
  const dropBatchesRef = useRef<
    Map<string, { remaining: number; stake: number; payout: number }>
  >(new Map())
  const burstTimersRef = useRef<number[]>([])
  const pinRipplesRef = useRef<PinRippleEffect[]>([])
  const ballTrailsRef = useRef<BallTrailEffect[]>([])
  const fxRafRef = useRef<number | null>(null)
  const fxLastTsRef = useRef<number>(0)
  const rowsRef = useRef<PlinkoRows>(rows)
  const riskRef = useRef<PlinkoRisk>(risk)
  const turboRef = useRef<boolean>(false)
  const reducedMotionRef = useRef<boolean>(false)

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    lastStakeRef.current = safe
    setStrategyStake(safe)
  }, [])
  const autoPendingRef = useRef<{
    ids: Set<string>
    stake: number
    payout: number
    resolve: (res: { profit: number; won: boolean }) => void
  } | null>(null)

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const soundMuted = useWalletStore((state) => state.soundMuted)
  const volume = useWalletStore((state) => state.volume)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(97, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  rowsRef.current = rows
  riskRef.current = risk
  turboRef.current = turboMode
  reducedMotionRef.current = reducedMotion

  const startFxLoop = useCallback(() => {
    if (fxRafRef.current !== null || typeof window === 'undefined') return
    fxLastTsRef.current = performance.now()

    const stepFrame = (now: number) => {
      const canvas = fxCanvasRef.current
      const container = stageContainerRef.current
      if (!canvas || !container) {
        fxRafRef.current = null
        return
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        fxRafRef.current = null
        return
      }

      const dtMs = Math.min(48, Math.max(4, now - fxLastTsRef.current))
      fxLastTsRef.current = now

      const w = Math.max(1, Math.round(container.clientWidth))
      const h = Math.max(1, Math.round(container.clientHeight))
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      const targetW = Math.round(w * dpr)
      const targetH = Math.round(h * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      const geom = computePlinkoGeometry(w, h, rowsRef.current)
      const palette = PLINKO_RISK_COLORS[riskRef.current]
      const isReduced = reducedMotionRef.current
      const stepDurationMs = turboRef.current ? 58 : 118

      // 1) Expanding luminous pin impact ripple rings + brief bright pin glow
      const ripples = pinRipplesRef.current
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
        const px = geom.cx + (rip.col - (pegCount - 1) / 2) * geom.dx
        const py = geom.topY + rip.row * geom.dy

        // Brief bright incandescent pin glow core
        if (prog < 0.55) {
          const coreAlpha = (1 - prog / 0.55) * 0.92
          ctx.save()
          ctx.globalAlpha = coreAlpha
          ctx.fillStyle = '#ffffff'
          ctx.shadowColor = palette.main
          ctx.shadowBlur = isReduced ? 6 : 14
          ctx.beginPath()
          ctx.arc(px, py, geom.pegRadius * (1.25 + (1 - prog / 0.55) * 0.65), 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        }

        // Expanding double concentric neon shockwave ripple rings
        const ringR = geom.pegRadius * (1.35 + prog * (isReduced ? 2.8 : 6.2))
        ctx.save()
        ctx.globalAlpha = inv * 0.9
        ctx.strokeStyle = prog < 0.35 ? '#ffffff' : palette.ripple
        ctx.lineWidth = Math.max(1, 2.5 - prog * 1.45)
        ctx.shadowColor = palette.main
        ctx.shadowBlur = isReduced ? 4 : 12
        ctx.beginPath()
        ctx.arc(px, py, ringR, 0, Math.PI * 2)
        ctx.stroke()

        if (!isReduced && prog > 0.12) {
          const innerR = geom.pegRadius * (1.0 + (prog - 0.12) * 3.8)
          ctx.globalAlpha = inv * 0.55
          ctx.strokeStyle = palette.main
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.arc(px, py, innerR, 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.restore()
      }

      // 2) Silky fading 6-point velocity trails behind every active falling ball
      const trails = ballTrailsRef.current
      for (let i = trails.length - 1; i >= 0; i -= 1) {
        const b = trails[i]
        b.t += dtMs / stepDurationMs
        const totalSegments = b.directions.length + 1
        while (b.t >= 1 && b.step < totalSegments) {
          b.t -= 1
          b.step += 1
        }
        if (b.step >= totalSegments) {
          trails.splice(i, 1)
          continue
        }

        // Compute current & next waypoint matching PixiPlinkoBoard kinematics
        const waypointAt = (stepIdx: number): { x: number; y: number } => {
          if (stepIdx <= 0) {
            return { x: geom.cx, y: Math.max(8, geom.topY - geom.dy * 0.85) }
          }
          if (stepIdx > b.directions.length) {
            return {
              x: geom.cx + (b.bucket - geom.safeRows / 2) * geom.dx,
              y: geom.bucketY + geom.bucketH * 0.36,
            }
          }
          let pos = 0
          for (let r = 0; r < stepIdx - 1; r += 1) {
            pos += (b.directions[r] ?? 0) === 1 ? 0.5 : -0.5
          }
          return {
            x: geom.cx + pos * geom.dx,
            y: geom.topY + (stepIdx - 1) * geom.dy,
          }
        }

        const from = waypointAt(b.step)
        const to = waypointAt(b.step + 1)
        const t = clampNum(b.t, 0, 1)
        const easeX = t * (2 - t)
        const gravityY = t * t
        const hop = b.step === 0 ? 0 : Math.sin(t * Math.PI) * -(geom.dy * 0.24)
        const curX = from.x + (to.x - from.x) * easeX
        const curY = from.y + (to.y - from.y) * gravityY + hop

        b.sampleAccumMs += dtMs
        const sampleGap = turboRef.current ? 10 : 16
        if (b.sampleAccumMs >= sampleGap || b.points.length === 0) {
          b.sampleAccumMs %= sampleGap
          b.points.push({ x: curX, y: curY })
          if (b.points.length > 6) b.points.shift()
        }

        if (!isReduced && b.points.length >= 2) {
          // Tapered silky velocity ribbon through the 6-point trail
          for (let p = 0; p < b.points.length; p += 1) {
            const pt0 = b.points[p]
            const pt1 = p + 1 < b.points.length ? b.points[p + 1] : { x: curX, y: curY }
            const frac = (p + 1) / (b.points.length + 1)
            ctx.save()
            ctx.globalAlpha = frac * frac * 0.56
            ctx.strokeStyle = palette.main
            ctx.lineCap = 'round'
            ctx.lineWidth = geom.ballRadius * (0.28 + frac * 1.05)
            ctx.beginPath()
            ctx.moveTo(pt0.x, pt0.y)
            ctx.lineTo(pt1.x, pt1.y)
            ctx.stroke()

            // Crisp fading comet trail node
            ctx.globalAlpha = frac * frac * 0.72
            ctx.fillStyle = p >= b.points.length - 2 ? '#ffffff' : palette.main
            ctx.beginPath()
            ctx.arc(pt0.x, pt0.y, geom.ballRadius * (0.22 + frac * 0.46), 0, Math.PI * 2)
            ctx.fill()
            ctx.restore()
          }
        }
      }

      if (ripples.length > 0 || trails.length > 0) {
        fxRafRef.current = window.requestAnimationFrame(stepFrame)
      } else {
        fxRafRef.current = null
      }
    }

    fxRafRef.current = window.requestAnimationFrame(stepFrame)
  }, [])

  const multipliers = useMemo(
    () => getPlinkoMultipliers(rows, risk).map((m) => oddsPayoutMultiplier(m, 0.97, oddsMode)),
    [rows, risk, oddsMode],
  )
  const maxMultiplier = useMemo(() => Math.max(...multipliers), [multipliers])

  // Reset bucket heat-trail when board geometry/risk changes
  useEffect(() => {
    setBucketHits({})
    setLastLanded(null)
    pinRipplesRef.current = []
    ballTrailsRef.current = []
  }, [rows, risk])

  useEffect(() => {
    return () => {
      burstTimersRef.current.forEach((id) => window.clearTimeout(id))
      burstTimersRef.current = []
      if (fxRafRef.current !== null) {
        window.cancelAnimationFrame(fxRafRef.current)
        fxRafRef.current = null
      }
      if (pegRowResetTimerRef.current !== null) {
        window.clearTimeout(pegRowResetTimerRef.current)
      }
      if (alertTimerRef.current !== null) {
        window.clearTimeout(alertTimerRef.current)
      }
    }
  }, [])

  const showAlert = useCallback((msg: string) => {
    setBarrageAlert(msg)
    if (alertTimerRef.current !== null) window.clearTimeout(alertTimerRef.current)
    alertTimerRef.current = window.setTimeout(() => {
      setBarrageAlert(null)
      alertTimerRef.current = null
    }, 2400)
  }, [])

  // Rising pentatonic harmonic overtone + peg ripple visual pulse as balls descend rows
  const handlePegHit = useCallback(
    (row: number, col: number) => {
      const now = performance.now()
      const minGapMs = turboMode ? 48 : 38
      if (now - lastHarmonicMsRef.current >= minGapMs) {
        lastHarmonicMsRef.current = now
        const rowCols = row + 3
        const pan = rowCols > 1 ? ((col / (rowCols - 1)) - 0.5) * 0.7 : 0
        // Crisp pentatonic pitch-rising marimba ladder climbing harmoniously down rows
        const scaleStep = Math.min(10, Math.round((row / Math.max(1, rows - 1)) * 10))
        const harmonicRate = pentatonicRateForStep(scaleStep)
        playMarimbaPegTone(scaleStep, pan, soundMuted, volume)
        playSound('minesReveal', {
          step: scaleStep,
          rate: harmonicRate,
          pan,
          volumeScale: 0.16,
        })
      }

      // Spawn expanding luminous pin impact ripple ring + bright pin glow
      if (pinRipplesRef.current.length < 64) {
        pinRipplesRef.current.push({
          row,
          col,
          ageMs: 0,
          durationMs: turboMode ? 240 : 380,
        })
        startFxLoop()
      }

      setActivePegRow(row)
      if (pegRowResetTimerRef.current !== null) {
        window.clearTimeout(pegRowResetTimerRef.current)
      }
      pegRowResetTimerRef.current = window.setTimeout(() => {
        setActivePegRow(null)
        pegRowResetTimerRef.current = null
      }, 280)
    },
    [rows, soundMuted, startFxLoop, turboMode, volume],
  )

  const launchDrop = useCallback(
    (amount: number, trackAuto?: boolean, ballCountOverride?: (typeof BALL_BURSTS)[number]): string[] | null => {
      const count = ballCountOverride ?? balls
      const totalStake = round2(amount * count)
      const liveBalance = useWalletStore.getState().balance
      if (totalStake > liveBalance) {
        playSound('lose', { volumeScale: 0.35 })
        showAlert(`Need ${formatCredits(totalStake)} for ${count}-ball barrage`)
        return null
      }
      if (!placeStake(totalStake, 'plinko')) return null

      lastStakeRef.current = amount
      strategyStakeRef.current = amount
      setStrategyStake(amount)
      const currentMults = getPlinkoMultipliers(rows, risk).map((m) =>
        oddsPayoutMultiplier(m, 0.97, oddsMode),
      )
      const droppedIds: string[] = []
      const staggerMs =
        count >= 25
          ? turboMode
            ? 20
            : 42
          : turboMode
            ? 45
            : 90
      const batch = { remaining: count, stake: totalStake, payout: 0 }

      setInFlight((c) => c + count)
      setBurstTelemetry((prev) =>
        inFlight > 0 && prev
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
        const id = `plinko-ball-${Date.now()}-${seq}`
        droppedIds.push(id)
        dropBatchesRef.current.set(id, batch)

        // True unbiased binomial left/right path (every peg is 50/50 via nextFloat)
        const directions: Array<0 | 1> = Array.from({ length: rows }, (_, r) =>
          nextFloat(`plinko:${risk}:${rows}:${seq}:r${r}`) < 0.5 ? 0 : 1,
        )
        const bucket = directions.reduce<number>((sum, d) => sum + d, 0)
        const multiplier = currentMults[bucket] ?? 0.2

        const payload: PlinkoDropPayload = {
          id,
          directions,
          bucket,
          multiplier,
          stake: amount,
        }

        const fireBall = () => {
          boardRef.current?.dropBall(payload)
          ballTrailsRef.current.push({
            id: payload.id,
            directions: payload.directions,
            bucket: payload.bucket,
            step: 0,
            t: 0,
            points: [],
            sampleAccumMs: 0,
          })
          startFxLoop()
        }

        if (b === 0) {
          fireBall()
        } else {
          const timerId = window.setTimeout(fireBall, b * staggerMs)
          burstTimersRef.current.push(timerId)
        }
      }

      if (trackAuto) {
        return droppedIds
      }
      return droppedIds
    },
    [balls, inFlight, oddsMode, placeStake, risk, rows, showAlert, startFxLoop, turboMode],
  )

  const onPlay = useCallback(
    (amount: number) => {
      // Non-blocking: clicking Bet repeatedly drops simultaneous overlapping barrages!
      launchDrop(amount, false)
    },
    [launchDrop],
  )

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake('plinko', lastStakeRef.current))
  }, true)

  const onAutoTick = useCallback(async () => {
    const amount = readDockStake('plinko', lastStakeRef.current)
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

  const onBallLanded = useCallback(
    (payload: PlinkoDropPayload) => {
      setInFlight((count) => Math.max(0, count - 1))
      const tIdx = ballTrailsRef.current.findIndex((item) => item.id === payload.id)
      if (tIdx >= 0) ballTrailsRef.current.splice(tIdx, 1)

      const payout = round2(payload.stake * payload.multiplier)
      creditReturn(payout, 'plinko', {
        risk,
        rows,
        bucket: payload.bucket,
        multiplier: payload.multiplier,
      })

      const totalBuckets = rows + 1
      const edgeDist = Math.abs(payload.bucket - (totalBuckets - 1) / 2)
      const bucketStep = Math.min(8, Math.round(edgeDist))
      playSound('plinkoBucket', { step: bucketStep })
      if (payload.multiplier >= getBigWinThreshold('plinko')) {
        setBigWin({ amount: payout, multiplier: payload.multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else if (payload.multiplier >= 2) {
        playSound('win')
        triggerHaptic('win')
      }

      const colorHex = plinkoHeatHex(payload.bucket, totalBuckets)

      landingSeqRef.current += 1
      setLastLanded({
        bucket: payload.bucket,
        seq: landingSeqRef.current,
        multiplier: payload.multiplier,
      })
      setBucketHits((prev) => ({
        ...prev,
        [payload.bucket]: (prev[payload.bucket] ?? 0) + 1,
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

      setRecentPills((prev) =>
        [
          {
            id: payload.id,
            multiplier: payload.multiplier,
            colorHex,
            bucket: payload.bucket,
            totalBuckets,
          },
          ...prev,
        ].slice(0, 7),
      )

      const receipt = nextRoll('plinko')
      const result: BetResult = {
        id: `plinko-${receipt.nonce}-${payload.id}`,
        game: 'plinko',
        stake: payload.stake,
        payout,
        net: round2(payout - payload.stake),
        multiplier: payload.multiplier,
        won: payout >= payload.stake,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { risk, rows, bucket: payload.bucket },
      }
      setResults((current) => [result, ...current].slice(0, 12))

      const pending = autoPendingRef.current
      if (pending && pending.ids.has(payload.id)) {
        pending.ids.delete(payload.id)
        pending.payout = round2(pending.payout + payout)
        if (pending.ids.size === 0) {
          autoPendingRef.current = null
          const net = round2(pending.payout - pending.stake)
          pending.resolve({ profit: net, won: net >= 0 })
        }
      }

      const batch = dropBatchesRef.current.get(payload.id)
      if (batch) {
        dropBatchesRef.current.delete(payload.id)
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
    [creditReturn, risk, rows],
  )

  const triggerStrategyRound = useCallback(() => {
    return Boolean(launchDrop(strategyStakeRef.current, false))
  }, [launchDrop])

  const lockBoardConfig = inFlight > 0
  const barrageCost = round2(strategyStake * balls)
  const totalBucketDrops = useMemo(
    () => Object.values(bucketHits).reduce((sum, n) => sum + n, 0),
    [bucketHits],
  )
  const maxBucketHit = useMemo(
    () => Math.max(1, ...Object.values(bucketHits)),
    [bucketHits],
  )

  const inFlightCount = inFlight
  const lastMult = lastLanded?.multiplier ?? null

  const hostMood: TableHostMood = useMemo(() => {
    if (lastMult !== null && lastMult >= 10) return 'bigwin'
    if (inFlightCount > 0) return 'deal'
    if (lastMult !== null && lastMult >= 1.5) return 'win'
    if (lastMult !== null && lastMult < 1) return 'bust'
    return 'idle'
  }, [inFlightCount, lastMult])

  const hostCallout = useMemo(() => {
    if (lastMult !== null && lastMult >= 10) return `EDGE JACKPOT ${lastMult}×!`
    if (inFlightCount > 0) return `${inFlightCount} BALL${inFlightCount > 1 ? 'S' : ''} IN FLIGHT!`
    if (lastMult !== null && lastMult >= 1.5) return `CLEAN ${lastMult}× DROP!`
    if (lastMult !== null && lastMult < 1) return 'CENTER POCKET — DROP AGAIN!'
    return 'AIM FOR THE OUTER EDGE!'
  }, [inFlightCount, lastMult])

  const dockChildren = (
    <div className="space-y-3">
      {/* Risk Segmented Control */}
      <div>
        <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Risk</span>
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
                  ? 'bg-[var(--bg-surface)] text-white shadow-sm ring-1 ring-white/10'
                  : 'text-[var(--text-secondary)] hover:text-white'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {/* Rows Selector (8-16) */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold">
          <label htmlFor="plinko-rows-select" className="text-[var(--text-secondary)]">
            Rows
          </label>
          <span className="tabular-nums text-[var(--text-muted)]">
            {rows} rows · {rows + 1} buckets
          </span>
        </div>
        <select
          id="plinko-rows-select"
          value={rows}
          disabled={lockBoardConfig}
          onChange={(event) => {
            playSound('click')
            setRows(Number(event.target.value) as PlinkoRows)
          }}
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-bold text-white outline-none transition focus:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {ROW_OPTIONS.map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
        <input
          type="range"
          min={8}
          max={16}
          step={1}
          value={rows}
          disabled={lockBoardConfig}
          aria-label="Plinko rows slider"
          onChange={(event) => setRows(Number(event.target.value) as PlinkoRows)}
          className="mt-2 h-1.5 w-full cursor-pointer accent-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
        />
      </div>

      {/* Multi-Ball Rapid Burst Drop (1× | 5× | 10× | 25× cascade) */}
      <div className="relative space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/70 p-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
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

        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Plinko rapid burst cascade selector">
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
                className={`flex flex-col items-center justify-center rounded-lg border py-1.5 text-xs font-extrabold tabular-nums transition ${
                  balls === count
                    ? 'border-[var(--accent-primary)]/80 bg-[var(--accent-primary)]/16 text-[var(--accent-primary)] shadow-[0_0_12px_rgba(0,231,1,0.18)]'
                    : affordable
                      ? 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                      : 'border-rose-500/25 bg-[var(--bg-input)]/60 text-slate-500'
                }`}
              >
                <span>{count}×</span>
              </button>
            )
          })}
        </div>

        {/* 1-Click Instant Rapid Burst Fire Buttons */}
        <div className="grid grid-cols-3 gap-1">
          {([5, 10, 25] as const).map((burst) => {
            const stakeNow = readDockStake('plinko', strategyStake)
            const cost = round2(stakeNow * burst)
            const disabled = cost > balance
            return (
              <button
                key={`fire-${burst}`}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setBalls(burst)
                  launchDrop(stakeNow, false, burst)
                }}
                className="rounded-lg border border-amber-400/35 bg-amber-400/10 py-1.5 text-[10px] font-black uppercase tracking-wide text-amber-200 transition hover:border-amber-300/70 hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Drop {burst}×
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

      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px]">
        <span className="text-[var(--text-muted)]">Max Payout</span>
        <span className="font-extrabold tabular-nums text-[var(--accent-gold)]">
          {maxMultiplier.toLocaleString()}×
        </span>
      </div>

      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
          {oddsCfg.shortLabel} Odds
        </span>
        <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
          {effectiveRtpPct.toFixed(1)}% RTP
        </span>
      </div>
    </div>
  )

  return (
    <GameWorkspace
      game="plinko"
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      expectedMultiplier={maxMultiplier}
      results={results}
      activeRound={false}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={dockChildren}
    >
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-2.5 overflow-x-clip">
        {/* Top Stage Header: Live2D Show Host + Harmonic Scale + In-Flight Barrage Telemetry Strip */}
        <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/80 px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] font-extrabold text-[var(--text-secondary)]">
            <Music2
              className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                activePegRow !== null ? 'text-[#00e701]' : 'text-[var(--text-muted)]'
              }`}
            />
            <span>Pentatonic Peg Harmonics</span>
            {/* Live Harmonic Row Ripple Bars */}
            <div aria-hidden="true" className="hidden items-end gap-0.5 sm:flex">
              {Array.from({ length: Math.min(rows, 12) }, (_, idx) => {
                const scaledActive =
                  activePegRow !== null
                    ? Math.round((activePegRow / Math.max(1, rows - 1)) * (Math.min(rows, 12) - 1))
                    : -1
                const lit = scaledActive === idx
                const near = scaledActive >= 0 && Math.abs(scaledActive - idx) === 1
                return (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-all duration-100 ${
                      lit
                        ? 'h-3.5 bg-[#00e701] shadow-[0_0_8px_#00e701]'
                        : near
                          ? 'h-2.5 bg-cyan-400/75'
                          : 'h-1.5 bg-white/15'
                    }`}
                  />
                )
              })}
            </div>
          </div>

          <div className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
            <Live2DTableHost
              hostId="gameshow"
              mood={hostMood}
              callout={hostCallout}
              compact
              className="w-full min-w-0 max-w-full sm:w-auto sm:max-w-[290px]"
            />

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black tabular-nums">
              {/* Compact Multi-Ball Turbo Rain Pill (1× | 5× | 10×) */}
              <div
                data-plinko-turbo-rain="true"
                role="group"
                aria-label="Turbo Rain ball burst"
                className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/35 bg-[var(--bg-canvas)]/85 p-0.5"
              >
                <span className="hidden items-center gap-1 pl-2 pr-1 text-[9.5px] font-black uppercase tracking-wider text-amber-300 sm:inline-flex">
                  <Zap className="h-3 w-3" />
                  Rain
                </span>
                {BALL_BURSTS.map((burst) => {
                  const stakeNow = readDockStake('plinko', strategyStake)
                  const affordable = round2(stakeNow * burst) <= balance
                  const selected = balls === burst
                  return (
                    <button
                      key={`top-rain-${burst}`}
                      type="button"
                      aria-pressed={selected}
                      disabled={!affordable}
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        setBalls(burst)
                        if (selected) {
                          launchDrop(stakeNow, false, burst)
                        }
                      }}
                      title={selected ? `Tap again to drop ${burst}× Turbo Rain` : `Select ${burst}× Turbo Rain`}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
                        selected
                          ? 'bg-amber-400 text-slate-950 shadow-[0_0_10px_rgba(251,191,36,0.45)]'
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
                  data-plinko-burst-readout="true"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-black tabular-nums ${
                    burstTelemetry.totalReturn >= burstTelemetry.totalStake
                      ? 'border-[#00e701]/50 bg-[#00e701]/14 text-[#86efac]'
                      : 'border-cyan-400/40 bg-cyan-500/12 text-cyan-200'
                  }`}
                >
                  <span>
                    {burstTelemetry.landedBalls}/{burstTelemetry.totalBalls}
                  </span>
                  <span className="opacity-60">·</span>
                  <span>Ret {formatCredits(burstTelemetry.totalReturn)}</span>
                </span>
              )}
              {inFlight > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2.5 py-0.5 text-amber-200">
                  <Zap className={`h-3 w-3 ${reducedMotion ? '' : 'animate-pulse'}`} />
                  <span>{inFlight} Live</span>
                </span>
              )}
              <span className="rounded-full border border-white/10 bg-[var(--bg-canvas)]/70 px-2.5 py-0.5 text-[var(--text-muted)]">
                {totalBucketDrops} Drops
              </span>
            </div>
          </div>
        </div>

        {/* Main Full-Bleed Translucent Plinko Pyramid + Pin Impact Glow & 6-Point Velocity Trail FX Canvas */}
        <div
          ref={stageContainerRef}
          className="relative flex min-h-[450px] w-full items-center justify-center overflow-x-clip sm:min-h-[485px]"
        >
          <div className="h-[450px] w-full sm:h-[485px]">
            <PixiPlinkoBoard
              ref={boardRef}
              rows={rows}
              risk={risk}
              turbo={turboMode}
              onBallLanded={onBallLanded}
              onPegHit={handlePegHit}
            />
          </div>

          <canvas
            ref={fxCanvasRef}
            aria-hidden="true"
            data-plinko-trail-fx="true"
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
          />

          {/* Sleek Right-Side Vertical Recent Multiplier Pill Strip */}
          {recentPills.length > 0 && (
            <div
              aria-label="Recent Plinko multipliers"
              className="pointer-events-none absolute right-2 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1.5 sm:right-3"
            >
              {recentPills.map((pill, idx) => {
                const edge =
                  Math.abs(pill.bucket - (pill.totalBuckets - 1) / 2) /
                  Math.max(1, (pill.totalBuckets - 1) / 2)
                const lightText = edge > 0.72
                return (
                  <div
                    key={pill.id}
                    className="flex h-8 w-12 items-center justify-center rounded-lg text-[11px] font-black tabular-nums shadow-md transition-all duration-200 sm:w-14 sm:text-xs"
                    style={{
                      backgroundColor: pill.colorHex,
                      color: lightText ? '#ffffff' : '#09131c',
                      opacity: Math.max(0.35, 1 - idx * 0.11),
                      transform: idx === 0 ? 'scale(1.06)' : 'scale(1)',
                      boxShadow: idx === 0 ? `0 0 14px ${pill.colorHex}88` : '0 2px 6px rgba(0,0,0,0.35)',
                    }}
                  >
                    {formatPillMultiplier(pill.multiplier)}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Compact Live Bucket Hit-Distribution Mini-Histogram beneath slots */}
        <div
          data-plinko-histogram="true"
          aria-label="Live bucket hit distribution mini histogram"
          className="w-full min-w-0 max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 px-2.5 py-2"
        >
          <div className="mb-1.5 flex min-h-[16px] flex-wrap items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3 w-3 text-amber-400" />
              <span>Live Bucket Hit-Distribution</span>
            </span>
            <div className="flex items-center gap-2 tabular-nums">
              {burstTelemetry && (
                <span className="text-emerald-300">
                  Burst Return: {formatCredits(burstTelemetry.totalReturn)} / {formatCredits(burstTelemetry.totalStake)}
                </span>
              )}
              {lastLanded && (
                <span className="text-amber-200">
                  Last: #{lastLanded.bucket + 1} · {formatPillMultiplier(lastLanded.multiplier)}
                </span>
              )}
            </div>
          </div>

          <div className="no-scrollbar flex w-full items-end gap-1 overflow-x-auto pb-0.5">
            {multipliers.map((mult, idx) => {
              const hits = bucketHits[idx] ?? 0
              const heatColor = plinkoHeatHex(idx, multipliers.length)
              const isLatest = lastLanded?.bucket === idx
              const isHot = hits >= 2 && hits >= maxBucketHit * 0.65
              const barPct = totalBucketDrops > 0 ? Math.max(hits > 0 ? 12 : 4, Math.round((hits / maxBucketHit) * 100)) : 4
              const sharePct = totalBucketDrops > 0 ? Math.round((hits / totalBucketDrops) * 100) : 0

              return (
                <div
                  key={`heat-slot-${rows}-${idx}`}
                  title={`Slot #${idx + 1} (${formatPillMultiplier(mult)}): ${hits} hits (${sharePct}%)`}
                  className={`relative flex min-w-[34px] flex-1 flex-col items-center justify-end rounded-lg border px-1 py-1 text-center transition-all duration-200 ${
                    isLatest
                      ? 'scale-[1.03] border-white/80 bg-white/12'
                      : isHot
                        ? 'border-amber-400/55 bg-amber-500/12'
                        : 'border-white/10 bg-[var(--bg-canvas)]/75'
                  }`}
                  style={
                    isLatest || isHot
                      ? { boxShadow: `0 0 ${isLatest ? 14 : 9}px ${heatColor}66` }
                      : undefined
                  }
                >
                  {/* Vertical Animated Neon Histogram Bar */}
                  <div className="mb-1 flex h-8 w-full items-end justify-center rounded bg-black/35 px-1 pt-1">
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
                    className="text-[9.5px] font-black leading-none tabular-nums"
                    style={{ color: heatColor }}
                  >
                    {formatPillMultiplier(mult)}
                  </span>

                  <span
                    className={`mt-1 inline-flex min-w-[22px] items-center justify-center rounded-full px-1 py-0.5 text-[8.5px] font-black leading-none tabular-nums ${
                      hits >= 3
                        ? 'bg-amber-400 text-slate-950 shadow-[0_0_8px_rgba(251,191,36,0.65)]'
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
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Risk Toggle + Drop Balls CTA */}
      <div
        data-mobile-thumb-bar="plinko-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1">
          {RISKS.map((level) => (
            <button
              key={`mobile-plinko-risk-${level}`}
              type="button"
              disabled={lockBoardConfig}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setRisk(level)
              }}
              className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black capitalize transition active:scale-[0.97] disabled:opacity-45 ${
                risk === level
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {level}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => launchDrop(readDockStake('plinko', strategyStake), false, balls)}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Zap className="h-4 w-4 shrink-0" />
          <span className="truncate">
            Drop {balls}× ({rows}R) · {formatCredits(round2(strategyStake * balls))}
          </span>
        </button>
      </div>

      <AutoStrategyPanel
        game="plinko"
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
        gameSlug="plinko"
        gameTitle="Plinko"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
