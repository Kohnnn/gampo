import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Compass,
  Crown,
  Eye,
  Flame,
  Gem,
  Globe,
  Moon,
  Scale,
  Shield,
  Sparkles,
  Sun,
  Wand2,
  type LucideIcon,
} from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, type OddsMode } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'tarot'
const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-tarot') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

interface ArcanaCard {
  name: string
  numeral: string
  epithet: string
  tier: 'mythic' | 'radiant' | 'mystic'
  radiant: boolean
  icon: LucideIcon
}

const ARCANA_DECK: readonly ArcanaCard[] = [
  { name: 'The Sun', numeral: 'XIX', epithet: 'Solar Crown', tier: 'mythic', radiant: true, icon: Sun },
  { name: 'The World', numeral: 'XXI', epithet: 'Cosmic Seal', tier: 'mythic', radiant: true, icon: Globe },
  { name: 'The Star', numeral: 'XVII', epithet: 'Celestial Guide', tier: 'radiant', radiant: true, icon: Sparkles },
  { name: 'Wheel of Fortune', numeral: 'X', epithet: 'Turning Fate', tier: 'radiant', radiant: true, icon: Compass },
  { name: 'The Moon', numeral: 'XVIII', epithet: 'Lunar Veil', tier: 'mystic', radiant: false, icon: Moon },
  { name: 'The Magician', numeral: 'I', epithet: 'Aether Craft', tier: 'mystic', radiant: false, icon: Wand2 },
  { name: 'The Empress', numeral: 'III', epithet: 'Gilded Bloom', tier: 'mystic', radiant: false, icon: Crown },
  { name: 'The Tower', numeral: 'XVI', epithet: 'Sudden Spark', tier: 'mystic', radiant: false, icon: Flame },
  { name: 'The Chariot', numeral: 'VII', epithet: 'Iron Vanguard', tier: 'mystic', radiant: false, icon: Shield },
  { name: 'Justice', numeral: 'XI', epithet: 'True Measure', tier: 'mystic', radiant: false, icon: Scale },
  { name: 'The Hermit', numeral: 'IX', epithet: 'Lantern Watch', tier: 'mystic', radiant: false, icon: Eye },
  { name: 'Strength', numeral: 'VIII', epithet: 'Quiet Resolve', tier: 'mystic', radiant: false, icon: Gem },
]

// Deterministic arcane shimmer particles
const ARCANE_PARTICLES = [
  { left: '8%', top: '18%', size: 4, delay: 0.1, duration: 3.4 },
  { left: '20%', top: '76%', size: 3, delay: 0.9, duration: 4.1 },
  { left: '33%', top: '14%', size: 5, delay: 1.5, duration: 3.8 },
  { left: '47%', top: '84%', size: 3, delay: 0.4, duration: 4.5 },
  { left: '63%', top: '16%', size: 4, delay: 1.2, duration: 3.6 },
  { left: '78%', top: '74%', size: 5, delay: 0.6, duration: 4.2 },
  { left: '89%', top: '24%', size: 3, delay: 1.8, duration: 3.9 },
  { left: '13%', top: '48%', size: 3, delay: 2.1, duration: 4.4 },
  { left: '86%', top: '52%', size: 4, delay: 1.1, duration: 3.7 },
] as const

function payoutMultiplier(radiantCount: number, spread: 3 | 5, oddsMode: OddsMode = 'strict'): number {
  let base = 0
  if (spread === 3) {
    if (radiantCount >= 3) base = 8
    else if (radiantCount === 2) base = 4
    else if (radiantCount === 1) base = 2
  } else {
    if (radiantCount >= 4) base = 10
    else if (radiantCount === 3) base = 5
    else if (radiantCount === 2) base = 3
    else if (radiantCount === 1) base = 1.4
  }
  return base > 0 ? oddsPayoutMultiplier(base, 0.965, oddsMode) : 0
}

export function TarotGame() {
  const [count, setCount] = useState<3 | 5>(3)
  const [cards, setCards] = useState<ArcanaCard[]>([])
  const [revealed, setRevealed] = useState<boolean[]>([])
  const [stake, setStake] = useState(0)
  const [dockStake, setDockStake] = useState(10)
  const [roundActive, setRoundActive] = useState(false)
  const [roundId, setRoundId] = useState(0)
  const [message, setMessage] = useState('Choose a 3-card or 5-card cosmic spread and deal')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])
  const settledRef = useRef(true)

  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)

  const settleSpread = (spreadCards: ArcanaCard[], currentStake: number, spreadSize: 3 | 5) => {
    if (settledRef.current) return
    settledRef.current = true
    setRoundActive(false)
    const radiantHits = spreadCards.filter((card) => card.radiant).length
    const mult = payoutMultiplier(radiantHits, spreadSize, oddsMode)
    const payout = round2(currentStake * mult)
    if (payout > 0) {
      creditReturn(payout, GAME, { radiantHits, spread: spreadSize, multiplier: mult })
    }
    setMessage(
      mult > 0
        ? `${radiantHits} Radiant Arcana revealed · ${mult.toFixed(1)}× (${formatCredits(payout)} GC payout)`
        : 'No Radiant Arcana in this spread · draw again',
    )
    setResults((items) =>
      [
        {
          id: `tarot-${Date.now()}-${roundId}`,
          game: GAME,
          stake: currentStake,
          payout,
          net: round2(payout - currentStake),
          multiplier: mult,
          won: mult > 0,
          createdAt: Date.now(),
          meta: { radiantHits, spread: spreadSize },
        },
        ...items,
      ].slice(0, 8),
    )
    if (mult >= 10) {
      setCutIn({
        id: `tarot-cutin-${Date.now()}-${roundId}`,
        title: `${mult.toFixed(1)}× MYTHIC ARCANA!`,
        subtitle: `${radiantHits} Radiant Seals · +${formatCredits(payout)}`,
        badge: 'CELESTIAL PULL',
        mascotSrc: VAULT_CUTIN_MASCOT,
        accentHex: '#fbbf24',
        secondaryHex: '#4338ca',
        durationMs: 920,
      })
    }
    if (mult >= getBigWinThreshold('tarot')) {
      setBigWin({ amount: payout, multiplier: mult })
      playSound('bigwin')
      triggerHaptic('bigWin')
    } else {
      playSound(mult > 0 ? 'win' : 'lose')
      triggerHaptic(mult > 0 ? 'win' : 'tap')
    }
  }

  const draw = (amount: number) => {
    if (roundActive) return
    if (!placeStake(amount, GAME)) return
    setBigWin(null)
    const nextCards = shuffle('tarot:draw', ARCANA_DECK).slice(0, count)
    settledRef.current = false
    setStake(amount)
    setDockStake(amount)
    setCards(nextCards)
    setRevealed(Array.from({ length: count }, () => false))
    setRoundActive(true)
    setRoundId((v) => v + 1)
    setMessage('Tap individual cards to flip, or press Reveal All')
    playSound('deal')
    triggerHaptic('spinKick')
  }

  const revealCard = (index: number) => {
    if (!roundActive || cards.length === 0 || revealed[index]) return
    const nextRevealed = revealed.map((flag, i) => (i === index ? true : flag))
    setRevealed(nextRevealed)
    const card = cards[index]
    playSound(card.radiant ? 'tick' : 'flip', { step: index + 1 })
    triggerHaptic('tap')

    if (nextRevealed.every(Boolean)) {
      settleSpread(cards, stake, count)
    } else {
      const remaining = nextRevealed.filter((flag) => !flag).length
      setMessage(
        `${card.name} (${card.tier === 'mythic' ? 'Mythic Radiant!' : card.radiant ? 'Radiant!' : 'Mystic'}) · ${remaining} ${remaining === 1 ? 'card' : 'cards'} remaining`,
      )
    }
  }

  const revealAll = () => {
    if (!roundActive || cards.length === 0) return
    triggerHaptic('tap')
    setRevealed(cards.map(() => true))
    settleSpread(cards, stake, count)
  }

  const revealedCount = revealed.filter(Boolean).length
  const radiantRevealed = cards.reduce(
    (sum, card, index) => sum + (revealed[index] && card.radiant ? 1 : 0),
    0,
  )

  const expectedMult =
    radiantRevealed > 0
      ? Math.max(payoutMultiplier(radiantRevealed, count, oddsMode), payoutMultiplier(1, count, oddsMode))
      : payoutMultiplier(count === 3 ? 1 : 2, count, oddsMode)

  const displaySlots: Array<ArcanaCard | null> =
    cards.length > 0 ? cards : Array.from({ length: count }, () => null)

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (roundActive && cards.length > 0) {
      revealAll()
      return
    }
    if (!roundActive) {
      draw(readDockStake(stake))
    }
  }, true)

  return (
    <GameWorkspace
      game={GAME}
      onPlay={draw}
      activeRound={roundActive}
      results={results}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
      stake={dockStake}
      onStakeChange={setDockStake}
      betDockChildren={
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-300/75">
            Cosmic Spread Size
          </p>
          <div className="grid grid-cols-2 gap-2">
            {([3, 5] as const).map((size) => (
              <button
                key={size}
                type="button"
                disabled={roundActive}
                onClick={() => {
                  setCount(size)
                  setCards([])
                  setRevealed([])
                }}
                className={`rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-50 ${
                  count === size
                    ? 'border-amber-400/75 bg-amber-400/20 text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.22)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                {size}-Card Spread
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Mystic Velvet Arcana Reading Table */}
      <div className="relative flex min-h-[520px] w-full flex-col items-center justify-between gap-5 overflow-x-clip overflow-y-hidden rounded-2xl border-2 border-amber-400/45 bg-[radial-gradient(ellipse_at_50%_36%,#2e104d_0%,#170d33_46%,#0a071b_84%,#05040f_100%)] p-4 shadow-[inset_0_0_90px_rgba(168,85,247,0.18),inset_0_1px_0_rgba(253,230,138,0.35),0_24px_60px_rgba(0,0,0,0.68)] sm:p-6">
        {/* Velvet Gold Filigree Table Trim Border */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2.5 rounded-xl border border-amber-300/25 shadow-[inset_0_0_28px_rgba(251,191,36,0.08)]"
        />

        {/* Zero-SVG Luminous Gold-Foil Celestial Halo Backdrop */}
        <motion.div
          aria-hidden="true"
          animate={{ rotate: 360 }}
          transition={{ duration: 76, repeat: Infinity, ease: 'linear' }}
          className="pointer-events-none absolute left-1/2 top-1/2 flex h-[min(420px,86vw)] w-[min(420px,86vw)] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full opacity-40"
          style={{
            background:
              'radial-gradient(circle, rgba(253,230,138,0.18) 0%, rgba(168,85,247,0.12) 48%, transparent 72%)',
          }}
        >
          <span className="absolute inset-2 rounded-full border border-dashed border-amber-400/55" />
          <span className="absolute inset-8 rounded-full border border-purple-400/45" />
          <span className="absolute inset-16 rounded-full border border-dashed border-amber-300/45" />
          <span
            className="absolute inset-10 rounded-full opacity-60"
            style={{
              background:
                'conic-gradient(from 0deg, transparent 0deg, rgba(251,191,36,0.22) 12deg, transparent 28deg, transparent 90deg, rgba(192,132,252,0.22) 102deg, transparent 118deg, transparent 180deg, rgba(251,191,36,0.22) 192deg, transparent 208deg, transparent 270deg, rgba(192,132,252,0.22) 282deg, transparent 298deg)',
            }}
          />
        </motion.div>

        {/* Arcane Shimmer Particles */}
        {ARCANE_PARTICLES.map((p, idx) => (
          <motion.span
            key={idx}
            aria-hidden="true"
            animate={{ opacity: [0.18, 0.92, 0.18], y: [0, -10, 0], scale: [0.85, 1.25, 0.85] }}
            transition={{ duration: p.duration, delay: p.delay, repeat: Infinity, ease: 'easeInOut' }}
            style={{ left: p.left, top: p.top, width: p.size, height: p.size }}
            className="pointer-events-none absolute rounded-full bg-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.9)]"
          />
        ))}

        {/* Studio Table Crest + Telemetry + Recent Outcomes Strip */}
        <div className="relative z-10 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-gradient-to-r from-amber-500/20 via-purple-900/70 to-amber-500/20 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.2)]">
              <Sparkles className="h-3 w-3 text-amber-300" />
              Velvet Arcana
            </span>
            <span className="rounded-full border border-amber-400/35 bg-[#120b29]/85 px-3.5 py-1 text-xs font-bold text-indigo-100">
              {message}
            </span>
            {cards.length > 0 && (
              <span className="rounded-full border border-amber-400/55 bg-amber-400/18 px-3 py-1 text-xs font-black text-amber-300 tabular-nums">
                {revealedCount}/{count} · {radiantRevealed} Radiant
              </span>
            )}
            {roundActive && (
              <button
                type="button"
                onClick={revealAll}
                className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-300 px-3 py-1 text-xs font-black text-[#171204] shadow-[0_0_18px_rgba(251,191,36,0.5)] transition hover:brightness-110"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Reveal All
              </button>
            )}
          </div>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.multiplier >= 10
                    ? 'border border-amber-200 bg-gradient-to-r from-amber-300 to-yellow-400 text-[#1a1102] shadow-[0_0_12px_rgba(251,191,36,0.6)]'
                    : item.won
                      ? 'bg-amber-300 text-[#1a1102]'
                      : 'border border-purple-400/30 bg-purple-950/70 text-purple-200/80'
                }`}
              >
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

        {/* 3-Card / 5-Card Gold-Filigree Major Arcana Spread */}
        <div className="card-3d-stage relative z-10 flex flex-wrap items-center justify-center gap-3.5 sm:gap-5">
          {displaySlots.map((card, index) => {
            const isFaceUp = Boolean(card && revealed[index])
            const Icon = card?.icon ?? Sparkles
            const isMythic = card?.tier === 'mythic'
            const isRadiant = Boolean(card?.radiant)

            return (
              <motion.button
                key={`${roundId}-${index}`}
                type="button"
                disabled={!roundActive || isFaceUp}
                onClick={() => revealCard(index)}
                initial={turboMode ? { opacity: 0, scale: 0.96 } : { opacity: 0, y: 16, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={
                  turboMode
                    ? { duration: 0.1 }
                    : { delay: index * 0.06, type: 'spring', stiffness: 260, damping: 22 }
                }
                whileHover={roundActive && !isFaceUp ? { y: -10, scale: 1.04 } : undefined}
                aria-label={
                  isFaceUp && card
                    ? `${card.name} (${isMythic ? 'Mythic Radiant' : isRadiant ? 'Radiant' : 'Mystic'})`
                    : `Reveal Tarot Card ${index + 1}`
                }
                className="gampo-card-flip group relative h-52 w-32 [perspective:1200px] disabled:cursor-default sm:h-56 sm:w-36"
              >
                {/* Glowing Tier Aura Halo behind revealed Major Arcana cards */}
                {isFaceUp && card && (
                  <motion.div
                    aria-hidden="true"
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: [0.5, 0.92, 0.5], scale: [1, 1.09, 1] }}
                    transition={{ duration: isMythic ? 1.8 : 2.3, repeat: Infinity, ease: 'easeInOut' }}
                    className={`pointer-events-none absolute -inset-2.5 rounded-3xl blur-md ${
                      isMythic
                        ? 'bg-gradient-to-b from-yellow-200/80 via-amber-400/65 to-orange-500/55'
                        : isRadiant
                          ? 'bg-gradient-to-b from-amber-300/65 via-yellow-500/45 to-amber-600/35'
                          : 'bg-gradient-to-b from-violet-400/40 via-indigo-500/30 to-purple-950/20'
                    }`}
                  />
                )}

                <motion.div
                  className={`gampo-card-flip relative h-full w-full [transform-style:preserve-3d] ${
                    isFaceUp && isRadiant ? 'card-3d-win-glow rounded-2xl' : ''
                  }`}
                  animate={{ rotateY: isFaceUp ? 0 : 180 }}
                  transition={turboMode ? { duration: 0.14 } : { type: 'spring', stiffness: 210, damping: 20 }}
                >
                  {/* Front face: Gold-Foil Mystical Major Arcana Card (Zero-SVG) */}
                  <div
                    className={`absolute inset-0 flex flex-col items-center justify-between overflow-hidden rounded-2xl border-2 p-3 text-center shadow-[0_18px_40px_rgba(0,0,0,0.7)] [backface-visibility:hidden] ${
                      isMythic
                        ? 'border-yellow-200 bg-[radial-gradient(circle_at_top,rgba(253,224,71,0.46),rgba(54,28,8,0.97)_68%)] shadow-[0_0_38px_rgba(251,191,36,0.7)]'
                        : isRadiant
                          ? 'border-amber-300 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.38),rgba(42,24,12,0.97)_68%)] shadow-[0_0_30px_rgba(251,191,36,0.52)]'
                          : 'border-violet-400/55 bg-[radial-gradient(circle_at_top,rgba(167,139,250,0.28),rgba(19,14,44,0.97)_70%)]'
                    }`}
                  >
                    {/* Gold-Foil Double Hairline Mystical Frame & Corner Diamonds */}
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-1.5 rounded-[11px] border ${
                        isMythic
                          ? 'border-yellow-200/80 shadow-[inset_0_0_16px_rgba(253,224,71,0.25)]'
                          : isRadiant
                            ? 'border-amber-300/65'
                            : 'border-violet-300/35'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute left-2.5 top-2.5 h-1.5 w-1.5 rotate-45 ${
                        isRadiant ? 'bg-yellow-200 shadow-[0_0_6px_#fde047]' : 'bg-violet-300/70'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute right-2.5 top-2.5 h-1.5 w-1.5 rotate-45 ${
                        isRadiant ? 'bg-yellow-200 shadow-[0_0_6px_#fde047]' : 'bg-violet-300/70'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute bottom-2.5 left-2.5 h-1.5 w-1.5 rotate-45 ${
                        isRadiant ? 'bg-yellow-200 shadow-[0_0_6px_#fde047]' : 'bg-violet-300/70'
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute bottom-2.5 right-2.5 h-1.5 w-1.5 rotate-45 ${
                        isRadiant ? 'bg-yellow-200 shadow-[0_0_6px_#fde047]' : 'bg-violet-300/70'
                      }`}
                    />

                    {/* Radiant Diagonal Aura Sweep on Card Flip */}
                    {isFaceUp && (
                      <motion.span
                        key={`tarot-sweep-${roundId}-${index}`}
                        aria-hidden="true"
                        initial={{ x: '-145%', opacity: 0.9 }}
                        animate={{ x: '175%', opacity: 0 }}
                        transition={{ duration: isRadiant ? 0.9 : 0.65, ease: 'easeOut' }}
                        className={`pointer-events-none absolute inset-y-0 w-12 -skew-x-24 bg-gradient-to-r from-transparent ${
                          isMythic
                            ? 'via-yellow-100/75'
                            : isRadiant
                              ? 'via-amber-200/65'
                              : 'via-violet-200/35'
                        } to-transparent`}
                      />
                    )}

                    <span
                      className={`relative z-10 text-[10px] font-black tracking-[0.28em] ${
                        isRadiant ? 'text-amber-200' : 'text-violet-200/80'
                      }`}
                    >
                      {card?.numeral ?? '—'}
                    </span>

                    <div
                      className={`relative z-10 flex h-14 w-14 items-center justify-center rounded-full border-2 ${
                        isMythic
                          ? 'border-yellow-200 bg-amber-300/25 text-yellow-100 shadow-[0_0_28px_rgba(253,224,71,0.72)]'
                          : isRadiant
                            ? 'border-amber-300/85 bg-amber-400/20 text-amber-200 shadow-[0_0_22px_rgba(251,191,36,0.52)]'
                            : 'border-violet-300/40 bg-violet-500/15 text-violet-100'
                      }`}
                    >
                      <Icon className="h-7 w-7" />
                    </div>

                    <div className="relative z-10">
                      <p
                        className={`text-xs font-extrabold tracking-wide ${
                          isRadiant ? 'text-amber-100' : 'text-white'
                        }`}
                      >
                        {card?.name ?? 'Arcana'}
                      </p>
                      <p className="mt-0.5 text-[10px] text-purple-200/75">{card?.epithet ?? ''}</p>
                    </div>

                    <span
                      className={`relative z-10 rounded-full px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.18em] ${
                        isMythic
                          ? 'bg-gradient-to-r from-yellow-200 via-amber-300 to-yellow-400 text-[#1a1102] shadow-[0_0_12px_rgba(253,224,71,0.65)]'
                          : isRadiant
                            ? 'bg-gradient-to-r from-amber-300 to-yellow-400 text-[#1a1102]'
                            : 'border border-violet-300/35 bg-violet-950/75 text-violet-200'
                      }`}
                    >
                      {isMythic ? 'Mythic' : isRadiant ? 'Radiant' : 'Mystic'}
                    </span>
                  </div>

                  {/* Back face: Ornate Gold-Filigree Velvet Tarot Back */}
                  <div className="absolute inset-0 overflow-hidden rounded-2xl border-2 border-amber-400/80 bg-[#1b1034] shadow-[0_16px_34px_rgba(0,0,0,0.6)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
                    <img
                      src="/assets/games/cards/card-back-lux.webp"
                      alt="Tarot card back"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      draggable={false}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#09061b]/88 via-transparent to-[#09061b]/35" />
                    <div className="absolute inset-x-2 bottom-2.5 flex justify-center">
                      <span className="rounded-full border border-amber-300/70 bg-[#110a28]/92 px-2.5 py-0.5 text-[9px] font-black uppercase tracking-[0.18em] text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.28)]">
                        {roundActive ? 'Tap to Flip' : `Arcana ${index + 1}`}
                      </span>
                    </div>
                  </div>
                </motion.div>
              </motion.button>
            )
          })}
        </div>

        {/* Dynamic Radiant Rarity Paytable Strip */}
        <div className="relative z-10 grid w-full max-w-2xl grid-cols-3 gap-2.5 text-center text-xs">
          {(count === 3
            ? [
                { hits: 1, label: '1 Radiant', mult: `${payoutMultiplier(1, 3, oddsMode).toFixed(2)}×`, match: radiantRevealed === 1 },
                { hits: 2, label: '2 Radiant', mult: `${payoutMultiplier(2, 3, oddsMode).toFixed(2)}×`, match: radiantRevealed === 2 },
                { hits: 3, label: '3 Radiant', mult: `${payoutMultiplier(3, 3, oddsMode).toFixed(2)}×`, match: radiantRevealed >= 3 },
              ]
            : [
                { hits: 1, label: '1 Radiant', mult: `${payoutMultiplier(1, 5, oddsMode).toFixed(2)}×`, match: radiantRevealed === 1 },
                { hits: 2, label: '2 Radiant', mult: `${payoutMultiplier(2, 5, oddsMode).toFixed(2)}×`, match: radiantRevealed === 2 },
                { hits: 3, label: '3–4+ Radiant', mult: `${payoutMultiplier(3, 5, oddsMode).toFixed(1)}× – ${payoutMultiplier(4, 5, oddsMode).toFixed(1)}×`, match: radiantRevealed >= 3 },
              ]
          ).map((tier) => (
            <div
              key={tier.hits}
              className={`rounded-xl border p-2.5 transition ${
                tier.match
                  ? 'border-amber-300 bg-amber-400/24 shadow-[0_0_24px_rgba(251,191,36,0.42)]'
                  : 'border-amber-400/25 bg-[#120b29]/80'
              }`}
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-purple-200/80">
                {tier.label}
              </span>
              <strong className="mt-0.5 block text-sm font-black text-amber-300">{tier.mult}</strong>
            </div>
          ))}
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): 3/5 Spread Toggle + Deal / Reveal All CTA */}
      <div
        data-mobile-thumb-bar="tarot-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {roundActive ? (
          <button
            type="button"
            onClick={revealAll}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-300/80 bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-300 px-4 py-2 text-xs font-black uppercase tracking-wider text-[#171204] shadow-[0_0_20px_rgba(251,191,36,0.45)] active:scale-[0.98]"
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span>Reveal All ({count - revealedCount} left)</span>
          </button>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-1">
              {([3, 5] as const).map((size) => (
                <button
                  key={`mobile-spread-${size}`}
                  type="button"
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setCount(size)
                    setCards([])
                    setRevealed([])
                  }}
                  className={`min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-black transition active:scale-[0.97] ${
                    count === size
                      ? 'border-amber-400/75 bg-amber-400/20 text-amber-300'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  {size}C
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => draw(readDockStake(dockStake))}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate">
                Deal {count} Cards · {formatCredits(dockStake)}
              </span>
            </button>
          </>
        )}
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="tarot"
        gameTitle="Tarot"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
