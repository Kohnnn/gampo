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
        void confetti({
          particleCount: 100,
          spread: 75,
          origin: { y: 0.55 },
          colors: ['#00e701', '#ffce00', '#1475e1', '#ffffff'],
        })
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
      className="pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-black/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Big practice win"
    >
      <motion.div
        initial={{ opacity: 0, scale: reduced ? 1 : 0.78 }}
        animate={{ opacity: 1, scale: 1 }}
        className="pointer-events-auto relative rounded-3xl border border-[#00e701]/60 bg-[#1a2c38] px-10 py-9 text-center shadow-[0_0_90px_rgba(0,231,1,0.28)]"
      >
        <Sparkles className="mx-auto h-8 w-8 text-[#ffce00]" />
        <p className="mt-3 text-xs font-extrabold tracking-[0.26em] text-[#00e701] uppercase">
          Big Practice Return
        </p>
        <p className="mt-2 text-5xl font-black text-white tabular-nums">
          +{formatCredits(amount)}
        </p>
        {multiplier !== undefined && (
          <p className="mt-2 text-lg font-extrabold text-[#ffce00] tabular-nums">
            {multiplier.toFixed(2)}× multiplier
          </p>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-[#b1bad3] hover:bg-[#2f4553] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </motion.div>
    </div>
  )
}
