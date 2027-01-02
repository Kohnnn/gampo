import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles, Eye, Flame, Layers, Zap } from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextFloat, nextInt, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, type OddsMode } from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

type PackKind = 'common' | 'rare' | 'mythic'
type CardRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'mythic'
type PackSize = 3 | 5

interface FoilCard {
  id: string
  name: string
  rarity: CardRarity
  multiplier: number
  revealed: boolean
}

const PACK_CONFIG: Record<
  PackKind,
  {
    title: string
    subtitle: string
    image: string
    expectedMult: number
    accent: string
    gradient: string
    pool: Record<CardRarity, string[]>
  }
> = {
  common: {
    title: 'Chrome Foil Pack',
    subtitle: 'Balanced holo booster',
    image: '/assets/games/packs/pack-common.webp',
    expectedMult: 1.5,
    accent: '#38bdf8',
    gradient: 'from-sky-500/25 via-slate-900 to-cyan-500/20',
    pool: {
      common: ['Field Sticker', 'Alloy Charm', 'Vector Emblem', 'Tactical Patch'],
      rare: ['Holo Badge', 'Prism Pin', 'Cobalt Foil', 'Circuit Tag'],
      epic: ['Neon Crest', 'Cyber Sigil', 'Pulse Holo'],
      legendary: ['Golden Foil Agent', 'Crown Holo'],
      mythic: ['Prismatic Champion'],
    },
  },
  rare: {
    title: 'Spectrum Holo Pack',
    subtitle: 'High-volatility collector pack',
    image: '/assets/games/packs/pack-rare.webp',
    expectedMult: 2.2,
    accent: '#a855f7',
    gradient: 'from-purple-500/30 via-slate-900 to-fuchsia-500/25',
    pool: {
      common: ['Quartz Token', 'Dusk Sticker', 'Vapor Patch'],
      rare: ['Rare Agent Card', 'Glove Relic', 'Plasma Foil'],
      epic: ['Ultraviolet Crest', 'Starlight Holo', 'Spectral Finisher'],
      legendary: ['Obsidian Sovereign', 'Solaris Relic'],
      mythic: ['Mythic Astral Crown'],
    },
  },
  mythic: {
    title: 'Apex Mythic Pack',
    subtitle: 'Ultra-rare gold & mythic vault foil',
    image: '/assets/games/packs/pack-mythic.webp',
    expectedMult: 3.5,
    accent: '#ffce00',
    gradient: 'from-amber-400/30 via-slate-900 to-rose-500/25',
    pool: {
      common: ['Gilded Token', 'Ember Patch', 'Vault Seal'],
      rare: ['Gold Souvenir', 'Royal Emblem', 'Aegis Foil'],
      epic: ['Imperial Blade', 'Dragon Crest', 'Phoenix Foil'],
      legendary: ['Champion Sovereign', 'Dragon Lore Foil'],
      mythic: ['★ Mythic Apex Relic'],
    },
  },
}

const RARITY_META: Record<
  CardRarity,
  { label: string; color: string; border: string; bg: string; mult: number; weight: number }
> = {
  common: { label: 'Common', color: '#94a3b8', border: 'border-slate-400/45', bg: 'from-slate-800/95 to-slate-950', mult: 0.14, weight: 52 },
  rare: { label: 'Rare', color: '#38bdf8', border: 'border-sky-400/60', bg: 'from-sky-900/90 to-slate-950', mult: 0.32, weight: 28 },
  epic: { label: 'Epic', color: '#a855f7', border: 'border-purple-400/70', bg: 'from-purple-900/90 to-slate-950', mult: 0.72, weight: 13 },
  legendary: { label: 'Legendary', color: '#ffce00', border: 'border-amber-300/80', bg: 'from-amber-900/85 to-slate-950', mult: 1.85, weight: 5.5 },
  mythic: { label: 'Mythic', color: '#fb7185', border: 'border-rose-400/90', bg: 'from-rose-900/90 to-slate-950', mult: 5.5, weight: 1.5 },
}

const RARITY_KEYS: CardRarity[] = ['common', 'rare', 'epic', 'legendary', 'mythic']

function drawCardRarity(kind: PackKind, index: number, oddsMode: OddsMode = 'strict'): CardRarity {
  const baseBoost = kind === 'mythic' ? 1.35 : kind === 'rare' ? 1.15 : 1
  const modeLift = oddsMode === 'lucky' ? 1.25 : oddsMode === 'balanced' ? 1.1 : 1
  const boost = baseBoost * modeLift
  const weights = RARITY_KEYS.map((r) => (r === 'common' ? RARITY_META[r].weight / boost : RARITY_META[r].weight * boost))
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = nextFloat(`packs:${kind}:rarity:${index}:${Date.now()}`) * total
  for (let i = 0; i < RARITY_KEYS.length; i++) {
    cursor -= weights[i]
    if (cursor <= 0) return RARITY_KEYS[i]
  }
  return 'common'
}

/** Interactive Collectible Foil Card with mouse-tracking 3D tilt + holographic sheen sweep */
function HoloTiltCard({
  card,
  idx,
  total,
  packAccent,
  roundStake,
  turboMode,
  onFlip,
}: {
  card: FoilCard
  idx: number
  total: number
  packAccent: string
  roundStake: number
  turboMode: boolean
  onFlip: () => void
}) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, glareX: 50, glareY: 50, hovered: false })
  const meta = RARITY_META[card.rarity]
  const fanAngle = (idx - (total - 1) / 2) * 2.5

  const handleMove = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = (e.clientX - rect.left) / Math.max(1, rect.width)
    const py = (e.clientY - rect.top) / Math.max(1, rect.height)
    setTilt({
      rx: (0.5 - py) * 22,
      ry: (px - 0.5) * 24,
      glareX: Math.round(px * 100),
      glareY: Math.round(py * 100),
      hovered: true,
    })
  }

  const handleLeave = () => {
    setTilt({ rx: 0, ry: 0, glareX: 50, glareY: 50, hovered: false })
  }

  return (
    <motion.button
      type="button"
      onClick={onFlip}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      initial={turboMode ? { opacity: 1 } : { opacity: 0, y: 34, rotate: fanAngle * 2, scale: 0.85 }}
      animate={{
        opacity: 1,
        y: card.revealed ? -4 : 0,
        rotate: card.revealed ? 0 : fanAngle,
        scale: tilt.hovered ? 1.05 : 1,
      }}
      transition={{ type: 'spring', stiffness: 320, damping: 22, delay: turboMode ? 0 : idx * 0.055 }}
      className="group relative aspect-[0.68] w-full [perspective:1000px] focus:outline-none"
      aria-label={card.revealed ? `${card.name} ${meta.label} ${card.multiplier}x` : `Flip card ${idx + 1}`}
    >
      <motion.div
        animate={{
          rotateY: (card.revealed ? 0 : 180) + tilt.ry,
          rotateX: tilt.rx,
        }}
        transition={{ type: 'spring', stiffness: 260, damping: 20 }}
        style={{ transformStyle: 'preserve-3d' }}
        className="relative h-full w-full"
      >
        {/* FRONT: Revealed Rarity Holo Card with mouse-tracking foil sheen */}
        <div
          style={{
            backfaceVisibility: 'hidden',
            boxShadow: card.revealed
              ? `0 0 ${tilt.hovered ? 34 : 24}px ${meta.color}55`
              : undefined,
          }}
          className={`absolute inset-0 flex flex-col items-center justify-between overflow-hidden rounded-2xl border-2 ${meta.border} bg-gradient-to-b ${meta.bg} p-2.5 text-center`}
        >
          {/* Dynamic holographic rainbow foil sweep driven by pointer */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 transition-opacity duration-200"
            style={{
              opacity: tilt.hovered ? 0.65 : 0.25,
              background: `radial-gradient(circle at ${tilt.glareX}% ${tilt.glareY}%, rgba(255,255,255,0.55) 0%, ${meta.color}44 26%, rgba(56,189,248,0.22) 52%, transparent 74%)`,
              mixBlendMode: 'screen',
            }}
          />
          {/* Animated diagonal holographic foil sweep bar */}
          <motion.div
            aria-hidden="true"
            animate={{ x: ['-140%', '220%'] }}
            transition={{ repeat: Infinity, duration: 2.8 + idx * 0.3, ease: 'easeInOut', repeatDelay: 1.4 }}
            className="pointer-events-none absolute inset-y-0 w-10 -skew-x-24 bg-gradient-to-r from-transparent via-white/30 to-transparent"
          />

          <span
            className="relative z-10 rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-slate-950"
            style={{ backgroundColor: meta.color }}
          >
            {meta.label}
          </span>

          <div className="relative z-10 my-auto flex flex-col items-center">
            <Sparkles className="h-9 w-9 drop-shadow-lg" style={{ color: meta.color }} />
            <p className="mt-2 line-clamp-2 text-xs font-extrabold leading-tight text-white">
              {card.name}
            </p>
          </div>

          <div className="relative z-10 w-full rounded-lg bg-black/55 py-1">
            <p className="text-sm font-black tabular-nums" style={{ color: meta.color }}>
              {card.multiplier.toFixed(2)}×
            </p>
            <p className="text-[10px] font-bold text-[var(--accent-primary)] tabular-nums">
              {formatCredits(round2(roundStake * card.multiplier))}
            </p>
          </div>
        </div>

        {/* BACK: Shimmering Face-Down Foil Card */}
        <div
          style={{
            backfaceVisibility: 'hidden',
            transform: 'rotateY(180deg)',
            borderColor: `${packAccent}aa`,
          }}
          className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden rounded-2xl border-2 bg-[linear-gradient(135deg,#132232_0%,#0b141d_50%,#1b2d42_100%)] p-3 shadow-xl"
        >
          <div className="pointer-events-none absolute inset-1.5 rounded-xl border border-white/15" />
          <Sparkles className="h-7 w-7 animate-pulse text-[var(--accent-gold)]" />
          <span className="mt-2 text-[10px] font-black uppercase tracking-[0.2em] text-white/80">
            Tap to Flip
          </span>
          <span className="mt-1 text-[9px] text-[var(--text-muted)]">Card #{idx + 1}</span>
        </div>
      </motion.div>
    </motion.button>
  )
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-packs') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function PacksGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)

  const [kind, setKind] = useState<PackKind>('rare')
  const [packSize, setPackSize] = useState<PackSize>(5)
  const [dockStake, setDockStake] = useState(10)
  const [winStreak, setWinStreak] = useState(0)
  const [phase, setPhase] = useState<'sealed' | 'tearing' | 'fanning' | 'complete'>('sealed')
  const [cards, setCards] = useState<FoilCard[]>([])
  const [roundStake, setRoundStake] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const settledRef = useRef(false)
  const pack = PACK_CONFIG[kind]

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const finalizePack = useCallback(
    (finalCards: FoilCard[], stakeAmount: number) => {
      if (settledRef.current) return { profit: 0, won: false }
      settledRef.current = true
      const totalMult = round2(finalCards.reduce((sum, c) => sum + c.multiplier, 0))
      const payout = round2(stakeAmount * totalMult)
      const net = round2(payout - stakeAmount)
      const won = payout >= stakeAmount
      if (payout > 0) {
        creditReturn(payout, 'packs', { pack: kind, totalMult, cards: finalCards.map((c) => c.rarity) })
      }
      const hasHigh = finalCards.some((c) => c.rarity === 'legendary' || c.rarity === 'mythic')
      setWinStreak((prev) => (won ? prev + 1 : 0))
      playSound(hasHigh || totalMult >= 2.5 ? 'bigwin' : won ? 'win' : 'drop')
      if (totalMult >= getBigWinThreshold('packs')) {
        setBigWin({ amount: payout, multiplier: totalMult })
        triggerHaptic('bigWin')
      } else if (hasHigh || totalMult >= 2) {
        triggerHaptic('win')
        if (!reducedMotion) {
          confetti({ particleCount: 95, spread: 75, origin: { y: 0.56 } })
        }
      } else {
        triggerHaptic(won ? 'win' : 'tap')
      }
      const receipt = nextRoll('packs')
      const result: BetResult = {
        id: `pack-${Date.now()}-${receipt.nonce}`,
        game: 'packs',
        stake: stakeAmount,
        payout,
        net,
        multiplier: totalMult,
        won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { pack: kind, cards: finalCards.map((c) => `${c.name} (${c.rarity})`) },
      }
      setResults((prev) => [result, ...prev].slice(0, 10))
      setPhase('complete')
      return { profit: net, won }
    },
    [creditReturn, kind, reducedMotion],
  )

  const openPack = useCallback(
    (stake: number, instantReveal: boolean): { profit: number; won: boolean } | null => {
      if (phase === 'tearing') return null
      if (!placeStake(stake, 'packs')) return null
      setBigWin(null)
      lastStakeRef.current = stake
      setDockStake(stake)
      settledRef.current = false
      setRoundStake(stake)

      const scaleFactor = packSize === 3 ? 1.55 : 1
      const generated: FoilCard[] = Array.from({ length: packSize }, (_, idx) => {
        const rarity = drawCardRarity(kind, idx, oddsMode)
        const names = PACK_CONFIG[kind].pool[rarity]
        const name = names[nextInt(`packs:name:${idx}:${Date.now()}`, names.length)]
        return {
          id: `card-${Date.now()}-${idx}`,
          name,
          rarity,
          multiplier: oddsPayoutMultiplier(round2(RARITY_META[rarity].mult * scaleFactor), 0.96, oddsMode),
          revealed: instantReveal,
        }
      })

      playSound('spin')
      triggerHaptic('spinKick')

      if (instantReveal) {
        setCards(generated)
        return finalizePack(generated, stake)
      }

      setCards(generated)
      setPhase('tearing')
      window.setTimeout(() => {
        setPhase('fanning')
        playSound('deal')
      }, 480)
      return { profit: 0, won: false }
    },
    [finalizePack, kind, oddsMode, packSize, phase, placeStake],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      openPack(stake, turboMode)
    },
    [openPack, turboMode],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    const outcome = openPack(stake, true)
    return outcome ?? { profit: 0, won: false }
  }, [openPack])

  const revealCard = (index: number) => {
    if (phase !== 'fanning') return
    setCards((prev) => {
      if (prev[index]?.revealed) return prev
      const next = prev.map((c, i) => (i === index ? { ...c, revealed: true } : c))
      const flipped = next[index]
      playSound(flipped.rarity === 'mythic' || flipped.rarity === 'legendary' ? 'bigwin' : 'flip')
      triggerHaptic(flipped.rarity === 'mythic' || flipped.rarity === 'legendary' ? 'scatter' : 'tap')
      if ((flipped.rarity === 'mythic' || flipped.rarity === 'legendary') && !reducedMotion) {
        confetti({ particleCount: 45, spread: 55, origin: { y: 0.6 } })
      }
      if (next.every((c) => c.revealed)) {
        window.setTimeout(() => finalizePack(next, roundStake), 140)
      }
      return next
    })
  }

  const revealAll = () => {
    if (phase !== 'fanning') return
    const allRevealed = cards.map((c) => ({ ...c, revealed: true }))
    setCards(allRevealed)
    finalizePack(allRevealed, roundStake)
  }

  const revealedSumMult = useMemo(
    () => round2(cards.filter((c) => c.revealed).reduce((sum, c) => sum + c.multiplier, 0)),
    [cards],
  )
  const revealedCount = cards.filter((c) => c.revealed).length
  const isRoundBusy = phase === 'tearing' || phase === 'fanning'

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (phase === 'fanning') {
      revealAll()
      return
    }
    if (!isRoundBusy) {
      handlePlay(readDockStake(lastStakeRef.current))
    }
  }, Boolean(bigWin) || phase === 'fanning' || !isRoundBusy)

  return (
    <GameWorkspace
      game="packs"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={isRoundBusy}
      expectedMultiplier={oddsPayoutMultiplier(pack.expectedMult, 0.96, oddsMode)}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Booster Edition</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(PACK_CONFIG) as PackKind[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={isRoundBusy}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setKind(item)
                    setPhase('sealed')
                    setCards([])
                  }}
                  className={`rounded-lg border py-2 text-xs font-extrabold capitalize transition ${
                    kind === item
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                  } disabled:opacity-40`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">Cards per Pack</span>
            <div className="grid grid-cols-2 gap-1.5">
              {([3, 5] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  disabled={isRoundBusy}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setPackSize(sz)
                    setPhase('sealed')
                    setCards([])
                  }}
                  className={`rounded-lg border py-1.5 text-xs font-extrabold transition ${
                    packSize === sz
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                  } disabled:opacity-40`}
                >
                  {sz} Cards
                </button>
              ))}
            </div>
          </div>
        </div>
      }
    >
      {/* Neon Holo-Vault Booster Cabinet */}
      <div className="relative mx-auto w-full max-w-4xl space-y-4 overflow-x-clip rounded-3xl border-2 border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(255,206,0,0.16)_0%,rgba(12,16,30,0.97)_48%,rgba(6,9,18,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,191,36,0.26)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-sky-400 via-purple-400 to-amber-300"
        />

        {/* Top Bar: Pack Total + Streak + Recent Outcomes Pill Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/45 bg-black/45 px-3 py-1 text-xs font-extrabold text-[var(--text-primary)]">
              <Layers className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
              {pack.title} · <strong className="text-[var(--accent-primary)] tabular-nums">{formatMultiplier(revealedSumMult)}</strong>
            </span>
            {winStreak > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums">
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}×
              </span>
            )}
            {phase === 'fanning' && (
              <button
                type="button"
                onClick={revealAll}
                className="stake-cta-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-black"
              >
                <Eye className="h-3.5 w-3.5" />
                Reveal All ({cards.length - revealedCount})
              </button>
            )}
          </div>

          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Main Interactive Booster / Holo Card Fan Stage */}
        <div
          className={`relative min-h-[350px] overflow-hidden rounded-3xl border border-[var(--border)] bg-gradient-to-br ${pack.gradient} p-5 shadow-2xl`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_15%,rgba(255,255,255,0.09),transparent_55%)]"
          />

          <AnimatePresence mode="wait">
            {(phase === 'sealed' || phase === 'tearing') && (
              <motion.div
                key="sealed-pack"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.12 }}
                transition={{ duration: 0.28 }}
                className="relative z-10 flex min-h-[310px] flex-col items-center justify-center text-center"
              >
                <div className="relative">
                  {/* Animated Rip-Tear Top Foil Seal */}
                  <motion.div
                    animate={
                      phase === 'tearing'
                        ? { x: 110, y: -26, rotate: 18, opacity: 0 }
                        : { x: 0, y: 0, rotate: 0, opacity: 1 }
                    }
                    transition={{ duration: 0.42, ease: 'easeIn' }}
                    className="relative z-20 mb-[-2px] flex h-9 w-48 items-center justify-between overflow-hidden rounded-t-2xl border-2 border-b-0 px-3 text-[9px] font-black uppercase tracking-[0.2em] text-white"
                    style={{
                      borderColor: pack.accent,
                      background: `linear-gradient(90deg, ${pack.accent}66, rgba(255,255,255,0.28), ${pack.accent}66)`,
                    }}
                  >
                    <span>RIP SEAL</span>
                    <Zap className="h-3.5 w-3.5 text-[#ffce00]" />
                  </motion.div>

                  {/* Tactile Holographic Foil Pack Body */}
                  <motion.div
                    animate={
                      phase === 'tearing'
                        ? { y: [0, 8, -4], scale: [1, 1.06, 0.96] }
                        : { y: [0, -6, 0] }
                    }
                    transition={
                      phase === 'tearing'
                        ? { duration: 0.42 }
                        : { repeat: Infinity, duration: 2.8, ease: 'easeInOut' }
                    }
                    className="relative flex h-52 w-48 flex-col items-center justify-between overflow-hidden rounded-b-2xl border-2 border-t border-dashed p-4 shadow-[0_22px_54px_rgba(0,0,0,0.62)]"
                    style={{
                      borderColor: pack.accent,
                      background: `linear-gradient(145deg, rgba(255,255,255,0.16), rgba(15,23,42,0.92) 45%, ${pack.accent}36 100%)`,
                    }}
                  >
                    {/* Sweeping holographic foil sheen across booster */}
                    <motion.div
                      aria-hidden="true"
                      animate={{ x: ['-150%', '220%'] }}
                      transition={{ repeat: Infinity, duration: 2.6, ease: 'easeInOut', repeatDelay: 1 }}
                      className="pointer-events-none absolute inset-y-0 w-14 -skew-x-24 bg-gradient-to-r from-transparent via-white/30 to-transparent"
                    />
                    <img
                      src={pack.image}
                      alt={pack.title}
                      className="relative z-10 h-28 w-28 object-contain drop-shadow-[0_10px_22px_rgba(0,0,0,0.65)]"
                      draggable={false}
                    />
                    <div className="relative z-10 w-full rounded-lg bg-black/50 px-2 py-1.5">
                      <p className="text-[10px] font-black uppercase tracking-wider text-white">{pack.title}</p>
                      <p className="text-[9px] text-white/75">{packSize} Holo Cards Inside</p>
                    </div>
                  </motion.div>
                </div>

                <p className="mt-5 text-sm font-bold text-white">
                  {phase === 'tearing'
                    ? 'Ripping open holographic foil seal…'
                    : `Place Bet to rip open ${packSize} holo cards`}
                </p>
              </motion.div>
            )}

            {(phase === 'fanning' || phase === 'complete') && (
              <motion.div
                key="fanned-cards"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="relative z-10 flex min-h-[310px] flex-col items-center justify-center gap-5"
              >
                <div
                  className={`grid w-full gap-3 ${
                    cards.length === 3 ? 'max-w-xl grid-cols-3' : 'grid-cols-2 sm:grid-cols-5'
                  }`}
                >
                  {cards.map((card, idx) => (
                    <HoloTiltCard
                      key={card.id}
                      card={card}
                      idx={idx}
                      total={cards.length}
                      packAccent={pack.accent}
                      roundStake={roundStake}
                      turboMode={turboMode}
                      onFlip={() => revealCard(idx)}
                    />
                  ))}
                </div>

                {phase === 'complete' && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-[var(--accent-primary)]/45 bg-[var(--bg-canvas)]/90 px-5 py-3 text-sm"
                  >
                    <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" />
                    <span className="font-bold text-white">
                      Pack Opened: <strong className="text-[var(--accent-primary)]">{formatMultiplier(revealedSumMult)}</strong>
                    </span>
                    <span className="font-black text-[var(--accent-gold)] tabular-nums">
                      +{formatCredits(round2(roundStake * revealedSumMult))}
                    </span>
                  </motion.div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Rarity Legend */}
        <div className="grid grid-cols-5 gap-1 text-center text-[9px] sm:gap-1.5 sm:text-[10px]">
          {RARITY_KEYS.map((rk) => (
            <div
              key={rk}
              className="rounded-xl border border-white/10 bg-black/35 px-1 py-1.5 sm:px-2"
            >
              <span className="block truncate font-extrabold uppercase" style={{ color: RARITY_META[rk].color }}>
                {RARITY_META[rk].label}
              </span>
              <span className="font-bold text-white tabular-nums">{RARITY_META[rk].mult.toFixed(2)}×</span>
            </div>
          ))}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Booster Edition + Rip / Reveal All CTA */}
      <div
        data-mobile-thumb-bar="packs-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {phase === 'fanning' ? (
          <button
            type="button"
            onClick={revealAll}
            className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
          >
            <Eye className="h-4 w-4 shrink-0" />
            <span>Reveal All ({cards.length - revealedCount})</span>
          </button>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {(Object.keys(PACK_CONFIG) as PackKind[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={isRoundBusy}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setKind(item)
                    setPhase('sealed')
                    setCards([])
                  }}
                  className={`min-h-[34px] rounded-xl border px-2 py-1 text-[11px] font-black capitalize transition active:scale-[0.97] disabled:opacity-45 ${
                    kind === item
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={isRoundBusy}
              onClick={() => handlePlay(dockStake)}
              className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {phase === 'tearing' ? 'Ripping Seal…' : `Rip ${kind} (${packSize}) · ${formatCredits(dockStake)}`}
              </span>
            </button>
          </>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="packs"
        gameTitle="Packs"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
