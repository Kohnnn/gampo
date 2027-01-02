import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Backpack,
  Bomb,
  Briefcase,
  Building2,
  ChartCandlestick,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  Crosshair,
  Crown,
  Dices,
  Disc3,
  Flame,
  Gamepad2,
  Gem,
  Home,
  Layers3,
  MoonStar,
  Music,
  Orbit,
  Package,
  Pin,
  Plane,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Swords,
  Target,
  Ticket,
  TrendingUp,
  Trophy,
  WandSparkles,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { catalogBySlug } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameSlug } from '../core/types'

export interface SidebarProps {
  collapsed?: boolean
  onToggleCollapse?: () => void
  mobileOpen?: boolean
  onCloseMobile?: () => void
}

interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  badge?: string
  badgeTone?: 'default' | 'new'
}

interface NavSection {
  title: string
  items: NavItem[]
}

const CASINO_SECTIONS: NavSection[] = [
  {
    title: 'Casino',
    items: [
      { label: 'Popular Games', to: '/?sort=popular', icon: Flame },
      { label: 'GamPo Originals', to: '/originals', icon: Sparkles },
      { label: 'Slots', to: '/slots-lobby', icon: Layers3 },
      { label: 'Live & Tables', to: '/live', icon: Radio },
    ],
  },
  {
    title: 'Anime Slots',
    items: [
      { label: 'Celestial Princess 1000', to: '/celestial-princess', icon: WandSparkles, badge: 'NEW', badgeTone: 'new' },
      { label: 'Moonlight Trinity', to: '/moonlight-trinity', icon: MoonStar, badge: 'NEW', badgeTone: 'new' },
    ],
  },
  {
    title: 'Live Game Shows',
    items: [
      { label: 'Crazy Pachinko Live', to: '/crazy-pachinko', icon: CircleDot, badge: 'NEW', badgeTone: 'new' },
      { label: 'Mega Ball 100× Live', to: '/mega-ball', icon: Orbit, badge: 'NEW', badgeTone: 'new' },
      { label: 'Dragon Tiger VIP', to: '/dragon-tiger', icon: Flame, badge: 'NEW', badgeTone: 'new' },
      { label: 'Stock Market Live', to: '/stock-market-live', icon: ChartCandlestick, badge: 'NEW', badgeTone: 'new' },
      { label: 'Metropolis Tycoon Live', to: '/metropolis-tycoon', icon: Building2, badge: 'NEW', badgeTone: 'new' },
      { label: "Banker's Vault", to: '/bankers-vault', icon: Briefcase, badge: 'NEW', badgeTone: 'new' },
      { label: 'Funky Disco 64', to: '/funky-disco', icon: Music, badge: 'NEW', badgeTone: 'new' },
      { label: 'Aviator JetX Pro', to: '/aviator-jetx', icon: Plane, badge: 'NEW', badgeTone: 'new' },
    ],
  },
  {
    title: 'New Flagships',
    items: [
      { label: 'Slot Bonus Battles', to: '/bonus-battles', icon: Swords, badge: 'NEW', badgeTone: 'new' },
      { label: 'Crazy Showdown Wheel', to: '/crazy-wheel', icon: Disc3, badge: 'NEW', badgeTone: 'new' },
      { label: '1000× Leverage Arena', to: '/leverage-arena', icon: TrendingUp, badge: 'NEW', badgeTone: 'new' },
      { label: 'Pulse Markets 5M', to: '/pulse-markets', icon: Zap, badge: 'NEW', badgeTone: 'new' },
      { label: 'Lightning Roulette', to: '/lightning-roulette', icon: Zap, badge: 'NEW', badgeTone: 'new' },
    ],
  },
  {
    title: 'CS2 Arena',
    items: [
      { label: 'Cases & Battles', to: '/cases', icon: Package },
      { label: 'CS2 Inventory', to: '/inventory', icon: Backpack },
      { label: 'Upgrader', to: '/upgrader', icon: Crosshair, badge: 'CS2' },
      { label: 'Roll', to: '/roll', icon: Disc3, badge: '14×' },
      { label: "Cluck 'N' Boom", to: '/clucknboom', icon: Bomb },
      { label: 'Dice Duels', to: '/diceduels', icon: Swords, badge: 'PvP' },
    ],
  },
  {
    title: 'Platform',
    items: [
      { label: 'Missions', to: '/missions', icon: Target },
      { label: 'VIP Club', to: '/vip', icon: Crown },
      { label: 'Collections', to: '/collections', icon: Gem },
      { label: 'Verify Fairness', to: '/verify', icon: ShieldCheck },
      { label: 'Settings', to: '/settings', icon: Settings },
    ],
  },
]

const SPORTS_SECTIONS: NavSection[] = [
  {
    title: 'Sportsbook',
    items: [
      { label: 'Sportsbook Home', to: '/sportsbook', icon: Trophy },
      { label: 'In-Play', to: '/sportsbook?view=live', icon: Flame, badge: 'LIVE' },
      { label: 'Starting Soon', to: '/sportsbook?view=upcoming', icon: Clock },
    ],
  },
  {
    title: 'Top Sports',
    items: [
      { label: 'Soccer', to: '/sportsbook?sport=Soccer', icon: Trophy },
      { label: 'Basketball', to: '/sportsbook?sport=Basketball', icon: Target },
      { label: 'Tennis', to: '/sportsbook?sport=Tennis', icon: Sparkles },
      { label: 'Esports', to: '/sportsbook?sport=Esports', icon: Gamepad2 },
      { label: 'My Slips', to: '/sportsbook#slips', icon: Ticket },
    ],
  },
]

function isNavItemActive(
  to: string,
  pathname: string,
  search: string,
  hash: string,
): boolean {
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
}: {
  collapsed: boolean
  onToggleCollapse?: () => void
  onNavigate?: () => void
}) {
  const location = useLocation()
  const pinnedGames = walletStore((s) => s.pinnedGames)
  const favorites = walletStore((s) => s.favorites)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const inventoryCount = walletStore((s) => s.caseInventory.length)

  const [activeVertical, setActiveVertical] = useState<'casino' | 'sports'>(() =>
    location.pathname.startsWith('/sportsbook') ? 'sports' : 'casino',
  )
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({})
  const prevPathRef = useRef(location.pathname)

  useEffect(() => {
    if (location.pathname !== prevPathRef.current) {
      prevPathRef.current = location.pathname
      setActiveVertical(location.pathname.startsWith('/sportsbook') ? 'sports' : 'casino')
    }
  }, [location.pathname])

  const resolvedPins = pinnedGames
    .map((slug) => catalogBySlug[slug])
    .filter(Boolean)

  const handleSelectVertical = (next: 'casino' | 'sports') => {
    if (next === activeVertical) return
    playSound('click')
    setActiveVertical(next)
  }

  const toggleSection = (sectionKey: string) => {
    playSound('click')
    setCollapsedSections((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }))
  }

  const quickAccessItems = [
    {
      id: 'home',
      label: 'Home',
      to: '/',
      icon: Home,
      badge: null as string | null,
      badgeTone: 'default' as 'default' | 'gold' | 'new',
      hasDot: false,
    },
    {
      id: 'favorites',
      label: 'Favorites',
      to: '/?view=favorites',
      icon: Star,
      badge: favorites.length > 0 ? String(favorites.length) : null,
      badgeTone: 'gold' as const,
      hasDot: favorites.length > 0,
    },
    {
      id: 'recent',
      label: 'Recently Played',
      to: '/?view=recent',
      icon: Clock,
      badge: String(recentlyPlayed.length),
      badgeTone: 'default' as const,
      hasDot: recentlyPlayed.length > 0,
    },
    {
      id: 'new',
      label: 'New Releases',
      to: '/?view=new',
      icon: Sparkles,
      badge: 'NEW',
      badgeTone: 'new' as const,
      hasDot: true,
    },
  ]

  const sections = activeVertical === 'sports' ? SPORTS_SECTIONS : CASINO_SECTIONS

  return (
    <div className="flex h-full flex-col bg-[var(--bg-panel)]">
      {/* Top Casino | Sports Split Toggle + Collapse Control */}
      <div className="flex h-16 items-center justify-between gap-2 border-b border-[var(--border)]/70 px-2.5">
        {!collapsed ? (
          <div
            role="tablist"
            aria-label="Vertical switcher"
            className="grid min-w-0 flex-1 grid-cols-2 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeVertical === 'casino'}
              onClick={() => handleSelectVertical('casino')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-extrabold transition ${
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
              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-extrabold transition ${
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
            title={activeVertical === 'casino' ? 'Casino active (click for Sports)' : 'Sports active (click for Casino)'}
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
              onToggleCollapse()
            }}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Collapsed expand button */}
      {collapsed && onToggleCollapse && (
        <div className="flex justify-center border-b border-[var(--border)]/50 py-1.5">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              onToggleCollapse()
            }}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="grid h-7 w-7 place-items-center rounded-md text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Scrollable Navigation Sections */}
      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3.5" aria-label="Primary navigation">
        {/* Top Quick-Access Casino Discovery Block */}
        {activeVertical === 'casino' && (
          <div
            aria-label="Quick access"
            className={
              collapsed
                ? 'space-y-1 border-b border-[var(--border)]/60 pb-3'
                : 'space-y-0.5 rounded-xl border border-[var(--border)]/75 bg-[var(--bg-canvas)]/65 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]'
            }
          >
            {quickAccessItems.map(({ id, label, to, icon: Icon, badge, badgeTone, hasDot }) => {
              const active = isNavItemActive(to, location.pathname, location.search, location.hash)
              const tooltip =
                id === 'favorites' && favorites.length > 0
                  ? `${label} (${favorites.length})`
                  : id === 'recent'
                    ? `${label} (${recentlyPlayed.length})`
                    : label

              return (
                <Link
                  key={id}
                  to={to}
                  onClick={() => {
                    playSound('click')
                    onNavigate?.()
                  }}
                  title={collapsed ? tooltip : undefined}
                  className={`group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-bold transition ${
                    collapsed ? 'justify-center' : ''
                  } ${
                    active
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_3px_0_0_var(--accent-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 transition ${
                      active
                        ? 'text-[var(--accent-primary)]'
                        : id === 'favorites' && favorites.length > 0
                          ? 'text-[var(--accent-gold)]'
                          : id === 'new'
                            ? 'text-emerald-400'
                            : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{label}</span>}

                  {!collapsed && badge && (
                    <span
                      className={`ml-auto shrink-0 px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                        badgeTone === 'new'
                          ? 'rounded-full border border-emerald-400/50 bg-emerald-500/18 text-[9px] tracking-wider text-emerald-300 uppercase shadow-[0_0_10px_rgba(0,231,1,0.28)]'
                          : badgeTone === 'gold'
                            ? 'rounded-full border border-amber-400/45 bg-amber-400/18 text-amber-200'
                            : Number(badge) > 0
                              ? 'rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-white/[0.06]'
                              : 'rounded-full bg-[var(--bg-panel)] text-[var(--text-muted)]'
                      }`}
                    >
                      {badge}
                    </span>
                  )}

                  {collapsed && hasDot && (
                    <span
                      className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${
                        badgeTone === 'gold'
                          ? 'bg-[var(--accent-gold)] shadow-[0_0_6px_rgba(245,166,35,0.8)]'
                          : badgeTone === 'new'
                            ? 'bg-emerald-400 shadow-[0_0_6px_rgba(0,231,1,0.85)]'
                            : 'bg-[var(--text-secondary)]'
                      }`}
                    />
                  )}
                </Link>
              )
            })}
          </div>
        )}

        {/* Persistent Collapsible Pinned Games (Casino vertical) */}
        {activeVertical === 'casino' && (
          <div>
            {!collapsed && (
              <button
                type="button"
                aria-expanded={!collapsedSections['pinned']}
                onClick={() => toggleSection('pinned')}
                className="mb-1.5 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left transition hover:bg-[var(--bg-surface)]/70"
              >
                <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                  <Pin className="h-3 w-3 text-[var(--accent-gold)]" />
                  Pinned Games
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                    {resolvedPins.length}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-200 ${
                      collapsedSections['pinned'] ? '-rotate-90' : ''
                    }`}
                  />
                </span>
              </button>
            )}

            {(collapsed || !collapsedSections['pinned']) &&
              (resolvedPins.length > 0 ? (
                <div className="space-y-0.5">
                  {resolvedPins.map((game) => {
                    const active = location.pathname === game.route
                    return (
                      <div
                        key={game.slug}
                        className={`group flex items-center rounded-lg transition ${
                          active
                            ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_3px_0_0_var(--accent-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Link
                          to={game.route}
                          onClick={onNavigate}
                          title={collapsed ? game.title : undefined}
                          className={`flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-xs font-semibold ${
                            collapsed ? 'justify-center' : ''
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white/10"
                            style={{ backgroundColor: game.accent }}
                            aria-hidden="true"
                          />
                          {!collapsed && <span className="truncate">{game.title}</span>}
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
                            className="mr-1.5 grid h-6 w-6 shrink-0 place-items-center rounded text-[var(--accent-gold)]/80 opacity-0 transition hover:bg-[var(--bg-canvas)] hover:text-[var(--accent-gold)] group-hover:opacity-100 focus:opacity-100"
                          >
                            <Star className="h-3.5 w-3.5 fill-current" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                !collapsed && (
                  <p className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/50 px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
                    Star any game to pin it here.
                  </p>
                )
              ))}
          </div>
        )}

        {/* Collapsible Active Vertical Navigation Groups */}
        {sections.map((section) => {
          const sectionKey = `${activeVertical}:${section.title}`
          const isSectionCollapsed = Boolean(collapsedSections[sectionKey])
          return (
            <div key={section.title}>
              {!collapsed && (
                <button
                  type="button"
                  aria-expanded={!isSectionCollapsed}
                  onClick={() => toggleSection(sectionKey)}
                  className="mb-1 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left transition hover:bg-[var(--bg-surface)]/70"
                >
                  <span className="text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                    {section.title}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold text-[var(--text-muted)]/80 tabular-nums">
                      {section.items.length}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-200 ${
                        isSectionCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                  </span>
                </button>
              )}

              {(collapsed || !isSectionCollapsed) && (
                <div className="space-y-0.5">
                  {section.items.map(({ label, to, icon: Icon, badge, badgeTone }) => {
                    const active = isNavItemActive(to, location.pathname, location.search, location.hash)
                    const isInventory = to === '/inventory'
                    return (
                      <Link
                        key={to}
                        to={to}
                        onClick={onNavigate}
                        title={
                          collapsed
                            ? isInventory
                              ? `${label} (${inventoryCount})`
                              : label
                            : undefined
                        }
                        className={`group relative flex items-center gap-3 rounded-lg px-2.5 py-2 text-[13px] font-semibold transition ${
                          collapsed ? 'justify-center' : ''
                        } ${
                          active
                            ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-[inset_3px_0_0_var(--accent-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 transition ${
                            active
                              ? 'text-[var(--accent-primary)]'
                              : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                          }`}
                        />
                        {!collapsed && <span className="truncate">{label}</span>}
                        {!collapsed && isInventory && (
                          <span
                            className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                              inventoryCount > 0
                                ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/35'
                                : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                            }`}
                          >
                            {inventoryCount}
                          </span>
                        )}
                        {!collapsed && !isInventory && badge && (
                          <span
                            className={`ml-auto shrink-0 px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider uppercase ${
                              badgeTone === 'new'
                                ? 'rounded-full border border-emerald-400/40 bg-emerald-500/15 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.2)]'
                                : 'rounded bg-[#14805e] text-[#ffdf1a]'
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                        {collapsed && isInventory && inventoryCount > 0 && (
                          <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
                        )}
                        {collapsed && !isInventory && badgeTone === 'new' && (
                          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.85)]" />
                        )}
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </nav>

      {/* Bottom Footer: Virtual-Credit Educational Notice */}
      {!collapsed && (
        <div className="border-t border-[var(--border)]/70 p-3">
          <p className="text-[10px] leading-4 text-[var(--text-muted)]">
            Virtual-credit educational simulator. No real money, accounts, or payouts.
          </p>
        </div>
      )}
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

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-[var(--border)] bg-[var(--bg-panel)] transition-[width] duration-200 md:sticky md:top-0 md:flex md:h-screen md:flex-col ${
          collapsed ? 'w-[72px]' : 'w-[248px]'
        }`}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapse={handleToggle} />
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 flex h-full w-[264px] max-w-[82vw] flex-col border-r border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl">
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="absolute right-2.5 top-2.5 z-20 grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarContent collapsed={false} onNavigate={onCloseMobile} />
          </aside>
        </div>
      )}
    </>
  )
}
