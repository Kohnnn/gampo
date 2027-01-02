import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, GraduationCap, RefreshCw, Shield, Sparkles, Wand2 } from 'lucide-react'
import confetti from 'canvas-confetti'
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
import {
  getVideoPokerOptimalHold,
  type VideoPokerCard,
  type VideoPokerRank,
  type VideoPokerSuit,
} from '../../core/videoPokerStrategy'
import type { BetResult } from '../../core/types'

export type { VideoPokerCard, VideoPokerRank, VideoPokerSuit }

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
  oddsMode: OddsMode = 'strict',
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

  const scale = (mult: number) => oddsPayoutMultiplier(mult, 0.98, oddsMode)

  if (isStraight && isFlush && uniqueVals[0] === 10 && uniqueVals[4] === 14) {
    return { tier: 'Royal Flush', multiplier: scale(250) }
  }
  if (isStraight && isFlush) {
    return { tier: 'Straight Flush', multiplier: scale(50) }
  }
  if (groups[0] === 4) {
    return { tier: 'Four of a Kind', multiplier: scale(25) }
  }
  if (groups[0] === 3 && groups[1] === 2) {
    return { tier: 'Full House', multiplier: scale(9) }
  }
  if (isFlush) {
    return { tier: 'Flush', multiplier: scale(6) }
  }
  if (isStraight) {
    return { tier: 'Straight', multiplier: scale(4) }
  }
  if (groups[0] === 3) {
    return { tier: 'Three of a Kind', multiplier: scale(3) }
  }
  if (groups[0] === 2 && groups[1] === 2) {
    return { tier: 'Two Pair', multiplier: scale(2) }
  }
  if (groups[0] === 2) {
    const hasHighPair = Array.from(counts.entries()).some(([val, count]) => count === 2 && val >= 11)
    if (hasHighPair) {
      return { tier: 'Jacks or Better', multiplier: scale(1) }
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
  const [coachEnabled, setCoachEnabled] = useState(true)
  const [stake, setStake] = useState(0)
  const [roundId, setRoundId] = useState(0)
  const [winStreak, setWinStreak] = useState(0)
  const [slotFlipKeys, setSlotFlipKeys] = useState<number[]>([0, 0, 0, 0, 0])
  const [status, setStatus] = useState('Place your bet to deal 5 cards')
  const [jackpotBanner, setJackpotBanner] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [dockStake, setDockStake] = useState(10)
  const [results, setResults] = useState<BetResult[]>([])

  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  useEffect(() => {
    if (!jackpotBanner) return undefined
    const timer = window.setTimeout(() => setJackpotBanner(null), 3200)
    return () => window.clearTimeout(timer)
  }, [jackpotBanner])

  const currentEvaluation = useMemo(() => evaluateVideoPokerHand(cards, oddsMode), [cards, oddsMode])
  const effectivePaytable = useMemo(
    () =>
      VIDEO_POKER_PAYTABLE.map((row) => ({
        ...row,
        multiplier: oddsPayoutMultiplier(row.multiplier, 0.98, oddsMode),
      })),
    [oddsMode],
  )
  const optimalHold = useMemo(() => getVideoPokerOptimalHold(cards), [cards])
  const optimalSet = useMemo(() => new Set(optimalHold.holdIndices), [optimalHold.holdIndices])
  const activeWinningTier = phase === 'settled' && currentEvaluation.multiplier > 0 ? currentEvaluation.tier : null
  const previewHoldingTier = phase === 'holding' && currentEvaluation.multiplier > 0 ? currentEvaluation.tier : null

  const matchesOptimal = useMemo(() => {
    if (phase !== 'holding') return false
    return held.every((isHeld, idx) => isHeld === optimalSet.has(idx))
  }, [held, optimalSet, phase])

  const dealNewHand = (amount: number) => {
    if (phase === 'holding') return
    if (!placeStake(amount, 'videopoker')) return
    setBigWin(null)
    setJackpotBanner(null)

    const shuffled = shuffle(`videopoker:deal:${Date.now()}`, buildDeck())
    const dealt = shuffled.slice(0, 5)
    const remaining = shuffled.slice(5)

    setStake(amount)
    setCards(dealt)
    setShoe(remaining)
    setHeld([false, false, false, false, false])
    setPhase('holding')
    setRoundId((current) => current + 1)
    setSlotFlipKeys((prev) => prev.map((k) => k + 1))
    setStatus('Select cards to HOLD or apply the 9/6 Coach, then Draw')
    triggerHaptic('spinKick')
    playSound('deal')
  }

  const toggleHold = (index: number) => {
    if (phase !== 'holding') return
    setHeld((prev) => prev.map((value, idx) => (idx === index ? !value : value)))
    triggerHaptic('tap')
    playSound('click')
  }

  const clearHolds = () => {
    if (phase !== 'holding') return
    setHeld([false, false, false, false, false])
    triggerHaptic('tap')
    playSound('click')
  }

  const applyOptimalHold = () => {
    if (phase !== 'holding') return
    setHeld(Array.from({ length: 5 }, (_, idx) => optimalSet.has(idx)))
    triggerHaptic('tap')
    playSound('flip')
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

    const evaluation = evaluateVideoPokerHand(nextHand, oddsMode)
    const payout = round2(stake * evaluation.multiplier)
    setWinStreak((prev) => (payout > 0 ? prev + 1 : 0))
    if (payout > 0) {
      creditReturn(payout, 'videopoker', {
        hand: evaluation.tier,
        multiplier: evaluation.multiplier,
      })
    }

    setCards(nextHand)
    setSlotFlipKeys((prev) => prev.map((k, idx) => (held[idx] ? k : k + 1)))
    setPhase('settled')
    setStatus(
      evaluation.multiplier > 0
        ? `${evaluation.tier} · ${evaluation.multiplier}× (${formatCredits(payout)})`
        : 'No qualifying pair · Deal again',
    )

    if (
      evaluation.tier === 'Full House' ||
      evaluation.tier === 'Four of a Kind' ||
      evaluation.tier === 'Straight Flush' ||
      evaluation.tier === 'Royal Flush'
    ) {
      setCutIn({
        id: `vp-win-${Date.now()}-${roundId}`,
        title: `${evaluation.tier.toUpperCase()}!`,
        subtitle: `${evaluation.multiplier}× · ${formatCredits(payout)}`,
        badge: '9/6 JACKPOT HAND',
        mascotSrc: '/assets/games/hosts/host-poker-win.webp',
        accentHex: '#f5cf6b',
        secondaryHex: '#0b1933',
        durationMs: 1150,
      })
      triggerHaptic('bigWin')
    } else if (evaluation.multiplier > 0) {
      triggerHaptic('win')
    } else {
      triggerHaptic('tap')
    }

    if (
      evaluation.tier === 'Royal Flush' ||
      evaluation.tier === 'Straight Flush' ||
      evaluation.tier === 'Four of a Kind'
    ) {
      setJackpotBanner(`${evaluation.tier.toUpperCase()} · ${evaluation.multiplier}×`)
      if (!reducedMotion) {
        confetti({
          particleCount: evaluation.tier === 'Royal Flush' ? 140 : 90,
          spread: 85,
          origin: { y: 0.55 },
          colors: ['#ffce00', '#00e701', '#38bdf8', '#f472b6'],
        })
      }
    }

    const bigWinThreshold = getBigWinThreshold('videopoker')
    if (evaluation.multiplier >= bigWinThreshold) {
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
    playSound(evaluation.multiplier >= bigWinThreshold ? 'bigwin' : evaluation.multiplier > 0 ? 'win' : 'lose')
  }

  const heldCount = held.filter(Boolean).length
  const expectedMult = phase === 'holding' && currentEvaluation.multiplier > 0 ? currentEvaluation.multiplier : 2

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (phase === 'holding') {
      drawCards()
      return
    }
    const el = typeof document !== 'undefined' ? (document.getElementById('stake-videopoker') as HTMLInputElement | null) : null
    const val = Number(el?.value)
    dealNewHand(Number.isFinite(val) && val > 0 ? val : stake)
  }, true)

  return (
    <GameWorkspace
      game="videopoker"
      onPlay={dealNewHand}
      activeRound={phase === 'holding'}
      results={results}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
      stake={dockStake}
      onStakeChange={setDockStake}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
            <span className="text-[var(--text-muted)]">Cabinet Phase</span>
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

          {/* 9/6 Optimal Hold Coach Toggle */}
          <button
            type="button"
            onClick={() => {
              setCoachEnabled((v) => !v)
              playSound('click')
              triggerHaptic('tap')
            }}
            aria-pressed={coachEnabled}
            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-extrabold transition ${
              coachEnabled
                ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.2)]'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <GraduationCap className="h-3.5 w-3.5" />
              Hold Coach
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                coachEnabled ? 'bg-emerald-400 text-[#041d11]' : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
              }`}
            >
              {coachEnabled ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            disabled={!coachEnabled || phase !== 'holding'}
            onClick={applyOptimalHold}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-400/15 py-2 text-xs font-black uppercase tracking-wider text-amber-300 transition hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Apply Optimal Hold
          </button>

          <button
            type="button"
            disabled={phase !== 'holding'}
            onClick={drawCards}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent-primary)] py-2.5 text-xs font-black uppercase tracking-wider text-[var(--accent-primary-ink)] shadow-[0_0_18px_rgba(0,231,1,0.3)] transition hover:brightness-110 disabled:opacity-35"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Draw {phase === 'holding' ? `(${5 - heldCount})` : ''}
          </button>
        </div>
      }
    >
      {/* Glowing Neon Vegas Jacks-or-Better Cabinet */}
      <div className="relative flex min-h-[520px] w-full flex-col items-center justify-between gap-4 overflow-x-clip overflow-y-hidden rounded-3xl border-2 border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_18%,rgba(59,130,246,0.22),rgba(13,20,38,0.97)_48%,rgba(7,10,20,1)_85%)] p-3.5 shadow-[inset_0_1px_0_rgba(255,215,0,0.25),0_24px_60px_rgba(0,0,0,0.62)] sm:p-6">
        {/* Neon Vegas Cabinet Rim Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-400 via-amber-400 to-fuchsia-500 shadow-[0_0_24px_rgba(251,191,36,0.75)]"
        />

        {/* Animated Settle Hit/Miss Ambient Flash */}
        <AnimatePresence>
          {phase === 'settled' && !reducedMotion && (
            <motion.div
              key={`vp-flash-${roundId}`}
              aria-hidden="true"
              initial={{ opacity: 0.65 }}
              animate={{ opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.52 }}
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  currentEvaluation.multiplier > 0
                    ? 'radial-gradient(circle at 50% 55%, rgba(0,231,1,0.24), transparent 72%)'
                    : 'radial-gradient(circle at 50% 55%, rgba(237,65,99,0.2), transparent 72%)',
              }}
            />
          )}
        </AnimatePresence>

        {/* Marquee Header Bar */}
        <div className="relative z-10 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-400/15 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.25)]">
              <Sparkles className="h-3.5 w-3.5" />
              9/6 Jacks or Better
            </span>
            {winStreak > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums">
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}×
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setCoachEnabled((v) => !v)
                playSound('click')
                triggerHaptic('tap')
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold transition ${
                coachEnabled
                  ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/15 bg-black/35 text-slate-400 hover:text-white'
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Coach: {coachEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="no-scrollbar flex min-h-[24px] items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 6).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-emerald-400 text-[#051a05]'
                    : 'border border-white/15 bg-white/5 text-slate-400'
                }`}
              >
                {item.multiplier}×
              </span>
            ))}
          </div>
        </div>

        {/* Celebratory Royal Flush / Four-of-a-Kind Neon Burst Banner (floating out-of-flow) */}
        <AnimatePresence>
          {jackpotBanner && (
            <motion.div
              initial={{ opacity: 0, scale: 0.82, y: -8 }}
              animate={{ opacity: 1, scale: [0.96, 1.04, 1], y: 0 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="pointer-events-none absolute left-1/2 top-14 z-30 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-xl border-2 border-amber-300 bg-gradient-to-r from-amber-950/92 via-amber-800/92 to-amber-950/92 px-5 py-2 text-sm font-black tracking-[0.22em] text-amber-100 shadow-[0_0_32px_rgba(251,191,36,0.6)] backdrop-blur-md"
            >
              <Sparkles className="h-4 w-4 text-amber-300" />
              <span>{jackpotBanner}</span>
              <Sparkles className="h-4 w-4 text-amber-300" />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Illuminated Interactive 9-Tier Vegas Paytable Ladder with Live Made-Hand Row Highlight */}
        <div className="relative z-10 w-full max-w-3xl rounded-xl border border-cyan-400/25 bg-[#081226]/90 p-3 shadow-[inset_0_0_24px_rgba(14,165,233,0.12)]">
          <div className="mb-2 flex h-6 flex-nowrap items-center justify-between gap-2 overflow-hidden text-[10px] font-black uppercase tracking-[0.16em]">
            <span className="shrink-0 text-cyan-300/85">Live 9/6 Paytable</span>
            <span
              className={`inline-flex min-w-0 items-center gap-1.5 truncate rounded-full border px-2.5 py-0.5 tabular-nums transition ${
                activeWinningTier
                  ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.4)]'
                  : previewHoldingTier
                    ? 'border-amber-300 bg-amber-400/20 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.35)]'
                    : 'border-white/10 bg-white/[0.04] text-slate-400'
              }`}
            >
              {activeWinningTier
                ? `PAID · ${activeWinningTier.toUpperCase()} (${currentEvaluation.multiplier}×)`
                : previewHoldingTier
                  ? `MADE HAND · ${previewHoldingTier.toUpperCase()} (${currentEvaluation.multiplier}×)`
                  : phase === 'idle'
                    ? 'PREVIEW · ROYAL FLUSH'
                    : 'NO MADE HAND YET'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {effectivePaytable.map((row) => {
              const isWinner = activeWinningTier === row.tier
              const isCurrentHint = previewHoldingTier === row.tier
              const isMatchedRow = isWinner || isCurrentHint
              const isRoyal = row.tier === 'Royal Flush'
              return (
                <motion.div
                  key={row.tier}
                  animate={
                    isMatchedRow && !reducedMotion
                      ? { scale: [1, 1.035, 1] }
                      : { scale: 1 }
                  }
                  transition={isMatchedRow && !reducedMotion ? { repeat: isWinner ? 2 : 0, duration: 0.42 } : undefined}
                  className={`relative flex items-center justify-between overflow-hidden rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                    isWinner
                      ? 'border-[#00e701] bg-[#00e701]/24 text-white ring-1 ring-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.5)]'
                      : isCurrentHint
                        ? 'border-amber-300 bg-gradient-to-r from-amber-400/25 via-cyan-400/15 to-amber-400/20 text-amber-50 ring-1 ring-amber-300/75 shadow-[0_0_18px_rgba(251,191,36,0.36)]'
                        : isRoyal
                          ? 'border-amber-400/35 bg-gradient-to-r from-amber-500/12 to-fuchsia-500/12 text-amber-100'
                          : 'border-cyan-400/15 bg-[#0b1933]/85 text-slate-300'
                  }`}
                >
                  {isMatchedRow && (
                    <span
                      aria-hidden="true"
                      className={`absolute inset-y-0 left-0 w-1 ${
                        isWinner ? 'bg-[#00e701]' : 'bg-amber-300'
                      }`}
                    />
                  )}
                  <span className="flex min-w-0 items-center gap-1.5 pl-0.5">
                    <span className="truncate font-bold uppercase tracking-tight">{row.tier}</span>
                    {isMatchedRow && (
                      <span
                        className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-black uppercase ${
                          isWinner
                            ? 'bg-[#00e701] text-[#051a05]'
                            : 'bg-amber-300 text-[#1a1102]'
                        }`}
                      >
                        {isWinner ? 'WIN' : 'LIVE'}
                      </span>
                    )}
                  </span>
                  <strong
                    className={`ml-1.5 shrink-0 font-black tabular-nums ${
                      isWinner
                        ? 'text-[#00e701]'
                        : isCurrentHint
                          ? 'text-amber-200'
                          : isRoyal
                            ? 'text-amber-300'
                            : 'text-[var(--accent-gold)]'
                    }`}
                  >
                    {row.multiplier}×
                  </strong>
                </motion.div>
              )
            })}
          </div>
        </div>

        {/* 5 3D-Flipping Playing Cards with Deal/Draw Sheen & Glowing HOLD Neon Badges */}
        <div className="card-3d-stage relative z-10 grid w-full max-w-3xl grid-cols-5 justify-items-center gap-1.5 [perspective:1100px] sm:gap-3.5">
          {cards.map((card, index) => {
            const isHeld = phase === 'holding' && held[index]
            const isInteractive = phase === 'holding'
            const isOptimalTarget = coachEnabled && phase === 'holding' && optimalSet.has(index)
            const isWinningCard = phase === 'settled' && currentEvaluation.multiplier > 0
            const red = card.suit === 'hearts' || card.suit === 'diamonds'
            const symbol = SUIT_SYMBOL[card.suit]
            const flipKey = slotFlipKeys[index] ?? 0
            const staggerDelay = reducedMotion || turboMode ? 0 : index * 0.045

            return (
              <motion.button
                key={`slot-${index}-${flipKey}`}
                type="button"
                disabled={!isInteractive}
                onClick={() => toggleHold(index)}
                style={{ transformStyle: 'preserve-3d' }}
                initial={
                  reducedMotion
                    ? { opacity: 1 }
                    : turboMode
                      ? { opacity: 0.7, rotateY: -35 }
                      : { opacity: 0.4, y: -14, rotateY: -105 }
                }
                animate={{ opacity: 1, y: isHeld ? -10 : 0, rotateY: 0 }}
                whileHover={isInteractive && !reducedMotion ? { y: isHeld ? -14 : -6, scale: 1.02 } : undefined}
                transition={
                  reducedMotion
                    ? { duration: 0.05 }
                    : turboMode
                      ? { duration: 0.09 }
                      : { type: 'spring', stiffness: 320, damping: 23, delay: staggerDelay }
                }
                aria-pressed={isHeld}
                aria-label={`${card.rank} of ${card.suit}${isHeld ? ' held' : ''}${isOptimalTarget ? ' recommended hold' : ''}`}
                className="group relative flex w-full max-w-[122px] flex-col items-center focus:outline-none disabled:cursor-default"
              >
                <div className="mb-1.5 flex h-6 items-center justify-center">
                  {isHeld ? (
                    <motion.span
                      animate={reducedMotion ? undefined : { boxShadow: ['0 0 12px rgba(34,211,238,0.55)', '0 0 22px rgba(0,231,1,0.75)', '0 0 12px rgba(34,211,238,0.55)'] }}
                      transition={reducedMotion ? undefined : { duration: 1.4, repeat: Infinity }}
                      className="inline-flex items-center gap-1 rounded-full border border-cyan-200 bg-gradient-to-r from-cyan-400 via-[#00e701] to-amber-300 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#041d11] shadow-[0_0_18px_rgba(34,211,238,0.7)] sm:px-2.5 sm:text-[10px]"
                    >
                      <Shield className="h-2.5 w-2.5" />
                      HOLD
                    </motion.span>
                  ) : isOptimalTarget ? (
                    <motion.span
                      animate={reducedMotion ? { opacity: 1 } : { opacity: [0.65, 1, 0.65] }}
                      transition={reducedMotion ? { duration: 0 } : { duration: 1.4, repeat: Infinity }}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-400/70 bg-emerald-500/20 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-emerald-300 sm:px-2 sm:text-[9px]"
                    >
                      COACH
                    </motion.span>
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                      {isInteractive ? 'TAP' : '—'}
                    </span>
                  )}
                </div>

                {/* Soft Emerald Pulse Halo on Coach Optimal Holds */}
                {isOptimalTarget && !isHeld && (
                  <motion.div
                    aria-hidden="true"
                    animate={reducedMotion ? { opacity: 0.7 } : { opacity: [0.35, 0.85, 0.35], scale: [0.99, 1.03, 0.99] }}
                    transition={reducedMotion ? { duration: 0 } : { duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                    className="pointer-events-none absolute -inset-1 top-6 rounded-[14px] border-2 border-emerald-400/80 shadow-[0_0_24px_rgba(16,185,129,0.55)]"
                  />
                )}

                <div
                  style={{
                    animationDelay: reducedMotion || turboMode ? '0ms' : `${index * 55}ms`,
                  }}
                  className={`card-3d-deal relative flex aspect-[0.71] w-full select-none flex-col justify-between overflow-hidden rounded-[11px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] via-[#f8fafc] to-[#e9eef5] p-1.5 shadow-[0_18px_30px_rgba(0,0,0,0.58),inset_0_2px_0_#ffffff] transition sm:rounded-[12px] sm:p-2.5 ${
                    red ? 'text-[#dc2626]' : 'text-[#0f172a]'
                  } ${
                    isHeld
                      ? 'ring-2 ring-cyan-300 shadow-[0_0_28px_rgba(34,211,238,0.6),0_0_16px_rgba(0,231,1,0.45)]'
                      : isOptimalTarget
                        ? 'ring-2 ring-emerald-400/90'
                        : isWinningCard
                          ? 'card-3d-win-glow ring-2 ring-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.42)]'
                          : ''
                  }`}
                >
                  {/* Crisp Deal / Draw Diagonal Specular Sheen */}
                  {flipKey > 0 && !reducedMotion && !turboMode && (
                    <motion.span
                      key={`sheen-${index}-${flipKey}`}
                      aria-hidden="true"
                      initial={{ x: '-140%', opacity: 0.85 }}
                      animate={{ x: '180%', opacity: 0 }}
                      transition={{ duration: 0.56, delay: staggerDelay + 0.08, ease: 'easeOut' }}
                      className="pointer-events-none absolute inset-y-0 left-0 z-20 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent"
                    />
                  )}

                  <div className="flex flex-col items-start leading-none">
                    <span className="text-[13px] font-black tracking-tight sm:text-[20px]">
                      {card.rank}
                    </span>
                    <span className="mt-0.5 text-[11px] leading-none sm:text-[16px]">{symbol}</span>
                  </div>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="text-[28px] leading-none opacity-95 drop-shadow-[0_2px_4px_rgba(0,0,0,0.12)] sm:text-[46px]">
                      {symbol}
                    </span>
                  </div>
                  <div className="flex rotate-180 flex-col items-start self-end leading-none">
                    <span className="text-[13px] font-black tracking-tight sm:text-[20px]">
                      {card.rank}
                    </span>
                    <span className="mt-0.5 text-[11px] leading-none sm:text-[16px]">{symbol}</span>
                  </div>

                  {/* Glowing Neon HOLD Ribbon Stamp across held card */}
                  <AnimatePresence>
                    {isHeld && (
                      <motion.div
                        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.72 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.8 }}
                        transition={{ duration: reducedMotion ? 0 : 0.14 }}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 border-y border-cyan-100 bg-gradient-to-r from-cyan-400 via-[#00e701] to-amber-300 py-0.5 text-center text-[10px] font-black tracking-[0.24em] text-[#041d11] shadow-[0_0_22px_rgba(34,211,238,0.85)] sm:py-1 sm:text-[11px]"
                      >
                        HOLD
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </motion.button>
            )
          })}
        </div>

        {/* Optimal Hold Coach Rationale Bar (fixed height while coachEnabled so Deal/Draw causes 0px shift) */}
        <AnimatePresence>
          {coachEnabled && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className="relative z-10 flex h-[112px] w-full max-w-3xl flex-col justify-between gap-2 overflow-hidden rounded-xl border border-emerald-400/40 bg-emerald-950/45 px-4 py-2.5 text-xs backdrop-blur-sm sm:h-[82px] sm:flex-row sm:items-start sm:justify-between"
            >
              {phase === 'holding' ? (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-nowrap items-center gap-2 overflow-hidden">
                      <span className="inline-flex min-w-0 items-center gap-1 truncate font-black uppercase tracking-wider text-emerald-300">
                        <GraduationCap className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Optimal: {optimalHold.handCategory}</span>
                      </span>
                      <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 text-[10px] font-black text-amber-300 tabular-nums">
                        {optimalHold.expectedReturnHint}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-emerald-100/85">
                      {optimalHold.rationale}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={applyOptimalHold}
                    disabled={matchesOptimal}
                    className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[11px] font-black uppercase tracking-wider transition ${
                      matchesOptimal
                        ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-400 text-[#1c1202] shadow-[0_0_16px_rgba(251,191,36,0.4)] hover:brightness-110'
                    }`}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {matchesOptimal ? 'Optimal Locked' : 'Apply Optimal Hold'}
                  </button>
                </>
              ) : (
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-bold text-emerald-200/80">
                    <GraduationCap className="h-4 w-4 shrink-0 text-emerald-300" />
                    <span className="truncate">Deal a hand for live 9/6 optimal hold analysis</span>
                  </span>
                  <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-emerald-300/70">
                    Coach Armed
                  </span>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Bottom Draw CTA + Status Pill */}
        <div className="relative z-10 flex w-full flex-col items-center gap-2.5">
          <button
            type="button"
            disabled={phase !== 'holding'}
            onClick={drawCards}
            className="inline-flex min-w-[230px] items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] px-6 py-3 text-sm font-black uppercase tracking-wider text-[var(--accent-primary-ink)] shadow-[0_0_24px_rgba(0,231,1,0.38)] transition hover:brightness-110 disabled:opacity-35"
          >
            <RefreshCw className="h-4 w-4 shrink-0" />
            <span className="tabular-nums">
              Draw {phase === 'holding' ? `(${5 - heldCount} ${5 - heldCount === 1 ? 'card' : 'cards'})` : ''}
            </span>
          </button>

          <span
            className={`w-full max-w-md truncate rounded-full border px-4 py-1 text-center text-xs font-bold ${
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

      {/* Sticky Mobile Thumb Action Bar (< md) */}
      <div
        data-mobile-thumb-bar="videopoker-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          disabled={phase !== 'holding' || heldCount === 0}
          onClick={clearHolds}
          className="min-h-[44px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-extrabold text-[var(--text-secondary)] active:scale-[0.98] disabled:opacity-40"
        >
          Clear Holds
        </button>

        <button
          type="button"
          onClick={() => {
            if (phase === 'holding') {
              drawCards()
            } else {
              dealNewHand(dockStake)
            }
          }}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {phase === 'holding'
              ? `Draw (${5 - heldCount} ${5 - heldCount === 1 ? 'Card' : 'Cards'})`
              : `Deal · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="videopoker"
        gameTitle="Video Poker"
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} />
    </GameWorkspace>
  )
}
