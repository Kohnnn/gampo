import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { readStorage, writeStorage } from '../utils/storage.js'
import { applySkinToDocument, walletStore, type AppSkin } from '../core/walletStore'
import { Header } from './Header'
import { Sidebar } from './Sidebar'
import { LiveFloorDrawer } from './LiveFloorDrawer'
import { MobileNav } from './MobileNav'
import { ToastRail } from './ToastRail'
import { FairnessModal } from './FairnessModal'
import { MissionAchievementToast } from './MissionAchievementToast'
import { RewardChestModal } from './RewardChestModal'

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
  const activeSkin = skinProp ?? storeSkin

  const [prefs, setPrefs] = useState<ShellPrefs>(loadShellPrefs)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [fairnessOpen, setFairnessOpen] = useState(false)

  useEffect(() => {
    applySkinToDocument(activeSkin)
  }, [activeSkin])

  useEffect(() => {
    writeStorage(UI_PREFS_KEY, prefs)
  }, [prefs])

  useEffect(() => {
    const onOpenFloor = () => {
      setPrefs((prev) => ({ ...prev, chatOpen: true }))
    }
    document.addEventListener('gampo:open-chat', onOpenFloor)
    return () => document.removeEventListener('gampo:open-chat', onOpenFloor)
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

        <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">
          <Header
            onFairness={() => setFairnessOpen(true)}
            onToggleSidebar={handleToggleSidebar}
            sidebarOpen={!prefs.sidebarCollapsed}
            onToggleChat={handleToggleFloor}
            chatOpen={prefs.chatOpen}
            skin={activeSkin}
          />

          <div className="min-w-0 flex-1">{children}</div>

          <footer className="border-t border-[var(--border)]/70 bg-[var(--bg-panel)]/60 px-6 py-5 text-center text-xs text-[var(--text-muted)]">
            GamPo is a virtual-credit educational simulator. No real money, accounts, or payouts.
          </footer>
        </div>

        <LiveFloorDrawer
          open={prefs.chatOpen}
          onClose={() => setPrefs((prev) => ({ ...prev, chatOpen: false }))}
        />
      </div>

      <MobileNav />
      <ToastRail />
      <MissionAchievementToast />
      <RewardChestModal />
      <FairnessModal open={fairnessOpen} onClose={() => setFairnessOpen(false)} />
    </div>
  )
}
