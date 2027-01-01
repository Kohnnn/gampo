import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Award,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Coins,
  Crown,
  Flame,
  Gem,
  Gift,
  Infinity as InfinityIcon,
  Layers,
  LayoutGrid,
  Lock,
  Medal,
  Percent,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Timer,
  Trophy,
  Vault,
  Zap,
} from 'lucide-react'
import { formatCredits, formatMultiplier, formatPct, round2 } from '../core/format'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'
import {
  MASTERY_BADGES,
  VIP_TIERS,
  computeMonthlyBoostGc,
  computePendingRakeback,
  computeWeeklyBoostGc,
  evaluateBadgeProgress,
  formatCompactGc,
  getDailyReloadRemainingMs,
  getMonthlyBoostRemainingMs,
  getPrestigeTierDef,
  getUnlockedVipTiers,
  getVipProgress,
  getVipTierById,
  getWeeklyBoostRemainingMs,
  useProgressionStore,
  type MasteryBadgeDef,
  type MasteryBadgeTier,
  type UnlockedRelic,
  type VipTierDef,
  type VipTierGroup,
  type VipTierId,
} from '../core/progressionStore'

const MASTERY_TIER_EMBLEM: Record<
  MasteryBadgeTier,
  { ring: string; bg: string; label: string }
> = {
  bronze: {
    ring: 'border-amber-600/60 shadow-[inset_0_1px_8px_rgba(245,158,11,0.35)]',
    bg: 'from-amber-700/45 via-orange-900/40 to-[#0d1c27]',
    label: 'BRONZE',
  },
  silver: {
    ring: 'border-slate-300/60 shadow-[inset_0_1px_8px_rgba(226,232,240,0.35)]',
    bg: 'from-slate-300/35 via-slate-700/45 to-[#0d1c27]',
    label: 'SILVER',
  },
  gold: {
    ring: 'border-amber-300/70 shadow-[inset_0_1px_10px_rgba(245,196,81,0.45)]',
    bg: 'from-amber-300/40 via-yellow-800/45 to-[#0d1c27]',
    label: 'GOLD',
  },
  platinum: {
    ring: 'border-sky-300/70 shadow-[inset_0_1px_10px_rgba(56,189,248,0.45)]',
    bg: 'from-sky-300/35 via-cyan-900/45 to-[#0d1c27]',
    label: 'PLATINUM',
  },
  diamond: {
    ring: 'border-fuchsia-300/75 shadow-[inset_0_1px_12px_rgba(192,132,252,0.5)]',
    bg: 'from-fuchsia-400/40 via-purple-900/50 to-[#0d1c27]',
    label: 'DIAMOND',
  },
}

const VIP_GROUP_CONFIG: ReadonlyArray<{
  id: VipTierGroup
  title: string
  subtitle: string
  rangeLabel: string
  rakebackRange: string
  accent: string
}> = [
  {
    id: 'core',
    title: 'Core Tiers',
    subtitle: 'Bronze → Silver → Gold',
    rangeLabel: '0 – 15K GC',
    rakebackRange: '5% – 10%',
    accent: '#f5c451',
  },
  {
    id: 'platinum',
    title: 'Platinum Division',
    subtitle: 'Platinum I → Platinum III',
    rangeLabel: '75K – 500K GC',
    rakebackRange: '12% – 14%',
    accent: '#38bdf8',
  },
  {
    id: 'diamond',
    title: 'Diamond Division',
    subtitle: 'Diamond I → Diamond V',
    rangeLabel: '1M – 25M GC',
    rakebackRange: '15% – 19%',
    accent: '#c084fc',
  },
  {
    id: 'obsidian',
    title: 'Obsidian Division',
    subtitle: 'Obsidian I → Obsidian V',
    rangeLabel: '50M – 1B GC',
    rakebackRange: '20% – 24%',
    accent: '#fb7185',
  },
  {
    id: 'prestige',
    title: 'Apex Prestige ★∞',
    subtitle: 'Infinite High-Roller Stars · Every +1B GC',
    rangeLabel: '2B – ∞ GC',
    rakebackRange: '25% Uncapped',
    accent: '#fde047',
  },
]

function MasteryBadgeIcon({ badge }: { badge: MasteryBadgeDef }) {
  const cls = 'h-5 w-5'
  switch (badge.id) {
    case 'first-big-win':
      return <Zap className={cls} style={{ color: badge.accentHex }} />
    case 'first-mega-win':
      return <Flame className={cls} style={{ color: badge.accentHex }} />
    case 'century-club':
      return <Crown className={cls} style={{ color: badge.accentHex }} />
    case 'bonus-hunter':
      return <Layers className={cls} style={{ color: badge.accentHex }} />
    case 'slot-explorer':
      return <Sparkles className={cls} style={{ color: badge.accentHex }} />
    case 'table-strategist':
      return <LayoutGrid className={cls} style={{ color: badge.accentHex }} />
    case 'streak-champion':
      return <CalendarCheck className={cls} style={{ color: badge.accentHex }} />
    case 'relic-collector':
      return <Gem className={cls} style={{ color: badge.accentHex }} />
    default:
      return <Medal className={cls} style={{ color: badge.accentHex }} />
  }
}

const RELIC_TIER_STYLES: Record<
  UnlockedRelic['tier'],
  { label: string; accent: string; border: string; bg: string }
> = {
  mega: {
    label: 'MEGA RELIC',
    accent: '#ff922b',
    border: 'border-orange-400/45',
    bg: 'from-orange-500/15 to-[var(--bg-canvas)]',
  },
  super: {
    label: 'SUPER RELIC',
    accent: '#00e701',
    border: 'border-[#00e701]/45',
    bg: 'from-[#00e701]/14 to-[var(--bg-canvas)]',
  },
  epic: {
    label: 'EPIC RELIC',
    accent: '#99e9f2',
    border: 'border-cyan-300/50',
    bg: 'from-cyan-400/16 via-rose-500/10 to-[var(--bg-canvas)]',
  },
}

function formatDurationHms(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatDurationCompact(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const days = Math.floor(totalSec / 86400)
  const hrs = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  if (days >= 1) {
    return `${days}d ${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`
  }
  return formatDurationHms(ms)
}

export default function VipPage() {
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const balance = useWalletStore((s) => s.balance)
  const history = useWalletStore((s) => s.history)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const claimedRakebackWagered = useProgressionStore((s) => s.claimedRakebackWagered)
  const totalRakebackClaimedGc = useProgressionStore((s) => s.totalRakebackClaimedGc)
  const lastDailyReloadAt = useProgressionStore((s) => s.lastDailyReloadAt)
  const lastWeeklyBoostAt = useProgressionStore((s) => s.lastWeeklyBoostAt)
  const lastMonthlyBoostAt = useProgressionStore((s) => s.lastMonthlyBoostAt)
  const vaultBalanceGc = useProgressionStore((s) => s.vaultBalanceGc)
  const claimedTierBonuses = useProgressionStore((s) => s.claimedTierBonuses)
  const claimedBadges = useProgressionStore((s) => s.claimedBadges)
  const totalStreakClaims = useProgressionStore((s) => s.totalStreakClaims)
  const totalRewardsClaimedGc = useProgressionStore((s) => s.totalRewardsClaimedGc)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const unlockedRelics = useProgressionStore((s) => s.unlockedRelics)

  const claimRakeback = useProgressionStore((s) => s.claimRakeback)
  const claimDailyReload = useProgressionStore((s) => s.claimDailyReload)
  const claimWeeklyBoost = useProgressionStore((s) => s.claimWeeklyBoost)
  const claimMonthlyBoost = useProgressionStore((s) => s.claimMonthlyBoost)
  const claimTierBonus = useProgressionStore((s) => s.claimTierBonus)
  const claimAllTierBonuses = useProgressionStore((s) => s.claimAllTierBonuses)
  const depositToVault = useProgressionStore((s) => s.depositToVault)
  const withdrawFromVault = useProgressionStore((s) => s.withdrawFromVault)
  const claimBadge = useProgressionStore((s) => s.claimBadge)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'info' } | null>(null)
  const [lockAmountInput, setLockAmountInput] = useState('')
  const [releaseAmountInput, setReleaseAmountInput] = useState('')

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const progress = getVipProgress(totalWagered, bonusVipXp)
  const effectiveVolume = progress.effectiveVolumeGc
  const rakeback = computePendingRakeback(totalWagered, claimedRakebackWagered, bonusVipXp)
  const weeklyBoost = computeWeeklyBoostGc(totalWagered, claimedRakebackWagered, bonusVipXp)
  const monthlyBoost = computeMonthlyBoostGc(totalWagered, bonusVipXp)

  const reloadRemainingMs = getDailyReloadRemainingMs(lastDailyReloadAt, nowMs)
  const reloadReady = reloadRemainingMs <= 0
  const weeklyRemainingMs = getWeeklyBoostRemainingMs(lastWeeklyBoostAt, nowMs)
  const weeklyReady = weeklyRemainingMs <= 0
  const monthlyRemainingMs = getMonthlyBoostRemainingMs(lastMonthlyBoostAt, nowMs)
  const monthlyReady = monthlyRemainingMs <= 0

  const unlockedTiers = useMemo(
    () => getUnlockedVipTiers(totalWagered, bonusVipXp),
    [totalWagered, bonusVipXp],
  )
  const claimedSet = useMemo(() => new Set<string>(claimedTierBonuses), [claimedTierBonuses])
  const unclaimedChests = useMemo(
    () => unlockedTiers.filter((tier) => !claimedSet.has(tier.id)),
    [unlockedTiers, claimedSet],
  )
  const totalUnclaimedChestsGc = useMemo(
    () => round2(unclaimedChests.reduce((sum, tier) => sum + tier.levelUpBonusGc, 0)),
    [unclaimedChests],
  )

  // Default open groups: current division + prestige preview (and any group with unclaimed chests)
  const [openGroups, setOpenGroups] = useState<Record<VipTierGroup, boolean>>(() => {
    const initial: Record<VipTierGroup, boolean> = {
      core: false,
      platinum: false,
      diamond: false,
      obsidian: false,
      prestige: true,
    }
    initial[progress.current.group] = true
    return initial
  })

  const prestigePreviewTiers = useMemo<VipTierDef[]>(() => {
    const levels = new Set<number>()
    const currentStar = progress.prestigeLevel
    // Include up to 2 oldest unclaimed Prestige stars so players can claim them individually too
    for (const tier of unclaimedChests) {
      if (tier.prestigeLevel > 0) {
        levels.add(tier.prestigeLevel)
        if (levels.size >= 2) break
      }
    }
    if (currentStar <= 0) {
      levels.add(1)
      levels.add(2)
      levels.add(3)
      levels.add(4)
    } else {
      levels.add(currentStar)
      levels.add(currentStar + 1)
      levels.add(currentStar + 2)
      levels.add(currentStar + 3)
    }
    return Array.from(levels)
      .sort((a, b) => a - b)
      .slice(0, 5)
      .map((lvl) => getPrestigeTierDef(lvl))
  }, [progress.prestigeLevel, unclaimedChests])

  const masteryCards = useMemo(() => {
    const ctx = {
      rounds: history,
      totalStreakClaims,
      unlockedRelicsCount: unlockedRelics.length,
    }
    return MASTERY_BADGES.map((badge) => ({
      badge,
      progress: evaluateBadgeProgress(badge, ctx),
      claimed: claimedBadges.includes(badge.id),
    }))
  }, [history, totalStreakClaims, unlockedRelics.length, claimedBadges])

  const masteryClaimedCount = masteryCards.filter((c) => c.claimed).length
  const masteryReadyCount = masteryCards.filter((c) => c.progress.unlocked && !c.claimed).length

  const ringRadius = 54
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringOffset = ringCircumference * (1 - progress.progressPct / 100)

  const celebrate = () => {
    playSound('win')
    if (!reducedMotion) {
      confetti({
        particleCount: 70,
        spread: 72,
        origin: { y: 0.5 },
        colors: ['#00e701', '#f5c451', '#c084fc', '#fde047'],
      })
    }
  }

  const handleClaimRakeback = () => {
    const res = claimRakeback(Date.now())
    if (res.ok) {
      celebrate()
      setFeedback({
        text: `Claimed +${formatCompactGc(res.amountGc)} (${formatCredits(res.amountGc)}) uncapped virtual rakeback!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'No rakeback ready yet.', tone: 'info' })
    }
  }

  const handleClaimDailyReload = () => {
    const now = Date.now()
    const res = claimDailyReload(now)
    setNowMs(now)
    if (res.ok) {
      celebrate()
      setFeedback({
        text: `${progress.current.name} Daily Reload claimed: +${formatCompactGc(res.amountGc)} added to bankroll!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Daily reload is cooling down.', tone: 'info' })
    }
  }

  const handleClaimWeeklyBoost = () => {
    const now = Date.now()
    const res = claimWeeklyBoost(now)
    setNowMs(now)
    if (res.ok) {
      celebrate()
      setFeedback({
        text: `${progress.current.name} Weekly VIP Boost claimed: +${formatCompactGc(res.amountGc)} added to bankroll!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Weekly VIP boost is cooling down.', tone: 'info' })
    }
  }

  const handleClaimMonthlyBoost = () => {
    const now = Date.now()
    const res = claimMonthlyBoost(now)
    setNowMs(now)
    if (res.ok) {
      celebrate()
      setFeedback({
        text: `${progress.current.name} Monthly VIP Boost claimed: +${formatCompactGc(res.amountGc)} added to bankroll!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Monthly VIP boost is cooling down.', tone: 'info' })
    }
  }

  const handleClaimChest = (tierId: VipTierId) => {
    const now = Date.now()
    const res = claimTierBonus(tierId, now)
    if (res.ok) {
      const tier = getVipTierById(tierId)
      setFeedback({
        text: `${tier?.name ?? 'VIP'} Level-Up Chest opened: +${formatCompactGc(res.amountGc)}!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Chest not yet available.', tone: 'info' })
    }
  }

  const handleClaimAllChests = () => {
    const res = claimAllTierBonuses(Date.now())
    if (res.ok) {
      celebrate()
      setFeedback({
        text: `Opened ${res.claimedCount} VIP Level-Up Chest${res.claimedCount === 1 ? '' : 's'} for +${formatCompactGc(res.totalGc)}!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: 'All currently unlocked VIP chests have been claimed.', tone: 'info' })
    }
  }

  const handleLockInVault = (amountGc: number) => {
    const res = depositToVault(amountGc, Date.now())
    if (res.ok) {
      playSound('chip')
      setLockAmountInput('')
      setFeedback({
        text: `Locked ${formatCompactGc(res.amountGc)} in your VIP Practice Vault (Vault balance: ${formatCompactGc(res.vaultBalanceGc)}).`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Unable to lock GC in Vault.', tone: 'info' })
    }
  }

  const handleReleaseFromVault = (amountGc: number) => {
    const res = withdrawFromVault(amountGc, Date.now())
    if (res.ok) {
      playSound('chip')
      setReleaseAmountInput('')
      setFeedback({
        text: `Released ${formatCompactGc(res.amountGc)} back into your active practice bankroll.`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Unable to release GC from Vault.', tone: 'info' })
    }
  }

  const handleClaimBadge = (badge: MasteryBadgeDef) => {
    const res = claimBadge(badge.id, badge.rewardGc, badge.vipXpReward)
    if (res.ok) {
      if (badge.rewardGc < 600) celebrate()
      setFeedback({
        text: `Mastery Badge "${badge.title}" claimed: +${formatCredits(badge.rewardGc)} & +${badge.vipXpReward} VIP XP!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Mastery badge already claimed.', tone: 'info' })
    }
  }

  const toggleGroup = (groupId: VipTierGroup) => {
    playSound('click')
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }

  const allGroupsExpanded = VIP_GROUP_CONFIG.every((g) => openGroups[g.id])
  const toggleAllGroups = () => {
    playSound('click')
    const nextVal = !allGroupsExpanded
    setOpenGroups({
      core: nextVal,
      platinum: nextVal,
      diamond: nextVal,
      obsidian: nextVal,
      prestige: nextVal,
    })
  }

  const renderTierCard = (tier: VipTierDef) => {
    const isCurrent = tier.id === progress.current.id
    const isUnlocked = effectiveVolume >= tier.minWagered
    const isClaimed = claimedSet.has(tier.id)
    return (
      <article
        key={tier.id}
        className={`relative flex flex-col justify-between rounded-2xl border p-4 transition ${
          isCurrent
            ? 'border-[#00e701]/75 bg-gradient-to-b from-[#00e701]/12 to-[var(--bg-panel)] shadow-[0_0_26px_rgba(0,231,1,0.16)]'
            : isUnlocked
              ? 'border-white/15 bg-[var(--bg-panel)]'
              : 'border-[var(--border)] bg-[var(--bg-panel)]/65 opacity-85'
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <span
              className={`grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br ${tier.badgeBg} ring-1 ring-white/10`}
            >
              {tier.prestigeLevel > 0 ? (
                <Sparkles className="h-5 w-5" style={{ color: tier.accent }} />
              ) : (
                <Crown className="h-5 w-5" style={{ color: tier.accent }} />
              )}
            </span>
            {isCurrent ? (
              <span className="rounded-full bg-[#00e701] px-2 py-0.5 text-[10px] font-black uppercase text-[#04180b]">
                Current
              </span>
            ) : isUnlocked ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Unlocked
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                <Lock className="h-3 w-3" />
                Locked
              </span>
            )}
          </div>

          <h3 className="mt-3 text-base font-black" style={{ color: tier.accent }}>
            {tier.name}
          </h3>
          <p
            title={formatCredits(tier.minWagered)}
            className="font-mono text-xs font-bold text-[var(--text-muted)] tabular-nums"
          >
            {formatCompactGc(tier.minWagered)} wagered
          </p>

          <div className="mt-3 space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Rakeback</span>
              <strong className="font-mono font-black text-[#00e701]">
                {formatPct(tier.rakebackPct)}
              </strong>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Daily Reload</span>
              <strong
                title={formatCredits(tier.dailyReloadGc)}
                className="font-mono font-black text-sky-300 tabular-nums"
              >
                {formatCompactGc(tier.dailyReloadGc)}
              </strong>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">Level Chest</span>
              <strong
                title={formatCredits(tier.levelUpBonusGc)}
                className="font-mono font-black text-[var(--accent-gold)] tabular-nums"
              >
                {formatCompactGc(tier.levelUpBonusGc)}
              </strong>
            </div>
          </div>

          <ul className="mt-3 space-y-1.5 text-[11px] text-[var(--text-secondary)]">
            {tier.perks.map((perk) => (
              <li key={perk} className="flex items-start gap-1.5">
                <Sparkles
                  className="mt-0.5 h-3 w-3 shrink-0"
                  style={{ color: tier.accent }}
                />
                <span>{perk}</span>
              </li>
            ))}
          </ul>
        </div>

        <button
          type="button"
          disabled={!isUnlocked || isClaimed}
          onClick={() => handleClaimChest(tier.id)}
          title={isUnlocked ? formatCredits(tier.levelUpBonusGc) : `Unlock at ${formatCredits(tier.minWagered)}`}
          className={`mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${
            isClaimed
              ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : isUnlocked
                ? 'bg-[#00e701] text-[#04180b] hover:brightness-110'
                : 'border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
          } disabled:cursor-not-allowed`}
        >
          {isClaimed ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Chest Claimed
            </>
          ) : isUnlocked ? (
            <>
              <Gift className="h-3.5 w-3.5" />
              Claim +{formatCompactGc(tier.levelUpBonusGc)}
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5" />
              Locked
            </>
          )}
        </button>
      </article>
    )
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* Luxury Infinite High-Roller VIP Hero with Live Progress Ring */}
      <section className="relative overflow-hidden rounded-3xl border border-[var(--accent-gold)]/30 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.12),transparent_55%),var(--bg-panel)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/12 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-[var(--accent-gold)]">
                <Crown className="h-3.5 w-3.5" />
                GamPo Infinite VIP Club
              </div>
              {progress.prestigeLevel > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-yellow-300/60 bg-yellow-400/15 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-yellow-200">
                  <Sparkles className="h-3.5 w-3.5" />
                  Prestige ★{progress.prestigeLevel}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  <InfinityIcon className="h-3.5 w-3.5 text-[#fde047]" />
                  16 Tiers + Prestige ★∞
                </span>
              )}
            </div>

            <h1 className="text-3xl font-black tracking-tight sm:text-4xl">
              <span style={{ color: progress.current.accent }}>{progress.current.name}</span>
              <span className="ml-2.5 inline-block text-lg font-extrabold text-[#00e701] tabular-nums">
                {formatPct(progress.current.rakebackPct)} Uncapped Rakeback
              </span>
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
              Unlimited virtual high-roller progression from Bronze through Obsidian V into endless{' '}
              <strong className="text-yellow-200">Apex Prestige ★∞</strong>. Unlock uncapped
              virtual rakeback up to 25%, tier-scaled daily reloads, weekly/monthly boosts, and
              million-GC chests.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs">
              <span
                title={formatCredits(totalWagered)}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-bold tabular-nums"
              >
                Wagered:{' '}
                <strong className="text-white">{formatCompactGc(totalWagered)}</strong>
              </span>
              <span
                title={`+${bonusVipXp.toLocaleString('en-US')} Bonus VIP XP`}
                className="rounded-xl border border-sky-400/35 bg-sky-500/10 px-3 py-2 font-bold tabular-nums"
              >
                Bonus VIP XP:{' '}
                <strong className="text-sky-300">+{formatCompactGc(bonusVipXp, false)}</strong>
              </span>
              <span
                title={formatCredits(balance)}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-bold tabular-nums"
              >
                Bankroll:{' '}
                <strong className="text-[#00e701]">{formatCompactGc(balance)}</strong>
              </span>
              <span
                title={formatCredits(vaultBalanceGc)}
                className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 font-bold tabular-nums"
              >
                Vault:{' '}
                <strong className="text-amber-300">{formatCompactGc(vaultBalanceGc)}</strong>
              </span>
              <span
                title={formatCredits(totalRewardsClaimedGc)}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-bold tabular-nums"
              >
                Claimed:{' '}
                <strong className="text-[var(--accent-gold)]">
                  {formatCompactGc(totalRewardsClaimedGc)}
                </strong>
              </span>
            </div>
          </div>

          {/* Live Animated SVG Progress Ring — NEVER dead-ends */}
          <div className="flex shrink-0 items-center gap-4 self-start rounded-2xl border border-white/10 bg-[var(--bg-canvas)]/85 p-4 backdrop-blur-sm lg:self-center">
            <div className="relative flex h-32 w-32 items-center justify-center">
              <svg
                viewBox="0 0 128 128"
                className="h-full w-full -rotate-90"
                aria-label="VIP tier progress ring"
              >
                <circle
                  cx="64"
                  cy="64"
                  r={ringRadius}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="10"
                />
                <circle
                  cx="64"
                  cy="64"
                  r={ringRadius}
                  fill="none"
                  stroke={progress.current.accent}
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  style={{ transition: 'stroke-dashoffset 0.55s ease-out' }}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                <Crown className="h-5 w-5" style={{ color: progress.current.accent }} />
                <span className="mt-0.5 font-mono text-lg font-black tabular-nums">
                  {progress.progressPct.toFixed(1).replace(/\.0$/, '')}%
                </span>
                <span className="max-w-[82px] truncate text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  To {progress.next.name}
                </span>
              </div>
            </div>

            <div className="min-w-[152px] space-y-1.5 text-xs">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Next Milestone
              </p>
              <p className="text-base font-black" style={{ color: progress.next.accent }}>
                {progress.next.name}
              </p>
              <p
                title={formatCredits(progress.remainingGc)}
                className="text-[11px] text-[var(--text-secondary)] tabular-nums"
              >
                {formatCompactGc(progress.remainingGc)} remaining
              </p>
              <p
                title={formatCredits(progress.next.levelUpBonusGc)}
                className="text-[11px] font-bold text-[var(--accent-gold)] tabular-nums"
              >
                +{formatCompactGc(progress.next.levelUpBonusGc)} Chest
              </p>
              <p className="text-[10px] font-bold text-[#00e701] tabular-nums">
                {formatPct(progress.next.rakebackPct)} Rakeback ·{' '}
                {formatCompactGc(progress.next.dailyReloadGc)}/day
              </p>
            </div>
          </div>
        </div>

        {/* Full-Width Tier Progress Bar */}
        <div className="mt-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span style={{ color: progress.current.accent }} title={formatCredits(progress.current.minWagered)}>
              {progress.current.name} ({formatCompactGc(progress.current.minWagered)})
            </span>
            <span
              title={`${formatCredits(effectiveVolume)} / ${formatCredits(progress.next.minWagered)}`}
              className="text-[var(--text-secondary)] tabular-nums"
            >
              {formatCompactGc(effectiveVolume)} / {formatCompactGc(progress.next.minWagered)} (
              {progress.next.name})
            </span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-[var(--bg-canvas)] ring-1 ring-white/10">
            <motion.div
              initial={reducedMotion ? false : { width: 0 }}
              animate={{ width: `${progress.progressPct}%` }}
              transition={{ duration: 0.55, ease: 'easeOut' }}
              className="h-full rounded-full bg-gradient-to-r from-[#00e701] via-[var(--accent-gold)] to-fuchsia-400"
            />
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold ${
              feedback.tone === 'success'
                ? 'border-[#00e701]/45 bg-[#00e701]/12 text-[#00e701]'
                : 'border-sky-400/35 bg-sky-500/10 text-sky-200'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}
      </section>

      {/* 4 High-Roller Virtual Reward Cards (2×2 / 4-col responsive grid) */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Uncapped Virtual Rakeback */}
        <article className="flex flex-col justify-between rounded-2xl border border-[#00e701]/35 bg-[var(--bg-panel)] p-5 shadow-lg">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#00e701]/15 text-[#00e701]">
                <Percent className="h-5 w-5" />
              </span>
              <span className="rounded-full bg-[#00e701]/15 px-2.5 py-1 font-mono text-[11px] font-black text-[#00e701]">
                {formatPct(rakeback.tier.rakebackPct)} · Uncapped
              </span>
            </div>
            <h2 className="mt-4 text-base font-black text-white">Uncapped Virtual Rakeback</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Zero cap — earn full {formatPct(rakeback.tier.rakebackPct)} back on all unclaimed
              practice volume (scales up to 25% at Apex Prestige).
            </p>
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Unclaimed Volume</span>
                <span
                  title={formatCredits(rakeback.unclaimedVolumeGc)}
                  className="font-mono font-bold text-slate-200 tabular-nums"
                >
                  {formatCompactGc(rakeback.unclaimedVolumeGc)}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">Ready</span>
                <strong
                  title={formatCredits(rakeback.rakebackGc)}
                  className="font-mono text-lg font-black text-[#00e701] tabular-nums"
                >
                  {formatCompactGc(rakeback.rakebackGc)}
                </strong>
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <button
              type="button"
              disabled={rakeback.rakebackGc < 0.01}
              onClick={handleClaimRakeback}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#00e701] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.22)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Coins className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {rakeback.rakebackGc >= 0.01
                  ? `Claim +${formatCompactGc(rakeback.rakebackGc)}`
                  : 'Claim Rakeback'}
              </span>
            </button>
            <p
              title={formatCredits(totalRakebackClaimedGc)}
              className="text-center text-[10px] text-[var(--text-muted)] tabular-nums"
            >
              Lifetime claimed: {formatCompactGc(totalRakebackClaimedGc)}
            </p>
          </div>
        </article>

        {/* Card 2: Tier-Scaled Daily Practice Reload */}
        <article className="flex flex-col justify-between rounded-2xl border border-[var(--accent-gold)]/35 bg-[var(--bg-panel)] p-5 shadow-lg">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]">
                <RefreshCw className="h-5 w-5" />
              </span>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-black ${
                  reloadReady
                    ? 'bg-[#00e701]/20 text-[#00e701]'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                }`}
              >
                {reloadReady ? 'Ready Now' : '24h Cooldown'}
              </span>
            </div>
            <h2 className="mt-4 text-base font-black text-white">Tier-Scaled Daily Reload</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Daily complimentary practice refill scaled directly to your{' '}
              <strong style={{ color: progress.current.accent }}>{progress.current.name}</strong>{' '}
              tier.
            </p>
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">Tier Grant</span>
                <strong
                  title={formatCredits(progress.current.dailyReloadGc)}
                  className="font-mono text-lg font-black text-[var(--accent-gold)] tabular-nums"
                >
                  +{formatCompactGc(progress.current.dailyReloadGc)}
                </strong>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <Timer className="h-3.5 w-3.5" />
                  Status
                </span>
                <span className="font-mono font-bold text-slate-200 tabular-nums">
                  {reloadReady ? 'Available now' : formatDurationHms(reloadRemainingMs)}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={!reloadReady}
            onClick={handleClaimDailyReload}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ffce00] to-[#d49b27] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-[#0f212e] shadow-[0_0_20px_rgba(245,196,81,0.22)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {reloadReady
                ? `Claim +${formatCompactGc(progress.current.dailyReloadGc)}`
                : `In ${formatDurationHms(reloadRemainingMs)}`}
            </span>
          </button>
        </article>

        {/* Card 3: Weekly & Monthly VIP Boosts */}
        <article className="flex flex-col justify-between rounded-2xl border border-sky-400/35 bg-[var(--bg-panel)] p-5 shadow-lg">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-sky-400/15 text-sky-300">
                <CalendarClock className="h-5 w-5" />
              </span>
              <span className="rounded-full bg-sky-400/15 px-2.5 py-1 text-[11px] font-black text-sky-200">
                {(weeklyReady ? 1 : 0) + (monthlyReady ? 1 : 0)} / 2 Ready
              </span>
            </div>
            <h2 className="mt-4 text-base font-black text-white">Weekly & Monthly Boosts</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Massive 7-day (5× reload + 1% bonus) and 30-day (15× reload) high-roller virtual
              practice drops.
            </p>

            <div className="mt-3.5 space-y-2">
              {/* Weekly Boost Row */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="block text-[10px] font-black uppercase tracking-wider text-sky-300">
                      Weekly Boost (7d)
                    </span>
                    <strong
                      title={formatCredits(weeklyBoost.amountGc)}
                      className="font-mono text-sm font-black text-white tabular-nums"
                    >
                      +{formatCompactGc(weeklyBoost.amountGc)}
                    </strong>
                  </div>
                  <button
                    type="button"
                    disabled={!weeklyReady}
                    onClick={handleClaimWeeklyBoost}
                    className="rounded-lg bg-sky-400 px-2.5 py-1.5 text-[11px] font-black text-[#041825] transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-[var(--bg-panel)] disabled:text-[var(--text-muted)]"
                  >
                    {weeklyReady ? 'Claim' : formatDurationCompact(weeklyRemainingMs)}
                  </button>
                </div>
              </div>

              {/* Monthly Boost Row */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="block text-[10px] font-black uppercase tracking-wider text-amber-300">
                      Monthly Boost (30d)
                    </span>
                    <strong
                      title={formatCredits(monthlyBoost.amountGc)}
                      className="font-mono text-sm font-black text-white tabular-nums"
                    >
                      +{formatCompactGc(monthlyBoost.amountGc)}
                    </strong>
                  </div>
                  <button
                    type="button"
                    disabled={!monthlyReady}
                    onClick={handleClaimMonthlyBoost}
                    className="rounded-lg bg-amber-400 px-2.5 py-1.5 text-[11px] font-black text-[#1c1303] transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-[var(--bg-panel)] disabled:text-[var(--text-muted)]"
                  >
                    {monthlyReady ? 'Claim' : formatDurationCompact(monthlyRemainingMs)}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </article>

        {/* Card 4: Level-Up Chests + Claim All Chests */}
        <article className="flex flex-col justify-between rounded-2xl border border-fuchsia-400/35 bg-[var(--bg-panel)] p-5 shadow-lg">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-fuchsia-400/15 text-fuchsia-300">
                <Gift className="h-5 w-5" />
              </span>
              <span className="rounded-full bg-fuchsia-400/15 px-2.5 py-1 text-[11px] font-black text-fuchsia-200 tabular-nums">
                {unclaimedChests.length} Ready
              </span>
            </div>
            <h2 className="mt-4 text-base font-black text-white">Level-Up Chests</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Sweep every unlocked named and Apex Prestige ★N level-up chest in a single click!
            </p>
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Chests Claimed</span>
                <span className="font-mono font-bold text-slate-200 tabular-nums">
                  {claimedTierBonuses.length} / {unlockedTiers.length} unlocked
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  {unclaimedChests.length > 0 ? 'Unclaimed Pool' : 'Next Chest'}
                </span>
                <strong
                  title={
                    unclaimedChests.length > 0
                      ? formatCredits(totalUnclaimedChestsGc)
                      : formatCredits(progress.next.levelUpBonusGc)
                  }
                  className="font-mono text-lg font-black text-fuchsia-300 tabular-nums"
                >
                  +
                  {unclaimedChests.length > 0
                    ? formatCompactGc(totalUnclaimedChestsGc)
                    : formatCompactGc(progress.next.levelUpBonusGc)}
                </strong>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={unclaimedChests.length === 0}
            onClick={handleClaimAllChests}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-300/60 bg-fuchsia-500/25 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-fuchsia-50 shadow-[0_0_20px_rgba(217,70,239,0.2)] transition hover:bg-fuchsia-500/40 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Gift className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {unclaimedChests.length > 1
                ? `Claim All ${unclaimedChests.length} Chests (+${formatCompactGc(totalUnclaimedChestsGc)})`
                : unclaimedChests.length === 1
                  ? `Claim ${unclaimedChests[0].name} Chest`
                  : `Unlock at ${formatCompactGc(progress.next.minWagered)}`}
            </span>
          </button>
        </article>
      </section>

      {/* Sleek VIP Practice Vault Card */}
      <section className="rounded-3xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.1),transparent_55%),var(--bg-panel)] p-5 shadow-lg sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-amber-300/45 bg-amber-400/15 text-amber-300">
              <Vault className="h-6 w-6" />
            </span>
            <div>
              <div className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.2em] text-amber-300">
                <Lock className="h-3.5 w-3.5" />
                Protected Virtual Bankroll Safe
              </div>
              <h2 className="mt-0.5 text-xl font-black tracking-tight text-white">
                VIP Practice Vault
              </h2>
              <p className="mt-1 max-w-2xl text-xs text-[var(--text-secondary)]">
                Set aside million-GC virtual practice profits safely outside your active betting
                bankroll. Vault moves are instant and never alter your wager volume or session P&L.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div
              title={formatCredits(vaultBalanceGc)}
              className="rounded-2xl border border-amber-400/45 bg-[var(--bg-canvas)] px-4 py-2.5"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-300">
                Locked in Vault
              </span>
              <strong className="font-mono text-lg font-black text-amber-200 tabular-nums">
                {formatCompactGc(vaultBalanceGc)}
              </strong>
            </div>
            <div
              title={formatCredits(balance)}
              className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] px-4 py-2.5"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Active Bankroll
              </span>
              <strong className="font-mono text-lg font-black text-[#00e701] tabular-nums">
                {formatCompactGc(balance)}
              </strong>
            </div>
            <div
              title={formatCredits(balance + vaultBalanceGc)}
              className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] px-4 py-2.5"
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Combined Virtual GC
              </span>
              <strong className="font-mono text-lg font-black text-white tabular-nums">
                {formatCompactGc(balance + vaultBalanceGc)}
              </strong>
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {/* Lock in Vault Panel */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-2 text-sm font-black text-white">
                <ArrowDownToLine className="h-4 w-4 text-amber-300" />
                Lock in Vault
              </h3>
              <span className="font-mono text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                Avail: {formatCompactGc(balance)}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-4 gap-2">
              {[0.1, 0.25, 0.5, 0.75].map((ratio) => {
                const pctLabel = `${Math.round(ratio * 100)}%`
                const amt = round2(balance * ratio)
                return (
                  <button
                    key={pctLabel}
                    type="button"
                    disabled={amt < 0.01}
                    onClick={() => handleLockInVault(amt)}
                    title={formatCredits(amt)}
                    className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-2 py-2 font-mono text-xs font-black text-amber-200 transition hover:border-amber-300 hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {pctLabel}
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="number"
                min={0}
                step="any"
                value={lockAmountInput}
                onChange={(e) => setLockAmountInput(e.target.value)}
                placeholder="Custom GC amount…"
                aria-label="Custom virtual GC amount to lock in Vault"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 font-mono text-xs font-bold text-white outline-none placeholder:text-[var(--text-muted)] focus:border-amber-400/60"
              />
              <button
                type="button"
                disabled={!lockAmountInput || Number(lockAmountInput) <= 0 || balance <= 0}
                onClick={() => handleLockInVault(Number(lockAmountInput))}
                className="shrink-0 rounded-xl bg-amber-400 px-4 py-2 text-xs font-black uppercase tracking-wider text-[#1a1203] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Lock in Vault
              </button>
            </div>
          </div>

          {/* Release to Bankroll Panel */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-2 text-sm font-black text-white">
                <ArrowUpFromLine className="h-4 w-4 text-[#00e701]" />
                Release to Bankroll
              </h3>
              <span className="font-mono text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                In Vault: {formatCompactGc(vaultBalanceGc)}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {[0.25, 0.5, 1].map((ratio) => {
                const pctLabel = ratio === 1 ? '100%' : `${Math.round(ratio * 100)}%`
                const amt = ratio === 1 ? vaultBalanceGc : round2(vaultBalanceGc * ratio)
                return (
                  <button
                    key={pctLabel}
                    type="button"
                    disabled={amt < 0.01}
                    onClick={() => handleReleaseFromVault(amt)}
                    title={formatCredits(amt)}
                    className="rounded-xl border border-[#00e701]/30 bg-[#00e701]/10 px-2 py-2 font-mono text-xs font-black text-[#00e701] transition hover:border-[#00e701] hover:bg-[#00e701]/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {pctLabel}
                  </button>
                )
              })}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="number"
                min={0}
                step="any"
                value={releaseAmountInput}
                onChange={(e) => setReleaseAmountInput(e.target.value)}
                placeholder="Custom GC amount…"
                aria-label="Custom virtual GC amount to release to bankroll"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 font-mono text-xs font-bold text-white outline-none placeholder:text-[var(--text-muted)] focus:border-[#00e701]/60"
              />
              <button
                type="button"
                disabled={!releaseAmountInput || Number(releaseAmountInput) <= 0 || vaultBalanceGc <= 0}
                onClick={() => handleReleaseFromVault(Number(releaseAmountInput))}
                className="shrink-0 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Release to Bankroll
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Full 16-Tier + Infinite Apex Prestige Collapsible Ladder */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-black tracking-tight text-white">
              16-Tier VIP Ladder + Infinite Apex Prestige ★∞
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Bronze → Platinum III → Diamond V → Obsidian V → Endless Apex Prestige Stars
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleAllGroups}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
            >
              {allGroupsExpanded ? 'Collapse All' : 'Expand All Divisions'}
            </button>
            <Link
              to="/missions"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[#00e701]/50 hover:text-white"
            >
              Scaled Missions →
            </Link>
          </div>
        </div>

        <div className="space-y-3">
          {VIP_GROUP_CONFIG.map((group) => {
            const isOpen = openGroups[group.id]
            const groupTiers =
              group.id === 'prestige'
                ? prestigePreviewTiers
                : VIP_TIERS.filter((tier) => tier.group === group.id)
            const unlockedInGroup =
              group.id === 'prestige'
                ? progress.prestigeLevel
                : groupTiers.filter((t) => effectiveVolume >= t.minWagered).length
            const unclaimedInGroup =
              group.id === 'prestige'
                ? unclaimedChests.filter((t) => t.prestigeLevel > 0).length
                : groupTiers.filter(
                    (t) => effectiveVolume >= t.minWagered && !claimedSet.has(t.id),
                  ).length
            const hasCurrent = progress.current.group === group.id

            return (
              <div
                key={group.id}
                className={`overflow-hidden rounded-2xl border transition ${
                  hasCurrent
                    ? 'border-white/25 bg-[var(--bg-panel)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]/80'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={isOpen}
                  className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-white/[0.02]"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10"
                      style={{ backgroundColor: `${group.accent}20`, color: group.accent }}
                    >
                      {group.id === 'prestige' ? (
                        <InfinityIcon className="h-5 w-5" />
                      ) : (
                        <Crown className="h-4 w-4" />
                      )}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-black" style={{ color: group.accent }}>
                          {group.title}
                        </h3>
                        {hasCurrent && (
                          <span className="rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black uppercase text-[#00e701]">
                            Your Division
                          </span>
                        )}
                        {unclaimedInGroup > 0 && (
                          <span className="rounded-full bg-fuchsia-500/25 px-2 py-0.5 text-[10px] font-black text-fuchsia-200 tabular-nums">
                            {unclaimedInGroup} Chest{unclaimedInGroup === 1 ? '' : 's'} Ready
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {group.subtitle} · {group.rangeLabel} · {group.rakebackRange} Rakeback
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                      {group.id === 'prestige'
                        ? progress.prestigeLevel > 0
                          ? `★${progress.prestigeLevel} Unlocked`
                          : '∞ Stars'
                        : `${unlockedInGroup} / ${groupTiers.length} Unlocked`}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-[var(--border)] bg-[var(--bg-canvas)]/45 p-4">
                    {group.id === 'prestige' && (
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-yellow-300/35 bg-gradient-to-r from-yellow-400/12 via-fuchsia-500/10 to-transparent p-4">
                        <div>
                          <p className="text-xs font-black uppercase tracking-wider text-yellow-200">
                            Endless Apex Prestige Scaling Formula
                          </p>
                          <p className="mt-1 text-xs text-[var(--text-secondary)]">
                            Beyond Obsidian V (1B GC), every additional{' '}
                            <strong className="text-white">+1B GC</strong> unlocks the next{' '}
                            <strong className="text-yellow-200">Apex Prestige ★N</strong> forever:
                            locked-in <strong className="text-[#00e701]">25% uncapped rakeback</strong>
                            , <strong className="text-sky-300">2M + N×500K GC</strong> Daily Reload,
                            and <strong className="text-[var(--accent-gold)]">35M + N×10M GC</strong>{' '}
                            Level-Up Chest!
                          </p>
                        </div>
                        <span className="shrink-0 rounded-xl border border-yellow-300/40 bg-yellow-300/10 px-3 py-1.5 font-mono text-xs font-black text-yellow-200">
                          NO MAX CAP · ★∞
                        </span>
                      </div>
                    )}

                    <div
                      className={`grid gap-3.5 ${
                        groupTiers.length <= 3
                          ? 'md:grid-cols-3'
                          : groupTiers.length === 4
                            ? 'sm:grid-cols-2 lg:grid-cols-4'
                            : 'sm:grid-cols-2 lg:grid-cols-5'
                      }`}
                    >
                      {groupTiers.map((tier) => renderTierCard(tier))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Milestone Mastery Badges Wall */}
      <section
        id="mastery-wall"
        className="space-y-4 rounded-3xl border border-[var(--accent-gold)]/25 bg-[radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.08),transparent_55%),var(--bg-panel)] p-5 shadow-lg sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-[var(--accent-gold)]">
              <Medal className="h-4 w-4" />
              Milestone Mastery Badges Wall
            </div>
            <h2 className="mt-1 text-xl font-black tracking-tight text-white">
              8 Permanent Collectible Emblems
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Unlock permanent mastery emblems across multipliers, volume, slots, tables, streaks,
              and relics. Badges worth 600+ GC open a Bonus Multiplier Chest!
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {masteryReadyCount > 0 && (
              <span className="rounded-xl border border-[#00e701]/45 bg-[#00e701]/15 px-3 py-1.5 font-mono text-xs font-black text-[#00e701] tabular-nums">
                {masteryReadyCount} Ready to Claim
              </span>
            )}
            <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
              {masteryClaimedCount} / {MASTERY_BADGES.length} Claimed
            </span>
          </div>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {masteryCards.map(({ badge, progress: bp, claimed }) => {
            const emblem = MASTERY_TIER_EMBLEM[badge.tier]
            return (
              <article
                key={badge.id}
                className={`relative flex flex-col justify-between rounded-2xl border p-4 transition ${
                  claimed
                    ? 'border-emerald-400/40 bg-gradient-to-b from-emerald-500/10 to-[var(--bg-canvas)]'
                    : bp.unlocked
                      ? 'border-[var(--accent-gold)]/65 bg-gradient-to-b from-[var(--accent-gold)]/12 to-[var(--bg-canvas)] shadow-[0_0_24px_rgba(245,196,81,0.14)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/85'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl border bg-gradient-to-br ${emblem.ring} ${emblem.bg}`}
                    >
                      <MasteryBadgeIcon badge={badge} />
                    </div>
                    {claimed ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Claimed
                      </span>
                    ) : bp.unlocked ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#00e701]/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                        <Sparkles className="h-3 w-3" />
                        Unlocked
                      </span>
                    ) : (
                      <span className="rounded-full border border-white/10 bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                        {bp.pct}%
                      </span>
                    )}
                  </div>

                  <h3 className="mt-3 text-sm font-black text-white">{badge.title}</h3>
                  <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
                    {badge.description}
                  </p>

                  {/* Live progress bar */}
                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold tabular-nums">
                      <span className="text-[var(--text-muted)]">Progress</span>
                      <span className={bp.unlocked ? 'text-[#00e701]' : 'text-slate-200'}>
                        {Math.min(bp.current, bp.target)} / {bp.target}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-panel)] ring-1 ring-white/5">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${bp.pct}%`,
                          backgroundColor: claimed
                            ? '#10b981'
                            : bp.unlocked
                              ? '#00e701'
                              : badge.accentHex,
                        }}
                      />
                    </div>
                  </div>

                  {/* Reward tags */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-black tabular-nums">
                    <span className="rounded-md border border-[#00e701]/30 bg-[#00e701]/10 px-2 py-0.5 text-[#00e701]">
                      +{formatCredits(badge.rewardGc)}
                    </span>
                    <span className="rounded-md border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-sky-300">
                      +{badge.vipXpReward} VIP XP
                    </span>
                  </div>
                </div>

                <div className="mt-3.5">
                  {claimed ? (
                    <button
                      type="button"
                      disabled
                      className="flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-black text-emerald-300"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Claimed
                    </button>
                  ) : bp.unlocked ? (
                    <button
                      type="button"
                      onClick={() => handleClaimBadge(badge)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00e701] px-3 py-2 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_18px_rgba(0,231,1,0.28)] transition hover:brightness-110"
                    >
                      <Gift className="h-3.5 w-3.5" />
                      Claim +{formatCredits(badge.rewardGc)}
                    </button>
                  ) : (
                    <Link
                      to={badge.playRoute}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                    >
                      <Lock className="h-3 w-3" />
                      {badge.playLabel} →
                    </Link>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      </section>

      {/* Trophy Relics Vault */}
      <section className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-[var(--accent-gold)]">
              <Award className="h-4 w-4" />
              Trophy Relics Vault
            </div>
            <h2 className="mt-1 text-xl font-black tracking-tight text-white">
              Unlocked Milestone Relics
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Hit Mega (35×+), Super (75×+), or Epic (150×+) wins to mint permanent Trophy Relics,
              bonus GC drops, and Bonus VIP XP.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
              {unlockedRelics.length} Relic{unlockedRelics.length === 1 ? '' : 's'}
            </span>
            <Link
              to="/insights"
              className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
            >
              Analytics →
            </Link>
          </div>
        </div>

        {unlockedRelics.length === 0 ? (
          <div className="grid gap-3 md:grid-cols-3">
            {[
              {
                tier: 'mega' as const,
                title: 'Golden Crown',
                req: '35×+ Multiplier',
                drop: '+150 GC · +150 VIP XP',
              },
              {
                tier: 'super' as const,
                title: 'Emerald Nova',
                req: '75×+ Multiplier',
                drop: '+400 GC · +450 VIP XP',
              },
              {
                tier: 'epic' as const,
                title: 'Imperial Sovereign',
                req: '150×+ Multiplier',
                drop: '+1,000 GC · +1,200 VIP XP',
              },
            ].map((preview) => {
              const style = RELIC_TIER_STYLES[preview.tier]
              return (
                <div
                  key={preview.tier}
                  className={`rounded-2xl border border-dashed ${style.border} bg-gradient-to-br ${style.bg} p-4 opacity-85`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
                      style={{ backgroundColor: `${style.accent}20`, color: style.accent }}
                    >
                      {style.label}
                    </span>
                    <Lock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  </div>
                  <h3 className="mt-2.5 text-base font-black text-white">{preview.title}</h3>
                  <p className="mt-0.5 text-xs font-bold text-[var(--text-secondary)]">
                    Unlock at {preview.req}
                  </p>
                  <p className="mt-2 font-mono text-[11px] font-bold text-[#00e701]">
                    {preview.drop}
                  </p>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {unlockedRelics.map((relic) => {
              const style = RELIC_TIER_STYLES[relic.tier]
              const dateLabel = new Date(relic.unlockedAt).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })
              return (
                <article
                  key={relic.id}
                  className={`rounded-2xl border ${style.border} bg-gradient-to-br ${style.bg} p-4 shadow-md`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider"
                      style={{ backgroundColor: `${style.accent}22`, color: style.accent }}
                    >
                      <Flame className="h-3 w-3" />
                      {style.label}
                    </span>
                    <span className="font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                      {formatMultiplier(relic.multiplier)}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center gap-2.5">
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10"
                      style={{ backgroundColor: `${style.accent}1f`, color: style.accent }}
                    >
                      <Trophy className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-black text-white">{relic.relicTitle}</h3>
                      <p className="truncate text-xs text-[var(--text-secondary)]">
                        {relic.gameTitle}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] tabular-nums">
                    <div className="flex items-center gap-2 font-mono font-black">
                      <span className="text-[#00e701]">+{formatCredits(relic.bonusGc)}</span>
                      <span className="text-sky-300">+{relic.bonusVipXp} XP</span>
                    </div>
                    <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                      {dateLabel}
                    </span>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/70 p-4 text-xs text-[var(--text-secondary)]">
        <ShieldCheck className="h-4 w-4 shrink-0 text-[#00e701]" />
        <span>
          All VIP tiers, uncapped rakeback grants, tier-scaled reloads, boosts, Practice Vault
          transfers, and level-up chests use virtual practice GC only inside this educational
          simulator — no real money is ever at risk.
        </span>
      </div>
    </main>
  )
}
