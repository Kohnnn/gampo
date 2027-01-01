import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Bomb,
  ChevronLeft,
  ChevronRight,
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
  Package,
  Palette,
  Pin,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Swords,
  Target,
  Ticket,
  Trophy,
  X,
  type LucideIcon,
} from 'lucide-react'
import { catalogBySlug } from '../core/catalog'
import { walletStore, type AppSkin } from '../core/walletStore'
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
}

interface NavSection {
  title: string
  items: NavItem[]
}

const CASINO_SECTIONS: NavSection[] = [
  {
    title: 'Casino',
    items: [
      { label: 'Lobby', to: '/', icon: Home },
      { label: 'GamPo Originals', to: '/originals', icon: Sparkles },
      { label: 'Slots', to: '/slots-lobby', icon: Layers3 },
      { label: 'Live & Tables', to: '/live', icon: Radio },
    ],
  },
  {
    title: 'CS2 Arena',
    items: [
      { label: 'Roll', to: '/roll', icon: Disc3, badge: '14×' },
      { label: "Cluck 'N' Boom", to: '/clucknboom', icon: Bomb },
      { label: 'Dice Duels', to: '/diceduels', icon: Swords, badge: 'PvP' },
      { label: 'Upgrader', to: '/upgrader', icon: Crosshair, badge: 'CS2' },
      { label: 'Cases & Battles', to: '/cases', icon: Package },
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
  if (to === '/') return pathname === '/'
  const [rawPath, hashPart] = to.split('#')
  const [pathPart, queryPart] = rawPath.split('?')

  if (hashPart) {
    return pathname === pathPart && hash === `#${hashPart}`
  }
  if (queryPart) {
    return pathname === pathPart && search === `?${queryPart}`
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
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const skin = walletStore((s) => s.skin)
  const setSkin = walletStore((s) => s.setSkin)

  const [activeVertical, setActiveVertical] = useState<'casino' | 'sports'>(() =>
    location.pathname.startsWith('/sportsbook') ? 'sports' : 'casino',
  )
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

  const handleSelectSkin = (next: AppSkin) => {
    if (next === skin) return
    playSound('click')
    setSkin(next)
  }

  const handleSelectVertical = (next: 'casino' | 'sports') => {
    if (next === activeVertical) return
    playSound('click')
    setActiveVertical(next)
  }

  const sections = activeVertical === 'sports' ? SPORTS_SECTIONS : CASINO_SECTIONS

  return (
    <div className="flex h-full flex-col bg-[var(--bg-panel)]">
      {/* Top Stake.com Iconic Casino | Sports Split Toggle + Collapse Control */}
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
      <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4" aria-label="Primary navigation">
        {/* Persistent Pinned Games (Casino vertical) */}
        {activeVertical === 'casino' && (
          <div>
            {!collapsed && (
              <div className="mb-2 flex items-center justify-between px-2.5">
                <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                  <Pin className="h-3 w-3 text-[var(--accent-gold)]" />
                  Pinned Games
                </span>
                <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                  {resolvedPins.length}
                </span>
              </div>
            )}

            {resolvedPins.length > 0 ? (
              <div className="space-y-1">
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
            )}
          </div>
        )}

        {/* Active Vertical Navigation Groups */}
        {sections.map((section) => (
          <div key={section.title}>
            {!collapsed && (
              <p className="mb-1.5 px-2.5 text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                {section.title}
              </p>
            )}
            <div className="space-y-1">
              {section.items.map(({ label, to, icon: Icon, badge }) => {
                const active = isNavItemActive(to, location.pathname, location.search, location.hash)
                return (
                  <Link
                    key={to}
                    to={to}
                    onClick={onNavigate}
                    title={collapsed ? label : undefined}
                    className={`group flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm font-semibold transition ${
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
                    {!collapsed && badge && (
                      <span className="ml-auto rounded bg-[#14805e] px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider text-[#ffdf1a]">
                        {badge}
                      </span>
                    )}
                  </Link>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Footer: Theme: Stake | Rainbet | CSGORoll Segmented Switch + Educational Notice */}
      <div className="border-t border-[var(--border)]/70 p-3">
        {!collapsed ? (
          <>
            <div className="space-y-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-muted)]">
                <Palette className="h-3.5 w-3.5" />
                Theme Skin
              </span>
              <div
                role="group"
                aria-label="Theme skin switcher"
                className="grid grid-cols-3 gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleSelectSkin('stake')}
                  aria-pressed={skin === 'stake'}
                  className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[10px] font-bold transition ${
                    skin === 'stake'
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1475e1]" aria-hidden="true" />
                  <span>Stake</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSkin('rainbet')}
                  aria-pressed={skin === 'rainbet'}
                  className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[10px] font-bold transition ${
                    skin === 'rainbet'
                      ? 'bg-[#7c3aed]/30 text-[var(--text-primary)] ring-1 ring-[#7c3aed]/70'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#7c3aed]" aria-hidden="true" />
                  <span>Rainbet</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSkin('csgoroll')}
                  aria-pressed={skin === 'csgoroll'}
                  className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[10px] font-bold transition ${
                    skin === 'csgoroll'
                      ? 'bg-[#00c74d]/25 text-[#00e701] ring-1 ring-[#00e701]/65'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#00e701]" aria-hidden="true" />
                  <span>CSGORoll</span>
                </button>
              </div>
            </div>
            <p className="mt-2.5 text-[10px] leading-4 text-[var(--text-muted)]">
              Virtual-credit educational simulator. No real money, accounts, or payouts.
            </p>
          </>
        ) : (
          <button
            type="button"
            onClick={() =>
              handleSelectSkin(
                skin === 'stake' ? 'rainbet' : skin === 'rainbet' ? 'csgoroll' : 'stake',
              )
            }
            aria-label={`Switch theme skin (current: ${skin === 'stake' ? 'Stake' : skin === 'rainbet' ? 'Rainbet' : 'CSGORoll'})`}
            title={`Theme: ${skin === 'stake' ? 'Stake' : skin === 'rainbet' ? 'Rainbet' : 'CSGORoll'} (click to cycle)`}
            className="mx-auto grid h-9 w-9 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <span
              className="h-3 w-3 rounded-full"
              style={{
                backgroundColor:
                  skin === 'stake' ? '#1475e1' : skin === 'rainbet' ? '#7c3aed' : '#00e701',
              }}
              aria-hidden="true"
            />
          </button>
        )}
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
