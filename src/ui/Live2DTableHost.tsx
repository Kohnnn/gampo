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
  const statusMeta = MOOD_STATUS[mood]
  const mascotMood = TABLE_TO_MASCOT_MOOD[mood]
  const mascotStreakLevel = mood === 'bigwin' ? 3 : mood === 'win' ? 1 : 0

  const ringColor = isBust
    ? '#f43f5e'
    : mood === 'bigwin'
      ? '#fde047'
      : isExcited
        ? profile.secondaryHex
        : profile.accentHex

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
      {/* True WebGL Live2D Rig 2.0 Portrait Medallion */}
      <div
        className={`relative shrink-0 overflow-hidden rounded-xl border-2 bg-black/55 ${
          compact ? 'h-12 w-12 sm:h-14 sm:w-14' : 'h-14 w-14 sm:h-16 sm:w-16'
        }`}
        style={{
          borderColor: ringColor,
          boxShadow: isExcited
            ? `0 0 16px ${ringColor}88, inset 0 0 12px ${ringColor}33`
            : `0 0 10px ${ringColor}33`,
        }}
      >
        {/* Ambient radial host aura behind WebGL mascot */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-75"
          style={{
            background: `radial-gradient(circle at 50% 28%, ${ringColor}44 0%, transparent 72%)`,
          }}
        />

        {/* WebGL Live2D Mascot Stage (bust-framed portrait crop for crisp face/head 2.5D life) */}
        {!imgFailed ? (
          <div className="pointer-events-none absolute top-0 left-1/2 h-[152%] w-[122%] -translate-x-1/2">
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
