import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Crown,
  Dices,
  Gem,
  Home,
  Layers3,
  Package,
  Pin,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  Trophy,
  X,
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
}

interface NavSection {
  title: string
  items: NavItem[]
}

const SECTIONS: NavSection[] = [
  {
    title: 'Casino',
    items: [
      { label: 'Lobby', to: '/', icon: Home },
      { label: 'GamPo Originals', to: '/originals', icon: Sparkles },
      { label: 'Slots', to: '/slots-lobby', icon: Layers3 },
      { label: 'Live & Tables', to: '/live', icon: Radio },
      { label: 'Cases & Packs', to: '/cases', icon: Package },
    ],
  },
  {
    title: 'Sports',
    items: [
      { label: 'Sportsbook', to: '/sportsbook', icon: Trophy, badge: 'LIVE' },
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

  const resolvedPins = pinnedGames
    .map((slug) => catalogBySlug[slug])
    .filter(Boolean)

  return (
    <div className="flex h-full flex-col bg-[var(--bg-panel)]">
      {/* Top Collapse Control */}
      <div className="flex h-14 items-center justify-between border-b border-[var(--border)]/70 px-3">
        {!collapsed && (
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]">
              <Dices className="h-4 w-4" />
            </span>
            <span className="text-xs font-extrabold tracking-[0.18em] text-[var(--text-secondary)] uppercase">
              Navigation
            </span>
          </div>
        )}
        {onToggleCollapse && (
          <button
            type="button"
            onClick={() => {
              playSound('click')
              onToggleCollapse()
            }}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`grid h-8 w-8 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] ${
              collapsed ? 'mx-auto' : ''
            }`}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Scrollable Sections */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4" aria-label="Primary navigation">
        {/* Persistent Pinned Games */}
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

        {/* Navigation Groups */}
        {SECTIONS.map((section) => (
          <div key={section.title}>
            {!collapsed && (
              <p className="mb-1.5 px-2.5 text-[11px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                {section.title}
              </p>
            )}
            <div className="space-y-1">
              {section.items.map(({ label, to, icon: Icon, badge }) => {
                const active = to === '/'
                  ? location.pathname === '/'
                  : location.pathname === to || location.pathname.startsWith(`${to}/`)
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
                        active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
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

      {/* Bottom Educational Footer */}
      {!collapsed && (
        <div className="border-t border-[var(--border)]/70 px-4 py-3 text-[10px] leading-4 text-[var(--text-muted)]">
          Virtual-credit educational simulator. No real money, accounts, or payouts.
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
