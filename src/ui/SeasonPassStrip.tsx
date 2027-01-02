import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  Gift,
  Lock,
  Percent,
  Sparkles,
  UserCheck,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
import { formatCompactGc, useProgressionStore } from '../core/progressionStore'
import { walletStore } from '../core/walletStore'

export type SeasonRewardKind = 'chest' | 'frame' | 'boost' | 'vault'

export interface SeasonTierDef {
  tier: number
  xpRequired: number
  rankName: string
  rewardKind: SeasonRewardKind
  rewardTitle: string
  rewardBadge: string
  accent: string
}

const MAX_SEASON_TIER = 25

/**
 * Deterministic 25-tier Season Battle Pass curve (XP derived from progression & wager volume).
 * Pure static definitions — zero storage writes, zero randomness.
 */
export const SEASON_TIERS: readonly SeasonTierDef[] = [
  { tier: 1, xpRequired: 0, rankName: 'Neon Initiate', rewardKind: 'chest', rewardTitle: 'Starter VIP Chest', rewardBadge: '500 GC', accent: '#00e701' },
  { tier: 2, xpRequired: 150, rankName: 'Pulse Runner', rewardKind: 'frame', rewardTitle: 'Emerald Pulse Frame', rewardBadge: 'FRAME', accent: '#34d399' },
  { tier: 3, xpRequired: 400, rankName: 'Circuit Breaker', rewardKind: 'boost', rewardTitle: '+1% Cashback Boost', rewardBadge: '+1% CB', accent: '#38bdf8' },
  { tier: 4, xpRequired: 750, rankName: 'Floor Tactician', rewardKind: 'chest', rewardTitle: 'Bronze VIP Chest', rewardBadge: '1K GC', accent: '#f59e0b' },
  { tier: 5, xpRequired: 1_250, rankName: 'Cyber Striker', rewardKind: 'frame', rewardTitle: 'Cyber Cyan Avatar Frame', rewardBadge: 'FRAME', accent: '#22d3ee' },
  { tier: 6, xpRequired: 2_000, rankName: 'Vault Seeker', rewardKind: 'boost', rewardTitle: '+2% Cashback Boost', rewardBadge: '+2% CB', accent: '#38bdf8' },
  { tier: 7, xpRequired: 3_000, rankName: 'High-Limit Scout', rewardKind: 'chest', rewardTitle: 'Silver VIP Chest', rewardBadge: '2.5K GC', accent: '#cbd5e1' },
  { tier: 8, xpRequired: 4_500, rankName: 'Neon Vanguard', rewardKind: 'frame', rewardTitle: 'Sakura Neon Avatar Frame', rewardBadge: 'FRAME', accent: '#f472b6' },
  { tier: 9, xpRequired: 6_500, rankName: 'Edge Architect', rewardKind: 'vault', rewardTitle: 'Season Vault Drop', rewardBadge: '4K GC', accent: '#a855f7' },
  { tier: 10, xpRequired: 9_000, rankName: 'Gold Enforcer', rewardKind: 'chest', rewardTitle: 'Gold Crown VIP Chest', rewardBadge: '7.5K GC', accent: '#f5c451' },
  { tier: 11, xpRequired: 12_000, rankName: 'Velvet Strategist', rewardKind: 'boost', rewardTitle: '+3% Cashback Boost', rewardBadge: '+3% CB', accent: '#38bdf8' },
  { tier: 12, xpRequired: 16_000, rankName: 'Chrome Duelist', rewardKind: 'frame', rewardTitle: 'Solar Gold Avatar Frame', rewardBadge: 'FRAME', accent: '#fbbf24' },
  { tier: 13, xpRequired: 21_000, rankName: 'Prism Raider', rewardKind: 'chest', rewardTitle: 'Platinum VIP Chest', rewardBadge: '12K GC', accent: '#38bdf8' },
  { tier: 14, xpRequired: 27_000, rankName: 'Hyper Roller', rewardKind: 'boost', rewardTitle: '+4% Cashback Boost', rewardBadge: '+4% CB', accent: '#22d3ee' },
  { tier: 15, xpRequired: 34_000, rankName: 'Crimson Baron', rewardKind: 'frame', rewardTitle: 'Crimson Empress Frame', rewardBadge: 'FRAME', accent: '#fb7185' },
  { tier: 16, xpRequired: 42_000, rankName: 'Apex Challenger', rewardKind: 'chest', rewardTitle: 'Emerald Sovereign Chest', rewardBadge: '20K GC', accent: '#00e701' },
  { tier: 17, xpRequired: 51_000, rankName: 'Laser Syndicate', rewardKind: 'boost', rewardTitle: '+5% Cashback Boost', rewardBadge: '+5% CB', accent: '#38bdf8' },
  { tier: 18, xpRequired: 61_000, rankName: 'Diamond Envoy', rewardKind: 'frame', rewardTitle: 'Diamond Prism Frame', rewardBadge: 'FRAME', accent: '#c084fc' },
  { tier: 19, xpRequired: 72_000, rankName: 'Jackpot Warden', rewardKind: 'vault', rewardTitle: 'High-Roller Vault Drop', rewardBadge: '35K GC', accent: '#f59e0b' },
  { tier: 20, xpRequired: 84_000, rankName: 'Obsidian Regent', rewardKind: 'chest', rewardTitle: 'Diamond Crown Chest', rewardBadge: '50K GC', accent: '#e879f9' },
  { tier: 21, xpRequired: 97_000, rankName: 'Synth Overlord', rewardKind: 'boost', rewardTitle: '+6% Cashback Boost', rewardBadge: '+6% CB', accent: '#22d3ee' },
  { tier: 22, xpRequired: 112_000, rankName: 'Siren Sovereign', rewardKind: 'frame', rewardTitle: 'Neon Siren 2099 Frame', rewardBadge: 'FRAME', accent: '#ec4899' },
  { tier: 23, xpRequired: 128_000, rankName: 'Grand Arbiter', rewardKind: 'chest', rewardTitle: 'Obsidian Vault Chest', rewardBadge: '100K GC', accent: '#f43f5e' },
  { tier: 24, xpRequired: 146_000, rankName: 'Mythic Monarch', rewardKind: 'boost', rewardTitle: '+8% Cashback Boost', rewardBadge: '+8% CB', accent: '#fbbf24' },
  { tier: 25, xpRequired: 168_000, rankName: 'Season Legend', rewardKind: 'frame', rewardTitle: 'Celestial Crown + 250K Chest', rewardBadge: 'LEGEND', accent: '#fde047' },
] as const

function RewardKindIcon({ kind, className = 'h-3.5 w-3.5' }: { kind: SeasonRewardKind; className?: string }) {
  if (kind === 'frame') return <UserCheck className={className} />
  if (kind === 'boost') return <Percent className={className} />
  if (kind === 'vault') return <Crown className={className} />
  return <Gift className={className} />
}

export function SeasonPassStrip({ className = '' }: { className?: string }) {
  const walletXp = walletStore((s) => s.xp)
  const totalWagered = walletStore((s) => s.totalWagered)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const prestigeRank = useProgressionStore((s) => s.prestigeRank)
  const unlockedRelicsCount = useProgressionStore((s) => s.unlockedRelics.length)

  const [expanded, setExpanded] = useState(false)

  const seasonState = useMemo(() => {
    const safeWager = Number.isFinite(totalWagered) ? Math.max(0, totalWagered) : 0
    const safeWalletXp = Number.isFinite(walletXp) ? Math.max(0, walletXp) : 0
    const safeBonusXp = Number.isFinite(bonusVipXp) ? Math.max(0, bonusVipXp) : 0
    const seasonXp = Math.floor(safeWalletXp + safeBonusXp + safeWager * 0.15 + unlockedRelicsCount * 250)

    let currentIdx = 0
    for (let i = SEASON_TIERS.length - 1; i >= 0; i -= 1) {
      if (seasonXp >= SEASON_TIERS[i].xpRequired) {
        currentIdx = i
        break
      }
    }

    const currentTier = SEASON_TIERS[currentIdx]
    const nextTier = currentIdx < SEASON_TIERS.length - 1 ? SEASON_TIERS[currentIdx + 1] : null
    const spanXp = nextTier ? Math.max(1, nextTier.xpRequired - currentTier.xpRequired) : 1
    const inTierXp = nextTier ? Math.max(0, seasonXp - currentTier.xpRequired) : spanXp
    const pct = nextTier ? Math.min(100, Math.round((inTierXp / spanXp) * 100)) : 100
    const xpRemaining = nextTier ? Math.max(0, nextTier.xpRequired - seasonXp) : 0

    const unlockedTiers = SEASON_TIERS.slice(0, currentIdx + 1)
    const unlockedChests = unlockedTiers.filter((t) => t.rewardKind === 'chest' || t.rewardKind === 'vault').length
    const unlockedFrames = unlockedTiers.filter((t) => t.rewardKind === 'frame').length
    const unlockedBoosts = unlockedTiers.filter((t) => t.rewardKind === 'boost').length

    return {
      seasonXp,
      currentTier,
      nextTier,
      pct,
      xpRemaining,
      unlockedChests,
      unlockedFrames,
      unlockedBoosts,
    }
  }, [bonusVipXp, totalWagered, unlockedRelicsCount, walletXp])

  const { currentTier, nextTier, pct, xpRemaining, seasonXp, unlockedChests, unlockedFrames, unlockedBoosts } =
    seasonState

  return (
    <section
      data-testid="season-pass-strip"
      aria-label="Season Battle Pass Progress"
      className={`overflow-hidden rounded-2xl border border-emerald-400/25 bg-[radial-gradient(ellipse_at_8%_0%,rgba(0,231,1,0.12),transparent_48%),radial-gradient(ellipse_at_92%_100%,rgba(168,85,247,0.14),transparent_52%),var(--bg-panel)]/95 shadow-[var(--shadow-sm)] ${className}`}
    >
      {/* Compact Primary Strip */}
      <div className="flex flex-col gap-2.5 p-3 sm:px-4 sm:py-3 lg:flex-row lg:items-center lg:gap-4">
        {/* Left: Tier Badge & Season Rank */}
        <div className="flex min-w-0 items-center justify-between gap-2.5 lg:justify-start">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="relative flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl border border-white/15 bg-[#0d1117] shadow-inner"
              style={{
                boxShadow: `0 0 16px ${currentTier.accent}30`,
                borderColor: `${currentTier.accent}60`,
              }}
            >
              <span className="text-[8px] font-black leading-none tracking-wider text-[var(--text-muted)] uppercase">
                TIER
              </span>
              <span
                className="font-mono text-sm font-black leading-tight tabular-nums"
                style={{ color: currentTier.accent }}
              >
                {currentTier.tier}
              </span>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-2 py-0.5 text-[9.5px] font-black tracking-[0.14em] text-[#00e701] uppercase">
                  <Sparkles className="h-2.5 w-2.5" />
                  Season Pass
                </span>
                <span className="font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                  {currentTier.tier}/{MAX_SEASON_TIER}
                  {prestigeRank > 0 ? ` · ★${prestigeRank}` : ''}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs font-black text-[var(--text-primary)] sm:text-sm">
                {currentTier.rankName}
              </p>
            </div>
          </div>

          {/* Mobile quick toggle button */}
          <button
            type="button"
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              setExpanded((prev) => !prev)
            }}
            aria-expanded={expanded}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-white lg:hidden"
          >
            <span>Track</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Center: Glowing Progress Bar + Next Reward */}
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="font-mono font-black text-[var(--text-primary)] tabular-nums">
                {seasonXp.toLocaleString('en-US')} XP
              </span>
              {nextTier ? (
                <span className="truncate text-[var(--text-muted)] tabular-nums">
                  · {xpRemaining.toLocaleString('en-US')} XP to Tier {nextTier.tier}
                </span>
              ) : (
                <span className="font-extrabold text-amber-300">· MAX SEASON TIER REACHED</span>
              )}
            </div>

            {nextTier && (
              <span className="inline-flex max-w-full items-center gap-1 truncate rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-200">
                <RewardKindIcon kind={nextTier.rewardKind} className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">Next: {nextTier.rewardTitle}</span>
              </span>
            )}
          </div>

          <div className="relative h-2.5 w-full overflow-hidden rounded-full border border-white/10 bg-[#0d1117]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#00e701] via-emerald-400 to-cyan-400 shadow-[0_0_14px_rgba(0,231,1,0.55)] transition-all duration-500"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>

          {/* Unlocked Rewards Micro Summary */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1 rounded bg-[#0d1117]/80 px-1.5 py-0.5 text-emerald-300">
              <Gift className="h-2.5 w-2.5" />
              {unlockedChests} VIP Chests
            </span>
            <span className="inline-flex items-center gap-1 rounded bg-[#0d1117]/80 px-1.5 py-0.5 text-fuchsia-300">
              <UserCheck className="h-2.5 w-2.5" />
              {unlockedFrames} Neon Frames
            </span>
            <span className="inline-flex items-center gap-1 rounded bg-[#0d1117]/80 px-1.5 py-0.5 text-sky-300">
              <Zap className="h-2.5 w-2.5" />
              {unlockedBoosts} Cashback Boosts
            </span>
            <span className="hidden text-[var(--text-muted)] sm:inline tabular-nums">
              · Vol {formatCompactGc(totalWagered)}
            </span>
          </div>
        </div>

        {/* Right: Actions (Desktop Track Toggle + 1-Click VIP Hub Link) */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              setExpanded((prev) => !prev)
            }}
            aria-expanded={expanded}
            className="hidden items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-extrabold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-white lg:inline-flex"
          >
            <span>{expanded ? 'Hide Track' : 'Tier Track'}</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          <Link
            to="/vip"
            onClick={() => playSound('click')}
            className="gampo-cta-primary inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black tracking-wide lg:flex-initial"
          >
            <Crown className="h-3.5 w-3.5" />
            <span>VIP Rewards</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Collapsible 25-Tier Battle Pass Visual Track Drawer */}
      {expanded && (
        <div
          data-testid="season-pass-track"
          className="border-t border-[var(--border)]/70 bg-[#0d1117]/80 px-3 py-3 sm:px-4"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              Season 1 · Tiers 1–25 Reward Track (Virtual GC &amp; Cosmetics)
            </span>
            <span className="font-mono text-[10px] font-bold text-[#00e701] tabular-nums">
              {currentTier.tier} / {MAX_SEASON_TIER} Unlocked
            </span>
          </div>

          <div className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1.5">
            {SEASON_TIERS.map((tierDef) => {
              const unlocked = seasonXp >= tierDef.xpRequired
              const isCurrent = tierDef.tier === currentTier.tier
              return (
                <div
                  key={tierDef.tier}
                  className={`flex w-[144px] shrink-0 snap-start flex-col justify-between rounded-xl border p-2.5 transition ${
                    isCurrent
                      ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_16px_rgba(0,231,1,0.2)]'
                      : unlocked
                        ? 'border-emerald-400/35 bg-[#121c18]'
                        : 'border-[var(--border)] bg-[#151b23]/80 opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums"
                      style={{
                        backgroundColor: unlocked ? `${tierDef.accent}22` : 'rgba(255,255,255,0.06)',
                        color: unlocked ? tierDef.accent : 'var(--text-muted)',
                      }}
                    >
                      T{tierDef.tier}
                    </span>
                    {unlocked ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[#00e701]/20 px-1.5 py-0.5 text-[9px] font-black text-[#00e701]">
                        <Check className="h-2.5 w-2.5" />
                        {isCurrent ? 'ACTIVE' : 'OPEN'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-[var(--text-muted)]">
                        <Lock className="h-2.5 w-2.5" />
                        {tierDef.xpRequired.toLocaleString('en-US')}
                      </span>
                    )}
                  </div>

                  <div className="mt-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-white/10 bg-[#0d1117]"
                        style={{ color: tierDef.accent }}
                      >
                        <RewardKindIcon kind={tierDef.rewardKind} className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate font-mono text-[10px] font-black text-white">
                        {tierDef.rewardBadge}
                      </span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11px] font-bold leading-snug text-[var(--text-primary)]">
                      {tierDef.rewardTitle}
                    </p>
                  </div>

                  <p className="mt-2 truncate border-t border-white/5 pt-1 text-[9.5px] font-semibold text-[var(--text-muted)]">
                    {tierDef.rankName}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

export default SeasonPassStrip
