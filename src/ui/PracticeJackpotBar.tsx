import { useEffect, useState } from 'react'
import { Crown, Diamond, Flame, Sparkles } from 'lucide-react'
import { walletStore } from '../core/walletStore'

interface JackpotTierSpec {
  id: 'mini' | 'minor' | 'major' | 'grand'
  label: 'MINI' | 'MINOR' | 'MAJOR' | 'GRAND'
  baseGc: number
  ratePerSec: number
  cycleSec: number
  phaseOffset: number
  wagerShare: number
  badgeClass: string
  cardBorderClass: string
  glowClass: string
  valueClass: string
  dotClass: string
}

const JACKPOT_TIERS: readonly JackpotTierSpec[] = [
  {
    id: 'mini',
    label: 'MINI',
    baseGc: 2_500,
    ratePerSec: 0.42,
    cycleSec: 4_320,
    phaseOffset: 0.7,
    wagerShare: 0.008,
    badgeClass:
      'border-emerald-400/50 bg-gradient-to-r from-emerald-500/25 via-emerald-400/15 to-teal-500/25 text-emerald-300',
    cardBorderClass: 'border-emerald-500/30 hover:border-emerald-400/60',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(16,185,129,0.2),transparent_68%)]',
    valueClass: 'text-emerald-200',
    dotClass: 'bg-emerald-400',
  },
  {
    id: 'minor',
    label: 'MINOR',
    baseGc: 18_450,
    ratePerSec: 1.38,
    cycleSec: 14_400,
    phaseOffset: 1.9,
    wagerShare: 0.015,
    badgeClass:
      'border-sky-400/50 bg-gradient-to-r from-sky-500/25 via-blue-400/15 to-cyan-500/25 text-sky-300',
    cardBorderClass: 'border-sky-500/30 hover:border-sky-400/60',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(56,189,248,0.22),transparent_68%)]',
    valueClass: 'text-sky-200',
    dotClass: 'bg-sky-400',
  },
  {
    id: 'major',
    label: 'MAJOR',
    baseGc: 124_800,
    ratePerSec: 4.85,
    cycleSec: 43_200,
    phaseOffset: 3.1,
    wagerShare: 0.025,
    badgeClass:
      'border-rose-400/55 bg-gradient-to-r from-rose-500/30 via-red-400/15 to-pink-500/25 text-rose-300',
    cardBorderClass: 'border-rose-500/35 hover:border-rose-400/65',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(244,63,94,0.24),transparent_68%)]',
    valueClass: 'text-rose-200',
    dotClass: 'bg-rose-400',
  },
  {
    id: 'grand',
    label: 'GRAND',
    baseGc: 1_250_000,
    ratePerSec: 14.6,
    cycleSec: 86_400,
    phaseOffset: 4.6,
    wagerShare: 0.04,
    badgeClass:
      'border-amber-300/70 bg-gradient-to-r from-amber-400/35 via-yellow-300/20 to-amber-500/35 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.28)]',
    cardBorderClass:
      'border-amber-400/50 hover:border-amber-300/80 shadow-[0_0_24px_rgba(245,158,11,0.14)]',
    glowClass: 'bg-[radial-gradient(circle_at_50%_0%,rgba(251,191,36,0.28),transparent_70%)]',
    valueClass:
      'bg-gradient-to-b from-[#fff5c2] via-[#ffd45c] to-[#d99b1e] bg-clip-text text-transparent',
    dotClass: 'bg-amber-300',
  },
]

/**
 * Deterministic time-based progressive odometer calculation (zero Math.random).
 * Smoothly climbs over each tier's cycle with gentle harmonic micro-cadence plus
 * a fractional contribution from the player's own virtual GC wagered total.
 */
function computeTierPoolGc(tier: JackpotTierSpec, nowMs: number, totalWagered: number): number {
  const sec = nowMs / 1000
  const cyclePos = ((sec % tier.cycleSec) + tier.cycleSec) % tier.cycleSec
  const smoothClimb = cyclePos * tier.ratePerSec
  // Deterministic harmonic micro-drift so cents roll organically without Math.random()
  const harmonicDrift =
    (Math.sin(sec * 0.65 + tier.phaseOffset) + 1) * tier.ratePerSec * 0.35 +
    (Math.cos(sec * 0.23 + tier.phaseOffset * 1.7) + 1) * tier.ratePerSec * 0.2
  const wagerContribution = Math.max(0, totalWagered) * tier.wagerShare
  return tier.baseGc + smoothClimb + harmonicDrift + wagerContribution
}

function formatOdometer(value: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function TierIcon({ id }: { id: JackpotTierSpec['id'] }) {
  if (id === 'grand') return <Crown className="h-3.5 w-3.5 text-amber-300" />
  if (id === 'major') return <Flame className="h-3.5 w-3.5 text-rose-300" />
  if (id === 'minor') return <Diamond className="h-3.5 w-3.5 text-sky-300" />
  return <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
}

export interface PracticeJackpotBarProps {
  className?: string
  compact?: boolean
}

export function PracticeJackpotBar({ className = '', compact = false }: PracticeJackpotBarProps) {
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const totalWagered = walletStore((s) => s.totalWagered)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const intervalMs = reducedMotion ? 1000 : 120
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [reducedMotion])

  return (
    <section
      aria-label="Progressive Virtual Practice Jackpot Pools"
      className={`relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[linear-gradient(180deg,rgba(24,38,52,0.92)_0%,rgba(13,22,33,0.96)_100%)] shadow-[0_12px_32px_rgba(0,0,0,0.34)] ${
        compact ? 'p-3' : 'p-3.5 sm:p-4'
      } ${className}`}
    >
      {/* Subtle metallic gold top hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-amber-400/70 to-transparent"
      />

      {/* Bar header */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/40 bg-amber-400/12 px-2 py-0.5 text-[10px] font-black tracking-[0.16em] text-amber-300 uppercase">
            <Crown className="h-3 w-3" />
            Practice Jackpots
          </span>
          <span className="hidden text-xs font-semibold text-[var(--text-secondary)] sm:inline">
            Live Floor Progressive Meters
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-canvas)]/90 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-[var(--text-muted)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" aria-hidden="true" />
          Virtual Practice Pool · GC Only
        </span>
      </div>

      {/* 4-Tier Progressive Odometer Grid */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {JACKPOT_TIERS.map((tier) => {
          const amount = computeTierPoolGc(tier, nowMs, totalWagered)
          return (
            <div
              key={tier.id}
              className={`relative overflow-hidden rounded-xl border bg-[#0c1622]/90 px-3 py-2.5 transition ${tier.cardBorderClass} ${tier.glowClass}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-black tracking-[0.15em] uppercase ${tier.badgeClass}`}
                >
                  <TierIcon id={tier.id} />
                  {tier.label}
                </span>
                <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${tier.dotClass} ${
                      reducedMotion ? '' : 'animate-pulse'
                    }`}
                    aria-hidden="true"
                  />
                  GC
                </span>
              </div>

              <div className="mt-2 flex items-baseline justify-between gap-1">
                <span
                  className={`font-mono text-base font-black tracking-tight tabular-nums sm:text-lg ${tier.valueClass}`}
                >
                  {formatOdometer(amount)}
                </span>
                <span className="text-[10px] font-extrabold text-[var(--text-muted)]">GC</span>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export default PracticeJackpotBar
