import { useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Dices, Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextInt, nextRoll, shuffle } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { SNAKES_MULTIPLIERS, snakesStepFromDice } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { LaneBoard, type Lane } from '../../engines/grid'

const MULTIPLIERS = SNAKES_MULTIPLIERS

export function SnakesGame() {
  const [stake, setStake] = useState(10)
  const [active, setActive] = useState(false)
  const [position, setPosition] = useState(0)
  const [multiplier, setMultiplier] = useState(1)
  const [viperTiles, setViperTiles] = useState<Set<number>>(new Set())
  const [dice, setDice] = useState<[number, number] | null>(null)
  const [rollKey, setRollKey] = useState(0)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [message, setMessage] = useState('Place a practice stake to start the crystal path.')
  const [results, setResults] = useState<BetResult[]>([])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)

  const lanes = useMemo<Lane[]>(
    () =>
      MULTIPLIERS.map((value, index) => {
        const showViper = !active && viperTiles.has(index)
        return {
          label:
            index === 0
              ? 'Start · 1.00×'
              : index === MULTIPLIERS.length - 1
                ? `Nest · ${value}×`
                : showViper
                  ? `Viper ${index}`
                  : `Tile ${index} · ${value}×`,
          progress: index <= position ? 1 : 0.12,
          status:
            index < position
              ? 'safe'
              : index === position
                ? showViper
                  ? 'hazard'
                  : 'active'
                : showViper
                  ? 'hazard'
                  : 'locked',
          color: showViper ? 0xed4163 : index === position ? 0xffce00 : 0x00e701,
        }
      }),
    [active, position, viperTiles],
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
      confetti({ particleCount: 75, spread: 70, origin: { y: 0.58 } })
    } else {
      setWinBurst(null)
    }
  }

  const start = (amount: number) => {
    const safeStake = Math.max(1, Math.min(amount, balance))
    if (!placeStake(safeStake, 'snakes')) return
    setStake(safeStake)
    setPosition(0)
    setMultiplier(1)
    setWinBurst(null)
    setViperTiles(
      new Set(
        shuffle(
          'snakes:vipers',
          Array.from({ length: MULTIPLIERS.length - 2 }, (_, index) => index + 1),
        ).slice(0, 3),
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
    const nextPosition = Math.min(MULTIPLIERS.length - 1, position + snakesStepFromDice(first, second))
    const viper = viperTiles.has(nextPosition) && nextPosition < MULTIPLIERS.length - 1
    if (viper) {
      playSound('explode')
      setPosition(nextPosition)
      finish(0, false, 'A viper tile ended the practice run. Start another path when ready.')
      return
    }
    const nextMultiplier = MULTIPLIERS[nextPosition]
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

  return (
    <GameWorkspace
      game="snakes"
      onPlay={start}
      activeRound={active}
      onCashOut={position > 0 ? cashOut : undefined}
      supportsAuto={false}
      results={results}
      betDockChildren={<p className="text-xs text-[#7f94a8]">Roll two dice to advance tiles. Dodge viper hazards and collect anytime.</p>}
    >
      <div className="relative space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e] p-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#00e701]">Snakes &amp; Multipliers</p>
            <p className="mt-1 text-sm text-[#b1bad3]">Roll two dice, climb the crystal path, and choose when to collect.</p>
          </div>
          <motion.div
            key={multiplier}
            initial={{ scale: 0.82 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 360, damping: 18 }}
            className="rounded-xl border border-[#00e701]/40 bg-[#00e701]/10 px-4 py-2 text-right"
          >
            <p className="text-[10px] font-bold uppercase text-[#7f94a8]">Current Multiplier</p>
            <p className="text-2xl font-black text-[#00e701] tabular-nums">{formatMultiplier(multiplier)}</p>
          </motion.div>
        </div>

        {/* Step Progress Multiplier Strip */}
        <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
          {MULTIPLIERS.map((m, idx) => {
            const isHere = idx === position
            const isViper = !active && viperTiles.has(idx)
            const passed = idx < position
            return (
              <motion.div
                key={idx}
                animate={isHere ? { scale: [1, 1.1, 1] } : { scale: 1 }}
                className={`rounded-lg border py-1 text-center text-[10px] font-black tabular-nums ${
                  isHere
                    ? 'border-[#ffce00] bg-[#ffce00]/20 text-[#ffce00]'
                    : isViper
                      ? 'border-[#ed4163]/50 bg-[#ed4163]/15 text-[#ff8fa3]'
                      : passed
                        ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701]'
                        : 'border-[#2f4553] bg-[#0f212e] text-[#7f94a8]'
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
            className="inline-flex items-center gap-2 rounded-xl bg-[#00e701] px-6 py-3 text-sm font-black text-[#0f212e] shadow-[0_6px_20px_rgba(0,231,1,0.26)] transition hover:brightness-110 disabled:opacity-40"
          >
            <Dices className="h-4 w-4" />
            Roll 2 Dice
          </motion.button>
          <motion.div
            key={rollKey}
            initial={rollKey > 0 ? { rotate: -12, scale: 0.85 } : false}
            animate={{ rotate: 0, scale: 1 }}
            className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-4 py-3 text-sm font-bold text-white tabular-nums"
          >
            Dice: {dice ? `${dice[0]} + ${dice[1]} (${dice[0] + dice[1]})` : '—'}
          </motion.div>
        </div>

        <AnimatePresence>
          {winBurst && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 px-4 py-2 text-xs font-black text-[#00e701]"
            >
              <Sparkles className="h-4 w-4" /> Crystal Path Won · {winBurst}
            </motion.div>
          )}
        </AnimatePresence>

        <p className="text-center text-sm text-[#b1bad3]" aria-live="polite">
          {message}
        </p>
      </div>
    </GameWorkspace>
  )
}
