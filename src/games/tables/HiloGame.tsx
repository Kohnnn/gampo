import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDown, ArrowUp, Coins, Flame, SkipForward } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const GAME: GameSlug = 'hilo'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-hilo') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}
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
  cumulativeMultiplier?: number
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

function stepMultiplierFor(prob: number, rtp = 0.97): number {
  const safeProb = Math.max(1 / 13, Math.min(1, prob))
  const raw = Math.max(1.04, Math.min(12.87, rtp / safeProb))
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
      ? 'card-3d-win-glow ring-2 ring-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.42)]'
      : highlight === 'bust'
        ? 'ring-2 ring-[#ed4163] shadow-[0_0_22px_rgba(237,65,99,0.45)]'
        : ''

  if (size === 'sm') {
    return (
      <div
        aria-label={`${rank} of ${suit}`}
        className={`relative flex h-[82px] w-[58px] shrink-0 select-none flex-col justify-between rounded-[9px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] via-[#f8fafc] to-[#e9eef5] p-1.5 shadow-[0_8px_16px_rgba(0,0,0,0.45),inset_0_1px_0_#ffffff] ${toneClass} ${ringClass}`}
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
      className={`relative flex h-[178px] w-[126px] shrink-0 select-none flex-col justify-between overflow-hidden rounded-[13px] border border-[#dce3eb] bg-gradient-to-b from-[#ffffff] via-[#f8fafc] to-[#e9eef5] p-3 shadow-[0_22px_40px_rgba(0,0,0,0.55),inset_0_2px_0_#ffffff] sm:h-[196px] sm:w-[138px] ${toneClass} ${ringClass}`}
    >
      <div className="flex flex-col items-start leading-none">
        <span className="text-[24px] font-black tracking-tight sm:text-[26px]">{rank}</span>
        <span className="mt-0.5 text-[18px] leading-none sm:text-[20px]">{symbol}</span>
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="text-[58px] leading-none opacity-95 drop-shadow-[0_2px_4px_rgba(0,0,0,0.12)] sm:text-[64px]">
          {symbol}
        </span>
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
  const [trail, setTrail] = useState<TrailItem[]>(() => [{ card: current, tag: 'start', cumulativeMultiplier: 1 }])
  const [multiplier, setMultiplier] = useState(1)
  const [streak, setStreak] = useState(0)
  const [active, setActive] = useState(false)
  const [stake, setStake] = useState(0)
  const [dockStake, setDockStake] = useState(10)
  const [lastAction, setLastAction] = useState<'higher' | 'lower' | 'skip' | 'deal'>('deal')
  const [outcomeTone, setOutcomeTone] = useState<'idle' | 'win' | 'bust' | 'cashout'>('idle')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)
  const effectiveRtp = oddsBoostedRtp(0.97, oddsMode)
  const isHotStreak = streak >= 3
  const isBlazingStreak = streak >= 5
  const isInfernoStreak = streak >= 8

  const odds = useMemo(() => {
    const isAce = current.value === 1
    const isKing = current.value === 13
    const lowerCount = isAce ? 1 : current.value - 1
    const higherCount = isKing ? 1 : 13 - current.value
    const lowerProb = lowerCount / 13
    const higherProb = higherCount / 13
    const totalProb = higherProb + lowerProb
    const higherSharePct = totalProb > 0 ? (higherProb / totalProb) * 100 : 50
    const lowerSharePct = 100 - higherSharePct
    return {
      isAce,
      isKing,
      lowerProb,
      higherProb,
      higherSharePct,
      lowerSharePct,
      lowerMult: stepMultiplierFor(lowerProb, effectiveRtp),
      higherMult: stepMultiplierFor(higherProb, effectiveRtp),
      lowerLabel: isAce ? 'Same (A)' : 'Lower',
      higherLabel: isKing ? 'Same (K)' : 'Higher',
    }
  }, [current.value, effectiveRtp])

  // Animated Streak Multiplier Ladder (shows past steps + current + projected next steps)
  const streakLadder = useMemo(() => {
    const earned = trail
      .filter((item) => (item.tag === 'higher' || item.tag === 'lower') && item.cumulativeMultiplier)
      .map((item, idx) => ({
        step: idx + 1,
        mult: item.cumulativeMultiplier ?? 1,
        reached: true,
        current: false,
      }))
    if (earned.length > 0) {
      earned[earned.length - 1].current = true
    }
    const baseStep = earned.length
    const baseMult = multiplier
    const avgNext = round2((odds.higherMult + odds.lowerMult) / 2)
    const projectedCount = Math.max(2, 5 - earned.length)
    const projected = Array.from({ length: projectedCount }, (_, idx) => {
      const mult = round2(baseMult * Math.pow(Math.max(1.25, Math.min(2.2, avgNext)), idx + 1))
      return {
        step: baseStep + idx + 1,
        mult,
        reached: false,
        current: false,
      }
    })
    return [...earned.slice(-3), ...projected].slice(0, 6)
  }, [multiplier, odds.higherMult, odds.lowerMult, trail])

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
    setLastAction('deal')
    setCurrent(opening)
    setTrail([{ card: opening, tag: 'start', cumulativeMultiplier: 1 }])
    setOutcomeTone('idle')
    triggerHaptic('spinKick')
    playSound('deal')
  }

  const skipCard = () => {
    const next = drawCard(`hilo:skip:${Date.now()}`)
    setLastAction('skip')
    setCurrent(next)
    setTrail((prev) =>
      active
        ? [...prev, { card: next, tag: 'skip' as const }].slice(-10)
        : [{ card: next, tag: 'start', cumulativeMultiplier: 1 }],
    )
    triggerHaptic('tap')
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
    setLastAction(direction)
    setCurrent(next)

    if (!won) {
      setActive(false)
      setTrail((prev) => [...prev, { card: next, tag: 'bust' as const }].slice(-10))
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
      triggerHaptic('mineBoom')
      playSound('lose')
      return
    }

    const nextMult = round2(multiplier * stepMult)
    const nextStreak = streak + 1
    setMultiplier(nextMult)
    setStreak(nextStreak)
    setTrail((prev) =>
      [...prev, { card: next, tag: direction, stepMultiplier: stepMult, cumulativeMultiplier: nextMult }].slice(-10),
    )
    setOutcomeTone('win')
    triggerHaptic('win')
    playSound('tick', { step: nextStreak })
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
    if (multiplier >= getBigWinThreshold('hilo')) {
      setBigWin({ amount: payout, multiplier })
      triggerHaptic('bigWin')
      playSound('bigwin')
    } else {
      triggerHaptic('cashout')
      playSound('cashout')
    }
  }

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (active && streak > 0) {
      cashOut()
      return
    }
    if (!active) {
      start(readDockStake(stake))
    }
  }, Boolean(bigWin) || !active || streak > 0)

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
      stake={dockStake}
      onStakeChange={setDockStake}
      betDockChildren={
        <div className="space-y-2">
          <button
            type="button"
            disabled={!active}
            onClick={() => guess('higher')}
            className="flex w-full items-center justify-between rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] transition hover:border-emerald-400/75 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="inline-flex items-center gap-1.5">
              <ArrowUp className="h-4 w-4 text-emerald-400" />
              {odds.higherLabel}
            </span>
            <span className="text-emerald-300 tabular-nums">
              {odds.higherMult.toFixed(2)}× · {(odds.higherProb * 100).toFixed(0)}%
            </span>
          </button>

          <button
            type="button"
            disabled={!active}
            onClick={() => guess('lower')}
            className="flex w-full items-center justify-between rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2.5 text-xs font-extrabold text-[var(--text-primary)] transition hover:border-amber-400/75 hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="inline-flex items-center gap-1.5">
              <ArrowDown className="h-4 w-4 text-amber-400" />
              {odds.lowerLabel}
            </span>
            <span className="text-amber-300 tabular-nums">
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
      {/* Premium Neon Dark-Slate Felt Cabinet */}
      <div className="relative flex min-h-[520px] w-full flex-col justify-between gap-4 overflow-x-clip overflow-y-hidden rounded-3xl border-2 border-emerald-400/30 bg-[radial-gradient(ellipse_at_50%_22%,#172a3a_0%,#0c1722_60%,#070e16_100%)] p-3.5 shadow-[inset_0_1px_0_rgba(74,222,128,0.22),0_24px_60px_rgba(0,0,0,0.58)] sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400 via-amber-300 to-sky-400"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(16,185,129,0.08),transparent_60%)]"
        />
        {/* Animated Hit / Bust Edge Pulse */}
        <AnimatePresence>
          {(outcomeTone === 'win' || outcomeTone === 'bust' || outcomeTone === 'cashout') && !reducedMotion && (
            <motion.div
              key={`hilo-pulse-${current.id}-${outcomeTone}`}
              aria-hidden="true"
              initial={{ opacity: 0.7 }}
              animate={{ opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5 }}
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  outcomeTone === 'bust'
                    ? 'radial-gradient(circle at 50% 45%, rgba(237,65,99,0.26), transparent 72%)'
                    : 'radial-gradient(circle at 50% 45%, rgba(0,231,1,0.22), transparent 72%)',
              }}
            />
          )}
        </AnimatePresence>

        {/* Top Row: Live Escalating Streak Flame Pill + Animated Streak Multiplier Ladder Pills */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <motion.div
            key={`streak-pill-${streak}`}
            animate={
              isHotStreak && !reducedMotion
                ? { scale: [1, 1.045, 1] }
                : { scale: 1 }
            }
            transition={{ duration: 0.35 }}
            className={`relative flex flex-wrap items-center gap-2.5 rounded-xl border px-3.5 py-2 transition-all ${
              isInfernoStreak
                ? 'border-rose-400 bg-gradient-to-r from-rose-500/25 via-amber-500/25 to-emerald-500/20 shadow-[0_0_28px_rgba(244,63,94,0.45)]'
                : isBlazingStreak
                  ? 'border-orange-400 bg-gradient-to-r from-orange-500/25 via-amber-400/20 to-[#0d1924] shadow-[0_0_26px_rgba(249,115,22,0.42)]'
                  : isHotStreak
                    ? 'border-amber-300 bg-gradient-to-r from-amber-500/25 via-orange-500/15 to-[#0d1924] shadow-[0_0_22px_rgba(251,191,36,0.36)]'
                    : 'border-amber-400/35 bg-[var(--bg-panel)]/90 shadow-[0_0_18px_rgba(251,191,36,0.12)]'
            }`}
          >
            <motion.span
              animate={
                isHotStreak && !reducedMotion
                  ? { scale: [1, 1.22, 1], rotate: [-6, 6, -4, 0] }
                  : { scale: 1, rotate: 0 }
              }
              transition={isHotStreak && !reducedMotion ? { duration: 1.1, repeat: Infinity } : undefined}
              className="inline-flex shrink-0"
            >
              <Flame
                className={`h-4 w-4 ${
                  isInfernoStreak
                    ? 'text-rose-400 drop-shadow-[0_0_8px_rgba(244,63,94,0.9)]'
                    : isBlazingStreak
                      ? 'text-orange-400 drop-shadow-[0_0_8px_rgba(249,115,22,0.85)]'
                      : isHotStreak
                        ? 'text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.85)]'
                        : 'text-amber-400'
                }`}
              />
            </motion.span>
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-black text-amber-300 tabular-nums">
                {multiplier.toFixed(2)}×
              </span>
              <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                {active ? formatCredits(livePayout) : `${streak} streak`}
              </span>
            </div>
            {isHotStreak && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tracking-wider uppercase tabular-nums ${
                  isInfernoStreak
                    ? 'border-rose-300/80 bg-rose-500/30 text-rose-100'
                    : isBlazingStreak
                      ? 'border-orange-300/80 bg-orange-500/30 text-orange-100'
                      : 'border-amber-300/80 bg-amber-400/25 text-amber-100'
                }`}
              >
                {isInfernoStreak ? 'Inferno' : isBlazingStreak ? 'Blazing' : '3+ Streak'} · {streak}×
              </span>
            )}
            {active && streak > 0 && (
              <button
                type="button"
                onClick={cashOut}
                className="ml-1 inline-flex items-center gap-1 rounded-lg bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-black text-[var(--accent-primary-ink)] shadow-[0_0_14px_rgba(0,231,1,0.35)] transition hover:brightness-110"
              >
                <Coins className="h-3 w-3" />
                Collect
              </button>
            )}
          </motion.div>

          {/* Animated Streak Multiplier Ladder Pills + Recent Results Ribbon */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
              {streakLadder.map((rung) => (
                <motion.span
                  key={`rung-${rung.step}`}
                  layout={!reducedMotion}
                  animate={rung.current && !reducedMotion ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-extrabold tabular-nums transition ${
                    rung.current
                      ? 'border-emerald-400 bg-emerald-400/20 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.4)]'
                      : rung.reached
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/10 bg-white/[0.04] text-slate-400'
                  }`}
                >
                  #{rung.step} · {rung.mult.toFixed(2)}×
                </motion.span>
              ))}
            </div>
            {results.length > 0 && (
              <div className="no-scrollbar hidden items-center gap-1 overflow-x-auto sm:flex">
                {results.slice(0, 5).map((item) => (
                  <span
                    key={item.id}
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                      item.won
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                        : 'border border-white/15 bg-black/40 text-slate-400'
                    }`}
                  >
                    {item.multiplier.toFixed(2)}×
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Live Dual Higher vs Lower Probability Split Bar + 13-Rank Visual Ruler */}
        <div className="relative z-10 w-full rounded-xl border border-white/10 bg-[#0b1622]/90 p-3 shadow-inner">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-xs font-extrabold tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <ArrowUp className="h-3.5 w-3.5" />
              {odds.higherLabel} {(odds.higherProb * 100).toFixed(1)}% · {odds.higherMult.toFixed(2)}×
            </span>
            <span className="inline-flex items-center gap-1.5 text-amber-400">
              {odds.lowerLabel} {(odds.lowerProb * 100).toFixed(1)}% · {odds.lowerMult.toFixed(2)}×
              <ArrowDown className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="relative flex h-5 w-full overflow-hidden rounded-full bg-slate-900 ring-1 ring-white/10">
            <motion.div
              className="flex h-full items-center justify-start bg-gradient-to-r from-emerald-600 via-emerald-500 to-emerald-400 px-2 text-[10px] font-black text-[#041d08] shadow-[0_0_14px_rgba(16,185,129,0.6)] tabular-nums"
              animate={{ width: `${Math.max(14, Math.min(86, odds.higherSharePct))}%` }}
              transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 28 }}
            >
              <span className="truncate">{Math.round(odds.higherProb * 100)}%</span>
            </motion.div>
            <div className="w-[2px] shrink-0 bg-white/85" />
            <motion.div
              className="flex h-full flex-1 items-center justify-end bg-gradient-to-r from-amber-500 to-amber-400 px-2 text-[10px] font-black text-[#1f1302] shadow-[0_0_14px_rgba(245,158,11,0.55)] tabular-nums"
              animate={{ width: `${Math.max(14, Math.min(86, odds.lowerSharePct))}%` }}
              transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 28 }}
            >
              <span className="truncate">{Math.round(odds.lowerProb * 100)}%</span>
            </motion.div>
          </div>

          {/* 13-Rank Visual Distribution Ruler (A..K) */}
          <div className="mt-2 grid grid-cols-13 gap-0.5 text-center" aria-hidden="true">
            {RANKS.map((rankLabel, idx) => {
              const rankVal = idx + 1
              const isActiveRank = rankVal === current.value
              const isHigherRank = rankVal > current.value
              return (
                <span
                  key={rankLabel}
                  className={`rounded py-0.5 text-[9px] font-black tabular-nums transition sm:text-[10px] ${
                    isActiveRank
                      ? 'bg-amber-300 text-[#1a1102] shadow-[0_0_10px_rgba(251,191,36,0.75)]'
                      : isHigherRank
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300/85'
                  }`}
                >
                  {rankLabel}
                </span>
              )
            })}
          </div>
        </div>

        {/* Center 3D Card Pedestal + Decision Buttons */}
        <div className="relative z-10 flex flex-col items-center justify-center gap-6 sm:flex-row sm:gap-10">
          {/* Crisp 3D Two-Sided Card-Flip Pedestal */}
          <div className="card-3d-stage relative flex items-center justify-center [perspective:1200px]">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-2.5 top-2.5 h-full w-full rounded-[13px] border border-[#d6b25e]/40 bg-[#102230] shadow-lg"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-1.5 top-1.5 h-full w-full rounded-[13px] border border-[#d6b25e]/60 bg-[#162d3e] shadow-lg"
            />
            <AnimatePresence mode="wait">
              <motion.div
                key={current.id}
                style={{ transformStyle: 'preserve-3d' }}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : turboMode
                      ? { opacity: 0, scale: 0.94, rotateY: -40 }
                      : lastAction === 'skip'
                        ? { opacity: 0, x: 48, rotateZ: 8, scale: 0.9 }
                        : { opacity: 0.65, y: -16, rotateY: -165, scale: 0.92 }
                }
                animate={{ opacity: 1, x: 0, y: 0, rotateY: 0, rotateZ: 0, scale: 1 }}
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : lastAction === 'skip'
                      ? { opacity: 0, x: -48, rotateZ: -10, scale: 0.9 }
                      : { opacity: 0, y: 12, rotateY: 85, scale: 0.92 }
                }
                transition={
                  reducedMotion
                    ? { duration: 0.05 }
                    : turboMode
                      ? { duration: 0.1 }
                      : { type: 'spring', stiffness: 260, damping: 22 }
                }
                className="relative"
              >
                {/* Embossed Card Back visible during 3D flip */}
                <div
                  aria-hidden="true"
                  style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
                  className="pointer-events-none absolute inset-0 rounded-[13px] border-2 border-amber-300/75 bg-[radial-gradient(circle_at_50%_40%,#1e3a5f,#0b1726_80%)] p-2 shadow-xl"
                >
                  <div className="flex h-full w-full items-center justify-center rounded-[8px] border border-dashed border-amber-300/50 bg-[repeating-linear-gradient(45deg,rgba(251,191,36,0.08)_0_6px,transparent_6px_12px)]">
                    <span className="text-lg font-black tracking-widest text-amber-300/90">GP</span>
                  </div>
                </div>

                {/* Front Playing Card Face + Diagonal Specular Sheen */}
                <div style={{ backfaceVisibility: 'hidden' }} className="card-3d-deal relative overflow-hidden rounded-[13px]">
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
                  {!reducedMotion && !turboMode && (
                    <motion.span
                      aria-hidden="true"
                      initial={{ x: '-130%', opacity: 0.75 }}
                      animate={{ x: '170%', opacity: 0 }}
                      transition={{ duration: 0.52, ease: 'easeOut' }}
                      className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/65 to-transparent"
                    />
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Crisp Side Action Cards */}
          <div className="grid w-full max-w-[276px] gap-2.5">
            <button
              type="button"
              disabled={!active}
              onClick={() => guess('higher')}
              className="group flex items-center justify-between rounded-xl border border-emerald-400/35 bg-gradient-to-r from-emerald-950/60 to-[#112230] px-4 py-3.5 text-left transition hover:border-emerald-400 hover:shadow-[0_0_20px_rgba(16,185,129,0.22)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-500/20 text-emerald-400">
                  <ArrowUp className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-black text-white">{odds.higherLabel}</p>
                  <p className="text-[11px] font-semibold text-emerald-300/80 tabular-nums">
                    {(odds.higherProb * 100).toFixed(1)}% chance
                  </p>
                </div>
              </div>
              <span className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-sm font-black text-emerald-300 tabular-nums">
                {odds.higherMult.toFixed(2)}×
              </span>
            </button>

            <button
              type="button"
              disabled={!active}
              onClick={() => guess('lower')}
              className="group flex items-center justify-between rounded-xl border border-amber-400/35 bg-gradient-to-r from-amber-950/55 to-[#112230] px-4 py-3.5 text-left transition hover:border-amber-400 hover:shadow-[0_0_20px_rgba(245,158,11,0.22)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-amber-500/20 text-amber-400">
                  <ArrowDown className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-black text-white">{odds.lowerLabel}</p>
                  <p className="text-[11px] font-semibold text-amber-300/80 tabular-nums">
                    {(odds.lowerProb * 100).toFixed(1)}% chance
                  </p>
                </div>
              </div>
              <span className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-sm font-black text-amber-300 tabular-nums">
                {odds.lowerMult.toFixed(2)}×
              </span>
            </button>
          </div>
        </div>

        {/* Horizontal 3D Card History Strip with Direction Badges (↑ / ↓ / SKIP) */}
        <div className="relative z-10 w-full rounded-xl border border-white/10 bg-[#0b1622]/90 p-3">
          <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
            <span>3D Card History Strip</span>
            <span>A Low (1) → K High (13)</span>
          </div>
          <div className="card-3d-stage no-scrollbar flex items-end gap-2.5 overflow-x-auto pb-1">
            {trail.map((entry, idx) => (
              <motion.div
                key={`${entry.card.id}-${idx}`}
                initial={{ opacity: 0, y: 10, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: turboMode ? 0.08 : 0.2 }}
                style={{ animationDelay: turboMode || reducedMotion ? '0ms' : `${Math.min(idx, 5) * 45}ms` }}
                className="card-3d-deal flex shrink-0 flex-col items-center gap-1.5"
              >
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
                      ? 'bg-[#ed4163]/20 text-[#ff8fa3]'
                      : entry.tag === 'higher'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : entry.tag === 'lower'
                          ? 'bg-amber-500/20 text-amber-300'
                          : entry.tag === 'skip'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {entry.tag === 'start'
                    ? 'START'
                    : entry.tag === 'skip'
                      ? 'SKIP'
                      : entry.tag === 'bust'
                        ? 'BUST'
                        : `${entry.tag === 'higher' ? '↑' : '↓'} ${entry.stepMultiplier?.toFixed(2)}×`}
                </span>
              </motion.div>
            ))}
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Higher ↑ | Lower ↓ | Collect / Skip */}
      <div
        data-mobile-thumb-bar="hilo-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {active ? (
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => guess('higher')}
              className="flex min-h-[44px] flex-col items-center justify-center rounded-xl border border-emerald-400/55 bg-emerald-500/20 px-1.5 py-1 text-emerald-200 active:scale-[0.97]"
            >
              <span className="text-xs font-black leading-tight">Higher ↑</span>
              <span className="text-[9px] font-bold tabular-nums">{odds.higherMult.toFixed(2)}×</span>
            </button>
            <button
              type="button"
              onClick={() => guess('lower')}
              className="flex min-h-[44px] flex-col items-center justify-center rounded-xl border border-amber-400/55 bg-amber-500/20 px-1.5 py-1 text-amber-200 active:scale-[0.97]"
            >
              <span className="text-xs font-black leading-tight">Lower ↓</span>
              <span className="text-[9px] font-bold tabular-nums">{odds.lowerMult.toFixed(2)}×</span>
            </button>
            {streak > 0 ? (
              <button
                type="button"
                onClick={cashOut}
                className="gampo-cta-primary flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1.5 py-1 active:scale-[0.97]"
              >
                <span className="text-[11px] font-black leading-tight">Collect</span>
                <span className="text-[9px] font-black tabular-nums">{formatCredits(livePayout)}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={skipCard}
                className="flex min-h-[44px] flex-col items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-1.5 py-1 text-xs font-extrabold text-[var(--text-secondary)] active:scale-[0.97]"
              >
                <span>Skip</span>
                <span className="text-[9px] opacity-75">Free</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={skipCard}
              className="min-h-[44px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-extrabold text-[var(--text-secondary)] active:scale-[0.97]"
            >
              Skip
            </button>
            <button
              type="button"
              onClick={() => start(dockStake)}
              className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
            >
              <span className="truncate">Deal · {formatCredits(dockStake)}</span>
            </button>
          </div>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="hilo"
        gameTitle="Hi-Lo"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
