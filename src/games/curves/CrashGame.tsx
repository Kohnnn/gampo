import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Rocket, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  CRASH_REGIMES,
  getCrashRegime,
  PixiCrashCanvas,
  type CrashPopBadge,
  type CrashRegimeId,
} from '../../engines/curve/PixiCrashCanvas'
import { formatMultiplier, round2 } from '../../core/format'
import { nextRange, nextRoll } from '../../core/rng'
import { bgmEngine, playSound } from '../../core/audio'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

type FeedEntry = {
  id: string
  name: string
  targetMultiplier: number
  collected: boolean
}

type CrashPill = {
  id: string
  value: number
}

type CashoutCallout = {
  id: number
  multiplier: number
  payout: number
  profit: number
  regimeLabel: string
  isBig: boolean
}

const REGIME_PILL_STYLES: Record<CrashRegimeId, { active: string; dot: string }> = {
  emerald: {
    active: 'border-[#00e701]/65 bg-[#00e701]/16 text-[#86efac] shadow-[0_0_16px_rgba(0,231,1,0.28)]',
    dot: 'bg-[#00e701]',
  },
  cyan: {
    active: 'border-cyan-400/70 bg-cyan-500/18 text-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.34)]',
    dot: 'bg-cyan-400',
  },
  gold: {
    active: 'border-amber-400/75 bg-amber-500/20 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.38)]',
    dot: 'bg-amber-400',
  },
  plasma: {
    active: 'border-fuchsia-400/80 bg-fuchsia-500/22 text-fuchsia-100 shadow-[0_0_24px_rgba(232,121,249,0.45)]',
    dot: 'bg-fuchsia-400',
  },
}

const PRACTICE_BOT_NAMES = ['Nova', 'Kestrel', 'Miko', 'Atlas', 'Vex', 'Sora']

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-crash') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function CrashGame() {
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(97, oddsMode)

  const [active, setActive] = useState(false)
  const [crashed, setCrashed] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [multiplier, setMultiplier] = useState(1)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [crashAt, setCrashAt] = useState(2.4)
  const [autoTarget, setAutoTarget] = useState(2)
  const [dual, setDual] = useState(false)
  const [secondStake, setSecondStake] = useState(10)
  const [roundStake, setRoundStake] = useState(0)
  const [secondRoundStake, setSecondRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [historyPills, setHistoryPills] = useState<CrashPill[]>([])
  const [feed, setFeed] = useState<FeedEntry[]>([])
  const [popBadges, setPopBadges] = useState<CrashPopBadge[]>([])
  const [cashoutCallout, setCashoutCallout] = useState<CashoutCallout | null>(null)
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)

  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const flightStartRef = useRef(0)

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    lastStakeRef.current = safe
    setStrategyStake(safe)
  }, [])
  const triggeredBotsRef = useRef<Set<string>>(new Set())
  const badgeTimersRef = useRef<number[]>([])
  const cashoutCalloutTimerRef = useRef<number | null>(null)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const bonusBgmActiveRef = useRef(false)

  const pushPopBadge = useCallback(
    (badge: CrashPopBadge) => {
      setPopBadges((current) => [...current.slice(-4), badge])
      const timer = window.setTimeout(() => {
        setPopBadges((current) => current.filter((item) => item.id !== badge.id))
      }, turboMode ? 520 : 1250)
      badgeTimersRef.current.push(timer)
    },
    [turboMode],
  )

  useEffect(() => () => {
    badgeTimersRef.current.forEach((id) => window.clearTimeout(id))
    badgeTimersRef.current = []
    if (cashoutCalloutTimerRef.current !== null) {
      window.clearTimeout(cashoutCalloutTimerRef.current)
      cashoutCalloutTimerRef.current = null
    }
  }, [])

  // Escalate Crash BGM into high-tension bonus layer past 3.00x and return to idle on crash/cashout
  useEffect(() => {
    const shouldBoost = active && !crashed && multiplier >= 3
    if (shouldBoost && !bonusBgmActiveRef.current) {
      bonusBgmActiveRef.current = true
      bgmEngine.setGameTheme('crash', 'bonus')
    } else if (!shouldBoost && bonusBgmActiveRef.current) {
      bonusBgmActiveRef.current = false
      bgmEngine.setGameTheme('crash', 'idle')
    }
  }, [active, crashed, multiplier])

  // Smooth exponential flight curve driven by elapsed time
  useEffect(() => {
    if (!active || crashed) return undefined
    flightStartRef.current = performance.now()
    const speedRate = turboMode ? 0.24 : reducedMotion ? 0.095 : 0.105
    const stepMs = turboMode ? 24 : reducedMotion ? 85 : 32

    const timer = window.setInterval(() => {
      const dtSec = Math.max(0, (performance.now() - flightStartRef.current) / 1000)
      const nextMult = Number(Math.min(crashAt, Math.exp(speedRate * dtSec)).toFixed(3))
      setElapsedSeconds(dtSec)
      setMultiplier(nextMult)
    }, stepMs)

    return () => window.clearInterval(timer)
  }, [active, crashed, crashAt, reducedMotion, turboMode])

  // Pop practice player collect badges cleanly off the curve as multiplier crosses their targets
  useEffect(() => {
    if (!active || crashed || feed.length === 0) return
    const newlyCollected: FeedEntry[] = []
    for (const entry of feed) {
      if (!triggeredBotsRef.current.has(entry.id) && multiplier >= entry.targetMultiplier && multiplier < crashAt) {
        triggeredBotsRef.current.add(entry.id)
        newlyCollected.push(entry)
      }
    }
    if (newlyCollected.length === 0) return
    setFeed((current) =>
      current.map((entry) =>
        triggeredBotsRef.current.has(entry.id) ? { ...entry, collected: true } : entry,
      ),
    )
    for (const entry of newlyCollected) {
      pushPopBadge({
        id: `pop-${entry.id}`,
        name: entry.name,
        multiplier: entry.targetMultiplier,
      })
    }
  }, [active, crashed, crashAt, feed, multiplier, pushPopBadge])

  const collectReturn = useCallback(() => {
    if (!active || crashed) return
    const exitMultiplier = Math.max(1, multiplier)
    setActive(false)
    setCashoutFlash(true)
    window.setTimeout(() => setCashoutFlash(false), turboMode ? 320 : 850)
    playSound('cashout')

    pushPopBadge({
      id: `pop-you-${Date.now()}`,
      name: 'YOU',
      multiplier: exitMultiplier,
      isPlayer: true,
    })

    const now = Date.now()
    const stakes = [roundStake, secondRoundStake].filter((stake) => stake > 0)
    let totalStake = 0
    let totalPayout = 0
    const wins = stakes.map((stake, index) => {
      const payout = round2(stake * exitMultiplier)
      totalStake += stake
      totalPayout += payout
      creditReturn(payout, 'crash', { multiplier: exitMultiplier, line: index + 1 })
      return {
        id: `crash-${now}-${index}`,
        game: 'crash' as const,
        stake,
        payout,
        net: round2(payout - stake),
        multiplier: exitMultiplier,
        won: true,
        createdAt: now,
      }
    })
    setResults((current) => [...wins, ...current].slice(0, 10))
    setHistoryPills((current) => [{ id: `pill-${now}`, value: crashAt }, ...current].slice(0, 14))
    const totalProfit = round2(totalPayout - totalStake)
    const exitRegime = getCrashRegime(exitMultiplier)
    if (cashoutCalloutTimerRef.current !== null) {
      window.clearTimeout(cashoutCalloutTimerRef.current)
    }
    setCashoutCallout({
      id: now,
      multiplier: exitMultiplier,
      payout: round2(totalPayout),
      profit: totalProfit,
      regimeLabel: exitRegime.label,
      isBig: exitMultiplier >= 5,
    })
    cashoutCalloutTimerRef.current = window.setTimeout(() => {
      setCashoutCallout(null)
      cashoutCalloutTimerRef.current = null
    }, turboMode ? 1100 : 2500)
    if (exitMultiplier >= getBigWinThreshold('crash')) {
      setBigWin({ amount: round2(totalPayout), multiplier: exitMultiplier })
      playSound('bigwin')
    }

    const resolve = autoResolveRef.current
    if (resolve) {
      autoResolveRef.current = null
      resolve({ profit: round2(totalPayout - totalStake), won: true })
    }
    outcomeSeqRef.current += 1
    setLastOutcome({ id: outcomeSeqRef.current, won: true, profit: totalProfit })
  }, [active, crashAt, crashed, creditReturn, multiplier, pushPopBadge, roundStake, secondRoundStake, turboMode])

  // Crash bust trigger
  useEffect(() => {
    if (!active || crashed || multiplier < crashAt) return
    setCrashed(true)
    setActive(false)
    playSound('explode')
    const now = Date.now()
    const stakes = [roundStake, secondRoundStake].filter((stake) => stake > 0)
    const losses: BetResult[] = stakes.map((stake, index) => ({
      id: `crash-${now}-${index}`,
      game: 'crash',
      stake,
      payout: 0,
      net: -stake,
      multiplier: crashAt,
      won: false,
      createdAt: now,
      meta: { outcome: 'burst' },
    }))
    setResults((current) => [...losses, ...current].slice(0, 10))
    setHistoryPills((current) => [{ id: `pill-${now}`, value: crashAt }, ...current].slice(0, 14))

    const totalLost = round2(stakes.reduce((sum, s) => sum + s, 0))
    const resolve = autoResolveRef.current
    if (resolve) {
      autoResolveRef.current = null
      resolve({ profit: -totalLost, won: false })
    }
    outcomeSeqRef.current += 1
    setLastOutcome({ id: outcomeSeqRef.current, won: false, profit: -totalLost })
  }, [active, crashed, multiplier, crashAt, roundStake, secondRoundStake])

  // Auto Target collect trigger
  useEffect(() => {
    if (!active || crashed || multiplier < autoTarget || multiplier >= crashAt) return
    collectReturn()
  }, [active, crashed, multiplier, autoTarget, crashAt, collectReturn])

  const startRound = useCallback(
    (stake: number) => {
      if (active) return false
      const liveBal = useWalletStore.getState().balance
      const second = dual ? Math.max(1, Math.min(secondStake, liveBal - stake)) : 0
      const total = stake + second
      if (total > liveBal || !placeStake(stake, 'crash') || (second > 0 && !placeStake(second, 'crash'))) {
        return false
      }
      lastStakeRef.current = stake
      strategyStakeRef.current = stake
      setStrategyStake(stake)
      const stopRoll = nextRoll('crash:stop')
      const rtpLift = effectiveRtpPct / 97
      const rawStop = 1.05 + Math.pow(Math.max(0.015, 1 - stopRoll.roll), -0.45) * 0.62
      const generatedStop = Number((rawStop * rtpLift).toFixed(2))
      const cappedStop = Math.min(1000, Math.max(1.08, generatedStop))

      triggeredBotsRef.current = new Set()
      if (cashoutCalloutTimerRef.current !== null) {
        window.clearTimeout(cashoutCalloutTimerRef.current)
        cashoutCalloutTimerRef.current = null
      }
      setCashoutCallout(null)
      setPopBadges([])
      setCrashAt(cappedStop)
      setMultiplier(1)
      setElapsedSeconds(0)
      setCrashed(false)
      setCashoutFlash(false)
      setRoundStake(stake)
      setSecondRoundStake(second)
      setFeed(
        PRACTICE_BOT_NAMES.slice(0, 5).map((name, index) => ({
          id: `feed-${Date.now()}-${index}`,
          name,
          targetMultiplier: Number(nextRange(`crash:feed:${index}`, 1.18, Math.min(6.5, cappedStop * 1.45)).toFixed(2)),
          collected: false,
        })),
      )
      setActive(true)
      playSound('tick')
      return true
    },
    [active, dual, effectiveRtpPct, placeStake, secondStake],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startRound(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startRound])

  const triggerStrategyRound = useCallback(() => {
    return startRound(strategyStakeRef.current)
  }, [startRound])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (active && !crashed) {
      collectReturn()
      return
    }
    if (!active) {
      startRound(readDockStake(lastStakeRef.current))
    }
  }, Boolean(bigWin) || !active || !crashed)

  return (
    <GameWorkspace
      game="crash"
      onPlay={(stake) => startRound(stake)}
      activeRound={active}
      onCashOut={active ? collectReturn : undefined}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={active ? multiplier : autoTarget}
      results={results}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={
        <div className="space-y-2.5">
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <label htmlFor="crash-auto-target" className="font-semibold text-[var(--text-secondary)]">
                Auto Target
              </label>
              <span className="font-bold text-[var(--text-muted)] tabular-nums">
                {autoTarget.toFixed(2)}×
              </span>
            </div>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="crash-auto-target"
                type="number"
                min={1.1}
                max={1000}
                step={0.1}
                disabled={active}
                value={autoTarget}
                onChange={(event) =>
                  setAutoTarget(Math.min(1000, Math.max(1.1, Number(event.target.value) || 1.1)))
                }
                className="w-full bg-transparent text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-60"
              />
              <span className="text-xs font-bold text-[var(--text-muted)]">×</span>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1">
            {[1.5, 2, 3, 5].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={active}
                onClick={() => {
                  playSound('click')
                  setAutoTarget(preset)
                }}
                className={`rounded-md border py-1 text-[11px] font-bold tabular-nums transition ${
                  Math.abs(autoTarget - preset) < 0.01
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {preset}×
              </button>
            ))}
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <span className="font-semibold">Dual Line Stake</span>
            <input
              type="checkbox"
              checked={dual}
              disabled={active}
              onChange={(event) => setDual(event.target.checked)}
              className="accent-[var(--accent-primary)]"
            />
          </label>

          {dual && (
            <label className="block text-[11px] font-semibold text-[var(--text-muted)]">
              Second Line (GC)
              <input
                type="number"
                min={1}
                max={Math.max(1, balance)}
                disabled={active}
                value={secondStake}
                onChange={(event) => setSecondStake(Math.max(1, Number(event.target.value) || 1))}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] outline-none focus:border-[var(--accent-secondary)] tabular-nums"
              />
            </label>
          )}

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
      }
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5">
        {/* Live Regime Tier Progression Pill + Recent Crash Multipliers Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {(() => {
            const liveRegime = getCrashRegime(multiplier)
            const activeStyle = REGIME_PILL_STYLES[liveRegime.id]
            return (
              <div
                aria-label={`Multiplier regime ${liveRegime.label}`}
                className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5"
              >
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.14em] transition-all duration-200 ${
                    crashed
                      ? 'border-[var(--accent-danger)]/60 bg-[var(--accent-danger)]/18 text-[#fda4af]'
                      : active
                        ? activeStyle.active
                        : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Rocket className="h-3 w-3 shrink-0" />
                  <span>{crashed ? 'BURST' : liveRegime.label}</span>
                </span>

                <div
                  aria-hidden="true"
                  className="hidden items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/85 px-2 py-1 text-[10px] font-extrabold tracking-wide sm:inline-flex"
                >
                  {CRASH_REGIMES.map((step, idx) => {
                    const reached = active && !crashed && liveRegime.tierIndex >= step.tierIndex
                    const isCurrent = active && !crashed && liveRegime.tierIndex === step.tierIndex
                    return (
                      <span key={step.id} className="inline-flex items-center gap-1">
                        {idx > 0 && <span className="text-[var(--text-muted)]/55">→</span>}
                        <span
                          className={`rounded-full px-1.5 py-0.5 transition-colors ${
                            isCurrent
                              ? REGIME_PILL_STYLES[step.id].active
                              : reached
                                ? 'text-[var(--text-primary)]'
                                : 'text-[var(--text-muted)]/75'
                          }`}
                        >
                          {step.label}
                        </span>
                      </span>
                    )
                  })}
                </div>
              </div>
            )
          })()}

          {/* Sleek Top Horizontal Pill Strip of Recent Crash Multipliers */}
          <div
            aria-label="Recent crash multipliers"
            className="no-scrollbar flex min-h-[34px] min-w-0 max-w-full flex-1 items-center justify-end gap-1.5 overflow-x-auto"
          >
            <AnimatePresence initial={false}>
              {historyPills.length === 0 ? (
                <span className="text-xs font-semibold text-[var(--text-muted)]">
                  Recent crash points appear here
                </span>
              ) : (
                historyPills.map((pill) => {
                  const isHigh = pill.value >= 2
                  return (
                    <motion.span
                      key={pill.id}
                      initial={turboMode ? { opacity: 1 } : { opacity: 0, x: 16, scale: 0.82 }}
                      animate={{ opacity: 1, x: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.75 }}
                      transition={{ duration: turboMode ? 0.05 : 0.18 }}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold tabular-nums ${
                        isHigh
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_14px_rgba(0,231,1,0.28)]'
                          : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {formatMultiplier(pill.value)}
                    </motion.span>
                  )
                })
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Live Parabolic Charting Canvas + Crisp Cashout Burst Callout */}
        <div className="relative">
          <PixiCrashCanvas
            multiplier={multiplier}
            running={active}
            crashed={crashed}
            cashoutFlash={cashoutFlash}
            elapsedSeconds={elapsedSeconds}
            autoTarget={autoTarget}
            popBadges={popBadges}
            reducedMotion={reducedMotion}
            height={390}
            maxMultiplier={1000}
          />

          <AnimatePresence>
            {cashoutCallout && !active && (
              <motion.div
                key={`crash-cashout-callout-${cashoutCallout.id}`}
                role="status"
                aria-live="polite"
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -12, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.94 }}
                transition={{ duration: turboMode ? 0.1 : 0.24, ease: 'easeOut' }}
                className={`pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-2xl border px-4 py-2 text-center backdrop-blur-md ${
                  cashoutCallout.isBig
                    ? 'border-amber-300/80 bg-[#231804]/92 text-amber-100 shadow-[0_10px_34px_rgba(0,0,0,0.6),0_0_28px_rgba(251,191,36,0.42)]'
                    : 'border-[#00e701]/70 bg-[#072013]/92 text-emerald-100 shadow-[0_10px_30px_rgba(0,0,0,0.55),0_0_24px_rgba(0,231,1,0.32)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.14em]">
                  <Sparkles
                    className={`h-3.5 w-3.5 shrink-0 ${
                      cashoutCallout.isBig ? 'text-amber-300' : 'text-[#00e701]'
                    }`}
                  />
                  <span>
                    {cashoutCallout.isBig ? `${cashoutCallout.regimeLabel} COLLECT` : 'COLLECTED'} ·{' '}
                    {formatMultiplier(cashoutCallout.multiplier)}
                  </span>
                </span>
                <span className="text-xs font-black tabular-nums text-[#00e701]">
                  +{cashoutCallout.profit.toFixed(2)} GC
                </span>
                <span className="text-[11px] font-bold tabular-nums text-white/80">
                  Return {cashoutCallout.payout.toFixed(2)} GC
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Compact Active Collect Action / Practice Flight Bar */}
        {active && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--accent-primary)]/35 bg-[var(--bg-panel)] px-4 py-2.5">
            <div className="text-xs text-[var(--text-secondary)] tabular-nums">
              Current return:{' '}
              <strong className="text-[var(--accent-primary)]">
                {round2((roundStake + secondRoundStake) * multiplier).toFixed(2)} GC
              </strong>
            </div>
            <button
              type="button"
              onClick={collectReturn}
              className="stake-cta-primary rounded-lg px-5 py-2 text-xs font-black tracking-wide"
            >
              Collect {formatMultiplier(multiplier)}
            </button>
          </div>
        )}
      </div>

      <AutoStrategyPanel
        game="crash"
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={active}
        autoRunHint={`Auto-collects at ${autoTarget.toFixed(2)}×`}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="crash"
        gameTitle="Crash"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
