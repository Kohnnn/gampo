import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Flame, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { OdometerDisplay, PixiPressureGauge } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
  oddsWinChance,
} from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-pump') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

type PumpMode = 'Easy' | 'Medium' | 'Hard' | 'Expert'
type PressureZoneId = 'safe' | 'pressurized' | 'critical' | 'overdrive'

interface PressureZoneMeta {
  id: PressureZoneId
  label: string
  min: number
  accentHex: string
  auraBg: string
  badgeClass: string
  borderClass: string
}

const PRESSURE_ZONES: readonly PressureZoneMeta[] = [
  {
    id: 'safe',
    label: 'SAFE',
    min: 0,
    accentHex: '#00e701',
    auraBg: 'radial-gradient(circle, rgba(0,231,1,0.28) 0%, rgba(0,231,1,0.06) 46%, transparent 72%)',
    badgeClass: 'border-emerald-400/60 bg-emerald-500/18 text-emerald-300 shadow-[0_0_12px_rgba(0,231,1,0.28)]',
    borderClass: 'border-emerald-400/35',
  },
  {
    id: 'pressurized',
    label: 'PRESSURIZED',
    min: 0.3,
    accentHex: '#fbbf24',
    auraBg: 'radial-gradient(circle, rgba(251,191,36,0.32) 0%, rgba(251,191,36,0.08) 48%, transparent 74%)',
    badgeClass: 'border-amber-300/70 bg-amber-400/20 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.32)]',
    borderClass: 'border-amber-400/45',
  },
  {
    id: 'critical',
    label: 'CRITICAL',
    min: 0.58,
    accentHex: '#f97316',
    auraBg: 'radial-gradient(circle, rgba(249,115,22,0.38) 0%, rgba(249,115,22,0.12) 50%, transparent 76%)',
    badgeClass: 'border-orange-400/80 bg-orange-500/25 text-orange-200 shadow-[0_0_16px_rgba(249,115,22,0.42)]',
    borderClass: 'border-orange-400/60',
  },
  {
    id: 'overdrive',
    label: 'OVERDRIVE',
    min: 0.8,
    accentHex: '#ef4444',
    auraBg: 'radial-gradient(circle, rgba(239,68,68,0.46) 0%, rgba(237,65,99,0.18) 52%, transparent 78%)',
    badgeClass: 'border-rose-400 bg-rose-500/30 text-rose-100 shadow-[0_0_20px_rgba(239,68,68,0.55)]',
    borderClass: 'border-rose-500/75',
  },
]

function resolvePressureZone(p: number): PressureZoneMeta {
  if (p >= 0.8) return PRESSURE_ZONES[3]
  if (p >= 0.58) return PRESSURE_ZONES[2]
  if (p >= 0.3) return PRESSURE_ZONES[1]
  return PRESSURE_ZONES[0]
}

const BURST_FLOOR: Record<PumpMode, number> = { Easy: 0.86, Medium: 0.74, Hard: 0.62, Expert: 0.5 }
const MULTIPLIER_SCALE: Record<PumpMode, number> = { Easy: 4.4, Medium: 5.5, Hard: 7.2, Expert: 9.5 }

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

export function PumpGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96, oddsMode)

  const [mode, setMode] = useState<PumpMode>('Medium')
  const [pressure, setPressure] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [active, setActive] = useState(false)
  const [burst, setBurst] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [collectedBadge, setCollectedBadge] = useState<{ payout: number; multiplier: number } | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [burstPoint, setBurstPoint] = useState(0.8)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const settle = useCallback(
    (cashOut: boolean) => {
      if (!active || stake <= 0) return
      if (cashOut) {
        const finalMult = round2(multiplier)
        const payout = round2(stake * finalMult)
        creditReturn(payout, 'pump', { mode, pressure: round2(pressure), multiplier: finalMult })
        setResults((current) =>
          [makeResult(stake, payout, finalMult, true, roundNonce, { mode, pressure }), ...current].slice(0, 8),
        )
        setCashoutFlash(true)
        setCollectedBadge({ payout, multiplier: finalMult })
        if (finalMult >= getBigWinThreshold('pump')) {
          setBigWin({ amount: payout, multiplier: finalMult })
          playSound('bigwin')
        } else {
          playSound('cashout')
        }
        setActive(false)
        window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 900)
        return
      }
      setBurst(true)
      setActive(false)
      setCollectedBadge(null)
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
      setBigWin(null)
      setCollectedBadge(null)
      const fairness = nextRoll('pump')
      const boostedFloor = Math.min(0.95, oddsWinChance(BURST_FLOOR[mode], oddsMode))
      const sampled = boostedFloor + fairness.roll * Math.max(0.03, 0.99 - boostedFloor)
      setStake(nextStake)
      setRoundNonce(fairness.nonce)
      setBurstPoint(sampled)
      setPressure(0.14)
      setMultiplier(oddsPayoutMultiplier(1 + 0.14 * MULTIPLIER_SCALE[mode] * 0.45, 0.96, oddsMode))
      setBurst(false)
      setCashoutFlash(false)
      setActive(true)
      playSound('spin')
    },
    [mode, oddsMode, placeStake],
  )

  const pump = useCallback(() => {
    if (!active) return
    const increment = nextRange('pump-step', 0.08, 0.145)
    const nextPressure = Math.min(1, pressure + increment)
    const nextMultiplier = oddsPayoutMultiplier(
      1 + Math.pow(nextPressure, 1.35) * MULTIPLIER_SCALE[mode],
      0.96,
      oddsMode,
    )
    setPressure(nextPressure)
    setMultiplier(nextMultiplier)
    playSound('tick')
    if (nextPressure >= burstPoint) {
      setPressure(1)
      setMultiplier(0)
      setBurst(true)
      setActive(false)
      setCollectedBadge(null)
      setResults((current) =>
        [
          makeResult(stake, 0, 0, false, roundNonce, { mode, pressure: nextPressure, burstPoint }),
          ...current,
        ].slice(0, 8),
      )
      playSound('explode')
    }
  }, [active, burstPoint, mode, oddsMode, pressure, roundNonce, stake])

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(pump, turboMode ? 480 : reducedMotion ? 850 : 1250)
    return () => window.clearInterval(timer)
  }, [active, pump, reducedMotion, turboMode])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (active) {
      settle(true)
      return
    }
    startRound(readDockStake(stake || 10))
  }, true)

  const clampedPressure = Math.min(1, Math.max(0, pressure))
  const pressureZone = useMemo(() => resolvePressureZone(clampedPressure), [clampedPressure])
  const shouldMicroShake = active && !burst && !reducedMotion && clampedPressure >= 0.58
  const isOverdriveShake = shouldMicroShake && clampedPressure >= 0.8

  const status = useMemo(
    () =>
      burst
        ? 'Balloon popped! Start a fresh round.'
        : collectedBadge
          ? `Collected ${formatMultiplier(collectedBadge.multiplier)} (+${formatCredits(collectedBadge.payout)})`
          : active
            ? 'Pressure climbing — Pump again or Collect before rupture.'
            : 'Choose difficulty and inflate the pressure sphere.',
    [active, burst, collectedBadge],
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
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {/* Top Status Pill + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-bold ${
              burst
                ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                : collectedBadge
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            {burst && <Flame className="h-3.5 w-3.5" />}
            {collectedBadge && <CheckCircle2 className="h-3.5 w-3.5" />}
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
          <section
            className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-panel)] p-4 transition-colors duration-300 ${
              burst
                ? 'border-rose-500/70'
                : collectedBadge
                  ? 'border-[#00e701]/60'
                  : active
                    ? pressureZone.borderClass
                    : 'border-[var(--border)]'
            }`}
          >
            {/* Escalating Pressure-Zone Radial Aura (SAFE -> PRESSURIZED -> CRITICAL -> OVERDRIVE) */}
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[380px] w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl"
              style={{
                background: burst
                  ? 'radial-gradient(circle, rgba(237,65,99,0.5) 0%, rgba(237,65,99,0.12) 48%, transparent 72%)'
                  : collectedBadge
                    ? 'radial-gradient(circle, rgba(0,231,1,0.42) 0%, rgba(0,231,1,0.1) 48%, transparent 72%)'
                    : pressureZone.auraBg,
              }}
              animate={
                reducedMotion
                  ? { opacity: active || burst || collectedBadge ? 0.75 : 0.35, scale: 1 }
                  : active
                    ? {
                        opacity:
                          pressureZone.id === 'overdrive'
                            ? [0.65, 1, 0.7]
                            : pressureZone.id === 'critical'
                              ? [0.55, 0.9, 0.55]
                              : [0.45, 0.7, 0.45],
                        scale:
                          pressureZone.id === 'overdrive'
                            ? [0.95, 1.14, 0.98]
                            : pressureZone.id === 'critical'
                              ? [0.96, 1.08, 0.96]
                              : [0.96, 1.03, 0.96],
                      }
                    : { opacity: burst || collectedBadge ? 0.8 : 0.35, scale: 1 }
              }
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : {
                      duration:
                        pressureZone.id === 'overdrive'
                          ? 0.45
                          : pressureZone.id === 'critical'
                            ? 0.75
                            : 1.6,
                      repeat: active ? Infinity : 0,
                      ease: 'easeInOut',
                    }
              }
            />

            {/* 4-Stage Pressure-Zone Telemetry Strip */}
            <div className="relative z-10 mb-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {PRESSURE_ZONES.map((zone) => {
                const isZoneActive = (active || burst) && pressureZone.id === zone.id
                const isZonePassed = (active || burst) && clampedPressure >= zone.min
                return (
                  <div
                    key={zone.id}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] font-black tracking-wider uppercase transition ${
                      isZoneActive
                        ? zone.badgeClass
                        : isZonePassed
                          ? 'border-white/15 bg-white/[0.06] text-slate-200'
                          : 'border-white/[0.06] bg-black/25 text-slate-500'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: isZonePassed ? zone.accentHex : 'rgba(148,163,184,0.35)',
                      }}
                    />
                    <span className="truncate">{zone.label}</span>
                  </div>
                )
              })}
            </div>

            {/* Pressure Sphere Stage with Peak-Pressure Micro Pulse Shake */}
            <motion.div
              animate={
                isOverdriveShake
                  ? {
                      x: [-3, 3, -2.5, 2.5, -1.5, 0],
                      y: [-1.5, 1.5, -1, 1, 0],
                      scale: [1, 1.018, 0.992, 1.014, 1],
                    }
                  : shouldMicroShake
                    ? {
                        x: [-1.5, 1.5, -1, 1, 0],
                        y: [0, -1, 1, 0],
                        scale: [1, 1.008, 1],
                      }
                    : { x: 0, y: 0, scale: 1 }
              }
              transition={
                shouldMicroShake
                  ? {
                      duration: isOverdriveShake ? 0.24 : 0.38,
                      repeat: Infinity,
                      ease: 'easeInOut',
                    }
                  : { duration: 0.15 }
              }
              className="relative z-10 flex items-center justify-center"
            >
              <PixiPressureGauge
                pressure={clampedPressure}
                multiplier={multiplier}
                active={active}
                mode="Pump"
                burst={burst}
                cashoutFlash={cashoutFlash}
                reducedMotion={reducedMotion}
                size={316}
              />

              {/* Dramatic Pop Rupture Burst Badge */}
              <AnimatePresence>
                {burst && !active && (
                  <motion.div
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.65, y: 10 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: [1.1, 0.96, 1], y: 0 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={{ duration: reducedMotion ? 0 : 0.32 }}
                    className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-2xl border-2 border-rose-400 bg-[#240912]/95 px-4 py-2 text-center shadow-[0_0_32px_rgba(237,65,99,0.65)] backdrop-blur-sm"
                  >
                    {!reducedMotion && (
                      <motion.span
                        aria-hidden="true"
                        initial={{ opacity: 0.85, scale: 0.85 }}
                        animate={{ opacity: 0, scale: 1.45 }}
                        transition={{ duration: 0.65, ease: 'easeOut' }}
                        className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-rose-300"
                      />
                    )}
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                    <div className="text-left">
                      <p className="text-xs font-black uppercase tracking-wider text-rose-300">
                        POPPED · OVERDRIVE RUPTURE
                      </p>
                      <p className="text-[11px] font-bold text-rose-100/80 tabular-nums">
                        Burst at {Math.round(burstPoint * 100)}% PSI
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Dramatic Glowing Cashout Burst Badge */}
              <AnimatePresence>
                {collectedBadge && !active && (
                  <motion.div
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.72, y: 10 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: [1.08, 0.98, 1], y: 0 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={{ duration: reducedMotion ? 0 : 0.3 }}
                    className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-2xl border-2 border-[#00e701] bg-[#071d12]/95 px-5 py-2 text-center shadow-[0_0_32px_rgba(0,231,1,0.58)] backdrop-blur-sm"
                  >
                    {!reducedMotion && (
                      <motion.span
                        aria-hidden="true"
                        initial={{ opacity: 0.9, scale: 0.85 }}
                        animate={{ opacity: 0, scale: 1.45 }}
                        transition={{ duration: 0.7, ease: 'easeOut' }}
                        className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-amber-300"
                      />
                    )}
                    <Zap className="h-4 w-4 shrink-0 text-amber-300" />
                    <span className="whitespace-nowrap text-sm font-black text-[#00e701] tabular-nums">
                      CASHED {formatMultiplier(collectedBadge.multiplier)} · +{formatCredits(collectedBadge.payout)}
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

            <div className="relative z-10 mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Pressure</p>
                <p
                  className="mt-0.5 text-base font-black tabular-nums"
                  style={{ color: active ? pressureZone.accentHex : 'var(--text-primary)' }}
                >
                  {Math.round(clampedPressure * 100)}%
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Current</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">
                  {formatMultiplier(multiplier)}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
                <p className="text-[var(--text-muted)]">Stake</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-gold)]">
                  {formatCredits(stake)}
                </p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
            <OdometerDisplay
              value={multiplier || 1}
              target={Math.max(1.1, multiplier)}
              min={1}
              max={10}
              label="Pressure multiplier"
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={pump}
              disabled={!active}
              className="rounded-xl border border-[var(--accent-gold)]/65 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-40"
            >
              Pump Sphere
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => settle(true)}
              disabled={!active}
              className="stake-cta-primary rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Collect {active ? formatMultiplier(multiplier) : ''}
            </motion.button>
          </aside>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="pump"
        gameTitle="Pump"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
