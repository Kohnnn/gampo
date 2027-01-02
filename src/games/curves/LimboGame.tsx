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

function describeArc(cx: number, cy: number, radius: number, startDeg: number, endDeg: number): string {
  const span = Math.max(0.5, endDeg - startDeg)
  const start = polarToCartesian(cx, cy, radius, startDeg)
  const end = polarToCartesian(cx, cy, radius, startDeg + span)
  const largeArc = span > 180 ? 1 : 0
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
}

function LimboProfitSparkline({ points }: { points: readonly number[] }) {
  const w = 136
  const h = 34
  const padX = 4
  const padY = 5
  const latest = points[points.length - 1] ?? 0
  const positive = latest >= 0
  const minVal = Math.min(0, ...points)
  const maxVal = Math.max(0, ...points)
  const span = Math.max(1, maxVal - minVal)

  const coords = points.map((val, idx) => {
    const x =
      points.length <= 1
        ? w - padX
        : padX + (idx / (points.length - 1)) * (w - padX * 2)
    const y = padY + (1 - (val - minVal) / span) * (h - padY * 2)
    return { x, y }
  })

  const zeroY = padY + (1 - (0 - minVal) / span) * (h - padY * 2)
  const linePath = coords.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')
  const areaPath =
    coords.length >= 2
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L${coords[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`
      : ''
  const lastPt = coords[coords.length - 1] ?? { x: w - padX, y: zeroY }
  const strokeColor = positive ? '#00e701' : '#ed4163'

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
      <svg viewBox={`0 0 ${w} ${h}`} className="h-[34px] w-[112px] shrink-0 overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id="limbo-spark-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.32" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={zeroY}
          x2={w - padX}
          y2={zeroY}
          stroke="rgba(148, 163, 184, 0.35)"
          strokeDasharray="2.5 2.5"
          strokeWidth="1"
        />
        {areaPath && <path d={areaPath} fill="url(#limbo-spark-fill)" />}
        {coords.length >= 2 && (
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        <circle cx={lastPt.x} cy={lastPt.y} r="3" fill={strokeColor} />
        <circle cx={lastPt.x} cy={lastPt.y} r="5.5" fill={strokeColor} fillOpacity="0.25" />
      </svg>
    </div>
  )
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

  const activeEndDeg = GAUGE_START_DEG + Math.max(2, gaugeProgress * GAUGE_SWEEP_DEG)
  const targetDeg = GAUGE_START_DEG + targetProgress * GAUGE_SWEEP_DEG
  const trackArcPath = describeArc(GAUGE_CX, GAUGE_CY, GAUGE_R, GAUGE_START_DEG, GAUGE_START_DEG + GAUGE_SWEEP_DEG)
  const activeArcPath = describeArc(GAUGE_CX, GAUGE_CY, GAUGE_R, GAUGE_START_DEG, activeEndDeg)
  const tipPos = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R, activeEndDeg)
  const targetInner = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R - 13, targetDeg)
  const targetOuter = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + 13, targetDeg)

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

            {/* Compact SVG Live Session Profit Sparkline */}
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

            <svg
              viewBox="0 0 340 276"
              className="h-full w-full overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <filter id="limbo-gauge-glow" x="-30%" y="-30%" width="160%" height="160%">
                  <feGaussianBlur stdDeviation="5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <linearGradient id="limbo-arc-grad" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop
                    offset="0%"
                    stopColor={
                      lastOutcome === 'lose' && !rolling
                        ? '#9f1239'
                        : isGoldOverdrive
                          ? '#00e701'
                          : lastOutcome === 'win' && !rolling
                            ? '#059669'
                            : '#0284c7'
                    }
                  />
                  <stop offset="100%" stopColor={gaugeStrokeColor} />
                </linearGradient>
              </defs>

              {/* Outer Brushed-Chrome Bezel Ring */}
              <path
                d={describeArc(GAUGE_CX, GAUGE_CY, GAUGE_R + 18, GAUGE_START_DEG, GAUGE_START_DEG + GAUGE_SWEEP_DEG)}
                fill="none"
                stroke={isGoldOverdrive ? 'rgba(251, 191, 36, 0.52)' : 'rgba(148, 163, 184, 0.22)'}
                strokeWidth={isGoldOverdrive ? '2.5' : '2'}
                strokeLinecap="round"
              />

              {/* Graduated Telemetry Ticks */}
              {Array.from({ length: 13 }, (_, idx) => {
                const frac = idx / 12
                const deg = GAUGE_START_DEG + frac * GAUGE_SWEEP_DEG
                const p1 = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + 12, deg)
                const p2 = polarToCartesian(GAUGE_CX, GAUGE_CY, GAUGE_R + (idx % 3 === 0 ? 20 : 16), deg)
                return (
                  <line
                    key={idx}
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={
                      isGoldOverdrive && idx % 3 === 0
                        ? 'rgba(253, 224, 71, 0.72)'
                        : idx % 3 === 0
                          ? 'rgba(226, 232, 240, 0.45)'
                          : 'rgba(148, 163, 184, 0.25)'
                    }
                    strokeWidth={idx % 3 === 0 ? 1.8 : 1}
                    strokeLinecap="round"
                  />
                )
              })}

              {/* Recessed Obsidian Pressure Track */}
              <path
                d={trackArcPath}
                fill="none"
                stroke="rgba(15, 33, 46, 0.95)"
                strokeWidth="16"
                strokeLinecap="round"
              />
              <path
                d={trackArcPath}
                fill="none"
                stroke="rgba(51, 65, 85, 0.55)"
                strokeWidth="12"
                strokeLinecap="round"
              />

              {/* Sweeping Illuminated Rocket-Multiplier Pressure Arc */}
              <path
                d={activeArcPath}
                fill="none"
                stroke="url(#limbo-arc-grad)"
                strokeWidth="12"
                strokeLinecap="round"
                filter="url(#limbo-gauge-glow)"
              />

              {/* Target Threshold Marker Notch */}
              <line
                x1={targetInner.x}
                y1={targetInner.y}
                x2={targetOuter.x}
                y2={targetOuter.y}
                stroke="#fbbf24"
                strokeWidth="3"
                strokeLinecap="round"
              />

              {/* Leading Rocket-Tip Glowing Beacon Dot */}
              <circle cx={tipPos.x} cy={tipPos.y} r="10" fill={gaugeStrokeColor} fillOpacity="0.28" />
              <circle cx={tipPos.x} cy={tipPos.y} r="5.5" fill="#ffffff" stroke={gaugeStrokeColor} strokeWidth="2.5" />

              {/* Scale End Labels */}
              <text
                x="52"
                y="240"
                fill="rgba(148,163,184,0.75)"
                fontSize="11"
                fontWeight="700"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                1.00×
              </text>
              <text
                x="288"
                y="240"
                textAnchor="end"
                fill="rgba(148,163,184,0.75)"
                fontSize="11"
                fontWeight="700"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                {gaugeMaxMult >= 100 ? `${Math.round(gaugeMaxMult)}×` : `${gaugeMaxMult.toFixed(1)}×`}
              </text>
            </svg>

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
