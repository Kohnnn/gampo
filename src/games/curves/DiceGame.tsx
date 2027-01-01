import { useCallback, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowLeftRight, Percent, X } from 'lucide-react'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { round2 } from '../../core/format'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

const HOUSE_EDGE_FACTOR = 99 // 99% RTP (1% edge) Stake-style Dice math

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

export function DiceGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const [threshold, setThreshold] = useState(50.5)
  const [direction, setDirection] = useState<'over' | 'under'>('over')
  const [roll, setRoll] = useState<number | null>(null)
  const [rollSeq, setRollSeq] = useState(0)
  const [lastWon, setLastWon] = useState<boolean | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const lastStakeRef = useRef(10)

  const chance = useMemo(
    () => Number(clamp(direction === 'over' ? 100 - threshold : threshold, 2, 98).toFixed(2)),
    [direction, threshold],
  )
  const multiplier = useMemo(
    () => Number((HOUSE_EDGE_FACTOR / Math.max(0.01, chance)).toFixed(4)),
    [chance],
  )

  const updateFromChance = (nextChanceRaw: number) => {
    if (!Number.isFinite(nextChanceRaw)) return
    const nextChance = Number(clamp(nextChanceRaw, 2, 98).toFixed(2))
    const nextThreshold = direction === 'over' ? 100 - nextChance : nextChance
    setThreshold(Number(clamp(nextThreshold, 2, 98).toFixed(2)))
  }

  const updateFromMultiplier = (nextMultRaw: number) => {
    if (!Number.isFinite(nextMultRaw) || nextMultRaw <= 1) return
    const impliedChance = HOUSE_EDGE_FACTOR / nextMultRaw
    updateFromChance(impliedChance)
  }

  const toggleDirection = () => {
    playSound('click')
    setDirection((prev) => {
      const next = prev === 'over' ? 'under' : 'over'
      setThreshold((curr) => Number(clamp(100 - curr, 2, 98).toFixed(2)))
      return next
    })
  }

  const runRoll = useCallback(
    (stake: number): { profit: number; won: boolean } | null => {
      if (!placeStake(stake, 'dice')) return null
      lastStakeRef.current = stake
      const receipt = nextRoll('dice')
      const generated = Number((receipt.roll * 100).toFixed(2))
      const won = direction === 'over' ? generated > threshold : generated < threshold
      const payout = won ? round2(stake * multiplier) : 0
      const net = round2(payout - stake)

      setRoll(generated)
      setLastWon(won)
      setRollSeq((s) => s + 1)

      if (won) {
        creditReturn(payout, 'dice', { direction, threshold, roll: generated })
        playSound(multiplier >= 5 ? 'bigwin' : 'win')
      } else {
        playSound('lose')
      }

      const result: BetResult = {
        id: `dice-${Date.now()}-${receipt.nonce}`,
        game: 'dice',
        stake,
        payout,
        net,
        multiplier: won ? multiplier : 0,
        won,
        nonce: receipt.nonce,
        roll: receipt.roll,
        fairness: receipt,
        createdAt: Date.now(),
        meta: { direction, threshold, generated, chance },
      }
      setResults((current) => [result, ...current].slice(0, 14))
      return { profit: net, won }
    },
    [chance, creditReturn, direction, multiplier, placeStake, threshold],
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

  const redTrackPct = direction === 'over' ? threshold : 100 - threshold
  const greenTrackPct = 100 - redTrackPct
  const badgeLeftPct = roll !== null ? clamp(roll, 2.5, 97.5) : 50

  return (
    <GameWorkspace
      game="dice"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={multiplier}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (direction !== 'over') toggleDirection()
              }}
              className={`rounded-lg border px-2.5 py-2 text-xs font-bold transition ${
                direction === 'over'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Roll Over
            </button>
            <button
              type="button"
              onClick={() => {
                if (direction !== 'under') toggleDirection()
              }}
              className={`rounded-lg border px-2.5 py-2 text-xs font-bold transition ${
                direction === 'under'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Roll Under
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {[10, 25, 50, 75].map((presetChance) => (
              <button
                key={presetChance}
                type="button"
                onClick={() => {
                  playSound('click')
                  updateFromChance(presetChance)
                }}
                className={`rounded-md border py-1 text-[11px] font-bold tabular-nums transition ${
                  Math.abs(chance - presetChance) < 0.5
                    ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/20 text-[var(--text-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {presetChance}%
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col justify-between gap-8 py-2">
        {/* Top History Strip (Stake-style sliding pills) */}
        <div className="flex min-h-[34px] items-center justify-end gap-1.5 overflow-hidden">
          <AnimatePresence initial={false}>
            {results.length === 0 ? (
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                Recent rolls will appear here
              </span>
            ) : (
              results.slice(0, 9).map((item) => {
                const rolledNum = Number(item.meta?.generated ?? 0)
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
                    {rolledNum.toFixed(2)}
                  </motion.span>
                )
              })
            )}
          </AnimatePresence>
        </div>

        {/* Center Stake-Exact Dual Red/Green Slider Stage */}
        <div className="relative px-2 py-12 sm:px-5 sm:py-16">
          {/* Numeric Scale Ticks */}
          <div className="relative mb-5 flex justify-between px-3 text-xs font-extrabold text-[var(--text-secondary)] tabular-nums">
            {[0, 25, 50, 75, 100].map((tick) => (
              <div key={tick} className="flex flex-col items-center gap-1.5">
                <span>{tick}</span>
                <span className="h-2 w-0.5 rounded-full bg-[var(--border)]" />
              </div>
            ))}
          </div>

          {/* Outer Beveled Track Housing */}
          <div className="relative rounded-full border-4 border-[var(--bg-surface)] bg-[var(--bg-panel)] p-2.5 shadow-[inset_0_3px_10px_rgba(0,0,0,0.55),0_12px_32px_rgba(0,0,0,0.35)]">
            {/* Floating Animated Landed-Result Badge (slides & drops onto exact rolled value) */}
            {roll !== null && (
              <motion.div
                key={`dice-badge-${rollSeq}`}
                initial={
                  turboMode
                    ? { left: `${badgeLeftPct}%`, y: 0, scale: 1 }
                    : { left: `${badgeLeftPct}%`, y: -16, scale: 0.78 }
                }
                animate={{ left: `${badgeLeftPct}%`, y: 0, scale: 1 }}
                transition={
                  turboMode
                    ? { duration: 0.04 }
                    : { type: 'spring', stiffness: 420, damping: 22 }
                }
                className="pointer-events-none absolute -top-16 z-30 -translate-x-1/2"
              >
                <div
                  className={`relative flex min-w-[68px] flex-col items-center rounded-xl border-2 px-3 py-1.5 text-center shadow-2xl ${
                    lastWon
                      ? 'border-[#7dff7d] bg-[var(--bg-panel)] text-[var(--accent-primary)] shadow-[0_0_24px_rgba(0,231,1,0.45)]'
                      : 'border-[var(--accent-danger)] bg-[var(--bg-panel)] text-[var(--accent-danger)] shadow-[0_0_24px_rgba(237,65,99,0.42)]'
                  }`}
                >
                  <span className="text-sm font-black tracking-tight tabular-nums">
                    {roll.toFixed(2)}
                  </span>
                  {/* Downward pointer caret */}
                  <span
                    className={`absolute -bottom-2 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b-2 border-r-2 bg-[var(--bg-panel)] ${
                      lastWon ? 'border-[#7dff7d]' : 'border-[var(--accent-danger)]'
                    }`}
                  />
                </div>
              </motion.div>
            )}

            {/* Dual Glowing Red / Green Track */}
            <div className="relative h-3.5 w-full overflow-visible rounded-full bg-[var(--bg-canvas)]">
              {/* Left segment */}
              <div
                className="absolute inset-y-0 left-0 rounded-l-full transition-[width] duration-75"
                style={{
                  width: `${threshold}%`,
                  background:
                    direction === 'over'
                      ? 'linear-gradient(90deg, #b82143 0%, var(--accent-danger) 100%)'
                      : 'linear-gradient(90deg, #00b801 0%, var(--accent-primary) 100%)',
                  boxShadow:
                    direction === 'over'
                      ? '0 0 18px rgba(237, 65, 99, 0.55)'
                      : '0 0 18px rgba(0, 231, 1, 0.55)',
                }}
              />
              {/* Right segment */}
              <div
                className="absolute inset-y-0 right-0 rounded-r-full transition-[width] duration-75"
                style={{
                  width: `${100 - threshold}%`,
                  background:
                    direction === 'over'
                      ? 'linear-gradient(90deg, var(--accent-primary) 0%, #4aff4b 100%)'
                      : 'linear-gradient(90deg, var(--accent-danger) 0%, #ff5e7e 100%)',
                  boxShadow:
                    direction === 'over'
                      ? '0 0 18px rgba(0, 231, 1, 0.55)'
                      : '0 0 18px rgba(237, 65, 99, 0.55)',
                }}
              />

              {/* Native Accessible Range Input */}
              <input
                aria-label="Dice threshold slider"
                type="range"
                min={2}
                max={98}
                step={0.01}
                value={threshold}
                onChange={(event) => setThreshold(Number(event.target.value))}
                className="absolute -inset-y-4 inset-x-0 z-20 h-11 w-full cursor-pointer opacity-0"
              />

              {/* Draggable Metallic Handle (Stake ribbed thumb) */}
              <div
                className="pointer-events-none absolute top-1/2 z-10 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-[3px] rounded-lg border-2 border-[#7cc4ff] bg-gradient-to-b from-[#3b9bff] to-[#1475e1] shadow-[0_6px_18px_rgba(20,117,225,0.55),inset_0_1px_0_rgba(255,255,255,0.45)] transition-[left] duration-75"
                style={{ left: `${threshold}%` }}
              >
                <span className="h-3.5 w-[2px] rounded-full bg-white/85" />
                <span className="h-3.5 w-[2px] rounded-full bg-white/85" />
                <span className="h-3.5 w-[2px] rounded-full bg-white/85" />
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between px-3 text-[11px] font-semibold text-[var(--text-muted)]">
            <span>
              Loss Zone:{' '}
              <strong className="text-[var(--accent-danger)] tabular-nums">
                {redTrackPct.toFixed(2)}%
              </strong>
            </span>
            <span>
              Win Zone:{' '}
              <strong className="text-[var(--accent-primary)] tabular-nums">
                {greenTrackPct.toFixed(2)}%
              </strong>
            </span>
          </div>
        </div>

        {/* Bottom Synchronized 3-Field Bar (Multiplier | Roll Over/Under | Win Chance %) */}
        <div className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 sm:grid-cols-3">
          {/* Field 1: Multiplier */}
          <div>
            <label
              htmlFor="dice-multiplier-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Multiplier
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="dice-multiplier-input"
                type="number"
                min={1.0102}
                max={49.5}
                step={0.01}
                value={multiplier}
                onChange={(e) => updateFromMultiplier(Number(e.target.value))}
                className="w-full bg-transparent text-sm font-extrabold text-[var(--text-primary)] outline-none tabular-nums"
              />
              <X className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </div>
          </div>

          {/* Field 2: Roll Over / Roll Under Clickable Toggle */}
          <div>
            <span className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]">
              {direction === 'over' ? 'Roll Over' : 'Roll Under'}
            </span>
            <button
              type="button"
              onClick={toggleDirection}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-left transition hover:border-[var(--accent-secondary)] hover:bg-[var(--bg-panel)]"
            >
              <span className="text-sm font-extrabold text-[var(--text-primary)] tabular-nums">
                {threshold.toFixed(2)}
              </span>
              <ArrowLeftRight className="h-4 w-4 text-[var(--accent-secondary)]" />
            </button>
          </div>

          {/* Field 3: Win Chance % */}
          <div>
            <label
              htmlFor="dice-chance-input"
              className="mb-1.5 block text-[11px] font-bold text-[var(--text-secondary)]"
            >
              Win Chance
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 focus-within:border-[var(--accent-secondary)]">
              <input
                id="dice-chance-input"
                type="number"
                min={2}
                max={98}
                step={0.01}
                value={chance}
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
