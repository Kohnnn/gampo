import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { Crown, Flame, Sparkles, Trophy, X } from 'lucide-react'
import { formatCredits } from '../core/format'
import { walletStore } from '../core/walletStore'

export interface BigWinOverlayProps {
  amount: number
  multiplier?: number
  open?: boolean
  onClose?: () => void
  autoDismissMs?: number
}

interface WinTierSpec {
  label: string
  ringClass: string
  badgeClass: string
  amountClass: string
  glowShadow: string
  barClass: string
  confettiColors: string[]
  icon: typeof Sparkles
}

function getWinTier(multiplier?: number): WinTierSpec {
  const mult = Number.isFinite(multiplier) ? Number(multiplier) : 0
  if (mult >= 50) {
    return {
      label: 'EPIC WIN',
      ringClass: 'p-[2px] bg-gradient-to-r from-[#ffce00] via-[#ff6b35] to-[#ed4163]',
      badgeClass: 'bg-gradient-to-r from-[#ffce00]/25 to-[#ed4163]/25 text-[#ffce00] border-[#ffce00]/50',
      amountClass: 'bg-gradient-to-r from-[#fff3b0] via-[#ffce00] to-[#ff6b8a] bg-clip-text text-transparent',
      glowShadow: 'shadow-[0_14px_42px_rgba(237,65,99,0.42),0_0_28px_rgba(255,206,0,0.3)]',
      barClass: 'bg-gradient-to-r from-[#ffce00] to-[#ed4163]',
      confettiColors: ['#ffce00', '#ff6b35', '#ed4163', '#ffffff'],
      icon: Flame,
    }
  }
  if (mult >= 25) {
    return {
      label: 'MEGA WIN',
      ringClass: 'p-[2px] bg-[#a855f7]',
      badgeClass: 'bg-[#a855f7]/20 text-[#d8b4fe] border-[#a855f7]/55',
      amountClass: 'text-[#f3e8ff]',
      glowShadow: 'shadow-[0_14px_40px_rgba(168,85,247,0.38)]',
      barClass: 'bg-[#a855f7]',
      confettiColors: ['#a855f7', '#d8b4fe', '#ffce00', '#ffffff'],
      icon: Crown,
    }
  }
  if (mult >= 10) {
    return {
      label: 'BIG WIN',
      ringClass: 'p-[2px] bg-[#ffce00]',
      badgeClass: 'bg-[#ffce00]/18 text-[#ffce00] border-[#ffce00]/50',
      amountClass: 'text-[#fff7d1]',
      glowShadow: 'shadow-[0_14px_38px_rgba(255,206,0,0.32)]',
      barClass: 'bg-[#ffce00]',
      confettiColors: ['#ffce00', '#fde047', '#00e701', '#ffffff'],
      icon: Trophy,
    }
  }
  return {
    label: 'NICE WIN',
    ringClass: 'p-[2px] bg-[#00e701]',
    badgeClass: 'bg-[#00e701]/15 text-[#00e701] border-[#00e701]/50',
    amountClass: 'text-white',
    glowShadow: 'shadow-[0_14px_36px_rgba(0,231,1,0.28)]',
    barClass: 'bg-[#00e701]',
    confettiColors: ['#00e701', '#4ade80', '#ffce00', '#ffffff'],
    icon: Sparkles,
  }
}

export function BigWinOverlay({
  amount,
  multiplier,
  open = true,
  onClose,
  autoDismissMs,
}: BigWinOverlayProps) {
  const reducedMotionHook = useReducedMotion()
  const storeReducedMotion = walletStore((s) => s.reducedMotion)
  const turboMode = walletStore((s) => s.turboMode)
  const reduced = Boolean(reducedMotionHook || storeReducedMotion)

  const [visible, setVisible] = useState(Boolean(open))
  const [displayAmount, setDisplayAmount] = useState(0)

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const durationMs = autoDismissMs ?? (turboMode ? 850 : 2100)
  const tier = useMemo(() => getWinTier(multiplier), [multiplier])
  const TierIcon = tier.icon

  const dismiss = useCallback(() => {
    setVisible(false)
    onCloseRef.current?.()
  }, [])

  // Mandatory auto-dismiss timer + internal visibility guard
  useEffect(() => {
    if (!open) {
      setVisible(false)
      return undefined
    }
    setVisible(true)
    const timer = window.setTimeout(() => {
      setVisible(false)
      onCloseRef.current?.()
    }, Math.max(250, durationMs))
    return () => window.clearTimeout(timer)
  }, [open, amount, multiplier, durationMs])

  // Smooth rolling odometer count-up over 420ms via requestAnimationFrame
  useEffect(() => {
    if (!open || !visible) return undefined
    const target = Number.isFinite(amount) ? Math.max(0, amount) : 0
    if (reduced || target === 0) {
      setDisplayAmount(target)
      return undefined
    }

    let rafId = 0
    const startTs = performance.now()
    const rampMs = 420

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / rampMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplayAmount(target * eased)
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step)
      } else {
        setDisplayAmount(target)
      }
    }

    setDisplayAmount(0)
    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [open, visible, amount, reduced])

  // Compact non-lagging confetti burst (skipped when reduced motion or turboMode)
  useEffect(() => {
    if (!open || !visible || reduced || turboMode) return
    try {
      void confetti({
        particleCount: 44,
        spread: 60,
        startVelocity: 30,
        ticks: 110,
        scalar: 0.85,
        origin: { x: 0.5, y: 0.22 },
        colors: tier.confettiColors,
        disableForReducedMotion: true,
      })
    } catch {
      // Confetti is purely decorative.
    }
  }, [open, visible, reduced, turboMode, amount, multiplier, tier.confettiColors])

  // Instant dismiss on Escape or Space
  useEffect(() => {
    if (!visible) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === ' ' || event.code === 'Space') {
        dismiss()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, dismiss])

  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-[80] flex justify-center px-4">
      <AnimatePresence>
        {visible && (
          <motion.div
            key={`win-banner-${amount}-${multiplier ?? 0}`}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: reduced ? 0 : -18, scale: reduced ? 1 : 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduced ? 0 : -14, scale: reduced ? 1 : 0.95 }}
            transition={{ duration: reduced ? 0.08 : 0.22, ease: [0.22, 1, 0.36, 1] }}
            onClick={dismiss}
            className={`pointer-events-auto cursor-pointer select-none rounded-2xl ${tier.ringClass} ${tier.glowShadow}`}
          >
            <div className="relative flex min-w-[270px] max-w-[440px] items-center gap-3.5 overflow-hidden rounded-[14px] bg-[#0f212e]/96 px-5 py-3.5 pr-11 backdrop-blur-md">
              <div
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${tier.badgeClass}`}
              >
                <TierIcon className="h-5 w-5" />
              </div>

              <div className="min-w-0 flex-1 text-left">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-black tracking-[0.2em] uppercase ${tier.badgeClass}`}
                  >
                    {tier.label}
                  </span>
                  {multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0 && (
                    <span className="text-xs font-extrabold text-[#ffce00] tabular-nums">
                      {multiplier.toFixed(2)}×
                    </span>
                  )}
                </div>

                <p className={`mt-1 text-2xl font-black leading-none tabular-nums sm:text-3xl ${tier.amountClass}`}>
                  +{formatCredits(displayAmount)}
                </p>
              </div>

              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  dismiss()
                }}
                aria-label="Dismiss win banner"
                className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-lg text-[#b1bad3] transition hover:bg-[#2f4553] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>

              {/* Auto-dismiss countdown hairline */}
              <motion.span
                aria-hidden="true"
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: Math.max(0.25, durationMs / 1000), ease: 'linear' }}
                className={`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] origin-left ${tier.barClass}`}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
