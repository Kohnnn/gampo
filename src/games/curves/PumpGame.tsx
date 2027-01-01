import { useCallback, useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { GameWorkspace } from '../../ui'
import { OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

type PumpMode = 'Easy' | 'Medium' | 'Hard' | 'Expert'
const BURST_FLOOR: Record<PumpMode, number> = { Easy: 0.86, Medium: 0.74, Hard: 0.62, Expert: 0.5 }
const MULTIPLIER_SCALE: Record<PumpMode, number> = { Easy: 4.4, Medium: 5.2, Hard: 6, Expert: 7 }

function makeResult(
  stake: number,
  payout: number,
  multiplier: number,
  won: boolean,
  nonce?: number,
  meta?: Record<string, unknown>,
): BetResult {
  return {
    id: `pump-${Date.now()}-${nonce ?? 0}`,
    game: 'pump',
    stake,
    payout,
    net: payout - stake,
    multiplier,
    won,
    nonce,
    createdAt: Date.now(),
    meta,
  }
}

const RING_SIZE = 296
const RING_CENTER = RING_SIZE / 2
const RING_RADIUS = 118
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function pressureAuraColor(pressure: number, burst: boolean, cashoutFlash: boolean): string {
  if (burst) return 'rgba(239, 68, 68, 0.52)'
  if (cashoutFlash) return 'rgba(52, 211, 153, 0.48)'
  if (pressure >= 0.72) return 'rgba(244, 63, 94, 0.42)'
  if (pressure >= 0.45) return 'rgba(192, 132, 252, 0.36)'
  return 'rgba(34, 211, 238, 0.32)'
}

export function PumpGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const [mode, setMode] = useState<PumpMode>('Medium')
  const [pressure, setPressure] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [active, setActive] = useState(false)
  const [burst, setBurst] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [burstPoint, setBurstPoint] = useState(0.8)
  const [results, setResults] = useState<BetResult[]>([])

  const settle = useCallback(
    (cashOut: boolean) => {
      if (!active || stake <= 0) return
      if (cashOut) {
        const payout = round2(stake * multiplier)
        creditReturn(payout, 'pump', { mode, pressure: round2(pressure), multiplier: round2(multiplier) })
        setResults((current) =>
          [makeResult(stake, payout, multiplier, true, roundNonce, { mode, pressure }), ...current].slice(0, 8),
        )
        setCashoutFlash(true)
        playSound('cashout')
        setActive(false)
        window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 600)
        return
      }
      setBurst(true)
      setActive(false)
      setResults((current) =>
        [makeResult(stake, 0, 0, false, roundNonce, { mode, pressure, burstPoint }), ...current].slice(0, 8),
      )
      playSound('explode')
    },
    [active, burstPoint, creditReturn, mode, multiplier, pressure, reducedMotion, roundNonce, stake],
  )

  const startRound = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'pump')) return
      const fairness = nextRoll('pump')
      const sampled = BURST_FLOOR[mode] + fairness.roll * (0.98 - BURST_FLOOR[mode])
      setStake(nextStake)
      setRoundNonce(fairness.nonce)
      setBurstPoint(sampled)
      setPressure(0.12)
      setMultiplier(1.08)
      setBurst(false)
      setCashoutFlash(false)
      setActive(true)
      playSound('spin')
    },
    [mode, placeStake],
  )

  const pump = useCallback(() => {
    if (!active) return
    const increment = nextRange('pump-step', 0.075, 0.14)
    const nextPressure = Math.min(1, pressure + increment)
    const nextMultiplier = 1 + nextPressure * MULTIPLIER_SCALE[mode]
    setPressure(nextPressure)
    setMultiplier(nextMultiplier)
    playSound('tick')
    if (nextPressure >= burstPoint) {
      setPressure(1)
      setMultiplier(0)
      setBurst(true)
      setActive(false)
      setResults((current) =>
        [
          makeResult(stake, 0, 0, false, roundNonce, { mode, pressure: nextPressure, burstPoint }),
          ...current,
        ].slice(0, 8),
      )
      playSound('explode')
    }
  }, [active, burstPoint, mode, pressure, roundNonce, stake])

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(pump, turboMode ? 420 : reducedMotion ? 700 : 1100)
    return () => window.clearInterval(timer)
  }, [active, pump, reducedMotion, turboMode])

  // Smoothly scale the glowing energy orb from 1.0 to 1.38 as pressure rises
  const clampedPressure = Math.min(1, Math.max(0, pressure))
  const orbScale = burst ? 1.44 : Number((1 + clampedPressure * 0.38).toFixed(3))
  const dashOffset = RING_CIRCUMFERENCE * (1 - clampedPressure)
  const auraColor = pressureAuraColor(clampedPressure, burst, cashoutFlash)

  const status = useMemo(
    () =>
      burst
        ? 'Containment ruptured! Start a new practice charge.'
        : cashoutFlash
          ? 'Energy stabilized. Practice credits secured.'
          : active
            ? 'Core pressure surging. Pump again or cash out before overload.'
            : 'Choose a mode, place a practice bet, then charge the plasma orb.',
    [active, burst, cashoutFlash],
  )

  return (
    <GameWorkspace
      game="pump"
      onPlay={startRound}
      activeRound={active}
      onCashOut={active ? () => settle(true) : undefined}
      supportsAuto={false}
      expectedMultiplier={active ? round2(multiplier) : round2(1 + 0.5 * MULTIPLIER_SCALE[mode])}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Difficulty</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['Easy', 'Medium', 'Hard', 'Expert'] as const).map((item) => (
              <button
                key={item}
                type="button"
                disabled={active}
                onClick={() => {
                  playSound('click')
                  setMode(item)
                }}
                className={`rounded-lg border py-2 text-xs font-extrabold transition ${
                  mode === item
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {/* Top Row: Live Status Pill + Recent Outcomes Pill Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`rounded-full border px-3.5 py-1 text-xs font-bold ${
              burst
                ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                : cashoutFlash
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            {status}
          </span>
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

        <div className="grid gap-4 lg:grid-cols-[1fr_250px]">
          <section className="rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_45%,var(--bg-stage-glow),transparent_68%),var(--bg-panel)] p-4">
            <div className="relative mx-auto flex aspect-square w-full max-w-[300px] items-center justify-center">
              {/* Radial plasma aura pulse */}
              <motion.div
                className="pointer-events-none absolute inset-4 rounded-full"
                style={{
                  background: `radial-gradient(circle, ${auraColor} 0%, rgba(15,23,42,0) 70%)`,
                }}
                animate={
                  reducedMotion
                    ? { scale: 1, opacity: 0.75 }
                    : {
                        scale: active ? [0.94, 1.06 + clampedPressure * 0.08, 0.94] : [0.98, 1.03, 0.98],
                        opacity: active ? [0.65, 1, 0.65] : [0.45, 0.65, 0.45],
                      }
                }
                transition={{ duration: active ? Math.max(0.45, 1.4 - clampedPressure * 0.85) : 2.6, repeat: Infinity }}
              />

              {/* Circular neon-cyan-to-crimson pressure SVG ring */}
              <svg
                viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
                className="h-full w-full overflow-visible"
                aria-label="Neon pressure ring"
              >
                <defs>
                  <linearGradient id="pump-pressure-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#22d3ee" />
                    <stop offset="48%" stopColor="#a855f7" />
                    <stop offset="80%" stopColor="#f43f5e" />
                    <stop offset="100%" stopColor="#ef4444" />
                  </linearGradient>
                </defs>

                <circle
                  cx={RING_CENTER}
                  cy={RING_CENTER}
                  r={136}
                  fill="#070b16"
                  fillOpacity={0.78}
                  stroke={burst ? '#ef4444' : '#22d3ee'}
                  strokeOpacity={burst ? 0.65 : 0.25}
                  strokeWidth={2}
                />

                <circle
                  cx={RING_CENTER}
                  cy={RING_CENTER}
                  r={129}
                  fill="none"
                  stroke="#38bdf8"
                  strokeOpacity={0.22}
                  strokeWidth={1.5}
                  strokeDasharray="4 8"
                />

                <circle
                  cx={RING_CENTER}
                  cy={RING_CENTER}
                  r={RING_RADIUS}
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth={11}
                />

                <circle
                  cx={RING_CENTER}
                  cy={RING_CENTER}
                  r={RING_RADIUS}
                  fill="none"
                  stroke={burst ? '#ef4444' : cashoutFlash ? '#00e701' : 'url(#pump-pressure-grad)'}
                  strokeWidth={11}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${RING_CENTER} ${RING_CENTER})`}
                  style={{
                    transition: 'stroke-dashoffset 260ms ease-out',
                    filter: burst
                      ? 'drop-shadow(0 0 14px rgba(239,68,68,0.9))'
                      : 'drop-shadow(0 0 12px rgba(34,211,238,0.7))',
                  }}
                />
              </svg>

              {/* Centered Pump Plasma Orb artwork */}
              <motion.div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                animate={{
                  scale: orbScale,
                  opacity: burst ? 0.35 : 1,
                  filter: burst
                    ? 'hue-rotate(110deg) saturate(2) brightness(1.2)'
                    : clampedPressure > 0.65
                      ? 'hue-rotate(48deg) saturate(1.45)'
                      : 'hue-rotate(0deg) saturate(1.1)',
                }}
                transition={{ type: 'spring', stiffness: 180, damping: 18 }}
              >
                <img
                  src="/assets/games/pump/pump-orb.webp"
                  alt="Glowing plasma pressure orb"
                  className="h-36 w-auto object-contain drop-shadow-[0_0_24px_rgba(168,85,247,0.6)]"
                  draggable={false}
                />
              </motion.div>

              {/* Live pressure pill */}
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-3.5 py-1 shadow-lg">
                <span
                  className={`text-xs font-black tabular-nums ${
                    burst ? 'text-[var(--accent-danger)]' : clampedPressure >= 0.7 ? 'text-[#ff8fa3]' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {burst ? 'OVERLOAD' : `${Math.round(clampedPressure * 100)}% PSI`}
                </span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Pressure</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--text-primary)]">{Math.round(clampedPressure * 100)}%</p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Current</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">{formatMultiplier(multiplier)}</p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Stake</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-gold)]">{formatCredits(stake)}</p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
            <OdometerDisplay value={multiplier || 1} target={Math.max(1.1, multiplier)} min={1} max={8} label="Pressure multiplier" />
            <button
              type="button"
              onClick={pump}
              disabled={!active}
              className="rounded-xl border border-[var(--accent-secondary)]/60 bg-[var(--accent-secondary)]/20 px-4 py-3 text-sm font-black text-[var(--text-primary)] transition hover:bg-[var(--accent-secondary)]/30 disabled:opacity-40"
            >
              Pump Orb
            </button>
            <button
              type="button"
              onClick={() => settle(true)}
              disabled={!active}
              className="stake-cta-primary rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Cash Out {active ? formatMultiplier(multiplier) : ''}
            </button>
          </aside>
        </div>
      </div>
    </GameWorkspace>
  )
}
