import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { motion } from 'framer-motion'
import { Crosshair, Flame, Snowflake, Sparkles, Target } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { formatCredits } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'guess'
const RANGE_PRESETS = [10, 25, 50, 100] as const

interface ProximityMeta {
  label: string
  tone: string
  glow: string
  barColor: string
}

function proximityFor(guess: number, target: number | null, range: number): ProximityMeta {
  if (target === null) {
    return {
      label: 'Awaiting Draw',
      tone: 'border-white/15 bg-white/5 text-slate-300',
      glow: 'rgba(245, 196, 81, 0.14)',
      barColor: 'from-sky-400/50 via-emerald-400/60 to-amber-400/50',
    }
  }
  const diff = Math.abs(target - guess)
  const ratio = diff / Math.max(1, range)
  if (diff === 0) {
    return {
      label: 'EXACT HIT',
      tone: 'border-emerald-300/60 bg-emerald-400/20 text-emerald-200',
      glow: 'rgba(16, 185, 129, 0.34)',
      barColor: 'from-emerald-300 to-gold-300',
    }
  }
  if (ratio <= 0.08) {
    return {
      label: `SCORCHING · OFF BY ${diff}`,
      tone: 'border-orange-300/60 bg-orange-500/20 text-orange-200',
      glow: 'rgba(251, 146, 60, 0.30)',
      barColor: 'from-orange-400 to-rose-400',
    }
  }
  if (ratio <= 0.22) {
    return {
      label: `WARM · OFF BY ${diff}`,
      tone: 'border-amber-300/50 bg-amber-500/15 text-amber-200',
      glow: 'rgba(245, 196, 81, 0.24)',
      barColor: 'from-amber-400 to-orange-400',
    }
  }
  if (ratio <= 0.45) {
    return {
      label: `COOL · OFF BY ${diff}`,
      tone: 'border-sky-300/50 bg-sky-500/15 text-sky-200',
      glow: 'rgba(56, 189, 248, 0.22)',
      barColor: 'from-sky-400 to-indigo-400',
    }
  }
  return {
    label: `COLD · OFF BY ${diff}`,
    tone: 'border-indigo-300/50 bg-indigo-500/20 text-indigo-200',
    glow: 'rgba(129, 140, 248, 0.24)',
    barColor: 'from-indigo-400 to-blue-500',
  }
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-guess') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function GuessGame() {
  const [range, setRange] = useState(50)
  const [guess, setGuess] = useState(25)
  const [dockStake, setDockStake] = useState(10)
  const [target, setTarget] = useState<number | null>(null)
  const [winStreak, setWinStreak] = useState(0)
  const [drawSeq, setDrawSeq] = useState(0)
  const [hint, setHint] = useState('Click the range bar or enter a number, then lock your guess')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])
  const lastStakeRef = useRef(10)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const effectiveRtp = oddsBoostedRtp(0.97, oddsMode)

  const probability = 1 / range
  const multiplier = useMemo(
    () => Math.round((Math.max(1.05, Math.min(80, effectiveRtp / probability)) + Number.EPSILON) * 100) / 100,
    [effectiveRtp, probability],
  )

  const guessPct = range > 1 ? ((guess - 1) / (range - 1)) * 100 : 0
  const targetPct = target !== null && range > 1 ? ((target - 1) / (range - 1)) * 100 : null
  const proximity = useMemo(() => proximityFor(guess, target, range), [guess, target, range])

  const onPlay = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, GAME)) return null
      setBigWin(null)
      lastStakeRef.current = stake
      setDockStake(stake)
      triggerHaptic('spinKick')
      const hidden = nextInt(`guess:${range}:target`, range) + 1
      const won = hidden === guess
      const payout = won ? Math.round((stake * multiplier + Number.EPSILON) * 100) / 100 : 0
      const net = Math.round((payout - stake + Number.EPSILON) * 100) / 100
      if (payout > 0) creditReturn(payout, GAME, { range, guess, hidden })
      setTarget(hidden)
      setDrawSeq((s) => s + 1)
      setWinStreak((prev) => (won ? prev + 1 : 0))
      setHint(
        won
          ? `Bullseye! Exact match on ${hidden} · ${multiplier.toFixed(2)}× (${payout.toFixed(2)} GC)`
          : hidden > guess
            ? `Hidden target was ${hidden} — ${hidden - guess} higher than your pin`
            : `Hidden target was ${hidden} — ${guess - hidden} lower than your pin`,
      )
      if (won && multiplier >= getBigWinThreshold('guess')) {
        setBigWin({ amount: payout, multiplier })
        playSound('bigwin')
        triggerHaptic('bigWin')
      } else {
        playSound(won ? 'win' : 'lose')
        triggerHaptic(won ? 'win' : 'tap')
      }
      const result: BetResult = {
        id: `guess-${Date.now()}-${nextInt('guess:id', 9999)}`,
        game: GAME,
        stake,
        payout,
        net,
        multiplier: won ? multiplier : 0,
        won,
        createdAt: Date.now(),
        meta: { range, guess, hidden },
      }
      setResults((items) => [result, ...items].slice(0, 8))
      return { profit: net, won }
    },
    [creditReturn, guess, multiplier, placeStake, range],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return onPlay(stake) ?? { profit: 0, won: false }
  }, [onPlay])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, true)

  const changeRange = (value: number) => {
    const safe = Math.min(100, Math.max(10, Math.floor(value)))
    setRange(safe)
    setGuess((current) => Math.min(safe, Math.max(1, current)))
    setTarget(null)
    setHint(`Search window set to 1–${safe} · position your guess pin`)
  }

  const handleBarClick = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    const picked = Math.min(range, Math.max(1, Math.round(1 + ratio * (range - 1))))
    setGuess(picked)
    setTarget(null)
    playSound('click')
    triggerHaptic('tap')
  }

  const deltaLeft = targetPct !== null ? Math.min(guessPct, targetPct) : guessPct
  const deltaWidth = targetPct !== null ? Math.abs(targetPct - guessPct) : 0

  return (
    <GameWorkspace
      game={GAME}
      onPlay={(stake) => onPlay(stake)}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={multiplier}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Search Range</span>
            <strong className="font-black text-[var(--accent-gold)] tabular-nums">1 – {range}</strong>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {RANGE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  changeRange(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-extrabold tabular-nums transition ${
                  range === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                1–{preset}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Neon Precision Target Radar Cabinet */}
      <div className="relative mx-auto flex w-full max-w-3xl flex-col gap-4 overflow-x-clip rounded-3xl border-2 border-cyan-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(56,189,248,0.16)_0%,rgba(9,16,28,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(125,211,252,0.24)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-cyan-400 via-[#00e701] to-amber-400"
        />

        {/* Top Row: Cabinet Badge + Proximity Pill + Streak + Recent Draws Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/45 bg-cyan-500/12 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-cyan-200">
              <Sparkles className="h-3 w-3 text-cyan-300" />
              Precision Radar
            </span>
            <motion.span
              key={`guess-prox-${drawSeq}`}
              initial={drawSeq > 0 && !reducedMotion ? { scale: 0.9 } : false}
              animate={{ scale: 1 }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold tracking-wider ${proximity.tone}`}
            >
              {target !== null && Math.abs(target - guess) / range > 0.25 ? (
                <Snowflake className="h-3.5 w-3.5" />
              ) : (
                <Flame className="h-3.5 w-3.5" />
              )}
              {proximity.label}
            </motion.span>
            {winStreak > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-amber-400/20 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums">
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}×
              </span>
            )}
          </div>

          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {Number(item.meta?.hidden ?? 0)}
              </span>
            ))}
          </div>
        </div>

        {/* Hero Readout with Dynamic Proximity Glow & Hit/Miss Pulse */}
        <motion.div
          key={`guess-hero-${drawSeq}`}
          animate={
            drawSeq > 0 && !reducedMotion
              ? target === guess
                ? { scale: [1, 1.02, 1] }
                : { x: [0, -4, 4, -2, 0] }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.32 }}
          className={`relative overflow-hidden rounded-2xl border bg-[#09121e]/90 p-4 shadow-xl transition-all duration-300 sm:p-5 ${
            target !== null && target === guess
              ? 'border-[#00e701]/75 shadow-[0_0_28px_rgba(0,231,1,0.3)]'
              : 'border-white/10'
          }`}
          style={{
            backgroundImage: `radial-gradient(circle at 50% 0%, ${proximity.glow}, transparent 68%)`,
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] shadow-inner">
                <span className="text-3xl font-black text-[var(--text-primary)] tabular-nums">
                  {target === null ? '??' : target}
                </span>
              </div>
              <p className="max-w-xs text-xs font-semibold text-[var(--text-secondary)]">{hint}</p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-right">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Win Chance</p>
                <p className="text-lg font-extrabold text-[var(--accent-primary)] tabular-nums">
                  {(probability * 100).toFixed(2)}%
                </p>
              </div>
              <div className="rounded-xl border border-[var(--accent-gold)]/30 bg-[var(--accent-gold)]/10 px-3.5 py-2">
                <p className="text-[10px] uppercase tracking-wider text-[var(--accent-gold)]/80">Multiplier</p>
                <p className="text-lg font-black text-[var(--accent-gold)] tabular-nums">
                  {multiplier.toFixed(2)}×
                </p>
              </div>
            </div>
          </div>

          {/* Interactive Hot-Cold Probability Range Bar */}
          <div className="mt-7 pb-3 pt-6">
            <div
              role="slider"
              aria-label="Hot-cold guess range bar"
              aria-valuemin={1}
              aria-valuemax={range}
              aria-valuenow={guess}
              tabIndex={0}
              onClick={handleBarClick}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') setGuess((v) => Math.min(range, v + 1))
                if (e.key === 'ArrowLeft') setGuess((v) => Math.max(1, v - 1))
              }}
              className="relative h-5 cursor-pointer rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] shadow-inner"
            >
              <div
                className="pointer-events-none absolute inset-0 rounded-full opacity-45"
                style={{
                  background: `radial-gradient(circle at ${guessPct}% 50%, rgba(251, 146, 60, 0.85) 0%, rgba(16, 185, 129, 0.45) 18%, rgba(56, 189, 248, 0.3) 48%, rgba(79, 70, 229, 0.25) 100%)`,
                }}
              />

              {targetPct !== null && (
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.35 }}
                  className={`pointer-events-none absolute bottom-1 top-1 rounded-full bg-gradient-to-r ${proximity.barColor}`}
                  style={{
                    left: `${deltaLeft}%`,
                    width: `${Math.max(1.5, deltaWidth)}%`,
                  }}
                />
              )}

              {/* User Guess Pin */}
              <motion.div
                className="pointer-events-none absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
                animate={{ left: `${guessPct}%` }}
                transition={{ type: 'spring', stiffness: 320, damping: 24 }}
              >
                <div className="relative flex flex-col items-center">
                  <span className="-mt-9 mb-1 inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--accent-primary)]/60 bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--accent-primary)] shadow-lg tabular-nums">
                    <Crosshair className="h-3 w-3" />
                    {guess}
                  </span>
                  <div className="h-6 w-6 rounded-full border-2 border-emerald-200 bg-[var(--accent-primary)] shadow-[0_0_16px_rgba(0,231,1,0.85)]" />
                </div>
              </motion.div>

              {/* Revealed Target Pin */}
              {targetPct !== null && target !== null && (
                <motion.div
                  key={`target-${target}`}
                  initial={{ opacity: 0, scale: 0.4, left: `${targetPct}%` }}
                  animate={{ opacity: 1, scale: 1, left: `${targetPct}%` }}
                  transition={{ type: 'spring', stiffness: 280, damping: 18 }}
                  className="pointer-events-none absolute top-1/2 z-30 -translate-x-1/2 -translate-y-1/2"
                >
                  <div className="relative flex flex-col items-center">
                    <div className="h-6 w-6 rounded-full border-2 border-amber-100 bg-[var(--accent-gold)] shadow-[0_0_20px_rgba(255,206,0,0.9)]" />
                    <span className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--accent-gold)]/70 bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-black text-[var(--accent-gold)] shadow-lg tabular-nums">
                      <Target className="h-3 w-3" />
                      {target}
                    </span>
                  </div>
                </motion.div>
              )}
            </div>

            <div className="mt-6 flex justify-between text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
              <span>1</span>
              <span>{Math.round(range * 0.25)}</span>
              <span>{Math.round(range * 0.5)}</span>
              <span>{Math.round(range * 0.75)}</span>
              <span>{range}</span>
            </div>
          </div>
        </motion.div>

        {/* Bottom Synchronized 2-Column Range & Guess Controls */}
        <div className="grid gap-3 rounded-xl border border-white/10 bg-black/35 p-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="guess-range-slider" className="block text-[11px] font-bold text-[var(--text-secondary)]">
              Search Window: 1–{range}
            </label>
            <input
              id="guess-range-slider"
              type="range"
              min="10"
              max="100"
              step="1"
              value={range}
              onChange={(event) => changeRange(Number(event.target.value))}
              className="w-full accent-[var(--accent-gold)]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="guess-number-input" className="block text-[11px] font-bold text-[var(--text-secondary)]">
              Your Guess Pin (1 – {range})
            </label>
            <input
              id="guess-number-input"
              type="number"
              min="1"
              max={range}
              value={guess}
              onChange={(event) => {
                setGuess(Math.min(range, Math.max(1, Number(event.target.value) || 1)))
                setTarget(null)
              }}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-base font-black text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)] tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): -1 / +1 Pin Nudgers + Lock Guess CTA */}
      <div
        data-mobile-thumb-bar="guess-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          onClick={() => {
            setGuess((v) => Math.max(1, v - 1))
            setTarget(null)
            playSound('click')
            triggerHaptic('tap')
          }}
          aria-label="Decrease guess pin"
          className="min-h-[44px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 text-sm font-black text-[var(--text-primary)] active:scale-[0.96]"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => {
            setGuess((v) => Math.min(range, v + 1))
            setTarget(null)
            playSound('click')
            triggerHaptic('tap')
          }}
          aria-label="Increase guess pin"
          className="min-h-[44px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 text-sm font-black text-[var(--text-primary)] active:scale-[0.96]"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => onPlay(dockStake)}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Target className="h-4 w-4 shrink-0" />
          <span className="truncate">
            Pin #{guess} ({multiplier.toFixed(1)}×) · {formatCredits(dockStake)}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="guess"
        gameTitle="Guess"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
