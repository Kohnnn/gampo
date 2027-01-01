import { useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextFloat, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { LaneBoard, type Lane } from '../../engines/grid'

type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Daredevil'
const SETTINGS: Record<Difficulty, { hazard: number; step: number }> = {
  Easy: { hazard: 0.12, step: 1.25 },
  Medium: { hazard: 0.2, step: 1.45 },
  Hard: { hazard: 0.29, step: 1.75 },
  Daredevil: { hazard: 0.4, step: 2.2 },
}

export function ChickenCrossGame() {
  const [stake, setStake] = useState(10)
  const [difficulty, setDifficulty] = useState<Difficulty>('Easy')
  const [active, setActive] = useState(false)
  const [laneIndex, setLaneIndex] = useState(-1)
  const [multiplier, setMultiplier] = useState(1)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [message, setMessage] = useState('Choose a crossing pace, then place a practice stake.')
  const [results, setResults] = useState<BetResult[]>([])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const config = SETTINGS[difficulty]

  const laneMultipliers = useMemo(
    () => Array.from({ length: 7 }, (_, i) => round2(1 + (i + 1) * 0.22 * config.step)),
    [config.step],
  )

  const lanes = useMemo<Lane[]>(
    () =>
      Array.from({ length: 7 }, (_, index) => ({
        label: index === 6 ? `Coop · ${laneMultipliers[index]}×` : `Road ${index + 1} · ${laneMultipliers[index]}×`,
        progress: index <= laneIndex ? 1 : 0.08,
        status: index <= laneIndex ? 'safe' : index === laneIndex + 1 && active ? 'active' : 'locked',
        color: index <= laneIndex ? 0x00e701 : 0xffce00,
      })),
    [active, laneIndex, laneMultipliers],
  )

  const finish = (payout: number, won: boolean, text: string) => {
    const result: BetResult = {
      id: `chickencross-${Date.now()}`,
      game: 'chickencross',
      stake,
      payout: round2(payout),
      net: round2(payout - stake),
      multiplier: round2(payout / Math.max(0.01, stake)),
      won,
      nonce: nextRoll('chickencross:result').nonce,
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
    if (!placeStake(safeStake, 'chickencross')) return
    setStake(safeStake)
    setLaneIndex(-1)
    setMultiplier(1)
    setWinBurst(null)
    setActive(true)
    setMessage(`${difficulty} crossing started. Hop one lane at a time.`)
    playSound('chip')
  }

  const hop = () => {
    if (!active) return
    const nextLane = laneIndex + 1
    const hazard = nextFloat(`chickencross:${difficulty}:${nextLane}`) < config.hazard
    playSound('tick')
    if (hazard) {
      playSound('explode')
      setLaneIndex(nextLane)
      finish(0, false, 'A road hazard stopped the crossing. Try a new route.')
      return
    }
    const nextMultiplier = laneMultipliers[nextLane]
    setLaneIndex(nextLane)
    setMultiplier(nextMultiplier)
    if (nextLane >= 6) {
      const payout = round2(stake * nextMultiplier)
      creditReturn(payout, 'chickencross', { difficulty, multiplier: nextMultiplier, reason: 'coop' })
      playSound('bigwin')
      finish(payout, true, `Coop reached at ${formatMultiplier(nextMultiplier)}!`)
      return
    }
    playSound('win')
    setMessage(`Lane ${nextLane + 1} clear! Current return ${formatCredits(round2(stake * nextMultiplier))}.`)
  }

  const cashOut = () => {
    if (!active || laneIndex < 0) return
    const payout = round2(stake * multiplier)
    creditReturn(payout, 'chickencross', { difficulty, multiplier, reason: 'cashout' })
    playSound('cashout')
    finish(payout, true, `Crossing secured at ${formatMultiplier(multiplier)}.`)
  }

  return (
    <GameWorkspace
      game="chickencross"
      onPlay={start}
      activeRound={active}
      onCashOut={laneIndex >= 0 ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={laneMultipliers[Math.min(laneMultipliers.length - 1, laneIndex + 1)]}
      results={results}
      betDockChildren={
        <p className="text-xs text-[#7f94a8]">
          Each clear lane boosts the multiplier badge. Higher difficulty scales risk and reward.
        </p>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2f4553] bg-[#0f212e] p-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.24em] text-[#ffce00]">Chicken Cross</p>
            <p className="mt-1 text-sm text-[#b1bad3]">Hop across seven lanes while the multiplier climbs.</p>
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

        {/* Difficulty pills */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(SETTINGS) as Difficulty[]).map((item) => (
            <button
              type="button"
              key={item}
              onClick={() => !active && setDifficulty(item)}
              className={`rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                difficulty === item
                  ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00]'
                  : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3] hover:text-white'
              } disabled:opacity-40`}
              disabled={active}
            >
              {item}
            </button>
          ))}
        </div>

        {/* Step Multiplier Ladder */}
        <div className="grid grid-cols-7 gap-1.5">
          {laneMultipliers.map((m, idx) => {
            const passed = idx <= laneIndex
            const nextUp = active && idx === laneIndex + 1
            return (
              <motion.div
                key={idx}
                animate={passed ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                className={`rounded-xl border py-1.5 text-center transition ${
                  passed
                    ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701]'
                    : nextUp
                      ? 'border-[#ffce00] bg-[#ffce00]/15 text-[#ffce00] shadow-[0_0_12px_rgba(255,206,0,0.22)]'
                      : 'border-[#2f4553] bg-[#0f212e] text-[#7f94a8]'
                }`}
              >
                <p className="text-[9px] font-bold uppercase">{idx === 6 ? 'Coop' : `L${idx + 1}`}</p>
                <p className="text-[11px] font-black tabular-nums">{m.toFixed(2)}×</p>
              </motion.div>
            )
          })}
        </div>

        <LaneBoard
          lanes={lanes}
          activeLane={Math.max(0, laneIndex + 1)}
          cashOutLabel={active ? `Collect ${formatMultiplier(multiplier)}` : 'Collect Return'}
          onCashOut={active && laneIndex >= 0 ? cashOut : undefined}
          onLaneClick={(index) => {
            if (active && index === laneIndex + 1) hop()
          }}
        />

        <div className="flex flex-wrap items-center justify-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={hop}
            disabled={!active}
            className="rounded-xl bg-[#00e701] px-6 py-3 text-sm font-black text-[#0f212e] shadow-[0_6px_20px_rgba(0,231,1,0.26)] transition hover:brightness-110 disabled:opacity-40"
          >
            Hop Next Lane
          </motion.button>
        </div>

        <AnimatePresence>
          {winBurst && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-[#00e701]/50 bg-[#00e701]/15 px-4 py-2 text-xs font-black text-[#00e701]"
            >
              <Sparkles className="h-4 w-4" /> Crossing Secured · {winBurst}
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
