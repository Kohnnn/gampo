import { useCallback, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { OdometerDisplay } from '../../engines/curve'
import { formatMultiplier, formatPct, round2 } from '../../core/format'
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
  const turboMode = useWalletStore((state) => state.turboMode)

  const [target, setTarget] = useState(2)
  const [rolled, setRolled] = useState(1.01)
  const [rollSeq, setRollSeq] = useState(0)
  const [rolling, setRolling] = useState(false)
  const [results, setResults] = useState<BetResult[]>([])
  const lastStakeRef = useRef(10)

  const executeRound = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (rolling || !placeStake(stake, 'limbo')) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      setRolling(true)
      playSound('spin')
      const receipt = nextRoll('limbo')
      const generated = Number((1.01 + Math.pow(Math.max(0.0001, receipt.roll), 2.35) * 9998.99).toFixed(2))
      const settleDelay = turboMode ? 40 : 240

      return new Promise((resolve) => {
        window.setTimeout(() => {
          setRolled(generated)
          setRollSeq((s) => s + 1)
          setRolling(false)
          const won = generated >= target
          const chance = Math.max(0.01, Math.min(99, (1 / target) * 97))
          const multiplier = Number((97 / chance).toFixed(4))
          const payout = won ? round2(stake * target) : 0
          const net = round2(payout - stake)
          if (won) {
            creditReturn(payout, 'limbo', { target, chance, roll: receipt.roll })
            playSound(target >= 10 ? 'bigwin' : 'win')
          } else {
            playSound('lose')
          }
          const result: BetResult = {
            id: `limbo-${Date.now()}-${receipt.nonce}`,
            game: 'limbo',
            stake,
            payout,
            net,
            multiplier: won ? multiplier : 0,
            won,
            nonce: receipt.nonce,
            roll: receipt.roll,
            fairness: receipt,
            createdAt: Date.now(),
            meta: { target, generated, chance },
          }
          setResults((current) => [result, ...current].slice(0, 12))
          resolve({ profit: net, won })
        }, settleDelay)
      })
    },
    [creditReturn, placeStake, rolling, target, turboMode],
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

  const winChance = Math.max(0.01, Math.min(99, (1 / target) * 97))

  return (
    <GameWorkspace
      game="limbo"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={rolling}
      expectedMultiplier={target}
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
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                }`}
              >
                {preset}×
              </button>
            ))}
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-input)] p-2.5 text-[11px] text-[var(--text-muted)]">
            Targets from <strong className="text-white">1.01×</strong> to <strong className="text-white">10,000×</strong>.
          </div>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-5">
        {/* Recent Draws Pill Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[var(--text-muted)]">
              Instant Multiplier Lab
            </p>
            <h2 className="mt-0.5 text-2xl font-black text-white">Set the target, beat the draw</h2>
          </div>
          <div className="flex items-center gap-1.5">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`rounded-full px-2.5 py-0.5 text-xs font-black tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                }`}
              >
                {Number(item.meta?.generated ?? 1).toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        <motion.div
          key={rollSeq}
          initial={rollSeq > 0 && !turboMode ? { scale: 0.985 } : false}
          animate={{ scale: 1 }}
          className="rounded-3xl border border-[var(--border)] bg-[radial-gradient(circle_at_center,var(--bg-stage-glow),transparent_62%),var(--bg-panel)] p-6"
        >
          <OdometerDisplay value={rolled} target={target} min={1.01} max={10000} label="Target multiplier" onTargetChange={setTarget} />
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Live Win Chance</p>
              <p className="mt-1 text-2xl font-black text-[var(--accent-primary)] tabular-nums">{formatPct(winChance)}</p>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Target</p>
              <p className="mt-1 text-2xl font-black text-white tabular-nums">{formatMultiplier(target)}</p>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-4">
              <p className="text-xs text-[var(--text-muted)]">Last Draw</p>
              <p className={`mt-1 text-2xl font-black tabular-nums ${rolled >= target ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'}`}>
                {formatMultiplier(rolled)}
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </GameWorkspace>
  )
}
