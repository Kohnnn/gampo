import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { RefreshCw, Shield } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

export type VideoPokerSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'
export type VideoPokerRank =
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K'
  | 'A'

export interface VideoPokerCard {
  rank: VideoPokerRank
  suit: VideoPokerSuit
  value: number
}

export type VideoPokerTier =
  | 'Royal Flush'
  | 'Straight Flush'
  | 'Four of a Kind'
  | 'Full House'
  | 'Flush'
  | 'Straight'
  | 'Three of a Kind'
  | 'Two Pair'
  | 'Jacks or Better'
  | 'No Pair'

export interface VideoPokerPaytableEntry {
  readonly tier: Exclude<VideoPokerTier, 'No Pair'>
  readonly multiplier: number
}

export interface VideoPokerEvaluation {
  tier: VideoPokerTier
  multiplier: number
}

export const VIDEO_POKER_PAYTABLE: readonly VideoPokerPaytableEntry[] = [
  { tier: 'Royal Flush', multiplier: 250 },
  { tier: 'Straight Flush', multiplier: 50 },
  { tier: 'Four of a Kind', multiplier: 25 },
  { tier: 'Full House', multiplier: 9 },
  { tier: 'Flush', multiplier: 6 },
  { tier: 'Straight', multiplier: 4 },
  { tier: 'Three of a Kind', multiplier: 3 },
  { tier: 'Two Pair', multiplier: 2 },
  { tier: 'Jacks or Better', multiplier: 1 },
] as const

const SUITS: readonly VideoPokerSuit[] = ['clubs', 'diamonds', 'hearts', 'spades']
const RANKS: readonly VideoPokerRank[] = [
  '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A',
]
const SUIT_SYMBOL: Record<VideoPokerSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

const RANK_VALUES: Record<VideoPokerRank, number> = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  J: 11, Q: 12, K: 13, A: 14,
}

const PREVIEW_HAND: VideoPokerCard[] = [
  { rank: '10', suit: 'spades', value: 10 },
  { rank: 'J', suit: 'spades', value: 11 },
  { rank: 'Q', suit: 'spades', value: 12 },
  { rank: 'K', suit: 'spades', value: 13 },
  { rank: 'A', suit: 'spades', value: 14 },
]

function buildDeck(): VideoPokerCard[] {
  return SUITS.flatMap((suit) =>
    RANKS.map((rank) => ({
      suit,
      rank,
      value: RANK_VALUES[rank],
    })),
  )
}

export function evaluateVideoPokerHand(
  cards: ReadonlyArray<Pick<VideoPokerCard, 'rank' | 'suit'> & { value?: number }>,
): VideoPokerEvaluation {
  if (cards.length !== 5) {
    return { tier: 'No Pair', multiplier: 0 }
  }

  const values = cards.map((card) => card.value ?? RANK_VALUES[card.rank])
  const counts = new Map<number, number>()
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }

  const uniqueVals = Array.from(counts.keys()).sort((a, b) => a - b)
  const groups = Array.from(counts.values()).sort((a, b) => b - a)
  const isFlush = cards.every((card) => card.suit === cards[0].suit)
  const isWheelStraight =
    uniqueVals.length === 5 &&
    uniqueVals[0] === 2 &&
    uniqueVals[1] === 3 &&
    uniqueVals[2] === 4 &&
    uniqueVals[3] === 5 &&
    uniqueVals[4] === 14
  const isRegularStraight = uniqueVals.length === 5 && uniqueVals[4] - uniqueVals[0] === 4
  const isStraight = isRegularStraight || isWheelStraight

  if (isStraight && isFlush && uniqueVals[0] === 10 && uniqueVals[4] === 14) {
    return { tier: 'Royal Flush', multiplier: 250 }
  }
  if (isStraight && isFlush) {
    return { tier: 'Straight Flush', multiplier: 50 }
  }
  if (groups[0] === 4) {
    return { tier: 'Four of a Kind', multiplier: 25 }
  }
  if (groups[0] === 3 && groups[1] === 2) {
    return { tier: 'Full House', multiplier: 9 }
  }
  if (isFlush) {
    return { tier: 'Flush', multiplier: 6 }
  }
  if (isStraight) {
    return { tier: 'Straight', multiplier: 4 }
  }
  if (groups[0] === 3) {
    return { tier: 'Three of a Kind', multiplier: 3 }
  }
  if (groups[0] === 2 && groups[1] === 2) {
    return { tier: 'Two Pair', multiplier: 2 }
  }
  if (groups[0] === 2) {
    const hasHighPair = Array.from(counts.entries()).some(([val, count]) => count === 2 && val >= 11)
    if (hasHighPair) {
      return { tier: 'Jacks or Better', multiplier: 1 }
    }
  }

  return { tier: 'No Pair', multiplier: 0 }
}

type VideoPokerPhase = 'idle' | 'holding' | 'settled'

export function VideoPokerGame() {
  const [phase, setPhase] = useState<VideoPokerPhase>('idle')
  const [cards, setCards] = useState<VideoPokerCard[]>(PREVIEW_HAND)
  const [shoe, setShoe] = useState<VideoPokerCard[]>([])
  const [held, setHeld] = useState<boolean[]>([false, false, false, false, false])
  const [stake, setStake] = useState(0)
  const [roundId, setRoundId] = useState(0)
  const [status, setStatus] = useState('Place a practice stake to deal 5 cards')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const currentEvaluation = useMemo(() => evaluateVideoPokerHand(cards), [cards])
  const activeWinningTier = phase === 'settled' && currentEvaluation.multiplier > 0 ? currentEvaluation.tier : null
  const previewHoldingTier = phase === 'holding' && currentEvaluation.multiplier > 0 ? currentEvaluation.tier : null

  const dealNewHand = (amount: number) => {
    if (phase === 'holding') return
    if (!placeStake(amount, 'videopoker')) return
    setBigWin(null)

    const shuffled = shuffle(`videopoker:deal:${Date.now()}`, buildDeck())
    const dealt = shuffled.slice(0, 5)
    const remaining = shuffled.slice(5)

    setStake(amount)
    setCards(dealt)
    setShoe(remaining)
    setHeld([false, false, false, false, false])
    setPhase('holding')
    setRoundId((current) => current + 1)
    setStatus('Tap cards to HOLD, then press Draw')
    playSound('deal')
  }

  const toggleHold = (index: number) => {
    if (phase !== 'holding') return
    setHeld((prev) => prev.map((value, idx) => (idx === index ? !value : value)))
    playSound('click')
  }

  const drawCards = () => {
    if (phase !== 'holding') return

    let drawCursor = 0
    const nextHand = cards.map((card, index) => {
      if (held[index]) return card
      const replacement = shoe[drawCursor]
      drawCursor += 1
      return replacement ?? card
    })

    const evaluation = evaluateVideoPokerHand(nextHand)
    const payout = round2(stake * evaluation.multiplier)
    if (payout > 0) {
      creditReturn(payout, 'videopoker', {
        hand: evaluation.tier,
        multiplier: evaluation.multiplier,
      })
    }

    setCards(nextHand)
    setPhase('settled')
    setStatus(
      evaluation.multiplier > 0
        ? `${evaluation.tier} · ${evaluation.multiplier}× (${formatCredits(payout)})`
        : 'No qualifying pair · Deal again',
    )

    if (evaluation.multiplier >= 5) {
      setBigWin({ amount: payout, multiplier: evaluation.multiplier })
    }

    const result: BetResult = {
      id: `videopoker-${Date.now()}-${roundId}`,
      game: 'videopoker',
      stake,
      payout,
      net: round2(payout - stake),
      multiplier: evaluation.multiplier,
      won: payout > 0,
      createdAt: Date.now(),
      meta: { hand: evaluation.tier, heldCount: held.filter(Boolean).length },
    }
    setResults((current) => [result, ...current].slice(0, 10))
    playSound(evaluation.multiplier >= 9 ? 'bigwin' : evaluation.multiplier > 0 ? 'win' : 'lose')
  }

  const heldCount = held.filter(Boolean).length
  const expectedMult = phase === 'holding' && currentEvaluation.multiplier > 0 ? currentEvaluation.multiplier : 2

  return (
    <GameWorkspace
      game="videopoker"
      onPlay={dealNewHand}
      activeRound={phase === 'holding'}
      results={results}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            <span className="text-[var(--text-muted)]">Phase</span>
            <span
              className={`font-extrabold uppercase tracking-wider ${
                phase === 'holding'
                  ? 'text-[var(--accent-gold)]'
                  : phase === 'settled'
                    ? 'text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)]'
              }`}
            >
              {phase === 'holding' ? `Hold (${heldCount}/5)` : phase === 'settled' ? 'Settled' : 'Ready'}
            </span>
          </div>
          <button
            type="button"
            disabled={phase !== 'holding'}
            onClick={drawCards}
            className="stake-cta-primary flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-black uppercase tracking-wider disabled:opacity-35"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Draw {phase === 'holding' ? `(${5 - heldCount})` : ''}
          </button>
        </div>
      }
    >
      <div className="relative flex min-h-[480px] w-full flex-col items-center justify-between gap-5 overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_50%_30%,var(--bg-surface)_0%,var(--bg-canvas)_74%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] sm:p-6">
        {/* Animated 9-Tier Jacks-or-Better Paytable */}
        <div className="relative z-10 w-full max-w-3xl rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/90 p-3">
          <div className="grid grid-cols-3 gap-1.5">
            {VIDEO_POKER_PAYTABLE.map((row) => {
              const isWinner = activeWinningTier === row.tier
              const isCurrentHint = previewHoldingTier === row.tier
              return (
                <motion.div
                  key={row.tier}
                  animate={isWinner ? { scale: [1, 1.04, 1] } : { scale: 1 }}
                  transition={isWinner ? { repeat: 2, duration: 0.45 } : undefined}
                  className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                    isWinner
                      ? 'border-[#00e701] bg-[#00e701]/22 text-white shadow-[0_0_20px_rgba(0,231,1,0.38)]'
                      : isCurrentHint
                        ? 'border-[var(--accent-gold)]/75 bg-[var(--accent-gold)]/15 text-[var(--text-primary)] shadow-[0_0_14px_rgba(255,206,0,0.2)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)]'
                  }`}
                >
                  <span className="truncate font-bold">{row.tier}</span>
                  <strong
                    className={`ml-2 shrink-0 font-black tabular-nums ${
                      isWinner ? 'text-[#00e701]' : 'text-[var(--accent-gold)]'
                    }`}
                  >
                    {row.multiplier}×
                  </strong>
                </motion.div>
              )
            })}
          </div>
        </div>

        {/* 5 Crisp High-Contrast Playing Cards with Glowing HELD Ribbon Stamp */}
        <div className="relative z-10 grid w-full max-w-3xl grid-cols-5 justify-items-center gap-2 sm:gap-3.5">
          {cards.map((card, index) => {
            const isHeld = phase === 'holding' && held[index]
            const isInteractive = phase === 'holding'
            const isWinningCard = phase === 'settled' && currentEvaluation.multiplier > 0
            const red = card.suit === 'hearts' || card.suit === 'diamonds'
            const symbol = SUIT_SYMBOL[card.suit]

            return (
              <motion.button
                key={`${roundId}-${index}-${card.rank}-${card.suit}`}
                type="button"
                disabled={!isInteractive}
                onClick={() => toggleHold(index)}
                animate={{ y: isHeld ? -10 : 0 }}
                whileHover={isInteractive ? { y: isHeld ? -13 : -5 } : undefined}
                transition={turboMode ? { duration: 0.08 } : { type: 'spring', stiffness: 360, damping: 24 }}
                aria-pressed={isHeld}
                aria-label={`${card.rank} of ${card.suit}${isHeld ? ' held' : ''}`}
                className="group relative flex w-full max-w-[116px] flex-col items-center focus:outline-none disabled:cursor-default"
              >
                <div className="mb-1.5 flex h-5 items-center justify-center">
                  {isHeld ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#00e701] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#051a05] shadow-[0_0_16px_rgba(0,231,1,0.55)]">
                      <Shield className="h-2.5 w-2.5" />
                      HELD
                    </span>
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-widest text-[var(--text-muted)]">
                      {isInteractive ? 'TAP' : '—'}
                    </span>
                  )}
                </div>

                <div
                  className={`relative flex aspect-[0.71] w-full select-none flex-col justify-between overflow-hidden rounded-[10px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] to-[#f4f7fa] p-2 shadow-[0_14px_26px_rgba(0,0,0,0.46),inset_0_1px_0_#ffffff] transition sm:p-2.5 ${
                    red ? 'text-[#dc2626]' : 'text-[#0f172a]'
                  } ${
                    isHeld
                      ? 'ring-2 ring-[#00e701] shadow-[0_0_26px_rgba(0,231,1,0.45)]'
                      : isWinningCard
                        ? 'ring-2 ring-[var(--accent-gold)] shadow-[0_0_22px_rgba(255,206,0,0.35)]'
                        : ''
                  }`}
                >
                  <div className="flex flex-col items-start leading-none">
                    <span className="text-[15px] font-black tracking-tight sm:text-[20px]">
                      {card.rank}
                    </span>
                    <span className="mt-0.5 text-[13px] leading-none sm:text-[16px]">{symbol}</span>
                  </div>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="text-[34px] leading-none opacity-95 sm:text-[46px]">{symbol}</span>
                  </div>
                  <div className="flex rotate-180 flex-col items-start self-end leading-none">
                    <span className="text-[15px] font-black tracking-tight sm:text-[20px]">
                      {card.rank}
                    </span>
                    <span className="mt-0.5 text-[13px] leading-none sm:text-[16px]">{symbol}</span>
                  </div>

                  {/* Crisp Glowing HELD Ribbon Stamp across held card */}
                  <AnimatePresence>
                    {isHeld && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.8 }}
                        transition={{ duration: 0.14 }}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 bg-[#00e701]/95 py-1 text-center text-[11px] font-black tracking-[0.24em] text-[#051a05] shadow-[0_0_18px_rgba(0,231,1,0.75)]"
                      >
                        HELD
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.button>
            )
          })}
        </div>

        {/* Bottom Draw CTA + Status Pill */}
        <div className="relative z-10 flex flex-col items-center gap-2.5">
          <button
            type="button"
            disabled={phase !== 'holding'}
            onClick={drawCards}
            className="stake-cta-primary inline-flex items-center gap-2 rounded-xl px-8 py-3 text-sm font-black uppercase tracking-wider disabled:opacity-35"
          >
            <RefreshCw className="h-4 w-4" />
            Draw {phase === 'holding' ? `(${5 - heldCount} ${5 - heldCount === 1 ? 'card' : 'cards'})` : ''}
          </button>

          <span
            className={`rounded-full border px-4 py-1 text-xs font-bold ${
              phase === 'settled' && currentEvaluation.multiplier > 0
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : phase === 'settled'
                  ? 'border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)]/90 text-[var(--text-secondary)]'
            }`}
          >
            {status}
          </span>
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
