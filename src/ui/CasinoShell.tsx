import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { readStorage, writeStorage } from '../utils/storage.js'
import { applySkinToDocument, walletStore, type AppSkin } from '../core/walletStore'
import { Header } from './Header'
import { Sidebar } from './Sidebar'
import { LiveFloorDrawer } from './LiveFloorDrawer'
import { MobileBrowseSheet } from './MobileBrowseSheet'
import { MobileNav, isMobileGameRoute } from './MobileNav'
import { ToastRail } from './ToastRail'
import { FairnessModal } from './FairnessModal'
import { MissionAchievementToast } from './MissionAchievementToast'
import { RewardChestModal } from './RewardChestModal'
import { StreamHypeOverlay } from './StreamHypeOverlay'
import { DailyVaultModal } from './DailyVaultModal'
import { SprintRaceHud } from './SprintRaceHud'
import { StudioJukeboxModal } from './StudioJukeboxModal'
import { getGame } from '../core/catalog'

const UI_PREFS_KEY = 'gampo_v2_shell_prefs'

interface ShellPrefs {
  sidebarCollapsed: boolean
  chatOpen: boolean
}

const DEFAULT_PREFS: ShellPrefs = {
  sidebarCollapsed: false,
  chatOpen: false,
}

function loadShellPrefs(): ShellPrefs {
  const stored = readStorage<Partial<ShellPrefs> | null>(UI_PREFS_KEY, null)
  if (!stored || typeof stored !== 'object') return DEFAULT_PREFS
  return {
    sidebarCollapsed: Boolean(stored.sidebarCollapsed),
    chatOpen: Boolean(stored.chatOpen),
  }
}

export interface CasinoShellProps {
  children: ReactNode
  skin?: AppSkin
}

export function CasinoShell({ children, skin: skinProp }: CasinoShellProps) {
  const storeSkin = walletStore((s) => s.skin)
  const favorites = walletStore((s) => s.favorites)
  const recentlyPlayed = walletStore((s) => s.recentlyPlayed)
  const toggleFavorite = walletStore((s) => s.toggleFavorite)
  const navigate = useNavigate()
  const location = useLocation()
  const activeSkin = skinProp ?? storeSkin
  const isGameRoute = isMobileGameRoute(location.pathname)

  const [prefs, setPrefs] = useState<ShellPrefs>(loadShellPrefs)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [fairnessOpen, setFairnessOpen] = useState(false)
  const [jukeboxOpen, setJukeboxOpen] = useState(false)

  useEffect(() => {
    applySkinToDocument(activeSkin)
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.skin = activeSkin
    }
  }, [activeSkin])

  // Always snap viewport cleanly to top of the game stage when switching routes
  useEffect(() => {
    if (typeof window === 'undefined') return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
  }, [location.pathname])

  useEffect(() => {
    writeStorage(UI_PREFS_KEY, prefs)
  }, [prefs])

  useEffect(() => {
    const onOpenFloor = () => {
      setPrefs((prev) => ({ ...prev, chatOpen: true }))
    }
    const onOpenJukebox = () => {
      setJukeboxOpen(true)
    }
    document.addEventListener('gampo:open-chat', onOpenFloor)
    document.addEventListener('gampo:open-jukebox', onOpenJukebox)
    return () => {
      document.removeEventListener('gampo:open-chat', onOpenFloor)
      document.removeEventListener('gampo:open-jukebox', onOpenJukebox)
    }
  }, [])

  const handleToggleSidebar = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setMobileSidebarOpen((prev) => !prev)
    } else {
      setPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }))
    }
  }, [])

  const handleToggleFloor = useCallback(() => {
    setPrefs((prev) => ({ ...prev, chatOpen: !prev.chatOpen }))
  }, [])

  return (
    <div className="min-h-[100dvh] overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="flex min-h-[100dvh]">
        <Sidebar
          collapsed={prefs.sidebarCollapsed}
          onToggleCollapse={() =>
            setPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }))
          }
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        <div className={`flex min-w-0 flex-1 flex-col ${isGameRoute ? 'pb-0' : 'pb-20 md:pb-0'}`}>
          <Header
            onFairness={() => setFairnessOpen(true)}
            onToggleSidebar={handleToggleSidebar}
            sidebarOpen={!prefs.sidebarCollapsed}
            onToggleChat={handleToggleFloor}
            chatOpen={prefs.chatOpen}
            skin={activeSkin}
          />

          <div className="min-w-0 flex-1">
            {(location.pathname !== '/' || recentlyPlayed.length > 0 || favorites.length > 0) && (
              <div
                className="no-scrollbar mx-auto hidden h-11 max-w-[1440px] items-center gap-2 overflow-x-auto overflow-y-hidden border-b border-[var(--border)]/50 bg-[var(--bg-panel)]/60 px-3 sm:px-5 md:flex"
                aria-label="Recently played and favorite games"
              >
                <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                  Quick dock
                </span>
                {recentlyPlayed.length === 0 && favorites.length === 0 ? (
                  <span className="truncate text-[11px] font-medium text-[var(--text-muted)]">
                    Pin ★ or play games to populate quick shortcuts
                  </span>
                ) : (
                  [...new Set([...favorites, ...recentlyPlayed])].slice(0, 8).map((slug) => {
                    const game = getGame(slug)
                    if (!game) return null
                    const active = location.pathname === game.route
                    const isFav = favorites.includes(slug)
                    return (
                      <div
                        key={slug}
                        className={`inline-flex shrink-0 items-center rounded-full border transition ${
                          active
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--text-primary)]'
                            : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => navigate(game.route)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold"
                          title={isFav ? 'Favorite · Open game' : 'Recently played · Open game'}
                        >
                          <span aria-hidden="true" className={isFav ? 'text-amber-300' : 'text-[var(--text-muted)]'}>
                            {isFav ? '★' : '◷'}
                          </span>
                          <span>{game.title}</span>
                        </button>
                        {isFav && (
                          <button
                            type="button"
                            onClick={() => toggleFavorite(slug)}
                            aria-label={`Unfavorite ${game.title}`}
                            title={`Unfavorite ${game.title}`}
                            className="pr-2 text-[11px] font-black text-amber-300/80 transition hover:text-amber-200"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            )}
            {children}
          </div>

          <footer className="border-t border-[var(--border)]/70 bg-[var(--bg-panel)]/60 px-6 py-5 text-center text-xs text-[var(--text-muted)]">
            GamPo is a Virtual GC entertainment floor. No real money, accounts, or payouts.
          </footer>
        </div>

        <LiveFloorDrawer
          open={prefs.chatOpen}
          onClose={() => setPrefs((prev) => ({ ...prev, chatOpen: false }))}
        />
      </div>

      <MobileNav />
      <MobileBrowseSheet />
      <StreamHypeOverlay liveDrawerOpen={prefs.chatOpen} />
      <SprintRaceHud />
      <ToastRail />
      <MissionAchievementToast />
      <RewardChestModal />
      <DailyVaultModal />
      <StudioJukeboxModal open={jukeboxOpen} onClose={() => setJukeboxOpen(false)} />
      <FairnessModal open={fairnessOpen} onClose={() => setFairnessOpen(false)} />
    </div>
  )
}
