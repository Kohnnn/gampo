import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Coins, Flame, Footprints, ShieldCheck, Signpost, Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-chickencross') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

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
const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

const CAR_PALETTES = [
  { body: 'from-rose-500 via-red-600 to-rose-800', border: 'border-rose-300/80', glow: 'shadow-[0_0_16px_rgba(244,63,94,0.65)]', stripe: 'bg-rose-200' },
  { body: 'from-cyan-400 via-sky-500 to-cyan-800', border: 'border-cyan-200/80', glow: 'shadow-[0_0_16px_rgba(34,211,238,0.65)]', stripe: 'bg-cyan-100' },
  { body: 'from-amber-400 via-orange-500 to-amber-800', border: 'border-amber-200/80', glow: 'shadow-[0_0_16px_rgba(251,191,36,0.65)]', stripe: 'bg-yellow-100' },
  { body: 'from-fuchsia-500 via-purple-600 to-indigo-900', border: 'border-purple-200/80', glow: 'shadow-[0_0_16px_rgba(192,132,252,0.65)]', stripe: 'bg-purple-100' },
] as const

const HOP_FEATHER_SPARKS = [
  { x: -24, y: -18, rot: -32 },
  { x: 24, y: -16, rot: 36 },
  { x: -18, y: 16, rot: -55 },
  { x: 18, y: 14, rot: 50 },
] as const

function NeonTrafficRacer({ paletteIdx }: { paletteIdx: number }) {
  const pal = CAR_PALETTES[paletteIdx % CAR_PALETTES.length]
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto flex h-[68px] w-[34px] flex-col items-center justify-between select-none"
    >
      {/* Tail light glow bar */}
      <div className="flex w-6 justify-between px-0.5">
        <span className="h-1 w-2 rounded-full bg-rose-400 shadow-[0_0_8px_#f43f5e]" />
        <span className="h-1 w-2 rounded-full bg-rose-400 shadow-[0_0_8px_#f43f5e]" />
      </div>
      {/* Sleek neon racer chassis */}
      <div
        className={`relative flex h-[56px] w-[30px] flex-col items-center justify-between overflow-hidden rounded-[9px] border bg-gradient-to-b p-1 ${pal.body} ${pal.border} ${pal.glow}`}
      >
        <span className={`pointer-events-none absolute inset-y-1 left-1/2 w-[2px] -translate-x-1/2 opacity-75 ${pal.stripe}`} />
        <div className="relative z-10 mt-1.5 h-6 w-5 rounded-[4px] border border-white/30 bg-[#070b14]/95 shadow-inner" />
        <div className="relative z-10 flex w-full justify-between px-0.5">
          <span className="h-1.5 w-2 rounded-full bg-yellow-100 shadow-[0_0_8px_#fef08a]" />
          <span className="h-1.5 w-2 rounded-full bg-yellow-100 shadow-[0_0_8px_#fef08a]" />
        </div>
      </div>
      {/* Twin headlight cones */}
      <div className="pointer-events-none -mt-1 flex w-8 justify-between">
        <span className="h-4 w-3 rounded-b-full bg-gradient-to-b from-yellow-200/75 to-transparent blur-[1px]" />
        <span className="h-4 w-3 rounded-b-full bg-gradient-to-b from-yellow-200/75 to-transparent blur-[1px]" />
      </div>
    </div>
  )
}

function NeonRunnerCrest({ busted }: { busted: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`relative flex h-11 w-11 items-center justify-center rounded-full border-2 shadow-lg select-none ${
        busted
          ? 'border-rose-400 bg-[radial-gradient(circle_at_35%_30%,#fda4af_0%,#dc2626_55%,#450a0a_100%)] shadow-[0_0_22px_rgba(244,63,94,0.85)]'
          : 'border-amber-200 bg-[radial-gradient(circle_at_35%_30%,#fef9c3_0%,#facc15_46%,#b45309_100%)] shadow-[0_0_22px_rgba(0,231,1,0.65)]'
      }`}
    >
      <span
        className={`pointer-events-none absolute -top-1.5 h-2 w-4 rounded-t-full ${
          busted ? 'bg-rose-300' : 'bg-rose-500 shadow-[0_0_6px_#f43f5e]'
        }`}
      />
      {busted ? (
        <AlertTriangle className="h-5 w-5 text-white drop-shadow" />
      ) : (
        <Flame className="h-5 w-5 text-[#1b0f02] drop-shadow" />
      )}
    </div>
  )
}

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
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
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
      if (finalMult >= 10) {
        setCutIn({
          id: `chicken-cutin-${Date.now()}`,
          title: `HIGHWAY DASH ${formatMultiplier(finalMult)}`,
          subtitle: `NEON FREEWAY CLEARED · +${formatCredits(round2(payout))}`,
          badge: 'TURBO CROSSING',
          mascotSrc: CUTIN_MASCOT_SRC,
          accentHex: '#00e701',
          secondaryHex: '#172554',
        })
      }
      if (finalMult >= getBigWinThreshold('chickencross')) {
        setBigWin({ amount: round2(payout), multiplier: finalMult })
        triggerHaptic('bigWin')
      } else if (finalMult >= 2 && !reducedMotion) {
        triggerHaptic('cashout')
        confetti({ particleCount: 70, spread: 68, origin: { y: 0.58 } })
      } else {
        triggerHaptic('cashout')
      }
    } else {
      setWinBanner(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'chickencross')) return
    setBigWin(null)
    setCutIn(null)
    setStake(safeStake)
    setLaneIndex(-1)
    setBustLane(null)
    setMultiplier(1)
    setWinBanner(null)
    setActive(true)
    playSound('chip')
    triggerHaptic('spinKick')
  }

  const hop = () => {
    if (!active) return
    const nextLane = laneIndex + 1
    const hazard = nextFloat(`chickencross:${difficulty}:${nextLane}:${Date.now()}`) < effectiveHazard
    playSound('tick', { step: nextLane + 1 })
    if (hazard) {
      playSound('explode')
      triggerHaptic('mineBoom')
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
      triggerHaptic('bigWin')
      finish(payout, true, nextMultiplier)
      return
    }
    playSound('win', { step: nextLane + 1 })
    triggerHaptic('cascade')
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
      stake={stake}
      onStakeChange={setStake}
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
                    triggerHaptic('tap')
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
      <div className="relative mx-auto flex w-full max-w-4xl flex-col gap-3.5 overflow-x-clip rounded-3xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_50%_0%,#1a293d_0%,#0b121c_65%,#070b12_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.58)] sm:p-5">
        {/* Top Row: Safe-Lane vs Hazard Indicators + Recent Results Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <motion.div
              key={multiplier}
              initial={reducedMotion ? false : { scale: 0.9 }}
              animate={{ scale: 1 }}
              className="inline-flex items-center gap-2 rounded-full border border-[#00e701]/45 bg-[#00e701]/12 px-3.5 py-1 text-xs font-black text-[#00e701] tabular-nums"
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
              Traffic {hazardPct}%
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

        {/* Glowing Multiplier Road Markers Strip */}
        <div className="rounded-2xl border border-amber-400/25 bg-[#081722]/90 px-3 py-2.5 shadow-[inset_0_1px_0_rgba(251,191,36,0.18)]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
              <Signpost className="h-3.5 w-3.5 text-[#00e701]" />
              Neon Highway Multipliers
            </span>
            <span className="text-[10px] font-bold text-amber-200/85 tabular-nums">
              {active ? `Target: Lane ${Math.min(TOTAL_LANES, laneIndex + 2)}` : `${difficulty} · 1.2× → 1,000× Scale`}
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
                            : 'border-white/10 bg-black/35 text-slate-300/80'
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
                        reached ? 'text-[#00e701]' : 'text-amber-400/35'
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

        {/* Live Cashout Banner Shimmer */}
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

        {/* Neon Multi-Lane Asphalt Highway Stage */}
        <div className="relative">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold text-slate-400 sm:hidden">
            <span className="inline-flex items-center gap-1 text-amber-300">
              <Sparkles className="h-3 w-3" />
              {active ? `Lane ${Math.min(TOTAL_LANES, laneIndex + 2)} armed` : 'Swipe neon highway'}
            </span>
            <span className="tabular-nums">
              {Math.max(0, laneIndex + 1)}/{TOTAL_LANES} cleared
            </span>
          </div>

          <div
            ref={trackScrollRef}
            className="no-scrollbar relative w-full overflow-x-auto rounded-2xl border border-amber-400/25 bg-[#090d14]"
          >
            <div className="relative grid min-w-[540px] grid-cols-7 overflow-hidden sm:min-w-0">
              {/* Animated Hop Radial Fire Glow Burst */}
              <AnimatePresence>
                {hopGlowKey > 0 && laneIndex >= 0 && bustLane === null && !reducedMotion && (
                  <motion.div
                    key={`hop-glow-${hopGlowKey}`}
                    aria-hidden="true"
                    initial={{ opacity: 0.95, scale: 0.6 }}
                    animate={{ opacity: 0, scale: 1.4 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: turboMode ? 0.25 : 0.6, ease: 'easeOut' }}
                    className="pointer-events-none absolute top-1/2 z-30 h-32 w-32 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(0,231,1,0.75)_0%,rgba(251,191,36,0.38)_45%,transparent_75%)] blur-md"
                    style={{ left: `${((laneIndex + 0.5) / TOTAL_LANES) * 100}%` }}
                  />
                )}
              </AnimatePresence>

              {laneMultipliers.map((mult, idx) => {
                const isCleared = idx <= laneIndex && bustLane !== idx
                const isCurrentRunner = idx === laneIndex && bustLane === null
                const isBusted = bustLane === idx
                const isNextTarget = active && idx === laneIndex + 1 && bustLane === null
                const isUnclearedTraffic = !isCleared && !isBusted
                const isCoop = idx === TOTAL_LANES - 1
                const carDuration = turboMode ? 0.95 + (idx % 3) * 0.22 : 1.7 + (idx % 4) * 0.35

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!isNextTarget}
                    onClick={() => isNextTarget && hop()}
                    aria-label={`${isCoop ? 'Coop' : `Lane ${idx + 1}`} ${mult.toFixed(2)}x`}
                    className={`group relative flex h-[236px] flex-col items-center justify-between overflow-hidden border-r border-dashed border-amber-300/20 px-1.5 py-3 transition last:border-r-0 ${
                      isBusted
                        ? 'bg-gradient-to-b from-rose-950/90 via-[#2a0912] to-rose-950/90'
                        : isNextTarget
                          ? 'cursor-pointer bg-gradient-to-b from-amber-500/15 via-[#131d2d] to-amber-500/15 ring-2 ring-inset ring-amber-300/80'
                          : isCleared
                            ? 'bg-gradient-to-b from-emerald-950/55 via-[#0d1f1b] to-emerald-950/55'
                            : 'bg-gradient-to-b from-[#0d131f] via-[#121a28] to-[#0a0f18]'
                    }`}
                  >
                    {/* Animated asphalt dashed lane stripes */}
                    <motion.div
                      aria-hidden="true"
                      animate={
                        isUnclearedTraffic && !reducedMotion
                          ? { backgroundPositionY: ['0px', '36px'] }
                          : undefined
                      }
                      transition={{ duration: turboMode ? 0.35 : 0.7, repeat: Infinity, ease: 'linear' }}
                      className="pointer-events-none absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 opacity-30"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(to bottom, #fbbf24 0px, #fbbf24 12px, transparent 12px, transparent 36px)',
                      }}
                    />

                    {/* Ambient overhead asphalt spotlight + animated hazard warning stripes on next target */}
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 top-0 h-16 ${
                        isBusted
                          ? 'bg-[radial-gradient(ellipse_at_50%_0%,rgba(244,63,94,0.38)_0%,transparent_75%)]'
                          : isNextTarget
                            ? 'bg-[radial-gradient(ellipse_at_50%_0%,rgba(251,191,36,0.32)_0%,transparent_75%)]'
                            : isCleared
                              ? 'bg-[radial-gradient(ellipse_at_50%_0%,rgba(0,231,1,0.28)_0%,transparent_75%)]'
                              : 'bg-[radial-gradient(ellipse_at_50%_0%,rgba(148,163,184,0.1)_0%,transparent_70%)]'
                      }`}
                    />
                    {isNextTarget && !reducedMotion && (
                      <motion.span
                        aria-hidden="true"
                        animate={{ opacity: [0.35, 0.85, 0.35] }}
                        transition={{ duration: 0.9, repeat: Infinity }}
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-2"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(45deg, rgba(251,191,36,0.75) 0 6px, rgba(15,23,42,0.85) 6px 12px)',
                        }}
                      />
                    )}

                    {/* Speeding Neon Cyber-Racer in Uncleared Lanes */}
                    {isUnclearedTraffic && (
                      <motion.div
                        aria-hidden="true"
                        animate={
                          reducedMotion
                            ? { y: idx % 2 === 0 ? -42 : 42 }
                            : { y: [-115, 250] }
                        }
                        transition={
                          reducedMotion
                            ? { duration: 0 }
                            : {
                                duration: carDuration,
                                repeat: Infinity,
                                ease: 'linear',
                                delay: (idx * 0.27) % 1.2,
                              }
                        }
                        className="pointer-events-none absolute left-1/2 top-0 z-10 w-10 -translate-x-1/2 opacity-90"
                      >
                        <NeonTrafficRacer paletteIdx={idx} />
                      </motion.div>
                    )}

                    {/* Top Lane Header Tag */}
                    <span
                      className={`relative z-20 rounded-md px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                        isNextTarget
                          ? 'bg-amber-300 text-[#120d02]'
                          : isCleared
                            ? 'bg-[#00e701]/20 text-[#00e701]'
                            : isCoop
                              ? 'bg-amber-400/20 text-amber-200'
                              : 'bg-black/50 text-slate-400'
                      }`}
                    >
                      {isNextTarget ? 'HOP' : isCoop ? 'COOP' : `L${idx + 1}`}
                    </span>

                    {/* Center Glowing Golden Multiplier Manhole Cover + Runner / Feather Spark Flash */}
                    <div className="relative z-20 flex flex-col items-center justify-center">
                      {isCurrentRunner || isBusted ? (
                        <motion.div
                          key={`runner-${hopGlowKey}-${isBusted}`}
                          initial={reducedMotion ? false : { y: -14, scale: 0.82 }}
                          animate={{ y: 0, scale: 1 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 20 }}
                          className="relative mb-1 flex items-center justify-center"
                        >
                          {isCurrentRunner && !isBusted && !reducedMotion && (
                            <>
                              {HOP_FEATHER_SPARKS.map((sp, sIdx) => (
                                <motion.span
                                  key={`feather-${hopGlowKey}-${sIdx}`}
                                  aria-hidden="true"
                                  initial={{ opacity: 0.95, x: 0, y: 0, scale: 0.5, rotate: 0 }}
                                  animate={{ opacity: 0, x: sp.x, y: sp.y, scale: 1.2, rotate: sp.rot }}
                                  transition={{ duration: 0.45, ease: 'easeOut' }}
                                  className="pointer-events-none absolute h-2.5 w-1.5 rounded-full bg-gradient-to-b from-yellow-100 to-[#00e701] shadow-[0_0_8px_#00e701]"
                                />
                              ))}
                            </>
                          )}
                          <NeonRunnerCrest busted={isBusted} />
                        </motion.div>
                      ) : isCleared ? (
                        <motion.div
                          animate={reducedMotion ? undefined : { scale: [0.95, 1.12, 0.95], opacity: [0.8, 1, 0.8] }}
                          transition={{ duration: 0.9, repeat: Infinity }}
                          className="mb-1 flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-t from-amber-500/35 via-[#00e701]/30 to-transparent shadow-[0_0_16px_rgba(0,231,1,0.45)]"
                        >
                          <Flame className="h-4 w-4 text-amber-300" />
                        </motion.div>
                      ) : (
                        <div className="mb-1 h-8" />
                      )}

                      {/* Sculpted Golden Multiplier Manhole Cover */}
                      <div
                        className={`flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 shadow-lg transition ${
                          isBusted
                            ? 'border-rose-400 bg-rose-950/90 text-rose-200 shadow-[0_0_20px_rgba(244,63,94,0.65)]'
                            : isCleared
                              ? 'border-[#00e701] bg-[#062a16]/95 text-[#00e701] shadow-[0_0_18px_rgba(0,231,1,0.5)]'
                              : isNextTarget
                                ? 'border-amber-300 bg-gradient-to-b from-amber-400/30 to-amber-950/90 text-amber-100 shadow-[0_0_22px_rgba(251,191,36,0.55)]'
                                : 'border-amber-400/35 bg-[#121822]/90 text-amber-200/85'
                        }`}
                      >
                        <span className="text-[11px] font-black tabular-nums">
                          {mult.toFixed(mult >= 10 ? 1 : 2)}×
                        </span>
                      </div>
                    </div>

                    {/* Bottom Barrier / Safe Status Pill */}
                    <span
                      className={`relative z-20 rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${
                        isBusted
                          ? 'bg-rose-500/30 text-rose-200'
                          : isCleared
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : isNextTarget
                              ? 'bg-amber-400/20 text-amber-200'
                              : 'bg-black/40 text-slate-500'
                      }`}
                    >
                      {isBusted ? 'HIT' : isCleared ? 'SAFE' : isNextTarget ? 'GO!' : 'LIVE'}
                    </span>
                  </button>
                )
              })}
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

      {/* Sticky Mobile Thumb Action Bar (< md): Difficulty + Hop / Collect CTA */}
      <div
        data-mobile-thumb-bar="chickencross-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={hop}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Footprints className="h-4 w-4 shrink-0" />
              <span className="truncate">Hop ({formatMultiplier(nextMult)})</span>
            </button>
            {canCashOut && (
              <button
                type="button"
                onClick={cashOut}
                className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/80 bg-gradient-to-r from-amber-400/25 to-emerald-500/25 px-3 py-2 text-xs font-black text-amber-200 active:scale-[0.97]"
              >
                <Coins className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="tabular-nums">{formatCredits(liveCollectPayout)}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1">
              {DIFFICULTY_LIST.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setDifficulty(item)
                    setLaneIndex(-1)
                    setBustLane(null)
                    setMultiplier(1)
                  }}
                  className={`min-h-[34px] rounded-xl border px-1.5 py-1 text-[10px] font-black transition active:scale-[0.97] ${
                    difficulty === item
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => start(readDockStake(stake))}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Footprints className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Cross ({difficulty}) · {formatCredits(stake)}
              </span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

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
