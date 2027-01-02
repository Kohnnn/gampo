import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Dices, Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextInt, nextRoll, shuffle } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-snakes') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}
import { LaneBoard, type Lane } from '../../engines/grid'

const MULTIPLIERS = [1, 1.12, 1.28, 1.5, 1.8, 2.2, 2.8, 3.6, 4.8, 6.4]

export function SnakesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [position, setPosition] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [viperTiles, setViperTiles] = useState<Set<number>>(new Set())
  const [dice, setDice] = useState<[number, number] | null>(null)
  const [rollKey, setRollKey] = useState(0)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [message, setMessage] = useState('Place a practice stake to start the crystal path.')
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const oddsMode = oddsModeStore((state) => state.mode)
  const effectiveMultipliers = useMemo(
    () => MULTIPLIERS.map((value, idx) => (idx === 0 ? 1 : oddsPayoutMultiplier(value, 0.965, oddsMode))),
    [oddsMode],
  )

  const lanes = useMemo<Lane[]>(
    () =>
      effectiveMultipliers.map((value, index) => ({
        label:
          index === 0
            ? 'Start · 1.00×'
            : index === effectiveMultipliers.length - 1
              ? `Nest · ${value}×`
              : viperTiles.has(index)
                ? `Viper ${index}`
                : `Tile ${index} · ${value}×`,
        progress: index <= position ? 1 : 0.12,
        status:
          index < position
            ? 'safe'
            : index === position
              ? 'active'
              : viperTiles.has(index)
                ? 'hazard'
                : 'locked',
        color: viperTiles.has(index) ? 0xed4163 : index === position ? 0xffce00 : 0x00e701,
      })),
    [effectiveMultipliers, position, viperTiles],
  )

  const finish = (payout: number, won: boolean, text: string) => {
    const result: BetResult = {
      id: `snakes-${Date.now()}`,
      game: 'snakes',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: round2(payout / Math.max(0.01, stake)),
      won,
      nonce: nextRoll('snakes:result').nonce,
      roll: nextFloat('snakes:result-roll'),
      createdAt: Date.now(),
    }
    setResults((previous) => [result, ...previous].slice(0, 10))
    setActive(false)
    setMessage(text)
    if (won && payout > 0) {
      setWinBurst(`+${formatCredits(round2(payout))}`)
      const mult = round2(payout / Math.max(0.01, stake))
      if (mult >= getBigWinThreshold('snakes')) {
        setBigWin({ amount: round2(payout), multiplier: mult })
      } else {
        confetti({ particleCount: 75, spread: 70, origin: { y: 0.58 } })
      }
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'snakes')) return
    setBigWin(null)
    setStake(safeStake)
    setPosition(0)
    setMultiplier(1)
    setWinBurst(null)
    const viperCount = oddsMode === 'lucky' ? 2 : 3
    setViperTiles(
      new Set(
        shuffle(
          'snakes:vipers',
          Array.from({ length: MULTIPLIERS.length - 2 }, (_, index) => index + 1),
        ).slice(0, viperCount),
      ),
    )
    setDice(null)
    setActive(true)
    setMessage('Roll the dice to advance along the crystal path.')
    playSound('chip')
  }

  const rollDice = () => {
    if (!active) return
    const first = nextInt('snakes:dice-a', 6) + 1
    const second = nextInt('snakes:dice-b', 6) + 1
    setDice([first, second])
    setRollKey((k) => k + 1)
    playSound('tick')
    const nextPosition = Math.min(MULTIPLIERS.length - 1, position + Math.max(1, Math.ceil((first + second) / 3)))
    const viper = viperTiles.has(nextPosition) && nextPosition < MULTIPLIERS.length - 1
    if (viper) {
      playSound('explode')
      setPosition(nextPosition)
      finish(0, false, 'A viper tile ended the practice run. Start another path when ready.')
      return
    }
    const nextMultiplier = effectiveMultipliers[nextPosition]
    setPosition(nextPosition)
    setMultiplier(nextMultiplier)
    if (nextPosition === MULTIPLIERS.length - 1) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'snakes', { multiplier: nextMultiplier, reason: 'nest' })
      playSound('bigwin')
      finish(payout, true, `Nest reached! ${formatCredits(payout)} returned.`)
      return
    }
    playSound('win')
    setMessage(`Safe tile ${nextPosition}! Current return ${formatCredits(round2(stake * nextMultiplier))}.`)
  }

  const cashOut = () => {
    if (!active || position === 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'snakes', { multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Path secured at ${formatMultiplier(multiplier)}.`)
  }

  useGameSpacebar(
    () => {
      if (bigWin) {
        setBigWin(null)
        return
      }
      if (active) {
        rollDice()
        return
      }
      start(readDockStake(stake))
    },
    true,
    {
      onShiftTrigger: () => {
        if (active && position > 0) cashOut()
      },
    },
  )

  return (
    <GameWorkspace
      game="snakes"
      onPlay={start}
      activeRound={active}
      onCashOut={position > 0 ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={effectiveMultipliers[Math.min(effectiveMultipliers.length - 1, position + 1)]}
      results={results}
      betDockChildren={
        <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
          <span className="text-[var(--text-muted)]">Current Step</span>
          <strong className="font-black text-[var(--accent-primary)] tabular-nums">
            {position}/{MULTIPLIERS.length - 1} · {formatMultiplier(multiplier)}
          </strong>
        </div>
      }
    >
      <div className="relative mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <motion.span
            key={multiplier}
            initial={{ scale: 0.9 }}
            animate={{ scale: 1 }}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/12 px-3.5 py-1 text-xs font-black text-[var(--accent-primary)] tabular-nums"
          >
            {formatMultiplier(multiplier)} · Tile {position}
          </motion.span>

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

        {/* Step Progress Multiplier Strip */}
        <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
          {effectiveMultipliers.map((m, idx) => {
            const isHere = idx === position
            const isViper = viperTiles.has(idx)
            const passed = idx < position
            return (
              <motion.div
                key={idx}
                animate={isHere ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                className={`rounded-lg border py-1 text-center text-[10px] font-black tabular-nums ${
                  isHere
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                    : isViper
                      ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-[#ff8fa3]'
                      : passed
                        ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-muted)]'
                }`}
              >
                {isViper ? '⚠' : `${m}×`}
              </motion.div>
            )
          })}
        </div>

        <LaneBoard
          lanes={lanes}
          activeLane={position}
          cashOutLabel={active ? `Collect ${formatMultiplier(multiplier)}` : 'Collect Return'}
          onCashOut={active && position > 0 ? cashOut : undefined}
        />

        <div className="flex flex-wrap items-center justify-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={rollDice}
            disabled={!active}
            className="stake-cta-primary inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-black disabled:opacity-40"
          >
            <Dices className="h-4 w-4" />
            Roll 2 Dice
          </motion.button>
          <motion.div
            key={rollKey}
            initial={rollKey > 0 ? { rotate: -12, scale: 0.85 } : false}
            animate={{ rotate: 0, scale: 1 }}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] tabular-nums"
          >
            Dice: {dice ? `${dice[0]} + ${dice[1]} (${dice[0] + dice[1]})` : '—'}
          </motion.div>
        </div>

        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/15 px-4 py-1.5 text-xs font-black text-[var(--accent-primary)]"
              >
                <Sparkles className="h-4 w-4" /> Crystal Path Won · {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]" aria-live="polite">
          {message}
        </p>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="snakes"
        gameTitle="Snakes"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
