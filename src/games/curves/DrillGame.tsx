import { useCallback, useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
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

const GAUGE_SIZE = 296
const GAUGE_CENTER = GAUGE_SIZE / 2
const GAUGE_RADIUS = 116
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS
const ARC_SPAN = 0.78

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
  const arcTrackLen = GAUGE_CIRCUMFERENCE * ARC_SPAN
  const arcFilledLen = arcTrackLen * Math.max(depthProgress, active ? 0.03 : 0)
  const moltenIntensity = Math.min(1, 0.25 + depthProgress * 0.75)
  const boreTipX = 36 + depthProgress * 488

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
          <section className="overflow-hidden rounded-3xl border border-amber-400/30 bg-[radial-gradient(circle_at_50%_40%,rgba(245,158,11,0.14),transparent_68%),var(--bg-panel)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.58)]">
            {/* Responsive SVG Subterranean Strata Shaft (Crust -> Obsidian -> Magma -> Diamond Core) */}
            <div className="mb-4 overflow-hidden rounded-2xl border border-amber-400/25 bg-[#090c14] p-2">
              <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-black uppercase tracking-widest text-amber-200/90">
                <span className="inline-flex items-center gap-1">
                  <Zap className="h-3 w-3 text-cyan-300" /> Subterranean Plasma Bore
                </span>
                <span className="tabular-nums text-cyan-300">
                  {Math.round(depth)}m / {depthTarget}m
                </span>
              </div>
              <svg
                viewBox="0 0 560 156"
                className="h-auto w-full select-none"
                role="img"
                aria-label={`Subterranean strata layers from Crust to Diamond Core, currently at ${Math.round(depth)} meters`}
              >
                <defs>
                  <linearGradient id="drill-plasma-beam" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.35" />
                    <stop offset="70%" stopColor="#f97316" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="1" />
                  </linearGradient>
                </defs>

                {/* 4 Geological Strata Zones */}
                {/* Crust: 0% - 25% */}
                <rect x="0" y="0" width="140" height="156" fill="#231f20" />
                <path d="M0 32 L140 24 L140 60 L0 68 Z" fill="#2e2824" opacity="0.7" />
                <path d="M0 112 L140 102 L140 132 L0 140 Z" fill="#1c1917" opacity="0.85" />

                {/* Obsidian: 25% - 55% */}
                <rect x="140" y="0" width="168" height="156" fill="#161433" />
                <polygon points="155,16 196,42 178,66 146,44" fill="#312e81" opacity="0.55" />
                <polygon points="240,104 288,120 264,148 228,132" fill="#4c1d95" opacity="0.45" />

                {/* Magma: 55% - 82% */}
                <rect x="308" y="0" width="151" height="156" fill="#45120b" />
                <path d="M308 38 Q360 18 410 42 T459 30 L459 64 Q400 76 308 58 Z" fill="#9a3412" opacity="0.65" />
                <path d="M308 118 Q365 98 424 124 T459 112 L459 144 L308 144 Z" fill="#ea580c" opacity="0.45" />

                {/* Diamond Core: 82% - 100% */}
                <rect x="459" y="0" width="101" height="156" fill="#082f49" />
                <polygon points="484,22 502,38 484,54 466,38" fill="#22d3ee" fillOpacity="0.38" stroke="#67e8f9" strokeWidth="1.2" />
                <polygon points="528,104 544,122 528,140 512,122" fill="#38bdf8" fillOpacity="0.42" stroke="#bae6fd" strokeWidth="1.2" />

                {/* Stratum boundary lines & labels */}
                {[
                  { x: 140, label: 'CRUST', lx: 70, color: '#fde68a' },
                  { x: 308, label: 'OBSIDIAN', lx: 224, color: '#c4b5fd' },
                  { x: 459, label: 'MAGMA', lx: 384, color: '#fdba74' },
                  { x: 560, label: 'DIAMOND', lx: 510, color: '#67e8f9' },
                ].map((zone) => (
                  <g key={zone.label}>
                    {zone.x < 560 && (
                      <line x1={zone.x} y1="0" x2={zone.x} y2="156" stroke="#ffffff" strokeOpacity="0.14" strokeDasharray="4 4" />
                    )}
                    <text
                      x={zone.lx}
                      y="18"
                      textAnchor="middle"
                      fill={zone.color}
                      fontSize="9.5"
                      fontWeight="900"
                      letterSpacing="0.12em"
                      fontFamily="Inter, system-ui, sans-serif"
                    >
                      {zone.label}
                    </text>
                  </g>
                ))}

                {/* Central Bore Tunnel Shaft */}
                <rect x="20" y="64" width="520" height="32" rx="16" fill="#050810" stroke="#ffffff" strokeOpacity="0.14" strokeWidth="1.5" />

                {/* Excavated Glowing Plasma Bore Trail */}
                <rect
                  x="24"
                  y="70"
                  width={Math.max(18, boreTipX - 24)}
                  height="20"
                  rx="10"
                  fill={burst ? '#ef4444' : 'url(#drill-plasma-beam)'}
                />

                {/* Rotary Plasma Drill Head SVG Tip */}
                <motion.g
                  animate={
                    active && !reducedMotion
                      ? { x: [0, 2.5, -1.5, 2, 0], y: [0, -1.2, 1.2, 0] }
                      : { x: 0, y: 0 }
                  }
                  transition={{ duration: 0.16, repeat: active ? Infinity : 0 }}
                >
                  <polygon
                    points={`${boreTipX - 10},65 ${boreTipX + 22},80 ${boreTipX - 10},95`}
                    fill={burst ? '#fca5a5' : '#fef08a'}
                    stroke={burst ? '#ef4444' : '#22d3ee'}
                    strokeWidth="2.2"
                  />
                  {/* Plasma sparks around auger tip */}
                  {active && !burst && (
                    <>
                      <circle cx={boreTipX + 24} cy="72" r="2.8" fill="#67e8f9" />
                      <circle cx={boreTipX + 27} cy="80" r="3.4" fill="#fef08a" />
                      <circle cx={boreTipX + 23} cy="89" r="2.4" fill="#fb923c" />
                    </>
                  )}
                </motion.g>

                {/* Depth ruler ticks along bottom */}
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => (
                  <text
                    key={frac}
                    x={28 + frac * 504}
                    y="148"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="9.5"
                    fontWeight="800"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    {Math.round(depthTarget * frac)}m
                  </text>
                ))}
              </svg>
            </div>

            {/* Circular Brass-Gold Plasma Depth Gauge + Rotary Diamond Drill Bit */}
            <div className="relative mx-auto flex aspect-square w-full max-w-[260px] items-center justify-center">
              <div
                className="pointer-events-none absolute inset-6 rounded-full transition-all duration-300"
                style={{
                  background: burst
                    ? 'radial-gradient(circle, rgba(239,68,68,0.48) 0%, rgba(127,29,29,0.22) 52%, transparent 72%)'
                    : cashoutFlash
                      ? 'radial-gradient(circle, rgba(52,211,153,0.42) 0%, rgba(16,185,129,0.16) 55%, transparent 74%)'
                      : `radial-gradient(circle, rgba(34,211,238,${0.14 + moltenIntensity * 0.22}) 0%, rgba(245,158,11,${0.12 + moltenIntensity * 0.2}) 50%, transparent 72%)`,
                }}
              />

              <svg
                viewBox={`0 0 ${GAUGE_SIZE} ${GAUGE_SIZE}`}
                className="h-auto w-full overflow-visible"
                aria-label="Deep-core plasma depth gauge"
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
                    <stop offset="100%" stopColor={burst ? '#ef4444' : '#22d3ee'} />
                  </linearGradient>
                </defs>

                <circle
                  cx={GAUGE_CENTER}
                  cy={GAUGE_CENTER}
                  r={138}
                  fill="#0b0f17"
                  fillOpacity={0.88}
                  stroke="url(#drill-brass-ring)"
                  strokeWidth={3}
                />

                <motion.g
                  style={{ transformOrigin: `${GAUGE_CENTER}px ${GAUGE_CENTER}px` }}
                  animate={active && !reducedMotion ? { rotate: [0, 360] } : { rotate: 0 }}
                  transition={
                    active && !reducedMotion
                      ? { duration: Math.max(2.0, 6.4 - pressure * 4), repeat: Infinity, ease: 'linear' }
                      : { duration: 0.4 }
                  }
                >
                  <circle
                    cx={GAUGE_CENTER}
                    cy={GAUGE_CENTER}
                    r={129}
                    fill="none"
                    stroke={stratum.accentHex}
                    strokeOpacity={0.5}
                    strokeWidth={2}
                    strokeDasharray="6 10"
                  />
                </motion.g>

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
                      stroke={idx / 20 <= depthProgress ? stratum.accentHex : '#475569'}
                      strokeWidth={idx % 5 === 0 ? 2 : 1}
                      strokeLinecap="round"
                    />
                  )
                })}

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
                  style={{ transition: 'stroke-dasharray 280ms ease-out' }}
                />
              </svg>

              {/* Glowing Rotary Diamond Drill Bit with Vibration */}
              <motion.div
                className="pointer-events-none absolute inset-0 flex items-center justify-center pb-3"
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
                    className="h-44 w-auto object-contain drop-shadow-[0_0_24px_rgba(34,211,238,0.55)]"
                    draggable={false}
                  />
                ) : (
                  <svg viewBox="0 0 100 140" className="h-auto w-full max-w-[96px] select-none" aria-hidden="true">
                    <rect x="34" y="8" width="32" height="26" rx="5" fill="#d97706" stroke="#fef08a" strokeWidth="2" />
                    <polygon points="26,34 74,34 50,132" fill="#0f172a" stroke="#22d3ee" strokeWidth="2.8" />
                    <path d="M31 54 L69 44 M35 76 L65 66 M40 98 L60 90" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round" />
                  </svg>
                )}
              </motion.div>

              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-amber-300/40 bg-[#080d16]/95 px-3.5 py-1 text-center shadow-lg">
                <span className="text-xs font-black tabular-nums text-amber-200">{Math.round(depth)}m</span>
                <span className="mx-1 text-[10px] text-slate-500">/</span>
                <span className="text-[11px] font-semibold tabular-nums text-slate-400">{depthTarget}m</span>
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
