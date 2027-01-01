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
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'tarot'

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

function payoutMultiplier(radiantCount: number, spread: 3 | 5): number {
  if (spread === 3) {
    if (radiantCount >= 3) return 8
    if (radiantCount === 2) return 4
    if (radiantCount === 1) return 2
    return 0
  }
  if (radiantCount >= 4) return 10
  if (radiantCount === 3) return 5
  if (radiantCount === 2) return 3
  if (radiantCount === 1) return 1.4
  return 0
}

export function TarotGame() {
  const [count, setCount] = useState<3 | 5>(3)
  const [cards, setCards] = useState<ArcanaCard[]>([])
  const [revealed, setRevealed] = useState<boolean[]>([])
  const [stake, setStake] = useState(0)
  const [roundActive, setRoundActive] = useState(false)
  const [roundId, setRoundId] = useState(0)
  const [message, setMessage] = useState('Choose a 3-card or 5-card spread and place a practice stake')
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

  const settleSpread = (spreadCards: ArcanaCard[], currentStake: number, spreadSize: 3 | 5) => {
    if (settledRef.current) return
    settledRef.current = true
    setRoundActive(false)
    const radiantHits = spreadCards.filter((card) => card.radiant).length
    const mult = payoutMultiplier(radiantHits, spreadSize)
    const payout = round2(currentStake * mult)
    if (payout > 0) {
      creditReturn(payout, GAME, { radiantHits, spread: spreadSize, multiplier: mult })
    }
    setMessage(
      mult > 0
        ? `${radiantHits} Radiant Arcana revealed · ${mult.toFixed(1)}x (${formatCredits(payout)} practice payout)`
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
    if (mult >= 5) {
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
    setMessage('Tap individual cards to reveal, or press Reveal All')
    playSound('deal')
  }

  const revealCard = (index: number) => {
    if (!roundActive || cards.length === 0 || revealed[index]) return
    const nextRevealed = revealed.map((flag, i) => (i === index ? true : flag))
    setRevealed(nextRevealed)
    const card = cards[index]
    playSound(card.radiant ? 'tick' : 'flip')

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
      ? Math.max(payoutMultiplier(radiantRevealed, count), count === 3 ? 2 : 1.4)
      : count === 3
        ? 2
        : 3

  const displaySlots: Array<ArcanaCard | null> =
    cards.length > 0 ? cards : Array.from({ length: count }, () => null)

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
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
            Spread Size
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
                    ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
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
      <div className="relative flex min-h-[460px] w-full flex-col items-center justify-between gap-5 overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_50%_30%,var(--bg-surface)_0%,var(--bg-canvas)_74%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] sm:p-6">
        {/* Header telemetry + Recent Outcomes Strip */}
        <div className="relative z-10 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/90 px-3.5 py-1 text-xs font-bold text-[var(--text-secondary)]">
              {message}
            </span>
            {cards.length > 0 && (
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/90 px-3 py-1 text-xs font-bold text-[var(--accent-gold)] tabular-nums">
                {revealedCount}/{count} · {radiantRevealed} Radiant
              </span>
            )}
            {roundActive && (
              <button
                type="button"
                onClick={revealAll}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-gold)] px-3 py-1 text-xs font-black text-[#171204] transition hover:brightness-110"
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
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

          {/* Card Spread */}
          <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4">
            {displaySlots.map((card, index) => {
              const isFaceUp = Boolean(card && revealed[index])
              const Icon = card?.icon ?? Sparkles
              return (
                <motion.button
                  key={`${roundId}-${index}`}
                  type="button"
                  disabled={!roundActive || isFaceUp}
                  onClick={() => revealCard(index)}
                  initial={turboMode ? { opacity: 0, scale: 0.96 } : { opacity: 0, y: 14, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={
                    turboMode
                      ? { duration: 0.1 }
                      : { delay: index * 0.06, type: 'spring', stiffness: 260, damping: 22 }
                  }
                  whileHover={roundActive && !isFaceUp ? { y: -8, scale: 1.03 } : undefined}
                  aria-label={isFaceUp && card ? `${card.name} (${card.radiant ? 'Radiant' : 'Mystic'})` : `Reveal Tarot Card ${index + 1}`}
                  className="group relative h-48 w-32 [perspective:1000px] disabled:cursor-default sm:h-52 sm:w-36"
                >
                  <motion.div
                    className="relative h-full w-full [transform-style:preserve-3d]"
                    animate={{ rotateY: isFaceUp ? 0 : 180 }}
                    transition={turboMode ? { duration: 0.12 } : { type: 'spring', stiffness: 210, damping: 22 }}
                  >
                    {/* Front face: Gold-foil Arcana card */}
                    <div
                      className={`absolute inset-0 flex flex-col items-center justify-between overflow-hidden rounded-2xl border-2 p-3 text-center shadow-[0_14px_34px_rgba(0,0,0,0.55)] [backface-visibility:hidden] ${
                        card?.radiant
                          ? 'border-[var(--accent-gold)] bg-[radial-gradient(circle_at_top,rgba(255,206,0,0.32),rgba(42,27,12,0.96)_68%)] shadow-[0_0_28px_rgba(255,206,0,0.42)]'
                          : 'border-[var(--border)] bg-[radial-gradient(circle_at_top,rgba(99,102,241,0.22),rgba(15,20,34,0.96)_70%)]'
                      }`}
                    >
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-1.5 rounded-xl border ${
                          card?.radiant ? 'border-[var(--accent-gold)]/45' : 'border-white/10'
                        }`}
                      />
                      <span
                        className={`relative z-10 text-[10px] font-bold tracking-[0.26em] ${
                          card?.radiant ? 'text-[var(--accent-gold)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {card?.numeral ?? '—'}
                      </span>

                      <div
                        className={`relative z-10 flex h-14 w-14 items-center justify-center rounded-full border ${
                          card?.radiant
                            ? 'border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/20 text-[var(--accent-gold)] shadow-[0_0_20px_rgba(255,206,0,0.45)]'
                            : 'border-[var(--border)] bg-white/5 text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="h-7 w-7" />
                      </div>

                      <div className="relative z-10">
                        <p
                          className={`text-xs font-extrabold tracking-wide ${
                            card?.radiant ? 'text-[var(--accent-gold)]' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {card?.name ?? 'Arcana'}
                        </p>
                        <p className="mt-0.5 text-[10px] text-[var(--text-secondary)]">{card?.epithet ?? ''}</p>
                      </div>

                      <span
                        className={`relative z-10 rounded-full px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.18em] ${
                          card?.radiant
                            ? 'bg-[var(--accent-gold)] text-[var(--bg-canvas)]'
                            : 'border border-white/15 bg-black/35 text-[var(--text-secondary)]'
                        }`}
                      >
                        {card?.radiant ? 'Radiant' : 'Mystic'}
                      </span>
                    </div>

                    {/* Back face: Ornate luxury card back */}
                    <div className="absolute inset-0 overflow-hidden rounded-2xl border-2 border-[var(--accent-gold)]/70 bg-[#2a1324] shadow-[0_14px_30px_rgba(0,0,0,0.5)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
                      <img
                        src="/assets/games/cards/card-back-lux.webp"
                        alt="Tarot card back"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        draggable={false}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />
                      <div className="absolute inset-x-2 bottom-2.5 flex justify-center">
                        <span className="rounded-full border border-[var(--accent-gold)]/50 bg-[var(--bg-canvas)]/85 px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em] text-[var(--accent-gold)]">
                          {roundActive ? 'Tap to Flip' : `Card ${index + 1}`}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                </motion.button>
              )
            })}
          </div>

          {/* Paytable Strip */}
          <div className="grid w-full max-w-2xl grid-cols-3 gap-2.5 text-center text-xs">
            {count === 3 ? (
              <>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">1 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-[var(--accent-gold)]">2.0x</strong>
                </div>
                <div className="rounded-xl border border-[var(--accent-gold)]/25 bg-[var(--accent-gold)]/10 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">2 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-[var(--accent-gold)]">4.0x</strong>
                </div>
                <div className="rounded-xl border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/15 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-primary)]">3 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-[var(--accent-gold)]">8.0x</strong>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">1 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-[var(--accent-gold)]">1.4x</strong>
                </div>
                <div className="rounded-xl border border-[var(--accent-gold)]/25 bg-[var(--accent-gold)]/10 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">2 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-[var(--accent-gold)]">3.0x</strong>
                </div>
                <div className="rounded-xl border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/15 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-[var(--text-primary)]">3+ Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-[var(--accent-gold)]">5.0x – 10x</strong>
                </div>
              </>
            )}
          </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
