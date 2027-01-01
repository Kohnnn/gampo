import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  Award,
  CheckCircle2,
  Coins,
  Crown,
  Flame,
  Gift,
  Lock,
  Percent,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Timer,
  Trophy,
} from 'lucide-react'
import { formatCredits, formatMultiplier, formatPct } from '../core/format'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'
import {
  DAILY_RELOAD_GC,
  VIP_TIERS,
  computePendingRakeback,
  getDailyReloadRemainingMs,
  getVipProgress,
  useProgressionStore,
  type UnlockedRelic,
  type VipTierId,
} from '../core/progressionStore'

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

export default function VipPage() {
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const balance = useWalletStore((s) => s.balance)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const claimedRakebackWagered = useProgressionStore((s) => s.claimedRakebackWagered)
  const totalRakebackClaimedGc = useProgressionStore((s) => s.totalRakebackClaimedGc)
  const lastDailyReloadAt = useProgressionStore((s) => s.lastDailyReloadAt)
  const claimedTierBonuses = useProgressionStore((s) => s.claimedTierBonuses)
  const totalRewardsClaimedGc = useProgressionStore((s) => s.totalRewardsClaimedGc)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const unlockedRelics = useProgressionStore((s) => s.unlockedRelics)

  const claimRakeback = useProgressionStore((s) => s.claimRakeback)
  const claimDailyReload = useProgressionStore((s) => s.claimDailyReload)
  const claimTierBonus = useProgressionStore((s) => s.claimTierBonus)
  const openChestModal = useProgressionStore((s) => s.openChestModal)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'info' } | null>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const progress = getVipProgress(totalWagered, bonusVipXp)
  const effectiveVolume = progress.effectiveVolumeGc
  const rakeback = computePendingRakeback(totalWagered, claimedRakebackWagered, bonusVipXp)
  const reloadRemainingMs = getDailyReloadRemainingMs(lastDailyReloadAt, nowMs)
  const reloadReady = reloadRemainingMs <= 0

  const unlockedTiers = VIP_TIERS.filter((tier) => effectiveVolume >= tier.minWagered)
  const unclaimedChests = unlockedTiers.filter((tier) => !claimedTierBonuses.includes(tier.id))
  const nextClaimableChest = unclaimedChests[0] ?? null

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
        colors: ['#00e701', '#f5c451', '#c084fc'],
      })
    }
  }

  const handleClaimRakeback = () => {
    const res = claimRakeback(Date.now())
    if (res.ok) {
      celebrate()
      setFeedback({
        text: `Claimed +${formatCredits(res.amountGc)} virtual practice rakeback!`,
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
        text: `Daily Practice Reload claimed: +${formatCredits(res.amountGc)} added to balance!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Daily reload is cooling down.', tone: 'info' })
    }
  }

  const handleClaimChest = (tierId: VipTierId) => {
    const now = Date.now()
    const res = claimTierBonus(tierId, now)
    if (res.ok) {
      const tier = VIP_TIERS.find((t) => t.id === tierId)
      openChestModal({
        id: `vip-chest-${tierId}-${now}`,
        title: `${tier?.name ?? 'VIP'} Level-Up Chest`,
        subtitle: `Unlocked at ${formatCredits(tier?.minWagered ?? 0)} VIP progress.`,
        tierLabel: `${(tier?.name ?? 'VIP').toUpperCase()} VIP CHEST`,
        accentHex: tier?.accent ?? '#f5c451',
        gcReward: res.amountGc,
      })
      setFeedback({
        text: `${tier?.name ?? 'VIP'} Level-Up Chest opened: +${formatCredits(res.amountGc)}!`,
        tone: 'success',
      })
    } else {
      playSound('click')
      setFeedback({ text: res.reason ?? 'Chest not yet available.', tone: 'info' })
    }
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* Luxury VIP Club Hero with Live Progress Ring */}
      <section className="relative overflow-hidden rounded-3xl border border-[var(--accent-gold)]/30 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.12),transparent_55%),var(--bg-panel)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/12 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-[var(--accent-gold)]">
              <Crown className="h-3.5 w-3.5" />
              GamPo VIP Club
            </div>
            <h1 className="text-3xl font-black tracking-tight sm:text-4xl">
              {progress.current.name} Tier
              <span className="ml-2.5 text-lg font-extrabold text-[#00e701] tabular-nums">
                {formatPct(progress.current.rakebackPct)} Rakeback
              </span>
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
              Climb from Bronze to Diamond purely through virtual practice volume. Unlock higher
              virtual rakeback rates, daily +500 GC practice reloads, and one-time Level-Up Chests.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-bold tabular-nums">
                Wagered:{' '}
                <strong className="text-white">{formatCredits(totalWagered)}</strong>
              </span>
              <span className="rounded-xl border border-sky-400/35 bg-sky-500/10 px-3 py-2 font-bold tabular-nums">
                Bonus VIP XP:{' '}
                <strong className="text-sky-300">
                  +{bonusVipXp.toLocaleString('en-US')}
                </strong>
              </span>
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-bold tabular-nums">
                Balance:{' '}
                <strong className="text-[#00e701]">{formatCredits(balance)}</strong>
              </span>
              <span className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 py-2 font-bold tabular-nums">
                VIP Rewards Claimed:{' '}
                <strong className="text-[var(--accent-gold)]">
                  {formatCredits(totalRewardsClaimedGc)}
                </strong>
              </span>
            </div>
          </div>

          {/* Live SVG Progress Ring */}
          <div className="flex shrink-0 items-center gap-4 self-start rounded-2xl border border-white/10 bg-[var(--bg-canvas)]/80 p-4 backdrop-blur-sm lg:self-center">
            <div className="relative flex h-32 w-32 items-center justify-center">
              <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" aria-label="VIP tier progress ring">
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
                  style={{ transition: 'stroke-dashoffset 0.5s ease-out' }}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <Crown className="h-5 w-5" style={{ color: progress.current.accent }} />
                <span className="mt-0.5 font-mono text-lg font-black tabular-nums">
                  {progress.progressPct.toFixed(0)}%
                </span>
                <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  {progress.next ? `To ${progress.next.name}` : 'Max Tier'}
                </span>
              </div>
            </div>

            <div className="min-w-[140px] space-y-1.5 text-xs">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Next Milestone
              </p>
              <p className="text-base font-black text-white">
                {progress.next ? progress.next.name : 'Diamond Apex'}
              </p>
              {progress.next ? (
                <>
                  <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {formatCredits(progress.remainingGc)} remaining
                  </p>
                  <p className="text-[11px] font-bold text-[var(--accent-gold)]">
                    Unlocks +{formatCredits(progress.next.levelUpBonusGc)} chest
                  </p>
                </>
              ) : (
                <p className="text-[11px] font-bold text-fuchsia-300">
                  All 5 VIP tiers unlocked!
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Full-Width Tier Progress Bar */}
        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between text-xs font-bold">
            <span style={{ color: progress.current.accent }}>
              {progress.current.name} ({formatCredits(progress.current.minWagered)})
            </span>
            <span className="text-[var(--text-secondary)] tabular-nums">
              {progress.next
                ? `${formatCredits(effectiveVolume)} / ${formatCredits(progress.next.minWagered)} (${progress.next.name})`
                : `${formatCredits(effectiveVolume)} · Diamond Max Reached`}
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

      {/* 3 Instant Practice Reward Claim Cards */}
      <section className="grid gap-4 md:grid-cols-3">
        {/* Card 1: Claim Rakeback */}
        <article className="flex flex-col justify-between rounded-2xl border border-[#00e701]/35 bg-[var(--bg-panel)] p-5 shadow-lg">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#00e701]/15 text-[#00e701]">
                <Percent className="h-5 w-5" />
              </span>
              <span className="rounded-full bg-[#00e701]/15 px-2.5 py-1 font-mono text-[11px] font-black text-[#00e701]">
                {formatPct(rakeback.tier.rakebackPct)} Rate
              </span>
            </div>
            <h2 className="mt-4 text-lg font-black text-white">Virtual Practice Rakeback</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Earn {formatPct(rakeback.tier.rakebackPct)} back on every unclaimed practice GC
              wagered across all 60 games.
            </p>
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Unclaimed Volume</span>
                <span className="font-mono font-bold text-slate-200 tabular-nums">
                  {formatCredits(rakeback.unclaimedVolumeGc)}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <span className="text-xs font-bold text-[var(--text-secondary)]">Ready to Claim</span>
                <strong className="font-mono text-xl font-black text-[#00e701] tabular-nums">
                  {formatCredits(rakeback.rakebackGc)}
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
              <Coins className="h-4 w-4" />
              {rakeback.rakebackGc >= 0.01
                ? `Claim Rakeback (+${formatCredits(rakeback.rakebackGc)})`
                : 'Claim Rakeback'}
            </button>
            <p className="text-center text-[10px] text-[var(--text-muted)] tabular-nums">
              Lifetime virtual rakeback claimed: {formatCredits(totalRakebackClaimedGc)}
            </p>
          </div>
        </article>

        {/* Card 2: Claim Daily Practice Reload (+500 GC) */}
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
            <h2 className="mt-4 text-lg font-black text-white">Daily Practice Reload</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Refill your simulator bankroll once every 24 hours with a complimentary virtual GC
              practice drop.
            </p>
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-bold text-[var(--text-secondary)]">Daily Grant</span>
                <strong className="font-mono text-xl font-black text-[var(--accent-gold)] tabular-nums">
                  +{formatCredits(DAILY_RELOAD_GC)}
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
            <Sparkles className="h-4 w-4" />
            {reloadReady
              ? `Claim Daily Reload (+${DAILY_RELOAD_GC} GC)`
              : `Next Reload in ${formatDurationHms(reloadRemainingMs)}`}
          </button>
        </article>

        {/* Card 3: Claim Level-Up Chest */}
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
            <h2 className="mt-4 text-lg font-black text-white">Level-Up Chests</h2>
            <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">
              Open a one-time virtual GC chest for every VIP tier you unlock — up to 25,000 GC at
              Diamond!
            </p>
            <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Chests Claimed</span>
                <span className="font-mono font-bold text-slate-200 tabular-nums">
                  {claimedTierBonuses.length} / {VIP_TIERS.length}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  {nextClaimableChest ? `${nextClaimableChest.name} Chest` : 'Next Unlock'}
                </span>
                <strong className="font-mono text-xl font-black text-fuchsia-300 tabular-nums">
                  {nextClaimableChest
                    ? `+${formatCredits(nextClaimableChest.levelUpBonusGc)}`
                    : progress.next
                      ? `+${formatCredits(progress.next.levelUpBonusGc)}`
                      : 'All Open'}
                </strong>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={!nextClaimableChest}
            onClick={() => nextClaimableChest && handleClaimChest(nextClaimableChest.id)}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-300/60 bg-fuchsia-500/20 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-fuchsia-100 transition hover:bg-fuchsia-500/35 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Gift className="h-4 w-4" />
            {nextClaimableChest
              ? `Claim ${nextClaimableChest.name} Chest`
              : progress.next
                ? `Unlock at ${formatCredits(progress.next.minWagered)}`
                : 'All Chests Claimed'}
          </button>
        </article>
      </section>

      {/* Interactive 5-Tier VIP Benefits Ladder */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-black tracking-tight text-white">
              5-Tier VIP Benefits Ladder
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Bronze → Silver → Gold → Platinum → Diamond · Automatic progression from practice volume
            </p>
          </div>
          <Link
            to="/missions"
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[#00e701]/50 hover:text-white"
          >
            View Daily Missions →
          </Link>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          {VIP_TIERS.map((tier) => {
            const isCurrent = tier.id === progress.current.id
            const isUnlocked = effectiveVolume >= tier.minWagered
            const isClaimed = claimedTierBonuses.includes(tier.id)
            return (
              <article
                key={tier.id}
                className={`relative flex flex-col justify-between rounded-2xl border p-4 transition ${
                  isCurrent
                    ? 'border-[#00e701]/70 bg-gradient-to-b from-[#00e701]/12 to-[var(--bg-panel)] shadow-[0_0_26px_rgba(0,231,1,0.14)]'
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
                      <Crown className="h-5 w-5" style={{ color: tier.accent }} />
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

                  <h3 className="mt-3 text-lg font-black" style={{ color: tier.accent }}>
                    {tier.name}
                  </h3>
                  <p className="font-mono text-xs font-bold text-[var(--text-muted)] tabular-nums">
                    {formatCredits(tier.minWagered)} wagered
                  </p>

                  <div className="mt-3 space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--text-muted)]">Rakeback</span>
                      <strong className="font-mono font-black text-[#00e701]">
                        {formatPct(tier.rakebackPct)}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--text-muted)]">Level Chest</span>
                      <strong className="font-mono font-black text-[var(--accent-gold)]">
                        {formatCredits(tier.levelUpBonusGc)}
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
                      Claim +{formatCredits(tier.levelUpBonusGc)}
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
          All VIP tiers, rakeback grants, reloads, and level-up chests award virtual practice GC
          only inside this educational simulator — no real money is ever at risk.
        </span>
      </div>
    </main>
  )
}
