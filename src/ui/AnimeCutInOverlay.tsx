import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { triggerHaptic } from '../core/haptics'
import { walletStore } from '../core/walletStore'

export interface AnimeCutInPayload {
  id: string | number
  title: string
  subtitle?: string
  badge?: string
  mascotSrc: string
  accentHex: string
  secondaryHex?: string
  durationMs?: number
}

export interface AnimeCutInOverlayProps {
  payload: AnimeCutInPayload | null
  onComplete?: (id: string | number) => void
  reducedMotion?: boolean
  className?: string
}

const DEFAULT_DURATION_MS = 820

interface SpeedLineSpec {
  topPct: number
  heightPx: number
  widthPct: number
  leftPct: number
  opacity: number
  delaySec: number
  isBright: boolean
}

// Deterministic manga speed-lines across the skewed ribbon (ZERO Math.random())
const SPEED_LINES: readonly SpeedLineSpec[] = [
  { topPct: 8, heightPx: 2, widthPct: 46, leftPct: -10, opacity: 0.72, delaySec: 0.0, isBright: true },
  { topPct: 17, heightPx: 1.5, widthPct: 34, leftPct: 32, opacity: 0.55, delaySec: 0.04, isBright: false },
  { topPct: 26, heightPx: 3, widthPct: 58, leftPct: 8, opacity: 0.65, delaySec: 0.02, isBright: true },
  { topPct: 37, heightPx: 1.5, widthPct: 42, leftPct: 48, opacity: 0.5, delaySec: 0.06, isBright: false },
  { topPct: 49, heightPx: 2.5, widthPct: 62, leftPct: -6, opacity: 0.68, delaySec: 0.03, isBright: true },
  { topPct: 61, heightPx: 1.5, widthPct: 38, leftPct: 36, opacity: 0.52, delaySec: 0.07, isBright: false },
  { topPct: 73, heightPx: 3, widthPct: 52, leftPct: 14, opacity: 0.66, delaySec: 0.01, isBright: true },
  { topPct: 85, heightPx: 2, widthPct: 44, leftPct: -4, opacity: 0.58, delaySec: 0.05, isBright: false },
  { topPct: 93, heightPx: 1.5, widthPct: 56, leftPct: 28, opacity: 0.62, delaySec: 0.02, isBright: true },
]

interface ShardSparkSpec {
  leftPct: number
  topPct: number
  sizePx: number
  travelX: number
  delaySec: number
}

const SHARD_SPARKS: readonly ShardSparkSpec[] = [
  { leftPct: 18, topPct: 18, sizePx: 10, travelX: 54, delaySec: 0.04 },
  { leftPct: 36, topPct: 78, sizePx: 8, travelX: 68, delaySec: 0.08 },
  { leftPct: 58, topPct: 14, sizePx: 12, travelX: 74, delaySec: 0.02 },
  { leftPct: 76, topPct: 82, sizePx: 9, travelX: 58, delaySec: 0.06 },
  { leftPct: 88, topPct: 24, sizePx: 11, travelX: 64, delaySec: 0.05 },
  { leftPct: 46, topPct: 86, sizePx: 7, travelX: 48, delaySec: 0.1 },
]

function sanitizeHex(hex: string | undefined, fallback: string): string {
  if (!hex) return fallback
  const trimmed = hex.trim()
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) ? trimmed : fallback
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  const expanded =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean
  if (expanded.length !== 6) return `rgba(255, 212, 59, ${alpha})`
  const r = Number.parseInt(expanded.slice(0, 2), 16)
  const g = Number.parseInt(expanded.slice(2, 4), 16)
  const b = Number.parseInt(expanded.slice(4, 6), 16)
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(255, 212, 59, ${alpha})`
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export function AnimeCutInOverlay({
  payload,
  onComplete,
  reducedMotion = false,
  className = '',
}: AnimeCutInOverlayProps) {
  const reducedMotionHook = useReducedMotion()
  const storeReducedMotion = walletStore((s) => s.reducedMotion)
  const reduced = Boolean(reducedMotion || reducedMotionHook || storeReducedMotion)

  const [dismissedId, setDismissedId] = useState<string | number | null>(null)
  const [imgFailed, setImgFailed] = useState(false)

  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete

  const lastHapticIdRef = useRef<string | number | null>(null)

  const payloadId = payload?.id ?? null
  const payloadDurationMs = payload?.durationMs
  const payloadMascotSrc = payload?.mascotSrc ?? ''

  useEffect(() => {
    setImgFailed(false)
  }, [payloadMascotSrc, payloadId])

  useEffect(() => {
    if (payloadId === null) {
      setDismissedId(null)
      lastHapticIdRef.current = null
      return undefined
    }

    setDismissedId((prev) => (prev === payloadId ? null : prev))

    if (lastHapticIdRef.current !== payloadId) {
      lastHapticIdRef.current = payloadId
      triggerHaptic('scatter')
    }

    const effectiveDurationMs =
      payloadDurationMs !== undefined && Number.isFinite(payloadDurationMs) && payloadDurationMs > 0
        ? Math.max(260, Math.round(payloadDurationMs))
        : DEFAULT_DURATION_MS

    const timer = window.setTimeout(() => {
      setDismissedId(payloadId)
      onCompleteRef.current?.(payloadId)
    }, effectiveDurationMs)

    return () => {
      window.clearTimeout(timer)
    }
  }, [payloadId, payloadDurationMs])

  const activePayload = payload && payload.id !== dismissedId ? payload : null
  const accentHex = sanitizeHex(activePayload?.accentHex, '#ffd43b')
  const secondaryHex = sanitizeHex(activePayload?.secondaryHex, '#0f172a')

  return (
    <AnimatePresence>
      {activePayload && (
        <motion.div
          key={`anime-cutin-${String(activePayload.id)}`}
          data-testid="anime-cutin-overlay"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.14, ease: 'easeOut' }}
          className={`pointer-events-none fixed inset-0 z-[82] flex items-center justify-center overflow-hidden select-none ${className}`}
        >
          {/* Brief atmospheric horizontal theatrical vignette behind slash */}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse at 50% 50%, rgba(2, 6, 20, 0.56) 0%, rgba(2, 6, 20, 0.18) 58%, transparent 88%)',
            }}
          />

          {/* Static diagonal skew wrapper (-4deg) so Framer Motion spring animations NEVER overwrite skewY */}
          <div
            className="relative flex w-[118vw] max-w-none items-center justify-center overflow-visible"
            style={{ transform: 'skewY(-4deg)' }}
          >
            {/* Persona 5 / Japanese Pachislot Animated Slash Ribbon */}
            <motion.div
              initial={
                reduced
                  ? { opacity: 0 }
                  : { opacity: 0, scaleY: 0.14, scaleX: 1.08, x: '-6%' }
              }
              animate={
                reduced
                  ? { opacity: 1 }
                  : { opacity: 1, scaleY: 1, scaleX: 1, x: '0%' }
              }
              exit={
                reduced
                  ? { opacity: 0 }
                  : { opacity: 0, scaleY: 0.08, x: '10%' }
              }
              transition={
                reduced
                  ? { duration: 0.08 }
                  : {
                      type: 'spring',
                      stiffness: 460,
                      damping: 26,
                      mass: 0.65,
                    }
              }
              className="relative flex h-[138px] w-full items-center justify-center overflow-visible sm:h-[178px] md:h-[204px]"
            >
            {/* Outer luminous energy rail glow */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 -inset-y-1.5 opacity-80 blur-md"
              style={{
                background: `linear-gradient(90deg, transparent 0%, ${hexToRgba(accentHex, 0.55)} 18%, ${hexToRgba(accentHex, 0.85)} 50%, ${hexToRgba(accentHex, 0.55)} 82%, transparent 100%)`,
              }}
            />

            {/* Main Clipped Diagonal Ribbon Body */}
            <div
              className="relative flex h-full w-full items-center justify-center overflow-hidden border-y-[3px]"
              style={{
                borderColor: '#fff9db',
                background: `linear-gradient(104deg, rgba(6, 8, 22, 0.96) 0%, ${hexToRgba(secondaryHex, 0.95)} 30%, ${hexToRgba(accentHex, 0.54)} 58%, rgba(8, 10, 26, 0.96) 100%)`,
                boxShadow: `0 0 38px ${hexToRgba(accentHex, 0.72)}, inset 0 2px 0 rgba(255,255,255,0.65), inset 0 -2px 0 rgba(255,255,255,0.45)`,
              }}
            >
              {/* Crisp chromatic inner accent stripes top & bottom */}
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-1 h-[2px] opacity-90"
                style={{
                  background: `linear-gradient(90deg, transparent 5%, ${accentHex} 28%, #ffffff 50%, ${accentHex} 72%, transparent 95%)`,
                }}
              />
              <div
                aria-hidden="true"
                className="absolute inset-x-0 bottom-1 h-[2px] opacity-90"
                style={{
                  background: `linear-gradient(90deg, transparent 5%, ${accentHex} 28%, #ffffff 50%, ${accentHex} 72%, transparent 95%)`,
                }}
              />

              {/* Radial anime focus-line burst radiating behind the heroine portrait */}
              <motion.div
                aria-hidden="true"
                animate={reduced ? undefined : { rotate: [0, 18] }}
                transition={reduced ? undefined : { duration: 0.9, ease: 'easeOut' }}
                className="absolute -left-[8%] top-1/2 h-[520px] w-[520px] -translate-y-1/2 opacity-45 sm:left-[6%]"
                style={{
                  background: `repeating-conic-gradient(from 0deg, ${hexToRgba(accentHex, 0.55)} 0deg 6deg, transparent 6deg 15deg, rgba(255, 255, 255, 0.32) 15deg 18deg, transparent 18deg 26deg)`,
                  maskImage: 'radial-gradient(circle, rgba(0,0,0,0.95) 14%, transparent 68%)',
                  WebkitMaskImage: 'radial-gradient(circle, rgba(0,0,0,0.95) 14%, transparent 68%)',
                }}
              />

              {/* Manga halftone diagonal flare texture */}
              <div
                aria-hidden="true"
                className="absolute inset-0 opacity-20"
                style={{
                  backgroundImage: `radial-gradient(${accentHex} 1.25px, transparent 1.25px)`,
                  backgroundSize: '12px 12px',
                  maskImage: 'linear-gradient(90deg, transparent 0%, black 22%, black 78%, transparent 100%)',
                  WebkitMaskImage:
                    'linear-gradient(90deg, transparent 0%, black 22%, black 78%, transparent 100%)',
                }}
              />

              {/* Animated Horizontal Anime Speed-Lines zipping across the ribbon */}
              <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
                {SPEED_LINES.map((line, idx) => (
                  <motion.span
                    key={idx}
                    initial={reduced ? { opacity: line.opacity * 0.5 } : { x: '-26%', opacity: 0 }}
                    animate={
                      reduced
                        ? { opacity: line.opacity * 0.5 }
                        : { x: ['-26%', '34%'], opacity: [0, line.opacity, line.opacity * 0.35] }
                    }
                    transition={
                      reduced
                        ? { duration: 0.08 }
                        : {
                            duration: 0.68,
                            delay: line.delaySec,
                            ease: [0.16, 1, 0.3, 1],
                          }
                    }
                    className="absolute block rounded-full"
                    style={{
                      top: `${line.topPct}%`,
                      left: `${line.leftPct}%`,
                      width: `${line.widthPct}%`,
                      height: `${line.heightPx}px`,
                      background: line.isBright
                        ? `linear-gradient(90deg, transparent 0%, #ffffff 45%, ${accentHex} 78%, transparent 100%)`
                        : `linear-gradient(90deg, transparent 0%, ${accentHex} 50%, transparent 100%)`,
                      boxShadow: line.isBright ? `0 0 10px ${accentHex}` : undefined,
                    }}
                  />
                ))}
              </div>

              {/* Dynamic kinetic diamond sparks flying along slash vector */}
              {!reduced && (
                <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
                  {SHARD_SPARKS.map((spark, idx) => (
                    <motion.span
                      key={idx}
                      initial={{ x: -24, opacity: 0, scale: 0.4, rotate: 45 }}
                      animate={{
                        x: spark.travelX,
                        opacity: [0, 1, 0],
                        scale: [0.4, 1.15, 0.35],
                        rotate: 45,
                      }}
                      transition={{
                        duration: 0.58,
                        delay: spark.delaySec,
                        ease: 'easeOut',
                      }}
                      className="absolute block"
                      style={{
                        left: `${spark.leftPct}%`,
                        top: `${spark.topPct}%`,
                        width: `${spark.sizePx}px`,
                        height: `${spark.sizePx}px`,
                        background: idx % 2 === 0 ? '#fff9db' : accentHex,
                        boxShadow: `0 0 12px ${accentHex}`,
                      }}
                    />
                  ))}
                </div>
              )}

              {/* Explosive white-gold entry impact flash sweep */}
              {!reduced && (
                <motion.div
                  aria-hidden="true"
                  initial={{ x: '-110%', opacity: 0.92 }}
                  animate={{ x: '135%', opacity: 0 }}
                  transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-y-0 w-[44%] -skew-x-24"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.88) 48%, rgba(255,243,191,0.55) 68%, transparent 100%)',
                  }}
                />
              )}
            </div>

            {/* Inner Content Stage (counter-skewed +4deg & bounded to viewport width so art & text stay razor-sharp!) */}
            <div
              className="pointer-events-none absolute inset-0 mx-auto flex w-screen max-w-[980px] items-center justify-center gap-3 px-4 sm:gap-7 sm:px-10"
              style={{
                transform: 'skewY(4deg)',
              }}
            >
              {/* Dramatic Full-Chest / Figure Heroine Portrait popping freely beyond ribbon rails (ZERO circle crop!) */}
              {activePayload.mascotSrc && !imgFailed && (
                <motion.div
                  initial={
                    reduced
                      ? { opacity: 0 }
                      : { x: -120, scale: 0.82, opacity: 0 }
                  }
                  animate={
                    reduced
                      ? { opacity: 1 }
                      : { x: 0, scale: 1.04, opacity: 1 }
                  }
                  exit={
                    reduced
                      ? { opacity: 0 }
                      : { x: -90, scale: 0.92, opacity: 0 }
                  }
                  transition={
                    reduced
                      ? { duration: 0.08 }
                      : {
                          type: 'spring',
                          stiffness: 410,
                          damping: 22,
                          mass: 0.72,
                        }
                  }
                  className="relative flex h-[184px] w-[116px] shrink-0 items-end justify-center sm:h-[268px] sm:w-[205px] md:h-[304px] md:w-[236px]"
                >
                  {/* Feathered chromatic aura halo behind heroine */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-2 top-4 rounded-full blur-2xl opacity-80"
                    style={{
                      background: `radial-gradient(circle at 50% 48%, ${hexToRgba(accentHex, 0.72)} 0%, rgba(255, 243, 191, 0.25) 45%, transparent 74%)`,
                    }}
                  />

                  <img
                    src={activePayload.mascotSrc}
                    alt={activePayload.title}
                    decoding="async"
                    onError={() => setImgFailed(true)}
                    className="relative z-10 h-full w-full object-contain object-bottom will-change-transform"
                    style={{
                      filter: `drop-shadow(0 0 18px ${hexToRgba(accentHex, 0.92)}) drop-shadow(0 10px 22px rgba(0, 0, 0, 0.82))`,
                    }}
                  />
                </motion.div>
              )}

              {/* Giant Bold Metallic Beveled Typography Callout (sliding in from opposite side!) */}
              <motion.div
                initial={
                  reduced
                    ? { opacity: 0 }
                    : { x: 110, scale: 0.88, opacity: 0 }
                }
                animate={
                  reduced
                    ? { opacity: 1 }
                    : { x: 0, scale: 1, opacity: 1 }
                }
                exit={
                  reduced
                    ? { opacity: 0 }
                    : { x: 96, scale: 0.94, opacity: 0 }
                }
                transition={
                  reduced
                    ? { duration: 0.08 }
                    : {
                        type: 'spring',
                        stiffness: 430,
                        damping: 24,
                        mass: 0.68,
                      }
                }
                className="relative z-20 flex min-w-0 flex-col items-start text-left"
              >
                {activePayload.badge && (
                  <span
                    className="mb-1.5 inline-flex -skew-x-12 items-center gap-1.5 rounded-sm border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] shadow-lg sm:px-3 sm:py-1 sm:text-xs"
                    style={{
                      borderColor: '#fff9db',
                      background: `linear-gradient(135deg, ${accentHex} 0%, ${secondaryHex} 100%)`,
                      color: '#ffffff',
                      boxShadow: `0 0 18px ${hexToRgba(accentHex, 0.72)}, inset 0 1px 0 rgba(255,255,255,0.55)`,
                    }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_8px_#ffffff]" />
                    <span className="skew-x-12">{activePayload.badge}</span>
                  </span>
                )}

                <h2
                  className="bg-clip-text text-[25px] font-black uppercase italic leading-[0.95] tracking-tight text-transparent sm:text-5xl md:text-6xl"
                  style={{
                    backgroundImage: `linear-gradient(180deg, #ffffff 0%, #fff7cc 38%, ${accentHex} 76%, #ffffff 100%)`,
                    filter: `drop-shadow(0 3px 0 rgba(8, 8, 22, 0.98)) drop-shadow(0 6px 14px rgba(0, 0, 0, 0.85)) drop-shadow(0 0 24px ${hexToRgba(accentHex, 0.85)})`,
                  }}
                >
                  {activePayload.title}
                </h2>

                {activePayload.subtitle && (
                  <div className="mt-1.5 flex items-center gap-2 sm:mt-2">
                    <span
                      aria-hidden="true"
                      className="h-[3px] w-6 shrink-0 -skew-x-24 rounded-full sm:w-10"
                      style={{
                        background: `linear-gradient(90deg, #ffffff 0%, ${accentHex} 100%)`,
                        boxShadow: `0 0 10px ${accentHex}`,
                      }}
                    />
                    <p
                      className="truncate text-xs font-extrabold uppercase tracking-[0.16em] text-amber-50 sm:text-base"
                      style={{
                        textShadow: `0 2px 8px rgba(0,0,0,0.92), 0 0 14px ${hexToRgba(accentHex, 0.72)}`,
                      }}
                    >
                      {activePayload.subtitle}
                    </p>
                  </div>
                )}
              </motion.div>
            </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
