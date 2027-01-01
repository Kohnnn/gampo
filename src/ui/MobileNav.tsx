import { useMemo } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Crown, Gamepad2, Home, Layers3, Package } from 'lucide-react'
import {
  ALL_MISSIONS,
  evaluateMissionProgress,
  isMissionClaimed,
  progressionStore,
} from '../core/progressionStore'
import { walletStore } from '../core/walletStore'

const items = [
  { label: 'Lobby', to: '/', icon: Home, matchPrefixes: ['/'] },
  { label: 'Slots', to: '/slots-lobby', icon: Layers3, matchPrefixes: ['/slots-lobby', '/slots'] },
  { label: 'Originals', to: '/originals', icon: Gamepad2, matchPrefixes: ['/originals'] },
  { label: 'CS2', to: '/cases', icon: Package, matchPrefixes: ['/cases', '/inventory', '/upgrader', '/roll'] },
  { label: 'VIP/Quests', to: '/missions', icon: Crown, matchPrefixes: ['/missions', '/vip'], showMissionBadge: true },
] as const

export function MobileNav() {
  const location = useLocation()

  const history = walletStore((s) => s.history)
  const casesOpenedCount = walletStore((s) => s.casesOpenedCount)
  const totalWagered = walletStore((s) => s.totalWagered)

  const claimedMissions = progressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = progressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = progressionStore((s) => s.claimedLifetimeMissions)
  const totalStreakClaims = progressionStore((s) => s.totalStreakClaims)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)

  const readyMissionCount = useMemo(() => {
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
    let count = 0
    for (const mission of ALL_MISSIONS) {
      if (isMissionClaimed(mission.track, mission.id, claimState, now)) continue
      const progress = evaluateMissionProgress(mission, history, now, evalCtx)
      if (progress.ready) count += 1
    }
    return count
  }, [
    history,
    casesOpenedCount,
    totalWagered,
    claimedMissions,
    claimedWeeklyMissions,
    claimedLifetimeMissions,
    totalStreakClaims,
    unlockedRelicsCount,
  ])

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_28px_rgba(0,0,0,0.45)] backdrop-blur-xl md:hidden"
    >
      {items.map((item) => {
        const Icon = item.icon
        const active =
          item.to === '/'
            ? location.pathname === '/'
            : item.matchPrefixes.some((prefix) => location.pathname.startsWith(prefix))
        const hasBadge = 'showMissionBadge' in item && item.showMissionBadge && readyMissionCount > 0

        return (
          <Link
            key={item.to}
            to={item.to}
            aria-current={active ? 'page' : undefined}
            className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-extrabold tracking-tight transition ${
              active
                ? 'bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="relative inline-flex items-center justify-center">
              <Icon className="h-[18px] w-[18px]" />
              {hasBadge && (
                <span
                  aria-label={`${readyMissionCount} ready to claim missions`}
                  className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center"
                >
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00e701] opacity-70" />
                  <span className="relative inline-flex h-4 min-w-[16px] items-center justify-center rounded-full border border-[#0f212e] bg-gradient-to-br from-[#ffce00] to-[#00e701] px-1 text-[9px] font-black leading-none text-[#081912] tabular-nums shadow-[0_0_8px_rgba(0,231,1,0.55)]">
                    {readyMissionCount > 9 ? '9+' : readyMissionCount}
                  </span>
                </span>
              )}
            </span>
            <span className="max-w-full truncate leading-none">{item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
