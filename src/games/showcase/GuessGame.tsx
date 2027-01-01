import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react'
import { motion } from 'framer-motion'
import { Crosshair, Flame, Snowflake, Target } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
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
  const [target, setTarget] = useState<number | null>(null)
  const [hint, setHint] = useState('Click the range bar or enter a number, then lock your guess')
  const [results, setResults] = useState<BetResult[]>([])
  const lastStakeRef = useRef(10)

  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const probability = 1 / range
  const multiplier = useMemo(
    () => Math.round((Math.max(1.05, Math.min(80, 0.96 / probability)) + Number.EPSILON) * 100) / 100,
    [probability],
  )

  const guessPct = range > 1 ? ((guess - 1) / (range - 1)) * 100 : 0
  const targetPct = target !== null && range > 1 ? ((target - 1) / (range - 1)) * 100 : null
  const proximity = useMemo(() => proximityFor(guess, target, range), [guess, target, range])

  const onPlay = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, GAME)) return null
      lastStakeRef.current = stake
      const hidden = nextInt(`guess:${range}:target`, range) + 1
      const won = hidden === guess
      const payout = won ? Math.round((stake * multiplier + Number.EPSILON) * 100) / 100 : 0
      const net = Math.round((payout - stake + Number.EPSILON) * 100) / 100
      if (payout > 0) creditReturn(payout, GAME, { range, guess, hidden })
      setTarget(hidden)
      setHint(
        won
          ? `Bullseye! Exact match on ${hidden} · ${multiplier.toFixed(2)}× (${payout.toFixed(2)} GC)`
          : hidden > guess
            ? `Hidden target was ${hidden} — ${hidden - guess} higher than your pin`
            : `Hidden target was ${hidden} — ${guess - hidden} lower than your pin`,
      )
      playSound(won ? 'win' : 'lose')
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
  }

  const deltaLeft = targetPct !== null ? Math.min(guessPct, targetPct) : guessPct
  const deltaWidth = targetPct !== null ? Math.abs(targetPct - guessPct) : 0

  return (
    <GameWorkspace game={GAME} onPlay={(stake) => onPlay(stake)} supportsAuto onAutoTick={handleAutoTick} expectedMultiplier={multiplier} results={results}>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-2 sm:p-4">
        {/* Top Hero Readout with Dynamic Proximity Glow */}
        <div
          className="relative overflow-hidden rounded-3xl border border-gold-300/25 bg-obsidian-950/80 p-5 shadow-2xl transition-all duration-500"
          style={{
            backgroundImage: `radial-gradient(circle at 50% 0%, ${proximity.glow}, transparent 68%)`,
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-gold-300/35 bg-black/50 shadow-inner">
                <span className="text-3xl font-black text-white">{target === null ? '??' : target}</span>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400">
                  Hidden Target Oracle
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px] font-extrabold tracking-wider ${proximity.tone}`}>
                    {target !== null && Math.abs(target - guess) / range > 0.25 ? (
                      <Snowflake className="h-3.5 w-3.5" />
                    ) : (
                      <Flame className="h-3.5 w-3.5" />
                    )}
                    {proximity.label}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-right">
              <div className="rounded-xl border border-white/10 bg-black/35 px-3.5 py-2">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Win Chance</p>
                <p className="text-lg font-extrabold text-emerald-300">{(probability * 100).toFixed(2)}%</p>
              </div>
              <div className="rounded-xl border border-gold-300/25 bg-gold-400/10 px-3.5 py-2">
                <p className="text-[10px] uppercase tracking-wider text-gold-200/80">Multiplier</p>
                <p className="text-lg font-black text-gold-300">{multiplier.toFixed(2)}x</p>
              </div>
            </div>
          </div>

          <p className="mt-4 text-sm text-slate-300">{hint}</p>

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
              className="relative h-5 cursor-pointer rounded-full border border-white/15 bg-slate-900/90 shadow-inner"
            >
              {/* Ambient hot-cold spectrum around the user's guess */}
              <div
                className="pointer-events-none absolute inset-0 rounded-full opacity-45"
                style={{
                  background: `radial-gradient(circle at ${guessPct}% 50%, rgba(251, 146, 60, 0.85) 0%, rgba(16, 185, 129, 0.45) 18%, rgba(56, 189, 248, 0.3) 48%, rgba(79, 70, 229, 0.25) 100%)`,
                }}
              />

              {/* Delta Span between Guess Pin and Target Pin */}
              {targetPct !== null && (
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.35 }}
                  className={`pointer-events-none absolute top-1 bottom-1 rounded-full bg-gradient-to-r ${proximity.barColor}`}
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
                  <span className="mb-1 -mt-9 inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-300/60 bg-obsidian-950 px-2 py-0.5 text-[11px] font-extrabold text-emerald-300 shadow-lg">
                    <Crosshair className="h-3 w-3" />
                    {guess}
                  </span>
                  <div className="h-6 w-6 rounded-full border-2 border-emerald-200 bg-emerald-400 shadow-[0_0_16px_rgba(16,185,129,0.9)]" />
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
                    <div className="h-6 w-6 rounded-full border-2 border-gold-100 bg-gold-400 shadow-[0_0_20px_rgba(245,196,81,0.95)]" />
                    <span className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-gold-300/70 bg-obsidian-950 px-2 py-0.5 text-[11px] font-black text-gold-200 shadow-lg">
                      <Target className="h-3 w-3" />
                      {target}
                    </span>
                  </div>
                </motion.div>
              )}
            </div>

            {/* Calibrated Scale Ticks */}
            <div className="mt-6 flex justify-between text-[10px] font-semibold text-slate-500">
              <span>1</span>
              <span>{Math.round(range * 0.25)}</span>
              <span>{Math.round(range * 0.5)}</span>
              <span>{Math.round(range * 0.75)}</span>
              <span>{range}</span>
            </div>
          </div>
        </div>

        {/* Controls Grid */}
        <div className="grid gap-4 rounded-2xl border border-white/10 bg-obsidian-950/65 p-4 md:grid-cols-2">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label htmlFor="guess-range-slider" className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Search Window: 1–{range}
              </label>
              <div className="flex gap-1.5">
                {RANGE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => changeRange(preset)}
                    className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                      range === preset
                        ? 'border-gold-300/60 bg-gold-400/20 text-gold-200'
                        : 'border-white/10 bg-white/5 text-slate-400 hover:border-white/25'
                    }`}
                  >
                    1–{preset}
                  </button>
                ))}
              </div>
            </div>
            <input
              id="guess-range-slider"
              type="range"
              min="10"
              max="100"
              step="1"
              value={range}
              onChange={(event) => changeRange(Number(event.target.value))}
              className="w-full accent-gold-400"
            />
            <p className="text-xs text-slate-500">
              Wider search windows reduce hit probability and raise the target multiplier up to 80x.
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="guess-number-input" className="block text-xs font-bold uppercase tracking-wider text-slate-300">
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
              className="w-full rounded-xl border border-emerald-400/30 bg-obsidian-950 px-3.5 py-2.5 text-xl font-black text-white focus:border-emerald-300 focus:outline-none"
            />
            <p className="text-xs text-slate-500">
              Click anywhere along the hot-cold bar above or type your exact target number.
            </p>
          </div>
        </div>
      </div>
    </GameWorkspace>
  )
}
