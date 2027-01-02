import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Coins, Footprints, ShieldCheck, Signpost, Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-chickencross') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}
import { LaneBoard, type Lane } from '../../engines/grid'

type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert'

const SETTINGS: Record<Difficulty, { hazard: number; step: number; desc: string; multipliers: readonly number[] }> = {
  Easy: {
    hazard: 0.12,
    step: 1.25,
    desc: '12% lane hazard',
    multipliers: [1.2, 1.5, 1.85, 2.25, 2.8, 3.6, 5.0],
  },
  Medium: {
    hazard: 0.2,
    step: 1.45,
    desc: '20% lane hazard',
    multipliers: [1.3, 1.75, 2.5, 3.6, 5.0, 7.5, 10.5],
  },
  Hard: {
    hazard: 0.29,
    step: 1.75,
    desc: '29% lane hazard',
    multipliers: [1.45, 2.2, 3.4, 5.0, 8.0, 11.5, 15.0],
  },
  Expert: {
    hazard: 0.4,
    step: 2.2,
    desc: '40% lane hazard',
    multipliers: [1.65, 2.5, 4.2, 7.0, 11.0, 15.0, 24.0],
  },
}

const DIFFICULTY_LIST: readonly Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert']
const TOTAL_LANES = 7

export function ChickenCrossGame() {
  const [stake, setStake] = useState(10)
  const [difficulty, setDifficulty] = useState<Difficulty>('Hard')
  const [active, setActive] = useState(false)
  const [laneIndex, setLaneIndex] = useState(-1)
  const [bustLane, setBustLane] = useState<number | null>(null)
  const [multiplier, setMultiplier] = useState(1)
  const [hopGlowKey, setHopGlowKey] = useState(0)
  const [winBanner, setWinBanner] = useState<{ multiplier: number; payout: number; profit: number } | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const trackScrollRef = useRef<HTMLDivElement | null>(null)

  const balance = useWalletStore((state) => state.balance)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const oddsMode = oddsModeStore((state) => state.mode)
  const config = SETTINGS[difficulty]
  const effectiveSafeChance = oddsWinChance(1 - config.hazard, oddsMode)
  const effectiveHazard = Math.max(0.01, round2(1 - effectiveSafeChance))

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  // Keep active lane smoothly centered inside the mobile horizontal scroll track
  useEffect(() => {
    const el = trackScrollRef.current
    if (!el || el.scrollWidth <= el.clientWidth + 4) return
    const focusLane = Math.max(0, Math.min(TOTAL_LANES - 1, active ? laneIndex + 1 : Math.max(0, laneIndex)))
    const laneWidth = el.scrollWidth / TOTAL_LANES
    const targetLeft = Math.max(0, laneWidth * focusLane + laneWidth / 2 - el.clientWidth / 2)
    el.scrollTo({ left: targetLeft, behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [active, laneIndex, reducedMotion])

  const laneMultipliers = useMemo(
    () => config.multipliers.map((mult) => oddsPayoutMultiplier(mult, 0.97, oddsMode)),
    [config.multipliers, oddsMode],
  )

  const highwayLanes = useMemo<Lane[]>(
    () =>
      laneMultipliers.map((mult, idx) => ({
        label: idx === TOTAL_LANES - 1 ? 'Coop' : `Lane ${idx + 1}`,
        multiplier: mult,
        progress: idx <= laneIndex ? 1 : 0,
        status:
          bustLane === idx
            ? 'hazard'
            : idx <= laneIndex
              ? 'safe'
              : active && idx === laneIndex + 1
                ? 'active'
                : 'locked',
      })),
    [active, bustLane, laneIndex, laneMultipliers],
  )

  // Complete 7-lane glowing multiplier road markers
  const roadMarkers = useMemo(
    () =>
      laneMultipliers.map((mult, laneIdx) => ({
        laneIdx,
        label: laneIdx === TOTAL_LANES - 1 ? 'Coop' : `L${laneIdx + 1}`,
        mult,
      })),
    [laneMultipliers],
  )

  const finish = (payout: number, won: boolean, finalMult: number) => {
    const result: BetResult = {
      id: `chickencross-${Date.now()}`,
      game: 'chickencross',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: won ? finalMult : 0,
      won,
      nonce: nextRoll('chickencross:result').nonce,
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setActive(false)
    if (won && payout > 0) {
      setWinBanner({ multiplier: finalMult, payout: round2(payout), profit: round2(payout - stake) })
      if (finalMult >= getBigWinThreshold('chickencross')) {
        setBigWin({ amount: round2(payout), multiplier: finalMult })
      } else if (finalMult >= 2 && !reducedMotion) {
        confetti({ particleCount: 70, spread: 68, origin: { y: 0.58 } })
      }
    } else {
      setWinBanner(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'chickencross')) return
    setBigWin(null)
    setStake(safeStake)
    setLaneIndex(-1)
    setBustLane(null)
    setMultiplier(1)
    setWinBanner(null)
    setActive(true)
    playSound('chip')
  }

  const hop = () => {
    if (!active) return
    const nextLane = laneIndex + 1
    const hazard = nextFloat(`chickencross:${difficulty}:${nextLane}:${Date.now()}`) < effectiveHazard
    playSound('tick', { step: nextLane + 1 })
    if (hazard) {
      playSound('explode')
      setBustLane(nextLane)
      finish(0, false, 0)
      return
    }
    const nextMultiplier = laneMultipliers[nextLane]
    setLaneIndex(nextLane)
    setMultiplier(nextMultiplier)
    setHopGlowKey((current) => current + 1)
    if (nextLane >= TOTAL_LANES - 1) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'chickencross', { difficulty, multiplier: nextMultiplier, reason: 'coop' })
      playSound('bigwin')
      finish(payout, true, nextMultiplier)
      return
    }
    playSound('win')
  }

  const cashOut = () => {
    if (!active || laneIndex < 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'chickencross', { difficulty, multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, multiplier)
  }

  const nextMult = laneMultipliers[Math.min(TOTAL_LANES - 1, laneIndex + 1)]
  const canCashOut = active && laneIndex >= 0
  const safePct = Math.round((1 - effectiveHazard) * 100)
  const hazardPct = Math.round(effectiveHazard * 100)
  const liveCollectPayout = round2(stake * multiplier)

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (canCashOut) {
        cashOut()
        return
      }
      if (active) {
        hop()
        return
      }
      start(readDockStake(stake))
    },
    true,
    {
      onShiftTrigger: () => {
        if (active) hop()
      },
    },
  )

  return (
    <GameWorkspace
      game="chickencross"
      onPlay={start}
      activeRound={active}
      onCashOut={canCashOut ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={nextMult}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Traffic Density</span>
              <span className="font-bold text-[var(--text-muted)]">{config.desc}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {DIFFICULTY_LIST.map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={active}
                  onClick={() => {
                    playSound('click')
                    setDifficulty(item)
                    setLaneIndex(-1)
                    setBustLane(null)
                    setMultiplier(1)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    difficulty === item
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Current
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-primary)]">
                {formatMultiplier(multiplier)}
              </p>
            </div>
            <div className="border-l border-[var(--border)] pl-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Next Lane
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-gold)]">
                {formatMultiplier(nextMult)}
              </p>
            </div>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto flex w-full max-w-4xl flex-col gap-3.5 overflow-hidden rounded-2xl border border-amber-400/25 bg-[radial-gradient(ellipse_at_50%_10%,#172636_0%,#0b141e_70%)] p-3.5 shadow-[0_22px_54px_rgba(0,0,0,0.5)] sm:p-5">
        {/* Top Row: Safe-Lane vs Hazard Indicators + Recent Results Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <motion.div
              key={multiplier}
              initial={reducedMotion ? false : { scale: 0.9 }}
              animate={{ scale: 1 }}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/12 px-3.5 py-1 text-xs font-black text-[var(--accent-primary)] tabular-nums"
            >
              <span>{formatMultiplier(multiplier)}</span>
              <span className="opacity-50">·</span>
              <span className="text-slate-200">
                Lane {Math.max(0, laneIndex + 1)}/{TOTAL_LANES}
              </span>
            </motion.div>

            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-extrabold text-emerald-300 tabular-nums">
              <ShieldCheck className="h-3.5 w-3.5" />
              Safe {safePct}%
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/12 px-2.5 py-1 text-[11px] font-extrabold text-rose-300 tabular-nums">
              <AlertTriangle className="h-3.5 w-3.5" />
              Hazard {hazardPct}%
            </span>
          </div>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Glowing Multiplier Road Markers Strip (all 7 lanes, mobile-safe scroll) */}
        <div className="rounded-xl border border-emerald-400/30 bg-[#08241b]/85 px-3 py-2.5 shadow-[inset_0_1px_0_rgba(16,185,129,0.2)]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">
              <Signpost className="h-3.5 w-3.5 text-amber-300" />
              Multiplier Road Markers
            </span>
            <span className="text-[10px] font-bold text-amber-200/85 tabular-nums">
              {active ? `Active: Lane ${Math.min(TOTAL_LANES, laneIndex + 2)}` : `${difficulty} Route`}
            </span>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {roadMarkers.map((marker, i) => {
              const reached = laneIndex >= marker.laneIdx && bustLane !== marker.laneIdx
              const busted = bustLane === marker.laneIdx
              const isNextTarget = active && laneIndex + 1 === marker.laneIdx
              return (
                <div key={marker.label} className="flex shrink-0 items-center gap-1.5">
                  <motion.button
                    type="button"
                    disabled={!isNextTarget}
                    onClick={() => isNextTarget && hop()}
                    animate={
                      isNextTarget && !reducedMotion
                        ? { scale: [1, 1.06, 1] }
                        : reached && laneIndex === marker.laneIdx && !reducedMotion
                          ? { scale: [0.92, 1.1, 1] }
                          : { scale: 1 }
                    }
                    transition={
                      isNextTarget && !reducedMotion
                        ? { duration: 1.4, repeat: Infinity }
                        : { duration: 0.28 }
                    }
                    className={`flex flex-col items-center rounded-lg border px-2.5 py-1 text-center transition ${
                      busted
                        ? 'border-rose-400 bg-rose-500/25 text-rose-200 shadow-[0_0_14px_rgba(244,63,94,0.45)]'
                        : reached
                          ? 'border-[#00e701] bg-[#00e701]/22 text-[#00e701] shadow-[0_0_14px_rgba(0,231,1,0.42)]'
                          : isNextTarget
                            ? 'cursor-pointer border-amber-300 bg-amber-400/22 text-amber-100 ring-1 ring-amber-300/70 shadow-[0_0_16px_rgba(251,191,36,0.45)] hover:brightness-110'
                            : 'border-emerald-400/25 bg-black/35 text-emerald-100/75'
                    }`}
                  >
                    <span className="text-[8px] font-black uppercase tracking-wider opacity-80">
                      {isNextTarget ? 'NEXT' : marker.label}
                    </span>
                    <span className="text-[11px] font-black tabular-nums">
                      {marker.mult.toFixed(marker.mult >= 10 ? 1 : 2)}×
                    </span>
                  </motion.button>
                  {i < roadMarkers.length - 1 && (
                    <span
                      className={`text-[10px] font-black ${
                        reached ? 'text-[#00e701]' : 'text-emerald-400/40'
                      }`}
                    >
                      →
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Live Cashout Banner Shimmer when player has cleared >= 1 lane */}
        <AnimatePresence>
          {canCashOut && (
            <motion.button
              type="button"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              onClick={cashOut}
              className="relative flex w-full items-center justify-between gap-2 overflow-hidden rounded-xl border border-amber-300/80 bg-gradient-to-r from-amber-500/25 via-emerald-500/25 to-amber-500/25 px-3.5 py-2.5 text-left shadow-[0_0_24px_rgba(251,191,36,0.28)] transition hover:brightness-110"
            >
              {!reducedMotion && (
                <motion.span
                  aria-hidden="true"
                  animate={{ x: ['-100%', '220%'] }}
                  transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/3 skew-x-[-20deg] bg-gradient-to-r from-transparent via-white/25 to-transparent"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-200">
                <Coins className="h-4 w-4 shrink-0 text-amber-300" />
                Live Cashout · {formatMultiplier(multiplier)}
              </span>
              <span className="relative z-10 shrink-0 rounded-lg bg-[#00e701] px-3 py-1 text-xs font-black text-[#051a05] tabular-nums shadow-[0_0_14px_rgba(0,231,1,0.45)]">
                Collect {formatCredits(liveCollectPayout)}
              </span>
            </motion.button>
          )}
        </AnimatePresence>

        {/* Mobile-Safe Horizontal Scroll Lane Track with Active Lane Highlight + Animated Hop Glow */}
        <div className="relative">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold text-slate-400 sm:hidden">
            <span className="inline-flex items-center gap-1 text-amber-300">
              <Sparkles className="h-3 w-3" />
              {active ? `Lane ${Math.min(TOTAL_LANES, laneIndex + 2)} highlighted` : 'Swipe lane track'}
            </span>
            <span className="tabular-nums">
              {Math.max(0, laneIndex + 1)}/{TOTAL_LANES} cleared
            </span>
          </div>

          <div
            ref={trackScrollRef}
            className="no-scrollbar relative w-full overflow-x-auto rounded-2xl"
          >
            <div className="relative min-w-[540px] sm:min-w-0">
              {/* Active Target Lane Spotlight Column Highlight */}
              {active && bustLane === null && laneIndex + 1 < TOTAL_LANES && (
                <motion.div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-2.5 z-20 rounded-xl border-2 border-amber-300/85 bg-amber-400/[0.08] shadow-[inset_0_0_24px_rgba(251,191,36,0.22),0_0_22px_rgba(251,191,36,0.26)]"
                  style={{
                    width: `${100 / TOTAL_LANES}%`,
                    left: `${((laneIndex + 1) / TOTAL_LANES) * 100}%`,
                  }}
                  animate={reducedMotion ? { opacity: 0.9 } : { opacity: [0.65, 1, 0.65] }}
                  transition={reducedMotion ? { duration: 0 } : { duration: 1.35, repeat: Infinity, ease: 'easeInOut' }}
                />
              )}

              {/* Animated Lane Hop Radial Emerald-Gold Glow Burst */}
              <AnimatePresence>
                {hopGlowKey > 0 && laneIndex >= 0 && bustLane === null && !reducedMotion && (
                  <motion.div
                    key={`hop-glow-${hopGlowKey}`}
                    aria-hidden="true"
                    initial={{ opacity: 0.95, scale: 0.65 }}
                    animate={{ opacity: 0, scale: 1.35 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: turboMode ? 0.25 : 0.62, ease: 'easeOut' }}
                    className="pointer-events-none absolute top-1/2 z-30 h-32 w-32 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(0,231,1,0.72)_0%,rgba(251,191,36,0.34)_45%,transparent_75%)] blur-md"
                    style={{
                      left: `${((laneIndex + 0.5) / TOTAL_LANES) * 100}%`,
                    }}
                  />
                )}
              </AnimatePresence>

              <LaneBoard
                variant="highway"
                lanes={highwayLanes}
                active={active}
                activeLane={laneIndex + 1}
                characterLane={laneIndex}
                bustLane={bustLane}
                turbo={turboMode}
                onLaneClick={() => hop()}
              />
            </div>
          </div>

          {/* Floating Win Modal */}
          <AnimatePresence>
            {winBanner && !active && (
              <motion.button
                type="button"
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: reducedMotion ? 0 : 0.2 }}
                onClick={() => setWinBanner(null)}
                className="absolute left-1/2 top-1/2 z-30 flex min-w-[210px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.75),0_0_30px_rgba(0,231,1,0.34)] backdrop-blur-sm"
              >
                <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                  {formatMultiplier(winBanner.multiplier)}
                </span>
                <span className="my-2 h-px w-14 bg-[var(--border)]" aria-hidden="true" />
                <span className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                  +{formatCredits(winBanner.profit)}
                </span>
                <span className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  Return {formatCredits(winBanner.payout)}
                </span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* Direct Tactile Action Row */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={hop}
            disabled={!active}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-7 py-3 text-sm font-black text-[var(--accent-primary-ink)] shadow-[0_0_22px_rgba(0,231,1,0.35)] transition hover:brightness-110 disabled:opacity-40"
          >
            <Footprints className="h-4 w-4" />
            Hop Next Lane ({formatMultiplier(nextMult)})
          </motion.button>
          {canCashOut && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={cashOut}
              className="rounded-xl border border-amber-400/75 bg-amber-400/18 px-6 py-3 text-sm font-black text-amber-300 shadow-[0_0_18px_rgba(251,191,36,0.22)] transition hover:bg-amber-400/28"
            >
              Collect {formatCredits(liveCollectPayout)}
            </motion.button>
          )}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="chickencross"
        gameTitle="Chicken Cross"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
