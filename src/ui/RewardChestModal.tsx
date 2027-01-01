import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { Award, CheckCircle2, Crown, Gift, Sparkles, X } from 'lucide-react'
import { playSound } from '../core/audio'
import { formatCredits } from '../core/format'
import { progressionStore } from '../core/progressionStore'
import { walletStore } from '../core/walletStore'

interface BurstParticle {
  id: number
  x: number
  y: number
  size: number
  delay: number
  rotate: number
  shape: 'diamond' | 'dot'
}

// Pure deterministic radial burst layout — zero runtime randomness.
const BURST_PARTICLES: readonly BurstParticle[] = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2 + (i % 2 === 0 ? 0.14 : -0.09)
  const dist = 76 + (i % 3) * 34
  const size = 6 + (i % 4) * 2
  return {
    id: i,
    x: Math.round(Math.cos(angle) * dist),
    y: Math.round(Math.sin(angle) * dist),
    size,
    delay: (i % 5) * 0.03,
    rotate: (i * 47) % 360,
    shape: i % 2 === 0 ? 'diamond' : 'dot',
  }
})

const SUNBEAM_INDICES = Array.from({ length: 12 }, (_, i) => i)

function ChestArtSvg({ accentHex, opened }: { accentHex: string; opened: boolean }) {
  return (
    <svg
      viewBox="0 0 120 120"
      className="h-28 w-28 drop-shadow-[0_14px_28px_rgba(0,0,0,0.65)]"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="chestBodyGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e3647" />
          <stop offset="100%" stopColor="#0f212e" />
        </linearGradient>
        <linearGradient id="chestGoldTrim" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff3b0" />
          <stop offset="50%" stopColor={accentHex} />
          <stop offset="100%" stopColor="#b4781c" />
        </linearGradient>
      </defs>

      {/* Base shadow */}
      <ellipse cx="60" cy="102" rx="40" ry="7" fill="rgba(0,0,0,0.45)" />

      {/* Inner light glow when opened */}
      {opened && (
        <ellipse
          cx="60"
          cy="58"
          rx="36"
          ry="20"
          fill={accentHex}
          fillOpacity="0.45"
        />
      )}

      {/* Chest lid */}
      <g
        transform={opened ? 'translate(0, -14) rotate(-14 60 54)' : 'translate(0, 0)'}
        style={{ transition: 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)' }}
      >
        <path
          d="M22 52 C22 30 38 24 60 24 C82 24 98 30 98 52 Z"
          fill="url(#chestBodyGrad)"
          stroke="url(#chestGoldTrim)"
          strokeWidth="4"
        />
        <rect x="34" y="25" width="7" height="27" rx="2" fill="url(#chestGoldTrim)" />
        <rect x="79" y="25" width="7" height="27" rx="2" fill="url(#chestGoldTrim)" />
      </g>

      {/* Chest body */}
      <rect
        x="20"
        y="52"
        width="80"
        height="46"
        rx="8"
        fill="url(#chestBodyGrad)"
        stroke="url(#chestGoldTrim)"
        strokeWidth="4"
      />
      <rect x="34" y="54" width="7" height="42" rx="2" fill="url(#chestGoldTrim)" />
      <rect x="79" y="54" width="7" height="42" rx="2" fill="url(#chestGoldTrim)" />

      {/* Lock clasp */}
      <rect
        x="51"
        y="46"
        width="18"
        height="22"
        rx="5"
        fill="url(#chestGoldTrim)"
        stroke="#0f212e"
        strokeWidth="2"
      />
      <circle cx="60" cy="57" r="3.5" fill="#0f212e" />
    </svg>
  )
}

export function RewardChestModal() {
  const activeChest = progressionStore((s) => s.activeChestReward)
  const closeChestModal = progressionStore((s) => s.closeChestModal)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const turboMode = walletStore((s) => s.turboMode)

  const [opened, setOpened] = useState(false)
  const [displayGc, setDisplayGc] = useState(0)

  const triggerOpen = useCallback(() => {
    setOpened((prev) => {
      if (prev) return prev
      playSound('caseOpen')
      playSound('win')
      return true
    })
  }, [])

  // Reset phase when a new chest reward arrives; auto-open after 450ms in reduced-motion or turbo mode.
  useEffect(() => {
    if (!activeChest) {
      setOpened(false)
      setDisplayGc(0)
      return undefined
    }
    setOpened(false)
    setDisplayGc(0)

    if (reducedMotion || turboMode) {
      const timer = window.setTimeout(triggerOpen, 450)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [activeChest, reducedMotion, turboMode, triggerOpen])

  // Smooth rolling +GC odometer once opened.
  useEffect(() => {
    if (!activeChest || !opened) return undefined
    const target = Math.max(0, Number(activeChest.gcReward) || 0)

    if (!reducedMotion && !turboMode) {
      try {
        void confetti({
          particleCount: 55,
          spread: 72,
          startVelocity: 32,
          origin: { x: 0.5, y: 0.45 },
          colors: [activeChest.accentHex || '#f5c451', '#00e701', '#ffffff'],
          disableForReducedMotion: true,
        })
      } catch {
        // Confetti is purely visual.
      }
    }

    if (reducedMotion || target === 0) {
      setDisplayGc(target)
      return undefined
    }

    let rafId = 0
    const startTs = performance.now()
    const durationMs = 520

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplayGc(target * eased)
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step)
      } else {
        setDisplayGc(target)
      }
    }

    setDisplayGc(0)
    rafId = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(rafId)
  }, [activeChest, opened, reducedMotion, turboMode])

  // Escape closes modal; Enter/Space cracks open when sealed.
  useEffect(() => {
    if (!activeChest) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeChestModal()
      } else if (!opened && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault()
        triggerOpen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeChest, opened, closeChestModal, triggerOpen])

  const accent = activeChest?.accentHex || '#f5c451'

  return (
    <AnimatePresence>
      {activeChest && (
        <motion.div
          key={activeChest.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.08 : 0.2 }}
          className="fixed inset-0 z-[90] grid place-items-center bg-black/75 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={activeChest.title}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeChestModal()
          }}
        >
          <motion.div
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.9, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 12 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-md overflow-hidden rounded-3xl border bg-[#0f212e] p-6 text-center shadow-[0_28px_80px_rgba(0,0,0,0.7)]"
            style={{ borderColor: `${accent}66` }}
          >
            {/* Glowing rotating sunbeam rays */}
            <motion.div
              aria-hidden="true"
              animate={reducedMotion ? undefined : { rotate: 360 }}
              transition={reducedMotion ? undefined : { repeat: Infinity, duration: 22, ease: 'linear' }}
              className="pointer-events-none absolute left-1/2 top-28 -z-0 h-[360px] w-[360px] -translate-x-1/2 -translate-y-1/2 opacity-30"
            >
              {SUNBEAM_INDICES.map((ray) => (
                <span
                  key={ray}
                  className="absolute left-1/2 top-1/2 h-[180px] w-7 origin-top -translate-x-1/2"
                  style={{
                    transform: `rotate(${ray * 30}deg)`,
                    background: `linear-gradient(180deg, ${accent}66 0%, transparent 100%)`,
                    clipPath: 'polygon(35% 0%, 65% 0%, 100% 100%, 0% 100%)',
                  }}
                />
              ))}
            </motion.div>

            {/* Close button */}
            <button
              type="button"
              onClick={closeChestModal}
              aria-label="Close reward chest modal"
              className="absolute right-4 top-4 z-10 grid h-8 w-8 place-items-center rounded-lg text-[#b1bad3] transition hover:bg-[#213743] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="relative z-10 flex flex-col items-center">
              {/* Tier label badge */}
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em]"
                style={{
                  borderColor: `${accent}66`,
                  backgroundColor: `${accent}20`,
                  color: accent,
                }}
              >
                <Crown className="h-3.5 w-3.5" />
                {activeChest.tierLabel}
              </span>

              <h2 className="mt-3 text-2xl font-black tracking-tight text-white">
                {activeChest.title}
              </h2>
              <p className="mt-1 max-w-xs text-xs leading-5 text-[#b1bad3]">
                {activeChest.subtitle}
              </p>

              {/* Interactive Chest Stage + Deterministic Burst Particles */}
              <div className="relative my-6 flex h-36 w-full items-center justify-center">
                {/* Radial aura */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute h-32 w-32 rounded-full blur-2xl"
                  style={{ backgroundColor: accent, opacity: opened ? 0.36 : 0.22 }}
                />

                {/* Deterministic Burst Particles */}
                {opened && !reducedMotion && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  >
                    {BURST_PARTICLES.map((p) => (
                      <motion.span
                        key={p.id}
                        initial={{ x: 0, y: 0, scale: 0.2, opacity: 1, rotate: 0 }}
                        animate={{
                          x: p.x,
                          y: p.y,
                          scale: [0.2, 1.15, 0],
                          opacity: [1, 1, 0],
                          rotate: p.rotate,
                        }}
                        transition={{ duration: 0.72, delay: p.delay, ease: 'easeOut' }}
                        className={p.shape === 'dot' ? 'absolute rounded-full' : 'absolute rounded-[2px]'}
                        style={{
                          width: p.size,
                          height: p.size,
                          backgroundColor: p.id % 3 === 0 ? '#00e701' : p.id % 3 === 1 ? accent : '#ffffff',
                        }}
                      />
                    ))}
                  </div>
                )}

                <motion.button
                  type="button"
                  onClick={triggerOpen}
                  aria-label={opened ? 'Reward chest opened' : 'Click chest to open reward'}
                  animate={
                    opened || reducedMotion
                      ? { scale: 1 }
                      : { scale: [1, 1.06, 1], rotate: [0, -2, 2, 0] }
                  }
                  transition={
                    opened || reducedMotion
                      ? { duration: 0.2 }
                      : { repeat: Infinity, duration: 1.8, ease: 'easeInOut' }
                  }
                  className={`relative z-10 rounded-2xl p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00e701] ${
                    opened ? 'cursor-default' : 'cursor-pointer'
                  }`}
                >
                  <ChestArtSvg accentHex={accent} opened={opened} />
                </motion.button>
              </div>

              {!opened ? (
                <button
                  type="button"
                  onClick={triggerOpen}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black uppercase tracking-wider text-[#04180b] shadow-lg transition hover:brightness-110"
                  style={{
                    background: `linear-gradient(90deg, #00e701, ${accent})`,
                  }}
                >
                  <Gift className="h-4 w-4" />
                  Crack Open Chest
                </button>
              ) : (
                <motion.div
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24 }}
                  className="w-full space-y-3"
                >
                  {/* Rolling +GC Odometer */}
                  <div className="rounded-2xl border border-white/10 bg-[#0b1923] px-4 py-3.5">
                    <span className="block text-[10px] font-bold uppercase tracking-[0.2em] text-[#b1bad3]">
                      Virtual Practice Credits Unlocked
                    </span>
                    <p
                      className="mt-1 font-mono text-3xl font-black tracking-tight tabular-nums sm:text-4xl"
                      style={{ color: '#00e701' }}
                    >
                      +{formatCredits(displayGc)}
                    </p>

                    {typeof activeChest.vipXpReward === 'number' && activeChest.vipXpReward > 0 && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/12 px-2.5 py-0.5 text-[11px] font-black text-sky-300 tabular-nums">
                        <Sparkles className="h-3 w-3" />
                        +{activeChest.vipXpReward.toLocaleString('en-US')} Bonus VIP XP
                      </div>
                    )}
                  </div>

                  {/* Relic Crest if present */}
                  {activeChest.relicTitle && (
                    <div
                      className="flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-black"
                      style={{
                        borderColor: `${accent}55`,
                        backgroundColor: `${accent}16`,
                        color: accent,
                      }}
                    >
                      <Award className="h-4 w-4 shrink-0" />
                      <span>Trophy Relic Added: {activeChest.relicTitle}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      playSound('chip')
                      closeChestModal()
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00e701] px-5 py-3 text-sm font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.3)] transition hover:brightness-110"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Collect Rewards
                  </button>
                </motion.div>
              )}

              <p className="mt-3 text-[10px] text-[#7f8fa6]">
                Virtual practice GC only — no real money or cash value.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
