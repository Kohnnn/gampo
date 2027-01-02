import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Keyboard, X } from 'lucide-react'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'

export const HOTKEY_CHEATSHEET_OPEN_EVENT = 'gampo:open-hotkey-cheatsheet'

export function openHotkeyCheatsheet(): void {
  if (typeof document === 'undefined') return
  document.dispatchEvent(new CustomEvent(HOTKEY_CHEATSHEET_OPEN_EVENT))
}

interface HotkeyItem {
  keyCap: string
  action: string
  detail: string
  accent: string
}

const CASINO_HOTKEYS: readonly HotkeyItem[] = [
  {
    keyCap: 'Space',
    action: 'Spin / Roll / Bet',
    detail: 'Launch active game round or slam-stop reels',
    accent: '#00e701',
  },
  {
    keyCap: 'H',
    action: 'Half Bet',
    detail: 'Cut current wager stake in half (½×)',
    accent: '#38bdf8',
  },
  {
    keyCap: 'D',
    action: 'Double Bet',
    detail: 'Double current wager stake (2×)',
    accent: '#f5c451',
  },
  {
    keyCap: 'A',
    action: 'Toggle Auto',
    detail: 'Start or stop automated round mode',
    accent: '#c084fc',
  },
  {
    keyCap: 'T',
    action: 'Turbo Speed',
    detail: 'Toggle rapid animation tempo',
    accent: '#fb923c',
  },
  {
    keyCap: 'M',
    action: 'Mute Audio',
    detail: 'Silence or restore table sound effects',
    accent: '#fb7185',
  },
  {
    keyCap: '?',
    action: 'Hotkey Guide',
    detail: 'Open or close this keyboard cheat sheet',
    accent: '#fde047',
  },
  {
    keyCap: 'Esc',
    action: 'Close Modal',
    detail: 'Dismiss active overlays, drawers, or popovers',
    accent: '#94a3b8',
  },
]

function isEditableTarget(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (typeof HTMLElement !== 'undefined' && el instanceof HTMLElement) {
    if (el.isContentEditable) return true
    if (el.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) {
      return true
    }
  }
  return false
}

export function HotkeyCheatsheetModal() {
  const [open, setOpen] = useState(false)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  useEffect(() => {
    const onCustomOpen = () => {
      setOpen((prev) => !prev)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen((prev) => {
          if (prev) {
            event.preventDefault()
            playSound('click')
          }
          return false
        })
        return
      }

      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key !== '?') return

      const targetEl = event.target instanceof Element ? event.target : null
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null
      if (isEditableTarget(targetEl) || isEditableTarget(activeEl)) return

      event.preventDefault()
      playSound('click')
      setOpen((prev) => !prev)
    }

    document.addEventListener(HOTKEY_CHEATSHEET_OPEN_EVENT, onCustomOpen)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener(HOTKEY_CHEATSHEET_OPEN_EVENT, onCustomOpen)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const handleClose = () => {
    playSound('click')
    setOpen(false)
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="hotkey-cheatsheet-backdrop"
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={handleClose}
          className="fixed inset-0 z-[88] grid place-items-center bg-black/72 p-4 backdrop-blur-sm"
        >
          <motion.div
            key="hotkey-cheatsheet-dialog"
            data-testid="hotkey-cheatsheet-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Casino Hotkey Cheat Sheet"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-500/30 bg-[linear-gradient(165deg,#121822_0%,#0b0f17_58%,#070a10_100%)] text-slate-100 shadow-[0_28px_72px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.12)]"
          >
            {/* Dark-Alloy Header */}
            <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-xl border border-amber-300/35 bg-amber-400/12 text-amber-300 shadow-inner">
                  <Keyboard className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-black tracking-tight text-white">
                    Casino Hotkey Guide
                  </h2>
                  <p className="text-[11px] font-medium text-slate-400">
                    Quick keyboard commands across all GamPo stages
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close hotkey cheat sheet"
                className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Keycap Matrix */}
            <div className="grid grid-cols-1 gap-1.5 p-3.5 sm:grid-cols-2">
              {CASINO_HOTKEYS.map((item) => (
                <div
                  key={item.keyCap}
                  className="flex items-center gap-2.5 rounded-xl border border-white/8 bg-[#0c111a]/90 px-3 py-2 shadow-inner"
                >
                  <kbd
                    className="inline-flex h-7 min-w-[44px] shrink-0 items-center justify-center rounded-lg border px-2 font-mono text-[11px] font-black shadow-[0_2px_0_rgba(0,0,0,0.75)]"
                    style={{
                      borderColor: `${item.accent}55`,
                      backgroundColor: `${item.accent}18`,
                      color: item.accent,
                    }}
                  >
                    {item.keyCap}
                  </kbd>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-extrabold text-white">{item.action}</p>
                    <p className="truncate text-[10px] text-slate-400">{item.detail}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Footer Hint */}
            <div className="flex items-center justify-between border-t border-white/8 bg-black/30 px-4 py-2.5 text-[10.5px] text-slate-400">
              <span>Disabled automatically while typing in inputs</span>
              <span className="font-mono font-bold text-slate-300">Press ? or Esc</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default HotkeyCheatsheetModal
