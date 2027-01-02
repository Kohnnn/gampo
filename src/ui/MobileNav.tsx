import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Crown, Layers3, LayoutGrid, TrendingUp, Trophy } from 'lucide-react'
import { playSound } from '../core/audio'
import { findGameByRoute } from '../core/catalog'
import { triggerHaptic } from '../core/haptics'
import {
  ALL_MISSIONS,
  evaluateMissionProgress,
  isMissionClaimed,
  isPracticeRainReady,
  progressionStore,
} from '../core/progressionStore'
import { walletStore } from '../core/walletStore'
import { MOBILE_BROWSE_OPEN_EVENT } from './MobileBrowseSheet'

const LOBBY_HUB_ROUTES: ReadonlySet<string> = new Set([
  '/',
  '/slots-lobby',
  '/originals',
  '/live',
  '/live-tables',
  '/sportsbook',
  '/sports',
  '/vip',
  '/vip-lab',
  '/missions',
  '/activity',
  '/settings',
  '/profile',
  '/passport',
  '/verify',
  '/inventory',
  '/race',
  '/promotions',
  '/insights',
  '/observatory',
  '/pnl-stats',
  '/learn',
  '/risk-academy',
  '/collections',
  '/sandbox',
  '/strategy-sandbox',
  '/cases-lobby',
])

const LOBBY_HUB_PREFIXES: readonly string[] = [
  '/sportsbook/',
  '/sports/',
  '/slots-lobby/',
  '/live-tables/',
  '/cases-lobby/',
  '/vip/',
  '/missions/',
  '/activity/',
  '/settings/',
  '/profile/',
  '/verify/',
  '/inventory/',
]

export function isMobileGameRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/'
  if (LOBBY_HUB_ROUTES.has(normalized)) return false
  if (LOBBY_HUB_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return false
  if (normalized === '/tome-of-life' || normalized.startsWith('/slots/')) return true
  return Boolean(findGameByRoute(normalized))
}

const navTabs = [
  {
    id: 'slots',
    label: 'Slots',
    to: '/slots-lobby',
    icon: Layers3,
    matchPrefixes: ['/slots-lobby', '/slots'],
  },
  {
    id: 'sports',
    label: 'Sports',
    to: '/sportsbook',
    icon: Trophy,
    matchPrefixes: ['/sportsbook', '/sports'],
  },
  {
    id: 'markets',
    label: 'Markets',
    to: '/pulse-markets',
    icon: TrendingUp,
    matchPrefixes: ['/pulse-markets', '/leverage-arena', '/stock-market-live'],
  },
  {
    id: 'vip',
    label: 'VIP',
    to: '/vip',
    icon: Crown,
    matchPrefixes: ['/vip', '/vip-lab', '/missions'],
    showRewardBadge: true,
  },
] as const

export function MobileNav() {
  const location = useLocation()
  const isGameRoute = isMobileGameRoute(location.pathname)

  const history = walletStore((s) => s.history)
  const casesOpenedCount = walletStore((s) => s.casesOpenedCount)
  const totalWagered = walletStore((s) => s.totalWagered)

  const lastPracticeRainAt = progressionStore((s) => s.lastPracticeRainAt)
  const claimedMissions = progressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = progressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = progressionStore((s) => s.claimedLifetimeMissions)
  const totalStreakClaims = progressionStore((s) => s.totalStreakClaims)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)

  const [clockMs, setClockMs] = useState(() => Date.now())
  const rainReady = isPracticeRainReady(lastPracticeRainAt, clockMs)

  useEffect(() => {
    if (rainReady || isGameRoute) return undefined
    const timer = window.setInterval(() => setClockMs(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [rainReady, isGameRoute, lastPracticeRainAt])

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

  const readyRewardCount = readyMissionCount + (rainReady ? 1 : 0)

  // Immersion mode: hide bottom dock on active mobile game routes so playable stages own 100% of the thumb zone
  if (isGameRoute) return null

  const handleOpenBrowse = () => {
    playSound('click')
    triggerHaptic('tap')
    document.dispatchEvent(new CustomEvent(MOBILE_BROWSE_OPEN_EVENT))
  }

  return (
    <nav
      aria-label="Mobile navigation"
      className="pb-safe fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-1.5 pt-1.5 shadow-[0_-8px_28px_rgba(0,0,0,0.45)] backdrop-blur-xl md:hidden"
    >
      {/* 1. Browse Sheet Trigger */}
      <button
        type="button"
        onClick={handleOpenBrowse}
        aria-label="Browse games and quick settings"
        className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-extrabold tracking-tight text-[var(--text-muted)] transition hover:text-[var(--text-primary)] active:scale-[0.96]"
      >
        <span className="relative inline-flex items-center justify-center">
          <LayoutGrid className="h-[18px] w-[18px]" />
        </span>
        <span className="max-w-full truncate leading-none">Browse</span>
      </button>

      {/* 2–5. Slots, Sports, Markets, VIP */}
      {navTabs.map((item) => {
        const Icon = item.icon
        const active = item.matchPrefixes.some(
          (prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`),
        )
        const hasBadge =
          'showRewardBadge' in item && item.showRewardBadge && readyRewardCount > 0

        return (
          <Link
            key={item.id}
            to={item.to}
            onClick={() => triggerHaptic('tap')}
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
                  aria-label={`${readyRewardCount} ready rewards`}
                  className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center"
                >
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00e701] opacity-70" />
                  <span className="relative inline-flex h-4 min-w-[16px] items-center justify-center rounded-full border border-[#0f212e] bg-gradient-to-br from-[#ffce00] to-[#00e701] px-1 text-[9px] font-black leading-none text-[#081912] tabular-nums shadow-[0_0_8px_rgba(0,231,1,0.55)]">
                    {readyRewardCount > 9 ? '9+' : readyRewardCount}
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
