import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Flame, ShieldAlert, Zap } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { OdometerDisplay } from '../../engines/curve'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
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

const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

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
  coreStopA: string
  coreStopB: string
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
    coreStopA: '#86efac',
    coreStopB: '#047857',
    auraBg: 'radial-gradient(circle, rgba(0,231,1,0.28) 0%, rgba(0,231,1,0.06) 46%, transparent 72%)',
    badgeClass: 'border-emerald-400/60 bg-emerald-500/18 text-emerald-300 shadow-[0_0_12px_rgba(0,231,1,0.28)]',
    borderClass: 'border-emerald-400/35',
  },
  {
    id: 'pressurized',
    label: 'PRESSURIZED',
    min: 0.3,
    accentHex: '#fbbf24',
    coreStopA: '#fef08a',
    coreStopB: '#b45309',
    auraBg: 'radial-gradient(circle, rgba(251,191,36,0.34) 0%, rgba(251,191,36,0.08) 48%, transparent 74%)',
    badgeClass: 'border-amber-300/70 bg-amber-400/20 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.32)]',
    borderClass: 'border-amber-400/45',
  },
  {
    id: 'critical',
    label: 'CRITICAL',
    min: 0.58,
    accentHex: '#f97316',
    coreStopA: '#fed7aa',
    coreStopB: '#c2410c',
    auraBg: 'radial-gradient(circle, rgba(249,115,22,0.4) 0%, rgba(249,115,22,0.12) 50%, transparent 76%)',
    badgeClass: 'border-orange-400/80 bg-orange-500/25 text-orange-200 shadow-[0_0_16px_rgba(249,115,22,0.42)]',
    borderClass: 'border-orange-400/60',
  },
  {
    id: 'overdrive',
    label: 'OVERDRIVE',
    min: 0.8,
    accentHex: '#ef4444',
    coreStopA: '#fecaca',
    coreStopB: '#991b1b',
    auraBg: 'radial-gradient(circle, rgba(239,68,68,0.48) 0%, rgba(237,65,99,0.18) 52%, transparent 78%)',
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

const GAUGE_R = 128
const GAUGE_CIRC = 2 * Math.PI * GAUGE_R
const ARC_RATIO = 0.78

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
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [stake, setStake] = useState(0)
  const [dockStake, setDockStake] = useState(10)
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
        if (finalMult >= 10) {
          setCutIn({
            id: `pump-cutin-${Date.now()}`,
            title: `REACTOR SURGE ${formatMultiplier(finalMult)}`,
            subtitle: `OVERDRIVE EXTRACTION · +${formatCredits(payout)}`,
            badge: 'CRITICAL CASHOUT',
            mascotSrc: CUTIN_MASCOT_SRC,
            accentHex: '#f59e0b',
            secondaryHex: '#450a0a',
          })
        }
        if (finalMult >= getBigWinThreshold('pump')) {
          setBigWin({ amount: payout, multiplier: finalMult })
          playSound('bigwin')
          triggerHaptic('bigWin')
        } else {
          playSound('cashout')
          triggerHaptic('cashout')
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
      triggerHaptic('mineBoom')
    },
    [active, burstPoint, creditReturn, mode, multiplier, pressure, reducedMotion, roundNonce, stake],
  )

  const startRound = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'pump')) return
      setBigWin(null)
      setCutIn(null)
      setCollectedBadge(null)
      const fairness = nextRoll('pump')
      const boostedFloor = Math.min(0.95, oddsWinChance(BURST_FLOOR[mode], oddsMode))
      const sampled = boostedFloor + fairness.roll * Math.max(0.03, 0.99 - boostedFloor)
      setStake(nextStake)
      setDockStake(nextStake)
      setRoundNonce(fairness.nonce)
      setBurstPoint(sampled)
      setPressure(0.14)
      setMultiplier(oddsPayoutMultiplier(1 + 0.14 * MULTIPLIER_SCALE[mode] * 0.45, 0.96, oddsMode))
      setBurst(false)
      setCashoutFlash(false)
      setActive(true)
      playSound('spin')
      triggerHaptic('spinKick')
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
    playSound('tick', { step: Math.round(nextPressure * 10) })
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
      triggerHaptic('mineBoom')
      return
    }
    triggerHaptic(nextPressure >= 0.58 ? 'teasePulse' : 'tap')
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

  // Honest next-pump rupture probability estimate based on uniform burst range [boostedFloor, 0.99]
  const nextPumpRiskPct = useMemo(() => {
    const boostedFloor = Math.min(0.95, oddsWinChance(BURST_FLOOR[mode], oddsMode))
    const avgStep = 0.1125
    const nextExpected = Math.min(1, clampedPressure + avgStep)
    if (nextExpected < boostedFloor) return 0
    const remainingMin = Math.max(boostedFloor, clampedPressure)
    const remainingSpan = Math.max(0.03, 0.99 - remainingMin)
    const hazardOverlap = Math.max(0, Math.min(0.99, nextExpected) - remainingMin)
    return Math.min(99, Math.max(1, Math.round((hazardOverlap / remainingSpan) * 100)))
  }, [clampedPressure, mode, oddsMode])

  const arcTotal = GAUGE_CIRC * ARC_RATIO
  const arcFilled = arcTotal * Math.max(clampedPressure, active ? 0.04 : 0)
  const balloonRadius = burst ? 86 : 44 + clampedPressure * 46

  const status = useMemo(
    () =>
      burst
        ? 'Reactor balloon ruptured! Start a fresh round.'
        : collectedBadge
          ? `Collected ${formatMultiplier(collectedBadge.multiplier)} (+${formatCredits(collectedBadge.payout)})`
          : active
            ? 'Pressure climbing — Pump again or Collect before rupture.'
            : 'Choose difficulty and pressurize the neon reactor sphere.',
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
      stake={dockStake}
      onStakeChange={setDockStake}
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
                  triggerHaptic('tap')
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
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5 overflow-x-clip">
        {/* Top Status Pill + Next-Pump Risk Pill + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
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

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black tabular-nums ${
                nextPumpRiskPct >= 45
                  ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                  : nextPumpRiskPct >= 15
                    ? 'border-amber-400/60 bg-amber-500/18 text-amber-200'
                    : 'border-emerald-400/45 bg-emerald-500/14 text-emerald-300'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Next-Pump Risk: {active ? `${nextPumpRiskPct}%` : '0%'}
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

        <div className="grid gap-4 lg:grid-cols-[1fr_256px]">
          <section
            className={`relative overflow-hidden rounded-3xl border bg-[radial-gradient(ellipse_at_50%_40%,#111d2d_0%,#090e17_72%)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.58)] transition-colors duration-300 ${
              burst
                ? 'border-rose-500/70'
                : collectedBadge
                  ? 'border-[#00e701]/60'
                  : active
                    ? pressureZone.borderClass
                    : 'border-amber-400/25'
            }`}
          >
            {/* Escalating Pressure-Zone Heat Aura (Emerald -> Amber -> Orange -> Crimson) */}
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[380px] w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-2xl"
              style={{
                background: burst
                  ? 'radial-gradient(circle, rgba(237,65,99,0.52) 0%, rgba(237,65,99,0.14) 48%, transparent 72%)'
                  : collectedBadge
                    ? 'radial-gradient(circle, rgba(0,231,1,0.44) 0%, rgba(0,231,1,0.1) 48%, transparent 72%)'
                    : pressureZone.auraBg,
              }}
              animate={
                reducedMotion
                  ? { opacity: active || burst || collectedBadge ? 0.75 : 0.35, scale: 1 }
                  : active
                    ? {
                        opacity:
                          pressureZone.id === 'overdrive'
                            ? [0.68, 1, 0.7]
                            : pressureZone.id === 'critical'
                              ? [0.55, 0.92, 0.55]
                              : [0.45, 0.72, 0.45],
                        scale:
                          pressureZone.id === 'overdrive'
                            ? [0.95, 1.15, 0.98]
                            : pressureZone.id === 'critical'
                              ? [0.96, 1.09, 0.96]
                              : [0.96, 1.04, 0.96],
                      }
                    : { opacity: burst || collectedBadge ? 0.8 : 0.35, scale: 1 }
              }
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : {
                      duration:
                        pressureZone.id === 'overdrive'
                          ? 0.42
                          : pressureZone.id === 'critical'
                            ? 0.72
                            : 1.5,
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

            {/* Responsive Glowing Radial SVG Reactor Balloon & Pressure Gauge */}
            <motion.div
              animate={
                isOverdriveShake
                  ? {
                      x: [-3.5, 3.5, -2.5, 2.5, -1.5, 0],
                      y: [-1.8, 1.8, -1, 1, 0],
                      scale: [1, 1.022, 0.99, 1.016, 1],
                    }
                  : shouldMicroShake
                    ? {
                        x: [-1.8, 1.8, -1.2, 1.2, 0],
                        y: [0, -1, 1, 0],
                        scale: [1, 1.01, 1],
                      }
                    : { x: 0, y: 0, scale: 1 }
              }
              transition={
                shouldMicroShake
                  ? {
                      duration: isOverdriveShake ? 0.22 : 0.36,
                      repeat: Infinity,
                      ease: 'easeInOut',
                    }
                  : { duration: 0.15 }
              }
              className="relative z-10 mx-auto flex w-full max-w-[330px] items-center justify-center"
            >
              <svg
                viewBox="0 0 360 320"
                className="h-auto w-full select-none"
                role="img"
                aria-label={`Neon reactor pressure gauge at ${Math.round(clampedPressure * 100)} percent, ${formatMultiplier(multiplier)}`}
              >
                <defs>
                  <radialGradient id="pump-balloon-core" cx="38%" cy="32%" r="65%">
                    <stop offset="0%" stopColor={burst ? '#fecaca' : collectedBadge ? '#bbf7d0' : pressureZone.coreStopA} />
                    <stop offset="55%" stopColor={burst ? '#ef4444' : collectedBadge ? '#00e701' : pressureZone.accentHex} />
                    <stop offset="100%" stopColor={burst ? '#450a0a' : collectedBadge ? '#064e3b' : pressureZone.coreStopB} />
                  </radialGradient>
                  <linearGradient id="pump-arc-grad" x1="0%" y1="100%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#00e701" />
                    <stop offset="48%" stopColor="#fbbf24" />
                    <stop offset="82%" stopColor="#f97316" />
                    <stop offset="100%" stopColor="#ef4444" />
                  </linearGradient>
                </defs>

                {/* Outer brushed gold reactor bezel */}
                <circle cx="180" cy="160" r="144" fill="#070d16" fillOpacity="0.92" stroke="#fbbf24" strokeOpacity="0.28" strokeWidth="2.5" />

                {/* 28 precision PSI radial tick marks */}
                {Array.from({ length: 29 }, (_, idx) => {
                  const deg = 130 + (idx / 28) * 280
                  const rad = (deg * Math.PI) / 180
                  const isMajor = idx % 7 === 0
                  const r1 = isMajor ? 111 : 115
                  const r2 = 121
                  const lit = idx / 28 <= clampedPressure
                  return (
                    <line
                      key={idx}
                      x1={180 + Math.cos(rad) * r1}
                      y1={160 + Math.sin(rad) * r1}
                      x2={180 + Math.cos(rad) * r2}
                      y2={160 + Math.sin(rad) * r2}
                      stroke={lit ? (burst ? '#ef4444' : pressureZone.accentHex) : '#334155'}
                      strokeWidth={isMajor ? 2.4 : 1.3}
                      strokeLinecap="round"
                    />
                  )
                })}

                {/* Gauge background track */}
                <circle
                  cx="180"
                  cy="160"
                  r={GAUGE_R}
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${arcTotal} ${GAUGE_CIRC}`}
                  transform="rotate(130 180 160)"
                />

                {/* Glowing live PSI progress arc */}
                <circle
                  cx="180"
                  cy="160"
                  r={GAUGE_R}
                  fill="none"
                  stroke={burst ? '#ef4444' : collectedBadge ? '#00e701' : 'url(#pump-arc-grad)'}
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${arcFilled} ${GAUGE_CIRC}`}
                  transform="rotate(130 180 160)"
                  style={{ transition: 'stroke-dasharray 240ms ease-out' }}
                />

                {/* Reactor Nozzle Pedestal below balloon */}
                <path d="M164 252 L196 252 L204 274 L156 274 Z" fill="#1e293b" stroke="#fbbf24" strokeOpacity="0.45" strokeWidth="1.8" />
                <rect x="169" y="242" width="22" height="10" rx="3" fill="#334155" stroke="#94a3b8" strokeWidth="1.2" />

                {/* Expanding Neon Plasma Reactor Balloon OR Shattered Burst Shards */}
                {!burst ? (
                  <motion.g
                    animate={
                      active && !reducedMotion
                        ? {
                            scaleX: [1, 1 + clampedPressure * 0.04, 1 - clampedPressure * 0.03, 1],
                            scaleY: [1, 1 - clampedPressure * 0.03, 1 + clampedPressure * 0.04, 1],
                          }
                        : { scaleX: 1, scaleY: 1 }
                    }
                    transition={{ duration: Math.max(0.28, 0.9 - clampedPressure * 0.55), repeat: active ? Infinity : 0 }}
                    style={{ transformOrigin: '180px 160px' }}
                  >
                    <circle
                      cx="180"
                      cy="160"
                      r={balloonRadius + 10}
                      fill={collectedBadge ? 'rgba(0,231,1,0.18)' : `${pressureZone.accentHex}26`}
                    />
                    <circle
                      cx="180"
                      cy="160"
                      r={balloonRadius}
                      fill="url(#pump-balloon-core)"
                      stroke="#fef9c3"
                      strokeOpacity="0.65"
                      strokeWidth="2.4"
                      style={{ transition: 'r 220ms ease-out' }}
                    />
                    {/* Specular plasma reflection */}
                    <ellipse
                      cx={180 - balloonRadius * 0.3}
                      cy={160 - balloonRadius * 0.32}
                      rx={balloonRadius * 0.24}
                      ry={balloonRadius * 0.14}
                      transform={`rotate(-28 ${180 - balloonRadius * 0.3} ${160 - balloonRadius * 0.32})`}
                      fill="#ffffff"
                      opacity="0.45"
                    />
                  </motion.g>
                ) : (
                  <g>
                    <circle cx="180" cy="160" r="88" fill="rgba(239,68,68,0.2)" stroke="#f87171" strokeDasharray="8 6" strokeWidth="2.5" />
                    <path
                      d="M180 76 L192 126 L244 104 L214 150 L256 176 L206 184 L224 234 L180 198 L136 234 L154 184 L104 176 L146 150 L116 104 L168 126 Z"
                      fill="#ef4444"
                      fillOpacity="0.35"
                      stroke="#fca5a5"
                      strokeWidth="2"
                    />
                  </g>
                )}

                {/* Center Multiplier & PSI HUD inside balloon */}
                <text
                  x="180"
                  y="156"
                  textAnchor="middle"
                  fill={burst ? '#fecaca' : '#ffffff'}
                  fontSize="30"
                  fontWeight="900"
                  fontFamily="Inter, system-ui, sans-serif"
                >
                  {burst ? 'POP!' : formatMultiplier(multiplier)}
                </text>
                <text
                  x="180"
                  y="180"
                  textAnchor="middle"
                  fill={burst ? '#fda4af' : '#fef08a'}
                  fontSize="12"
                  fontWeight="800"
                  letterSpacing="0.1em"
                  fontFamily="Inter, system-ui, sans-serif"
                >
                  {Math.round(clampedPressure * 100)}% PSI · {pressureZone.label}
                </text>
              </svg>

              {/* Dramatic Pop Rupture Burst Badge */}
              <AnimatePresence>
                {burst && !active && (
                  <motion.div
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.65, y: 10 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: [1.1, 0.96, 1], y: 0 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={{ duration: reducedMotion ? 0 : 0.32 }}
                    className="pointer-events-none absolute bottom-1 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-2xl border-2 border-rose-400 bg-[#240912]/95 px-4 py-2 text-center shadow-[0_0_32px_rgba(237,65,99,0.65)] backdrop-blur-sm"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                    <div className="text-left">
                      <p className="whitespace-nowrap text-xs font-black uppercase tracking-wider text-rose-300">
                        OVERDRIVE RUPTURE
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
                    className="pointer-events-none absolute bottom-1 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-2xl border-2 border-[#00e701] bg-[#071d12]/95 px-5 py-2 text-center shadow-[0_0_32px_rgba(0,231,1,0.58)] backdrop-blur-sm"
                  >
                    <Zap className="h-4 w-4 shrink-0 text-amber-300" />
                    <span className="whitespace-nowrap text-sm font-black text-[#00e701] tabular-nums">
                      CASHED {formatMultiplier(collectedBadge.multiplier)} · +{formatCredits(collectedBadge.payout)}
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

            <div className="relative z-10 mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-white/10 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Pressure</p>
                <p
                  className="mt-0.5 text-base font-black tabular-nums"
                  style={{ color: active ? pressureZone.accentHex : 'var(--text-primary)' }}
                >
                  {Math.round(clampedPressure * 100)}%
                </p>
              </div>
              <div className="rounded-xl border border-[#00e701]/25 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Current</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">
                  {formatMultiplier(multiplier)}
                </p>
              </div>
              <div className="rounded-xl border border-amber-400/25 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Next Risk</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-amber-300">
                  {active ? `${nextPumpRiskPct}%` : '—'}
                </p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-3xl border border-amber-400/25 bg-[var(--bg-panel)] p-4">
            <OdometerDisplay
              value={multiplier || 1}
              target={Math.max(1.1, multiplier)}
              min={1}
              max={10}
              label="Reactor multiplier"
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={pump}
              disabled={!active}
              className="rounded-xl border border-[var(--accent-gold)]/65 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-40"
            >
              Pump Reactor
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
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5 text-center text-xs text-[var(--text-muted)]">
              Stake <span className="font-bold text-[var(--accent-gold)] tabular-nums">{formatCredits(stake)}</span>
            </div>
          </aside>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Difficulty + Pump / Collect CTA */}
      <div
        data-mobile-thumb-bar="pump-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={pump}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--accent-gold)]/65 bg-[var(--accent-gold)]/15 px-3.5 py-2 text-xs font-black uppercase tracking-wider text-[var(--accent-gold)] active:scale-[0.97]"
            >
              <Flame className="h-3.5 w-3.5 shrink-0" />
              <span>Pump</span>
            </button>
            <button
              type="button"
              onClick={() => settle(true)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-3.5 py-2 text-xs font-black uppercase tracking-wider text-[#041407] shadow-[0_0_24px_rgba(0,231,1,0.38)] active:scale-[0.98]"
            >
              <span className="truncate">Collect {formatMultiplier(multiplier)}</span>
              <span className="shrink-0 rounded-lg bg-black/20 px-2 py-0.5 tabular-nums">
                {formatCredits(round2(stake * multiplier))}
              </span>
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1">
              {(['Easy', 'Medium', 'Hard', 'Expert'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setMode(item)
                  }}
                  className={`min-h-[34px] rounded-xl border px-1.5 py-1 text-[10px] font-black transition active:scale-[0.97] ${
                    mode === item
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
              onClick={() => startRound(readDockStake(dockStake))}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Zap className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Pressurize {mode} · {formatCredits(dockStake)}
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
        gameSlug="pump"
        gameTitle="Pump"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
