import { useRef, useState } from 'react'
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
import { GameWorkspace } from '../../ui'
import { PixiTableStage } from '../../engines/table'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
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
  const [message, setMessage] = useState('Choose a 3-card or 5-card spread and place a practice bet')
  const [results, setResults] = useState<BetResult[]>([])
  const settledRef = useRef(true)

  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const settleSpread = (spreadCards: ArcanaCard[], currentStake: number, spreadSize: 3 | 5) => {
    if (settledRef.current) return
    settledRef.current = true
    setRoundActive(false)
    const radiantHits = spreadCards.filter((card) => card.radiant).length
    const mult = payoutMultiplier(radiantHits, spreadSize)
    const payout = Math.round((currentStake * mult + Number.EPSILON) * 100) / 100
    if (payout > 0) {
      creditReturn(payout, GAME, { radiantHits, spread: spreadSize, multiplier: mult })
    }
    setMessage(
      mult > 0
        ? `${radiantHits} Radiant Arcana revealed · ${mult.toFixed(1)}x (${payout.toFixed(2)} cr)`
        : 'No Radiant Arcana in this spread · draw again',
    )
    setResults((items) =>
      [
        {
          id: `tarot-${Date.now()}-${roundId}`,
          game: GAME,
          stake: currentStake,
          payout,
          net: payout - currentStake,
          multiplier: mult,
          won: mult > 0,
          createdAt: Date.now(),
          meta: { radiantHits, spread: spreadSize },
        },
        ...items,
      ].slice(0, 8),
    )
    playSound(mult > 0 ? 'win' : 'lose')
  }

  const draw = (amount: number) => {
    if (roundActive) return
    if (!placeStake(amount, GAME)) return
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

  const displaySlots: Array<ArcanaCard | null> =
    cards.length > 0 ? cards : Array.from({ length: count }, () => null)

  return (
    <GameWorkspace
      game={GAME}
      onPlay={draw}
      activeRound={roundActive}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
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
                    ? 'border-gold-300/60 bg-gold-400/20 text-gold-200'
                    : 'border-white/10 bg-white/5 text-slate-400 hover:border-white/25'
                }`}
              >
                {size}-Card Spread
              </button>
            ))}
          </div>
        </div>
      }
    >
      <PixiTableStage>
        <div className="relative z-10 flex min-h-[450px] flex-col items-center justify-between gap-5 p-5 sm:p-6">
          {/* Header telemetry */}
          <div className="flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold-300/20 bg-obsidian-950/65 px-4 py-3 backdrop-blur-md">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-gold-300/90">
                Arcana Sanctum · {count}-Card Spread
              </p>
              <p className="mt-0.5 text-sm font-semibold text-slate-200">{message}</p>
            </div>
            <div className="flex items-center gap-3">
              {cards.length > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-1.5 text-xs">
                  <span className="text-slate-400">
                    Revealed <strong className="text-white">{revealedCount}/{count}</strong>
                  </span>
                  <span className="h-3 w-px bg-white/15" />
                  <span className="text-gold-300">
                    Radiant <strong>{radiantRevealed}</strong>
                  </span>
                </div>
              )}
              {roundActive && (
                <button
                  type="button"
                  onClick={revealAll}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-gold-400 to-amber-300 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider text-obsidian-950 shadow-[0_0_20px_rgba(245,196,81,0.4)] transition hover:brightness-110"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Reveal All
                </button>
              )}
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
                  initial={{ opacity: 0, y: 14, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ delay: index * 0.06, type: 'spring', stiffness: 260, damping: 22 }}
                  whileHover={roundActive && !isFaceUp ? { y: -8, scale: 1.03 } : undefined}
                  aria-label={isFaceUp && card ? `${card.name} (${card.radiant ? 'Radiant' : 'Mystic'})` : `Reveal Tarot Card ${index + 1}`}
                  className="group relative h-48 w-32 [perspective:1000px] disabled:cursor-default sm:h-52 sm:w-36"
                >
                  <motion.div
                    className="relative h-full w-full [transform-style:preserve-3d]"
                    animate={{ rotateY: isFaceUp ? 0 : 180 }}
                    transition={{ type: 'spring', stiffness: 210, damping: 22 }}
                  >
                    {/* Front face: Gold-foil Arcana card */}
                    <div
                      className={`absolute inset-0 flex flex-col items-center justify-between overflow-hidden rounded-2xl border-2 p-3 text-center shadow-[0_14px_34px_rgba(0,0,0,0.55)] [backface-visibility:hidden] ${
                        card?.radiant
                          ? 'border-gold-300 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.34),rgba(42,27,12,0.96)_68%)] shadow-[0_0_28px_rgba(245,196,81,0.45)]'
                          : 'border-slate-500/60 bg-[radial-gradient(circle_at_top,rgba(99,102,241,0.22),rgba(15,20,34,0.96)_70%)]'
                      }`}
                    >
                      {/* Inner filigree frame */}
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-1.5 rounded-xl border ${
                          card?.radiant ? 'border-gold-300/45' : 'border-white/10'
                        }`}
                      />
                      <span
                        className={`relative z-10 text-[10px] font-bold tracking-[0.26em] ${
                          card?.radiant ? 'text-gold-200' : 'text-slate-400'
                        }`}
                      >
                        {card?.numeral ?? '—'}
                      </span>

                      <div
                        className={`relative z-10 flex h-14 w-14 items-center justify-center rounded-full border ${
                          card?.radiant
                            ? 'border-gold-300/70 bg-gold-400/20 text-gold-200 shadow-[0_0_20px_rgba(245,196,81,0.45)]'
                            : 'border-slate-400/30 bg-white/5 text-slate-200'
                        }`}
                      >
                        <Icon className="h-7 w-7" />
                      </div>

                      <div className="relative z-10">
                        <p
                          className={`text-xs font-extrabold tracking-wide ${
                            card?.radiant ? 'text-gold-100' : 'text-white'
                          }`}
                        >
                          {card?.name ?? 'Arcana'}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">{card?.epithet ?? ''}</p>
                      </div>

                      <span
                        className={`relative z-10 rounded-full px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.18em] ${
                          card?.radiant
                            ? 'bg-gradient-to-r from-gold-400 to-amber-200 text-obsidian-950'
                            : 'border border-white/15 bg-black/35 text-slate-300'
                        }`}
                      >
                        {card?.radiant ? 'Radiant' : 'Mystic'}
                      </span>
                    </div>

                    {/* Back face: Ornate luxury card back */}
                    <div className="absolute inset-0 overflow-hidden rounded-2xl border-2 border-gold-400/70 bg-[#2a1324] shadow-[0_14px_30px_rgba(0,0,0,0.5)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
                      <img
                        src="/assets/games/cards/card-back-lux.webp"
                        alt="Tarot card back"
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        draggable={false}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />
                      <div className="absolute inset-x-2 bottom-2.5 flex justify-center">
                        <span className="rounded-full border border-gold-300/50 bg-obsidian-950/85 px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em] text-gold-200">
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
                <div className="rounded-xl border border-white/10 bg-obsidian-950/60 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">1 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-gold-300">2.0x</strong>
                </div>
                <div className="rounded-xl border border-gold-300/25 bg-gold-400/10 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-gold-200/80">2 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-gold-300">4.0x</strong>
                </div>
                <div className="rounded-xl border border-gold-300/45 bg-gold-400/15 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-gold-200">3 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-gold-200">8.0x</strong>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-white/10 bg-obsidian-950/60 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">1 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-gold-300">1.4x</strong>
                </div>
                <div className="rounded-xl border border-gold-300/25 bg-gold-400/10 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-gold-200/80">2 Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-gold-300">3.0x</strong>
                </div>
                <div className="rounded-xl border border-gold-300/45 bg-gold-400/15 p-2.5">
                  <span className="block text-[10px] uppercase tracking-wider text-gold-200">3+ Radiant</span>
                  <strong className="mt-0.5 block text-sm font-black text-gold-200">5.0x – 10x</strong>
                </div>
              </>
            )}
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}
