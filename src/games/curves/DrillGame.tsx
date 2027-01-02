import { useCallback, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, Gem, Layers, Zap } from 'lucide-react'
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

interface StratumLayer {
  id: string
  name: string
  min: number
  fillA: string
  fillB: string
  accentHex: string
  badgeCls: string
}

const STRATA_LAYERS: readonly StratumLayer[] = [
  {
    id: 'crust',
    name: 'Crust',
    min: 0,
    fillA: '#292524',
    fillB: '#1c1917',
    accentHex: '#fbbf24',
    badgeCls: 'text-amber-200 border-amber-400/35 bg-amber-500/15',
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    min: 0.25,
    fillA: '#1e1b4b',
    fillB: '#0f172a',
    accentHex: '#a78bfa',
    badgeCls: 'text-violet-200 border-violet-400/40 bg-violet-500/15',
  },
  {
    id: 'magma',
    name: 'Magma',
    min: 0.55,
    fillA: '#7c2d12',
    fillB: '#450a0a',
    accentHex: '#f97316',
    badgeCls: 'text-orange-200 border-orange-400/45 bg-orange-500/18',
  },
  {
    id: 'diamond',
    name: 'Diamond Core',
    min: 0.82,
    fillA: '#083344',
    fillB: '#042f2e',
    accentHex: '#22d3ee',
    badgeCls: 'text-cyan-200 border-cyan-300/55 bg-cyan-500/20',
  },
]

function getStratum(progress: number): StratumLayer {
  if (progress >= 0.82) return STRATA_LAYERS[3]
  if (progress >= 0.55) return STRATA_LAYERS[2]
  if (progress >= 0.25) return STRATA_LAYERS[1]
  return STRATA_LAYERS[0]
}

const STRATA_ZONES = [
  { id: 'crust', label: 'CRUST', pct: 25, bg: 'bg-[#25201f]', accent: 'text-amber-200' },
  { id: 'obsidian', label: 'OBSIDIAN', pct: 30, bg: 'bg-[#171534]', accent: 'text-violet-200' },
  { id: 'magma', label: 'MAGMA', pct: 27, bg: 'bg-[#45120b]', accent: 'text-orange-200' },
  { id: 'diamond', label: 'DIAMOND', pct: 18, bg: 'bg-[#082f49]', accent: 'text-cyan-200' },
] as const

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
  const [drillArtFallback, setDrillArtFallback] = useState(false)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [stake, setStake] = useState(0)
  const [dockStake, setDockStake] = useState(10)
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
        const finalMult = round2(multiplier)
        const payout = round2(stake * finalMult)
        creditReturn(payout, 'drill', {
          depth: Math.round(depth),
          targetDepth: depthTarget,
          multiplier: finalMult,
        })
        setResults((current) =>
          [
            makeResult(stake, payout, finalMult, true, roundNonce, {
              depth: Math.round(depth),
              targetDepth: depthTarget,
            }),
            ...current,
          ].slice(0, 8),
        )
        setCashoutFlash(true)
        setActive(false)
        if (finalMult >= 10) {
          setCutIn({
            id: `drill-cutin-${Date.now()}`,
            title: `DIAMOND CORE ${formatMultiplier(finalMult)}`,
            subtitle: `EXTRACTED AT ${Math.round(depth)}M · +${formatCredits(payout)}`,
            badge: 'PLASMA RIG JACKPOT',
            mascotSrc: CUTIN_MASCOT_SRC,
            accentHex: '#22d3ee',
            secondaryHex: '#083344',
          })
        }
        if (finalMult >= getBigWinThreshold('drill')) {
          setBigWin({ amount: payout, multiplier: finalMult })
          playSound('bigwin')
          triggerHaptic('bigWin')
        } else {
          playSound('cashout')
          triggerHaptic('cashout')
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
      triggerHaptic('mineBoom')
    },
    [active, collapseDepth, creditReturn, depth, depthTarget, multiplier, reducedMotion, roundNonce, stake],
  )

  const startRound = useCallback(
    (nextStake: number) => {
      if (!placeStake(nextStake, 'drill')) return
      setBigWin(null)
      setCutIn(null)
      const fairness = nextRoll('drill')
      const targetBias = Math.min(0.18, (depthTarget - 100) / 7000)
      const baseFloor = Math.min(0.92, oddsWinChance(0.76, oddsMode))
      const sampledCollapse = Math.min(
        depthTarget,
        Math.max(170, depthTarget * (baseFloor + fairness.roll * 0.28) - targetBias * depthTarget),
      )
      setStake(nextStake)
      setDockStake(nextStake)
      setRoundNonce(fairness.nonce)
      setCollapseDepth(sampledCollapse)
      setDepth(0)
      setPressure(0.04)
      setMultiplier(oddsPayoutMultiplier(1.02, 0.96, oddsMode))
      setBurst(false)
      setCashoutFlash(false)
      setActive(true)
      playSound('spin')
      triggerHaptic('spinKick')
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
    playSound('tick', { step: Math.round((nextDepth / Math.max(1, depthTarget)) * 10) })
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
      triggerHaptic('mineBoom')
      return
    }
    triggerHaptic('tap')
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
  const moltenIntensity = Math.min(1, 0.25 + depthProgress * 0.75)
  const boreProgressPct = Math.min(96, Math.max(4, Math.round(depthProgress * 100)))
  const gaugeDeg = Math.round(Math.max(depthProgress, active ? 0.04 : 0) * 280)

  const status = useMemo(
    () =>
      burst
        ? 'Seismic cave-in detected! Start a new bore.'
        : cashoutFlash
          ? 'Diamond Core extraction complete. Virtual GC returned safely.'
          : active
            ? 'Plasma rig boring deeper. Extract before the seismic collapse.'
            : 'Set target depth, place a stake, and bore into the diamond core.',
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
      stake={dockStake}
      onStakeChange={setDockStake}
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
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3.5 overflow-x-clip">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-black uppercase tracking-wider ${stratum.badgeCls}`}>
              {stratum.id === 'diamond' ? <Gem className="h-3.5 w-3.5" /> : stratum.id === 'magma' ? <Flame className="h-3.5 w-3.5" /> : <Layers className="h-3.5 w-3.5" />}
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

        <div className="grid gap-4 lg:grid-cols-[1fr_256px]">
          <section
            className={`relative overflow-hidden rounded-3xl border bg-[radial-gradient(circle_at_50%_40%,rgba(245,158,11,0.14),transparent_68%),var(--bg-panel)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.58)] transition-colors duration-300 ${
              burst
                ? 'border-rose-500/80'
                : cashoutFlash
                  ? 'border-[#00e701]/80'
                  : pressure >= 0.72 && active
                    ? 'border-orange-400/75'
                    : 'border-amber-400/30'
            }`}
          >
            {/* Pressure-Heat Edge Vignette */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-3xl transition-opacity duration-300"
              style={{
                opacity: burst ? 0.9 : cashoutFlash ? 0.75 : active ? Math.min(0.85, pressure * 0.85) : 0,
                boxShadow: burst
                  ? 'inset 0 0 72px rgba(239,68,68,0.68)'
                  : cashoutFlash
                    ? 'inset 0 0 68px rgba(0,231,1,0.52)'
                    : `inset 0 0 ${Math.round(32 + pressure * 48)}px ${pressure >= 0.7 ? 'rgba(249,115,22,0.52)' : 'rgba(251,191,36,0.28)'}`,
              }}
            />

            {/* Shockwave Flash Ring on Cashout or Seismic Burst */}
            <AnimatePresence>
              {(burst || cashoutFlash) && !reducedMotion && (
                <motion.div
                  key={burst ? `drill-burst-${roundNonce}` : `drill-cash-${roundNonce}`}
                  aria-hidden="true"
                  initial={{ scale: 0.4, opacity: 0.95 }}
                  animate={{ scale: 2.1, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.6, ease: 'easeOut' }}
                  className={`pointer-events-none absolute left-1/2 top-1/2 z-30 h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 ${
                    burst
                      ? 'border-rose-500 shadow-[0_0_40px_rgba(239,68,68,0.85)]'
                      : 'border-[#00e701] shadow-[0_0_40px_rgba(0,231,1,0.8)]'
                  }`}
                />
              )}
            </AnimatePresence>

            {/* Layered Subterranean Strata Shaft (Zero-SVG: Crust -> Obsidian -> Magma -> Diamond Core) */}
            <div className="relative z-10 mb-4 overflow-hidden rounded-2xl border border-amber-400/25 bg-[#090c14] p-2.5">
              <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-black uppercase tracking-widest text-amber-200/90">
                <span className="inline-flex items-center gap-1">
                  <Zap className="h-3 w-3 text-cyan-300" /> Subterranean Plasma Bore
                </span>
                <span className="tabular-nums text-cyan-300">
                  {Math.round(depth)}m / {depthTarget}m
                </span>
              </div>

              <div
                role="img"
                aria-label={`Subterranean strata layers from Crust to Diamond Core, currently at ${Math.round(depth)} meters`}
                className="relative h-24 overflow-hidden rounded-xl border border-white/10"
              >
                {/* 4 Geological Strata Bands */}
                <div className="flex h-full w-full">
                  {STRATA_ZONES.map((zone, idx) => (
                    <div
                      key={zone.id}
                      style={{ width: `${zone.pct}%` }}
                      className={`relative flex h-full flex-col justify-between px-1.5 py-1.5 ${zone.bg} ${
                        idx < STRATA_ZONES.length - 1 ? 'border-r border-dashed border-white/15' : ''
                      }`}
                    >
                      <span className={`truncate text-center text-[9px] font-black tracking-[0.12em] ${zone.accent}`}>
                        {zone.label}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Central Excavated Plasma Bore Tunnel */}
                <div className="pointer-events-none absolute inset-x-3 top-1/2 h-7 -translate-y-1/2 overflow-hidden rounded-full border border-white/15 bg-[#050810] p-1 shadow-inner">
                  <motion.div
                    className="relative h-full rounded-full"
                    animate={{ width: `${boreProgressPct}%` }}
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                    style={{
                      background: burst
                        ? 'linear-gradient(90deg, #991b1b 0%, #ef4444 100%)'
                        : 'linear-gradient(90deg, rgba(251,191,36,0.55) 0%, #f97316 65%, #22d3ee 100%)',
                      boxShadow: burst
                        ? '0 0 18px rgba(239,68,68,0.85)'
                        : '0 0 18px rgba(34,211,238,0.75)',
                    }}
                  >
                    {/* Plasma auger tip spark flare */}
                    <span
                      className={`absolute -right-1 top-1/2 h-4 w-4 -translate-y-1/2 rotate-45 rounded-xs border ${
                        burst
                          ? 'border-rose-200 bg-rose-400 shadow-[0_0_12px_#ef4444]'
                          : 'border-cyan-100 bg-yellow-200 shadow-[0_0_14px_#22d3ee]'
                      }`}
                    />
                  </motion.div>
                </div>

                {/* Depth Ruler Footer */}
                <div className="pointer-events-none absolute inset-x-3 bottom-1 flex items-center justify-between text-[9px] font-extrabold text-slate-400 tabular-nums">
                  {[0, 0.25, 0.5, 0.75, 1].map((frac) => (
                    <span key={frac}>{Math.round(depthTarget * frac)}m</span>
                  ))}
                </div>
              </div>
            </div>

            {/* Circular Brass-Gold Plasma Depth Gauge + Rotary Diamond Drill Bit (Zero-SVG) */}
            <div className="relative z-10 mx-auto flex aspect-square w-full max-w-[262px] items-center justify-center">
              <div
                className="pointer-events-none absolute inset-4 rounded-full transition-all duration-300"
                style={{
                  background: burst
                    ? 'radial-gradient(circle, rgba(239,68,68,0.5) 0%, rgba(127,29,29,0.22) 52%, transparent 72%)'
                    : cashoutFlash
                      ? 'radial-gradient(circle, rgba(0,231,1,0.44) 0%, rgba(16,185,129,0.16) 55%, transparent 74%)'
                      : `radial-gradient(circle, rgba(34,211,238,${0.16 + moltenIntensity * 0.24}) 0%, rgba(245,158,11,${0.14 + moltenIntensity * 0.22}) 50%, transparent 72%)`,
                }}
              />

              {/* Outer Brushed Brass & Conic Plasma Arc Ring */}
              <div
                aria-label="Deep-core plasma depth gauge"
                className="relative flex h-[242px] w-[242px] items-center justify-center rounded-full border-[3px] border-amber-400/70 bg-[#0b0f17]/95 p-2.5 shadow-[0_0_32px_rgba(0,0,0,0.72),inset_0_0_24px_rgba(251,191,36,0.12)]"
              >
                {/* Live Conic Depth Progress Arc */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2.5 rounded-full transition-all duration-200"
                  style={{
                    background: `conic-gradient(from 220deg, ${
                      burst ? '#ef4444' : cashoutFlash ? '#00e701' : '#fbbf24, #f97316, #22d3ee'
                    } ${gaugeDeg}deg, rgba(30,41,59,0.75) ${gaugeDeg}deg 280deg, transparent 280deg)`,
                    WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 11px), #000 calc(100% - 10px))',
                    mask: 'radial-gradient(farthest-side, transparent calc(100% - 11px), #000 calc(100% - 10px))',
                  }}
                />

                {/* Rotating Dashed Plasma Telemetry Ring */}
                <motion.div
                  aria-hidden="true"
                  animate={active && !reducedMotion ? { rotate: 360 } : { rotate: 0 }}
                  transition={
                    active && !reducedMotion
                      ? { duration: Math.max(1.8, 5.8 - pressure * 3.8), repeat: Infinity, ease: 'linear' }
                      : { duration: 0.4 }
                  }
                  className="pointer-events-none absolute inset-6 rounded-full border-2 border-dashed"
                  style={{ borderColor: `${stratum.accentHex}70` }}
                />

                {/* Glowing Rotary Diamond Drill Bit with Vibration */}
                <motion.div
                  className="pointer-events-none relative z-10 flex items-center justify-center pb-5"
                  animate={
                    active && !reducedMotion
                      ? {
                          y: [0, 4, -1.5, 4.5, 0],
                          x: [0, -2, 2, -1.5, 0],
                          rotate: [-3.5, 3.5, -2.5, 2.5, -3.5],
                        }
                      : burst && !reducedMotion
                        ? { x: [-6, 6, -4, 4, 0], rotate: [-9, 9, -4, 0] }
                        : { y: 0, x: 0, rotate: 0 }
                  }
                  transition={
                    active && !reducedMotion
                      ? { duration: Math.max(0.16, 0.42 - pressure * 0.24), repeat: Infinity, ease: 'easeInOut' }
                      : { duration: 0.35 }
                  }
                >
                  {!drillArtFallback ? (
                    <img
                      src="/assets/games/drill/drill-bit.webp"
                      alt="Deep-core rotary diamond drill bit"
                      onError={() => setDrillArtFallback(true)}
                      className="h-36 w-auto object-contain drop-shadow-[0_0_24px_rgba(34,211,238,0.6)]"
                      draggable={false}
                    />
                  ) : (
                    <div className="flex flex-col items-center">
                      <span className="h-6 w-10 rounded-t-md border-2 border-amber-200 bg-gradient-to-b from-amber-400 to-amber-700" />
                      <span
                        className="h-24 w-14 bg-gradient-to-b from-cyan-300 via-slate-700 to-cyan-400 shadow-[0_0_20px_rgba(34,211,238,0.7)]"
                        style={{ clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }}
                      />
                    </div>
                  )}
                </motion.div>

                {/* High-Contrast Multiplier & Depth Callout Pill */}
                <div className="absolute -bottom-1 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border-2 border-amber-300/70 bg-[#080d16]/95 px-4 py-1 text-center shadow-[0_8px_24px_rgba(0,0,0,0.75)]">
                  <span
                    className={`text-sm font-black tabular-nums ${
                      burst ? 'text-rose-400' : cashoutFlash ? 'text-[#00e701]' : 'text-amber-200'
                    }`}
                  >
                    {burst ? 'COLLAPSE' : formatMultiplier(multiplier)}
                  </span>
                  <span className="text-[10px] text-slate-500">·</span>
                  <span className="text-xs font-extrabold tabular-nums text-cyan-200">{Math.round(depth)}m</span>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl border border-white/10 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Depth</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--text-primary)]">{Math.round(depth)}m</p>
              </div>
              <div className="rounded-xl border border-amber-400/25 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Current</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-gold)]">{formatMultiplier(multiplier)}</p>
              </div>
              <div className="rounded-xl border border-[#00e701]/25 bg-[var(--bg-canvas)]/85 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Stake</p>
                <p className="mt-0.5 text-base font-black tabular-nums text-[var(--accent-primary)]">{formatCredits(stake)}</p>
              </div>
            </div>
          </section>

          <aside className="flex flex-col gap-3 rounded-3xl border border-amber-400/25 bg-[var(--bg-panel)] p-4">
            <OdometerDisplay value={multiplier || 1} target={Math.max(1.1, multiplier)} min={1} max={7} label="Depth multiplier" />
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={drill}
              disabled={!active}
              className="rounded-xl border border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 px-4 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25 disabled:opacity-40"
            >
              Drill Deeper
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => settle(true)}
              disabled={!active}
              className="stake-cta-primary rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Extract {active ? formatMultiplier(multiplier) : ''}
            </motion.button>
          </aside>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Depth Presets + Bore / Drill & Extract CTA */}
      <div
        data-mobile-thumb-bar="drill-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={drill}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 px-3.5 py-2 text-xs font-black uppercase tracking-wider text-[var(--accent-gold)] active:scale-[0.97]"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>Drill</span>
            </button>
            <button
              type="button"
              onClick={() => settle(true)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] px-3.5 py-2 text-xs font-black uppercase tracking-wider text-[#041407] shadow-[0_0_24px_rgba(0,231,1,0.38)] active:scale-[0.98]"
            >
              <span className="truncate">Extract {formatMultiplier(multiplier)}</span>
              <span className="shrink-0 rounded-lg bg-black/20 px-2 py-0.5 tabular-nums">
                {formatCredits(round2(stake * multiplier))}
              </span>
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1">
              {[450, 700, 1200].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setDepthTarget(preset)
                  }}
                  className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black tabular-nums transition active:scale-[0.97] ${
                    depthTarget === preset
                      ? 'border-amber-400/70 bg-amber-400/18 text-amber-200'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {preset}m
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => startRound(readDockStake(dockStake))}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Gem className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Launch Bore ({depthTarget}m) · {formatCredits(dockStake)}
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
        gameSlug="drill"
        gameTitle="Drill"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
