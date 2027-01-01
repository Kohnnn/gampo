import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDown, ArrowUp, Coins, Flame, SkipForward } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'hilo'
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const

type Rank = (typeof RANKS)[number]
type Suit = (typeof SUITS)[number]

const SUIT_SYMBOL: Record<Suit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

interface HiloCard {
  id: string
  rank: Rank
  suit: Suit
  value: number
}

interface TrailItem {
  card: HiloCard
  tag: 'start' | 'higher' | 'lower' | 'skip' | 'bust'
  stepMultiplier?: number
}

let cardSeq = 0

function drawCard(scope: string): HiloCard {
  const rankIdx = nextInt(`${scope}:rank`, RANKS.length)
  const suitIdx = nextInt(`${scope}:suit`, SUITS.length)
  cardSeq += 1
  return {
    id: `hilo-card-${cardSeq}`,
    rank: RANKS[rankIdx],
    suit: SUITS[suitIdx],
    value: rankIdx + 1,
  }
}

function stepMultiplierFor(prob: number): number {
  const safeProb = Math.max(1 / 13, Math.min(1, prob))
  const raw = Math.max(1.04, Math.min(12.87, 0.97 / safeProb))
  return Math.round((raw + Number.EPSILON) * 100) / 100
}

function CrispPlayingCard({
  rank,
  suit,
  size = 'lg',
  highlight,
}: {
  rank: Rank
  suit: Suit
  size?: 'sm' | 'lg'
  highlight?: 'win' | 'bust' | 'neutral'
}) {
  const red = suit === 'hearts' || suit === 'diamonds'
  const symbol = SUIT_SYMBOL[suit]
  const toneClass = red ? 'text-[#dc2626]' : 'text-[#0f172a]'
  const ringClass =
    highlight === 'win'
      ? 'ring-2 ring-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.34)]'
      : highlight === 'bust'
        ? 'ring-2 ring-[#ed4163] shadow-[0_0_20px_rgba(237,65,99,0.4)]'
        : ''

  if (size === 'sm') {
    return (
      <div
        aria-label={`${rank} of ${suit}`}
        className={`relative flex h-[78px] w-[56px] shrink-0 select-none flex-col justify-between rounded-[8px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] to-[#f4f7fa] p-1.5 shadow-md ${toneClass} ${ringClass}`}
      >
        <div className="flex flex-col items-start leading-none">
          <span className="text-[12px] font-black tracking-tight">{rank}</span>
          <span className="text-[10px] leading-none">{symbol}</span>
        </div>
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[22px] leading-none opacity-90">
          {symbol}
        </span>
      </div>
    )
  }

  return (
    <div
      aria-label={`${rank} of ${suit}`}
      className={`relative flex h-[176px] w-[124px] shrink-0 select-none flex-col justify-between overflow-hidden rounded-[12px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] to-[#f4f7fa] p-3 shadow-[0_18px_36px_rgba(0,0,0,0.5),inset_0_1px_0_#ffffff] sm:h-[192px] sm:w-[136px] ${toneClass} ${ringClass}`}
    >
      <div className="flex flex-col items-start leading-none">
        <span className="text-[24px] font-black tracking-tight sm:text-[26px]">{rank}</span>
        <span className="mt-0.5 text-[18px] leading-none sm:text-[20px]">{symbol}</span>
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="text-[58px] leading-none opacity-95 sm:text-[64px]">{symbol}</span>
      </div>
      <div className="flex rotate-180 flex-col items-start self-end leading-none">
        <span className="text-[24px] font-black tracking-tight sm:text-[26px]">{rank}</span>
        <span className="mt-0.5 text-[18px] leading-none sm:text-[20px]">{symbol}</span>
      </div>
    </div>
  )
}

export function HiloGame() {
  const [current, setCurrent] = useState<HiloCard>(() => drawCard('hilo:init'))
  const [trail, setTrail] = useState<TrailItem[]>(() => [{ card: current, tag: 'start' }])
  const [multiplier, setMultiplier] = useState(1)
  const [streak, setStreak] = useState(0)
  const [active, setActive] = useState(false)
  const [stake, setStake] = useState(0)
  const [outcomeTone, setOutcomeTone] = useState<'idle' | 'win' | 'bust' | 'cashout'>('idle')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const turboMode = useWalletStore((s) => s.turboMode)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const odds = useMemo(() => {
    const isAce = current.value === 1
    const isKing = current.value === 13
    const lowerCount = isAce ? 1 : current.value - 1
    const higherCount = isKing ? 1 : 13 - current.value
    const lowerProb = lowerCount / 13
    const higherProb = higherCount / 13
    return {
      isAce,
      isKing,
      lowerProb,
      higherProb,
      lowerMult: stepMultiplierFor(lowerProb),
      higherMult: stepMultiplierFor(higherProb),
      lowerLabel: isAce ? 'Same (A)' : 'Lower',
      higherLabel: isKing ? 'Same (K)' : 'Higher',
    }
  }, [current.value])

  const livePayout = round2(stake * multiplier)
  const expectedMult = active && streak > 0 ? multiplier : round2(Math.max(odds.higherMult, odds.lowerMult))

  const start = (amount: number) => {
    if (!placeStake(amount, GAME)) return
    setBigWin(null)
    const opening = drawCard(`hilo:open:${Date.now()}`)
    setStake(amount)
    setMultiplier(1)
    setStreak(0)
    setActive(true)
    setCurrent(opening)
    setTrail([{ card: opening, tag: 'start' }])
    setOutcomeTone('idle')
    playSound('deal')
  }

  const skipCard = () => {
    const next = drawCard(`hilo:skip:${Date.now()}`)
    setCurrent(next)
    setTrail((prev) => (active ? [...prev, { card: next, tag: 'skip' as const }].slice(-9) : [{ card: next, tag: 'start' }]))
    playSound('flip')
  }

  const guess = (direction: 'higher' | 'lower') => {
    if (!active) return
    const next = drawCard(`hilo:draw:${streak + 1}:${Date.now()}`)
    const won =
      direction === 'higher'
        ? current.value === 13
          ? next.value === 13
          : next.value > current.value
        : current.value === 1
          ? next.value === 1
          : next.value < current.value

    const stepMult = direction === 'higher' ? odds.higherMult : odds.lowerMult
    setCurrent(next)

    if (!won) {
      setActive(false)
      setTrail((prev) => [...prev, { card: next, tag: 'bust' as const }].slice(-9))
      setOutcomeTone('bust')
      setResults((items) =>
        [
          {
            id: `hilo-${Date.now()}-${cardSeq}`,
            game: GAME,
            stake,
            payout: 0,
            net: -stake,
            multiplier: 0,
            won: false,
            createdAt: Date.now(),
            meta: { streak, bustCard: `${next.rank}-${next.suit}` },
          },
          ...items,
        ].slice(0, 10),
      )
      setMultiplier(1)
      setStreak(0)
      playSound('lose')
      return
    }

    const nextMult = round2(multiplier * stepMult)
    const nextStreak = streak + 1
    setMultiplier(nextMult)
    setStreak(nextStreak)
    setTrail((prev) => [...prev, { card: next, tag: direction, stepMultiplier: stepMult }].slice(-9))
    setOutcomeTone('win')
    playSound('tick')
  }

  const cashOut = () => {
    if (!active || streak === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, GAME, { multiplier, streak })
    setActive(false)
    setOutcomeTone('cashout')
    setResults((items) =>
      [
        {
          id: `hilo-cash-${Date.now()}-${cardSeq}`,
          game: GAME,
          stake,
          payout,
          net: round2(payout - stake),
          multiplier,
          won: true,
          createdAt: Date.now(),
          meta: { streak, multiplier },
        },
        ...items,
      ].slice(0, 10),
    )
    if (multiplier >= 5) {
      setBigWin({ amount: payout, multiplier })
      playSound('bigwin')
    } else {
      playSound('cashout')
    }
  }

  return (
    <GameWorkspace
      game={GAME}
      onPlay={start}
      activeRound={active}
      onCashOut={streak > 0 ? cashOut : undefined}
      results={results}
      supportsAuto={false}
      expectedMultiplier={expectedMult}
      turboMode={turboMode}
      betDockChildren={
        <div className="space-y-2">
          <button
            type="button"
            disabled={!active}
            onClick={() => guess('higher')}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] transition hover:border-[var(--accent-gold)]/60 hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="inline-flex items-center gap-1.5">
              <ArrowUp className="h-4 w-4 text-[var(--accent-gold)]" />
              {odds.higherLabel}
            </span>
            <span className="text-[var(--accent-gold)] tabular-nums">
              {odds.higherMult.toFixed(2)}× · {(odds.higherProb * 100).toFixed(0)}%
            </span>
          </button>

          <button
            type="button"
            disabled={!active}
            onClick={() => guess('lower')}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)]/60 hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="inline-flex items-center gap-1.5">
              <ArrowDown className="h-4 w-4 text-[var(--accent-primary)]" />
              {odds.lowerLabel}
            </span>
            <span className="text-[var(--accent-primary)] tabular-nums">
              {odds.lowerMult.toFixed(2)}× · {(odds.lowerProb * 100).toFixed(0)}%
            </span>
          </button>

          <button
            type="button"
            onClick={skipCard}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <SkipForward className="h-3.5 w-3.5" />
            Skip Card
          </button>
        </div>
      }
    >
      {/* Sleek Dark-Slate Stake Felt Stage */}
      <div className="relative flex min-h-[500px] w-full flex-col justify-between gap-5 overflow-hidden rounded-2xl border border-[var(--border)] bg-[radial-gradient(ellipse_at_50%_32%,var(--bg-surface)_0%,var(--bg-canvas)_72%)] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_rgba(0,0,0,0.45)] sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(0,231,1,0.03),transparent_60%)]"
        />

        {/* Top Row: Streak Multiplier Telemetry + Recent Outcomes Pill Strip */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/90 px-3.5 py-2">
            <Flame className="h-4 w-4 text-[var(--accent-gold)]" />
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-black text-[var(--accent-gold)] tabular-nums">
                {multiplier.toFixed(2)}×
              </span>
              <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                {active ? formatCredits(livePayout) : `${streak} streak`}
              </span>
            </div>
            {active && streak > 0 && (
              <button
                type="button"
                onClick={cashOut}
                className="ml-1 inline-flex items-center gap-1 rounded-lg bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-black text-[var(--accent-primary-ink)] transition hover:brightness-110"
              >
                <Coins className="h-3 w-3" />
                Collect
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
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Center Crisp Ivory-White Card Pedestal + Decision Buttons */}
        <div className="relative z-10 flex flex-col items-center justify-center gap-6 sm:flex-row sm:gap-10">
          {/* Card Deck Stack */}
          <div className="relative flex items-center justify-center">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-2 top-2 h-full w-full rounded-[12px] border border-[#d6b25e]/45 bg-[#122634] shadow-lg"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-1 top-1 h-full w-full rounded-[12px] border border-[#d6b25e]/60 bg-[#173042] shadow-lg"
            />
            <AnimatePresence mode="wait">
              <motion.div
                key={current.id}
                initial={turboMode ? { opacity: 0, scale: 0.95 } : { opacity: 0, y: -16, rotateY: -28, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, rotateY: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.92 }}
                transition={turboMode ? { duration: 0.08 } : { type: 'spring', stiffness: 310, damping: 23 }}
                className="relative"
              >
                <CrispPlayingCard
                  rank={current.rank}
                  suit={current.suit}
                  highlight={
                    outcomeTone === 'win' || outcomeTone === 'cashout'
                      ? 'win'
                      : outcomeTone === 'bust'
                        ? 'bust'
                        : 'neutral'
                  }
                />
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Crisp Side Action Cards */}
          <div className="grid w-full max-w-[270px] gap-2.5">
            <button
              type="button"
              disabled={!active}
              onClick={() => guess('higher')}
              className="group flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-3.5 text-left transition hover:border-[var(--accent-gold)]/75 hover:bg-[var(--bg-surface)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]">
                  <ArrowUp className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-black text-[var(--text-primary)]">{odds.higherLabel}</p>
                  <p className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">
                    {(odds.higherProb * 100).toFixed(1)}%
                  </p>
                </div>
              </div>
              <span className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1 text-sm font-black text-[var(--accent-gold)] tabular-nums">
                {odds.higherMult.toFixed(2)}×
              </span>
            </button>

            <button
              type="button"
              disabled={!active}
              onClick={() => guess('lower')}
              className="group flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-3.5 text-left transition hover:border-[var(--accent-primary)]/75 hover:bg-[var(--bg-surface)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]">
                  <ArrowDown className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-black text-[var(--text-primary)]">{odds.lowerLabel}</p>
                  <p className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">
                    {(odds.lowerProb * 100).toFixed(1)}%
                  </p>
                </div>
              </div>
              <span className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1 text-sm font-black text-[var(--accent-primary)] tabular-nums">
                {odds.lowerMult.toFixed(2)}×
              </span>
            </button>
          </div>
        </div>

        {/* Horizontal Crisp White-Card Streak Trail */}
        <div className="relative z-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/85 p-3">
          <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
            <span>Card History</span>
            <span>A Low (1) → K High (13)</span>
          </div>
          <div className="no-scrollbar flex items-end gap-2.5 overflow-x-auto pb-1">
            {trail.map((entry, idx) => (
              <div key={`${entry.card.id}-${idx}`} className="flex shrink-0 flex-col items-center gap-1.5">
                <CrispPlayingCard
                  rank={entry.card.rank}
                  suit={entry.card.suit}
                  size="sm"
                  highlight={
                    entry.tag === 'bust'
                      ? 'bust'
                      : entry.tag === 'higher' || entry.tag === 'lower'
                        ? 'win'
                        : 'neutral'
                  }
                />
                <span
                  className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tabular-nums ${
                    entry.tag === 'bust'
                      ? 'bg-[var(--accent-danger)]/20 text-[#ff8fa3]'
                      : entry.tag === 'higher'
                        ? 'bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                        : entry.tag === 'lower'
                          ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  {entry.tag === 'start'
                    ? 'Start'
                    : entry.tag === 'skip'
                      ? 'Skip'
                      : entry.tag === 'bust'
                        ? 'Bust'
                        : `${entry.tag === 'higher' ? '▲' : '▼'} ${entry.stepMultiplier?.toFixed(2)}×`}
                </span>
              </div>
            ))}
          </div>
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
