import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Crown, Sparkles } from 'lucide-react'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'
import { PixiLive2DMascot, type PixiLive2DMascotProps } from '../engines/slot/PixiLive2DMascot'

export type TableHostId = 'blackjack' | 'roulette' | 'baccarat' | 'poker' | 'gameshow' | 'vault' | 'mahjong'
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
  winPoseSrc: string
  accentHex: string
  secondaryHex: string
  surfaceBg: string
  emblem: string
  idleHint: string
  quips: readonly string[]
}

const ASSET_CACHE_BUST = '?v=2120'

const HOST_PROFILES: Record<TableHostId, HostProfile> = {
  blackjack: {
    name: 'Vance',
    title: 'VIP Dealer',
    mascotSrc: `/assets/games/hosts/host-blackjack-idle.webp${ASSET_CACHE_BUST}`,
    winPoseSrc: `/assets/games/hosts/host-blackjack-win.webp${ASSET_CACHE_BUST}`,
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
    mascotSrc: `/assets/games/hosts/host-roulette-idle.webp${ASSET_CACHE_BUST}`,
    winPoseSrc: `/assets/games/hosts/host-roulette-win.webp${ASSET_CACHE_BUST}`,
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
    mascotSrc: `/assets/games/hosts/host-baccarat-idle.webp${ASSET_CACHE_BUST}`,
    winPoseSrc: `/assets/games/hosts/host-baccarat-win.webp${ASSET_CACHE_BUST}`,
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
    mascotSrc: `/assets/games/hosts/host-poker-idle.webp${ASSET_CACHE_BUST}`,
    winPoseSrc: `/assets/games/hosts/host-poker-win.webp${ASSET_CACHE_BUST}`,
    accentHex: '#00e701',
    secondaryHex: '#ffce00',
    surfaceBg: 'linear-gradient(145deg, rgba(9, 27, 36, 0.94) 0%, rgba(6, 18, 25, 0.96) 100%)',
    emblem: 'A♠',
    idleHint: 'Tap to hype',
    quips: ['GTO SNAP CALL!', 'BALANCED RANGE!', 'PROTECT THE POT!', 'PURE VALUE LINE!', 'ICE COLD READ!'],
  },
  gameshow: {
    name: 'Nova',
    title: 'Show Host',
    mascotSrc: `/assets/games/hosts/host-gameshow-idle.webp${ASSET_CACHE_BUST}`,
    winPoseSrc: `/assets/games/hosts/host-gameshow-win.webp${ASSET_CACHE_BUST}`,
    accentHex: '#c084fc',
    secondaryHex: '#f5c451',
    surfaceBg: 'linear-gradient(145deg, rgba(35, 16, 56, 0.94) 0%, rgba(15, 8, 28, 0.96) 100%)',
    emblem: '★TV',
    idleHint: 'Tap to hype',
    quips: ['SHOWTIME ENERGY!', 'BONUS ROUND READY!', 'SPIN THE SPOTLIGHT!', 'CROWD GOES WILD!', 'LIVE STUDIO MAGIC!'],
  },
  vault: {
    name: 'Aurelia',
    title: 'Vault Keeper',
    mascotSrc: `/assets/games/hosts/host-vault-idle.webp${ASSET_CACHE_BUST}`,
    winPoseSrc: `/assets/games/hosts/host-vault-win.webp${ASSET_CACHE_BUST}`,
    accentHex: '#f5c451',
    secondaryHex: '#00e701',
    surfaceBg: 'linear-gradient(145deg, rgba(38, 28, 10, 0.94) 0%, rgba(18, 13, 6, 0.96) 100%)',
    emblem: '◆GC',
    idleHint: 'Tap to hype',
    quips: ['VAULT UNLOCKED!', 'PURE 24K VIRTUAL GC!', 'GOLDEN STREAK!', 'TREASURY OPEN!', 'HIGH-ROLLER ENERGY!'],
  },
  mahjong: {
    name: 'Mei-Ling',
    title: 'Jade Qipao Host',
    mascotSrc: '/assets/games/hosts/host-mahjong-idle.webp?v=2160',
    winPoseSrc: '/assets/games/hosts/host-mahjong-win.webp?v=2160',
    accentHex: '#34d399',
    secondaryHex: '#f5cf6b',
    surfaceBg:
      'linear-gradient(145deg, rgba(6, 44, 32, 0.95) 0%, rgba(4, 24, 18, 0.97) 58%, rgba(28, 22, 9, 0.95) 100%)',
    emblem: '發🀄',
    idleHint: 'Tap to hype',
    quips: ['TENPAI READY!', 'BIG THREE DRAGONS!', 'TSUMO JACKPOT!', 'PURE JADE SUIT!', 'MACAU VIP PARLOR!'],
  },
}

const MOOD_STATUS: Record<TableHostMood, { label: string; dotHex: string }> = {
  idle: { label: 'LIVE', dotHex: '#34d399' },
  deal: { label: 'DEAL', dotHex: '#38bdf8' },
  tension: { label: 'LOCKED', dotHex: '#f59e0b' },
  win: { label: 'WIN', dotHex: '#10d978' },
  bigwin: { label: 'HOT', dotHex: '#fde047' },
  bust: { label: 'NEXT', dotHex: '#f43f5e' },
}

const TABLE_TO_MASCOT_MOOD: Record<TableHostMood, PixiLive2DMascotProps['mood']> = {
  idle: 'idle',
  deal: 'attack',
  tension: 'tease',
  win: 'celebrate',
  bigwin: 'overdrive',
  bust: 'near-miss',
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
  const isMoodReactive = mood === 'deal' || mood === 'tension' || mood === 'win' || mood === 'bigwin'
  const statusMeta = MOOD_STATUS[mood]
  const mascotMood = TABLE_TO_MASCOT_MOOD[mood]
  const mascotStreakLevel = mood === 'bigwin' ? 3 : mood === 'win' ? 1 : 0

  const ringColor = isBust
    ? '#f43f5e'
    : mood === 'bigwin'
      ? '#fde047'
      : isExcited
        ? profile.secondaryHex
        : mood === 'tension'
          ? '#f59e0b'
          : mood === 'deal'
            ? '#38bdf8'
            : profile.accentHex

  const studioRimGlow = isExcited
    ? `0 0 22px ${ringColor}48, inset 0 1px 0 rgba(255,255,255,0.24), inset 0 0 18px ${ringColor}1f`
    : isMoodReactive
      ? `0 6px 20px rgba(0,0,0,0.44), 0 0 14px ${ringColor}36, inset 0 1px 0 rgba(255,255,255,0.18)`
      : `0 6px 18px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.14)`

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
        borderColor: `${ringColor}${isMoodReactive || isExcited ? '99' : '75'}`,
        boxShadow: studioRimGlow,
      }}
      className={`group relative flex min-w-0 max-w-full touch-manipulation cursor-pointer items-center overflow-hidden rounded-2xl border text-left transition-shadow duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fde68a] ${
        compact ? 'gap-1.5 px-1.5 py-1 sm:gap-2 sm:px-2 sm:py-1.5' : 'gap-2 px-2 py-1.5 sm:gap-2.5 sm:px-2.5 sm:py-2'
      } ${className}`}
    >
      {/* Subtle mood-reactive top studio sheen sweep on deal/tension/win/bigwin */}
      {(isMoodReactive || hypeActive) && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-0 h-px opacity-80"
          style={{
            background: `linear-gradient(90deg, transparent 0%, ${ringColor} 50%, transparent 100%)`,
          }}
        />
      )}

      {/* True WebGL Live2D Rig 3.0 Portrait Medallion */}
      <div
        className={`relative shrink-0 overflow-hidden rounded-xl border-2 bg-black/55 ${
          compact
            ? 'h-14 w-14 min-[400px]:h-16 min-[400px]:w-16 sm:h-[72px] sm:w-[72px]'
            : 'h-[72px] w-[72px] min-[400px]:h-20 min-[400px]:w-20 sm:h-24 sm:w-24'
        }`}
        style={{
          borderColor: ringColor,
          boxShadow: isExcited
            ? `0 0 18px ${ringColor}94, inset 0 0 14px ${ringColor}40`
            : isMoodReactive
              ? `0 0 14px ${ringColor}66, inset 0 0 10px ${ringColor}2e`
              : `0 0 10px ${ringColor}33`,
        }}
      >
        {/* Ambient radial host aura behind WebGL mascot */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-80"
          style={{
            background: `radial-gradient(circle at 50% 28%, ${ringColor}4d 0%, transparent 72%)`,
          }}
        />

        {/* Animated radial tap-to-hype shockwave ring burst (respects reducedMotion) */}
        {!reducedMotion && hypeSeq > 0 && (
          <motion.span
            key={`hype-ring-${hypeSeq}`}
            aria-hidden="true"
            initial={{ opacity: 0.92, scale: 0.56 }}
            animate={{ opacity: 0, scale: 1.72 }}
            transition={{ duration: 0.62, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none absolute inset-1 z-20 rounded-full border-2"
            style={{
              borderColor: ringColor,
              boxShadow: `0 0 14px ${ringColor}, inset 0 0 10px ${ringColor}88`,
            }}
          />
        )}

        {/* WebGL Live2D Mascot Stage (bust-framed portrait crop for crisp face/head 2.5D life) */}
        {!imgFailed ? (
          <div className="pointer-events-none absolute top-0 left-1/2 h-[138%] w-[116%] -translate-x-1/2">
            <PixiLive2DMascot
              src={profile.mascotSrc}
              winPoseAsset={profile.winPoseSrc}
              alt={`${profile.name} — ${profile.title}`}
              mood={mascotMood}
              accentHex={profile.accentHex}
              secondaryHex={profile.secondaryHex}
              hypePulseSeq={hypeSeq}
              streakLevel={mascotStreakLevel}
              enablePointerTracking
              reducedMotion={reducedMotion}
              compactCameo
              onError={() => setImgFailed(true)}
              className="h-full w-full"
            />
          </div>
        ) : (
          <div
            className="relative flex h-full w-full flex-col items-center justify-center gap-0.5 text-center"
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

        {/* Mood-reactive glowing studio rim + ambient corner glint dots on deal/tension/win/bigwin */}
        {isMoodReactive && (
          <>
            <motion.span
              aria-hidden="true"
              animate={
                reducedMotion
                  ? { opacity: mood === 'bigwin' ? 0.72 : 0.45 }
                  : {
                      opacity:
                        mood === 'bigwin'
                          ? [0.32, 0.9, 0.32]
                          : mood === 'win'
                            ? [0.24, 0.68, 0.24]
                            : [0.18, 0.52, 0.18],
                    }
              }
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : {
                      duration: mood === 'bigwin' ? 0.85 : mood === 'tension' ? 1.1 : 1.45,
                      repeat: Infinity,
                      ease: 'easeInOut',
                    }
              }
              className="pointer-events-none absolute inset-0 z-10 rounded-[10px]"
              style={{
                boxShadow: `inset 0 0 0 ${mood === 'bigwin' ? 2 : 1.5}px ${ringColor}, inset 0 0 12px ${ringColor}66`,
              }}
            />

            {[
              { pos: 'top-1.5 left-1.5', delay: 0 },
              { pos: 'top-1.5 right-1.5', delay: 0.35 },
              { pos: 'bottom-1.5 left-1.5', delay: 0.7 },
              { pos: 'bottom-1.5 right-1.5', delay: 1.05 },
            ].map((dot, idx) => (
              <motion.span
                key={`glint-${idx}`}
                aria-hidden="true"
                animate={
                  reducedMotion
                    ? { opacity: 0.72, scale: 1 }
                    : { opacity: [0.28, 0.96, 0.28], scale: [0.75, 1.25, 0.75] }
                }
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : {
                        duration: mood === 'bigwin' ? 0.95 : 1.55,
                        delay: dot.delay,
                        repeat: Infinity,
                        ease: 'easeInOut',
                      }
                }
                className={`pointer-events-none absolute ${dot.pos} z-10 h-1.5 w-1.5 rounded-full`}
                style={{
                  backgroundColor: idx % 2 === 0 ? '#fef3c7' : ringColor,
                  boxShadow: `0 0 6px ${ringColor}`,
                }}
              />
            ))}
          </>
        )}
      </div>

      {/* Host Identity + Reactive Speech Bubble */}
      <div className="min-w-0 flex-1 space-y-1 overflow-hidden">
        <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
          <span className="truncate text-[12.5px] font-black leading-none tracking-tight text-white sm:text-sm">
            {profile.name}
          </span>
          <span
            className="min-w-0 max-w-[54%] truncate rounded-full border px-1.5 py-0.5 text-[8.5px] font-black uppercase tracking-wider leading-none sm:max-w-none sm:shrink-0"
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
        <div className="relative flex h-6 items-center overflow-hidden">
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
