import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Crown, Download, Layers3, TrendingUp, Trophy, Zap } from 'lucide-react'
import { playSound } from '../core/audio'
import { findGameByRoute } from '../core/catalog'
import { triggerHaptic } from '../core/haptics'
import { usePerfTierStore } from '../core/perfTierStore'
import {
  ALL_MISSIONS,
  evaluateMissionProgress,
  isMissionClaimed,
  isPracticeRainReady,
  progressionStore,
} from '../core/progressionStore'
import { walletStore } from '../core/walletStore'
import { openMobileQuickSwitchSheet } from './MobileQuickSwitchSheet'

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
  const canInstallPwa = usePerfTierStore((s) => s.canInstallPwa)
  const pwaInstalled = usePerfTierStore((s) => s.pwaInstalled)
  const triggerPwaInstall = usePerfTierStore((s) => s.triggerPwaInstall)
  const [installDismissed, setInstallDismissed] = useState(false)

  // Immersion mode: hide bottom dock on active mobile game routes so playable stages own 100% of the thumb zone
  if (isGameRoute) return null

  const handleOpenQuickSwitch = () => {
    playSound('click')
    triggerHaptic('tap')
    openMobileQuickSwitchSheet()
  }

  const handleInstallApp = async () => {
    playSound('click')
    triggerHaptic('tap')
    const outcome = await triggerPwaInstall()
    if (outcome === 'dismissed') {
      setInstallDismissed(true)
    }
  }

  return (
    <>
      {canInstallPwa && !pwaInstalled && !installDismissed && (
        <button
          type="button"
          onClick={handleInstallApp}
          aria-label="Install GamPo App"
          data-testid="mobile-nav-install-app"
          className="fixed right-3 bottom-[68px] z-40 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-[var(--bg-panel)]/95 px-3 py-1.5 text-[11px] font-black text-emerald-300 shadow-[0_6px_20px_rgba(0,0,0,0.48)] backdrop-blur-md transition hover:border-emerald-300 active:scale-95 md:hidden"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Install App</span>
        </button>
      )}

      <nav
        aria-label="Mobile navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-1.5 pt-1.5 shadow-[0_-8px_28px_rgba(0,0,0,0.45)] backdrop-blur-xl md:hidden"
      >
        {/* 1. Quick-Switch Game Sheet Trigger */}
        <button
          type="button"
          onClick={handleOpenQuickSwitch}
          aria-label="Quick-switch games"
          data-testid="mobile-nav-quick-switch"
          className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-extrabold tracking-tight text-amber-300 transition hover:text-amber-200 active:scale-[0.96]"
        >
          <span className="relative inline-flex items-center justify-center">
            <Zap className="h-[18px] w-[18px]" />
          </span>
          <span className="max-w-full truncate leading-none">Switch</span>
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
    </>
  )
}
