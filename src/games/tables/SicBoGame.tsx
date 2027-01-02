import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Crown, Dices, Flame, Snowflake, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { ChipStack, DiceDome } from '../../engines/table'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

export interface SicBoBetOption {
  readonly id: string
  readonly label: string
  readonly subtitle: string
  readonly multiplier: number
  readonly group: 'outside' | 'combo' | 'total'
  readonly targetTotal?: number
}

const OUTSIDE_BETS: readonly SicBoBetOption[] = [
  { id: 'small', label: 'Small', subtitle: '4–10 (no triple)', multiplier: 2, group: 'outside' },
  { id: 'big', label: 'Big', subtitle: '11–17 (no triple)', multiplier: 2, group: 'outside' },
  { id: 'odd', label: 'Odd', subtitle: 'Odd sum (no triple)', multiplier: 2, group: 'outside' },
  { id: 'even', label: 'Even', subtitle: 'Even sum (no triple)', multiplier: 2, group: 'outside' },
]

const COMBO_BETS: readonly SicBoBetOption[] = [
  { id: 'any-double', label: 'Any Double', subtitle: 'Two+ matching dice', multiplier: 2, group: 'combo' },
  { id: 'any-triple', label: 'Any Triple', subtitle: 'All 3 dice match', multiplier: 30, group: 'combo' },
]

const TOTAL_MULTIPLIERS: Record<number, number> = {
  4: 60,
  5: 30,
  6: 18,
  7: 12,
  8: 8,
  9: 6,
  10: 6,
  11: 6,
  12: 6,
  13: 8,
  14: 12,
  15: 18,
  16: 30,
  17: 60,
}

// Combinatorial ways out of 216 for 3d6 sums 4..17
const SUM_WAYS: Record<number, number> = {
  4: 3, 5: 6, 6: 10, 7: 15, 8: 21, 9: 25, 10: 27, 11: 27, 12: 25, 13: 21, 14: 15, 15: 10, 16: 6, 17: 3,
}

const EXACT_TOTAL_BETS: readonly SicBoBetOption[] = Array.from({ length: 14 }, (_, idx) => {
  const total = idx + 4
  const mult = TOTAL_MULTIPLIERS[total]
  return {
    id: `total-${total}`,
    label: `Total ${total}`,
    subtitle: `Exact sum ${total}`,
    multiplier: mult,
    group: 'total',
    targetTotal: total,
  }
})

const ALL_BETS: readonly SicBoBetOption[] = [...OUTSIDE_BETS, ...COMBO_BETS, ...EXACT_TOTAL_BETS]

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-sicbo') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function evaluateSicBoBet(bet: SicBoBetOption, dice: [number, number, number]): boolean {
  const total = dice[0] + dice[1] + dice[2]
  const isTriple = dice[0] === dice[1] && dice[1] === dice[2]
  const hasDouble = new Set(dice).size < 3

  switch (bet.id) {
    case 'small':
      return total >= 4 && total <= 10 && !isTriple
    case 'big':
      return total >= 11 && total <= 17 && !isTriple
    case 'odd':
      return total % 2 === 1 && !isTriple
    case 'even':
      return total % 2 === 0 && !isTriple
    case 'any-double':
      return hasDouble
    case 'any-triple':
      return isTriple
    default:
      return bet.targetTotal !== undefined && total === bet.targetTotal
  }
}

interface RollRecord {
  dice: [number, number, number]
  total: number
  isTriple: boolean
}

/** Crisp gold Macau casino chip marker placed on the active betting zone with win-chip pulse */
function ActiveGoldChip({ won = false }: { won?: boolean }) {
  return (
    <motion.span
      initial={{ scale: 0.5, y: -8, opacity: 0 }}
      animate={
        won
          ? {
              scale: [1, 1.24, 1.05],
              y: 0,
              opacity: 1,
              boxShadow: [
                '0 3px 10px rgba(251,191,36,0.65)',
                '0 0 24px rgba(0,231,1,0.95)',
                '0 3px 14px rgba(251,191,36,0.8)',
              ],
            }
          : { scale: 1, y: 0, opacity: 1 }
      }
      transition={won ? { duration: 0.65, repeat: 1 } : { type: 'spring', stiffness: 400, damping: 20 }}
      aria-hidden="true"
      className={`pointer-events-none absolute -right-1.5 -top-1.5 z-20 flex h-6 w-6 items-center justify-center rounded-full border-2 border-dashed text-[9px] font-black text-[#1d1202] ${
        won
          ? 'border-white bg-gradient-to-br from-[#86efac] via-[#fde047] to-[#f59e0b]'
          : 'border-amber-100 bg-gradient-to-br from-amber-300 via-yellow-500 to-amber-700 shadow-[0_3px_10px_rgba(251,191,36,0.65)]'
      }`}
    >
      GC
    </motion.span>
  )
}

export function SicBoGame() {
  const [selectedId, setSelectedId] = useState<string>('small')
  const [activeStake, setActiveStake] = useState(10)
  const [dice, setDice] = useState<[number, number, number]>([1, 4, 6])
  const [rollCount, setRollCount] = useState(0)
  const [winStreak, setWinStreak] = useState(0)
  const [rollHistory, setRollHistory] = useState<RollRecord[]>([])
  const rollSeqRef = useRef(0)
  const [outcomeTone, setOutcomeTone] = useState<'idle' | 'win' | 'lose'>('idle')
  const [message, setMessage] = useState('Place your Macau gold chip on the felt and shake the dome')
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const oddsMode = oddsModeStore((s) => s.mode)

  const scaleMult = useCallback(
    (base: number) => oddsPayoutMultiplier(base, 0.97, oddsMode),
    [oddsMode],
  )

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const baseSelectedBet = ALL_BETS.find((bet) => bet.id === selectedId) ?? OUTSIDE_BETS[0]
  const selectedBet = useMemo(
    () => ({ ...baseSelectedBet, multiplier: scaleMult(baseSelectedBet.multiplier) }),
    [baseSelectedBet, scaleMult],
  )
  const currentTotal = dice[0] + dice[1] + dice[2]
  const isTriple = dice[0] === dice[1] && dice[1] === dice[2]

  // Hot / Cold Sum Probability Ribbon telemetry from recent rolls
  const sumTelemetry = useMemo(() => {
    const counts = new Map<number, number>()
    let bigCount = 0
    let smallCount = 0
    let tripleCount = 0
    for (const r of rollHistory) {
      counts.set(r.total, (counts.get(r.total) ?? 0) + 1)
      if (r.isTriple) tripleCount += 1
      else if (r.total >= 11) bigCount += 1
      else if (r.total >= 4) smallCount += 1
    }
    const maxHits = Math.max(1, ...Array.from(counts.values()))
    const n = rollHistory.length
    const bigPct = n > 0 ? Math.round((bigCount / n) * 100) : 49
    const smallPct = n > 0 ? Math.round((smallCount / n) * 100) : 49
    const triplePct = n > 0 ? Math.round((tripleCount / n) * 100) : 3
    return { counts, maxHits, bigPct, smallPct, triplePct, sampleCount: n }
  }, [rollHistory])

  const resolveRoll = useCallback(
    (values: [number, number, number], stake = activeStake): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, 'sicbo')) return null
      setBigWin(null)

      setDice(values)
      rollSeqRef.current += 1
      setRollCount(rollSeqRef.current)

      const total = values[0] + values[1] + values[2]
      const triple = values[0] === values[1] && values[1] === values[2]
      setRollHistory((prev) => [{ dice: values, total, isTriple: triple }, ...prev].slice(0, 30))

      const won = evaluateSicBoBet(selectedBet, values)
      const payout = won ? round2(stake * selectedBet.multiplier) : 0
      setWinStreak((prev) => (won ? prev + 1 : 0))

      if (won) {
        creditReturn(payout, 'sicbo', {
          field: selectedBet.label,
          total,
          multiplier: selectedBet.multiplier,
        })
        setOutcomeTone('win')
        setMessage(
          `${selectedBet.label} hits on ${values.join('-')} (Total ${total}) · +${formatCredits(payout)} payout`,
        )
        if (selectedBet.multiplier >= getBigWinThreshold('sicbo')) {
          setBigWin({ amount: payout, multiplier: selectedBet.multiplier })
          triggerHaptic('bigWin')
          playSound('bigwin')
        } else {
          triggerHaptic('win')
          playSound('win')
        }
      } else {
        setOutcomeTone('lose')
        setMessage(`Rolled ${values.join('-')} (Total ${total}) · ${selectedBet.label} missed`)
        triggerHaptic('tap')
        playSound('lose')
      }

      const net = round2(payout - stake)
      const result: BetResult = {
        id: `sicbo-${Date.now()}-${rollSeqRef.current}`,
        game: 'sicbo',
        stake,
        payout,
        net,
        multiplier: won ? selectedBet.multiplier : 0,
        won,
        createdAt: Date.now(),
        meta: { field: selectedBet.label, dice: values, total },
      }
      setResults((current) => [result, ...current].slice(0, 8))
      return { profit: net, won }
    },
    [activeStake, creditReturn, placeStake, selectedBet],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      setActiveStake(stake)
      resolveRoll(
        [
          nextInt('sicbo:bet:1', 6) + 1,
          nextInt('sicbo:bet:2', 6) + 1,
          nextInt('sicbo:bet:3', 6) + 1,
        ],
        stake,
      )
    },
    [resolveRoll],
  )

  const handleAutoTick = useCallback(async () => {
    const tickStake = readDockStake(activeStake)
    setActiveStake(tickStake)
    const outcome = resolveRoll(
      [
        nextInt('sicbo:auto:1', 6) + 1,
        nextInt('sicbo:auto:2', 6) + 1,
        nextInt('sicbo:auto:3', 6) + 1,
      ],
      tickStake,
    )
    return outcome ?? { profit: 0, won: false }
  }, [activeStake, resolveRoll])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake(activeStake))
  }, true)

  return (
    <GameWorkspace
      game="sicbo"
      onPlay={handlePlay}
      results={results}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={selectedBet.multiplier}
      turboMode={turboMode}
      stake={activeStake}
      onStakeChange={setActiveStake}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="rounded-xl border border-amber-400/45 bg-gradient-to-br from-emerald-950/80 to-amber-950/40 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300">
                Active Gold Chip
              </span>
              <span className="rounded-md bg-amber-400 px-2 py-0.5 text-xs font-black text-[#1a1102]">
                {selectedBet.multiplier}×
              </span>
            </div>
            <p className="mt-1 text-base font-black text-white">{selectedBet.label}</p>
            <p className="text-[11px] text-emerald-200/75">{selectedBet.subtitle}</p>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {[...OUTSIDE_BETS, ...COMBO_BETS].map((bet) => (
              <button
                key={bet.id}
                type="button"
                onClick={() => {
                  setSelectedId(bet.id)
                  playSound('chip')
                  triggerHaptic('tap')
                }}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  selectedId === bet.id
                    ? 'border-amber-400 bg-amber-400/20 text-white'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <span>{bet.label}</span>
                <strong className="text-amber-300">{scaleMult(bet.multiplier)}×</strong>
              </button>
            ))}
          </div>
        </div>
      }
    >
      {/* Macau Obsidian-Gold VIP Hazard Felt */}
      <div className="relative flex min-h-[520px] w-full flex-col items-center justify-between gap-4 overflow-x-clip overflow-y-hidden rounded-3xl border-2 border-amber-400/55 bg-[radial-gradient(ellipse_at_50%_22%,#0f513b_0%,#072b20_48%,#051513_82%,#04090f_100%)] p-3.5 shadow-[inset_0_1px_0_rgba(254,240,138,0.34),inset_0_0_54px_rgba(0,0,0,0.62),0_24px_60px_rgba(0,0,0,0.68)] sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-500/40 via-yellow-200 to-amber-500/40"
        />
        {/* Ornate Macau Double Gold Inner Trim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2.5 rounded-2xl border border-amber-300/30 shadow-[inset_0_0_24px_rgba(251,191,36,0.08)]"
        />
        {/* Winning Spotlight Overhead Beam */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-56 transition-opacity duration-300"
          style={{
            opacity: outcomeTone === 'win' ? 0.9 : 0.35,
            background:
              outcomeTone === 'win'
                ? 'radial-gradient(ellipse at 50% 0%, rgba(251,191,36,0.28) 0%, rgba(0,231,1,0.16) 42%, transparent 74%)'
                : 'radial-gradient(ellipse at 50% 0%, rgba(251,191,36,0.14) 0%, transparent 70%)',
          }}
        />

        {/* Top VIP Macau Crest + Status + Streak + Recent Totals */}
        <div className="relative z-10 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-400/15 px-3 py-1 text-[10px] font-black uppercase tracking-[0.22em] text-amber-300">
              <Crown className="h-3 w-3" />
              Macau VIP Felt
            </span>
            {winStreak > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-400/20 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums">
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}×
              </span>
            )}
            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                outcomeTone === 'win'
                  ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                  : outcomeTone === 'lose'
                    ? 'border-[#ed4163]/50 bg-[#ed4163]/15 text-[#ff8fa3]'
                    : 'border-amber-300/25 bg-black/35 text-emerald-100/85'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span>{message}</span>
            </div>
          </div>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[#00e701] text-[#051a05]'
                    : 'border border-amber-400/25 bg-black/40 text-emerald-100'
                }`}
              >
                {Number(item.meta?.total ?? 0)}
              </span>
            ))}
          </div>
        </div>

        {/* Glass Dice Dome Framed by Gold-Trimmed Telemetry Pods & Bounce Energy */}
        <div className="relative z-10 flex w-full max-w-3xl flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="flex w-full items-center justify-center gap-3 rounded-2xl border border-amber-400/35 bg-black/35 px-4 py-3 backdrop-blur-sm sm:w-auto sm:justify-start">
            <ChipStack value={25} count={3} />
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-300/75">
                Selected Zone
              </p>
              <p className="text-base font-black text-amber-300">
                {selectedBet.label}{' '}
                <span className="text-[#00e701]">{selectedBet.multiplier}×</span>
              </p>
            </div>
          </div>

          {/* Kinetic Dice-Roll Bounce Energy Pedestal */}
          <div className="relative flex items-center justify-center">
            {/* Expanding golden-emerald shockwave ring on every roll */}
            <AnimatePresence>
              {rollCount > 0 && !reducedMotion && (
                <motion.span
                  key={`dome-pulse-${rollCount}`}
                  aria-hidden="true"
                  initial={{ opacity: 0.9, scale: 0.78 }}
                  animate={{ opacity: 0, scale: 1.38 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: turboMode ? 0.28 : 0.72, ease: 'easeOut' }}
                  className={`pointer-events-none absolute inset-0 rounded-full border-2 ${
                    isTriple
                      ? 'border-amber-300 shadow-[0_0_32px_rgba(251,191,36,0.85)]'
                      : outcomeTone === 'win'
                        ? 'border-[#00e701] shadow-[0_0_26px_rgba(0,231,1,0.7)]'
                        : 'border-amber-400/70 shadow-[0_0_20px_rgba(251,191,36,0.4)]'
                  }`}
                />
              )}
            </AnimatePresence>

            <motion.div
              key={`dome-bounce-${rollCount}`}
              animate={
                rollCount > 0 && !reducedMotion
                  ? {
                      y: turboMode ? [0, -4, 0] : [0, -8, 2, -3, 0],
                      scale: turboMode ? [1, 1.03, 1] : [1, 1.055, 0.985, 1.02, 1],
                    }
                  : { y: 0, scale: 1 }
              }
              transition={{ duration: reducedMotion ? 0 : turboMode ? 0.18 : 0.52, ease: [0.22, 1, 0.36, 1] }}
              className={`rounded-full p-1 transition-all ${
                isTriple && rollCount > 0
                  ? 'ring-2 ring-amber-300 shadow-[0_0_42px_rgba(251,191,36,0.58)]'
                  : outcomeTone === 'win' && rollCount > 0
                    ? 'ring-2 ring-[#00e701]/80 shadow-[0_0_36px_rgba(0,231,1,0.34)]'
                    : 'ring-2 ring-amber-400/45 shadow-[0_0_32px_rgba(251,191,36,0.22)]'
              }`}
            >
              <DiceDome values={dice} rollKey={rollCount} turbo={turboMode} onRoll={(values) => resolveRoll(values)} />
            </motion.div>
          </div>

          {/* Glowing Winning Sum & Triple Highlight Ring Telemetry Pod */}
          <motion.div
            key={`sum-pod-${rollCount}`}
            animate={
              rollCount > 0 && !reducedMotion
                ? { scale: isTriple ? [0.92, 1.08, 1] : [0.95, 1.04, 1] }
                : { scale: 1 }
            }
            transition={{ duration: reducedMotion ? 0 : 0.32 }}
            className={`relative flex w-full items-center justify-center gap-3 rounded-2xl border px-4 py-3 backdrop-blur-sm transition sm:w-auto sm:justify-start ${
              isTriple && rollCount > 0
                ? 'border-amber-300 bg-gradient-to-br from-amber-500/25 via-rose-500/15 to-black/50 ring-2 ring-amber-300/75 shadow-[0_0_34px_rgba(251,191,36,0.55)]'
                : rollCount > 0 && outcomeTone === 'win'
                  ? 'border-[#00e701] bg-[#00e701]/14 ring-2 ring-[#00e701]/55 shadow-[0_0_28px_rgba(0,231,1,0.38)]'
                  : 'border-amber-400/35 bg-black/35'
            }`}
          >
            {isTriple && rollCount > 0 && !reducedMotion && (
              <motion.span
                aria-hidden="true"
                animate={{ opacity: [0.45, 1, 0.45], scale: [0.98, 1.04, 0.98] }}
                transition={{ duration: 1.2, repeat: Infinity }}
                className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-amber-300/80"
              />
            )}
            <span
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                isTriple && rollCount > 0
                  ? 'border-amber-200 bg-amber-400/30 text-amber-200'
                  : 'border-amber-400/40 bg-amber-400/15 text-amber-300'
              }`}
            >
              <Dices className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-300/75">
                {isTriple && rollCount > 0 ? 'Triple Strike!' : 'Dice Sum'}
              </p>
              <p className="text-xl font-black text-white tabular-nums">
                {currentTotal}
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-black ${
                    isTriple
                      ? 'bg-amber-300 text-[#1a1102]'
                      : 'bg-amber-400/15 text-amber-300'
                  }`}
                >
                  {isTriple ? `TRIPLE ${dice[0]}` : currentTotal <= 10 ? 'SMALL' : 'BIG'}
                </span>
              </p>
              <p className="mt-0.5 text-[10px] font-bold text-emerald-200/75 tabular-nums">
                {dice[0]} + {dice[1]} + {dice[2]}
              </p>
            </div>
          </motion.div>
        </div>

        {/* Hot / Cold Sum Probability Ribbon (4..17 + Big/Small/Triple live stats) */}
        <div className="relative z-10 w-full max-w-3xl rounded-xl border border-amber-400/25 bg-black/35 p-2.5 backdrop-blur-sm">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em]">
            <span className="inline-flex items-center gap-1.5 text-amber-200/85">
              <Flame className="h-3 w-3 text-orange-400" />
              Hot / Cold Sum Ribbon ({sumTelemetry.sampleCount > 0 ? `${sumTelemetry.sampleCount} rolls` : '3d6 Theory'})
            </span>
            <div className="flex items-center gap-2 tabular-nums">
              <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-emerald-300">
                Small {sumTelemetry.smallPct}%
              </span>
              <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-300">
                Big {sumTelemetry.bigPct}%
              </span>
              <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-rose-300">
                Triple {sumTelemetry.triplePct}%
              </span>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 sm:grid-cols-14">
            {Array.from({ length: 14 }, (_, idx) => {
              const sum = idx + 4
              const hits = sumTelemetry.counts.get(sum) ?? 0
              const probPct = round2((SUM_WAYS[sum] / 216) * 100)
              const isHot = sumTelemetry.sampleCount >= 3 && hits >= Math.max(2, sumTelemetry.maxHits)
              const isCold = sumTelemetry.sampleCount >= 5 && hits === 0
              const isLatest = rollCount > 0 && currentTotal === sum
              return (
                <button
                  key={sum}
                  type="button"
                  onClick={() => {
                    setSelectedId(`total-${sum}`)
                    playSound('chip')
                    triggerHaptic('tap')
                  }}
                  title={`Sum ${sum}: ${probPct}% odds · ${hits} recent hit${hits === 1 ? '' : 's'}`}
                  className={`flex flex-col items-center rounded-lg border py-1 text-center transition ${
                    isLatest
                      ? 'border-[#00e701] bg-[#00e701]/25 text-white'
                      : isHot
                        ? 'border-orange-400/60 bg-orange-500/20 text-orange-200'
                        : isCold
                          ? 'border-sky-400/35 bg-sky-500/10 text-sky-300/80'
                          : 'border-white/10 bg-white/[0.04] text-emerald-100/75 hover:border-amber-400/45'
                  }`}
                >
                  <span className="text-[11px] font-black leading-none tabular-nums">{sum}</span>
                  <span className="mt-0.5 flex items-center justify-center text-[8px] font-bold tabular-nums opacity-80">
                    {isHot ? (
                      <Flame className="h-2.5 w-2.5 text-orange-400" />
                    ) : isCold ? (
                      <Snowflake className="h-2.5 w-2.5 text-sky-300" />
                    ) : (
                      `${hits}`
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Grouped Macau Felt Betting Board with Gold Chips & Glowing Winning Sum / Triple Rings */}
        <div className="relative z-10 w-full max-w-3xl space-y-3 rounded-2xl border border-amber-400/35 bg-[#052017]/85 p-3.5 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)]">
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-amber-300/75">
              Outside &amp; Combination Zones
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
              {[...OUTSIDE_BETS, ...COMBO_BETS].map((bet) => {
                const active = selectedId === bet.id
                const justHit = rollCount > 0 && evaluateSicBoBet(bet, dice)
                const isTripleZoneHit = bet.id === 'any-triple' && justHit && isTriple
                return (
                  <motion.button
                    key={bet.id}
                    type="button"
                    animate={justHit && !reducedMotion ? { scale: [1, 1.05, 1] } : { scale: 1 }}
                    transition={justHit && !reducedMotion ? { duration: 0.42, repeat: 1 } : undefined}
                    onClick={() => {
                      setSelectedId(bet.id)
                      playSound('chip')
                    }}
                    className={`relative flex flex-col items-center justify-center rounded-xl border px-2.5 py-2.5 text-center transition ${
                      isTripleZoneHit
                        ? 'border-amber-300 bg-gradient-to-b from-amber-400/35 to-rose-500/20 text-white ring-2 ring-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.65)]'
                        : active && justHit
                          ? 'border-[#00e701] bg-[#00e701]/25 text-white ring-2 ring-[#00e701] shadow-[0_0_28px_rgba(0,231,1,0.52)]'
                          : active
                            ? 'border-amber-400 bg-amber-400/20 text-white shadow-[0_0_18px_rgba(251,191,36,0.3)]'
                            : justHit
                              ? 'border-[#00e701]/80 bg-[#00e701]/16 text-[#00e701] ring-1 ring-[#00e701]/70 shadow-[0_0_20px_rgba(0,231,1,0.32)]'
                              : 'border-amber-300/20 bg-emerald-950/60 text-emerald-100/80 hover:border-amber-400/55 hover:text-white'
                    }`}
                  >
                    {justHit && !reducedMotion && (
                      <motion.span
                        key={`zone-ring-${bet.id}-${rollCount}`}
                        aria-hidden="true"
                        initial={{ opacity: 0.9, scale: 0.94 }}
                        animate={{ opacity: [0.85, 0.25, 0.85], scale: [0.99, 1.03, 0.99] }}
                        transition={{ duration: 1.25, repeat: Infinity }}
                        className={`pointer-events-none absolute -inset-0.5 rounded-xl border-2 ${
                          isTripleZoneHit ? 'border-amber-300' : 'border-[#00e701]/80'
                        }`}
                      />
                    )}
                    {justHit && (
                      <span
                        className={`absolute left-1.5 top-1 rounded px-1 py-0.5 text-[7px] font-black tracking-wider uppercase ${
                          isTripleZoneHit
                            ? 'bg-amber-300 text-[#1a1102]'
                            : 'bg-[#00e701] text-[#051a05]'
                        }`}
                      >
                        {isTripleZoneHit ? 'TRIPLE' : 'HIT'}
                      </span>
                    )}
                    {active && <ActiveGoldChip won={justHit} />}
                    <span className="text-xs font-extrabold">{bet.label}</span>
                    <span
                      className={`mt-1 rounded-full px-2 py-0.5 text-[10px] font-black tabular-nums ${
                        active
                          ? 'bg-amber-400 text-[#1a1102]'
                          : justHit
                            ? 'bg-[#00e701] text-[#051a05]'
                            : 'bg-black/40 text-amber-300'
                      }`}
                    >
                      {scaleMult(bet.multiplier)}×
                    </span>
                  </motion.button>
                )
              })}
            </div>
          </div>

          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-amber-300/75">
              Exact Totals (4 – 17)
            </p>
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {EXACT_TOTAL_BETS.map((bet) => {
                const active = selectedId === bet.id
                const justHit = rollCount > 0 && currentTotal === bet.targetTotal
                return (
                  <motion.button
                    key={bet.id}
                    type="button"
                    animate={justHit && !reducedMotion ? { scale: [1, 1.09, 1] } : { scale: 1 }}
                    transition={justHit && !reducedMotion ? { duration: 0.42, repeat: 1 } : undefined}
                    onClick={() => {
                      setSelectedId(bet.id)
                      playSound('chip')
                    }}
                    className={`relative flex flex-col items-center justify-center rounded-xl border py-2 transition ${
                      active && justHit
                        ? 'border-[#00e701] bg-[#00e701]/30 text-white ring-2 ring-[#00e701] shadow-[0_0_26px_rgba(0,231,1,0.58)]'
                        : active
                          ? 'border-amber-400 bg-amber-400/25 text-white shadow-[0_0_16px_rgba(251,191,36,0.28)]'
                          : justHit
                            ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] ring-2 ring-amber-300/80 shadow-[0_0_22px_rgba(0,231,1,0.42)]'
                            : 'border-amber-300/20 bg-emerald-950/60 text-emerald-100/80 hover:border-amber-400/55'
                    }`}
                  >
                    {justHit && !reducedMotion && (
                      <motion.span
                        key={`total-ring-${bet.targetTotal}-${rollCount}`}
                        aria-hidden="true"
                        initial={{ opacity: 0.95, scale: 0.85 }}
                        animate={{ opacity: [0.9, 0.25, 0.9], scale: [1, 1.06, 1] }}
                        transition={{ duration: 1.15, repeat: Infinity }}
                        className="pointer-events-none absolute -inset-0.5 rounded-xl border-2 border-amber-300/90"
                      />
                    )}
                    {active && <ActiveGoldChip won={justHit} />}
                    <span className="text-sm font-black leading-none tabular-nums">{bet.targetTotal}</span>
                    <span className="mt-1 text-[10px] font-bold text-amber-300 tabular-nums">
                      {scaleMult(bet.multiplier)}×
                    </span>
                  </motion.button>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Small | Big | Triple + Roll CTA */}
      <div
        data-mobile-thumb-bar="sicbo-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'small', label: 'Small', mult: `${scaleMult(2)}×` },
              { id: 'big', label: 'Big', mult: `${scaleMult(2)}×` },
              { id: 'any-triple', label: 'Triple', mult: `${scaleMult(30)}×` },
            ] as const
          ).map((pick) => (
            <button
              key={pick.id}
              type="button"
              onClick={() => {
                setSelectedId(pick.id)
                triggerHaptic('tap')
                playSound('chip')
              }}
              className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] font-black transition active:scale-[0.97] ${
                selectedId === pick.id
                  ? 'border-amber-400 bg-amber-400/20 text-amber-200 ring-1 ring-amber-400'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              <span>{pick.label}</span>
              <span className="text-[10px] text-amber-300 tabular-nums">{pick.mult}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('spinKick')
            handlePlay(activeStake)
          }}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
        >
          <Dices className="h-4 w-4 shrink-0" />
          <span className="truncate">
            Roll {selectedBet.label} · {formatCredits(activeStake)}
          </span>
        </button>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="sicbo"
        gameTitle="Sic Bo"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
