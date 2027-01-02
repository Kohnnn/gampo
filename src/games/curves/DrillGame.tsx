import { useCallback, useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { OdometerDisplay, PixiRunnerCanvas } from '../../engines/curve'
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
  const el = document.getElementById('stake-drill') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function makeResult(
  stake: number,
  payout: number,
  multiplier: number,
  won: boolean,
  nonce?: number,
  meta?: Record<string, unknown>,
): BetResult {
  return {
    id: `drill-${Date.now()}-${nonce ?? 0}`,
    game: 'drill',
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

function getStratum(progress: number): { name: string; accent: string } {
  if (progress >= 0.8) return { name: 'Molten Core', accent: 'text-orange-300 border-orange-400/40 bg-orange-500/15' }
  if (progress >= 0.58) return { name: 'Magma Mantle', accent: 'text-amber-200 border-amber-400/40 bg-amber-500/15' }
  if (progress >= 0.34) return { name: 'Obsidian Seam', accent: 'text-yellow-200 border-yellow-400/35 bg-yellow-500/10' }
  if (progress >= 0.14) return { name: 'Basalt Crust', accent: 'text-amber-300/90 border-amber-300/25 bg-amber-400/10' }
  return { name: 'Surface Collar', accent: 'text-slate-300 border-white/15 bg-black/30' }
}

const GAUGE_SIZE = 296
const GAUGE_CENTER = GAUGE_SIZE / 2
const GAUGE_RADIUS = 116
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS
const ARC_SPAN = 0.78 // 280-degree subterranean depth gauge arc

export function DrillGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(96, oddsMode)
  const [depthTarget, setDepthTarget] = useState(700)
  const [depth, setDepth] = useState(0)
  const [pressure, setPressure] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [active, setActive] = useState(false)
  const [burst, setBurst] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [stake, setStake] = useState(0)
  const [roundNonce, setRoundNonce] = useState<number>()
  const [collapseDepth, setCollapseDepth] = useState(900)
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
        const payout = round2(stake * multiplier)
        creditReturn(payout, 'drill', {
          depth: Math.round(depth),
          targetDepth: depthTarget,
          multiplier: round2(multiplier),
        })
        setResults((current) =>
          [
            makeResult(stake, payout, multiplier, true, roundNonce, {
              depth: Math.round(depth),
              targetDepth: depthTarget,
            }),
            ...current,
          ].slice(0, 8),
        )
        setCashoutFlash(true)
        setActive(false)
        if (multiplier >= getBigWinThreshold('drill')) {
          setBigWin({ amount: payout, multiplier: round2(multiplier) })
          playSound('bigwin')
        } else {
          playSound('cashout')
        }
        window.setTimeout(() => setCashoutFlash(false), reducedMotion ? 0 : 600)
        return
      }
      setBurst(true)
      setActive(false)
      setResults((current) =>
        [
          makeResult(stake, 0, 0, false, roundNonce, { depth: Math.round(depth), collapseDepth }),
          ...current,
        ].slice(0, 8),
      )
      playSound('explode')
    },
    [active, collapseDepth, creditReturn, depth, depthTarget, multiplier, reducedMotion, roundNonce, stake],
  )

  const startRound = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'drill')) return
      setBigWin(null)
      const fairness = nextRoll('drill')
      const targetBias = Math.min(0.18, (depthTarget - 100) / 7000)
      const baseFloor = Math.min(0.92, oddsWinChance(0.76, oddsMode))
      const sampledCollapse = Math.min(
        depthTarget,
        Math.max(170, depthTarget * (baseFloor + fairness.roll * 0.28) - targetBias * depthTarget),
      )
      setStake(nextStake)
      setRoundNonce(fairness.nonce)
      setCollapseDepth(sampledCollapse)
      setDepth(0)
      setPressure(0.04)
      setMultiplier(oddsPayoutMultiplier(1.02, 0.96, oddsMode))
      setBurst(false)
      setCashoutFlash(false)
      setActive(true)
      playSound('spin')
    },
    [depthTarget, oddsMode, placeStake],
  )

  const drill = useCallback(() => {
    if (!active) return
    const step = nextRange('drill-step', 28, 56)
    const nextDepth = Math.min(depthTarget, depth + step)
    const nextPressure = Math.min(1, nextDepth / Math.max(1, collapseDepth))
    const nextMultiplier = oddsPayoutMultiplier(
      1 + (nextDepth / Math.max(100, depthTarget)) * 5.8,
      0.96,
      oddsMode,
    )
    setDepth(nextDepth)
    setPressure(nextPressure)
    setMultiplier(nextMultiplier)
    playSound('tick')
    if (nextDepth >= collapseDepth) {
      setDepth(collapseDepth)
      setPressure(1)
      setMultiplier(0)
      setBurst(true)
      setActive(false)
      setResults((current) =>
        [makeResult(stake, 0, 0, false, roundNonce, { depth: nextDepth, collapseDepth }), ...current].slice(0, 8),
      )
      playSound('explode')
    }
  }, [active, collapseDepth, depth, depthTarget, oddsMode, roundNonce, stake])

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(drill, turboMode ? 420 : reducedMotion ? 700 : 1100)
    return () => window.clearInterval(timer)
  }, [active, drill, reducedMotion, turboMode])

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

  const depthProgress = Math.min(1, Math.max(0, depth / Math.max(1, depthTarget)))
  const stratum = useMemo(() => getStratum(depthProgress), [depthProgress])
  const arcTrackLen = GAUGE_CIRCUMFERENCE * ARC_SPAN
  const arcFilledLen = arcTrackLen * Math.max(depthProgress, active ? 0.03 : 0)
  const moltenIntensity = Math.min(1, 0.25 + depthProgress * 0.75)

  const status = useMemo(
    () =>
      burst
        ? 'Cave-in detected! Start a new practice expedition.'
        : cashoutFlash
          ? 'Core extraction complete. Practice credits returned safely.'
          : active
            ? 'Auger boring deeper. Extract before the subterranean collapse point.'
            : 'Select a depth target, place a practice bet, and bore into the strata.',
    [active, burst, cashoutFlash],
  )

  return (
    <GameWorkspace
      game="drill"
      onPlay={startRound}
      activeRound={active}
      onCashOut={active ? () => settle(true) : undefined}
      supportsAuto={false}
      expectedMultiplier={active ? round2(multiplier) : 3.9}
      results={results}
      betDockChildren={
        <div className="space-y-2.5">
          <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            Target Depth <span className="font-black text-[var(--accent-gold)] tabular-nums">{depthTarget}m</span>
            <input
              aria-label="Target depth"
              type="range"
              min={250}
              max={1500}
              step={50}
              value={depthTarget}
              onChange={(event) => setDepthTarget(Number(event.target.value))}
              disabled={active}
              className="mt-2 w-full accent-[var(--accent-gold)]"
            />
          </label>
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`rounded-full border px-3 py-1 text-xs font-bold ${stratum.accent}`}>
              {stratum.name}
            </span>
            <span className="text-xs font-semibold text-[var(--text-secondary)]">{status}</span>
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

        <div className="grid gap-4 lg:grid-cols-[1fr_250px]">
          <section className="rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_45%,rgba(245,158,11,0.12),transparent_68%),var(--bg-panel)] p-4">

          {/* Live Subterranean Rock Strata & Shattering Debris Canvas */}
          <div className="mb-3 overflow-hidden rounded-xl border border-amber-400/25 bg-[#120d0c]">
            <PixiRunnerCanvas
              variant="drill"
              running={active}
              distance={depth * 0.2}
              multiplier={multiplier}
              crashed={burst}
              reducedMotion={reducedMotion}
              height={165}
            />
          </div>

          <div className="relative mx-auto flex aspect-square w-full max-w-[260px] items-center justify-center">
            {/* Glowing molten core backdrop */}
            <div
              className="pointer-events-none absolute inset-6 rounded-full transition-all duration-300"
              style={{
                background: burst
                  ? 'radial-gradient(circle, rgba(239,68,68,0.45) 0%, rgba(127,29,29,0.2) 52%, transparent 72%)'
                  : cashoutFlash
                    ? 'radial-gradient(circle, rgba(52,211,153,0.4) 0%, rgba(16,185,129,0.15) 55%, transparent 74%)'
                    : `radial-gradient(circle, rgba(251,146,60,${0.16 + moltenIntensity * 0.28}) 0%, rgba(180,83,9,${0.08 + moltenIntensity * 0.14}) 50%, transparent 72%)`,
              }}
            />

            {/* Circular brass-and-amber subterranean depth gauge SVG ring */}
            <svg
              viewBox={`0 0 ${GAUGE_SIZE} ${GAUGE_SIZE}`}
              className="h-full w-full overflow-visible"
              aria-label="Subterranean depth gauge"
            >
              <defs>
                <linearGradient id="drill-brass-ring" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fde68a" />
                  <stop offset="45%" stopColor="#d97706" />
                  <stop offset="100%" stopColor="#78350f" />
                </linearGradient>
                <linearGradient id="drill-molten-arc" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#fbbf24" />
                  <stop offset="55%" stopColor="#f97316" />
                  <stop offset="100%" stopColor={burst ? '#ef4444' : '#fb923c'} />
                </linearGradient>
              </defs>

              {/* Outer brushed brass bezel */}
              <circle
                cx={GAUGE_CENTER}
                cy={GAUGE_CENTER}
                r={138}
                fill="#0b0f17"
                fillOpacity={0.85}
                stroke="url(#drill-brass-ring)"
                strokeWidth={3}
              />

              {/* Rotating mechanical reticle ring */}
              <motion.g
                style={{ transformOrigin: `${GAUGE_CENTER}px ${GAUGE_CENTER}px` }}
                animate={
                  active && !reducedMotion
                    ? { rotate: [0, 360] }
                    : { rotate: 0 }
                }
                transition={
                  active && !reducedMotion
                    ? { duration: Math.max(2.4, 7 - pressure * 4.2), repeat: Infinity, ease: 'linear' }
                    : { duration: 0.4 }
                }
              >
                <circle
                  cx={GAUGE_CENTER}
                  cy={GAUGE_CENTER}
                  r={129}
                  fill="none"
                  stroke="#d97706"
                  strokeOpacity={0.42}
                  strokeWidth={2}
                  strokeDasharray="6 10"
                />
              </motion.g>

              {/* Depth tick marks around the 280-degree sweep */}
              {Array.from({ length: 21 }, (_, idx) => {
                const angleDeg = 130 + (idx / 20) * 280
                const rad = (angleDeg * Math.PI) / 180
                const inner = idx % 5 === 0 ? 96 : 101
                const outer = 106
                return (
                  <line
                    key={idx}
                    x1={GAUGE_CENTER + Math.cos(rad) * inner}
                    y1={GAUGE_CENTER + Math.sin(rad) * inner}
                    x2={GAUGE_CENTER + Math.cos(rad) * outer}
                    y2={GAUGE_CENTER + Math.sin(rad) * outer}
                    stroke={idx / 20 <= depthProgress ? '#fbbf24' : '#475569'}
                    strokeWidth={idx % 5 === 0 ? 2 : 1}
                    strokeLinecap="round"
                  />
                )
              })}

              {/* Background gauge track */}
              <circle
                cx={GAUGE_CENTER}
                cy={GAUGE_CENTER}
                r={GAUGE_RADIUS}
                fill="none"
                stroke="#1e293b"
                strokeWidth={12}
                strokeLinecap="round"
                strokeDasharray={`${arcTrackLen} ${GAUGE_CIRCUMFERENCE}`}
                transform={`rotate(130 ${GAUGE_CENTER} ${GAUGE_CENTER})`}
              />

              {/* Live subterranean depth progress arc */}
              <circle
                cx={GAUGE_CENTER}
                cy={GAUGE_CENTER}
                r={GAUGE_RADIUS}
                fill="none"
                stroke={burst ? '#ef4444' : cashoutFlash ? '#34d399' : 'url(#drill-molten-arc)'}
                strokeWidth={12}
                strokeLinecap="round"
                strokeDasharray={`${arcFilledLen} ${GAUGE_CIRCUMFERENCE}`}
                transform={`rotate(130 ${GAUGE_CENTER} ${GAUGE_CENTER})`}
                style={{
                  transition: 'stroke-dasharray 280ms ease-out',
                  filter: burst
                    ? 'drop-shadow(0 0 10px rgba(239,68,68,0.85))'
                    : 'drop-shadow(0 0 10px rgba(245,158,11,0.7))',
                }}
              />
            </svg>

            {/* Centered bespoke Drill Auger artwork with smooth rotation & vibration */}
            <motion.div
              className="pointer-events-none absolute inset-0 flex items-center justify-center pb-3"
              animate={
                active && !reducedMotion
                  ? {
                      y: [0, 3.5, -1.5, 4, 0],
                      x: [0, -1.5, 1.5, -1, 0],
                      rotate: [-3, 3, -2.5, 2.5, -3],
                    }
                  : burst && !reducedMotion
                    ? { x: [-5, 5, -4, 4, 0], rotate: [-8, 8, -4, 0] }
                    : { y: 0, x: 0, rotate: 0 }
              }
              transition={
                active && !reducedMotion
                  ? { duration: Math.max(0.18, 0.45 - pressure * 0.24), repeat: Infinity, ease: 'easeInOut' }
                  : { duration: 0.35 }
              }
            >
              <img
                src="/assets/games/drill/drill-bit.webp"
                alt="Subterranean diamond drill auger"
                className="h-44 w-auto object-contain drop-shadow-[0_0_24px_rgba(245,158,11,0.55)]"
                draggable={false}
              />
            </motion.div>

            {/* Bottom arc depth readout badge */}
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-amber-300/35 bg-obsidian-950/90 px-3.5 py-1 text-center shadow-lg">
              <span className="text-xs font-black tabular-nums text-amber-200">{Math.round(depth)}m</span>
              <span className="mx-1 text-[10px] text-slate-500">/</span>
              <span className="text-[11px] font-semibold tabular-nums text-slate-400">{depthTarget}m</span>
            </div>
          </div>

          {/* Strata depth bar */}
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>0m surface</span>
              <span className="font-semibold text-amber-200">{Math.round(depthProgress * 100)}% bore progress</span>
              <span>{depthTarget}m target</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-obsidian-950/90 ring-1 ring-amber-400/20">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  burst
                    ? 'bg-gradient-to-r from-orange-500 to-rose-500'
                    : 'bg-gradient-to-r from-amber-500 via-orange-400 to-yellow-200'
                }`}
                style={{ width: `${Math.round(depthProgress * 100)}%` }}
              />
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
              <p className="text-[var(--text-muted)]">Depth</p>
              <p className="mt-0.5 text-base font-black tabular-nums text-[var(--text-primary)]">{Math.round(depth)}m</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
              <p className="text-[var(--text-muted)]">Current</p>
              <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-gold)]">{formatMultiplier(multiplier)}</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
              <p className="text-[var(--text-muted)]">Stake</p>
              <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">{formatCredits(stake)}</p>
            </div>
          </div>
        </section>

        <aside className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4">
          <OdometerDisplay value={multiplier || 1} target={Math.max(1.1, multiplier)} min={1} max={7} label="Depth multiplier" />
          <button
            type="button"
            onClick={drill}
            disabled={!active}
            className="rounded-xl border border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-40"
          >
            Drill Deeper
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

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="drill"
        gameTitle="Drill"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
