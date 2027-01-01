import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import { Award, CheckCircle2, Crown, Gift, Sparkles, X, Zap } from 'lucide-react'
import { playSound } from '../core/audio'
import { formatCredits } from '../core/format'
import { nextFloat, nextInt } from '../core/rng'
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

interface WheelSegment {
  mult: number
  label: string
  fill: string
  stroke: string
  textColor: string
}

const MULTIPLIER_WHEEL_SEGMENTS: readonly WheelSegment[] = [
  { mult: 1, label: '1×', fill: '#334155', stroke: '#64748b', textColor: '#e2e8f0' },
  { mult: 1.5, label: '1.5×', fill: '#0369a1', stroke: '#38bdf8', textColor: '#e0f2fe' },
  { mult: 2, label: '2×', fill: '#15803d', stroke: '#00e701', textColor: '#dcfce7' },
  { mult: 1.5, label: '1.5×', fill: '#0e7490', stroke: '#22d3ee', textColor: '#ecfeff' },
  { mult: 2, label: '2×', fill: '#a16207', stroke: '#f5c451', textColor: '#fef9c3' },
  { mult: 3, label: '3×', fill: '#7e22ce', stroke: '#c084fc', textColor: '#faf5ff' },
] as const

const SEGMENT_SPAN_DEG = 360 / MULTIPLIER_WHEEL_SEGMENTS.length

function polarPoint(cx: number, cy: number, radius: number, angleDegFromTop: number) {
  const rad = ((angleDegFromTop - 90) * Math.PI) / 180
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  }
}

function buildWedgePath(cx: number, cy: number, radius: number, startDeg: number, endDeg: number): string {
  const start = polarPoint(cx, cy, radius, startDeg)
  const end = polarPoint(cx, cy, radius, endDeg)
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`
}

const RIM_LED_ANGLES = Array.from({ length: 12 }, (_, i) => i * 30)

function BonusMultiplierWheelSvg({
  rotationDeg,
  accentHex,
  spinning,
  landedMult,
}: {
  rotationDeg: number
  accentHex: string
  spinning: boolean
  landedMult: number | null
}) {
  const cx = 100
  const cy = 100
  const radius = 84

  return (
    <div className="relative mx-auto flex h-44 w-44 items-center justify-center">
      {/* Top pointer marker */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-1.5 left-1/2 z-20 -translate-x-1/2 drop-shadow-[0_0_8px_rgba(0,231,1,0.85)]"
      >
        <svg width="22" height="20" viewBox="0 0 22 20">
          <polygon
            points="11,19 2,2 20,2"
            fill={landedMult && landedMult >= 2 ? '#00e701' : accentHex}
            stroke="#06121b"
            strokeWidth="2"
          />
        </svg>
      </div>

      {/* Outer neon ring glow */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-2 rounded-full blur-md transition-opacity duration-300 ${
          spinning ? 'opacity-65' : 'opacity-35'
        }`}
        style={{ backgroundColor: landedMult === 3 ? '#c084fc' : accentHex }}
      />

      <svg
        viewBox="0 0 200 200"
        className="relative z-10 h-44 w-44 drop-shadow-[0_10px_24px_rgba(0,0,0,0.65)]"
        role="img"
        aria-label="Bonus multiplier wheel with 1x to 3x segments"
      >
        {/* Static outer bezel */}
        <circle cx={cx} cy={cy} r="94" fill="#08141e" stroke={accentHex} strokeOpacity="0.65" strokeWidth="3" />
        {RIM_LED_ANGLES.map((deg, idx) => {
          const pt = polarPoint(cx, cy, 89.5, deg)
          return (
            <circle
              key={deg}
              cx={pt.x}
              cy={pt.y}
              r="2.4"
              fill={idx % 2 === 0 ? '#00e701' : accentHex}
              fillOpacity={spinning ? '1' : '0.8'}
            />
          )
        })}

        {/* Rotating 6-segment wheel */}
        <g transform={`rotate(${rotationDeg.toFixed(2)} ${cx} ${cy})`}>
          {MULTIPLIER_WHEEL_SEGMENTS.map((seg, idx) => {
            const startDeg = idx * SEGMENT_SPAN_DEG
            const endDeg = startDeg + SEGMENT_SPAN_DEG
            const midDeg = startDeg + SEGMENT_SPAN_DEG / 2
            const labelPt = polarPoint(cx, cy, 55, midDeg)
            return (
              <g key={`${seg.label}-${idx}`}>
                <path
                  d={buildWedgePath(cx, cy, radius, startDeg, endDeg)}
                  fill={seg.fill}
                  stroke="#091622"
                  strokeWidth="2.5"
                />
                <path
                  d={buildWedgePath(cx, cy, radius - 2, startDeg + 1, endDeg - 1)}
                  fill="none"
                  stroke={seg.stroke}
                  strokeOpacity="0.55"
                  strokeWidth="1.5"
                />
                <text
                  x={labelPt.x}
                  y={labelPt.y}
                  fill={seg.textColor}
                  fontSize="14"
                  fontWeight="900"
                  textAnchor="middle"
                  dominantBaseline="central"
                  transform={`rotate(${midDeg} ${labelPt.x.toFixed(1)} ${labelPt.y.toFixed(1)})`}
                >
                  {seg.label}
                </text>
              </g>
            )
          })}
        </g>

        {/* Center hub */}
        <circle cx={cx} cy={cy} r="22" fill="#0f212e" stroke={accentHex} strokeWidth="3" />
        <text
          x={cx}
          y={cy}
          fill={landedMult ? '#00e701' : '#ffffff'}
          fontSize="11"
          fontWeight="900"
          textAnchor="middle"
          dominantBaseline="central"
        >
          {landedMult ? `${landedMult}×` : 'SPIN'}
        </text>
      </svg>
    </div>
  )
}

function ChestArtSvg({ accentHex, opened }: { accentHex: string; opened: boolean }) {
  return (
    <svg
      viewBox="0 0 120 120"
      className="h-24 w-24 drop-shadow-[0_14px_28px_rgba(0,0,0,0.65)]"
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
  const boostedChestIds = progressionStore((s) => s.boostedChestIds)
  const applyChestSpinBoost = progressionStore((s) => s.applyChestSpinBoost)
  const closeChestModal = progressionStore((s) => s.closeChestModal)
  const reducedMotion = walletStore((s) => s.reducedMotion)
  const turboMode = walletStore((s) => s.turboMode)

  const [opened, setOpened] = useState(false)
  const [displayGc, setDisplayGc] = useState(0)
  const [displayVipXp, setDisplayVipXp] = useState(0)

  const [wheelPhase, setWheelPhase] = useState<'idle' | 'spinning' | 'settled'>('idle')
  const [wheelRotation, setWheelRotation] = useState(0)
  const [landedMult, setLandedMult] = useState<number | null>(null)
  const [boostTotals, setBoostTotals] = useState<{ extraGc: number; extraVipXp: number } | null>(null)

  const wheelRafRef = useRef<number>(0)
  const rollRafRef = useRef<number>(0)

  const cancelAnimations = useCallback(() => {
    if (wheelRafRef.current) {
      window.cancelAnimationFrame(wheelRafRef.current)
      wheelRafRef.current = 0
    }
    if (rollRafRef.current) {
      window.cancelAnimationFrame(rollRafRef.current)
      rollRafRef.current = 0
    }
  }, [])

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
    cancelAnimations()
    if (!activeChest) {
      setOpened(false)
      setDisplayGc(0)
      setDisplayVipXp(0)
      setWheelPhase('idle')
      setWheelRotation(0)
      setLandedMult(null)
      setBoostTotals(null)
      return undefined
    }
    setOpened(false)
    setDisplayGc(0)
    setDisplayVipXp(Math.max(0, Math.round(Number(activeChest.vipXpReward) || 0)))
    setWheelPhase('idle')
    setWheelRotation(0)
    setLandedMult(null)
    setBoostTotals(null)

    if (reducedMotion || turboMode) {
      const timer = window.setTimeout(triggerOpen, 450)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [activeChest, reducedMotion, turboMode, triggerOpen, cancelAnimations])

  useEffect(() => () => cancelAnimations(), [cancelAnimations])

  // Smooth rolling +GC odometer once opened.
  useEffect(() => {
    if (!activeChest || !opened) return undefined
    const target = Math.max(0, Number(activeChest.gcReward) || 0)
    const baseXp = Math.max(0, Math.round(Number(activeChest.vipXpReward) || 0))
    setDisplayVipXp(baseXp)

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

  const animateBoostRollup = useCallback(
    (fromGc: number, toGc: number, fromXp: number, toXp: number) => {
      if (rollRafRef.current) {
        window.cancelAnimationFrame(rollRafRef.current)
        rollRafRef.current = 0
      }
      if (reducedMotion || (fromGc === toGc && fromXp === toXp)) {
        setDisplayGc(toGc)
        setDisplayVipXp(toXp)
        return
      }
      const startTs = performance.now()
      const durationMs = 620
      const step = (now: number) => {
        const p = Math.min(1, (now - startTs) / durationMs)
        const eased = 1 - Math.pow(1 - p, 3)
        setDisplayGc(fromGc + (toGc - fromGc) * eased)
        setDisplayVipXp(Math.round(fromXp + (toXp - fromXp) * eased))
        if (p < 1) {
          rollRafRef.current = window.requestAnimationFrame(step)
        } else {
          setDisplayGc(toGc)
          setDisplayVipXp(toXp)
          rollRafRef.current = 0
        }
      }
      rollRafRef.current = window.requestAnimationFrame(step)
    },
    [reducedMotion],
  )

  const handleSpinMultiplierWheel = useCallback(() => {
    if (!activeChest || wheelPhase !== 'idle') return
    if (boostedChestIds.includes(activeChest.id)) return

    const segIdx = nextInt(`chest-wheel:${activeChest.id}`, MULTIPLIER_WHEEL_SEGMENTS.length)
    const landed = MULTIPLIER_WHEEL_SEGMENTS[segIdx].mult
    const segCenterDeg = segIdx * SEGMENT_SPAN_DEG + SEGMENT_SPAN_DEG / 2
    const targetModDeg = (360 - segCenterDeg + 360) % 360
    const jitterDeg = (nextFloat(`chest-wheel-jitter:${activeChest.id}`) - 0.5) * 24
    const targetRotationDeg = 5 * 360 + targetModDeg + jitterDeg

    const baseGc = Math.max(0, Number(activeChest.gcReward) || 0)
    const baseXp = Math.max(0, Math.round(Number(activeChest.vipXpReward) || 0))

    const finalize = () => {
      const result = applyChestSpinBoost(activeChest.id, landed, baseGc, baseXp)
      setLandedMult(landed)
      setBoostTotals({ extraGc: result.extraGc, extraVipXp: result.extraVipXp })
      setWheelPhase('settled')

      const nextGc = baseGc + result.extraGc
      const nextXp = baseXp + result.extraVipXp
      animateBoostRollup(baseGc, nextGc, baseXp, nextXp)

      if (landed >= 2) {
        playSound('slotJackpot')
      } else if (landed > 1) {
        playSound('slotWheelLand')
      } else {
        playSound('win')
      }

      if (landed > 1 && !reducedMotion && !turboMode) {
        try {
          void confetti({
            particleCount: landed >= 3 ? 95 : 65,
            spread: 86,
            startVelocity: 38,
            origin: { x: 0.5, y: 0.48 },
            colors: ['#00e701', '#f5c451', '#c084fc', '#38bdf8'],
            disableForReducedMotion: true,
          })
        } catch {
          // Confetti is purely visual.
        }
      }
    }

    if (reducedMotion || turboMode) {
      setWheelRotation(targetRotationDeg)
      finalize()
      return
    }

    setWheelPhase('spinning')
    const startTs = performance.now()
    const durationMs = 2250
    let lastBucket = 0
    let lastTickTs = 0
    let tickStep = 0

    const animateWheel = (now: number) => {
      const p = Math.min(1, (now - startTs) / durationMs)
      const eased = 1 - Math.pow(1 - p, 4)
      const currentDeg = targetRotationDeg * eased
      setWheelRotation(currentDeg)

      const bucket = Math.floor(currentDeg / SEGMENT_SPAN_DEG)
      if (bucket !== lastBucket) {
        lastBucket = bucket
        if (now - lastTickTs >= 55) {
          lastTickTs = now
          playSound('reelTick', { step: tickStep % 8 })
          tickStep += 1
        }
      }

      if (p < 1) {
        wheelRafRef.current = window.requestAnimationFrame(animateWheel)
      } else {
        wheelRafRef.current = 0
        setWheelRotation(targetRotationDeg)
        finalize()
      }
    }

    wheelRafRef.current = window.requestAnimationFrame(animateWheel)
  }, [
    activeChest,
    wheelPhase,
    boostedChestIds,
    applyChestSpinBoost,
    animateBoostRollup,
    reducedMotion,
    turboMode,
  ])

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
  const showMultiplierWheel = Boolean(
    activeChest &&
      opened &&
      (activeChest.allowMultiplierSpin || activeChest.gcReward >= 400),
  )
  const alreadyBoosted = Boolean(activeChest && boostedChestIds.includes(activeChest.id))
  const totalVipXpVisible =
    displayVipXp > 0 || (typeof activeChest?.vipXpReward === 'number' && activeChest.vipXpReward > 0)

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
            className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border bg-[#0f212e] p-6 text-center shadow-[0_28px_80px_rgba(0,0,0,0.7)]"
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

              <h2 className="mt-2.5 text-2xl font-black tracking-tight text-white">
                {activeChest.title}
              </h2>
              <p className="mt-1 max-w-xs text-xs leading-5 text-[#b1bad3]">
                {activeChest.subtitle}
              </p>

              {/* Interactive Chest Stage + Deterministic Burst Particles */}
              <div
                className={`relative flex w-full items-center justify-center ${
                  showMultiplierWheel ? 'my-3 h-24' : 'my-5 h-32'
                }`}
              >
                {/* Radial aura */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute h-28 w-28 rounded-full blur-2xl"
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
                  className={`relative z-10 rounded-2xl p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00e701] ${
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
                  <div className="rounded-2xl border border-white/10 bg-[#0b1923] px-4 py-3">
                    <span className="block text-[10px] font-bold uppercase tracking-[0.2em] text-[#b1bad3]">
                      Virtual Practice Credits Unlocked
                    </span>
                    <p
                      className="mt-1 font-mono text-3xl font-black tracking-tight tabular-nums sm:text-4xl"
                      style={{ color: '#00e701' }}
                    >
                      +{formatCredits(displayGc)}
                    </p>

                    {boostTotals && boostTotals.extraGc > 0 && (
                      <p className="mt-1 font-mono text-[11px] font-black text-fuchsia-300 tabular-nums">
                        Wheel Boost: +{formatCredits(boostTotals.extraGc)} extra GC!
                      </p>
                    )}

                    {totalVipXpVisible && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/12 px-2.5 py-0.5 text-[11px] font-black text-sky-300 tabular-nums">
                        <Sparkles className="h-3 w-3" />
                        +{displayVipXp.toLocaleString('en-US')} Bonus VIP XP
                      </div>
                    )}
                  </div>

                  {/* Interactive Bonus Multiplier Wheel */}
                  {showMultiplierWheel && (
                    <div className="rounded-2xl border border-fuchsia-400/35 bg-gradient-to-b from-fuchsia-950/30 to-[#0a1722] p-3.5">
                      <div className="mb-2 flex items-center justify-between text-[10px] font-black uppercase tracking-[0.18em]">
                        <span className="inline-flex items-center gap-1 text-fuchsia-300">
                          <Zap className="h-3.5 w-3.5" />
                          Bonus Multiplier Wheel
                        </span>
                        <span className="font-mono text-[#b1bad3]">1× · 1.5× · 2× · 3×</span>
                      </div>

                      <BonusMultiplierWheelSvg
                        rotationDeg={wheelRotation}
                        accentHex={accent}
                        spinning={wheelPhase === 'spinning'}
                        landedMult={landedMult}
                      />

                      <button
                        type="button"
                        disabled={wheelPhase !== 'idle' || alreadyBoosted}
                        onClick={handleSpinMultiplierWheel}
                        className={`mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-wider transition ${
                          wheelPhase === 'settled' || alreadyBoosted
                            ? 'border border-fuchsia-400/45 bg-fuchsia-500/20 text-fuchsia-200'
                            : 'bg-gradient-to-r from-[#c084fc] via-[#f5c451] to-[#00e701] text-[#05131c] shadow-[0_0_24px_rgba(192,132,252,0.38)] hover:brightness-110'
                        } disabled:cursor-not-allowed`}
                      >
                        <Zap className="h-4 w-4" />
                        {wheelPhase === 'spinning'
                          ? 'SPINNING MULTIPLIER WHEEL...'
                          : landedMult !== null
                            ? `BOOSTED x${landedMult}!`
                            : alreadyBoosted
                              ? 'BOOST ALREADY APPLIED'
                              : 'SPIN BONUS MULTIPLIER (UP TO 3×)'}
                      </button>
                    </div>
                  )}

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
                    disabled={wheelPhase === 'spinning'}
                    onClick={() => {
                      playSound('chip')
                      closeChestModal()
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00e701] px-5 py-3 text-sm font-black uppercase tracking-wider text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55"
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
