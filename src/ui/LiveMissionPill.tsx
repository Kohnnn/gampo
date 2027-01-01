import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, CheckCircle2, ChevronDown, Gift, Sparkles, Target } from 'lucide-react'
import { playSound } from '../core/audio'
import { findGameByRoute } from '../core/catalog'
import { formatCredits } from '../core/format'
import {
  ALL_MISSIONS,
  DAILY_MISSIONS,
  LIFETIME_MISSIONS,
  WEEKLY_MISSIONS,
  evaluateMissionProgress,
  isMissionClaimed,
  progressionStore,
  type ChestRewardPayload,
  type MissionDefinition,
  type MissionProgress,
  type MissionTrack,
} from '../core/progressionStore'
import { walletStore } from '../core/walletStore'

export interface LiveMissionPillProps {
  className?: string
}

interface EvaluatedQuest {
  mission: MissionDefinition
  progress: MissionProgress
  claimed: boolean
  relevant: boolean
}

const TRACK_RANK: Record<MissionTrack, number> = {
  daily: 0,
  weekly: 1,
  lifetime: 2,
}

const TRACK_LABEL: Record<MissionTrack, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  lifetime: 'Lifetime',
}

function isMissionRelevantToPath(mission: MissionDefinition, pathname: string): boolean {
  const normalized = pathname.replace(/\/$/, '') || '/'
  if (mission.playRoute !== '/' && mission.playRoute === normalized) {
    return true
  }

  const activeGame = findGameByRoute(normalized)
  if (mission.metric === 'slot_spins') {
    return activeGame?.category === 'slots' || normalized.startsWith('/slots')
  }
  if (mission.metric === 'table_wins') {
    return activeGame?.category === 'tables'
  }
  if (mission.metric === 'case_opens') {
    return activeGame?.slug === 'cases' || normalized.startsWith('/cases')
  }
  if (mission.metric === 'originals_played') {
    return activeGame?.category === 'originals'
  }
  return false
}

function formatCompactCount(current: number, target: number, unit?: 'gc' | 'count'): string {
  const clamped = Math.min(target, Math.floor(Math.max(0, current)))
  if (unit === 'gc' && target >= 1000) {
    const fmt = (val: number) =>
      val >= 1000
        ? `${Number((val / 1000).toFixed(val % 1000 === 0 ? 0 : 1))}k`
        : String(val)
    return `${fmt(clamped)}/${fmt(target)}`
  }
  return `${clamped}/${target}`
}

function formatDetailedCount(current: number, target: number, unit?: 'gc' | 'count'): string {
  const clamped = Math.min(target, Math.floor(Math.max(0, current)))
  if (unit === 'gc') {
    return `${clamped.toLocaleString('en-US')} / ${target.toLocaleString('en-US')} GC`
  }
  return `${clamped.toLocaleString('en-US')} / ${target.toLocaleString('en-US')}`
}

function buildQuestChestPayload(
  mission: MissionDefinition,
  amountGc: number,
  now: number,
): ChestRewardPayload {
  const tierLabel =
    mission.track === 'lifetime'
      ? 'LIFETIME QUEST CHEST'
      : mission.track === 'weekly'
        ? 'WEEKLY QUEST CHEST'
        : 'DAILY QUEST CHEST'

  return {
    id: `live-quest-${mission.track}-${mission.id}-${now}`,
    title: mission.title,
    subtitle: mission.description,
    tierLabel,
    accentHex: mission.accent || '#f5c451',
    gcReward: amountGc,
  }
}

export function LiveMissionPill({ className = '' }: LiveMissionPillProps) {
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const history = walletStore((s) => s.history)
  const casesOpenedCount = walletStore((s) => s.casesOpenedCount)
  const totalWagered = walletStore((s) => s.totalWagered)

  const claimedMissions = progressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = progressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = progressionStore((s) => s.claimedLifetimeMissions)
  const totalStreakClaims = progressionStore((s) => s.totalStreakClaims)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)
  const claimTrackedMission = progressionStore((s) => s.claimTrackedMission)
  const openChestModal = progressionStore((s) => s.openChestModal)

  useEffect(() => {
    setOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    const onMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [open])

  const { readyQuests, topActiveQuest, popoverQuests } = useMemo(() => {
    const now = Date.now()
    const claimState = {
      claimedMissions,
      claimedWeeklyMissions,
      claimedLifetimeMissions,
    }
    const evalCtx = {
      casesOpenedCount,
      totalWagered,
      totalStreakClaims,
      unlockedRelicsCount,
    }

    const orderedCatalog: MissionDefinition[] = [
      ...DAILY_MISSIONS,
      ...WEEKLY_MISSIONS,
      ...LIFETIME_MISSIONS,
    ]

    const evaluated: EvaluatedQuest[] = orderedCatalog.map((mission) => ({
      mission,
      progress: evaluateMissionProgress(mission, history, now, evalCtx),
      claimed: isMissionClaimed(mission.track, mission.id, claimState, now),
      relevant: isMissionRelevantToPath(mission, location.pathname),
    }))

    const ready = evaluated
      .filter((item) => item.progress.ready && !item.claimed)
      .sort((a, b) => {
        if (a.relevant !== b.relevant) return a.relevant ? -1 : 1
        if (b.mission.rewardGc !== a.mission.rewardGc) {
          return b.mission.rewardGc - a.mission.rewardGc
        }
        return TRACK_RANK[a.mission.track] - TRACK_RANK[b.mission.track]
      })

    const inProgress = evaluated
      .filter((item) => !item.progress.ready && !item.claimed)
      .sort((a, b) => {
        if (b.progress.pct !== a.progress.pct) return b.progress.pct - a.progress.pct
        if (a.relevant !== b.relevant) return a.relevant ? -1 : 1
        if (TRACK_RANK[a.mission.track] !== TRACK_RANK[b.mission.track]) {
          return TRACK_RANK[a.mission.track] - TRACK_RANK[b.mission.track]
        }
        return a.mission.target - b.mission.target
      })

    const combinedTopFour = [...ready, ...inProgress].slice(0, 4)

    return {
      readyQuests: ready,
      topActiveQuest: inProgress[0] ?? null,
      popoverQuests: combinedTopFour,
    }
  }, [
    history,
    casesOpenedCount,
    totalWagered,
    claimedMissions,
    claimedWeeklyMissions,
    claimedLifetimeMissions,
    totalStreakClaims,
    unlockedRelicsCount,
    location.pathname,
  ])

  const handleClaimQuest = (mission: MissionDefinition) => {
    const now = Date.now()
    const res = claimTrackedMission(mission.track, mission.id, mission.rewardGc, now)
    if (!res.ok) return
    playSound('win')
    playSound('chip')
    openChestModal(buildQuestChestPayload(mission, res.amountGc, now))
    setOpen(false)
  }

  const topReady = readyQuests[0] ?? null

  return (
    <div ref={containerRef} className={`relative shrink-0 items-center ${className}`}>
      {topReady ? (
        <button
          type="button"
          onClick={() => handleClaimQuest(topReady.mission)}
          aria-label={`Claim ${formatCredits(topReady.mission.rewardGc)} for completed quest ${topReady.mission.title}`}
          title={`Quest ready: ${topReady.mission.title} — click to claim +${formatCredits(topReady.mission.rewardGc)}`}
          className="group relative inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#00e701]/70 bg-gradient-to-r from-[#00e701]/22 via-[#f5c451]/18 to-[#00e701]/22 px-2.5 text-xs font-black text-[#eafff0] shadow-[0_0_18px_rgba(0,231,1,0.34)] transition hover:border-[#f5c451] hover:brightness-110 active:scale-[0.98]"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 animate-pulse rounded-lg ring-1 ring-[#00e701]/50"
          />
          <Gift className="relative h-3.5 w-3.5 shrink-0 text-[#f5c451]" />
          <span className="relative whitespace-nowrap tabular-nums">
            Claim +{formatCredits(topReady.mission.rewardGc)}
          </span>
          {readyQuests.length > 1 && (
            <span
              aria-label={`${readyQuests.length} quests ready to claim`}
              className="relative grid h-4 min-w-4 place-items-center rounded-full bg-[#f5c451] px-1 text-[10px] font-black text-[#0f212e] tabular-nums"
            >
              {readyQuests.length}
            </span>
          )}
        </button>
      ) : topActiveQuest ? (
        <button
          type="button"
          onClick={() => {
            playSound('click')
            setOpen((prev) => !prev)
          }}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`Active quest: ${topActiveQuest.mission.title}, ${formatDetailedCount(topActiveQuest.progress.current, topActiveQuest.progress.target, topActiveQuest.mission.unit)}, reward +${formatCredits(topActiveQuest.mission.rewardGc)}`}
          title={`${topActiveQuest.mission.title} (${formatDetailedCount(topActiveQuest.progress.current, topActiveQuest.progress.target, topActiveQuest.mission.unit)}) · +${formatCredits(topActiveQuest.mission.rewardGc)}`}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2 text-xs transition ${
            open
              ? 'border-[#00e701]/50 bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
              : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-white/25 hover:bg-[var(--bg-surface-hover)]'
          }`}
        >
          <Target
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: topActiveQuest.mission.accent || '#00e701' }}
          />
          <span className="hidden max-w-[78px] truncate text-[11px] font-bold text-[var(--text-primary)] xl:inline 2xl:max-w-[112px]">
            {topActiveQuest.mission.title}
          </span>
          <span className="font-mono text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
            {formatCompactCount(
              topActiveQuest.progress.current,
              topActiveQuest.progress.target,
              topActiveQuest.mission.unit,
            )}
          </span>
          <span
            aria-hidden="true"
            className="h-1.5 w-7 shrink-0 overflow-hidden rounded-full bg-white/10 2xl:w-9"
          >
            <span
              className="block h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${Math.max(topActiveQuest.progress.pct, topActiveQuest.progress.current > 0 ? 10 : 0)}%`,
                backgroundColor: topActiveQuest.mission.accent || '#00e701',
              }}
            />
          </span>
          <span className="hidden whitespace-nowrap font-mono text-[10px] font-black text-[#00e701] tabular-nums xl:inline">
            +{formatCredits(topActiveQuest.mission.rewardGc)}
          </span>
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : (
        <Link
          to="/missions"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#00e701]/35 bg-[#00e701]/10 px-2.5 text-xs font-bold text-[#00e701] transition hover:bg-[#00e701]/18"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden whitespace-nowrap xl:inline">All Quests Done</span>
        </Link>
      )}

      {open && !topReady && (
        <div
          role="dialog"
          aria-label="Live active quests"
          className="absolute right-0 top-11 z-50 w-[min(344px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2 shadow-[0_20px_50px_rgba(0,0,0,0.62)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)]/70 px-2 pb-2 pt-1">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#f5c451]" />
              <span className="text-[11px] font-black uppercase tracking-[0.14em] text-white">
                Live Quests
              </span>
            </div>
            <span className="text-[10px] font-semibold text-[var(--text-muted)]">
              Top {popoverQuests.length} closest
            </span>
          </div>

          <div className="mt-1.5 space-y-1.5">
            {popoverQuests.length > 0 ? (
              popoverQuests.map(({ mission, progress }) => (
                <div
                  key={`${mission.track}:${mission.id}`}
                  className="rounded-lg border border-white/8 bg-[var(--bg-canvas)]/90 px-2.5 py-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider"
                          style={{
                            backgroundColor: `${mission.accent}22`,
                            color: mission.accent,
                          }}
                        >
                          {TRACK_LABEL[mission.track]}
                        </span>
                        <p className="truncate text-xs font-extrabold text-white">
                          {mission.title}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] font-black text-[#00e701] tabular-nums">
                      +{formatCredits(mission.rewardGc)}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${Math.max(progress.pct, progress.current > 0 ? 6 : 0)}%`,
                          backgroundColor: progress.ready ? '#00e701' : mission.accent,
                        }}
                      />
                    </div>
                    <span className="shrink-0 font-mono text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                      {formatDetailedCount(progress.current, progress.target, mission.unit)}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                      {progress.pct}% complete
                    </span>
                    {progress.ready ? (
                      <button
                        type="button"
                        onClick={() => handleClaimQuest(mission)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#00e701] px-2 py-1 text-[10px] font-black text-[#04180b] shadow-[0_0_12px_rgba(0,231,1,0.28)] transition hover:brightness-110"
                      >
                        <Gift className="h-3 w-3" />
                        Claim +{formatCredits(mission.rewardGc)}
                      </button>
                    ) : (
                      <Link
                        to={mission.playRoute}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                      >
                        {mission.playLabel}
                        <ArrowRight className="h-2.5 w-2.5" />
                      </Link>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <p className="px-3 py-4 text-center text-xs text-[var(--text-muted)]">
                All active quests have been claimed.
              </p>
            )}
          </div>

          <div className="mt-2 border-t border-[var(--border)]/70 pt-1.5">
            <Link
              to="/missions"
              onClick={() => setOpen(false)}
              className="flex w-full items-center justify-between rounded-lg bg-[var(--bg-surface)] px-3 py-2 text-xs font-extrabold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[#00e701]"
            >
              <span>View All {ALL_MISSIONS.length} Quests →</span>
              <Target className="h-3.5 w-3.5 text-[#00e701]" />
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
