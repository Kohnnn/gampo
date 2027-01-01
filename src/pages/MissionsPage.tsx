import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  ArrowRight,
  Award,
  CalendarDays,
  CheckCircle2,
  Coins,
  Compass,
  Crown,
  Dices,
  Flame,
  Gift,
  Layers,
  Package,
  Sparkles,
  Spade,
  Target,
  Trophy,
  Zap,
} from 'lucide-react'
import { formatCredits } from '../core/format'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'
import {
  ALL_MISSIONS,
  DAILY_MISSIONS,
  DAILY_STREAK_REWARDS,
  LIFETIME_MISSIONS,
  WEEKLY_MISSIONS,
  canClaimDailyStreak,
  evaluateMissionProgress,
  formatCompactGc,
  getEffectiveStreakDay,
  getMissionScaleBracket,
  getScaledMission,
  getVipProgress,
  isMissionClaimed,
  useProgressionStore,
  type MissionDefinition,
  type MissionIconKind,
  type MissionTrack,
} from '../core/progressionStore'

interface SessionAchievement {
  id: string
  title: string
  description: string
  unlocked: boolean
  progressLabel: string
}

function MissionIcon({ kind }: { kind: MissionIconKind }) {
  if (kind === 'slots') return <Sparkles className="h-5 w-5" />
  if (kind === 'tables') return <Spade className="h-5 w-5" />
  if (kind === 'mult') return <Flame className="h-5 w-5" />
  if (kind === 'cases') return <Package className="h-5 w-5" />
  if (kind === 'originals') return <Dices className="h-5 w-5" />
  if (kind === 'rounds') return <Layers className="h-5 w-5" />
  if (kind === 'wins') return <Trophy className="h-5 w-5" />
  if (kind === 'variety') return <Compass className="h-5 w-5" />
  if (kind === 'streak') return <CalendarDays className="h-5 w-5" />
  if (kind === 'relic') return <Crown className="h-5 w-5" />
  return <Coins className="h-5 w-5" />
}

const TRACK_META: Record<
  MissionTrack,
  { label: string; badge: string; missions: readonly MissionDefinition[] }
> = {
  daily: { label: 'Daily', badge: 'Resets 00:00 UTC', missions: DAILY_MISSIONS },
  weekly: { label: 'Weekly', badge: 'ISO Week', missions: WEEKLY_MISSIONS },
  lifetime: { label: 'Lifetime', badge: 'Permanent Milestones', missions: LIFETIME_MISSIONS },
}

export default function MissionsPage() {
  const history = useWalletStore((s) => s.history)
  const casesOpenedCount = useWalletStore((s) => s.casesOpenedCount)
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const caseInventory = useWalletStore((s) => s.caseInventory)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const claimedMissions = useProgressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = useProgressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = useProgressionStore((s) => s.claimedLifetimeMissions)
  const streakDays = useProgressionStore((s) => s.streakDays)
  const lastStreakClaimDay = useProgressionStore((s) => s.lastStreakClaimDay)
  const totalStreakClaims = useProgressionStore((s) => s.totalStreakClaims)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const unlockedRelicsCount = useProgressionStore((s) => s.unlockedRelics.length)

  const claimTrackedMission = useProgressionStore((s) => s.claimTrackedMission)
  const claimAllMissions = useProgressionStore((s) => s.claimAllMissions)
  const claimDailyStreak = useProgressionStore((s) => s.claimDailyStreak)

  const [activeTrack, setActiveTrack] = useState<MissionTrack>('daily')
  const [banner, setBanner] = useState<string>('')

  const now = Date.now()
  const vipProgress = getVipProgress(totalWagered, bonusVipXp)
  const effectiveVolume = vipProgress.effectiveVolumeGc
  const scaleBracket = getMissionScaleBracket(effectiveVolume)

  const scaledDailyMissions = useMemo(
    () => DAILY_MISSIONS.map((m) => getScaledMission(m, effectiveVolume)),
    [effectiveVolume],
  )
  const scaledWeeklyMissions = useMemo(
    () => WEEKLY_MISSIONS.map((m) => getScaledMission(m, effectiveVolume)),
    [effectiveVolume],
  )

  const claimSnapshot = useMemo(
    () => ({
      claimedMissions,
      claimedWeeklyMissions,
      claimedLifetimeMissions,
    }),
    [claimedMissions, claimedWeeklyMissions, claimedLifetimeMissions],
  )

  const evalCtx = useMemo(
    () => ({
      casesOpenedCount,
      totalWagered,
      totalStreakClaims,
      unlockedRelicsCount,
    }),
    [casesOpenedCount, totalWagered, totalStreakClaims, unlockedRelicsCount],
  )

  const evaluatedByTrack = useMemo(() => {
    const evalList = (list: readonly MissionDefinition[]) =>
      list.map((mission) => {
        const progress = evaluateMissionProgress(mission, history, now, evalCtx)
        const claimed = isMissionClaimed(mission.track, mission.id, claimSnapshot, now)
        return { mission, progress, claimed }
      })

    return {
      daily: evalList(scaledDailyMissions),
      weekly: evalList(scaledWeeklyMissions),
      lifetime: evalList(LIFETIME_MISSIONS),
    }
  }, [scaledDailyMissions, scaledWeeklyMissions, history, now, evalCtx, claimSnapshot])

  const allEvaluated = useMemo(
    () => [
      ...evaluatedByTrack.daily,
      ...evaluatedByTrack.weekly,
      ...evaluatedByTrack.lifetime,
    ],
    [evaluatedByTrack],
  )

  const readyToClaimAll = useMemo(
    () =>
      allEvaluated
        .filter((item) => item.progress.ready && !item.claimed)
        .map((item) => ({
          track: item.mission.track,
          id: item.mission.id,
          rewardGc: item.mission.rewardGc,
        })),
    [allEvaluated],
  )

  const totalReadyGc = useMemo(
    () => readyToClaimAll.reduce((sum, item) => sum + item.rewardGc, 0),
    [readyToClaimAll],
  )

  const streakClaimable = canClaimDailyStreak(lastStreakClaimDay, now)
  const effectiveStreak = getEffectiveStreakDay(streakDays, lastStreakClaimDay, now)
  const nextStreakDay = streakClaimable
    ? effectiveStreak >= 7
      ? 1
      : effectiveStreak + 1
    : effectiveStreak || 1
  const nextStreakReward = DAILY_STREAK_REWARDS[nextStreakDay - 1]

  const distinctGamesCount = useMemo(() => {
    const set = new Set<string>()
    for (const entry of history) {
      if (entry.game) set.add(entry.game)
    }
    return set.size
  }, [history])

  const achievements: SessionAchievement[] = useMemo(
    () => [
      {
        id: 'ach-first-spin',
        title: 'Floor Debut',
        description: 'Complete your first practice round on GamPo.',
        unlocked: history.some((e) => e.kind === 'stake'),
        progressLabel: history.some((e) => e.kind === 'stake') ? 'Unlocked' : '0 / 1 round',
      },
      {
        id: 'ach-explorer',
        title: 'Multi-Genre Explorer',
        description: 'Try 4 different games across the catalog.',
        unlocked: distinctGamesCount >= 4,
        progressLabel: `${Math.min(4, distinctGamesCount)} / 4 games`,
      },
      {
        id: 'ach-armory',
        title: 'CS2 Armory Collector',
        description: 'Hold 5 or more CS2 skins in your local Armory.',
        unlocked: caseInventory.length >= 5,
        progressLabel: `${Math.min(5, caseInventory.length)} / 5 skins`,
      },
      {
        id: 'ach-volume',
        title: 'High-Volume Tactician',
        description: 'Reach 5,000 GC in cumulative virtual practice wagers.',
        unlocked: totalWagered >= 5000,
        progressLabel: `${formatCredits(Math.min(5000, totalWagered))} / 5,000 GC`,
      },
    ],
    [caseInventory.length, distinctGamesCount, history, totalWagered],
  )

  const activeItems = evaluatedByTrack[activeTrack]
  const totalMissionPool = useMemo(
    () =>
      [...scaledDailyMissions, ...scaledWeeklyMissions, ...LIFETIME_MISSIONS].reduce(
        (sum, m) => sum + m.rewardGc,
        0,
      ),
    [scaledDailyMissions, scaledWeeklyMissions],
  )
  const totalCompletedAll = allEvaluated.filter((item) => item.progress.ready).length

  const celebrate = () => {
    playSound('win')
    if (!reducedMotion) {
      confetti({
        particleCount: 60,
        spread: 68,
        origin: { y: 0.55 },
        colors: ['#00e701', '#f5c451', '#38bdf8'],
      })
    }
  }

  const handleClaim = (mission: MissionDefinition, ready: boolean) => {
    if (!ready) return
    const res = claimTrackedMission(mission.track, mission.id, mission.rewardGc, Date.now())
    if (!res.ok) return
    celebrate()
    setBanner(`Mission complete! Claimed +${formatCredits(res.amountGc)} for "${mission.title}".`)
  }

  const handleClaimAll = () => {
    if (readyToClaimAll.length === 0) return
    const res = claimAllMissions(readyToClaimAll, Date.now())
    if (!res.ok) return
    celebrate()
    setBanner(
      `Claimed ${res.claimedCount} ready mission${res.claimedCount === 1 ? '' : 's'} for +${formatCredits(res.totalGc)}!`,
    )
  }

  const handleClaimStreak = () => {
    if (!streakClaimable) return
    const res = claimDailyStreak(Date.now())
    if (!res.ok) return
    setBanner(
      `Day ${res.streakDay} Practice Streak unlocked! +${formatCredits(res.amountGc)} added to balance.`,
    )
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* 7-Day Practice Streak Ladder Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-[#00e701]/35 bg-[radial-gradient(ellipse_at_top_left,rgba(0,231,1,0.14),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(192,132,252,0.14),transparent_55%),var(--bg-panel)] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-[#00e701]">
              <Flame className="h-3.5 w-3.5" />
              7-Day Practice Streak Ladder
            </div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-white">
              {streakClaimable
                ? `Day ${nextStreakDay} Reward Ready (+${formatCredits(nextStreakReward)})`
                : `Streak Active · Day ${effectiveStreak} Claimed Today`}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Check in daily to climb from +250 GC to the Day 7 +2,500 GC Mega Chest.
            </p>
          </div>

          <button
            type="button"
            disabled={!streakClaimable}
            onClick={handleClaimStreak}
            className="inline-flex items-center gap-2 rounded-xl bg-[#00e701] px-5 py-3 text-xs font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.28)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Gift className="h-4 w-4" />
            {streakClaimable
              ? `Claim Day ${nextStreakDay} (+${formatCredits(nextStreakReward)})`
              : 'Claimed Today · Come Back Tomorrow'}
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {DAILY_STREAK_REWARDS.map((rewardGc, idx) => {
            const dayNum = idx + 1
            const isPastClaimed = streakClaimable
              ? effectiveStreak < 7 && dayNum <= effectiveStreak
              : dayNum <= effectiveStreak
            const isCurrentReady = streakClaimable && dayNum === nextStreakDay
            const isMega = dayNum === 7
            const isChestMilestone = dayNum === 3 || dayNum === 5 || dayNum === 7

            return (
              <div
                key={dayNum}
                className={`relative flex flex-col items-center justify-between rounded-2xl border px-3 py-3 text-center transition ${
                  isCurrentReady
                    ? 'border-[#00e701] bg-[#00e701]/14 shadow-[0_0_22px_rgba(0,231,1,0.2)]'
                    : isPastClaimed
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : isMega
                        ? 'border-fuchsia-400/45 bg-fuchsia-500/10'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)]/80'
                }`}
              >
                <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-wider">
                  <span
                    className={
                      isCurrentReady
                        ? 'text-[#00e701]'
                        : isMega
                          ? 'text-fuchsia-300'
                          : 'text-[var(--text-muted)]'
                    }
                  >
                    Day {dayNum}
                  </span>
                  {isPastClaimed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : isChestMilestone ? (
                    <Gift
                      className={`h-3.5 w-3.5 ${
                        isMega ? 'text-fuchsia-300' : 'text-[var(--accent-gold)]'
                      }`}
                    />
                  ) : null}
                </div>

                <p
                  className={`mt-2 font-mono text-sm font-black tabular-nums ${
                    isMega
                      ? 'text-fuchsia-200'
                      : isCurrentReady
                        ? 'text-white'
                        : 'text-[var(--accent-gold)]'
                  }`}
                >
                  +{rewardGc.toLocaleString('en-US')}
                </p>
                <span className="mt-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                  {isMega
                    ? 'Mega Chest'
                    : dayNum === 5
                      ? 'Gold Chest'
                      : dayNum === 3
                        ? 'Silver Chest'
                        : 'Practice GC'}
                </span>
              </div>
            )
          })}
        </div>
      </section>

      {/* Missions Header + Track Tabs + Claim All */}
      <header className="relative overflow-hidden rounded-3xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),var(--bg-panel)] p-6 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/12 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-amber-300">
                <Target className="h-3.5 w-3.5" />
                Practice Quests & Milestones
              </div>
              <Link
                to="/vip"
                title={`Daily & Weekly quest rewards scale ${scaleBracket.scale}× based on your ${vipProgress.current.name} volume`}
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-wider transition hover:brightness-110"
                style={{
                  borderColor: `${scaleBracket.accent}66`,
                  backgroundColor: `${scaleBracket.accent}18`,
                  color: scaleBracket.accent,
                }}
              >
                <Crown className="h-3.5 w-3.5" />
                {scaleBracket.label}
              </Link>
            </div>
            <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
              Missions & Achievements
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
              Track VIP-scaled Daily quests, Weekly challenges, and High-Roller Lifetime milestones
              live from your local practice ledger. Claim virtual practice GC instantly once any
              goal hits 100%.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:min-w-[270px]">
            <div
              title={formatCredits(totalMissionPool)}
              className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Total Quest Pool
              </p>
              <p className="mt-1 font-mono text-xl font-black text-[var(--accent-gold)] tabular-nums">
                +{formatCompactGc(totalMissionPool)}
              </p>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Completed
              </p>
              <p className="mt-1 font-mono text-xl font-black text-[#00e701] tabular-nums">
                {totalCompletedAll} / {ALL_MISSIONS.length}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">
                {readyToClaimAll.length} ready to claim
              </p>
            </div>
          </div>
        </div>

        {/* Segmented Track Tabs + 1-Click Claim All Ready */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
          <div
            role="tablist"
            aria-label="Mission tracks"
            className="inline-flex flex-wrap gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5"
          >
            {(['daily', 'weekly', 'lifetime'] as const).map((track) => {
              const items = evaluatedByTrack[track]
              const done = items.filter((item) => item.progress.ready).length
              const unclaimedReady = items.filter((item) => item.progress.ready && !item.claimed).length
              const active = activeTrack === track
              return (
                <button
                  key={track}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    playSound('click')
                    setActiveTrack(track)
                  }}
                  className={`relative inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black transition ${
                    active
                      ? 'bg-[var(--bg-surface-hover)] text-white shadow-sm ring-1 ring-white/15'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <span>{TRACK_META[track].label}</span>
                  <span className="rounded-md bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                    {done}/{items.length}
                  </span>
                  {unclaimedReady > 0 && (
                    <span
                      aria-label={`${unclaimedReady} ready to claim`}
                      className="h-2 w-2 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701]"
                    />
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-xs font-semibold text-[var(--text-muted)] sm:inline">
              {TRACK_META[activeTrack].badge}
            </span>
            {readyToClaimAll.length > 0 && (
              <button
                type="button"
                onClick={handleClaimAll}
                title={formatCredits(totalReadyGc)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#00e701] px-4 py-2.5 text-xs font-black text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.3)] transition hover:brightness-110"
              >
                <Gift className="h-4 w-4" />
                Claim All Ready (+{formatCompactGc(totalReadyGc)})
              </button>
            )}
          </div>
        </div>

        {banner && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#00e701]/45 bg-[#00e701]/12 px-4 py-2.5 text-xs font-bold text-[#00e701]">
            <Zap className="h-4 w-4 shrink-0" />
            <span>{banner}</span>
          </div>
        )}
      </header>

      {/* Active Track Mission Cards */}
      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {activeItems.map(({ mission, progress, claimed }) => {
          const clamped = Math.min(progress.target, progress.current)
          const pct = progress.pct
          const ready = progress.ready

          return (
            <article
              key={mission.id}
              className={`flex flex-col justify-between rounded-2xl border p-5 transition ${
                claimed
                  ? 'border-emerald-500/35 bg-[var(--bg-panel)]/70'
                  : ready
                    ? 'border-[#00e701]/70 bg-gradient-to-b from-[#00e701]/12 to-[var(--bg-panel)] shadow-[0_0_24px_rgba(0,231,1,0.14)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-white/20'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ring-white/10"
                    style={{ backgroundColor: `${mission.accent}20`, color: mission.accent }}
                  >
                    <MissionIcon kind={mission.icon} />
                  </span>
                  {claimed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-black text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Claimed
                    </span>
                  ) : ready ? (
                    <span className="rounded-full bg-[#00e701] px-2.5 py-1 text-[10px] font-black uppercase text-[#04180b]">
                      Ready to Claim
                    </span>
                  ) : (
                    <span className="rounded-full bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                      {pct}%
                    </span>
                  )}
                </div>

                <h2 className="mt-4 text-base font-black text-white">{mission.title}</h2>
                <p className="mt-1.5 min-h-[40px] text-xs leading-5 text-[var(--text-secondary)]">
                  {mission.description}
                </p>

                {/* Animated Progress Bar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-xs font-bold tabular-nums">
                    <span
                      title={
                        mission.unit === 'gc'
                          ? `${formatCredits(clamped)} / ${formatCredits(mission.target)}`
                          : undefined
                      }
                      className="text-[var(--text-secondary)]"
                    >
                      {mission.unit === 'gc'
                        ? `${formatCompactGc(Math.floor(clamped), false)} / ${formatCompactGc(mission.target)}`
                        : `${Math.floor(clamped).toLocaleString('en-US')} / ${mission.target.toLocaleString('en-US')}`}
                    </span>
                    <span style={{ color: ready ? '#00e701' : mission.accent }}>{pct}%</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-[var(--bg-canvas)] ring-1 ring-white/10">
                    <motion.div
                      initial={reducedMotion ? false : { width: 0 }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                      className="h-full rounded-full"
                      style={{
                        background: ready
                          ? 'linear-gradient(90deg, #00e701, #34d399)'
                          : `linear-gradient(90deg, ${mission.accent}, #f5c451)`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Reward
                    </span>
                    {mission.track !== 'lifetime' && scaleBracket.scale > 1 && (
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[9px] font-black"
                        style={{
                          backgroundColor: `${scaleBracket.accent}20`,
                          color: scaleBracket.accent,
                        }}
                      >
                        {scaleBracket.scale}×
                      </span>
                    )}
                    {mission.track === 'lifetime' && mission.rewardGc >= 25_000 && (
                      <span className="rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase text-fuchsia-200">
                        {mission.rewardGc >= 1_000_000 ? 'Prestige' : 'High-Roller'}
                      </span>
                    )}
                  </div>
                  <strong
                    title={formatCredits(mission.rewardGc)}
                    className="font-mono text-sm font-black text-[var(--accent-gold)] tabular-nums"
                  >
                    +{formatCompactGc(mission.rewardGc)}
                  </strong>
                </div>

                {ready && !claimed ? (
                  <button
                    type="button"
                    onClick={() => handleClaim(mission, ready)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#00e701] px-3.5 py-2 text-xs font-black text-[#04180b] shadow-[0_0_16px_rgba(0,231,1,0.28)] transition hover:brightness-110"
                  >
                    <Gift className="h-3.5 w-3.5" />
                    Claim GC
                  </button>
                ) : claimed ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Claimed
                  </span>
                ) : (
                  <Link
                    to={mission.playRoute}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[#00e701]/60 hover:text-[#00e701]"
                  >
                    {mission.playLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </article>
          )
        })}
      </section>

      {/* Session Achievements Strip */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Award className="h-5 w-5 text-[var(--accent-gold)]" />
          <h2 className="text-lg font-black text-white">Practice Achievements</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {achievements.map((ach) => (
            <div
              key={ach.id}
              className={`rounded-2xl border p-4 ${
                ach.unlocked
                  ? 'border-[var(--accent-gold)]/50 bg-gradient-to-br from-[var(--accent-gold)]/12 to-[var(--bg-panel)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)]/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Trophy
                  className={`h-4 w-4 ${
                    ach.unlocked ? 'text-[var(--accent-gold)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                    ach.unlocked
                      ? 'bg-[#00e701]/20 text-[#00e701]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  {ach.progressLabel}
                </span>
              </div>
              <h3 className="mt-2.5 text-sm font-black text-white">{ach.title}</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">{ach.description}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
