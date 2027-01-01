import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { readStorage, writeStorage } from '../utils/storage.js'
import { applySkinToDocument, walletStore, type AppSkin } from '../core/walletStore'
import { Header } from './Header'
import { Sidebar } from './Sidebar'
import { ChatDock, type ChatDockTab } from './ChatDock'
import { MobileNav } from './MobileNav'
import { ToastRail } from './ToastRail'
import { FairnessModal } from './FairnessModal'
import { LiveWinsTicker } from './LiveWinsTicker'

const UI_PREFS_KEY = 'gampo_v2_shell_prefs'

interface ShellPrefs {
  sidebarCollapsed: boolean
  chatOpen: boolean
  chatTab: ChatDockTab
}

const DEFAULT_PREFS: ShellPrefs = {
  sidebarCollapsed: false,
  chatOpen: false,
  chatTab: 'chat',
}

function loadShellPrefs(): ShellPrefs {
  const stored = readStorage<Partial<ShellPrefs> | null>(UI_PREFS_KEY, null)
  if (!stored || typeof stored !== 'object') return DEFAULT_PREFS
  const validTab = stored.chatTab === 'chat' || stored.chatTab === 'stats' || stored.chatTab === 'milestones'
    ? stored.chatTab
    : 'chat'
  return {
    sidebarCollapsed: Boolean(stored.sidebarCollapsed),
    chatOpen: Boolean(stored.chatOpen),
    chatTab: validTab,
  }
}

export interface CasinoShellProps {
  children: ReactNode
  skin?: AppSkin
}

export function CasinoShell({ children, skin: skinProp }: CasinoShellProps) {
  const storeSkin = walletStore((s) => s.skin)
  const activeSkin = skinProp ?? storeSkin

  const [prefs, setPrefs] = useState<ShellPrefs>(loadShellPrefs)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [fairnessOpen, setFairnessOpen] = useState(false)
  const [chatUnread, setChatUnread] = useState(0)

  useEffect(() => {
    applySkinToDocument(activeSkin)
  }, [activeSkin])

  useEffect(() => {
    writeStorage(UI_PREFS_KEY, prefs)
  }, [prefs])

  // Support custom events from any component to open a specific ChatDock tab
  useEffect(() => {
    const onOpenChat = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: ChatDockTab }>).detail
      const nextTab: ChatDockTab = detail?.tab === 'stats' || detail?.tab === 'milestones'
        ? detail.tab
        : 'chat'
      setPrefs((prev) => ({ ...prev, chatOpen: true, chatTab: nextTab }))
      if (nextTab === 'chat') setChatUnread(0)
    }
    document.addEventListener('gampo:open-chat', onOpenChat)
    return () => document.removeEventListener('gampo:open-chat', onOpenChat)
  }, [])

  const handleToggleSidebar = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setMobileSidebarOpen((prev) => !prev)
    } else {
      setPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }))
    }
  }, [])

  const handleToggleChat = useCallback(() => {
    setPrefs((prev) => {
      const nextOpen = !prev.chatOpen
      if (nextOpen && prev.chatTab === 'chat') setChatUnread(0)
      return { ...prev, chatOpen: nextOpen }
    })
  }, [])

  const handleChatTabChange = useCallback((tab: ChatDockTab) => {
    if (tab === 'chat') setChatUnread(0)
    setPrefs((prev) => ({ ...prev, chatTab: tab }))
  }, [])

  const handleUnreadDelta = useCallback((count: number) => {
    setChatUnread((prev) => Math.min(99, prev + count))
  }, [])

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="flex min-h-screen">
        <Sidebar
          collapsed={prefs.sidebarCollapsed}
          onToggleCollapse={() =>
            setPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }))
          }
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            onFairness={() => setFairnessOpen(true)}
            onToggleSidebar={handleToggleSidebar}
            sidebarOpen={!prefs.sidebarCollapsed}
            onToggleChat={handleToggleChat}
            chatOpen={prefs.chatOpen}
            chatUnread={chatUnread}
            skin={activeSkin}
          />
          <div className="border-b border-[var(--border)]/60 bg-[var(--bg-canvas)]/90 px-4 py-2 md:px-6">
            <LiveWinsTicker />
          </div>

          <div className="min-w-0 flex-1 pb-16 md:pb-0">{children}</div>

          <footer className="border-t border-[var(--border)]/70 bg-[var(--bg-panel)]/60 px-6 py-5 text-center text-xs text-[var(--text-muted)]">
            GamPo is a virtual-credit educational simulator. No real money, accounts, or payouts.
          </footer>
        </div>

        <ChatDock
          open={prefs.chatOpen}
          tab={prefs.chatTab}
          onTabChange={handleChatTabChange}
          onClose={() => setPrefs((prev) => ({ ...prev, chatOpen: false }))}
          onUnreadDelta={handleUnreadDelta}
        />
      </div>

      <MobileNav />
      <ToastRail />
      <FairnessModal open={fairnessOpen} onClose={() => setFairnessOpen(false)} />
    </div>
  )
}
