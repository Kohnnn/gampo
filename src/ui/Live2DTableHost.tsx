import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion, type TargetAndTransition } from 'framer-motion'
import { Crown, Sparkles } from 'lucide-react'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'

export type TableHostId = 'blackjack' | 'roulette' | 'baccarat' | 'poker'
export type TableHostMood = 'idle' | 'deal' | 'tension' | 'win' | 'bigwin' | 'bust'

export interface Live2DTableHostProps {
  hostId: TableHostId
  mood: TableHostMood
  callout?: string | null
  compact?: boolean
  className?: string
}

interface HostProfile {
  name: string
  title: string
  mascotSrc: string
  accentHex: string
  secondaryHex: string
  surfaceBg: string
  emblem: string
  idleHint: string
  quips: readonly string[]
}

const HOST_PROFILES: Record<TableHostId, HostProfile> = {
  blackjack: {
    name: 'Vance',
    title: 'VIP Dealer',
    mascotSrc: '/assets/games/slots/mascots/vault-rush.webp?v=293',
    accentHex: '#f5cf6b',
    secondaryHex: '#10d978',
    surfaceBg: 'linear-gradient(145deg, rgba(7, 34, 24, 0.94) 0%, rgba(4, 20, 14, 0.96) 100%)',
    emblem: '♠21',
    idleHint: 'Tap to hype',
    quips: ['21 ON DECK!', 'SHARP S17 PLAY!', 'CLEAN 6-DECK SHOE!', 'DOUBLE READY!', 'VIP FELT ENERGY!'],
  },
  roulette: {
    name: 'Sienna',
    title: 'Neon Croupier',
    mascotSrc: '/assets/games/slots/mascots/bars.webp?v=293',
    accentHex: '#fb7185',
    secondaryHex: '#f5cf6b',
    surfaceBg: 'linear-gradient(145deg, rgba(36, 15, 22, 0.94) 0%, rgba(18, 9, 13, 0.96) 100%)',
    emblem: '◎0',
    idleHint: 'Tap to hype',
    quips: ['FAITES VOS JEUX!', 'EYES ON ZERO!', 'WHEEL LOCKED IN!', 'NEIGHBORS HEATING UP!', 'PURE EUROPEAN SPIN!'],
  },
  baccarat: {
    name: 'Hana',
    title: 'Salon Host',
    mascotSrc: '/assets/games/slots/mascots/miko-spirit.webp?v=293',
    accentHex: '#fde68a',
    secondaryHex: '#f43f5e',
    surfaceBg: 'linear-gradient(145deg, rgba(60, 13, 26, 0.94) 0%, rgba(26, 5, 12, 0.96) 100%)',
    emblem: '★9',
    idleHint: 'Tap to hype',
    quips: ['NATURAL NINE VIBES!', 'PEEL IT SLOW!', 'FOLLOW THE BIG ROAD!', 'DRAGON STREAK!', 'MACAU VIP SALON!'],
  },
  poker: {
    name: 'Cole',
    title: 'Poker Shark',
    mascotSrc: '/assets/games/slots/mascots/wanted-revelation.webp?v=293',
    accentHex: '#00e701',
    secondaryHex: '#ffce00',
    surfaceBg: 'linear-gradient(145deg, rgba(9, 27, 36, 0.94) 0%, rgba(6, 18, 25, 0.96) 100%)',
    emblem: 'A♠',
    idleHint: 'Tap to hype',
    quips: ['GTO SNAP CALL!', 'BALANCED RANGE!', 'PROTECT THE POT!', 'PURE VALUE LINE!', 'ICE COLD READ!'],
  },
}

interface DeterministicSparkle {
  id: string
  leftPct: number
  topPct: number
  sizePx: number
  delaySec: number
  durationSec: number
  driftY: number
  ambient: boolean
}

const SPARKLE_SEEDS: readonly DeterministicSparkle[] = [
  { id: 'sp-1', leftPct: 12, topPct: 24, sizePx: 5, delaySec: 0.0, durationSec: 2.3, driftY: -9, ambient: true },
  { id: 'sp-2', leftPct: 82, topPct: 18, sizePx: 6, delaySec: 0.45, durationSec: 2.6, driftY: -11, ambient: true },
  { id: 'sp-3', leftPct: 74, topPct: 68, sizePx: 4, delaySec: 0.9, durationSec: 2.1, driftY: -8, ambient: true },
  { id: 'sp-4', leftPct: 24, topPct: 74, sizePx: 5, delaySec: 0.2, durationSec: 1.9, driftY: -12, ambient: false },
  { id: 'sp-5', leftPct: 50, topPct: 10, sizePx: 6, delaySec: 0.65, durationSec: 2.0, driftY: -10, ambient: false },
  { id: 'sp-6', leftPct: 88, topPct: 48, sizePx: 4, delaySec: 1.1, durationSec: 1.8, driftY: -9, ambient: false },
]

const MOOD_STATUS: Record<TableHostMood, { label: string; dotHex: string }> = {
  idle: { label: 'LIVE', dotHex: '#34d399' },
  deal: { label: 'DEAL', dotHex: '#38bdf8' },
  tension: { label: 'LOCKED', dotHex: '#f59e0b' },
  win: { label: 'WIN', dotHex: '#10d978' },
  bigwin: { label: 'HOT', dotHex: '#fde047' },
  bust: { label: 'NEXT', dotHex: '#f43f5e' },
}

function resolveRigAnimation(mood: TableHostMood, hypeActive: boolean, reduced: boolean): TargetAndTransition {
  if (reduced) {
    return { x: 0, y: 0, rotate: 0, scale: 1, scaleY: 1 }
  }
  if (hypeActive) {
    return {
      x: [0, 2, -2, 0],
      y: [0, -8, 1, -4, 0],
      rotate: [0, -4, 4, -1.5, 0],
      scale: [1, 1.1, 0.98, 1.05, 1],
      scaleY: [1, 1.04, 0.97, 1.02, 1],
      transition: { duration: 0.62, ease: 'easeOut' },
    }
  }
  switch (mood) {
    case 'deal':
      return {
        x: [0, 3.5, -0.5, 0],
        y: [0, -4.5, 0.5, 0],
        rotate: [0, 3, -1, 0],
        scale: [1, 1.06, 1.01, 1],
        scaleY: [1, 1.03, 1],
        transition: { duration: 0.55, ease: 'easeOut' },
      }
    case 'tension':
      return {
        x: [0, 1, -1, 0],
        y: [-1, -3.5, -1],
        rotate: [-1.7, 1.7, -1.7],
        scale: [1.02, 1.06, 1.02],
        scaleY: [1, 1.025, 1],
        transition: { duration: 0.92, ease: 'easeInOut', repeat: Infinity },
      }
    case 'win':
      return {
        x: [0, -1.5, 1.5, 0],
        y: [0, -8, 0, -4.5, 0],
        rotate: [0, -3.5, 3.5, -1, 0],
        scale: [1, 1.09, 1.01, 1.06, 1],
        scaleY: [1, 1.04, 0.98, 1.02, 1],
        transition: { duration: 0.95, ease: 'easeInOut' },
      }
    case 'bigwin':
      return {
        x: [0, -2, 2, -1.5, 0],
        y: [0, -10, -1.5, -7, 0],
        rotate: [0, -5, 5, -2.5, 0],
        scale: [1.02, 1.13, 1.03, 1.09, 1.02],
        scaleY: [1, 1.05, 0.97, 1.04, 1],
        transition: { duration: 1.05, ease: 'easeInOut', repeat: Infinity, repeatDelay: 0.35 },
      }
    case 'bust':
      return {
        x: [0, -4, 3.5, -2, 0],
        y: [0, 2.5, 0.5, 0],
        rotate: [0, -4.5, 2.8, -1, 0],
        scale: [1, 0.95, 0.98, 1],
        scaleY: [1, 0.96, 1],
        transition: { duration: 0.58, ease: 'easeOut' },
      }
    case 'idle':
    default:
      return {
        x: 0,
        y: [0, -2.4, 0],
        rotate: [-1.15, 1.15, -1.15],
        scale: 1,
        scaleY: [1, 1.028, 1],
        transition: { duration: 3.8, ease: 'easeInOut', repeat: Infinity },
      }
  }
}

export function Live2DTableHost({
  hostId,
  mood,
  callout,
  compact = false,
  className = '',
}: Live2DTableHostProps) {
  const profile = HOST_PROFILES[hostId]
  const osReduced = useReducedMotion()
  const storeReduced = useWalletStore((s) => s.reducedMotion)
  const reducedMotion = Boolean(osReduced || storeReduced)

  const [imgFailed, setImgFailed] = useState(false)
  const [hypeSeq, setHypeSeq] = useState(0)
  const [hypeQuip, setHypeQuip] = useState<string | null>(null)
  const hypeTimerRef = useRef<number | null>(null)

  useEffect(() => {
    setImgFailed(false)
  }, [hostId])

  useEffect(() => {
    return () => {
      if (hypeTimerRef.current !== null) {
        window.clearTimeout(hypeTimerRef.current)
      }
    }
  }, [])

  const handleHypeTap = () => {
    playSound('chip')
    const nextIdx = hypeSeq % profile.quips.length
    setHypeSeq((prev) => prev + 1)
    setHypeQuip(profile.quips[nextIdx])
    if (hypeTimerRef.current !== null) {
      window.clearTimeout(hypeTimerRef.current)
    }
    hypeTimerRef.current = window.setTimeout(() => {
      hypeTimerRef.current = null
      setHypeQuip(null)
    }, 2200)
  }

  const activeCallout = hypeQuip ?? (callout && callout.trim().length > 0 ? callout.trim() : null)
  const hypeActive = hypeQuip !== null
  const isExcited = hypeActive || mood === 'win' || mood === 'bigwin'
  const isBust = !hypeActive && mood === 'bust'
  const statusMeta = MOOD_STATUS[mood]

  const rigAnimate = useMemo(
    () => resolveRigAnimation(mood, hypeActive, reducedMotion),
    [mood, hypeActive, reducedMotion],
  )

  const ringColor = isBust
    ? '#f43f5e'
    : mood === 'bigwin'
      ? '#fde047'
      : isExcited
        ? profile.secondaryHex
        : profile.accentHex

  const visibleSparkles = useMemo(
    () => (isExcited ? SPARKLE_SEEDS : SPARKLE_SEEDS.filter((sp) => sp.ambient)),
    [isExcited],
  )

  return (
    <button
      type="button"
      onClick={handleHypeTap}
      data-live2d-table-host={hostId}
      data-host-mood={mood}
      aria-label={`${profile.name}, ${profile.title}. ${activeCallout ? activeCallout : profile.idleHint}. Activate for host hype.`}
      title={`Tap ${profile.name} (${profile.title}) for hype`}
      style={{
        background: profile.surfaceBg,
        borderColor: `${ringColor}75`,
        boxShadow: isExcited
          ? `0 0 22px ${ringColor}45, inset 0 1px 0 rgba(255,255,255,0.22)`
          : `0 6px 18px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.14)`,
      }}
      className={`group relative flex max-w-full min-w-0 cursor-pointer items-center rounded-2xl border text-left transition-shadow duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fde68a] ${
        compact ? 'gap-2 px-2 py-1.5' : 'gap-2.5 px-2.5 py-2'
      } ${className}`}
    >
      {/* Live2D Portrait Medallion (Pure GPU Transform Rig — Zero WebGL Contexts) */}
      <div
        className={`relative shrink-0 overflow-hidden rounded-xl border-2 bg-black/55 ${
          compact ? 'h-11 w-11 sm:h-12 sm:w-12' : 'h-12 w-12 sm:h-14 sm:w-14'
        }`}
        style={{
          borderColor: ringColor,
          boxShadow: isExcited
            ? `0 0 16px ${ringColor}88, inset 0 0 12px ${ringColor}33`
            : `0 0 10px ${ringColor}33`,
        }}
      >
        {/* Ambient radial host aura behind bust */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-75"
          style={{
            background: `radial-gradient(circle at 50% 28%, ${ringColor}44 0%, transparent 72%)`,
          }}
        />

        {/* Animated Live2D Character Bust Layer */}
        <motion.div
          key={`${hostId}-${mood}-${hypeSeq}`}
          animate={rigAnimate}
          style={{ transformOrigin: '50% 88%', willChange: 'transform' }}
          className="relative h-full w-full"
        >
          {!imgFailed ? (
            <img
              src={profile.mascotSrc}
              alt={`${profile.name} — ${profile.title}`}
              onError={() => setImgFailed(true)}
              draggable={false}
              className="h-full w-full scale-[1.12] object-cover object-top select-none"
            />
          ) : (
            <div
              className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-center"
              style={{
                background: `radial-gradient(circle at 50% 30%, ${profile.accentHex}40 0%, rgba(10,16,24,0.95) 80%)`,
              }}
            >
              <Crown className="h-3.5 w-3.5" style={{ color: profile.accentHex }} />
              <span
                className="text-[11px] font-black leading-none tracking-tight"
                style={{ color: profile.accentHex }}
              >
                {profile.emblem}
              </span>
            </div>
          )}

          {/* Subtle Periodic Eye-Glow Specular Shimmer Band */}
          {!reducedMotion && !imgFailed && (
            <motion.span
              aria-hidden="true"
              animate={{
                opacity: isExcited ? [0.25, 0.85, 0.25] : [0.05, 0.45, 0.05],
                scale: isExcited ? [0.9, 1.25, 0.9] : [0.85, 1.1, 0.85],
              }}
              transition={{
                duration: isExcited ? 1.4 : 3.6,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
              className="pointer-events-none absolute left-[24%] top-[28%] h-1.5 w-1.5 rounded-full blur-[1px]"
              style={{
                backgroundColor: ringColor,
                boxShadow: `0 0 8px ${ringColor}, 12px 0 6px ${ringColor}`,
              }}
            />
          )}
        </motion.div>

        {/* GPU Diagonal Portrait Shimmer Sweep */}
        {!reducedMotion && (
          <motion.span
            aria-hidden="true"
            animate={{ x: ['-150%', '180%'] }}
            transition={{
              duration: isExcited ? 1.35 : 2.1,
              repeat: Infinity,
              repeatDelay: isExcited ? 1.1 : 3.4,
              ease: 'easeInOut',
            }}
            className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent"
          />
        )}

        {/* Deterministic Floating Sparkles */}
        {!reducedMotion &&
          visibleSparkles.map((sp) => (
            <motion.span
              key={sp.id}
              aria-hidden="true"
              initial={{ opacity: 0, y: 0, scale: 0.6 }}
              animate={{
                opacity: isExcited ? [0, 0.95, 0] : [0, 0.55, 0],
                y: [0, sp.driftY],
                scale: isExcited ? [0.6, 1.2, 0.5] : [0.6, 0.95, 0.5],
              }}
              transition={{
                duration: isExcited ? sp.durationSec * 0.72 : sp.durationSec,
                delay: sp.delaySec,
                repeat: Infinity,
                ease: 'easeOut',
              }}
              className="pointer-events-none absolute rounded-full"
              style={{
                left: `${sp.leftPct}%`,
                top: `${sp.topPct}%`,
                width: `${sp.sizePx}px`,
                height: `${sp.sizePx}px`,
                backgroundColor: isExcited ? '#fef08a' : ringColor,
                boxShadow: `0 0 6px ${isExcited ? '#fde047' : ringColor}`,
              }}
            />
          ))}

        {/* Big Win Golden Outer Pulse Ring */}
        {!reducedMotion && mood === 'bigwin' && (
          <motion.span
            aria-hidden="true"
            animate={{ opacity: [0.25, 0.8, 0.25] }}
            transition={{ duration: 0.85, repeat: Infinity, ease: 'easeInOut' }}
            className="pointer-events-none absolute inset-0 rounded-[10px] ring-2 ring-inset ring-[#fde047]"
          />
        )}
      </div>

      {/* Host Identity + Reactive Speech Bubble */}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-black leading-none tracking-tight text-white">
            {profile.name}
          </span>
          <span
            className="shrink-0 rounded-full border px-1.5 py-0.5 text-[8.5px] font-black uppercase tracking-wider leading-none"
            style={{
              borderColor: `${profile.accentHex}55`,
              backgroundColor: `${profile.accentHex}1c`,
              color: profile.accentHex,
            }}
          >
            {profile.title}
          </span>
          <span
            className="ml-auto hidden shrink-0 items-center gap-1 text-[8.5px] font-black uppercase tracking-wider text-slate-300/85 sm:inline-flex"
            aria-hidden="true"
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: statusMeta.dotHex,
                boxShadow: `0 0 6px ${statusMeta.dotHex}`,
              }}
            />
            {statusMeta.label}
          </span>
        </div>

        {/* Inline Reactive Speech Bubble (never overflows or covers table cards) */}
        <div className="relative min-h-[22px]">
          <AnimatePresence mode="wait">
            {activeCallout ? (
              <motion.div
                key={`${activeCallout}-${hypeSeq}`}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.9, x: -4 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.16 }}
                className="relative inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 shadow-sm"
                style={{
                  borderColor: isBust ? 'rgba(244, 63, 94, 0.65)' : `${ringColor}88`,
                  backgroundColor: isBust ? 'rgba(65, 13, 24, 0.9)' : 'rgba(6, 12, 20, 0.88)',
                }}
              >
                <span
                  aria-hidden="true"
                  className="absolute -left-1 top-1/2 h-2 w-2 -translate-y-1/2 rotate-45 border-b border-l"
                  style={{
                    borderColor: isBust ? 'rgba(244, 63, 94, 0.65)' : `${ringColor}88`,
                    backgroundColor: isBust ? 'rgba(65, 13, 24, 0.9)' : 'rgba(6, 12, 20, 0.88)',
                  }}
                />
                {isExcited && (
                  <Sparkles
                    className="h-2.5 w-2.5 shrink-0"
                    style={{ color: mood === 'bigwin' ? '#fde047' : ringColor }}
                  />
                )}
                <span
                  className="truncate text-[10px] font-black uppercase tracking-[0.06em]"
                  style={{ color: isBust ? '#fda4af' : '#fef3c7' }}
                >
                  {activeCallout}
                </span>
              </motion.div>
            ) : (
              <motion.span
                key="idle-hint"
                initial={{ opacity: 0 }}
                animate={{ opacity: 0.78 }}
                exit={{ opacity: 0 }}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-300/80 transition group-hover:text-white"
              >
                <Sparkles className="h-2.5 w-2.5" style={{ color: profile.accentHex }} />
                <span className="truncate">{profile.idleHint}</span>
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </div>
    </button>
  )
}

export default Live2DTableHost
