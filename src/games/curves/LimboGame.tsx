import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { OdometerDisplay } from '../../engines/curve'
import { formatMultiplier, formatPct, round2 } from '../../core/format'
import { evaluateLimbo, limboWinChance } from '../../core/gameMath'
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

export function LimboGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [target, setTarget] = useState(2)
  const [rolled, setRolled] = useState(1.01)
  const [rollSeq, setRollSeq] = useState(0)
  const [rolling, setRolling] = useState(false)
  const [results, setResults] = useState<BetResult[]>([])
  const lastStakeRef = useRef(10)
  const timerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const executeRound = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (rolling || !placeStake(stake, 'limbo')) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      setRolling(true)
      playSound('spin')
      const receipt = nextRoll('limbo')
      const evaluation = evaluateLimbo(receipt.roll, target)

      return new Promise((resolve) => {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null
          setRolled(evaluation.generated)
          setRollSeq((s) => s + 1)
          setRolling(false)
          const payout = evaluation.won ? round2(stake * evaluation.multiplier) : 0
          const net = round2(payout - stake)
          if (evaluation.won) {
            creditReturn(payout, 'limbo', {
              target: evaluation.target,
              chance: evaluation.chance,
              roll: receipt.roll,
            })
            playSound(evaluation.target >= 10 ? 'bigwin' : 'win')
          } else {
            playSound('lose')
          }
          const result: BetResult = {
            id: `limbo-${Date.now()}-${receipt.nonce}`,
            game: 'limbo',
            stake,
            payout,
            net,
            multiplier: evaluation.multiplier,
            won: evaluation.won,
            nonce: receipt.nonce,
            roll: receipt.roll,
            fairness: receipt,
            createdAt: Date.now(),
            meta: {
              target: evaluation.target,
              generated: evaluation.generated,
              chance: evaluation.chance,
            },
          }
          setResults((current) => [result, ...current].slice(0, 12))
          resolve({ profit: net, won: evaluation.won })
        }, 240)
      })
    },
    [creditReturn, placeStake, rolling, target],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      void executeRound(stake)
    },
    [executeRound],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('limbo', lastStakeRef.current)
    return executeRound(stake)
  }, [executeRound])

  const winChance = limboWinChance(target)

  return (
    <GameWorkspace
      game="limbo"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={rolling}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-1">
            {[1.5, 2, 5, 10].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={rolling}
                onClick={() => setTarget(preset)}
                className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                  target === preset
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[#2f4553] bg-[#0f212e] text-[#b1bad3]'
                }`}
              >
                {preset}×
              </button>
            ))}
          </div>
          <div className="rounded-xl border border-[#2f4553] bg-[#0f212e] p-2.5 text-[11px] text-[#7f94a8]">
            Targets from <strong className="text-white">1.01×</strong> to <strong className="text-white">10,000×</strong>. Auto-Bet supports On Win / On Loss strategies.
          </div>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#7f94a8]">Instant Multiplier Lab</p>
            <h2 className="mt-1 text-2xl font-black text-white">Set the target, beat the draw</h2>
          </div>
          <span
            className={`rounded-full border px-3 py-1 text-xs font-bold ${
              rolling
                ? 'border-[#1475e1] bg-[#1475e1]/15 text-[#7cc4ff]'
                : 'border-[#00e701]/40 bg-[#00e701]/10 text-[#00e701]'
            }`}
          >
            {rolling ? 'Rolling…' : 'Ready'}
          </span>
        </div>

        <motion.div
          key={rollSeq}
          initial={rollSeq > 0 ? { scale: 0.985 } : false}
          animate={{ scale: 1 }}
          className="rounded-3xl border border-[#2f4553] bg-[radial-gradient(circle_at_center,rgba(20,117,225,0.16),transparent_62%),#0f212e] p-6"
        >
          <OdometerDisplay value={rolled} target={target} min={1.01} max={10000} label="Target multiplier" onTargetChange={setTarget} />
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-4">
              <p className="text-xs text-[#7f94a8]">Live Win Chance</p>
              <p className="mt-1 text-2xl font-black text-[#00e701] tabular-nums">{formatPct(winChance)}</p>
            </div>
            <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-4">
              <p className="text-xs text-[#7f94a8]">Target</p>
              <p className="mt-1 text-2xl font-black text-white tabular-nums">{formatMultiplier(target)}</p>
            </div>
            <div className="rounded-2xl border border-[#2f4553] bg-[#1a2c38] p-4">
              <p className="text-xs text-[#7f94a8]">Last Draw</p>
              <p className={`mt-1 text-2xl font-black tabular-nums ${rolled >= target ? 'text-[#00e701]' : 'text-[#ed4163]'}`}>
                {formatMultiplier(rolled)}
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </GameWorkspace>
  )
}
