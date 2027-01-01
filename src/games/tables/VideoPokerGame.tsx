import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { RefreshCw, Shield, Sparkles } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { CardDeckView, PixiTableStage } from '../../engines/table'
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
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
  'A',
]

const RANK_VALUES: Record<VideoPokerRank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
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
  const [status, setStatus] = useState('Place a practice stake to deal five cards')
  const [results, setResults] = useState<BetResult[]>([])

  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const currentEvaluation = useMemo(() => evaluateVideoPokerHand(cards), [cards])
  const activeWinningTier = phase === 'settled' && currentEvaluation.multiplier > 0 ? currentEvaluation.tier : null
  const previewHoldingTier = phase === 'holding' && currentEvaluation.multiplier > 0 ? currentEvaluation.tier : null

  const dealNewHand = (amount: number) => {
    if (phase === 'holding') return
    if (!placeStake(amount, 'videopoker')) return

    const shuffled = shuffle('videopoker:deal', buildDeck())
    const dealt = shuffled.slice(0, 5)
    const remaining = shuffled.slice(5)

    setStake(amount)
    setCards(dealt)
    setShoe(remaining)
    setHeld([false, false, false, false, false])
    setPhase('holding')
    setRoundId((current) => current + 1)
    setStatus('Select any cards to HOLD, then click Draw')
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
        ? `${evaluation.tier} · ${evaluation.multiplier}x (${formatCredits(payout)} practice payout)`
        : 'No qualifying pair · place a new practice stake to deal again',
    )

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
    setResults((current) => [result, ...current].slice(0, 8))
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
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <span className="text-[var(--text-muted)]">Phase</span>
            <span
              className={`font-bold uppercase tracking-wider ${
                phase === 'holding'
                  ? 'text-[var(--accent-gold)]'
                  : phase === 'settled'
                    ? 'text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)]'
              }`}
            >
              {phase === 'holding' ? 'Hold & Draw' : phase === 'settled' ? 'Settled' : 'Ready'}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            Jacks or Better pays from a pair of Jacks (1x) up to a Royal Flush (250x). Unheld cards
            are drawn from the remaining 47-card deck.
          </p>
        </div>
      }
    >
      <PixiTableStage>
        <div className="relative z-10 flex min-h-[460px] flex-col items-center justify-between gap-5 p-4 sm:p-6">
          {/* Full 9-tier Jacks-or-Better Paytable */}
          <div className="w-full max-w-3xl rounded-2xl border border-[var(--accent-gold)]/30 bg-[var(--bg-canvas)]/80 p-3 backdrop-blur-md">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--accent-gold)]">
                Jacks or Better Paytable
              </span>
              <span className="text-[10px] text-[var(--text-secondary)]">
                {phase === 'holding'
                  ? `Active stake: ${formatCredits(stake)} · ${heldCount} held`
                  : phase === 'settled'
                    ? `Final: ${currentEvaluation.tier}`
                    : '9 paying hands'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {VIDEO_POKER_PAYTABLE.map((row) => {
                const isWinner = activeWinningTier === row.tier
                const isCurrentHint = previewHoldingTier === row.tier
                return (
                  <div
                    key={row.tier}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                      isWinner
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--text-primary)] shadow-[0_0_18px_rgba(255,206,0,0.35)]'
                        : isCurrentHint
                          ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--text-primary)]'
                          : 'border-[var(--border)] bg-[var(--bg-panel)]/70 text-[var(--text-secondary)]'
                    }`}
                  >
                    <span className="truncate font-semibold">{row.tier}</span>
                    <strong
                      className={`ml-2 shrink-0 font-black tabular-nums ${
                        isWinner ? 'text-[var(--accent-gold)]' : 'text-[var(--accent-gold)]'
                      }`}
                    >
                      {row.multiplier}x
                    </strong>
                  </div>
                )
              })}
            </div>
          </div>

          {/* 5-Card Interactive Felt Stage */}
          <div className="flex w-full max-w-3xl flex-col items-center gap-4">
            {phase === 'idle' && (
              <span className="rounded-full border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--accent-gold)]">
                Showcase Hand · Place Practice Stake to Deal
              </span>
            )}

            <div className="grid w-full grid-cols-5 justify-items-center gap-2 sm:gap-4">
              {cards.map((card, index) => {
                const isHeld = phase === 'holding' && held[index]
                const isInteractive = phase === 'holding'
                const isWinningCard = phase === 'settled' && currentEvaluation.multiplier > 0

                return (
                  <motion.div
                    key={`${roundId}-${index}-${card.rank}-${card.suit}`}
                    animate={{ y: isHeld ? -10 : 0 }}
                    whileHover={isInteractive ? { y: isHeld ? -13 : -6 } : undefined}
                    transition={turboMode ? { duration: 0.1 } : { type: 'spring', stiffness: 360, damping: 24 }}
                    className="relative flex flex-col items-center"
                  >
                    {/* Crisp Gold HOLD badge overlay */}
                    <div className="mb-1.5 flex h-5 items-center justify-center">
                      {isHeld ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-gold)] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--bg-canvas)] shadow-[0_0_16px_rgba(255,206,0,0.6)]">
                          <Shield className="h-2.5 w-2.5" />
                          HOLD
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                          {isInteractive ? 'TAP' : phase === 'settled' ? 'FINAL' : 'READY'}
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <CardDeckView
                        rank={card.rank}
                        suit={card.suit}
                        winning={isWinningCard || isHeld}
                        dealDelay={turboMode ? 0 : index * 0.04}
                        turbo={turboMode}
                        onClick={isInteractive ? () => toggleHold(index) : undefined}
                        className={`w-16 transition sm:w-24 md:w-28 ${
                          isInteractive ? 'cursor-pointer' : 'cursor-default'
                        } ${
                          isHeld
                            ? 'rounded-xl ring-2 ring-[var(--accent-gold)] shadow-[0_0_24px_rgba(255,206,0,0.5)]'
                            : ''
                        }`}
                      />
                      {isHeld && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-1 bottom-2 rounded-md border border-[var(--accent-gold)]/90 bg-[var(--bg-canvas)]/95 py-0.5 text-center text-[10px] font-black uppercase tracking-[0.22em] text-[var(--accent-gold)] shadow-lg"
                        >
                          HOLD
                        </span>
                      )}
                    </div>
                  </motion.div>
                )
              })}
            </div>
          </div>

          {/* Draw CTA & Round Outcome Banner */}
          <div className="flex w-full max-w-2xl flex-col items-center gap-3">
            <button
              type="button"
              disabled={phase !== 'holding'}
              onClick={drawCards}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-8 py-3 text-sm font-black uppercase tracking-[0.16em] text-[var(--accent-primary-ink)] shadow-[0_0_24px_rgba(0,231,1,0.35)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
            >
              <RefreshCw className="h-4 w-4" />
              Draw {phase === 'holding' ? `(${5 - heldCount} ${5 - heldCount === 1 ? 'card' : 'cards'})` : ''}
            </button>

            <div
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold ${
                phase === 'settled' && currentEvaluation.multiplier > 0
                  ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/15 text-[var(--text-primary)]'
                  : phase === 'settled'
                    ? 'border-[var(--accent-danger)]/45 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                    : phase === 'holding'
                      ? 'border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]/75 text-[var(--text-secondary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
              <span>{status}</span>
            </div>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}
