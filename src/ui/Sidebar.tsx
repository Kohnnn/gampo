import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Archive,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Dices,
  Flame,
  Gamepad2,
  Home,
  Layers3,
  MoonStar,
  Package,
  Pin,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  Ticket,
  TrendingUp,
  Trophy,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug } from '../core/catalog'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
import { getProfileAvatarById, useProfileStore } from '../core/profileStore'
import { walletStore } from '../core/walletStore'
import type { GameSlug } from '../core/types'

export interface SidebarProps {
  collapsed?: boolean
  onToggleCollapse?: () => void
  mobileOpen?: boolean
  onCloseMobile?: () => void
}

interface SubNavItem {
  label: string
  to: string
  icon?: LucideIcon
}

interface ExploreItem {
  id: string
  label: string
  to: string
  icon: LucideIcon
  count?: number
  matchPaths?: readonly string[]
  children?: readonly SubNavItem[]
}

const CS2_ARENA_SLUGS: ReadonlySet<string> = new Set([
  'cases',
  'case-battles',
  'skin-jackpot',
  'skin-coinflip',
  'skin-roulette',
  'upgrader',
  'roll',
  'packs',
  'diceduels',
  'clucknboom',
])

const SPORTS_ITEMS: ReadonlyArray<{ label: string; to: string; icon: LucideIcon; live?: boolean }> = [
  { label: 'Sports Home', to: '/sportsbook', icon: Trophy },
  { label: 'In-Play', to: '/sportsbook?view=live', icon: Flame, live: true },
  { label: 'Starting Soon', to: '/sportsbook?view=upcoming', icon: Clock },
  { label: 'Soccer', to: '/sportsbook?sport=Soccer', icon: Trophy },
  { label: 'Basketball', to: '/sportsbook?sport=Basketball', icon: Target },
  { label: 'Tennis', to: '/sportsbook?sport=Tennis', icon: Sparkles },
  { label: 'Esports', to: '/sportsbook?sport=Esports', icon: Gamepad2 },
  { label: 'My Slips', to: '/sportsbook#slips', icon: Ticket },
]

function isNavItemActive(
  to: string,
  pathname: string,
  search: string,
  hash: string,
  matchPaths?: readonly string[],
): boolean {
  if (matchPaths && matchPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return true
  }
  if (to === '/') {
    return pathname === '/' && !search && !hash
  }
  const [rawPath, hashPart] = to.split('#')
  const [pathPart, queryPart] = rawPath.split('?')

  if (hashPart) {
    return pathname === pathPart && hash === `#${hashPart}`
  }
  if (queryPart) {
    if (pathname !== pathPart) return false
    const targetParams = new URLSearchParams(queryPart)
    const currentParams = new URLSearchParams(search)
    for (const [key, value] of targetParams.entries()) {
      if (currentParams.get(key) !== value) return false
    }
    return true
  }
  if (pathPart === '/sportsbook') {
    return pathname === '/sportsbook' && !search && !hash
  }
  return pathname === pathPart || pathname.startsWith(`${pathPart}/`)
}

function SidebarContent({
  collapsed,
  onToggleCollapse,
  onNavigate,
  onCloseMobile,
}: {
  collapsed: boolean
  onToggleCollapse?: () => void
  onNavigate?: () => void
  onCloseMobile?: () => void
}) {
  const location = useLocation()
  const pinnedGames = walletStore((s) => s.pinnedGames)
  const favorites = walletStore((s) => s.favorites)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const flexVaultCount = walletStore((s) => s.flexVaultHits.length)
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)

  const displayName = useProfileStore((s) => s.displayName)
  const avatarId = useProfileStore((s) => s.avatarId)
  const profileAvatar = useMemo(() => getProfileAvatarById(avatarId), [avatarId])

  const [activeVertical, setActiveVertical] = useState<'casino' | 'sports'>(() =>
    location.pathname.startsWith('/sportsbook') ? 'sports' : 'casino',
  )
  const [exploreOpen, setExploreOpen] = useState(true)
  const [pinnedOpen, setPinnedOpen] = useState(true)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => ({
    slots:
      location.pathname === '/jade-qipao-ways' ||
      location.pathname === '/celestial-princess' ||
      location.pathname === '/moonlight-trinity' ||
      location.pathname === '/prism-pop' ||
      location.pathname === '/obsidian-shatter',
    markets:
      location.pathname === '/leverage-arena' ||
      location.pathname === '/pulse-markets' ||
      location.pathname === '/stock-market-live',
    cs2:
      location.pathname === '/skin-jackpot' ||
      location.pathname === '/skin-coinflip' ||
      location.pathname === '/case-battles' ||
      location.pathname === '/skin-roulette',
  }))
  const prevPathRef = useRef(location.pathname)

  useEffect(() => {
    if (location.pathname !== prevPathRef.current) {
      prevPathRef.current = location.pathname
      setActiveVertical(location.pathname.startsWith('/sportsbook') ? 'sports' : 'casino')
      if (
        location.pathname === '/jade-qipao-ways' ||
        location.pathname === '/celestial-princess' ||
        location.pathname === '/moonlight-trinity' ||
        location.pathname === '/prism-pop' ||
        location.pathname === '/obsidian-shatter'
      ) {
        setExpandedGroups((prev) => ({ ...prev, slots: true }))
      } else if (
        location.pathname === '/leverage-arena' ||
        location.pathname === '/pulse-markets' ||
        location.pathname === '/stock-market-live'
      ) {
        setExpandedGroups((prev) => ({ ...prev, markets: true }))
      } else if (
        location.pathname === '/skin-jackpot' ||
        location.pathname === '/skin-coinflip' ||
        location.pathname === '/case-battles' ||
        location.pathname === '/skin-roulette'
      ) {
        setExpandedGroups((prev) => ({ ...prev, cs2: true }))
      }
    }
  }, [location.pathname])

  const categoryCounts = useMemo(() => {
    let slots = 0
    let originals = 0
    let liveTables = 0
    let cs2Arena = 0
    for (const entry of GAME_CATALOG) {
      if (entry.category === 'slots') slots += 1
      else if (entry.category === 'originals') originals += 1
      else if (entry.category === 'tables' || entry.category === 'arcade') liveTables += 1
      if (CS2_ARENA_SLUGS.has(entry.slug)) cs2Arena += 1
    }
    return { slots, originals, liveTables, cs2Arena }
  }, [])

  const exploreItems: ExploreItem[] = useMemo(
    () => [
      {
        id: 'slots',
        label: 'Slots',
        to: '/slots-lobby',
        icon: Layers3,
        count: categoryCounts.slots,
        matchPaths: ['/slots-lobby', '/slots', '/jade-qipao-ways', '/prism-pop', '/obsidian-shatter'],
        children: [
          { label: 'Jade Qipao Ways', to: '/jade-qipao-ways', icon: Sparkles },
          { label: 'Prism Pop', to: '/prism-pop', icon: Sparkles },
          { label: 'Obsidian Shatter', to: '/obsidian-shatter', icon: Flame },
          { label: 'Celestial Princess', to: '/celestial-princess', icon: WandSparkles },
          { label: 'Moonlight Trinity', to: '/moonlight-trinity', icon: MoonStar },
        ],
      },
      {
        id: 'originals',
        label: 'Originals',
        to: '/originals',
        icon: Sparkles,
        count: categoryCounts.originals,
      },
      {
        id: 'markets',
        label: 'Live Markets',
        to: '/pulse-markets',
        icon: TrendingUp,
        count: 3,
        children: [
          { label: 'Leverage Arena', to: '/leverage-arena' },
          { label: 'Pulse Markets', to: '/pulse-markets' },
          { label: 'Stock Market Live', to: '/stock-market-live' },
        ],
      },
      {
        id: 'live-tables',
        label: 'Live & Tables',
        to: '/live',
        icon: Radio,
        count: categoryCounts.liveTables,
        matchPaths: [
          '/live',
          '/mahjong-vip',
          '/baccarat-squeeze',
          '/three-card-poker',
          '/lightning-dice',
          '/ultimate-holdem',
          '/craps-live',
          '/bac-bo',
        ],
      },
      {
        id: 'cs2',
        label: 'CS2 Arena',
        to: '/cases',
        icon: Package,
        count: categoryCounts.cs2Arena,
        matchPaths: [
          '/cases',
          '/case-battles',
          '/skin-jackpot',
          '/skin-coinflip',
          '/skin-roulette',
          '/inventory',
          '/upgrader',
          '/roll',
          '/packs',
          '/clucknboom',
          '/diceduels',
        ],
        children: [
          { label: 'Skin Jackpot', to: '/skin-jackpot' },
          { label: 'Skin Coinflip', to: '/skin-coinflip' },
          { label: 'Case Battles', to: '/case-battles' },
          { label: 'Skin Roulette X14', to: '/skin-roulette' },
        ],
      },
      {
        id: 'sportsbook',
        label: 'Sportsbook',
        to: '/sportsbook',
        icon: Trophy,
      },
    ],
    [categoryCounts],
  )

  const resolvedPins = useMemo(
    () =>
      pinnedGames
        .map((slug) => catalogBySlug[slug])
        .filter(Boolean)
        .slice(0, 4),
    [pinnedGames],
  )

  const quickMenu = [
    {
      id: 'lobby',
      label: 'Lobby',
      to: '/',
      icon: Home,
      count: null as number | null,
      accent: 'default' as const,
      matchPaths: undefined as readonly string[] | undefined,
    },
    {
      id: 'favorites',
      label: 'Favorites',
      to: '/?view=favorites',
      icon: Star,
      count: favorites.length > 0 ? favorites.length : null,
      accent: 'gold' as const,
      matchPaths: undefined as readonly string[] | undefined,
    },
    {
      id: 'recent',
      label: 'Recent',
      to: '/?view=recent',
      icon: Clock,
      count: recentlyPlayed.length > 0 ? recentlyPlayed.length : null,
      accent: 'default' as const,
      matchPaths: undefined as readonly string[] | undefined,
    },
    {
      id: 'vip-challenges',
      label: 'VIP & Challenges',
      to: '/missions',
      icon: Crown,
      count: null as number | null,
      accent: 'emerald' as const,
      matchPaths: ['/missions', '/vip'] as readonly string[],
    },
  ]

  const utilityItems = [
    {
      label: 'Activity Vault',
      to: '/activity',
      icon: Archive,
      count: flexVaultCount > 0 ? flexVaultCount : null,
    },
    {
      label: 'Fairness',
      to: '/verify',
      icon: ShieldCheck,
      count: null as number | null,
    },
    {
      label: 'Settings',
      to: '/settings',
      icon: Settings,
      count: null as number | null,
    },
  ]

  const handleSelectVertical = (next: 'casino' | 'sports') => {
    if (next === activeVertical) return
    playSound('click')
    triggerHaptic('tap')
    setActiveVertical(next)
  }

  const toggleSubGroup = (id: string) => {
    playSound('click')
    triggerHaptic('tap')
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div className="flex h-full flex-col bg-[var(--bg-panel)] select-none">
      {/* Top Switcher: Casino | Sports + Collapse Toggle */}
      <div className="flex h-16 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border)]/70 px-2">
        {!collapsed ? (
          <div
            role="tablist"
            aria-label="Vertical switcher"
            className="grid min-w-0 flex-1 grid-cols-2 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeVertical === 'casino'}
              onClick={() => handleSelectVertical('casino')}
              className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-extrabold transition ${
                activeVertical === 'casino'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Dices className="h-3.5 w-3.5 shrink-0" />
              <span>Casino</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeVertical === 'sports'}
              onClick={() => handleSelectVertical('sports')}
              className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-extrabold transition ${
                activeVertical === 'sports'
                  ? 'bg-[#14805e] text-[#ffdf1a] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Trophy className="h-3.5 w-3.5 shrink-0" />
              <span>Sports</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => handleSelectVertical(activeVertical === 'casino' ? 'sports' : 'casino')}
            aria-label={`Switch to ${activeVertical === 'casino' ? 'Sports' : 'Casino'}`}
            title={activeVertical === 'casino' ? 'Casino (click for Sports)' : 'Sports (click for Casino)'}
            className={`mx-auto grid h-9 w-9 place-items-center rounded-lg transition ${
              activeVertical === 'sports'
                ? 'bg-[#14805e] text-[#ffdf1a]'
                : 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
            }`}
          >
            {activeVertical === 'sports' ? (
              <Trophy className="h-4 w-4" />
            ) : (
              <Dices className="h-4 w-4" />
            )}
          </button>
        )}

        {onToggleCollapse && !collapsed && (
          <button
            type="button"
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              onToggleCollapse()
            }}
            aria-label="Collapse sidebar"
            title="Collapse rail"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}

        {onCloseMobile && !collapsed && (
          <button
            type="button"
            onClick={() => {
              playSound('click')
              onCloseMobile()
            }}
            aria-label="Close navigation menu"
            title="Close menu"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Expand rail button when collapsed */}
      {collapsed && onToggleCollapse && (
        <div className="flex shrink-0 justify-center border-b border-[var(--border)]/50 py-1">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              onToggleCollapse()
            }}
            aria-label="Expand sidebar"
            title="Expand rail"
            className="grid h-7 w-7 place-items-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Primary Concise Navigation Body */}
      <nav
        className="flex-1 space-y-2.5 overflow-y-auto px-2 py-2.5"
        aria-label="Primary navigation"
      >
        {activeVertical === 'casino' ? (
          <>
            {/* 4-Row Compact Quick Menu */}
            <div className="space-y-0.5" aria-label="Quick menu">
              {quickMenu.map(({ id, label, to, icon: Icon, count, accent, matchPaths }) => {
                const active = isNavItemActive(
                  to,
                  location.pathname,
                  location.search,
                  location.hash,
                  matchPaths,
                )
                return (
                  <Link
                    key={id}
                    to={to}
                    onClick={() => {
                      playSound('click')
                      onNavigate?.()
                    }}
                    title={collapsed ? (count ? `${label} (${count})` : label) : undefined}
                    className={`group relative flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] font-semibold transition ${
                      collapsed ? 'justify-center px-0' : ''
                    } ${
                      active
                        ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_2.5px_0_0_var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 transition ${
                        active
                          ? 'text-[var(--accent-primary)]'
                          : accent === 'gold' && count
                            ? 'text-[var(--accent-gold)]'
                            : accent === 'emerald'
                              ? 'text-amber-300/85 group-hover:text-amber-300'
                              : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                      }`}
                    />
                    {!collapsed && <span className="whitespace-nowrap">{label}</span>}
                    {!collapsed && count !== null && (
                      <span
                        className={`ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                          accent === 'gold'
                            ? 'bg-amber-400/15 text-amber-300'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                    {collapsed && count !== null && (
                      <span
                        className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${
                          accent === 'gold' ? 'bg-[var(--accent-gold)]' : 'bg-[var(--text-muted)]'
                        }`}
                      />
                    )}
                  </Link>
                )
              })}
            </div>

            <div className="border-t border-[var(--border)]/60" />

            {/* Single Clean Collapsible Category Section: Explore */}
            <div>
              {!collapsed && (
                <button
                  type="button"
                  aria-expanded={exploreOpen}
                  onClick={() => {
                    playSound('click')
                    setExploreOpen((prev) => !prev)
                  }}
                  className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition hover:bg-[var(--bg-surface)]/60"
                >
                  <span className="text-[10px] font-extrabold tracking-[0.14em] text-[var(--text-muted)] uppercase">
                    Explore
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--text-muted)] tabular-nums">
                      {exploreItems.length}
                    </span>
                    <ChevronDown
                      className={`h-3 w-3 text-[var(--text-muted)] transition-transform duration-200 ${
                        exploreOpen ? '' : '-rotate-90'
                      }`}
                    />
                  </span>
                </button>
              )}

              {(collapsed || exploreOpen) && (
                <div className="space-y-0.5">
                  {exploreItems.map((item) => {
                    const Icon = item.icon
                    const hasChildren = Boolean(item.children && item.children.length > 0)
                    const isSubExpanded = Boolean(expandedGroups[item.id])
                    const active = isNavItemActive(
                      item.to,
                      location.pathname,
                      location.search,
                      location.hash,
                      item.matchPaths,
                    )

                    return (
                      <div key={item.id}>
                        <div
                          className={`group flex items-center rounded-lg transition ${
                            active
                              ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_2.5px_0_0_var(--accent-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Link
                            to={item.to}
                            onClick={() => {
                              playSound('click')
                              onNavigate?.()
                            }}
                            title={collapsed ? item.label : undefined}
                            className={`flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-[12.5px] font-semibold ${
                              collapsed ? 'justify-center px-0' : ''
                            }`}
                          >
                            <Icon
                              className={`h-4 w-4 shrink-0 transition ${
                                active
                                  ? 'text-[var(--accent-primary)]'
                                  : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                              }`}
                            />
                            {!collapsed && <span className="whitespace-nowrap">{item.label}</span>}
                            {!collapsed && item.count !== undefined && !hasChildren && (
                              <span className="ml-auto rounded-full bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--text-muted)] tabular-nums">
                                {item.count}
                              </span>
                            )}
                          </Link>

                          {!collapsed && hasChildren && (
                            <button
                              type="button"
                              onClick={() => toggleSubGroup(item.id)}
                              aria-label={`Toggle ${item.label} quick links`}
                              aria-expanded={isSubExpanded}
                              className="mr-1 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]"
                            >
                              {item.count !== undefined && (
                                <span className="tabular-nums">{item.count}</span>
                              )}
                              <ChevronDown
                                className={`h-3 w-3 transition-transform duration-150 ${
                                  isSubExpanded ? '' : '-rotate-90'
                                }`}
                              />
                            </button>
                          )}
                        </div>

                        {/* Compact Sub-Links ONLY when expanded */}
                        {!collapsed && hasChildren && isSubExpanded && (
                          <div className="ml-4 mt-0.5 space-y-0.5 border-l border-[var(--border)]/70 pl-2">
                            {item.children!.map((child) => {
                              const ChildIcon = child.icon
                              const childActive = location.pathname === child.to
                              return (
                                <Link
                                  key={child.to}
                                  to={child.to}
                                  onClick={() => {
                                    playSound('click')
                                    onNavigate?.()
                                  }}
                                  className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-semibold transition ${
                                    childActive
                                      ? 'bg-[var(--bg-surface-hover)] text-[var(--accent-primary)]'
                                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {ChildIcon ? (
                                    <ChildIcon className="h-3 w-3 shrink-0" />
                                  ) : (
                                    <span
                                      aria-hidden="true"
                                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-65"
                                    />
                                  )}
                                  <span className="whitespace-nowrap">{child.label}</span>
                                </Link>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="border-t border-[var(--border)]/60" />

            {/* Tight Pinned (4) Quick Jump Strip */}
            <div>
              {!collapsed && (
                <button
                  type="button"
                  aria-expanded={pinnedOpen}
                  onClick={() => {
                    playSound('click')
                    setPinnedOpen((prev) => !prev)
                  }}
                  className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition hover:bg-[var(--bg-surface)]/60"
                >
                  <span className="flex items-center gap-1.5 text-[10px] font-extrabold tracking-[0.14em] text-[var(--text-muted)] uppercase">
                    <Pin className="h-3 w-3 text-[var(--accent-gold)]" />
                    Pinned
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--text-muted)] tabular-nums">
                      {resolvedPins.length}
                    </span>
                    <ChevronDown
                      className={`h-3 w-3 text-[var(--text-muted)] transition-transform duration-200 ${
                        pinnedOpen ? '' : '-rotate-90'
                      }`}
                    />
                  </span>
                </button>
              )}

              {(collapsed || pinnedOpen) &&
                (resolvedPins.length > 0 ? (
                  <div className="space-y-0.5">
                    {resolvedPins.map((game) => {
                      const active = location.pathname === game.route
                      return (
                        <div
                          key={game.slug}
                          className={`group flex items-center rounded-lg transition ${
                            active
                              ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_2.5px_0_0_var(--accent-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Link
                            to={game.route}
                            onClick={() => {
                              playSound('click')
                              onNavigate?.()
                            }}
                            title={collapsed ? game.title : undefined}
                            className={`flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-[12px] font-semibold ${
                              collapsed ? 'justify-center px-0' : ''
                            }`}
                          >
                            <span
                              className="h-2 w-2 shrink-0 rounded-full ring-2 ring-white/10"
                              style={{ backgroundColor: game.accent }}
                              aria-hidden="true"
                            />
                            {!collapsed && <span className="whitespace-nowrap">{game.title}</span>}
                          </Link>
                          {!collapsed && (
                            <button
                              type="button"
                              onClick={() => {
                                playSound('click')
                                togglePinnedGame(game.slug as GameSlug)
                              }}
                              aria-label={`Unpin ${game.title}`}
                              title={`Unpin ${game.title}`}
                              className="mr-1 grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--accent-gold)]/75 opacity-0 transition hover:bg-[var(--bg-canvas)] hover:text-[var(--accent-gold)] group-hover:opacity-100 focus:opacity-100"
                            >
                              <Star className="h-3 w-3 fill-current" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  !collapsed && (
                    <p className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/45 px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
                      Star any game to pin (max 4).
                    </p>
                  )
                ))}
            </div>
          </>
        ) : (
          /* Clean Sportsbook Vertical Navigation */
          <div className="space-y-0.5" aria-label="Sportsbook navigation">
            {!collapsed && (
              <div className="mb-1 flex items-center justify-between px-2 py-1">
                <span className="text-[10px] font-extrabold tracking-[0.14em] text-[var(--text-muted)] uppercase">
                  Sportsbook
                </span>
                <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--text-muted)] tabular-nums">
                  {SPORTS_ITEMS.length}
                </span>
              </div>
            )}
            {SPORTS_ITEMS.map(({ label, to, icon: Icon, live }) => {
              const active = isNavItemActive(to, location.pathname, location.search, location.hash)
              return (
                <Link
                  key={to}
                  to={to}
                  onClick={() => {
                    playSound('click')
                    onNavigate?.()
                  }}
                  title={collapsed ? label : undefined}
                  className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] font-semibold transition ${
                    collapsed ? 'justify-center px-0' : ''
                  } ${
                    active
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_2.5px_0_0_#14805e]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active
                        ? 'text-[#ffdf1a]'
                        : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                    }`}
                  />
                  {!collapsed && <span className="whitespace-nowrap">{label}</span>}
                  {!collapsed && live && (
                    <span className="ml-auto rounded bg-[#14805e] px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider text-[#ffdf1a] uppercase">
                      LIVE
                    </span>
                  )}
                </Link>
              )
            })}
          </div>
        )}
      </nav>

      {/* Sticky Bottom Utility Strip */}
      <div className="mt-auto shrink-0 border-t border-[var(--border)]/70 bg-[var(--bg-panel)] px-2 py-2">
        {/* 1-Tap Profile Passport Card */}
        <Link
          to="/profile"
          onClick={() => {
            playSound('click')
            onNavigate?.()
          }}
          title={collapsed ? `${displayName} · Profile Passport` : undefined}
          className={`mb-1.5 flex items-center gap-2.5 rounded-lg border px-2 py-1.5 transition ${
            collapsed ? 'justify-center px-0' : ''
          } ${
            location.pathname.startsWith('/profile')
              ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/12 text-[var(--text-primary)]'
              : 'border-[var(--border)]/80 bg-[var(--bg-canvas)]/70 text-[var(--text-secondary)] hover:border-white/20 hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
          }`}
        >
          <img
            src={profileAvatar.src}
            alt=""
            className="h-6 w-6 shrink-0 rounded-full border object-cover"
            style={{ borderColor: profileAvatar.accentHex }}
          />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-extrabold leading-tight text-[var(--text-primary)]">
                {displayName}
              </p>
              <p className="truncate text-[9.5px] font-semibold text-[var(--text-muted)]">
                Profile Passport
              </p>
            </div>
          )}
        </Link>

        <div className="space-y-0.5">
          {utilityItems.map(({ label, to, icon: Icon, count }) => {
            const active = isNavItemActive(to, location.pathname, location.search, location.hash)
            return (
              <Link
                key={to}
                to={to}
                onClick={() => {
                  playSound('click')
                  onNavigate?.()
                }}
                title={collapsed ? label : undefined}
                className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] font-semibold transition ${
                  collapsed ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active
                      ? 'text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                  }`}
                />
                {!collapsed && <span className="whitespace-nowrap">{label}</span>}
                {!collapsed && count !== null && (
                  <span className="ml-auto rounded-full bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-300 tabular-nums">
                    {count}
                  </span>
                )}
              </Link>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function Sidebar({
  collapsed: controlledCollapsed,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps = {}) {
  const [internalCollapsed, setInternalCollapsed] = useState(false)
  const collapsed = controlledCollapsed ?? internalCollapsed
  const handleToggle = onToggleCollapse ?? (() => setInternalCollapsed((prev) => !prev))

  useEffect(() => {
    if (!mobileOpen || !onCloseMobile) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseMobile()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, onCloseMobile])

  return (
    <>
      {/* Desktop Sticky Rail: 216px expanded <-> 60px icon-only */}
      <aside
        className={`hidden shrink-0 border-r border-[var(--border)] bg-[var(--bg-panel)] transition-[width] duration-200 md:sticky md:top-0 md:flex md:h-screen md:flex-col ${
          collapsed ? 'w-[60px]' : 'w-[216px]'
        }`}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapse={handleToggle} />
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs transition-opacity"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 flex h-full w-[240px] max-w-[82vw] flex-col border-r border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl">
            <SidebarContent
              collapsed={false}
              onNavigate={onCloseMobile}
              onCloseMobile={onCloseMobile}
            />
          </aside>
        </div>
      )}
    </>
  )
}
