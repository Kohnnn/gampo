import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Percent, X } from 'lucide-react'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { formatMultiplier, round2 } from '../../core/format'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

const HOUSE_EDGE_FACTOR = 97 // 97% RTP
const MIN_TARGET = 1.01
const MAX_TARGET = 10000
const TARGET_PRESETS = [1.5, 2, 3, 5, 10, 25, 100] as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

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
  const [displayValue, setDisplayValue] = useState(1.0)
  const [lastOutcome, setLastOutcome] = useState<'idle' | 'win' | 'lose'>('idle')
  const [rollSeq, setRollSeq] = useState(0)
  const [rolling, setRolling] = useState(false)
  const [results, setResults] = useState<BetResult[]>([])

  const lastStakeRef = useRef(10)
  const rafRef = useRef<number | null>(null)
  const rollingRef = useRef(false)

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const winChance = Number(clamp(HOUSE_EDGE_FACTOR / Math.max(MIN_TARGET, target), 0.01, 96.04).toFixed(4))

  const updateFromTarget = (nextTargetRaw: number) => {
    if (!Number.isFinite(nextTargetRaw)) return
    setTarget(Number(clamp(nextTargetRaw, MIN_TARGET, MAX_TARGET).toFixed(2)))
  }

  const updateFromChance = (nextChanceRaw: number) => {
    if (!Number.isFinite(nextChanceRaw) || nextChanceRaw <= 0) return
    const boundedChance = clamp(nextChanceRaw, 0.01, 96.04)
    const impliedTarget = HOUSE_EDGE_FACTOR / boundedChance
    setTarget(Number(clamp(impliedTarget, MIN_TARGET, MAX_TARGET).toFixed(2)))
  }

  const executeRound = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (rollingRef.current || !placeStake(stake, 'limbo')) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      rollingRef.current = true
      setRolling(true)
      setLastOutcome('idle')
      playSound('spin')

      const receipt = nextRoll('limbo')
      // Classic heavy-tailed crash/limbo draw mapped cleanly from receipt.roll
      const generated = Number(
        clamp(1.01 + Math.pow(Math.max(0.0001, receipt.roll), 2.35) * 9998.99, 1.0, MAX_TARGET).toFixed(2),
      )

      const finishRound = (resolve: (value: { profit: number; won: boolean }) => void) => {
        setDisplayValue(generated)
        setRollSeq((s) => s + 1)
        rollingRef.current = false
        setRolling(false)

        const won = generated >= target
        const chance = clamp(HOUSE_EDGE_FACTOR / target, 0.01, 99)
        const payout = won ? round2(stake * target) : 0
        const net = round2(payout - stake)

        setLastOutcome(won ? 'win' : 'lose')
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
          multiplier: won ? target : 0,
          won,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { target, generated, chance },
        }
        setResults((current) => [result, ...current].slice(0, 14))
        resolve({ profit: net, won })
      }

      return new Promise((resolve) => {
        if (turboMode) {
          window.setTimeout(() => finishRound(resolve), 40)
          return
        }

        const durationMs = 280
        const startTime = performance.now()
        const startVal = 1.0

        const step = (now: number) => {
          const elapsed = now - startTime
          const progress = Math.min(1, elapsed / durationMs)
          // Smooth ease-out curve from 1.00× to generated result
          const eased = 1 - Math.pow(1 - progress, 3)
          const current = startVal + (generated - startVal) * eased
          setDisplayValue(Number(current.toFixed(2)))

          if (progress < 1) {
            rafRef.current = window.requestAnimationFrame(step)
          } else {
            rafRef.current = null
            finishRound(resolve)
          }
        }

        rafRef.current = window.requestAnimationFrame(step)
      })
    },
    [creditReturn, placeStake, target, turboMode],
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

  const heroColorClass =
    rolling
      ? 'text-[var(--text-primary)]'
      : lastOutcome === 'win'
        ? 'text-[#00e701] drop-shadow-[0_0_28px_rgba(0,231,1,0.42)]'
        : lastOutcome === 'lose'
          ? 'text-[#ed4163] drop-shadow-[0_0_24px_rgba(237,65,99,0.4)]'
          : 'text-[var(--text-primary)]'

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
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Target Presets</span>
            <span className="font-bold text-[var(--text-muted)] tabular-nums">
              {formatMultiplier(target)}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {TARGET_PRESETS.slice(0, 4).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={rolling}
                onClick={() => {
                  playSound('click')
                  setTarget(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  target === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {preset}×
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {TARGET_PRESETS.slice(4).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={rolling}
                onClick={() => {
                  playSound('click')
                  setTarget(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  target === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {preset}×
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto flex min-h-[460px] w-full max-w-3xl flex-col justify-between gap-6 py-2">
        {/* Top-Right Recent Multiplier Pill Strip */}
        <div
          aria-label="Recent limbo multipliers"
          className="no-scrollbar flex min-h-[34px] items-center justify-end gap-1.5 overflow-x-auto"
        >
          <AnimatePresence initial={false}>
            {results.length === 0 ? (
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                Recent draws will appear here
              </span>
            ) : (
              results.slice(0, 10).map((item) => {
                const rolledNum = Number(item.meta?.generated ?? 1)
                return (
                  <motion.span
                    key={item.id}
                    initial={turboMode ? { opacity: 1 } : { opacity: 0, x: 18, scale: 0.8 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: turboMode ? 0.05 : 0.2 }}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold tabular-nums shadow-sm ${
                      item.won
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_12px_rgba(0,231,1,0.28)]'
                        : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {rolledNum.toFixed(2)}×
                  </motion.span>
                )
              })
            )}
          </AnimatePresence>
        </div>

        {/* Giant Crisp Centered Tabular Multiplier Stage */}
        <div className="relative flex flex-1 flex-col items-center justify-center py-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute h-56 w-56 rounded-full blur-3xl transition-colors duration-300"
            style={{
              backgroundColor:
                lastOutcome === 'win'
                  ? 'rgba(0, 231, 1, 0.14)'
                  : lastOutcome === 'lose'
                    ? 'rgba(237, 65, 99, 0.14)'
                    : 'var(--bg-stage-glow)',
            }}
          />

          <motion.div
            key={`limbo-hero-${rollSeq}`}
            initial={
              rollSeq > 0 && !turboMode
                ? { scale: lastOutcome === 'win' ? 1.09 : 0.94 }
                : false
            }
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 360, damping: 22 }}
            aria-live="polite"
            className={`relative z-10 select-none text-center font-mono text-7xl font-black tracking-tight tabular-nums transition-colors duration-150 sm:text-8xl ${heroColorClass}`}
          >
            {displayValue.toFixed(2)}×
          </motion.div>

          <div className="relative z-10 mt-4 flex items-center gap-2 text-xs font-bold">
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1 text-[var(--text-secondary)] tabular-nums">
              Target {target.toFixed(2)}×
            </span>
            {lastOutcome !== 'idle' && !rolling && (
              <span
                className={`rounded-full px-3 py-1 font-extrabold ${
                  lastOutcome === 'win'
                    ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'bg-[var(--accent-danger)]/15 text-[var(--accent-danger)]'
                }`}
              >
                {lastOutcome === 'win' ? 'Target Hit' : 'Under Target'}
              </span>
            )}
          </div>
        </div>

        {/* Clean Bottom Two-Column Target Multiplier + Win Chance Stat Strip */}
        <div className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="limbo-target-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Target Multiplier
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="limbo-target-input"
                type="number"
                min={MIN_TARGET}
                max={MAX_TARGET}
                step={0.01}
                disabled={rolling}
                value={target}
                onChange={(e) => updateFromTarget(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <X className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>

          <div>
            <label
              htmlFor="limbo-chance-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Win Chance
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="limbo-chance-input"
                type="number"
                min={0.01}
                max={96.04}
                step={0.01}
                disabled={rolling}
                value={winChance}
                onChange={(e) => updateFromChance(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <Percent className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>
        </div>
      </div>
    </GameWorkspace>
  )
}
