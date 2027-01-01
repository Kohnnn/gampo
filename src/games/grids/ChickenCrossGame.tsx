import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Flame, Footprints, Trophy } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'

type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert'

const SETTINGS: Record<Difficulty, { hazard: number; step: number; desc: string }> = {
  Easy: { hazard: 0.12, step: 1.25, desc: '12% lane hazard' },
  Medium: { hazard: 0.2, step: 1.45, desc: '20% lane hazard' },
  Hard: { hazard: 0.29, step: 1.75, desc: '29% lane hazard' },
  Expert: { hazard: 0.4, step: 2.2, desc: '40% lane hazard' },
}

const DIFFICULTY_LIST: readonly Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert']
const TOTAL_LANES = 7

export function ChickenCrossGame() {
  const [stake, setStake] = useState(10)
  const [difficulty, setDifficulty] = useState<Difficulty>('Easy')
  const [active, setActive] = useState(false)
  const [laneIndex, setLaneIndex] = useState(-1)
  const [bustLane, setBustLane] = useState<number | null>(null)
  const [multiplier, setMultiplier] = useState(1)
  const [winBanner, setWinBanner] = useState<{ multiplier: number; payout: number; profit: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const balance = useWalletStore((state) => state.balance)
  const turboMode = useWalletStore((state) => state.turboMode)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const config = SETTINGS[difficulty]

  const laneMultipliers = useMemo(
    () => Array.from({ length: TOTAL_LANES }, (_, i) => round2(1 + (i + 1) * 0.22 * config.step)),
    [config.step],
  )

  const finish = (payout: number, won: boolean, finalMult: number) => {
    const result: BetResult = {
      id: `chickencross-${Date.now()}`,
      game: 'chickencross',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: won ? finalMult : 0,
      won,
      nonce: nextRoll('chickencross:result').nonce,
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setActive(false)
    if (won && payout > 0) {
      setWinBanner({ multiplier: finalMult, payout: round2(payout), profit: round2(payout - stake) })
      if (finalMult >= 2) {
        confetti({ particleCount: 70, spread: 68, origin: { y: 0.58 } })
      }
    } else {
      setWinBanner(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'chickencross')) return
    setStake(safeStake)
    setLaneIndex(-1)
    setBustLane(null)
    setMultiplier(1)
    setWinBanner(null)
    setActive(true)
    playSound('chip')
  }

  const hop = () => {
    if (!active) return
    const nextLane = laneIndex + 1
    const hazard = nextFloat(`chickencross:${difficulty}:${nextLane}:${Date.now()}`) < config.hazard
    playSound('tick')
    if (hazard) {
      playSound('explode')
      setBustLane(nextLane)
      finish(0, false, 0)
      return
    }
    const nextMultiplier = laneMultipliers[nextLane]
    setLaneIndex(nextLane)
    setMultiplier(nextMultiplier)
    if (nextLane >= TOTAL_LANES - 1) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'chickencross', { difficulty, multiplier: nextMultiplier, reason: 'coop' })
      playSound('bigwin')
      finish(payout, true, nextMultiplier)
      return
    }
    playSound('win')
  }

  const cashOut = () => {
    if (!active || laneIndex < 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'chickencross', { difficulty, multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, multiplier)
  }

  const nextMult = laneMultipliers[Math.min(TOTAL_LANES - 1, laneIndex + 1)]
  const canCashOut = active && laneIndex >= 0

  return (
    <GameWorkspace
      game="chickencross"
      onPlay={start}
      activeRound={active}
      onCashOut={canCashOut ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={nextMult}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Difficulty</span>
              <span className="font-bold text-[var(--text-muted)]">{config.desc}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {DIFFICULTY_LIST.map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={active}
                  onClick={() => {
                    playSound('click')
                    setDifficulty(item)
                    setLaneIndex(-1)
                    setBustLane(null)
                    setMultiplier(1)
                  }}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    difficulty === item
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Current
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-primary)]">
                {formatMultiplier(multiplier)}
              </p>
            </div>
            <div className="border-l border-[var(--border)] pl-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Next Lane
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-gold)]">
                {formatMultiplier(nextMult)}
              </p>
            </div>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto flex w-full max-w-3xl flex-col gap-5 py-1">
        {/* Compact Top Multiplier Badge + Recent Results Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <motion.div
            key={multiplier}
            initial={{ scale: 0.9 }}
            animate={{ scale: 1 }}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/12 px-3.5 py-1.5 text-xs font-black text-[var(--accent-primary)] tabular-nums"
          >
            <span>{formatMultiplier(multiplier)}</span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--text-secondary)]">
              Lane {Math.max(0, laneIndex + 1)}/{TOTAL_LANES}
            </span>
          </motion.div>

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

        {/* 7-Lane 3D Beveled Stake Crossing Highway */}
        <div className="relative rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-xl sm:p-5">
          {/* Dashed road lane markers */}
          <div className="grid grid-cols-7 gap-2 sm:gap-2.5">
            {laneMultipliers.map((mult, idx) => {
              const isCleared = idx <= laneIndex
              const isBust = bustLane === idx
              const isNextUp = active && idx === laneIndex + 1
              const isCoop = idx === TOTAL_LANES - 1

              return (
                <motion.button
                  key={idx}
                  type="button"
                  disabled={!isNextUp}
                  onClick={hop}
                  aria-label={`${isCoop ? 'Coop' : `Lane ${idx + 1}`} ${mult.toFixed(2)}x`}
                  initial={false}
                  animate={
                    isCleared || isBust
                      ? { scale: [0.92, 1.05, 1] }
                      : { scale: 1 }
                  }
                  transition={{ duration: turboMode ? 0.08 : 0.2 }}
                  className={`relative flex min-h-[180px] flex-col items-center justify-between overflow-hidden rounded-xl px-1.5 py-3.5 transition-all duration-150 sm:min-h-[210px] ${
                    isBust
                      ? 'border-2 border-[#ed4163] bg-[radial-gradient(circle_at_50%_50%,rgba(237,65,99,0.42),rgba(38,9,18,0.96)_76%)] text-[#ff6b89] shadow-[0_0_24px_rgba(237,65,99,0.45)]'
                      : isCleared
                        ? 'border border-[#00e701]/60 bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.24),rgba(7,24,36,0.95)_78%)] text-[#00e701] shadow-[0_0_18px_rgba(0,231,1,0.22)]'
                        : isNextUp
                          ? 'cursor-pointer border-2 border-[var(--accent-gold)] bg-[#2f4553] text-white shadow-[0_5px_0_#1e3340,0_0_18px_rgba(255,206,0,0.22)] hover:-translate-y-1 hover:bg-[#3a5465] active:translate-y-[2px]'
                          : 'bg-[#2f4553]/80 text-[var(--text-secondary)] shadow-[0_5px_0_#1e3340]/80 opacity-85'
                  }`}
                >
                  {/* Top lane index */}
                  <span className="text-[10px] font-extrabold uppercase tracking-wider opacity-75">
                    {isCoop ? 'Coop' : `L${idx + 1}`}
                  </span>

                  {/* Center status medallion */}
                  <div
                    className={`grid h-11 w-11 place-items-center rounded-full border transition sm:h-12 sm:w-12 ${
                      isBust
                        ? 'border-[#ed4163] bg-[#ed4163]/20 text-[#ff6b89]'
                        : isCleared
                          ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                          : isNextUp
                            ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                            : 'border-white/10 bg-black/25 text-[var(--text-muted)]'
                    }`}
                  >
                    {isBust ? (
                      <Flame className="h-5 w-5" />
                    ) : isCleared ? (
                      <Check className="h-5 w-5" strokeWidth={3} />
                    ) : isCoop ? (
                      <Trophy className="h-5 w-5" />
                    ) : (
                      <Footprints className="h-5 w-5" />
                    )}
                  </div>

                  {/* Bottom multiplier pill */}
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[11px] font-black tabular-nums sm:text-xs ${
                      isCleared
                        ? 'bg-[#00e701]/20 text-[#00e701]'
                        : isNextUp
                          ? 'bg-[var(--accent-gold)] text-[#171204]'
                          : 'bg-black/30 text-[var(--text-primary)]'
                    }`}
                  >
                    {mult.toFixed(2)}×
                  </span>
                </motion.button>
              )
            })}
          </div>

          {/* Floating Stake Win Modal */}
          <AnimatePresence>
            {winBanner && !active && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.2 }}
                onClick={() => setWinBanner(null)}
                className="absolute left-1/2 top-1/2 z-30 flex min-w-[200px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.72),0_0_30px_rgba(0,231,1,0.34)] backdrop-blur-sm"
              >
                <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                  {formatMultiplier(winBanner.multiplier)}
                </span>
                <span className="my-2 h-px w-14 bg-[var(--border)]" aria-hidden="true" />
                <span className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                  +{formatCredits(winBanner.profit)}
                </span>
                <span className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  Return {formatCredits(winBanner.payout)}
                </span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* Direct Tactile Action Row */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={hop}
            disabled={!active}
            className="stake-cta-primary inline-flex items-center gap-2 rounded-xl px-7 py-3 text-sm font-black disabled:opacity-40"
          >
            <Footprints className="h-4 w-4" />
            Hop Next Lane ({formatMultiplier(nextMult)})
          </motion.button>
          {canCashOut && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={cashOut}
              className="rounded-xl border border-[var(--accent-gold)]/70 bg-[var(--accent-gold)]/15 px-6 py-3 text-sm font-black text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/25"
            >
              Collect {formatCredits(round2(stake * multiplier))}
            </motion.button>
          )}
        </div>
      </div>
    </GameWorkspace>
  )
}
