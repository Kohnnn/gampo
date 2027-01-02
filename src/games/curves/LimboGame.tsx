import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CheckCircle2, Flame, Percent, Rocket, TrendingDown, TrendingUp, X, XCircle, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const HOUSE_EDGE_FACTOR = 97 // 97% RTP
const MIN_TARGET = 1.01
const MAX_TARGET = 10000
const TARGET_PRESETS = [1.5, 2, 3, 5, 10, 25, 100] as const

// 240-degree rocket pressure gauge geometry
const GAUGE_CX = 170
const GAUGE_CY = 156
const GAUGE_R = 124
const GAUGE_START_DEG = 150
const GAUGE_SWEEP_DEG = 240

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  }
}

function LimboProfitSparkline({ points }: { points: readonly number[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const latest = points[points.length - 1] ?? 0
  const positive = latest >= 0

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = 112
    const h = 34
    const padX = 5
    const padY = 5
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)

    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const minVal = Math.min(0, ...points)
    const maxVal = Math.max(0, ...points)
    const span = Math.max(1, maxVal - minVal)
    const zeroY = padY + (1 - (0 - minVal) / span) * (h - padY * 2)
    const strokeColor = positive ? '#00e701' : '#ed4163'
    const rgb = positive ? '0, 231, 1' : '237, 65, 99'

    const coords = points.map((val, idx) => {
      const x =
        points.length <= 1
          ? w - padX
          : padX + (idx / (points.length - 1)) * (w - padX * 2)
      const y = padY + (1 - (val - minVal) / span) * (h - padY * 2)
      return { x, y }
    })
    const lastPt = coords[coords.length - 1] ?? { x: w - padX, y: zeroY }

    // Dashed zero baseline
    ctx.save()
    ctx.beginPath()
    ctx.setLineDash([2.5, 2.5])
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)'
    ctx.lineWidth = 1
    ctx.moveTo(padX, zeroY)
    ctx.lineTo(w - padX, zeroY)
    ctx.stroke()
    ctx.restore()

    // Vertical gradient area fill + glowing neon curve stroke
    if (coords.length >= 2) {
      const grad = ctx.createLinearGradient(0, padY, 0, h - padY)
      grad.addColorStop(0, `rgba(${rgb}, 0.34)`)
      grad.addColorStop(1, `rgba(${rgb}, 0.02)`)

      ctx.beginPath()
      ctx.moveTo(coords[0].x, coords[0].y)
      for (let i = 1; i < coords.length; i += 1) {
        ctx.lineTo(coords[i].x, coords[i].y)
      }
      ctx.lineTo(coords[coords.length - 1].x, zeroY)
      ctx.lineTo(coords[0].x, zeroY)
      ctx.closePath()
      ctx.fillStyle = grad
      ctx.fill()

      ctx.save()
      ctx.beginPath()
      ctx.moveTo(coords[0].x, coords[0].y)
      for (let i = 1; i < coords.length; i += 1) {
        ctx.lineTo(coords[i].x, coords[i].y)
      }
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.shadowColor = strokeColor
      ctx.shadowBlur = 6
      ctx.stroke()
      ctx.restore()
    }

    // Luminous live tip dot
    const halo = ctx.createRadialGradient(lastPt.x, lastPt.y, 0.5, lastPt.x, lastPt.y, 6.5)
    halo.addColorStop(0, `rgba(${rgb}, 0.55)`)
    halo.addColorStop(1, `rgba(${rgb}, 0)`)
    ctx.beginPath()
    ctx.arc(lastPt.x, lastPt.y, 6.5, 0, Math.PI * 2)
    ctx.fillStyle = halo
    ctx.fill()

    ctx.beginPath()
    ctx.arc(lastPt.x, lastPt.y, 2.8, 0, Math.PI * 2)
    ctx.fillStyle = strokeColor
    ctx.fill()

    ctx.beginPath()
    ctx.arc(lastPt.x, lastPt.y, 1.15, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()

    ctx.restore()
  }, [points, positive])

  return (
    <div
      aria-label={`Live session profit ${latest >= 0 ? '+' : ''}${latest.toFixed(2)} GC`}
      className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-gradient-to-b from-[#172330]/95 to-[#0d1620]/95 px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
    >
      <div className="flex flex-col leading-tight">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">
          Session Net
        </span>
        <span
          className={`inline-flex items-center gap-1 text-xs font-black tabular-nums ${
            positive ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'
          }`}
        >
          {positive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
          {latest >= 0 ? '+' : ''}
          {latest.toFixed(2)} GC
        </span>
      </div>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block h-[34px] w-[112px] shrink-0"
      />
    </div>
  )
}

interface LimboOrbitalPlasmaGaugeProps {
  gaugeProgress: number
  targetProgress: number
  gaugeMaxMult: number
  gaugeStrokeColor: string
  rolling: boolean
  lastOutcome: 'idle' | 'win' | 'lose'
  isGoldOverdrive: boolean
  reducedMotion: boolean
}

function LimboOrbitalPlasmaGauge({
  gaugeProgress,
  targetProgress,
  gaugeMaxMult,
  gaugeStrokeColor,
  rolling,
  lastOutcome,
  isGoldOverdrive,
  reducedMotion,
}: LimboOrbitalPlasmaGaugeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stateRef = useRef({
    gaugeProgress,
    targetProgress,
    gaugeMaxMult,
    gaugeStrokeColor,
    rolling,
    lastOutcome,
    isGoldOverdrive,
    reducedMotion,
  })
  stateRef.current = {
    gaugeProgress,
    targetProgress,
    gaugeMaxMult,
    gaugeStrokeColor,
    rolling,
    lastOutcome,
    isGoldOverdrive,
    reducedMotion,
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0

    const draw = (nowMs: number) => {
      const s = stateRef.current
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(1, rect.width || 340)
      const cssH = Math.max(1, rect.height || 276)
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
      const targetW = Math.round(cssW * dpr)
      const targetH = Math.round(cssH * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      const scale = Math.min(cssW / 340, cssH / 276)
      const offsetX = (cssW - 340 * scale) * 0.5
      const offsetY = (cssH - 276 * scale) * 0.5

      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssW, cssH)
      ctx.translate(offsetX, offsetY)
      ctx.scale(scale, scale)

      const tSec = s.reducedMotion ? 0 : nowMs * 0.001
      const pulse = s.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(tSec * (s.isGoldOverdrive ? 4.4 : s.rolling ? 6.2 : 2.2))

      const startRad = (GAUGE_START_DEG * Math.PI) / 180
      const endRad = ((GAUGE_START_DEG + GAUGE_SWEEP_DEG) * Math.PI) / 180
      const activeDeg = GAUGE_START_DEG + Math.max(2, s.gaugeProgress * GAUGE_SWEEP_DEG)
      const activeRad = (activeDeg * Math.PI) / 180
      const targetDeg = GAUGE_START_DEG + s.targetProgress * GAUGE_SWEEP_DEG
      const targetRad = (targetDeg * Math.PI) / 180

      // 1. Overdrive / Win / Plasma Radial Bloom
      const bloomRadius = s.isGoldOverdrive ? 156 : s.lastOutcome === 'win' && !s.rolling ? 142 : 128
      const bloomGrad = ctx.createRadialGradient(GAUGE_CX, GAUGE_CY, 18, GAUGE_CX, GAUGE_CY, bloomRadius)
      if (s.isGoldOverdrive) {
        bloomGrad.addColorStop(0, `rgba(255, 206, 0, ${(0.22 + pulse * 0.14).toFixed(3)})`)
        bloomGrad.addColorStop(0.55, `rgba(0, 231, 1, ${(0.1 + pulse * 0.06).toFixed(3)})`)
        bloomGrad.addColorStop(1, 'rgba(255, 206, 0, 0)')
      } else if (s.lastOutcome === 'win' && !s.rolling) {
        bloomGrad.addColorStop(0, `rgba(0, 231, 1, ${(0.18 + pulse * 0.1).toFixed(3)})`)
        bloomGrad.addColorStop(0.6, 'rgba(16, 185, 129, 0.06)')
        bloomGrad.addColorStop(1, 'rgba(0, 231, 1, 0)')
      } else if (s.lastOutcome === 'lose' && !s.rolling) {
        bloomGrad.addColorStop(0, 'rgba(237, 65, 99, 0.18)')
        bloomGrad.addColorStop(1, 'rgba(237, 65, 99, 0)')
      } else {
        bloomGrad.addColorStop(0, `rgba(56, 189, 248, ${(0.12 + pulse * 0.06).toFixed(3)})`)
        bloomGrad.addColorStop(1, 'rgba(56, 189, 248, 0)')
      }
      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, bloomRadius, 0, Math.PI * 2)
      ctx.fillStyle = bloomGrad
      ctx.fill()

      // 2. Outer Brushed-Chrome Bezel Ring
      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R + 18, startRad, endRad)
      ctx.strokeStyle = s.isGoldOverdrive
        ? `rgba(251, 191, 36, ${(0.48 + pulse * 0.28).toFixed(3)})`
        : 'rgba(148, 163, 184, 0.24)'
      ctx.lineWidth = s.isGoldOverdrive ? 2.5 : 2
      ctx.lineCap = 'round'
      ctx.stroke()

      // 3. Graduated Illuminated Telemetry Ticks
      const tickCount = 24
      for (let idx = 0; idx <= tickCount; idx += 1) {
        const frac = idx / tickCount
        const deg = GAUGE_START_DEG + frac * GAUGE_SWEEP_DEG
        const isMajor = idx % 6 === 0
        const isMid = idx % 2 === 0
        const lit = frac <= s.gaugeProgress + 0.005
        const p1 = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + 11.5, deg)
        const p2 = polarToCartesian(
          GAUGE_CX,
          GAUGE_CY,
          GAUGE_R + (isMajor ? 21 : isMid ? 17.5 : 14.5),
          deg,
        )
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(p1.x, p1.y)
        ctx.lineTo(p2.x, p2.y)
        if (lit) {
          ctx.strokeStyle = s.isGoldOverdrive
            ? '#fde047'
            : s.gaugeStrokeColor
          ctx.globalAlpha = isMajor ? 0.95 : 0.65
          ctx.shadowColor = s.gaugeStrokeColor
          ctx.shadowBlur = isMajor ? 7 : 4
        } else {
          ctx.strokeStyle = isMajor ? 'rgba(226, 232, 240, 0.44)' : 'rgba(148, 163, 184, 0.22)'
        }
        ctx.lineWidth = isMajor ? 2 : isMid ? 1.35 : 0.9
        ctx.lineCap = 'round'
        ctx.stroke()
        ctx.restore()
      }

      // 4. Recessed Obsidian Pressure Track
      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R, startRad, endRad)
      ctx.strokeStyle = 'rgba(15, 33, 46, 0.95)'
      ctx.lineWidth = 16
      ctx.lineCap = 'round'
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R, startRad, endRad)
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)'
      ctx.lineWidth = 11.5
      ctx.lineCap = 'round'
      ctx.stroke()

      // 5. Layered Sweeping Neon Plasma Progress Arc
      const arcGrad = ctx.createLinearGradient(
        GAUGE_CX - GAUGE_R,
        GAUGE_CY + GAUGE_R * 0.6,
        GAUGE_CX + GAUGE_R,
        GAUGE_CY - GAUGE_R * 0.6,
      )
      const gradStart =
        s.lastOutcome === 'lose' && !s.rolling
          ? '#9f1239'
          : s.isGoldOverdrive
            ? '#00e701'
            : s.lastOutcome === 'win' && !s.rolling
              ? '#059669'
              : '#0284c7'
      arcGrad.addColorStop(0, gradStart)
      arcGrad.addColorStop(1, s.gaugeStrokeColor)

      // Atmospheric outer plasma glow pass
      ctx.save()
      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R, startRad, activeRad)
      ctx.strokeStyle = s.gaugeStrokeColor
      ctx.globalAlpha = 0.28 + pulse * 0.16
      ctx.lineWidth = 18
      ctx.lineCap = 'round'
      ctx.shadowColor = s.gaugeStrokeColor
      ctx.shadowBlur = s.isGoldOverdrive ? 26 : 18
      ctx.stroke()
      ctx.restore()

      // Primary neon arc stroke
      ctx.save()
      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R, startRad, activeRad)
      ctx.strokeStyle = arcGrad
      ctx.lineWidth = 12
      ctx.lineCap = 'round'
      ctx.shadowColor = s.gaugeStrokeColor
      ctx.shadowBlur = 12
      ctx.stroke()
      ctx.restore()

      // Inner incandescent plasma filament
      ctx.save()
      ctx.beginPath()
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R, startRad, activeRad)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
      ctx.lineWidth = 2.6
      ctx.lineCap = 'round'
      ctx.stroke()
      ctx.restore()

      // Orbiting plasma energy pips along active arc when live
      if (!s.reducedMotion && s.gaugeProgress > 0.04) {
        for (let i = 0; i < 3; i += 1) {
          const frac = ((tSec * (s.rolling ? 0.95 : 0.42) + i * 0.333) % 1) * s.gaugeProgress
          const pDeg = GAUGE_START_DEG + frac * GAUGE_SWEEP_DEG
          const pt = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R, pDeg)
          ctx.beginPath()
          ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
          ctx.fill()
        }
      }

      // 6. Glowing Target Threshold Marker Notch
      const tInner = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R - 14, targetDeg)
      const tOuter = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + 14, targetDeg)
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(tInner.x, tInner.y)
      ctx.lineTo(tOuter.x, tOuter.y)
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 3.2
      ctx.lineCap = 'round'
      ctx.shadowColor = '#fbbf24'
      ctx.shadowBlur = 10
      ctx.stroke()

      const tTip = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + 17.5, targetDeg)
      ctx.beginPath()
      ctx.arc(tTip.x, tTip.y, 2.6, 0, Math.PI * 2)
      ctx.fillStyle = '#fef08a'
      ctx.fill()
      ctx.restore()

      // 7. Leading Rocket-Tip Luminous Plasma Beacon
      const tipPos = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R, activeDeg)
      const beaconR = 11 + pulse * 4
      const beaconGrad = ctx.createRadialGradient(tipPos.x, tipPos.y, 1, tipPos.x, tipPos.y, beaconR)
      beaconGrad.addColorStop(0, '#ffffff')
      beaconGrad.addColorStop(0.35, s.gaugeStrokeColor)
      beaconGrad.addColorStop(1, 'rgba(56, 189, 248, 0)')
      ctx.beginPath()
      ctx.arc(tipPos.x, tipPos.y, beaconR, 0, Math.PI * 2)
      ctx.fillStyle = beaconGrad
      ctx.fill()

      ctx.save()
      ctx.beginPath()
      ctx.arc(tipPos.x, tipPos.y, 5.5, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = s.gaugeStrokeColor
      ctx.lineWidth = 2.6
      ctx.shadowColor = s.gaugeStrokeColor
      ctx.shadowBlur = 10
      ctx.fill()
      ctx.stroke()
      ctx.restore()

      // Subtle inner dashed telemetry ring
      ctx.save()
      ctx.beginPath()
      ctx.setLineDash([2, 6])
      ctx.arc(GAUGE_CX, GAUGE_CY, GAUGE_R - 20, startRad, endRad)
      ctx.strokeStyle = s.isGoldOverdrive ? 'rgba(253, 224, 71, 0.32)' : 'rgba(148, 163, 184, 0.16)'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.restore()

      // 8. Crisp Monospace Scale End Labels
      ctx.save()
      ctx.font = '700 11px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace'
      ctx.fillStyle = 'rgba(148, 163, 184, 0.78)'
      ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'
      ctx.fillText('1.00×', 52, 240)
      ctx.textAlign = 'right'
      const maxLabel = s.gaugeMaxMult >= 100 ? `${Math.round(s.gaugeMaxMult)}×` : `${s.gaugeMaxMult.toFixed(1)}×`
      ctx.fillText(maxLabel, 288, 240)
      ctx.restore()

      // Subtle angle marker check for targetRad reference
      void targetRad

      ctx.restore()
    }

    if (reducedMotion) {
      draw(0)
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw(0)) : null
      ro?.observe(canvas)
      return () => {
        ro?.disconnect()
      }
    }

    const tick = (now: number) => {
      draw(now)
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [
    gaugeProgress,
    targetProgress,
    gaugeMaxMult,
    gaugeStrokeColor,
    rolling,
    lastOutcome,
    isGoldOverdrive,
    reducedMotion,
  ])

  return <canvas ref={canvasRef} aria-hidden="true" className="block h-full w-full" />
}

type LimboOutcomeReadout = {
  seq: number
  won: boolean
  overdrive: boolean
  target: number
  rolled: number
  stake: number
  payout: number
  net: number
}

export function LimboGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtp = oddsBoostedRtp(HOUSE_EDGE_FACTOR, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  const [target, setTarget] = useState(2)
  const [dockStake, setDockStake] = useState(10)
  const [displayValue, setDisplayValue] = useState(1.0)
  const [lastOutcome, setLastOutcome] = useState<'idle' | 'win' | 'lose'>('idle')
  const [lastSummary, setLastSummary] = useState<LimboOutcomeReadout | null>(null)
  const [rollSeq, setRollSeq] = useState(0)
  const [rolling, setRolling] = useState(false)
  const [winStreak, setWinStreak] = useState(0)
  const [profitHistory, setProfitHistory] = useState<number[]>([0])
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const rafRef = useRef<number | null>(null)
  const rollingRef = useRef(false)

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const winChance = Number(clamp(effectiveRtp / Math.max(MIN_TARGET, target), 0.01, 98.8).toFixed(4))

  const updateFromTarget = (nextTargetRaw: number) => {
    if (!Number.isFinite(nextTargetRaw)) return
    setTarget(Number(clamp(nextTargetRaw, MIN_TARGET, MAX_TARGET).toFixed(2)))
  }

  const updateFromChance = (nextChanceRaw: number) => {
    if (!Number.isFinite(nextChanceRaw) || nextChanceRaw <= 0) return
    const boundedChance = clamp(nextChanceRaw, 0.01, 98.8)
    const impliedTarget = effectiveRtp / boundedChance
    setTarget(Number(clamp(impliedTarget, MIN_TARGET, MAX_TARGET).toFixed(2)))
  }

  const executeRound = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (rollingRef.current || !placeStake(stake, 'limbo')) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      setDockStake(stake)
      rollingRef.current = true
      setRolling(true)
      setLastOutcome('idle')
      playSound('spin')
      triggerHaptic('spinKick')

      const receipt = nextRoll('limbo')
      const generated = Number(
        clamp((effectiveRtp / 100) / Math.max(0.0001, 1 - receipt.roll), 1.0, MAX_TARGET).toFixed(2),
      )

      const finishRound = (resolve: (value: { profit: number; won: boolean }) => void) => {
        setDisplayValue(generated)
        const nextSeq = Date.now()
        setRollSeq((s) => s + 1)
        rollingRef.current = false
        setRolling(false)

        const won = generated >= target
        const chance = clamp(effectiveRtp / target, 0.01, 99)
        const payout = won ? round2(stake * target) : 0
        const net = round2(payout - stake)
        const overdrive = won && (target >= 5 || generated >= 5)

        setLastOutcome(won ? 'win' : 'lose')
        setLastSummary({
          seq: nextSeq,
          won,
          overdrive,
          target,
          rolled: generated,
          stake,
          payout,
          net,
        })
        setWinStreak((prev) => (won ? prev + 1 : 0))
        setProfitHistory((prev) => {
          const lastNet = prev[prev.length - 1] ?? 0
          return [...prev.slice(-31), round2(lastNet + net)]
        })

        if (won) {
          creditReturn(payout, 'limbo', { target, chance, roll: receipt.roll })
          if (target >= getBigWinThreshold('limbo')) {
            setBigWin({ amount: payout, multiplier: target })
            playSound('bigwin')
            triggerHaptic('bigWin')
          } else {
            playSound('win')
            triggerHaptic('win')
          }
        } else {
          playSound('lose')
          triggerHaptic('tap')
        }

        const result: BetResult = {
          id: `limbo-${Date.now()}-${receipt.nonce}`,
          game: 'limbo',
          stake,
          payout,
          net,
          multiplier: won ? target : 0,
          won,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { target, generated, chance },
        }
        setResults((current) => [result, ...current].slice(0, 14))
        resolve({ profit: net, won })
      }

      return new Promise((resolve) => {
        if (reducedMotion) {
          window.setTimeout(() => finishRound(resolve), 32)
          return
        }

        // Rocket Odometer Roll-Up Animation: fast log-blended ease-out-quart acceleration to target roll
        const durationMs = turboMode ? 88 : 340
        const startTime = performance.now()
        const startVal = 1.0
        const logTarget = Math.log(Math.max(1.01, generated))

        const step = (now: number) => {
          const elapsed = now - startTime
          const progress = Math.min(1, elapsed / durationMs)
          const eased = 1 - Math.pow(1 - progress, 4)
          const linearVal = startVal + (generated - startVal) * eased
          const logVal = Math.exp(eased * logTarget)
          const current = generated > 3 ? logVal * 0.72 + linearVal * 0.28 : linearVal
          setDisplayValue(Number(clamp(current, 1.0, generated).toFixed(2)))

          if (progress < 1) {
            rafRef.current = window.requestAnimationFrame(step)
          } else {
            rafRef.current = null
            finishRound(resolve)
          }
        }

        rafRef.current = window.requestAnimationFrame(step)
      })
    },
    [creditReturn, effectiveRtp, placeStake, reducedMotion, target, turboMode],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      void executeRound(stake)
    },
    [executeRound],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('limbo', lastStakeRef.current)
    return executeRound(stake)
  }, [executeRound])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('limbo', lastStakeRef.current))
  }, Boolean(bigWin) || !rolling)

  // Logarithmic pressure gauge mapping so low & extreme targets both sweep dramatically
  const gaugeMaxMult = Math.max(10, target * 2.5)
  const logMax = Math.log10(gaugeMaxMult)
  const gaugeProgress = clamp(Math.log10(Math.max(1, displayValue)) / Math.max(0.1, logMax), 0, 1)
  const targetProgress = clamp(Math.log10(Math.max(1.01, target)) / Math.max(0.1, logMax), 0.06, 0.94)

  const isGoldOverdrive = !rolling && lastOutcome === 'win' && Boolean(lastSummary?.overdrive)

  const gaugeStrokeColor = rolling
    ? '#38bdf8'
    : isGoldOverdrive
      ? '#ffce00'
      : lastOutcome === 'win'
        ? '#00e701'
        : lastOutcome === 'lose'
          ? '#ed4163'
          : '#38bdf8'

  const heroColorClass =
    rolling
      ? 'text-sky-100 drop-shadow-[0_0_26px_rgba(56,189,248,0.52)]'
      : isGoldOverdrive
        ? 'text-[#fef08a] drop-shadow-[0_0_36px_rgba(255,206,0,0.68)]'
        : lastOutcome === 'win'
          ? 'text-[#00e701] drop-shadow-[0_0_32px_rgba(0,231,1,0.56)]'
          : lastOutcome === 'lose'
            ? 'text-[#ff6b8a] drop-shadow-[0_0_28px_rgba(237,65,99,0.55)]'
            : 'text-[var(--text-primary)]'

  return (
    <GameWorkspace
      game="limbo"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={rolling}
      expectedMultiplier={target}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Target Presets</span>
            <span className="font-bold text-[var(--text-muted)] tabular-nums">
              {formatMultiplier(target)}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {TARGET_PRESETS.slice(0, 4).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={rolling}
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setTarget(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  target === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {preset}×
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {TARGET_PRESETS.slice(4).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={rolling}
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  setTarget(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  target === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {preset}×
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {effectiveRtp.toFixed(1)}% RTP
            </span>
          </div>
        </div>
      }
    >
      {/* Neon Rocket Pressure Gauge Cabinet */}
      <div className="relative mx-auto flex min-h-[460px] w-full max-w-3xl flex-col justify-between gap-4 overflow-x-clip rounded-3xl border-2 border-sky-400/30 bg-[radial-gradient(ellipse_at_50%_0%,rgba(56,189,248,0.16)_0%,rgba(9,17,28,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(125,211,252,0.22)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-sky-400 via-amber-300 to-[#00e701]"
        />
        {/* Telemetry Header: Hot-Streak Flame Counter + Live Session Profit Sparkline + Recent Multipliers */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Hot-Streak Flame Counter */}
            <motion.div
              key={`limbo-streak-${winStreak}`}
              initial={winStreak > 0 && !turboMode ? { scale: 0.85 } : false}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 20 }}
              aria-label={`Win streak ${winStreak}`}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black tracking-wide tabular-nums transition-all ${
                winStreak >= 3
                  ? 'border-amber-400/70 bg-gradient-to-r from-amber-500/25 via-orange-500/25 to-rose-500/25 text-amber-200 shadow-[0_0_22px_rgba(245,158,11,0.38)]'
                  : winStreak >= 1
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/10 bg-[#121d28]/90 text-[var(--text-muted)]'
              }`}
            >
              <Flame
                className={`h-4 w-4 ${
                  winStreak >= 3
                    ? 'animate-pulse fill-amber-400 text-orange-400'
                    : winStreak >= 1
                      ? 'text-emerald-400'
                      : 'text-slate-500'
                }`}
              />
              <span>{winStreak}× STREAK</span>
            </motion.div>

            {/* Compact Canvas Live Session Profit Sparkline */}
            <LimboProfitSparkline points={profitHistory} />
          </div>

          {/* Top-Right Recent Multiplier Pill Strip */}
          <div
            aria-label="Recent limbo multipliers"
            className="no-scrollbar flex min-h-[34px] max-w-full flex-1 items-center justify-end gap-1.5 overflow-x-auto"
          >
            <AnimatePresence initial={false}>
              {results.length === 0 ? (
                <span className="text-xs font-semibold text-[var(--text-muted)]">
                  Recent draws appear here
                </span>
              ) : (
                results.slice(0, 8).map((item) => {
                  const rolledNum = Number(item.meta?.generated ?? 1)
                  return (
                    <motion.span
                      key={item.id}
                      initial={turboMode ? { opacity: 1 } : { opacity: 0, x: 16, scale: 0.8 }}
                      animate={{ opacity: 1, x: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.7 }}
                      transition={{ duration: turboMode ? 0.05 : 0.2 }}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold tabular-nums shadow-sm ${
                        item.won
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_12px_rgba(0,231,1,0.28)]'
                          : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {rolledNum.toFixed(2)}×
                    </motion.span>
                  )
                })
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Animated Radial/Arc Rocket-Multiplier Pressure Gauge Stage */}
        <motion.div
          key={`limbo-stage-${lastOutcome === 'lose' ? rollSeq : 0}`}
          animate={
            lastOutcome === 'lose' && !rolling && !reducedMotion && rollSeq > 0
              ? { x: [0, -6, 6, -3, 3, 0] }
              : { x: 0 }
          }
          transition={{ duration: 0.3 }}
          className="relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl py-2"
        >
          {/* Dynamic Emerald / Gold Overdrive / Crimson Ambient Burst Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute h-64 w-64 rounded-full blur-3xl transition-colors duration-300"
            style={{
              backgroundColor: isGoldOverdrive
                ? 'rgba(255, 206, 0, 0.28)'
                : lastOutcome === 'win'
                  ? 'rgba(0, 231, 1, 0.24)'
                  : lastOutcome === 'lose'
                    ? 'rgba(237, 65, 99, 0.22)'
                    : 'rgba(56, 189, 248, 0.14)',
            }}
          />

          {/* Dynamic Emerald Shockwave Flash on Target Beat + >= 5x Gold Overdrive Ring */}
          <AnimatePresence>
            {rollSeq > 0 && !rolling && lastOutcome === 'win' && (
              <motion.div
                key={`limbo-win-flash-${rollSeq}`}
                aria-hidden="true"
                initial={{ opacity: reducedMotion ? 0.45 : 0.85 }}
                animate={{ opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0.24 : 0.62, ease: 'easeOut' }}
                className="pointer-events-none absolute inset-0 rounded-2xl"
                style={{
                  background: isGoldOverdrive
                    ? 'radial-gradient(circle at center, rgba(255,206,0,0.28), rgba(0,231,1,0.16) 52%, transparent 80%)'
                    : 'radial-gradient(circle at center, rgba(0,231,1,0.28), rgba(16,185,129,0.12) 55%, transparent 82%)',
                }}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {rollSeq > 0 && !rolling && !reducedMotion && (
              <>
                <motion.span
                  key={`limbo-burst-primary-${rollSeq}`}
                  aria-hidden="true"
                  initial={{ scale: 0.66, opacity: 0.96 }}
                  animate={{ scale: isGoldOverdrive ? 1.56 : 1.4, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: turboMode ? 0.26 : 0.56, ease: 'easeOut' }}
                  className={`pointer-events-none absolute h-60 w-60 rounded-full border-[3px] ${
                    lastOutcome === 'win'
                      ? 'border-[#00e701] shadow-[0_0_36px_rgba(0,231,1,0.75)]'
                      : 'border-[#ed4163] shadow-[0_0_32px_rgba(237,65,99,0.62)]'
                  }`}
                />
                {isGoldOverdrive && (
                  <>
                    <motion.span
                      key={`limbo-overdrive-ring-1-${rollSeq}`}
                      aria-hidden="true"
                      initial={{ scale: 0.72, opacity: 1 }}
                      animate={{ scale: 1.72, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: turboMode ? 0.34 : 0.72, delay: 0.05, ease: 'easeOut' }}
                      className="pointer-events-none absolute h-64 w-64 rounded-full border-[4px] border-amber-300 shadow-[0_0_44px_rgba(255,206,0,0.92),inset_0_0_24px_rgba(255,206,0,0.45)]"
                    />
                    <motion.span
                      key={`limbo-overdrive-ring-2-${rollSeq}`}
                      aria-hidden="true"
                      initial={{ scale: 0.6, opacity: 0.9 }}
                      animate={{ scale: 1.92, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: turboMode ? 0.38 : 0.84, delay: 0.12, ease: 'easeOut' }}
                      className="pointer-events-none absolute h-60 w-60 rounded-full border-2 border-yellow-100/90"
                    />
                  </>
                )}
              </>
            )}
          </AnimatePresence>

          <div className="relative flex h-[284px] w-full max-w-[356px] items-center justify-center">
            {/* Persistent Golden Overdrive Perimeter Ring when >= 5x Win Lands */}
            {isGoldOverdrive && (
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute h-[254px] w-[254px] rounded-full border-2 border-amber-300/75 shadow-[0_0_36px_rgba(255,206,0,0.45),inset_0_0_24px_rgba(255,206,0,0.2)] ${
                  reducedMotion ? '' : 'animate-pulse'
                }`}
              />
            )}

            <LimboOrbitalPlasmaGauge
              gaugeProgress={gaugeProgress}
              targetProgress={targetProgress}
              gaugeMaxMult={gaugeMaxMult}
              gaugeStrokeColor={gaugeStrokeColor}
              rolling={rolling}
              lastOutcome={lastOutcome}
              isGoldOverdrive={isGoldOverdrive}
              reducedMotion={reducedMotion}
            />

            {/* Centered Rocket Odometer Readout Inside Gauge */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-5">
              <span
                className={`mb-1.5 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.16em] transition-colors ${
                  rolling
                    ? 'border-sky-400/60 bg-sky-950/90 text-sky-200'
                    : isGoldOverdrive
                      ? 'border-amber-300/80 bg-[#2d2004]/95 text-amber-200 shadow-[0_0_16px_rgba(255,206,0,0.45)]'
                      : lastOutcome === 'win'
                        ? 'border-emerald-400/65 bg-[#052613]/95 text-emerald-200'
                        : lastOutcome === 'lose'
                          ? 'border-rose-400/60 bg-[#2c0915]/95 text-rose-200'
                          : 'border-white/10 bg-[#0e1b26]/90 text-slate-300'
                }`}
              >
                {isGoldOverdrive ? (
                  <Zap className="h-3 w-3 text-amber-300" />
                ) : (
                  <Rocket className="h-3 w-3 text-amber-300" />
                )}
                {rolling
                  ? 'Rocket Odometer'
                  : isGoldOverdrive
                    ? '5×+ Gold Overdrive'
                    : lastOutcome === 'win'
                      ? 'Target Beat'
                      : lastOutcome === 'lose'
                        ? 'Below Target'
                        : 'Pressure Gauge'}
              </span>

              <motion.div
                key={`limbo-hero-${rollSeq}`}
                initial={
                  rollSeq > 0 && !reducedMotion && !turboMode
                    ? { scale: lastOutcome === 'win' ? (isGoldOverdrive ? 1.18 : 1.12) : 0.92 }
                    : false
                }
                animate={
                  rolling && !reducedMotion
                    ? { y: [0, -1.5, 0], scale: 1.02 }
                    : { y: 0, scale: 1 }
                }
                transition={
                  rolling && !reducedMotion
                    ? { duration: 0.14, repeat: Infinity, ease: 'easeInOut' }
                    : { type: 'spring', stiffness: 380, damping: 20 }
                }
                aria-live="polite"
                className={`relative z-10 select-none rounded-xl border px-3 py-1 text-center font-mono text-5xl font-black tracking-tight tabular-nums transition-colors duration-150 sm:text-6xl ${
                  rolling
                    ? 'border-sky-400/35 bg-[#081521]/75'
                    : isGoldOverdrive
                      ? 'border-amber-400/50 bg-[#1c1504]/75'
                      : lastOutcome === 'win'
                        ? 'border-emerald-400/40 bg-[#061c10]/70'
                        : lastOutcome === 'lose'
                          ? 'border-rose-500/40 bg-[#200811]/70'
                          : 'border-transparent bg-transparent'
                } ${heroColorClass}`}
              >
                {displayValue.toFixed(2)}×
              </motion.div>

              <div className="relative z-10 mt-2.5 flex items-center gap-2 text-xs font-bold">
                <span className="rounded-full border border-amber-400/40 bg-[#121d28]/95 px-3 py-0.5 text-amber-200 tabular-nums">
                  Target {target.toFixed(2)}×
                </span>
              </div>
            </div>
          </div>

          {/* Clean High-Contrast Win / Miss Readout Strip (fixed single-row height for 0px shift) */}
          <div className="relative z-10 mt-1 flex h-[40px] w-full items-center justify-center overflow-hidden px-2">
            <AnimatePresence mode="wait">
              {lastSummary && !rolling ? (
                <motion.div
                  key={`limbo-readout-${lastSummary.seq}`}
                  role="status"
                  aria-live="polite"
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: turboMode ? 0.08 : 0.2 }}
                  className={`inline-flex max-w-full flex-nowrap items-center justify-center gap-x-2.5 overflow-hidden whitespace-nowrap rounded-xl border px-3.5 py-1.5 text-xs font-extrabold tabular-nums shadow-lg ${
                    lastSummary.won
                      ? lastSummary.overdrive
                        ? 'border-amber-300/85 bg-[#231904]/95 text-amber-100 shadow-[0_0_24px_rgba(255,206,0,0.34)]'
                        : 'border-[#00e701]/80 bg-[#052412]/95 text-emerald-100 shadow-[0_0_20px_rgba(0,231,1,0.28)]'
                      : 'border-rose-500/80 bg-[#2a0914]/95 text-rose-100 shadow-[0_0_18px_rgba(237,65,99,0.25)]'
                  }`}
                >
                  {lastSummary.won ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 uppercase tracking-wider">
                        {lastSummary.overdrive ? (
                          <Zap className="h-3.5 w-3.5 text-amber-300" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#00e701]" />
                        )}
                        <span>{lastSummary.overdrive ? 'Overdrive Win' : 'Target Beat'}</span>
                      </span>
                      <span className="text-[#4ade80]">+{lastSummary.net.toFixed(2)} GC</span>
                      <span className="text-[11px] font-bold text-white/85">
                        Return {lastSummary.payout.toFixed(2)} GC
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 uppercase tracking-wider">
                        <XCircle className="h-3.5 w-3.5 text-rose-400" />
                        <span>Missed Target</span>
                      </span>
                      <span className="text-rose-200">
                        {lastSummary.rolled.toFixed(2)}× &lt; {lastSummary.target.toFixed(2)}×
                      </span>
                      <span className="text-[11px] font-bold text-rose-300">
                        -{lastSummary.stake.toFixed(2)} GC
                      </span>
                    </>
                  )}
                </motion.div>
              ) : (
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {rolling ? 'Rolling rocket multiplier…' : `Beat ${target.toFixed(2)}× to win · ${winChance.toFixed(2)}% chance`}
                </span>
              )}
            </AnimatePresence>
          </div>
        </motion.div>

        {/* Clean Bottom Two-Column Target Multiplier + Win Chance Stat Strip */}
        <div className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="limbo-target-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Target Multiplier
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="limbo-target-input"
                type="number"
                min={MIN_TARGET}
                max={MAX_TARGET}
                step={0.01}
                disabled={rolling}
                value={target}
                onChange={(e) => updateFromTarget(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <X className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>

          <div>
            <label
              htmlFor="limbo-chance-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Win Chance
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="limbo-chance-input"
                type="number"
                min={0.01}
                max={96.04}
                step={0.01}
                disabled={rolling}
                value={winChance}
                onChange={(e) => updateFromChance(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <Percent className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Quick Target Presets + Launch CTA */}
      <div
        data-mobile-thumb-bar="limbo-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-4 gap-1">
          {([1.5, 2, 5, 10] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={rolling}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setTarget(preset)
              }}
              className={`min-h-[34px] rounded-xl border px-1.5 py-1 text-[11px] font-black tabular-nums transition active:scale-[0.97] disabled:opacity-45 ${
                target === preset
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {preset}×
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={rolling}
          onClick={() => handlePlay(dockStake)}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Rocket className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {rolling ? 'Launching…' : `Target ${target.toFixed(2)}× · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="limbo"
        gameTitle="Limbo"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
