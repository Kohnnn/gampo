import { useCallback, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { OdometerDisplay } from '../../engines/curve'
import { formatMultiplier, formatPct, round2 } from '../../core/format'
import { diceMultiplier, diceWinChance, evaluateDice } from '../../core/gameMath'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function DiceGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [threshold, setThreshold] = useState(50)
  const [direction, setDirection] = useState<'over' | 'under'>('over')
  const [roll, setRoll] = useState(50)
  const [rollSeq, setRollSeq] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const lastStakeRef = useRef(10)

  const chance = diceWinChance(threshold, direction)
  const multiplier = diceMultiplier(threshold, direction)
  const trackStyle = useMemo(
    () => ({
      background:
        direction === 'over'
          ? `linear-gradient(90deg, rgba(237,65,99,0.85) 0 ${threshold}%, rgba(0,231,1,0.92) ${threshold}% 100%)`
          : `linear-gradient(90deg, rgba(0,231,1,0.92) 0 ${threshold}%, rgba(237,65,99,0.85) ${threshold}% 100%)`,
    }),
    [direction, threshold],
  )

  const runRoll = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, 'dice')) return null
      lastStakeRef.current = stake
      const receipt = nextRoll('dice')
      const evaluated = evaluateDice(receipt.roll, threshold, direction)
      const generated = evaluated.generated
      setRoll(generated)
      setRollSeq((s) => s + 1)
      const won = evaluated.won
      const payout = won ? round2(stake * evaluated.multiplier) : 0
      if (won) {
        creditReturn(payout, 'dice', { direction, threshold, roll: generated })
        playSound(evaluated.multiplier >= 5 ? 'bigwin' : 'win')
      } else {
        playSound('lose')
      }
      const net = round2(payout - stake)
      const result: BetResult = {
        id: `dice-${Date.now()}-${receipt.nonce}`,
        game: 'dice',
        stake,
        payout,
        net,
        multiplier: won ? evaluated.multiplier : 0,
        won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { direction, threshold, generated, chance: evaluated.chance },
      }
      setResults((current) => [result, ...current].slice(0, 12))
      return { profit: net, won }
    },
    [creditReturn, direction, placeStake, threshold],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      runRoll(stake)
    },
    [runRoll],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('dice', lastStakeRef.current)
    const outcome = runRoll(stake)
    if (!outcome) return { profit: 0, won: false }
    return outcome
  }, [runRoll])

  const lastWon = direction === 'over' ? roll > threshold : roll < threshold

  return (
    <GameWorkspace
      game="dice"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      results={results}
      betDockChildren={
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setDirection('over')}
            className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
              direction === 'over'
                ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3]'
            }`}
          >
            Roll Over
          </button>
          <button
            type="button"
            onClick={() => setDirection('under')}
            className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
              direction === 'under'
                ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3]'
            }`}
          >
            Roll Under
          </button>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#7f94a8]">Threshold Roll</p>
            <h2 className="mt-1 text-2xl font-black text-white">
              {direction === 'over' ? 'Roll over' : 'Roll under'} {threshold.toFixed(2)}
            </h2>
          </div>
          <span className="rounded-full border border-[#ffce00]/40 bg-[#ffce00]/10 px-3 py-1 text-xs font-bold text-[#ffce00] tabular-nums">
            {formatPct(chance)} chance
          </span>
        </div>

        <div className="rounded-3xl border border-[#2f4553] bg-[#0f212e]/90 p-6">
          <OdometerDisplay value={roll} target={threshold} min={0} max={100} label="Dice roll" />

          <div className="mt-8">
            <div className="relative h-5 rounded-full p-[2px] shadow-[0_0_24px_rgba(20,117,225,0.22)]" style={trackStyle}>
              <input
                aria-label="Dice threshold"
                type="range"
                min={4}
                max={96}
                step={0.01}
                value={threshold}
                onChange={(event) => setThreshold(Number(event.target.value))}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
              {rollSeq > 0 && (
                <motion.div
                  key={rollSeq}
                  initial={{ scale: 0.7, y: -12 }}
                  animate={{ scale: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 20 }}
                  className={`pointer-events-none absolute -top-9 -translate-x-1/2 rounded-lg px-2 py-0.5 text-xs font-black tabular-nums shadow-lg ${
                    lastWon ? 'bg-[#00e701] text-[#0f212e]' : 'bg-[#ed4163] text-white'
                  }`}
                  style={{ left: `${Math.min(97, Math.max(3, roll))}%` }}
                >
                  {roll.toFixed(2)}
                </motion.div>
              )}
              <div
                className="pointer-events-none absolute top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#1a2c38] shadow-[0_0_20px_rgba(255,206,0,0.8)]"
                style={{ left: `${threshold}%` }}
              />
            </div>
            <div className="mt-3 flex justify-between text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f94a8]">
              <span>0.00</span>
              <span className="text-[#ffce00]">{threshold.toFixed(2)} threshold</span>
              <span>100.00</span>
            </div>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-4">
              <p className="text-xs text-[#7f94a8]">Win Chance</p>
              <p className="mt-1 text-2xl font-black text-[#00e701] tabular-nums">{formatPct(chance)}</p>
            </div>
            <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-4">
              <p className="text-xs text-[#7f94a8]">Practice Return</p>
              <p className="mt-1 text-2xl font-black text-white tabular-nums">{formatMultiplier(multiplier)}</p>
            </div>
            <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-4">
              <p className="text-xs text-[#7f94a8]">Last Marker</p>
              <p className={`mt-1 text-2xl font-black tabular-nums ${lastWon ? 'text-[#00e701]' : 'text-[#ed4163]'}`}>
                {roll.toFixed(2)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </GameWorkspace>
  )
}
