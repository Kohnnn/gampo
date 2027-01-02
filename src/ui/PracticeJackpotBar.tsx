import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Crown, Diamond, Flame, Sparkles, Trophy, X, Zap } from 'lucide-react'
import { playSound } from '../core/audio'
import { getGame } from '../core/catalog'
import { triggerHaptic } from '../core/haptics'
import {
  NETWORK_JACKPOT_TIERS,
  useNetworkJackpotStore,
  type JackpotTierId,
} from '../core/networkJackpotStore'
import { useProfileStore } from '../core/profileStore'
import { walletStore } from '../core/walletStore'

interface TierVisualStyle {
  badgeClass: string
  cardBorderClass: string
  glowClass: string
  shimmerClass: string
  valueClass: string
  dotClass: string
  wheelFill: string
  wheelStroke: string
}

const TIER_VISUALS: Readonly<Record<JackpotTierId, TierVisualStyle>> = {
  mini: {
    badgeClass:
      'border-emerald-400/50 bg-gradient-to-r from-emerald-500/25 via-emerald-400/15 to-teal-500/25 text-emerald-300',
    cardBorderClass: 'border-emerald-500/30 hover:border-emerald-400/60',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(16,185,129,0.22),transparent_68%)]',
    shimmerClass: 'from-transparent via-emerald-300/18 to-transparent',
    valueClass: 'text-emerald-200',
    dotClass: 'bg-emerald-400',
    wheelFill: '#065f46',
    wheelStroke: '#34d399',
  },
  minor: {
    badgeClass:
      'border-sky-400/50 bg-gradient-to-r from-sky-500/25 via-blue-400/15 to-cyan-500/25 text-sky-300',
    cardBorderClass: 'border-sky-500/30 hover:border-sky-400/60',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(56,189,248,0.22),transparent_68%)]',
    shimmerClass: 'from-transparent via-sky-300/18 to-transparent',
    valueClass: 'text-sky-200',
    dotClass: 'bg-sky-400',
    wheelFill: '#0c4a6e',
    wheelStroke: '#38bdf8',
  },
  major: {
    badgeClass:
      'border-rose-400/55 bg-gradient-to-r from-rose-500/30 via-red-400/15 to-pink-500/25 text-rose-300',
    cardBorderClass: 'border-rose-500/35 hover:border-rose-400/65',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(244,63,94,0.24),transparent_68%)]',
    shimmerClass: 'from-transparent via-rose-300/20 to-transparent',
    valueClass: 'text-rose-200',
    dotClass: 'bg-rose-400',
    wheelFill: '#881337',
    wheelStroke: '#fb7185',
  },
  grand: {
    badgeClass:
      'border-amber-300/75 bg-gradient-to-r from-amber-400/35 via-yellow-300/22 to-amber-500/35 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.32)]',
    cardBorderClass:
      'border-amber-400/55 hover:border-amber-300/85 shadow-[0_0_26px_rgba(245,158,11,0.18)]',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(251,191,36,0.30),transparent_72%)]',
    shimmerClass: 'from-transparent via-amber-200/28 to-transparent',
    valueClass:
      'bg-gradient-to-b from-[#fff7cc] via-[#ffd45c] to-[#d99b1e] bg-clip-text text-transparent',
    dotClass: 'bg-amber-300',
    wheelFill: '#b45309',
    wheelStroke: '#fde047',
  },
}

interface WheelSegmentDef {
  index: number
  tier: JackpotTierId
  label: 'MINI' | 'MINOR' | 'MAJOR' | 'GRAND'
}

// 12-segment balanced obsidian-and-gold Mystery Drop Wheel
const MYSTERY_WHEEL_SEGMENTS: readonly WheelSegmentDef[] = [
  { index: 0, tier: 'grand', label: 'GRAND' },
  { index: 1, tier: 'mini', label: 'MINI' },
  { index: 2, tier: 'minor', label: 'MINOR' },
  { index: 3, tier: 'mini', label: 'MINI' },
  { index: 4, tier: 'major', label: 'MAJOR' },
  { index: 5, tier: 'mini', label: 'MINI' },
  { index: 6, tier: 'minor', label: 'MINOR' },
  { index: 7, tier: 'mini', label: 'MINI' },
  { index: 8, tier: 'major', label: 'MAJOR' },
  { index: 9, tier: 'minor', label: 'MINOR' },
  { index: 10, tier: 'mini', label: 'MINI' },
  { index: 11, tier: 'minor', label: 'MINOR' },
] as const

const WHEEL_SEG_COUNT = MYSTERY_WHEEL_SEGMENTS.length
const WHEEL_SEG_ANGLE = 360 / WHEEL_SEG_COUNT

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

function buildWedgePath(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  const start = polarToCartesian(cx, cy, r, endAngle)
  const end = polarToCartesian(cx, cy, r, startAngle)
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1'
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`
}

function formatOdometer(value: number): string {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function TierIcon({ id, className = 'h-3.5 w-3.5' }: { id: JackpotTierId; className?: string }) {
  if (id === 'grand') return <Crown className={`${className} text-amber-300`} />
  if (id === 'major') return <Flame className={`${className} text-rose-300`} />
  if (id === 'minor') return <Diamond className={`${className} text-sky-300`} />
  return <Sparkles className={`${className} text-emerald-300`} />
}

export interface PracticeJackpotBarProps {
  className?: string
  compact?: boolean
}

export type NetworkJackpotBarProps = PracticeJackpotBarProps

export function PracticeJackpotBar({ className = '', compact = false }: PracticeJackpotBarProps) {
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const displayName = useProfileStore((s) => s.displayName)

  const pools = useNetworkJackpotStore((s) => s.pools)
  const pendingDrop = useNetworkJackpotStore((s) => s.pendingDrop)
  const wheelModalOpen = useNetworkJackpotStore((s) => s.wheelModalOpen)
  const recentWinners = useNetworkJackpotStore((s) => s.recentWinners)
  const tickAmbientPools = useNetworkJackpotStore((s) => s.tickAmbientPools)
  const openWheelModal = useNetworkJackpotStore((s) => s.openWheelModal)
  const closeWheelModal = useNetworkJackpotStore((s) => s.closeWheelModal)
  const markPendingDropRevealed = useNetworkJackpotStore((s) => s.markPendingDropRevealed)
  const claimPendingJackpotDrop = useNetworkJackpotStore((s) => s.claimPendingJackpotDrop)

  const [winnerIdx, setWinnerIdx] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const [wheelRotation, setWheelRotation] = useState(0)
  const [claimBanner, setClaimBanner] = useState<string | null>(null)
  const spinTimerRef = useRef<number | null>(null)
  const tickTimerRef = useRef<number | null>(null)
  const lastTickRef = useRef<number>(Date.now())

  // Live progressive meter cadence (smoothly increments all 4 pools)
  useEffect(() => {
    lastTickRef.current = Date.now()
    const intervalMs = reducedMotion ? 1000 : 250
    const timer = window.setInterval(() => {
      const now = Date.now()
      const dtSec = Math.max(0.05, Math.min(2, (now - lastTickRef.current) / 1000))
      lastTickRef.current = now
      tickAmbientPools(dtSec)
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [reducedMotion, tickAmbientPools])

  // Rotate recent winners ticker cleanly every 4.5s
  useEffect(() => {
    if (recentWinners.length <= 1) return undefined
    const timer = window.setInterval(() => {
      setWinnerIdx((prev) => (prev + 1) % recentWinners.length)
    }, 4500)
    return () => window.clearInterval(timer)
  }, [recentWinners.length])

  // Clean up spin timers on unmount or modal close
  useEffect(() => {
    if (!wheelModalOpen) {
      setSpinning(false)
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current)
        spinTimerRef.current = null
      }
      if (tickTimerRef.current !== null) {
        window.clearInterval(tickTimerRef.current)
        tickTimerRef.current = null
      }
    }
    return () => {
      if (spinTimerRef.current !== null) window.clearTimeout(spinTimerRef.current)
      if (tickTimerRef.current !== null) window.clearInterval(tickTimerRef.current)
    }
  }, [wheelModalOpen])

  // Escape closes wheel modal if not mid-spin
  useEffect(() => {
    if (!wheelModalOpen) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !spinning) {
        event.preventDefault()
        closeWheelModal()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [wheelModalOpen, spinning, closeWheelModal])

  const activeWinner = recentWinners[winnerIdx % Math.max(1, recentWinners.length)] ?? null
  const activeWinnerGame = useMemo(() => {
    if (!activeWinner) return ''
    return getGame(activeWinner.game)?.title ?? activeWinner.game
  }, [activeWinner])

  const handleSpinMysteryWheel = () => {
    if (!pendingDrop || spinning || pendingDrop.revealed) return
    playSound('spin')
    triggerHaptic('spinKick')
    setSpinning(true)

    // Pick a deterministic segment matching the provably-fair rolled tier
    const matchingSegments = MYSTERY_WHEEL_SEGMENTS.filter((seg) => seg.tier === pendingDrop.tier)
    const chosenIdx = Math.floor(pendingDrop.tierRoll * matchingSegments.length) % matchingSegments.length
    const targetSeg = matchingSegments[chosenIdx] ?? matchingSegments[0]

    // Segment center angle is (index + 0.5) * 30 deg clockwise from 12 o'clock.
    // Rotate wheel so that segment center aligns under the 12 o'clock pointer.
    const segCenterDeg = (targetSeg.index + 0.5) * WHEEL_SEG_ANGLE
    const fullSpins = reducedMotion ? 1 : 6
    const baseTurns = Math.ceil(wheelRotation / 360) * 360
    const nextRotation = baseTurns + fullSpins * 360 + (360 - segCenterDeg)
    setWheelRotation(nextRotation)

    const spinDurationMs = reducedMotion ? 450 : 4100

    if (!reducedMotion) {
      let tickCount = 0
      tickTimerRef.current = window.setInterval(() => {
        tickCount += 1
        playSound('tick', { step: tickCount % 8, volumeScale: 0.45 })
      }, 180)
    }

    spinTimerRef.current = window.setTimeout(() => {
      if (tickTimerRef.current !== null) {
        window.clearInterval(tickTimerRef.current)
        tickTimerRef.current = null
      }
      setSpinning(false)
      markPendingDropRevealed()
      playSound('slotJackpot')
      triggerHaptic('bigWin')
    }, spinDurationMs)
  }

  const handleClaimJackpot = () => {
    if (!pendingDrop || spinning) return
    const result = claimPendingJackpotDrop(displayName || 'You')
    if (result.ok && result.tier) {
      playSound('cashout')
      playSound('chip')
      triggerHaptic('cashout')
      setClaimBanner(
        `${result.tier.toUpperCase()} JACKPOT CLAIMED · +${formatOdometer(result.payoutGc)} GC`,
      )
      window.setTimeout(() => setClaimBanner(null), 5000)
    }
  }

  const dropTierVisual = pendingDrop ? TIER_VISUALS[pendingDrop.tier] : null

  return (
    <>
      <section
        aria-label="Network Jackpot Live Pools"
        data-testid="network-jackpot-bar"
        className={`relative overflow-x-clip rounded-2xl border border-amber-400/30 bg-[linear-gradient(180deg,rgba(16,19,27,0.97)_0%,rgba(8,11,17,0.99)_100%)] shadow-[0_14px_38px_rgba(0,0,0,0.46),inset_0_1px_0_rgba(245,196,81,0.22)] ${
          compact ? 'p-2.5 sm:p-3.5' : 'p-3 sm:p-4'
        } ${className}`}
      >
        {/* Obsidian & 24k gold top hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-amber-400/80 to-transparent"
        />

        {/* Header Row */}
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-300/50 bg-gradient-to-r from-amber-500/22 via-yellow-400/12 to-amber-500/22 px-2 py-0.5 text-[10px] font-black tracking-[0.16em] text-amber-200 uppercase shadow-[0_0_14px_rgba(245,196,81,0.2)]">
              <Crown className="h-3 w-3 text-amber-300" />
              NETWORK JACKPOT · LIVE POOLS
            </span>

            {pendingDrop && (
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  triggerHaptic('tap')
                  openWheelModal()
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300/80 bg-gradient-to-r from-amber-400 to-yellow-300 px-2.5 py-0.5 text-[10px] font-black tracking-wide text-[#0b1018] uppercase shadow-[0_0_16px_rgba(251,191,36,0.55)] transition hover:brightness-105 active:scale-95"
              >
                <Zap className="h-3 w-3 fill-current" />
                Mystery Drop Ready
              </button>
            )}
          </div>

          {/* Live Winners Micro-Feed */}
          <div className="flex min-w-0 items-center gap-2">
            {claimBanner ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-black tracking-wide text-emerald-300">
                <Trophy className="h-3 w-3" />
                {claimBanner}
              </span>
            ) : activeWinner ? (
              <span
                aria-live="polite"
                className="inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-white/10 bg-[#0b111c]/90 px-2.5 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${TIER_VISUALS[activeWinner.tier].dotClass}`}
                  aria-hidden="true"
                />
                <span className="truncate">
                  <strong className="text-white">{activeWinner.handle}</strong> hit{' '}
                  <strong className="text-amber-300 uppercase">{activeWinner.tier}</strong>{' '}
                  <span className="font-mono tabular-nums text-emerald-300">
                    +{formatOdometer(activeWinner.payoutGc)} GC
                  </span>
                  <span className="hidden text-[var(--text-muted)] md:inline">
                    {' '}
                    · {activeWinnerGame}
                  </span>
                </span>
              </span>
            ) : null}
          </div>
        </div>

        {/* 4-Tier Progressive Odometer Strip: compact horizontal scroller on mobile, 2/4-col grid on sm+/lg+ */}
        <div className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto pb-0.5 sm:grid sm:grid-cols-2 sm:gap-2.5 sm:overflow-visible sm:pb-0 lg:grid-cols-4">
          {NETWORK_JACKPOT_TIERS.map((tier) => {
            const visual = TIER_VISUALS[tier.id]
            const amount = pools[tier.id] ?? tier.seedGc
            const isGrand = tier.id === 'grand'

            return (
              <div
                key={tier.id}
                data-jackpot-tier={tier.id}
                className={`group relative min-w-[156px] shrink-0 snap-start overflow-hidden rounded-xl border bg-[#090f18]/95 px-3 py-2.5 transition sm:min-w-0 ${visual.cardBorderClass} ${visual.glowClass}`}
              >
                {/* Shimmer sweep */}
                {!reducedMotion && (
                  <motion.div
                    aria-hidden="true"
                    initial={{ x: '-120%' }}
                    animate={{ x: '220%' }}
                    transition={{
                      repeat: Infinity,
                      repeatDelay: isGrand ? 2.8 : 4.6,
                      duration: 1.8,
                      ease: 'easeInOut',
                    }}
                    className={`pointer-events-none absolute inset-y-0 w-1/2 -skew-x-12 bg-gradient-to-r ${visual.shimmerClass}`}
                  />
                )}

                <div className="relative flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black tracking-[0.15em] uppercase ${visual.badgeClass}`}
                  >
                    <TierIcon id={tier.id} />
                    {tier.label}
                  </span>
                  <span className="flex items-center gap-1 text-[9px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${visual.dotClass} ${
                        reducedMotion ? '' : 'animate-pulse'
                      }`}
                      aria-hidden="true"
                    />
                    LIVE
                  </span>
                </div>

                <div className="relative mt-2 flex items-baseline justify-between gap-1">
                  <span
                    className={`font-mono text-[15px] font-black tracking-tight tabular-nums sm:text-lg ${visual.valueClass}`}
                  >
                    {formatOdometer(amount)}
                  </span>
                  <span className="text-[10px] font-extrabold text-amber-300/75">GC</span>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Mystery Jackpot Drop Wheel Modal — mounts ONLY when triggered by a real wager */}
      <AnimatePresence>
        {wheelModalOpen && pendingDrop && dropTierVisual && (
          <motion.div
            key="mystery-jackpot-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Mystery Jackpot Drop Wheel"
            data-testid="mystery-jackpot-wheel-modal"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={(event) => {
              if (event.target === event.currentTarget && !spinning) {
                closeWheelModal()
              }
            }}
            className="fixed inset-0 z-[85] grid place-items-center bg-black/80 p-4 backdrop-blur-md"
          >
            <motion.div
              key="mystery-jackpot-card"
              initial={reducedMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.92, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="relative w-full max-w-md overflow-hidden rounded-3xl border border-amber-400/50 bg-[linear-gradient(180deg,#121622_0%,#080b12_100%)] p-5 shadow-[0_28px_72px_rgba(0,0,0,0.82),0_0_48px_rgba(245,196,81,0.18)]"
            >
              {/* Gold top glow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(circle_at_50%_0%,rgba(245,196,81,0.24),transparent_72%)]"
              />

              {/* Header */}
              <div className="relative flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black tracking-[0.16em] text-amber-200 uppercase">
                    <Crown className="h-3 w-3 text-amber-300" />
                    Mystery Jackpot Drop
                  </span>
                  <h2 className="mt-1.5 text-lg font-black tracking-tight text-white">
                    Network Jackpot Wheel
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Guaranteed progressive tier prize triggered on your wager!
                  </p>
                </div>

                {!spinning && (
                  <button
                    type="button"
                    onClick={closeWheelModal}
                    aria-label="Close Mystery Jackpot Wheel"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/5 text-[var(--text-secondary)] transition hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Wheel Canvas */}
              <div className="relative my-5 flex flex-col items-center justify-center">
                {/* 12 o'clock Pointer */}
                <div
                  aria-hidden="true"
                  className="z-20 -mb-3 h-0 w-0 border-x-[11px] border-t-[18px] border-x-transparent border-t-amber-300 drop-shadow-[0_4px_10px_rgba(251,191,36,0.75)]"
                />

                <div className="relative h-64 w-64 rounded-full border-4 border-amber-400/65 bg-[#070a10] p-1.5 shadow-[0_0_40px_rgba(245,196,81,0.22),inset_0_0_24px_rgba(0,0,0,0.8)]">
                  <motion.svg
                    viewBox="0 0 240 240"
                    className="h-full w-full"
                    animate={{ rotate: wheelRotation }}
                    transition={
                      spinning
                        ? {
                            duration: reducedMotion ? 0.45 : 4.1,
                            ease: [0.12, 0.88, 0.16, 1],
                          }
                        : { duration: 0 }
                    }
                  >
                    {MYSTERY_WHEEL_SEGMENTS.map((seg) => {
                      const startAngle = seg.index * WHEEL_SEG_ANGLE
                      const endAngle = startAngle + WHEEL_SEG_ANGLE
                      const midAngle = startAngle + WHEEL_SEG_ANGLE / 2
                      const visual = TIER_VISUALS[seg.tier]
                      const labelPos = polarToCartesian(120, 120, 78, midAngle)
                      return (
                        <g key={seg.index}>
                          <path
                            d={buildWedgePath(120, 120, 114, startAngle, endAngle)}
                            fill={visual.wheelFill}
                            stroke={visual.wheelStroke}
                            strokeWidth="1.5"
                          />
                          <text
                            x={labelPos.x}
                            y={labelPos.y}
                            fill="#ffffff"
                            fontSize="9.5"
                            fontWeight="900"
                            textAnchor="middle"
                            dominantBaseline="central"
                            transform={`rotate(${midAngle}, ${labelPos.x}, ${labelPos.y})`}
                          >
                            {seg.label}
                          </text>
                        </g>
                      )
                    })}
                    {/* Center Obsidian-Gold Medallion */}
                    <circle cx="120" cy="120" r="27" fill="#0b1018" stroke="#f5c451" strokeWidth="3" />
                    <circle cx="120" cy="120" r="20" fill="#182032" stroke="#fde047" strokeWidth="1" />
                    <text
                      x="120"
                      y="120"
                      fill="#fde047"
                      fontSize="9"
                      fontWeight="900"
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      VIP
                    </text>
                  </motion.svg>
                </div>
              </div>

              {/* Outcome Reveal & CTA */}
              {pendingDrop.revealed ? (
                <div className="space-y-3 text-center">
                  <div
                    className={`rounded-2xl border px-4 py-3 ${dropTierVisual.cardBorderClass} bg-[#0b111c]`}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <TierIcon id={pendingDrop.tier} className="h-4 w-4" />
                      <span className="text-xs font-black tracking-[0.2em] text-amber-200 uppercase">
                        {pendingDrop.tier} JACKPOT WON
                      </span>
                    </div>
                    <p
                      className={`mt-1 font-mono text-2xl font-black tabular-nums ${dropTierVisual.valueClass}`}
                    >
                      +{formatOdometer(pendingDrop.payoutGc)} GC
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleClaimJackpot}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-emerald-400 to-amber-300 px-4 text-sm font-black text-[#06150d] shadow-[0_0_24px_rgba(0,231,1,0.38)] transition hover:brightness-105 active:scale-[0.98]"
                  >
                    <Trophy className="h-4 w-4" />
                    Claim +{formatOdometer(pendingDrop.payoutGc)} GC to Balance
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={spinning}
                  onClick={handleSpinMysteryWheel}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 px-4 text-sm font-black tracking-wide text-[#0b1018] uppercase shadow-[0_0_26px_rgba(245,196,81,0.42)] transition hover:brightness-105 active:scale-[0.98] disabled:cursor-wait disabled:opacity-75"
                >
                  <Zap className="h-4 w-4 fill-current" />
                  {spinning ? 'Spinning Mystery Wheel…' : 'Spin Mystery Drop Wheel'}
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

export const NetworkJackpotBar = PracticeJackpotBar

export default PracticeJackpotBar
