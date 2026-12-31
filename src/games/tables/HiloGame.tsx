import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDown, ArrowUp, Coins, Flame, Sparkles } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { CardDeckView, PixiTableStage } from '../../engines/table'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'hilo'
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const

type Rank = (typeof RANKS)[number]
type Suit = (typeof SUITS)[number]

interface HiloCard {
  id: string
  rank: Rank
  suit: Suit
  value: number
}

interface TrailItem {
  card: HiloCard
  tag: 'start' | 'higher' | 'lower' | 'bust'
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

export function HiloGame() {
  const [current, setCurrent] = useState<HiloCard>(() => drawCard('hilo:init'))
  const [trail, setTrail] = useState<TrailItem[]>(() => [{ card: current, tag: 'start' }])
  const [multiplier, setMultiplier] = useState(1)
  const [streak, setStreak] = useState(0)
  const [active, setActive] = useState(false)
  const [stake, setStake] = useState(0)
  const [status, setStatus] = useState('Place a practice bet to deal your opening card')
  const [outcomeTone, setOutcomeTone] = useState<'idle' | 'win' | 'bust' | 'cashout'>('idle')
  const [results, setResults] = useState<BetResult[]>([])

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

  const livePayout = Math.round((stake * multiplier + Number.EPSILON) * 100) / 100

  const start = (amount: number) => {
    if (!placeStake(amount, GAME)) return
    const opening = drawCard('hilo:open')
    setStake(amount)
    setMultiplier(1)
    setStreak(0)
    setActive(true)
    setCurrent(opening)
    setTrail([{ card: opening, tag: 'start' }])
    setOutcomeTone('idle')
    setStatus(`Opening card ${opening.rank} of ${opening.suit} · predict Higher or Lower`)
    playSound('deal')
  }

  const guess = (direction: 'higher' | 'lower') => {
    if (!active) return
    const next = drawCard(`hilo:draw:${streak + 1}`)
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
      setStatus(`Bust on ${next.rank} of ${next.suit} · streak ended`)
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
        ].slice(0, 8),
      )
      setMultiplier(1)
      setStreak(0)
      playSound('lose')
      return
    }

    const nextMult = Math.round((multiplier * stepMult + Number.EPSILON) * 100) / 100
    const nextStreak = streak + 1
    setMultiplier(nextMult)
    setStreak(nextStreak)
    setTrail((prev) => [...prev, { card: next, tag: direction, stepMultiplier: stepMult }].slice(-9))
    setOutcomeTone('win')
    setStatus(`Hit ${next.rank} of ${next.suit} (+${stepMult.toFixed(2)}x) · ${nextMult.toFixed(2)}x cumulative`)
    playSound('tick')
  }

  const cashOut = () => {
    if (!active || streak === 0) return
    const payout = Math.round((stake * multiplier + Number.EPSILON) * 100) / 100
    creditReturn(payout, GAME, { multiplier, streak })
    setActive(false)
    setOutcomeTone('cashout')
    setStatus(`Cashed out ${payout.toFixed(2)} credits at ${multiplier.toFixed(2)}x (${streak} streak)`)
    setResults((items) =>
      [
        {
          id: `hilo-cash-${Date.now()}-${cardSeq}`,
          game: GAME,
          stake,
          payout,
          net: payout - stake,
          multiplier,
          won: true,
          createdAt: Date.now(),
          meta: { streak, multiplier },
        },
        ...items,
      ].slice(0, 8),
    )
    playSound('cashout')
  }

  return (
    <GameWorkspace
      game={GAME}
      onPlay={start}
      activeRound={active}
      onCashOut={streak > 0 ? cashOut : undefined}
      results={results}
    >
      <PixiTableStage>
        <div className="relative z-10 flex min-h-[450px] flex-col items-center justify-between gap-5 p-5 sm:p-6">
          {/* Top telemetry bar */}
          <div className="flex w-full max-w-2xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold-300/20 bg-obsidian-950/65 px-4 py-3 backdrop-blur-md">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-gold-400/30 bg-gold-400/10 text-gold-300">
                <Flame className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                  Streak Multiplier
                </p>
                <p className="text-xl font-black text-gold-300">
                  {multiplier.toFixed(2)}x
                  <span className="ml-2 text-xs font-medium text-slate-400">
                    ({streak} {streak === 1 ? 'hit' : 'hits'})
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                  Cash Out Value
                </p>
                <p className="text-lg font-extrabold text-emerald-300">
                  {active ? `${livePayout.toFixed(2)} cr` : '—'}
                </p>
              </div>
              {active && streak > 0 && (
                <button
                  type="button"
                  onClick={cashOut}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-emerald-300 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider text-obsidian-950 shadow-[0_0_20px_rgba(16,185,129,0.45)] transition hover:brightness-110"
                >
                  <Coins className="h-3.5 w-3.5" />
                  Cash Out
                </button>
              )}
            </div>
          </div>

          {/* Center Card Pedestal & Higher/Lower Decision Controls */}
          <div className="flex w-full max-w-2xl flex-col items-center gap-5 sm:flex-row sm:justify-center sm:gap-8">
            <div className="relative flex items-center justify-center">
              {/* Decorative deck stack shadow behind active card */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-2.5 top-2 h-full w-full rounded-xl border border-gold-300/25 bg-[#471925]/70 shadow-lg"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-1 top-1 h-full w-full rounded-xl border border-gold-300/35 bg-[#5a1f2d]/85 shadow-lg"
              />
              <AnimatePresence mode="wait">
                <motion.div
                  key={current.id}
                  initial={{ opacity: 0, y: -16, rotateY: -35, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, rotateY: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.92 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 22 }}
                  className="relative"
                >
                  <CardDeckView
                    rank={current.rank}
                    suit={current.suit}
                    winning={outcomeTone === 'win' || outcomeTone === 'cashout'}
                    className="w-28 sm:w-32"
                  />
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="grid w-full max-w-sm grid-cols-1 gap-3">
              <button
                type="button"
                disabled={!active}
                onClick={() => guess('higher')}
                className="group flex items-center justify-between rounded-2xl border border-gold-300/40 bg-gradient-to-r from-gold-400/20 via-gold-400/10 to-obsidian-950/60 px-4 py-3.5 text-left transition hover:border-gold-300/80 hover:bg-gold-400/25 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gold-400/20 text-gold-200 transition group-hover:scale-105">
                    <ArrowUp className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-extrabold uppercase tracking-wider text-gold-100">
                      {odds.higherLabel}
                    </p>
                    <p className="text-[11px] text-slate-300">
                      {(odds.higherProb * 100).toFixed(1)}% chance
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="inline-block rounded-lg border border-gold-300/35 bg-black/40 px-2.5 py-1 text-sm font-black text-gold-300">
                    {odds.higherMult.toFixed(2)}x
                  </span>
                  {active && (
                    <span className="mt-1 block text-[10px] text-slate-400">
                      → {(multiplier * odds.higherMult).toFixed(2)}x
                    </span>
                  )}
                </div>
              </button>

              <button
                type="button"
                disabled={!active}
                onClick={() => guess('lower')}
                className="group flex items-center justify-between rounded-2xl border border-emerald-300/40 bg-gradient-to-r from-emerald-400/20 via-emerald-400/10 to-obsidian-950/60 px-4 py-3.5 text-left transition hover:border-emerald-300/80 hover:bg-emerald-400/25 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-200 transition group-hover:scale-105">
                    <ArrowDown className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-sm font-extrabold uppercase tracking-wider text-emerald-100">
                      {odds.lowerLabel}
                    </p>
                    <p className="text-[11px] text-slate-300">
                      {(odds.lowerProb * 100).toFixed(1)}% chance
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="inline-block rounded-lg border border-emerald-300/35 bg-black/40 px-2.5 py-1 text-sm font-black text-emerald-300">
                    {odds.lowerMult.toFixed(2)}x
                  </span>
                  {active && (
                    <span className="mt-1 block text-[10px] text-slate-400">
                      → {(multiplier * odds.lowerMult).toFixed(2)}x
                    </span>
                  )}
                </div>
              </button>
            </div>
          </div>

          {/* Status Banner */}
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold tracking-wide ${
              outcomeTone === 'bust'
                ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                : outcomeTone === 'cashout' || outcomeTone === 'win'
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/15 bg-black/35 text-slate-200'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-gold-300" />
            <span>{status}</span>
          </div>

          {/* Horizontal Streak Card-History Trail */}
          <div className="w-full max-w-2xl rounded-2xl border border-white/10 bg-obsidian-950/60 p-3 backdrop-blur-sm">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-400">
                Streak Card Trail
              </span>
              <span className="text-[10px] text-slate-500">
                A low (1) → K high (13)
              </span>
            </div>
            <div className="flex items-end gap-2.5 overflow-x-auto pb-1">
              {trail.map((entry, idx) => (
                <div key={`${entry.card.id}-${idx}`} className="flex shrink-0 flex-col items-center gap-1.5">
                  <CardDeckView
                    rank={entry.card.rank}
                    suit={entry.card.suit}
                    winning={entry.tag === 'higher' || entry.tag === 'lower'}
                    className={`w-12 sm:w-14 ${entry.tag === 'bust' ? 'opacity-70 ring-2 ring-rose-400/80 rounded-xl' : ''}`}
                  />
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                      entry.tag === 'start'
                        ? 'bg-white/10 text-slate-300'
                        : entry.tag === 'bust'
                          ? 'bg-rose-500/25 text-rose-200'
                          : entry.tag === 'higher'
                            ? 'bg-gold-400/20 text-gold-200'
                            : 'bg-emerald-400/20 text-emerald-200'
                    }`}
                  >
                    {entry.tag === 'start'
                      ? 'Start'
                      : entry.tag === 'bust'
                        ? 'Bust'
                        : `${entry.tag === 'higher' ? '▲' : '▼'} ${entry.stepMultiplier?.toFixed(2)}x`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </PixiTableStage>
    </GameWorkspace>
  )
}
