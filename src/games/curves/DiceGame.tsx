import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowLeftRight, Dices, Flame, Percent, Shield, TrendingDown, TrendingUp, X, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, round2 } from '../../core/format'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

const BASE_RTP_PCT = 98 // 98% baseline Dice RTP (scales up to 98.8% Balanced / 99.8% Lucky)

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

function SessionProfitSparkline({ points }: { points: readonly number[] }) {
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
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const padX = 4
    const padY = 5
    const minVal = Math.min(0, ...points)
    const maxVal = Math.max(0, ...points)
    const span = Math.max(1, maxVal - minVal)
    const strokeColor = positive ? '#00e701' : '#ed4163'

    const coords = points.map((val, idx) => ({
      x: points.length <= 1 ? w - padX : padX + (idx / (points.length - 1)) * (w - padX * 2),
      y: padY + (1 - (val - minVal) / span) * (h - padY * 2),
    }))
    const zeroY = padY + (1 - (0 - minVal) / span) * (h - padY * 2)

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'
    ctx.lineWidth = 1
    ctx.setLineDash([2.5, 2.5])
    ctx.beginPath()
    ctx.moveTo(padX, zeroY)
    ctx.lineTo(w - padX, zeroY)
    ctx.stroke()
    ctx.setLineDash([])

    if (coords.length >= 2) {
      const grad = ctx.createLinearGradient(0, padY, 0, h - padY)
      grad.addColorStop(0, positive ? 'rgba(0, 231, 1, 0.32)' : 'rgba(237, 65, 99, 0.32)')
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.beginPath()
      ctx.moveTo(coords[0].x, coords[0].y)
      for (let i = 1; i < coords.length; i += 1) ctx.lineTo(coords[i].x, coords[i].y)
      ctx.lineTo(coords[coords.length - 1].x, zeroY)
      ctx.lineTo(coords[0].x, zeroY)
      ctx.closePath()
      ctx.fillStyle = grad
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(coords[0].x, coords[0].y)
      for (let i = 1; i < coords.length; i += 1) ctx.lineTo(coords[i].x, coords[i].y)
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()
    }

    const lastPt = coords[coords.length - 1] ?? { x: w - padX, y: zeroY }
    ctx.fillStyle = strokeColor
    ctx.shadowColor = strokeColor
    ctx.shadowBlur = 8
    ctx.beginPath()
    ctx.arc(lastPt.x, lastPt.y, 3, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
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
        className="h-[34px] w-[112px] shrink-0"
      />
    </div>
  )
}

export function DiceGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)
  const effectiveEdgePct = round2(100 - effectiveRtpPct)

  const [threshold, setThreshold] = useState(50.5)
  const [direction, setDirection] = useState<'over' | 'under'>('over')
  const [roll, setRoll] = useState<number | null>(null)
  const [rollSeq, setRollSeq] = useState(0)
  const [lastWon, setLastWon] = useState<boolean | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [winStreak, setWinStreak] = useState(0)
  const [profitHistory, setProfitHistory] = useState<number[]>([0])
  const [results, setResults] = useState<BetResult[]>([])
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)
  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    lastStakeRef.current = safe
    setStrategyStake(safe)
  }, [])

  const chance = useMemo(
    () => Number(clamp(direction === 'over' ? 100 - threshold : threshold, 2, 98).toFixed(2)),
    [direction, threshold],
  )
  const multiplier = useMemo(
    () => Number((effectiveRtpPct / Math.max(0.01, chance)).toFixed(4)),
    [chance, effectiveRtpPct],
  )

  const updateFromChance = (nextChanceRaw: number) => {
    if (!Number.isFinite(nextChanceRaw)) return
    const nextChance = Number(clamp(nextChanceRaw, 2, 98).toFixed(2))
    const nextThreshold = direction === 'over' ? 100 - nextChance : nextChance
    setThreshold(Number(clamp(nextThreshold, 2, 98).toFixed(2)))
  }

  const updateFromMultiplier = (nextMultRaw: number) => {
    if (!Number.isFinite(nextMultRaw) || nextMultRaw <= 1) return
    const impliedChance = effectiveRtpPct / nextMultRaw
    updateFromChance(impliedChance)
  }

  const toggleDirection = () => {
    playSound('click')
    triggerHaptic('tap')
    setDirection((prev) => {
      const next = prev === 'over' ? 'under' : 'over'
      setThreshold((curr) => Number(clamp(100 - curr, 2, 98).toFixed(2)))
      return next
    })
  }

  const runRoll = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, 'dice')) return null
      lastStakeRef.current = stake
      strategyStakeRef.current = stake
      setStrategyStake(stake)
      playSound('diceRoll', { volumeScale: 0.55 })
      triggerHaptic('spinKick')
      const receipt = nextRoll('dice')
      const generated = Number((receipt.roll * 100).toFixed(2))
      const won = direction === 'over' ? generated > threshold : generated < threshold
      const payout = won ? round2(stake * multiplier) : 0
      const net = round2(payout - stake)

      setRoll(generated)
      setLastWon(won)
      setRollSeq((s) => s + 1)
      setWinStreak((prev) => (won ? prev + 1 : 0))
      setProfitHistory((prev) => {
        const lastNet = prev[prev.length - 1] ?? 0
        return [...prev.slice(-31), round2(lastNet + net)]
      })

      if (won) {
        creditReturn(payout, 'dice', { direction, threshold, roll: generated })
        if (multiplier >= getBigWinThreshold('dice')) {
          setBigWin({ amount: payout, multiplier })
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
        id: `dice-${Date.now()}-${receipt.nonce}`,
        game: 'dice',
        stake,
        payout,
        net,
        multiplier: won ? multiplier : 0,
        won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { direction, threshold, generated, chance },
      }
      setResults((current) => [result, ...current].slice(0, 14))
      outcomeSeqRef.current += 1
      setLastOutcome({ id: outcomeSeqRef.current, won, profit: net })
      return { profit: net, won }
    },
    [chance, creditReturn, direction, multiplier, placeStake, threshold],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      runRoll(stake)
    },
    [runRoll],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('dice', lastStakeRef.current)
    const outcome = runRoll(stake)
    if (!outcome) return { profit: 0, won: false }
    return outcome
  }, [runRoll])

  const triggerStrategyRound = useCallback(() => {
    return Boolean(runRoll(strategyStakeRef.current))
  }, [runRoll])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('dice', lastStakeRef.current))
  }, true)

  const redTrackPct = direction === 'over' ? threshold : 100 - threshold
  const greenTrackPct = 100 - redTrackPct
  const cubeLeftPct = roll !== null ? clamp(roll, 3, 97) : 50

  return (
    <GameWorkspace
      game="dice"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={multiplier}
      results={results}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Quick Win Chance</span>
            <span className="font-bold text-[var(--text-muted)] tabular-nums">{chance.toFixed(0)}%</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {[10, 25, 50, 75].map((presetChance) => (
              <button
                key={presetChance}
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  updateFromChance(presetChance)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  Math.abs(chance - presetChance) < 0.6
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {presetChance}%
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Neon Telemetry Dice Cabinet */}
      <div className="relative mx-auto flex w-full max-w-3xl flex-col justify-between gap-4 overflow-x-clip rounded-3xl border-2 border-sky-400/30 bg-[radial-gradient(ellipse_at_50%_0%,rgba(56,189,248,0.16)_0%,rgba(9,17,28,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(125,211,252,0.22)] sm:gap-5 sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-rose-500 via-sky-400 to-[#00e701]"
        />

        {/* Telemetry Header: Hot-Streak Flame Counter + Live Session Profit Sparkline + Recent Rolls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Hot-Streak Flame Counter */}
            <motion.div
              key={`dice-streak-${winStreak}`}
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
            <SessionProfitSparkline points={profitHistory} />
          </div>

          {/* Top-Right Horizontal Recent-Roll Pill Strip */}
          <div
            aria-label="Recent dice rolls"
            className="no-scrollbar flex min-h-[34px] max-w-full flex-1 items-center justify-end gap-1.5 overflow-x-auto"
          >
            <AnimatePresence initial={false}>
              {results.length === 0 ? (
                <span className="text-xs font-semibold text-[var(--text-muted)]">
                  Recent rolls appear here
                </span>
              ) : (
                results.slice(0, 8).map((item) => {
                  const rolledNum = Number(item.meta?.generated ?? 0)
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
                      {rolledNum.toFixed(2)}
                    </motion.span>
                  )
                })
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Live Win Chance / Multiplier / Edge Metallic HUD Cards */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
          <div className="rounded-xl border border-slate-400/20 bg-gradient-to-b from-[#1e2c3b] via-[#131e2a] to-[#0d1620] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_6px_16px_rgba(0,0,0,0.3)] sm:px-3.5 sm:py-2.5">
            <span className="block text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400 sm:text-[10px]">
              Win Chance
            </span>
            <strong className="mt-0.5 block text-sm font-black tracking-tight text-emerald-300 tabular-nums sm:text-lg">
              {chance.toFixed(2)}%
            </strong>
          </div>
          <div className="rounded-xl border border-amber-300/25 bg-gradient-to-b from-[#242b38] via-[#151c27] to-[#0e141d] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,230,150,0.18),0_6px_16px_rgba(0,0,0,0.3)] sm:px-3.5 sm:py-2.5">
            <span className="block text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400 sm:text-[10px]">
              Multiplier
            </span>
            <strong className="mt-0.5 block text-sm font-black tracking-tight text-amber-300 tabular-nums sm:text-lg">
              {multiplier.toFixed(2)}×
            </strong>
          </div>
          <div className="rounded-xl border border-sky-300/20 bg-gradient-to-b from-[#1c2a3a] via-[#131d29] to-[#0c141d] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(186,230,253,0.16),0_6px_16px_rgba(0,0,0,0.3)] sm:px-3.5 sm:py-2.5">
            <span className="flex items-center justify-between gap-1 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400 sm:text-[10px]">
              <span className="inline-flex items-center gap-1">
                <Shield className="h-3 w-3 shrink-0 text-sky-400" />
                Edge
              </span>
              <span className="hidden font-black sm:inline" style={{ color: oddsCfg.accentHex }}>
                {oddsCfg.shortLabel}
              </span>
            </span>
            <strong className="mt-0.5 block text-sm font-black tracking-tight text-sky-200 tabular-nums sm:text-lg">
              {effectiveEdgePct.toFixed(2)}%
              <span className="ml-1 hidden text-[10px] font-bold text-slate-400 sm:inline">
                ({effectiveRtpPct.toFixed(1)}% RTP)
              </span>
            </strong>
          </div>
        </div>

        {/* Interactive Neon Laser-Beam Probability Slider & Snappy 3D-Feel Rolling Result Ticker */}
        <motion.div
          key={`dice-track-pulse-${rollSeq}`}
          animate={
            rollSeq > 0 && !reducedMotion
              ? lastWon
                ? { scale: [1, 1.01, 1] }
                : { x: [0, -4, 4, -2, 0] }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.28 }}
          data-dice-laser-slider="true"
          className="relative px-1 pt-12 pb-6 sm:px-5 sm:pt-14 sm:pb-8"
        >
          {/* Quick 1-Tap Instant Over/Under Flip Bar directly above the Laser Slider */}
          <div className="mb-4 flex items-center justify-between gap-2 px-1">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-cyan-300">
              <Zap className="h-3.5 w-3.5 text-cyan-400" />
              Neon Laser-Beam Slider
            </span>
            <button
              type="button"
              onClick={toggleDirection}
              aria-label={`Flip mode to ${direction === 'over' ? 'Roll Under' : 'Roll Over'}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/50 bg-cyan-500/15 px-3 py-1 text-[10.5px] font-black uppercase tracking-wider text-cyan-100 shadow-[0_0_14px_rgba(34,211,238,0.22)] transition hover:border-cyan-300 hover:bg-cyan-500/25 active:scale-95"
            >
              <ArrowLeftRight className="h-3 w-3 text-cyan-300" />
              <span>{direction === 'over' ? `Roll Over ${threshold.toFixed(2)}` : `Roll Under ${threshold.toFixed(2)}`}</span>
            </button>
          </div>

          {/* Numeric Scale Ticks */}
          <div className="relative mb-7 flex justify-between px-3 text-xs font-extrabold text-[var(--text-secondary)] tabular-nums">
            {[0, 25, 50, 75, 100].map((tick) => (
              <div key={tick} className="flex flex-col items-center gap-1.5">
                <span>{tick}</span>
                <span className="h-2.5 w-0.5 rounded-full bg-gradient-to-b from-cyan-300/70 to-slate-600/40" />
              </div>
            ))}
          </div>

          {/* 3D Brushed-Chrome & Obsidian Laser Rail Housing */}
          <div className="relative rounded-full border-2 border-cyan-300/35 bg-gradient-to-b from-[#2b3f54] via-[#152434] to-[#0a131d] p-[7px] shadow-[0_14px_34px_rgba(0,0,0,0.55),0_0_24px_rgba(34,211,238,0.14),inset_0_1px_0_rgba(255,255,255,0.28),inset_0_-2px_6px_rgba(0,0,0,0.65)]">
            <div className="relative rounded-full border border-black/50 bg-[#07111a] p-2.5 shadow-[inset_0_4px_12px_rgba(0,0,0,0.85)]">
              {/* Snappy 3D-Feel Rolling Result Ticker Cube (GPU transform, zero flat SVG) */}
              {roll !== null && (
                <div className="pointer-events-none absolute inset-x-0 -top-[78px] z-30 [perspective:600px]">
                  <motion.div
                    initial={false}
                    animate={{ x: `${cubeLeftPct}%` }}
                    transition={
                      turboMode
                        ? { duration: 0.06 }
                        : { type: 'spring', stiffness: 330, damping: 24, mass: 0.8 }
                    }
                    className="w-full"
                  >
                    <div className="inline-block -translate-x-1/2">
                      <motion.div
                        key={`cube-pulse-${rollSeq}`}
                        initial={
                          turboMode || reducedMotion
                            ? { scale: 1, rotateX: 0 }
                            : { scale: 0.72, y: 10, rotateX: -72 }
                        }
                        animate={{ scale: 1, y: 0, rotateX: 0 }}
                        transition={
                          turboMode
                            ? { duration: 0.04 }
                            : { type: 'spring', stiffness: 480, damping: 20 }
                        }
                        className="relative flex flex-col items-center"
                      >
                        <div
                          data-dice-result-ticker="true"
                          className={`relative flex h-[54px] min-w-[78px] flex-col items-center justify-center overflow-hidden rounded-2xl border-2 px-3 backdrop-blur-md transition-colors duration-150 ${
                            lastWon
                              ? 'border-[#00e701] bg-gradient-to-b from-[#17462d] via-[#0d281b] to-[#06160f] shadow-[0_0_26px_rgba(0,231,1,0.68),inset_0_1px_0_rgba(187,247,208,0.55)]'
                              : 'border-[#ff2e55] bg-gradient-to-b from-[#4f1629] via-[#2b0c17] to-[#17060c] shadow-[0_0_26px_rgba(255,46,85,0.65),inset_0_1px_0_rgba(254,205,211,0.45)]'
                          }`}
                        >
                          {/* Glossy 3D cube bevel top sheen */}
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-1.5 top-1 h-2.5 rounded-full bg-gradient-to-b from-white/30 to-transparent"
                          />
                          <span
                            className={`text-[8px] font-black uppercase tracking-[0.2em] ${
                              lastWon ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {lastWon ? 'HIT' : 'MISS'}
                          </span>
                          <span
                            className={`relative z-10 text-base font-black leading-none tracking-tight tabular-nums ${
                              lastWon ? 'text-[#86efac]' : 'text-[#fda4af]'
                            }`}
                          >
                            {roll.toFixed(2)}
                          </span>
                        </div>
                        {/* Laser drop needle pointing into track */}
                        <span
                          className={`h-3.5 w-[2.5px] rounded-full ${
                            lastWon
                              ? 'bg-[#00e701] shadow-[0_0_10px_#00e701]'
                              : 'bg-[#ff2e55] shadow-[0_0_10px_#ff2e55]'
                          }`}
                        />
                      </motion.div>
                    </div>
                  </motion.div>
                </div>
              )}

              {/* Dual Glowing Crimson Loss / Neon-Emerald Win Laser Beam Track */}
              <div className="relative h-5 w-full overflow-visible rounded-full bg-[#050d14] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)]">
                {/* Left laser plasma segment */}
                <div
                  className="absolute inset-y-0 left-0 overflow-hidden rounded-l-full transition-[width] duration-75"
                  style={{
                    width: `${threshold}%`,
                    background:
                      direction === 'over'
                        ? 'linear-gradient(90deg, #881337 0%, #f43f5e 65%, #ff2e55 100%)'
                        : 'linear-gradient(90deg, #059669 0%, #00e701 70%, #86efac 100%)',
                    boxShadow:
                      direction === 'over'
                        ? '0 0 22px rgba(244, 63, 94, 0.65), inset 0 1px 0 rgba(255,255,255,0.4)'
                        : '0 0 22px rgba(0, 231, 1, 0.65), inset 0 1px 0 rgba(255,255,255,0.45)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-white/45 blur-[0.5px]"
                  />
                </div>
                {/* Right laser plasma segment */}
                <div
                  className="absolute inset-y-0 right-0 overflow-hidden rounded-r-full transition-[width] duration-75"
                  style={{
                    width: `${100 - threshold}%`,
                    background:
                      direction === 'over'
                        ? 'linear-gradient(90deg, #00e701 0%, #4ade80 65%, #bbf7d0 100%)'
                        : 'linear-gradient(90deg, #ff2e55 0%, #fb7185 65%, #fda4af 100%)',
                    boxShadow:
                      direction === 'over'
                        ? '0 0 22px rgba(0, 231, 1, 0.65), inset 0 1px 0 rgba(255,255,255,0.45)'
                        : '0 0 22px rgba(244, 63, 94, 0.65), inset 0 1px 0 rgba(255,255,255,0.4)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-white/45 blur-[0.5px]"
                  />
                </div>

                {/* Vertical Neon Laser-Beam Cutpoint Emitter */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-5 -bottom-5 z-10 w-[2px] -translate-x-1/2 bg-gradient-to-b from-cyan-300/0 via-white to-cyan-300/0 shadow-[0_0_14px_#22d3ee]"
                  style={{ left: `${threshold}%` }}
                />

                {/* Native Accessible Range Input */}
                <input
                  aria-label="Dice threshold slider"
                  type="range"
                  min={2}
                  max={98}
                  step={0.01}
                  value={threshold}
                  onChange={(event) => setThreshold(Number(event.target.value))}
                  className="absolute -inset-y-4 inset-x-0 z-20 h-14 w-full cursor-pointer opacity-0"
                />

                {/* 3D Machined Laser-Core Slider Thumb */}
                <div
                  className="pointer-events-none absolute top-1/2 z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-[3px] rounded-xl border-2 border-cyan-100/95 bg-gradient-to-b from-[#e0f2fe] via-[#22d3ee] to-[#0284c7] shadow-[0_0_24px_rgba(34,211,238,0.85),0_6px_18px_rgba(0,0,0,0.6),inset_0_2px_1px_rgba(255,255,255,0.9)] transition-[left] duration-75"
                  style={{ left: `${threshold}%` }}
                >
                  <span className="h-4 w-[2px] rounded-full bg-white shadow-sm" />
                  <span className="h-5 w-[2.5px] rounded-full bg-white shadow-[0_0_6px_#fff]" />
                  <span className="h-4 w-[2px] rounded-full bg-white shadow-sm" />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between px-3 text-[11px] font-semibold text-[var(--text-muted)]">
            <span>
              Loss Zone:{' '}
              <strong className="text-[var(--accent-danger)] tabular-nums">
                {redTrackPct.toFixed(2)}%
              </strong>
            </span>
            <span className="rounded-full border border-cyan-400/25 bg-[#121d28]/90 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-200 tabular-nums">
              {direction === 'over' ? `Over ${threshold.toFixed(2)}` : `Under ${threshold.toFixed(2)}`}
            </span>
            <span>
              Win Zone:{' '}
              <strong className="text-[var(--accent-primary)] tabular-nums">
                {greenTrackPct.toFixed(2)}%
              </strong>
            </span>
          </div>
        </motion.div>

        {/* Bottom Synchronized 3-Field Bar (Multiplier | Roll Over/Under | Win Chance %) */}
        <div className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 sm:grid-cols-3">
          {/* Field 1: Multiplier */}
          <div>
            <label
              htmlFor="dice-multiplier-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Multiplier
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="dice-multiplier-input"
                type="number"
                min={1.0102}
                max={49.5}
                step={0.01}
                value={multiplier}
                onChange={(e) => updateFromMultiplier(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <X className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>

          {/* Field 2: Roll Over / Roll Under Clickable Toggle */}
          <div>
            <span className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]">
              {direction === 'over' ? 'Roll Over' : 'Roll Under'}
            </span>
            <button
              type="button"
              onClick={toggleDirection}
              aria-label={`Switch to ${direction === 'over' ? 'Roll Under' : 'Roll Over'}`}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-left transition hover:border-[var(--accent-secondary)] hover:bg-[var(--bg-panel)]"
            >
              <span className="text-sm font-extrabold text-[var(--text-primary)] tabular-nums">
                {threshold.toFixed(2)}
              </span>
              <ArrowLeftRight className="h-4 w-4 text-[var(--accent-secondary)]" />
            </button>
          </div>

          {/* Field 3: Win Chance % */}
          <div>
            <label
              htmlFor="dice-chance-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Win Chance
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="dice-chance-input"
                type="number"
                min={2}
                max={98}
                step={0.01}
                value={chance}
                onChange={(e) => updateFromChance(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <Percent className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Over/Under Toggle + Roll Dice CTA */}
      <div
        data-mobile-thumb-bar="dice-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          onClick={toggleDirection}
          className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-extrabold text-[var(--text-primary)] active:scale-[0.97]"
        >
          <ArrowLeftRight className="h-3.5 w-3.5 text-sky-400" />
          <span className="tabular-nums">{direction === 'over' ? `>${threshold.toFixed(0)}` : `<${threshold.toFixed(0)}`}</span>
        </button>
        <button
          type="button"
          onClick={() => handlePlay(strategyStake)}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Dices className="h-4 w-4 shrink-0" />
          <span className="truncate">
            Roll ({multiplier.toFixed(2)}×) · {formatCredits(strategyStake)}
          </span>
        </button>
      </div>

      <AutoStrategyPanel
        game="dice"
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={false}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="dice"
        gameTitle="Dice"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
