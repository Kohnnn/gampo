import { useEffect } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { Sparkles, X } from 'lucide-react'
import { formatCredits } from '../core/format'

export function BigWinOverlay({
  amount,
  multiplier,
  open = true,
  onClose,
}: {
  amount: number
  multiplier?: number
  open?: boolean
  onClose?: () => void
}) {
  const reduced = useReducedMotion()

  useEffect(() => {
    if (open && !reduced) {
      try {
        void confetti({ particleCount: 100, spread: 75, origin: { y: 0.55 }, colors: ['#f5c451', '#10b981', '#fff'] })
      } catch {
        /* Confetti is optional in headless/non-canvas environments. */
      }
    }
  }, [open, reduced])

  useEffect(() => {
    if (!open || !onClose || typeof window === 'undefined') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Big practice win"
    >
      <motion.div
        initial={{ opacity: 0, scale: reduced ? 1 : 0.7 }}
        animate={{ opacity: 1, scale: 1 }}
        className="pointer-events-auto relative rounded-[2rem] border border-gold-300/60 bg-obsidian-900 p-10 text-center shadow-[0_0_100px_rgba(245,196,81,.25)]"
      >
        <Sparkles className="mx-auto h-8 w-8 text-gold-300" />
        <p className="mt-3 text-xs font-bold tracking-[.3em] text-gold-200 uppercase">Big practice win</p>
        <p className="mt-2 text-5xl font-black text-white">+{formatCredits(amount)}</p>
        {multiplier !== undefined && (
          <p className="mt-2 text-lg font-semibold text-emerald-300">{multiplier.toFixed(2)}x multiplier</p>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3">
            <X className="h-4 w-4 text-slate-500" />
          </button>
        )}
      </motion.div>
    </div>
  )
}
