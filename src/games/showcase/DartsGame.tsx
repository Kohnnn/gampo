import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Award, Flame, Sparkles, Target } from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const game: GameSlug = 'darts'
const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

const tiers = [
  { id: 'easy', label: 'Easy', ringLabel: 'Double Ring Zone', multiplier: 1.25, chance: 0.78, targetRadius: 118 },
  { id: 'med', label: 'Medium', ringLabel: 'Triple Ring Zone', multiplier: 2.1, chance: 0.46, targetRadius: 84 },
  { id: 'hard', label: 'Hard', ringLabel: 'Outer Bull Zone', multiplier: 4.2, chance: 0.23, targetRadius: 46 },
  { id: 'expert', label: 'Expert', ringLabel: 'VIP Bullseye', multiplier: 8.5, chance: 0.11, targetRadius: 22 },
] as const

const DARTBOARD_NUMBERS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5] as const

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-darts') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function sectorPath(cx: number, cy: number, rInner: number, rOuter: number, startDeg: number, endDeg: number): string {
  const s = (startDeg * Math.PI) / 180
  const e = (endDeg * Math.PI) / 180
  const x1 = cx + Math.cos(s) * rOuter
  const y1 = cy + Math.sin(s) * rOuter
  const x2 = cx + Math.cos(e) * rOuter
  const y2 = cy + Math.sin(e) * rOuter
  const x3 = cx + Math.cos(e) * rInner
  const y3 = cy + Math.sin(e) * rInner
  const x4 = cx + Math.cos(s) * rInner
  const y4 = cy + Math.sin(s) * rInner
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOuter} ${rOuter} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${rInner} ${rInner} 0 0 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`
}

// Deterministic visual landing coordinate derived strictly from throwKey + outcome
function resolveDartImpactCoords(
  throwKey: number,
  targetRadius: number,
  won: boolean,
  tierId: (typeof tiers)[number]['id'],
): { x: number; y: number } {
  const goldenAngleRad = ((throwKey * 137.508) % 360) * (Math.PI / 180)
  const frac = ((throwKey * 37) % 100) / 100
  if (won) {
    const r = tierId === 'expert' ? frac * 9 : Math.max(8, targetRadius * (0.32 + frac * 0.52))
    return { x: 180 + Math.cos(goldenAngleRad) * r, y: 180 + Math.sin(goldenAngleRad) * r }
  }
  const missRadius = Math.min(144, Math.max(targetRadius + 16, 128 + frac * 14))
  return { x: 180 + Math.cos(goldenAngleRad) * missRadius, y: 180 + Math.sin(goldenAngleRad) * missRadius }
}

export function DartsGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)

  const effectiveTiers = useMemo(
    () =>
      tiers.map((item) => ({
        ...item,
        multiplier: oddsPayoutMultiplier(item.multiplier, 0.96, oddsMode),
        chance: oddsWinChance(item.chance, oddsMode),
      })),
    [oddsMode],
  )

  const [tierId, setTierId] = useState<(typeof tiers)[number]['id']>('med')
  const [dockStake, setDockStake] = useState(10)
  const [throwing, setThrowing] = useState(false)
  const [hit, setHit] = useState<number | null>(null)
  const [hitOutcome, setHitOutcome] = useState<boolean | null>(null)
  const [throwKey, setThrowKey] = useState(0)
  const [winStreak, setWinStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [lastPayout, setLastPayout] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const lastStakeRef = useRef(10)
  const timerRef = useRef<number | null>(null)
  const tier = effectiveTiers.find((item) => item.id === tierId) ?? effectiveTiers[1]

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const executeThrow = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (throwing || !placeStake(stake, game)) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      setDockStake(stake)
      setBigWin(null)
      setCutIn(null)
      const success = nextFloat(`darts:${tier.id}:hit:${Date.now()}`) < tier.chance
      setHit(null)
      setHitOutcome(success)
      setThrowKey((k) => k + 1)
      setThrowing(true)
      playSound('deal')
      triggerHaptic('spinKick')

      const flightMs = turboMode ? 240 : 620
      return new Promise((resolve) => {
        timerRef.current = window.setTimeout(() => {
          setThrowing(false)
          const payout = success ? round2(stake * tier.multiplier) : 0
          const net = round2(payout - stake)
          if (payout > 0) creditReturn(payout, game, { tier: tier.id, multiplier: tier.multiplier })
          setHit(success ? tier.multiplier : 0)
          setLastPayout(payout)
          if (success) {
            setWinStreak((prev) => {
              const next = prev + 1
              setBestStreak((best) => Math.max(best, next))
              return next
            })
          } else {
            setWinStreak(0)
          }
          playSound(success ? (tier.id === 'expert' || tier.id === 'hard' ? 'bigwin' : 'win') : 'lose')

          const isBullseyeHit = success && tier.id === 'expert'
          if (success && (isBullseyeHit || tier.multiplier >= 10)) {
            setCutIn({
              id: `darts-cutin-${Date.now()}`,
              title: isBullseyeHit ? `BULLSEYE ${formatMultiplier(tier.multiplier)}` : `CHAMPION HIT ${formatMultiplier(tier.multiplier)}`,
              subtitle: `VIP NEON DARTBOARD · +${formatCredits(payout)}`,
              badge: isBullseyeHit ? 'DEAD CENTER' : 'PRECISION STRIKE',
              mascotSrc: CUTIN_MASCOT_SRC,
              accentHex: '#fbbf24',
              secondaryHex: '#064e3b',
            })
          }

          if (success && tier.multiplier >= getBigWinThreshold('darts')) {
            setBigWin({ amount: payout, multiplier: tier.multiplier })
            triggerHaptic('bigWin')
          } else if (success) {
            triggerHaptic('win')
            if (tier.multiplier >= 4 && !reducedMotion) {
              confetti({ particleCount: 80, spread: 70, origin: { y: 0.55 } })
            }
          } else {
            triggerHaptic('slamStop')
          }

          const result: BetResult = {
            id: `darts-${Date.now()}`,
            game,
            stake,
            payout,
            net,
            multiplier: success ? tier.multiplier : 0,
            won: success,
            createdAt: Date.now(),
            meta: { tier: tier.id, chance: tier.chance },
          }
          setResults((items) => [result, ...items].slice(0, 12))
          resolve({ profit: net, won: success })
        }, flightMs)
      })
    },
    [creditReturn, placeStake, reducedMotion, throwing, tier, turboMode],
  )

  const onPlay = useCallback(
    (stake: number) => {
      void executeThrow(stake)
    },
    [executeThrow],
  )

  const onAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return executeThrow(stake)
  }, [executeThrow])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || !throwing)

  const dartCoords = useMemo(() => {
    if (throwKey === 0 || hitOutcome === null) return null
    return resolveDartImpactCoords(throwKey, tier.targetRadius, hitOutcome, tier.id)
  }, [hitOutcome, throwKey, tier.id, tier.targetRadius])

  const showImpact = !throwing && hit !== null && dartCoords !== null

  return (
    <GameWorkspace
      game={game}
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      activeRound={throwing}
      expectedMultiplier={tier.multiplier}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Target Ring Difficulty</span>
          <div className="grid grid-cols-2 gap-1.5">
            {effectiveTiers.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={throwing}
                onClick={() => {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs font-bold transition ${
                  tier.id === item.id
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                } disabled:opacity-45`}
              >
                <div className="flex items-center justify-between">
                  <span>{item.label}</span>
                  <span className="tabular-nums">{item.multiplier}×</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto w-full max-w-3xl space-y-3.5 overflow-x-clip">
        {/* Recent Throws Strip + Hit Streak Badge */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
              <Target className="h-3.5 w-3.5 text-amber-300" />
              {tier.label} · {tier.multiplier.toFixed(2)}× ({Math.round(tier.chance * 100)}%)
            </span>
            <motion.span
              key={`darts-streak-${winStreak}`}
              initial={reducedMotion ? false : { scale: 0.86 }}
              animate={{ scale: 1 }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black tabular-nums ${
                winStreak > 0
                  ? 'border-amber-400/75 bg-amber-400/20 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.32)]'
                  : 'border-white/12 bg-black/35 text-slate-400'
              }`}
            >
              <Flame className={`h-3 w-3 ${winStreak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
              Streak: {winStreak}
              {bestStreak > 1 && <span className="text-[10px] opacity-75">· Best {bestStreak}</span>}
            </motion.span>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((r) => (
              <span
                key={r.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-black tabular-nums ${
                  r.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                }`}
              >
                {r.won ? `${r.multiplier.toFixed(2)}×` : '0×'}
              </span>
            ))}
          </div>
        </div>

        {/* Difficulty Tier Selector Cards */}
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {effectiveTiers.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => {
                if (!throwing) {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                  triggerHaptic('tap')
                }
              }}
              className={`rounded-xl border p-2.5 text-left transition ${
                tier.id === item.id
                  ? 'border-amber-300 bg-amber-400/15 shadow-[0_0_20px_rgba(251,191,36,0.22)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-amber-400/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-white">{item.label}</span>
                <span className="text-[10px] font-bold text-slate-400 tabular-nums">{Math.round(item.chance * 100)}%</span>
              </div>
              <div className="mt-0.5 text-[10px] font-semibold text-amber-200/80">{item.ringLabel}</div>
              <div className="mt-1 text-lg font-black text-amber-300 tabular-nums">
                {item.multiplier.toFixed(2)}×
              </div>
            </button>
          ))}
        </div>

        {/* VIP Neon Championship SVG Dartboard Stage */}
        <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-3xl border border-amber-400/35 bg-[radial-gradient(circle_at_50%_45%,rgba(251,191,36,0.14),rgba(7,12,20,0.96)_68%)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.62)] sm:p-5">
          {/* Hit-Multiplier Ribbon */}
          <div className="mb-3 flex w-full max-w-md items-center justify-between rounded-full border border-amber-400/30 bg-black/55 px-4 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider text-amber-200">
              <Award className="h-3.5 w-3.5 text-amber-300" />
              VIP Championship Board
            </span>
            <span className="font-black text-[#00e701] tabular-nums">
              {tier.ringLabel} · {tier.multiplier.toFixed(2)}×
            </span>
          </div>

          <div className="relative mx-auto w-full max-w-[330px]">
            {/* Crisp Outer Impact Flash Ring on Dart Reveal */}
            <AnimatePresence>
              {showImpact && !reducedMotion && (
                <motion.span
                  key={`dart-outer-ring-${throwKey}`}
                  aria-hidden="true"
                  initial={{ scale: 0.72, opacity: 0.95 }}
                  animate={{ scale: 1.18, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.55, ease: 'easeOut' }}
                  className={`pointer-events-none absolute inset-1 z-20 rounded-full border-4 ${
                    hit && hit > 0
                      ? 'border-[#00e701] shadow-[0_0_36px_rgba(0,231,1,0.75)]'
                      : 'border-rose-500 shadow-[0_0_30px_rgba(244,63,94,0.65)]'
                  }`}
                />
              )}
            </AnimatePresence>
            <svg
              viewBox="0 0 360 360"
              className="h-auto w-full select-none"
              role="img"
              aria-label={`VIP Neon Championship Dartboard, ${tier.label} target zone`}
            >
              <defs>
                <radialGradient id="dart-cabinet-rim" cx="50%" cy="50%" r="50%">
                  <stop offset="80%" stopColor="#090e17" />
                  <stop offset="94%" stopColor="#1e293b" />
                  <stop offset="100%" stopColor="#fbbf24" />
                </radialGradient>
                <radialGradient id="dart-hit-flash" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor={hit && hit > 0 ? '#00e701' : '#ef4444'} stopOpacity="0.85" />
                  <stop offset="60%" stopColor={hit && hit > 0 ? '#fbbf24' : '#f43f5e'} stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#000000" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Outer brushed obsidian-gold championship bezel */}
              <circle cx="180" cy="180" r="174" fill="url(#dart-cabinet-rim)" stroke="#fbbf24" strokeOpacity="0.65" strokeWidth="2.5" />
              <circle cx="180" cy="180" r="144" fill="#0b111b" stroke="#fbbf24" strokeOpacity="0.35" strokeWidth="1.5" />

              {/* 20 Crisp Alternating Sectors + Double & Triple Rings */}
              {DARTBOARD_NUMBERS.map((num, idx) => {
                const startDeg = -99 + idx * 18
                const endDeg = startDeg + 18
                const midRad = (((startDeg + endDeg) / 2) * Math.PI) / 180
                const isEven = idx % 2 === 0
                const bedFill = isEven ? '#0f172a' : '#1e293b'
                const ringFill = isEven ? '#ef4444' : '#00e701'
                const numX = 180 + Math.cos(midRad) * 159
                const numY = 180 + Math.sin(midRad) * 159

                return (
                  <g key={num}>
                    {/* Main Single Wedge */}
                    <path
                      d={sectorPath(180, 180, 26, 140, startDeg, endDeg)}
                      fill={bedFill}
                      stroke="#334155"
                      strokeWidth="0.9"
                    />
                    {/* Double Outer Ring */}
                    <path
                      d={sectorPath(180, 180, 128, 140, startDeg, endDeg)}
                      fill={ringFill}
                      fillOpacity="0.88"
                      stroke="#090d14"
                      strokeWidth="0.9"
                    />
                    {/* Triple Inner Ring */}
                    <path
                      d={sectorPath(180, 180, 76, 88, startDeg, endDeg)}
                      fill={ringFill}
                      fillOpacity="0.88"
                      stroke="#090d14"
                      strokeWidth="0.9"
                    />
                    {/* Sector Championship Number */}
                    <text
                      x={numX}
                      y={numY + 4}
                      textAnchor="middle"
                      fill="#fde68a"
                      fontSize="11"
                      fontWeight="900"
                      fontFamily="Inter, system-ui, sans-serif"
                    >
                      {num}
                    </text>
                  </g>
                )
              })}

              {/* Outer Bull & Radiant Gold Bullseye */}
              <circle cx="180" cy="180" r="26" fill="#065f46" stroke="#fbbf24" strokeWidth="1.6" />
              <circle cx="180" cy="180" r="13" fill="#ef4444" stroke="#fef08a" strokeWidth="2.2" />
              <circle cx="180" cy="180" r="4" fill="#fef08a" />

              {/* Glowing Active Difficulty Target Zone Ring */}
              <circle
                cx="180"
                cy="180"
                r={tier.targetRadius}
                fill={throwing ? 'rgba(251,191,36,0.1)' : 'rgba(0,231,1,0.06)'}
                stroke={showImpact && hit && hit > 0 ? '#00e701' : '#fbbf24'}
                strokeWidth={showImpact ? 4 : 3}
                strokeDasharray={tier.id === 'expert' ? undefined : '8 5'}
              />

              {/* Glowing Ring Flash on Impact */}
              {showImpact && dartCoords && (
                <motion.g
                  key={`flash-${throwKey}`}
                  initial={reducedMotion ? { opacity: 0.7 } : { opacity: 1, scale: 0.45 }}
                  animate={{ opacity: [0.95, 0.35], scale: [0.6, 1.25] }}
                  transition={{ duration: 0.45, ease: 'easeOut' }}
                  style={{ transformOrigin: `${dartCoords.x}px ${dartCoords.y}px` }}
                >
                  <circle cx={dartCoords.x} cy={dartCoords.y} r="32" fill="url(#dart-hit-flash)" />
                  <circle
                    cx={dartCoords.x}
                    cy={dartCoords.y}
                    r="18"
                    fill="none"
                    stroke={hit && hit > 0 ? '#00e701' : '#ef4444'}
                    strokeWidth="2.5"
                  />
                </motion.g>
              )}

              {/* Animated Dart Impact Pin flying in and sticking */}
              {dartCoords && (throwing || showImpact) && (
                <motion.g
                  key={`dart-pin-${throwKey}`}
                  initial={
                    reducedMotion
                      ? { x: dartCoords.x, y: dartCoords.y, scale: 1, opacity: 1 }
                      : { x: 180, y: 340, scale: 1.75, opacity: 0.25 }
                  }
                  animate={
                    throwing
                      ? { x: dartCoords.x + 12, y: dartCoords.y + 38, scale: 1.3, opacity: 0.9 }
                      : { x: dartCoords.x, y: dartCoords.y, scale: 1, opacity: 1 }
                  }
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 460, damping: 24 }
                  }
                >
                  {/* Impact pin shadow */}
                  <ellipse cx="4" cy="5" rx="6" ry="3" fill="rgba(0,0,0,0.6)" />
                  {/* Steel tip */}
                  <circle cx="0" cy="0" r="3.5" fill="#fef08a" stroke="#090d14" strokeWidth="1.2" />
                  {/* Gold barrel shaft angled outward */}
                  <line x1="0" y1="0" x2="22" y2="-28" stroke="#fbbf24" strokeWidth="4.2" strokeLinecap="round" />
                  {/* Neon flights */}
                  <polygon
                    points="18,-23 32,-26 28,-38 16,-31"
                    fill={hit && hit > 0 ? '#00e701' : '#f43f5e'}
                    stroke="#ffffff"
                    strokeWidth="1.2"
                  />
                  <polygon
                    points="16,-21 20,-37 31,-35 23,-22"
                    fill={hit && hit > 0 ? '#22c55e' : '#ef4444'}
                    stroke="#fef08a"
                    strokeWidth="1"
                  />
                </motion.g>
              )}
            </svg>
          </div>

          {/* Animated Hit-Multiplier Ribbon Overlay */}
          <AnimatePresence mode="wait">
            {showImpact && (
              <motion.div
                key={`ribbon-${throwKey}`}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                className={`mt-3 inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-black uppercase tracking-wider shadow-lg ${
                  hit && hit > 0
                    ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.35)]'
                    : 'border-rose-400/60 bg-rose-500/18 text-rose-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                {hit && hit > 0
                  ? `${tier.id === 'expert' ? 'BULLSEYE!' : 'TARGET HIT!'} ${formatMultiplier(hit)} · +${formatCredits(lastPayout)}`
                  : 'OFF TARGET · 0.00×'}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Live Telemetry Bar */}
        <AnimatePresence mode="wait">
          <motion.div
            key={`${throwing}-${hit}`}
            initial={{ opacity: 0.7 }}
            animate={{ opacity: 1 }}
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
              hit && hit > 0
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            <span className="font-bold">
              {throwing
                ? 'Dart in flight toward target ring…'
                : hit === null
                  ? `${tier.label} (${tier.ringLabel}) armed — throw from the dock`
                  : hit > 0
                    ? `Target Struck! ${hit.toFixed(2)}× (+${formatCredits(lastPayout)})`
                    : 'Dart landed outside the target zone'}
            </span>
            <span className="font-extrabold text-[var(--accent-gold)] tabular-nums">
              {Math.round(tier.chance * 100)}% zone
            </span>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Ring Difficulty + Throw Dart CTA */}
      <div
        data-mobile-thumb-bar="darts-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-4 gap-1">
          {effectiveTiers.map((item) => (
            <button
              key={`mobile-tier-${item.id}`}
              type="button"
              disabled={throwing}
              onClick={() => {
                setTierId(item.id)
                setHit(null)
                setHitOutcome(null)
                playSound('click')
                triggerHaptic('tap')
              }}
              className={`min-h-[34px] rounded-xl border px-1.5 py-1 text-[10px] font-black transition active:scale-[0.97] disabled:opacity-45 ${
                tier.id === item.id
                  ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={throwing}
          onClick={() => onPlay(readDockStake(dockStake))}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Target className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {throwing ? 'In Flight…' : `Throw (${tier.multiplier.toFixed(2)}×) · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="darts"
        gameTitle="Darts"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
