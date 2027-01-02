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
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, type OddsMode } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'tarot'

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
  radiant: boolean
  icon: LucideIcon
}

const ARCANA_DECK: readonly ArcanaCard[] = [
  { name: 'The Sun', numeral: 'XIX', epithet: 'Solar Crown', radiant: true, icon: Sun },
  { name: 'The World', numeral: 'XXI', epithet: 'Cosmic Seal', radiant: true, icon: Globe },
  { name: 'The Star', numeral: 'XVII', epithet: 'Celestial Guide', radiant: true, icon: Sparkles },
  { name: 'Wheel of Fortune', numeral: 'X', epithet: 'Turning Fate', radiant: true, icon: Compass },
  { name: 'The Moon', numeral: 'XVIII', epithet: 'Lunar Veil', radiant: false, icon: Moon },
  { name: 'The Magician', numeral: 'I', epithet: 'Aether Craft', radiant: false, icon: Wand2 },
  { name: 'The Empress', numeral: 'III', epithet: 'Gilded Bloom', radiant: false, icon: Crown },
  { name: 'The Tower', numeral: 'XVI', epithet: 'Sudden Spark', radiant: false, icon: Flame },
  { name: 'The Chariot', numeral: 'VII', epithet: 'Iron Vanguard', radiant: false, icon: Shield },
  { name: 'Justice', numeral: 'XI', epithet: 'True Measure', radiant: false, icon: Scale },
  { name: 'The Hermit', numeral: 'IX', epithet: 'Lantern Watch', radiant: false, icon: Eye },
  { name: 'Strength', numeral: 'VIII', epithet: 'Quiet Resolve', radiant: false, icon: Gem },
]

// Deterministic arcane shimmer particles
const ARCANE_PARTICLES = [
  { left: '9%', top: '18%', size: 4, delay: 0.1, duration: 3.4 },
  { left: '21%', top: '76%', size: 3, delay: 0.9, duration: 4.1 },
  { left: '33%', top: '14%', size: 5, delay: 1.5, duration: 3.8 },
  { left: '47%', top: '84%', size: 3, delay: 0.4, duration: 4.5 },
  { left: '63%', top: '16%', size: 4, delay: 1.2, duration: 3.6 },
  { left: '77%', top: '74%', size: 5, delay: 0.6, duration: 4.2 },
  { left: '89%', top: '24%', size: 3, delay: 1.8, duration: 3.9 },
  { left: '14%', top: '48%', size: 3, delay: 2.1, duration: 4.4 },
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
  const [roundActive, setRoundActive] = useState(false)
  const [roundId, setRoundId] = useState(0)
  const [message, setMessage] = useState('Choose a 3-card or 5-card cosmic spread and deal')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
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
        ? `${radiantHits} Radiant Arcana revealed · ${mult.toFixed(1)}× (${formatCredits(payout)} practice payout)`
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
    if (mult >= getBigWinThreshold('tarot')) {
      setBigWin({ amount: payout, multiplier: mult })
      playSound('bigwin')
    } else {
      playSound(mult > 0 ? 'win' : 'lose')
    }
  }

  const draw = (amount: number) => {
    if (roundActive) return
    if (!placeStake(amount, GAME)) return
    setBigWin(null)
    const nextCards = shuffle('tarot:draw', ARCANA_DECK).slice(0, count)
    settledRef.current = false
    setStake(amount)
    setCards(nextCards)
    setRevealed(Array.from({ length: count }, () => false))
    setRoundActive(true)
    setRoundId((v) => v + 1)
    setMessage('Tap individual cards to flip, or press Reveal All')
    playSound('deal')
  }

  const revealCard = (index: number) => {
    if (!roundActive || cards.length === 0 || revealed[index]) return
    const nextRevealed = revealed.map((flag, i) => (i === index ? true : flag))
    setRevealed(nextRevealed)
    const card = cards[index]
    playSound(card.radiant ? 'tick' : 'flip', { step: index + 1 })

    if (nextRevealed.every(Boolean)) {
      settleSpread(cards, stake, count)
    } else {
      const remaining = nextRevealed.filter((flag) => !flag).length
      setMessage(
        `${card.name} (${card.radiant ? 'Radiant!' : 'Mystic'}) · ${remaining} ${remaining === 1 ? 'card' : 'cards'} remaining`,
      )
    }
  }

  const revealAll = () => {
    if (!roundActive || cards.length === 0) return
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
      {/* Midnight-Indigo & Antique-Gold Cosmic Tarot Stage */}
      <div className="relative flex min-h-[500px] w-full flex-col items-center justify-between gap-5 overflow-hidden rounded-2xl border-2 border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_38%,#1e1b4b_0%,#0f1230_52%,#060818_100%)] p-5 shadow-[inset_0_0_60px_rgba(99,102,241,0.18),0_22px_54px_rgba(0,0,0,0.6)] sm:p-6">
        {/* Glowing Rotating Constellation Ring */}
        <motion.svg
          aria-hidden="true"
          viewBox="0 0 400 400"
          animate={{ rotate: 360 }}
          transition={{ duration: 64, repeat: Infinity, ease: 'linear' }}
          className="pointer-events-none absolute left-1/2 top-1/2 h-[390px] w-[390px] -translate-x-1/2 -translate-y-1/2 opacity-30"
        >
          <circle cx="200" cy="200" r="182" fill="none" stroke="#f59e0b" strokeWidth="1" strokeDasharray="4 8" />
          <circle cx="200" cy="200" r="154" fill="none" stroke="#818cf8" strokeWidth="1.2" strokeOpacity="0.6" />
          <circle cx="200" cy="200" r="118" fill="none" stroke="#fbbf24" strokeWidth="0.8" strokeDasharray="2 6" />
          <polygon
            points="200,24 238,162 376,200 238,238 200,376 162,238 24,200 162,162"
            fill="none"
            stroke="#fbbf24"
            strokeWidth="0.8"
            strokeOpacity="0.45"
          />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
            const rad = (deg * Math.PI) / 180
            return (
              <circle
                key={deg}
                cx={200 + Math.cos(rad) * 182}
                cy={200 + Math.sin(rad) * 182}
                r="3"
                fill="#fde68a"
              />
            )
          })}
        </motion.svg>

        {/* Arcane Shimmer Particles */}
        {ARCANE_PARTICLES.map((p, idx) => (
          <motion.span
            key={idx}
            aria-hidden="true"
            animate={{ opacity: [0.18, 0.9, 0.18], y: [0, -10, 0], scale: [0.85, 1.25, 0.85] }}
            transition={{ duration: p.duration, delay: p.delay, repeat: Infinity, ease: 'easeInOut' }}
            style={{ left: p.left, top: p.top, width: p.size, height: p.size }}
            className="pointer-events-none absolute rounded-full bg-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.9)]"
          />
        ))}

        {/* Header telemetry + Recent Outcomes Strip */}
        <div className="relative z-10 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-amber-400/35 bg-[#0c1029]/85 px-3.5 py-1 text-xs font-bold text-indigo-100">
              {message}
            </span>
            {cards.length > 0 && (
              <span className="rounded-full border border-amber-400/50 bg-amber-400/15 px-3 py-1 text-xs font-bold text-amber-300 tabular-nums">
                {revealedCount}/{count} · {radiantRevealed} Radiant
              </span>
            )}
            {roundActive && (
              <button
                type="button"
                onClick={revealAll}
                className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-300 px-3 py-1 text-xs font-black text-[#171204] shadow-[0_0_16px_rgba(251,191,36,0.45)] transition hover:brightness-110"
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
                  item.won
                    ? 'bg-amber-300 text-[#1a1102]'
                    : 'border border-indigo-400/30 bg-indigo-950/70 text-indigo-200/80'
                }`}
              >
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

        {/* 3-Card / 5-Card Cosmic Tarot Spread */}
        <div className="relative z-10 flex flex-wrap items-center justify-center gap-3.5 sm:gap-5">
          {displaySlots.map((card, index) => {
            const isFaceUp = Boolean(card && revealed[index])
            const Icon = card?.icon ?? Sparkles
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
                    ? `${card.name} (${card.radiant ? 'Radiant' : 'Mystic'})`
                    : `Reveal Tarot Card ${index + 1}`
                }
                className="group relative h-52 w-32 [perspective:1100px] disabled:cursor-default sm:h-56 sm:w-36"
              >
                {/* Rarity Aura Glow behind revealed cards */}
                {isFaceUp && card && (
                  <motion.div
                    aria-hidden="true"
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: [0.45, 0.85, 0.45], scale: [1, 1.07, 1] }}
                    transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                    className={`pointer-events-none absolute -inset-2 rounded-3xl blur-md ${
                      card.radiant
                        ? 'bg-gradient-to-b from-amber-300/60 via-yellow-500/40 to-orange-500/40'
                        : 'bg-gradient-to-b from-indigo-400/35 via-violet-500/25 to-indigo-900/20'
                    }`}
                  />
                )}

                <motion.div
                  className="relative h-full w-full [transform-style:preserve-3d]"
                  animate={{ rotateY: isFaceUp ? 0 : 180 }}
                  transition={turboMode ? { duration: 0.12 } : { type: 'spring', stiffness: 200, damping: 21 }}
                >
                  {/* Front face: Antique-Gold Foil Arcana Card */}
                  <div
                    className={`absolute inset-0 flex flex-col items-center justify-between overflow-hidden rounded-2xl border-2 p-3 text-center shadow-[0_16px_36px_rgba(0,0,0,0.65)] [backface-visibility:hidden] ${
                      card?.radiant
                        ? 'border-amber-300 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.38),rgba(42,26,10,0.97)_68%)] shadow-[0_0_32px_rgba(251,191,36,0.5)]'
                        : 'border-indigo-400/45 bg-[radial-gradient(circle_at_top,rgba(129,140,248,0.28),rgba(15,18,44,0.97)_70%)]'
                    }`}
                  >
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-1.5 rounded-xl border ${
                        card?.radiant ? 'border-amber-300/55' : 'border-indigo-300/20'
                      }`}
                    />
                    <span
                      className={`relative z-10 text-[10px] font-bold tracking-[0.28em] ${
                        card?.radiant ? 'text-amber-300' : 'text-indigo-300/75'
                      }`}
                    >
                      {card?.numeral ?? '—'}
                    </span>

                    <div
                      className={`relative z-10 flex h-14 w-14 items-center justify-center rounded-full border ${
                        card?.radiant
                          ? 'border-amber-300/80 bg-amber-400/20 text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.55)]'
                          : 'border-indigo-300/35 bg-indigo-500/15 text-indigo-100'
                      }`}
                    >
                      <Icon className="h-7 w-7" />
                    </div>

                    <div className="relative z-10">
                      <p
                        className={`text-xs font-extrabold tracking-wide ${
                          card?.radiant ? 'text-amber-200' : 'text-white'
                        }`}
                      >
                        {card?.name ?? 'Arcana'}
                      </p>
                      <p className="mt-0.5 text-[10px] text-indigo-200/75">{card?.epithet ?? ''}</p>
                    </div>

                    <span
                      className={`relative z-10 rounded-full px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.18em] ${
                        card?.radiant
                          ? 'bg-gradient-to-r from-amber-300 to-yellow-400 text-[#1a1102]'
                          : 'border border-indigo-300/30 bg-indigo-950/70 text-indigo-200'
                      }`}
                    >
                      {card?.radiant ? 'Radiant' : 'Mystic'}
                    </span>
                  </div>

                  {/* Back face: Ornate Cosmic Tarot Back */}
                  <div className="absolute inset-0 overflow-hidden rounded-2xl border-2 border-amber-400/75 bg-[#1b1235] shadow-[0_16px_34px_rgba(0,0,0,0.55)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
                    <img
                      src="/assets/games/cards/card-back-lux.webp"
                      alt="Tarot card back"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      draggable={false}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#09081b]/85 via-transparent to-[#09081b]/30" />
                    <div className="absolute inset-x-2 bottom-2.5 flex justify-center">
                      <span className="rounded-full border border-amber-400/60 bg-[#0c0d24]/90 px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em] text-amber-300">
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
                { hits: 3, label: '3+ Radiant', mult: `${payoutMultiplier(3, 5, oddsMode).toFixed(1)}× – ${payoutMultiplier(4, 5, oddsMode).toFixed(1)}×`, match: radiantRevealed >= 3 },
              ]
          ).map((tier) => (
            <div
              key={tier.hits}
              className={`rounded-xl border p-2.5 transition ${
                tier.match
                  ? 'border-amber-300 bg-amber-400/22 shadow-[0_0_20px_rgba(251,191,36,0.35)]'
                  : 'border-amber-400/20 bg-[#0c1029]/75'
              }`}
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-indigo-200/75">
                {tier.label}
              </span>
              <strong className="mt-0.5 block text-sm font-black text-amber-300">{tier.mult}</strong>
            </div>
          ))}
        </div>
      </div>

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
