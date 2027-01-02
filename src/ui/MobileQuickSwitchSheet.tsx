import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Clock,
  Download,
  Flame,
  LayoutGrid,
  Search,
  Sparkles,
  Star,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { GAME_CATALOG, catalogBySlug, type CatalogEntry } from '../core/catalog'
import { triggerHaptic } from '../core/haptics'
import { usePerfTierStore } from '../core/perfTierStore'
import { walletStore } from '../core/walletStore'
import { openMobileBrowseSheet } from './MobileBrowseSheet'

export const MOBILE_QUICK_SWITCH_OPEN_EVENT = 'gampo:open-mobile-quick-switch'

export function openMobileQuickSwitchSheet(): void {
  if (typeof document === 'undefined') return
  document.dispatchEvent(new CustomEvent(MOBILE_QUICK_SWITCH_OPEN_EVENT))
}

export type QuickSwitchCategory =
  | 'All'
  | 'Slots'
  | 'CS2 Arena'
  | 'Live Tables'
  | 'Originals'
  | 'Live Markets'
  | 'Sportsbook'

const CATEGORY_PILLS: readonly QuickSwitchCategory[] = [
  'All',
  'Slots',
  'CS2 Arena',
  'Live Tables',
  'Originals',
  'Live Markets',
  'Sportsbook',
] as const

const CS2_ARENA_SLUGS: ReadonlySet<string> = new Set([
  'cases',
  'case-battles',
  'skin-jackpot',
  'skin-coinflip',
  'upgrader',
  'skin-roulette',
  'roll',
  'clucknboom',
  'diceduels',
  'packs',
  'coinflip',
])

const LIVE_MARKET_SLUGS: ReadonlySet<string> = new Set([
  'pulse-markets',
  'leverage-arena',
  'stock-market-live',
])

const LIVE_SHOW_SLUGS: ReadonlySet<string> = new Set([
  'crazy-wheel',
  'metropolis-tycoon',
  'metro-roll',
  'funky-disco',
  'crazy-pachinko',
  'mega-ball',
  'bankers-vault',
  'sky-blimp',
  'lightning-plinko',
  'lightning-dice',
  'ultimate-holdem',
  'mahjong-vip',
  'baccarat-squeeze',
  'three-card-poker',
  'derby-live',
  'bac-bo',
  'craps-live',
])

const FEATURED_STARTER_SLUGS = [
  'jade-qipao-ways',
  'mahjong-vip',
  'baccarat-squeeze',
  'three-card-poker',
  'derby-live',
  'celestial-princess',
  'zeus-vs-hades',
  'crash',
  'mines',
  'pulse-markets',
  'blackjack',
  'plinko',
] as const

interface SportsbookShortcut {
  id: string
  title: string
  subtitle: string
  route: string
  badge: string
  accent: string
}

const SPORTSBOOK_SHORTCUTS: readonly SportsbookShortcut[] = [
  {
    id: 'sb-hub',
    title: 'Sportsbook Live',
    subtitle: 'All live in-play matches & parlays',
    route: '/sportsbook',
    badge: 'LIVE',
    accent: '#ffdf1a',
  },
  {
    id: 'sb-soccer',
    title: 'Football & Soccer',
    subtitle: 'Champions League, Premier League & more',
    route: '/sportsbook/soccer',
    badge: 'HOT',
    accent: '#00e701',
  },
  {
    id: 'sb-basketball',
    title: 'Basketball',
    subtitle: 'Live spreads, totals & player props',
    route: '/sportsbook/basketball',
    badge: 'ODDS',
    accent: '#f97316',
  },
  {
    id: 'sb-esports',
    title: 'CS2 & Esports',
    subtitle: 'CS2, Valorant & League map markets',
    route: '/sportsbook/esports',
    badge: 'CS2',
    accent: '#38bdf8',
  },
  {
    id: 'sb-tennis',
    title: 'Tennis',
    subtitle: 'Point-by-point live set betting',
    route: '/sportsbook/tennis',
    badge: 'LIVE',
    accent: '#a3e635',
  },
  {
    id: 'sb-mma',
    title: 'Combat & MMA',
    subtitle: 'Main card moneylines & round props',
    route: '/sportsbook/mma',
    badge: 'FIGHT',
    accent: '#fb7185',
  },
] as const

export interface MobileQuickSwitchSheetProps {
  open?: boolean
  onClose?: () => void
}

function matchesCategory(game: CatalogEntry, category: QuickSwitchCategory): boolean {
  if (category === 'All') return true
  if (category === 'Slots') return game.category === 'slots'
  if (category === 'CS2 Arena') return CS2_ARENA_SLUGS.has(game.slug)
  if (category === 'Live Tables') {
    return game.category === 'tables' || LIVE_SHOW_SLUGS.has(game.slug)
  }
  if (category === 'Live Markets') return LIVE_MARKET_SLUGS.has(game.slug)
  if (category === 'Originals') {
    return (
      (game.category === 'originals' || game.category === 'arcade') &&
      !LIVE_MARKET_SLUGS.has(game.slug)
    )
  }
  return false
}

export function MobileQuickSwitchSheet({
  open: controlledOpen,
  onClose,
}: MobileQuickSwitchSheetProps) {
  const navigate = useNavigate()
  const location = useLocation()

  const isControlled = controlledOpen !== undefined
  const [internalOpen, setInternalOpen] = useState(false)
  const isOpen = isControlled ? controlledOpen : internalOpen

  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<QuickSwitchCategory>('All')
  const [installing, setInstalling] = useState(false)

  const searchInputRef = useRef<HTMLInputElement>(null)
  const lastRouteRef = useRef(`${location.pathname}${location.search}`)

  const favorites = walletStore((s) => s.favorites)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const reducedMotion = walletStore((s) => s.reducedMotion)

  const canInstallPwa = usePerfTierStore((s) => s.canInstallPwa)
  const pwaInstalled = usePerfTierStore((s) => s.pwaInstalled)
  const triggerPwaInstall = usePerfTierStore((s) => s.triggerPwaInstall)

  const closeSheet = useCallback(() => {
    if (!isControlled) {
      setInternalOpen(false)
    }
    setQuery('')
    onClose?.()
  }, [isControlled, onClose])

  // Custom event trigger so MobileNav and Header can both open this sheet cleanly
  useEffect(() => {
    const handleOpen = () => {
      if (!isControlled) {
        setInternalOpen(true)
      }
    }
    document.addEventListener(MOBILE_QUICK_SWITCH_OPEN_EVENT, handleOpen)
    window.addEventListener(MOBILE_QUICK_SWITCH_OPEN_EVENT, handleOpen)
    return () => {
      document.removeEventListener(MOBILE_QUICK_SWITCH_OPEN_EVENT, handleOpen)
      window.removeEventListener(MOBILE_QUICK_SWITCH_OPEN_EVENT, handleOpen)
    }
  }, [isControlled])

  // Auto-close on route transition
  useEffect(() => {
    const routeKey = `${location.pathname}${location.search}`
    if (routeKey !== lastRouteRef.current) {
      lastRouteRef.current = routeKey
      if (isOpen) {
        closeSheet()
      }
    }
  }, [location.pathname, location.search, isOpen, closeSheet])

  // Escape & body scroll lock while open
  useEffect(() => {
    if (!isOpen) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeSheet()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen, closeSheet])

  const quickJumpPills = useMemo(() => {
    const out: Array<{ game: CatalogEntry; kind: 'fav' | 'recent' | 'hot' }> = []
    const seen = new Set<string>()
    for (const slug of favorites) {
      const game = catalogBySlug[slug]
      if (!game || seen.has(slug)) continue
      seen.add(slug)
      out.push({ game, kind: 'fav' })
    }
    for (const slug of recentlyPlayed) {
      const game = catalogBySlug[slug]
      if (!game || seen.has(slug)) continue
      seen.add(slug)
      out.push({ game, kind: 'recent' })
    }
    if (out.length === 0) {
      for (const slug of FEATURED_STARTER_SLUGS) {
        const game = catalogBySlug[slug]
        if (!game) continue
        out.push({ game, kind: 'hot' })
      }
    }
    return out.slice(0, 12)
  }, [favorites, recentlyPlayed])

  const trimmedQuery = query.trim().toLowerCase()

  const filteredSportsbook = useMemo(() => {
    if (category !== 'Sportsbook' && !trimmedQuery) return []
    if (!trimmedQuery) return SPORTSBOOK_SHORTCUTS
    return SPORTSBOOK_SHORTCUTS.filter((item) =>
      `${item.title} ${item.subtitle} sportsbook sports`.toLowerCase().includes(trimmedQuery),
    )
  }, [category, trimmedQuery])

  const filteredGames = useMemo(() => {
    if (category === 'Sportsbook' && !trimmedQuery) return []
    return GAME_CATALOG.filter((game) => {
      if (!trimmedQuery && !matchesCategory(game, category)) return false
      if (trimmedQuery) {
        const haystack = `${game.title} ${game.slug} ${game.subtitle} ${game.category} ${game.engine} ${game.mechanicLabel ?? ''} ${game.mechanicFamily ?? ''} ${game.aliases.join(' ')}`.toLowerCase()
        if (!haystack.includes(trimmedQuery)) return false
        if (category !== 'All' && category !== 'Sportsbook' && !matchesCategory(game, category)) {
          return false
        }
      }
      return true
    })
  }, [category, trimmedQuery])

  const handleJump = (route: string) => {
    playSound('click')
    triggerHaptic('tap')
    closeSheet()
    if (location.pathname !== route) {
      navigate(route)
    }
  }

  const handleInstallApp = async () => {
    if (installing) return
    playSound('click')
    triggerHaptic('tap')
    setInstalling(true)
    try {
      await triggerPwaInstall()
    } finally {
      setInstalling(false)
    }
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    if (filteredGames.length > 0) {
      event.preventDefault()
      handleJump(filteredGames[0].route)
    } else if (filteredSportsbook.length > 0) {
      event.preventDefault()
      handleJump(filteredSportsbook[0].route)
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="mobile-quick-switch-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Quick-switch game sheet"
          data-testid="mobile-quick-switch-sheet"
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.06 : 0.16 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeSheet()
            }
          }}
          className="fixed inset-0 z-[72] flex items-end justify-center bg-black/75 backdrop-blur-sm"
        >
          <motion.div
            key="mobile-quick-switch-drawer"
            initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0.92, y: '100%' }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0, y: 0 } : { opacity: 0.9, y: '100%' }}
            transition={
              reducedMotion
                ? { duration: 0.06 }
                : { type: 'spring', stiffness: 440, damping: 38, mass: 0.85 }
            }
            className="flex max-h-[86dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-x border-t border-amber-400/25 bg-[linear-gradient(180deg,#121824_0%,#0a0e16_100%)] shadow-[0_-20px_60px_rgba(0,0,0,0.78)]"
          >
            {/* Top Handle + Header + Instant Search */}
            <div className="shrink-0 border-b border-[var(--border)]/70 px-4 pt-2.5 pb-3">
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-xl border border-amber-400/40 bg-amber-400/12 text-amber-300">
                    <Zap className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-black tracking-tight text-white">
                      Quick-Switch Game
                    </h2>
                    <p className="text-[11px] font-medium text-[var(--text-muted)]">
                      Jump to any of {GAME_CATALOG.length} titles in 1 tap
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      triggerHaptic('tap')
                      closeSheet()
                      openMobileBrowseSheet()
                    }}
                    aria-label="Open full browse menu and settings"
                    className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-extrabold text-[var(--text-secondary)] transition hover:text-white"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Menu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      triggerHaptic('tap')
                      closeSheet()
                    }}
                    aria-label="Close quick-switch sheet"
                    className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Instant Search Input */}
              <div className="mt-2.5 flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 transition focus-within:border-[var(--accent-primary)]">
                <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Search by title, slug, or mechanic…"
                  aria-label="Filter catalog games"
                  className="min-w-0 flex-1 bg-transparent py-2 text-sm font-medium text-white outline-none placeholder:text-[var(--text-muted)]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      searchInputRef.current?.focus()
                    }}
                    aria-label="Clear search"
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Recent & Favorites Quick-Jump Horizontal Pills */}
              {quickJumpPills.length > 0 && (
                <div className="mt-2.5">
                  <div className="mb-1 flex items-center gap-1.5 text-[10px] font-black tracking-[0.14em] text-[var(--text-muted)] uppercase">
                    {favorites.length > 0 || recentlyPlayed.length > 0 ? (
                      <>
                        <Clock className="h-3 w-3 text-amber-300" />
                        Recent &amp; Favorites
                      </>
                    ) : (
                      <>
                        <Flame className="h-3 w-3 text-amber-300" />
                        Hot Quick-Jump
                      </>
                    )}
                  </div>
                  <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {quickJumpPills.map(({ game, kind }) => {
                      const isCurrent = location.pathname === game.route
                      return (
                        <button
                          key={game.slug}
                          type="button"
                          onClick={() => handleJump(game.route)}
                          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-extrabold transition active:scale-95 ${
                            isCurrent
                              ? 'border-[var(--accent-primary)]/80 bg-[var(--accent-primary)]/16 text-[var(--accent-primary)]'
                              : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-white/25'
                          }`}
                        >
                          {kind === 'fav' ? (
                            <Star className="h-3 w-3 shrink-0 fill-amber-300 text-amber-300" />
                          ) : kind === 'recent' ? (
                            <Clock className="h-3 w-3 shrink-0 text-sky-300" />
                          ) : (
                            <Sparkles className="h-3 w-3 shrink-0 text-amber-300" />
                          )}
                          <span className="max-w-[118px] truncate">{game.title}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Category Filter Pills */}
              <div
                role="tablist"
                aria-label="Game categories"
                className="no-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {CATEGORY_PILLS.map((pill) => {
                  const active = category === pill
                  return (
                    <button
                      key={pill}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        playSound('click')
                        triggerHaptic('tap')
                        setCategory(pill)
                      }}
                      className={`inline-flex h-7 shrink-0 items-center rounded-full border px-3 text-[11px] font-black tracking-tight transition active:scale-95 ${
                        active
                          ? 'border-amber-300/70 bg-gradient-to-r from-amber-400/24 to-emerald-400/18 text-amber-200 shadow-[0_0_12px_rgba(245,196,81,0.18)]'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white'
                      }`}
                    >
                      {pill}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Compact 2-Column Thumbnail Grid */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              {/* Subtle PWA Install App Action (only when browser install prompt is available) */}
              {canInstallPwa && !pwaInstalled && (
                <button
                  type="button"
                  disabled={installing}
                  onClick={handleInstallApp}
                  data-testid="quick-switch-install-app"
                  className="mb-3 flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-400/40 bg-gradient-to-r from-emerald-500/14 via-teal-500/10 to-amber-400/12 px-3 py-2 text-left transition hover:border-emerald-300/70 active:scale-[0.99]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-emerald-400/20 text-emerald-300">
                      <Download className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-black text-white">Install App</p>
                      <p className="truncate text-[10px] font-medium text-emerald-200/80">
                        Fullscreen launch &amp; instant home-screen access
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#00e701] px-2 py-1 text-[10px] font-black text-[#05180c]">
                    {installing ? 'Opening…' : 'Install'}
                  </span>
                </button>
              )}

              {/* Sportsbook Shortcuts Grid */}
              {filteredSportsbook.length > 0 && (
                <div className={filteredGames.length > 0 ? 'mb-3' : ''}>
                  <p className="mb-1.5 text-[10px] font-black tracking-[0.14em] text-[var(--text-muted)] uppercase">
                    Sportsbook Markets
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {filteredSportsbook.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleJump(item.route)}
                        className="flex min-w-0 items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-2 text-left transition hover:border-amber-300/50 active:scale-[0.98]"
                      >
                        <span
                          className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--bg-canvas)]"
                          style={{ color: item.accent }}
                        >
                          <Trophy className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <p className="truncate text-xs font-extrabold text-white">
                              {item.title}
                            </p>
                          </div>
                          <p className="truncate text-[10px] text-[var(--text-muted)]">
                            {item.subtitle}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Catalog Games 2-Column Thumbnail Grid */}
              {filteredGames.length > 0 && (
                <div className="grid grid-cols-2 gap-2 pb-safe">
                  {filteredGames.map((game) => {
                    const isCurrent = location.pathname === game.route
                    const isFav = favorites.includes(game.slug)
                    return (
                      <button
                        key={game.slug}
                        type="button"
                        onClick={() => handleJump(game.route)}
                        className={`group flex min-w-0 items-center gap-2 rounded-xl border p-1.5 text-left transition active:scale-[0.98] ${
                          isCurrent
                            ? 'border-[var(--accent-primary)]/75 bg-[var(--accent-primary)]/14'
                            : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-white/25'
                        }`}
                      >
                        <div className="relative h-12 w-10 shrink-0 overflow-hidden rounded-lg bg-[var(--bg-canvas)]">
                          <img
                            src={game.cover}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                          {isFav && (
                            <span
                              aria-hidden="true"
                              className="absolute right-0.5 top-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-black/75"
                            >
                              <Star className="h-2.5 w-2.5 fill-amber-300 text-amber-300" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11.5px] font-extrabold leading-tight text-white">
                            {game.title}
                          </p>
                          <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                            {game.mechanicLabel ?? game.subtitle}
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[9.5px] font-bold tabular-nums">
                            <span className="text-[var(--accent-primary)]">
                              {game.maxWin ? `Max ${game.maxWin}` : `${game.rtpPct.toFixed(1)}% RTP`}
                            </span>
                            {isCurrent && (
                              <span className="rounded bg-[var(--accent-primary)]/20 px-1 text-[8.5px] font-black text-[var(--accent-primary)] uppercase">
                                Live
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}

              {filteredGames.length === 0 && filteredSportsbook.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 px-4 py-8 text-center">
                  <p className="text-xs font-bold text-[var(--text-secondary)]">
                    No games matching &ldquo;{query}&rdquo;
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Try another title, slug, or switch category filter above.
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default MobileQuickSwitchSheet
