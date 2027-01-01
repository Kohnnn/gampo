import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { PixiCrashCanvas } from '../../engines/curve'
import { formatMultiplier, round2 } from '../../core/format'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type FeedEntry = { id: string; name: string; multiplier: number; color: string }

const colors = ['text-cyan-300', 'text-violet-300', 'text-amber-300', 'text-emerald-300']

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-crash') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function CrashGame() {
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)

  const [active, setActive] = useState(false)
  const [crashed, setCrashed] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [multiplier, setMultiplier] = useState(1)
  const [crashAt, setCrashAt] = useState(2.4)
  const [autoTarget, setAutoTarget] = useState(2)
  const [dual, setDual] = useState(false)
  const [secondStake, setSecondStake] = useState(10)
  const [roundStake, setRoundStake] = useState(0)
  const [secondRoundStake, setSecondRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [feed, setFeed] = useState<FeedEntry[]>([])

  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  useEffect(() => {
    if (!active || crashed) return undefined
    const stepMs = turboMode ? 32 : reducedMotion ? 110 : 60
    const timer = window.setInterval(() => {
      setMultiplier((value) => {
        const inc = turboMode ? 0.09 + value * 0.032 : reducedMotion ? 0.08 : 0.032 + value * 0.012
        return Number(Math.min(crashAt, value + inc).toFixed(3))
      })
    }, stepMs)
    return () => window.clearInterval(timer)
  }, [active, crashed, crashAt, reducedMotion, turboMode])

  const cashOut = useCallback(() => {
    if (!active || crashed) return
    const exitMultiplier = Math.max(1, multiplier)
    setActive(false)
    setCashoutFlash(true)
    window.setTimeout(() => setCashoutFlash(false), turboMode ? 260 : 650)
    playSound('cashout')
    const now = Date.now()
    const stakes = [roundStake, secondRoundStake].filter((stake) => stake > 0)
    let totalStake = 0
    let totalPayout = 0
    const wins = stakes.map((stake, index) => {
      const payout = round2(stake * exitMultiplier)
      totalStake += stake
      totalPayout += payout
      creditReturn(payout, 'crash', { multiplier: exitMultiplier, line: index + 1 })
      return {
        id: `crash-${now}-${index}`,
        game: 'crash' as const,
        stake,
        payout,
        net: round2(payout - stake),
        multiplier: exitMultiplier,
        won: true,
        createdAt: now,
      }
    })
    setResults((current) => [...wins, ...current].slice(0, 10))
    const resolve = autoResolveRef.current
    if (resolve) {
      autoResolveRef.current = null
      resolve({ profit: round2(totalPayout - totalStake), won: true })
    }
  }, [active, crashed, creditReturn, multiplier, roundStake, secondRoundStake, turboMode])

  useEffect(() => {
    if (!active || crashed || multiplier < crashAt) return
    setCrashed(true)
    setActive(false)
    playSound('explode')
    const now = Date.now()
    const stakes = [roundStake, secondRoundStake].filter((stake) => stake > 0)
    const losses: BetResult[] = stakes.map((stake, index) => ({
      id: `crash-${now}-${index}`,
      game: 'crash',
      stake,
      payout: 0,
      net: -stake,
      multiplier: crashAt,
      won: false,
      createdAt: now,
      meta: { outcome: 'burst' },
    }))
    setResults((current) => [...losses, ...current].slice(0, 10))
    const resolve = autoResolveRef.current
    if (resolve) {
      autoResolveRef.current = null
      const totalLost = stakes.reduce((sum, s) => sum + s, 0)
      resolve({ profit: -totalLost, won: false })
    }
  }, [active, crashed, multiplier, crashAt, roundStake, secondRoundStake])

  useEffect(() => {
    if (!active || crashed || multiplier < autoTarget || multiplier >= crashAt) return
    cashOut()
  }, [active, crashed, multiplier, autoTarget, crashAt, cashOut])

  const startRound = useCallback(
    (stake: number) => {
      if (active) return false
      const liveBal = useWalletStore.getState().balance
      const second = dual ? Math.max(1, Math.min(secondStake, liveBal - stake)) : 0
      const total = stake + second
      if (total > liveBal || !placeStake(stake, 'crash') || (second > 0 && !placeStake(second, 'crash'))) {
        return false
      }
      lastStakeRef.current = stake
      const stopRoll = nextRoll('crash:stop')
      const generatedStop = Number((1.15 + Math.pow(Math.max(0.02, 1 - stopRoll.roll), -0.42) * 0.65).toFixed(3))
      setCrashAt(Math.min(1000, Math.max(1.15, generatedStop)))
      setMultiplier(1)
      setCrashed(false)
      setCashoutFlash(false)
      setRoundStake(stake)
      setSecondRoundStake(second)
      setFeed(
        Array.from({ length: 5 }, (_, index) => ({
          id: `feed-${Date.now()}-${index}`,
          name: ['Nova', 'Byte', 'Miko', 'Rin', 'Atlas'][index],
          multiplier: Number(nextRange(`crash:feed:${index}`, 1.08, 8.4).toFixed(2)),
          color: colors[index % colors.length],
        })),
      )
      setActive(true)
      playSound('tick')
      return true
    },
    [active, dual, placeStake, secondStake],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startRound(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startRound])

  const currentLabel = crashed
    ? `Burst at ${formatMultiplier(crashAt)}`
    : active
      ? 'Flight in progress'
      : 'Ready for takeoff'
  const historyPills = useMemo(() => results.slice(0, 8).map((result) => result.multiplier), [results])

  return (
    <GameWorkspace
      game="crash"
      onPlay={(stake) => startRound(stake)}
      activeRound={active}
      onCashOut={active ? cashOut : undefined}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={active ? multiplier : autoTarget}
      results={results}
      betDockChildren={
        <div className="space-y-2.5">
          <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            Auto Cashout Target
            <input
              type="number"
              min={1.1}
              max={1000}
              step={0.1}
              disabled={active}
              value={autoTarget}
              onChange={(event) => setAutoTarget(Math.min(1000, Math.max(1.1, Number(event.target.value) || 1.1)))}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-bold text-white outline-none focus:border-[var(--accent-secondary)] tabular-nums"
            />
          </label>
          <div className="grid grid-cols-4 gap-1">
            {[1.5, 2, 3, 5].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={active}
                onClick={() => setAutoTarget(preset)}
                className={`rounded-md border py-1 text-[11px] font-bold transition ${
                  autoTarget === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                }`}
              >
                {preset}×
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <span>Dual Line Stake</span>
            <input
              type="checkbox"
              checked={dual}
              disabled={active}
              onChange={(event) => setDual(event.target.checked)}
              className="accent-[var(--accent-primary)]"
            />
          </label>
          {dual && (
            <label className="block text-[11px] text-[var(--text-muted)]">
              Second Line (GC)
              <input
                type="number"
                min={1}
                max={balance}
                disabled={active}
                value={secondStake}
                onChange={(event) => setSecondStake(Math.max(1, Number(event.target.value) || 1))}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-bold text-white"
              />
            </label>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[var(--accent-primary)]">
              Rocket Plasma Curve
            </p>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">{currentLabel}</p>
          </div>
          <span
            className={`rounded-full border px-3 py-1 text-xs font-bold ${
              crashed
                ? 'border-[var(--accent-danger)]/50 bg-[var(--accent-danger)]/15 text-rose-200'
                : active
                  ? 'border-[var(--accent-gold)]/50 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                  : 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]'
            }`}
          >
            {crashed ? 'Impact' : active ? 'In Orbit' : 'Launch Ready'}
          </span>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[#050914] shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
          <PixiCrashCanvas
            multiplier={multiplier}
            running={active}
            crashed={crashed}
            cashoutFlash={cashoutFlash}
            reducedMotion={reducedMotion}
            height={320}
            maxMultiplier={Math.max(6, Math.min(1000, crashAt * 1.4))}
          />
          <div className="pointer-events-none absolute left-5 top-4 rounded-xl border border-white/10 bg-[var(--bg-canvas)]/80 px-3.5 py-2 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[var(--text-muted)]">
              {crashed ? 'Crashed At' : active ? 'Live Flight' : 'Auto Target ' + autoTarget.toFixed(1) + '×'}
            </p>
            <p
              className={`text-3xl font-black leading-tight tabular-nums sm:text-4xl ${
                crashed
                  ? 'text-[var(--accent-danger)]'
                  : cashoutFlash
                    ? 'text-[var(--accent-gold)]'
                    : 'text-[var(--accent-primary)]'
              }`}
            >
              {formatMultiplier(multiplier)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {historyPills.length > 0 ? (
              historyPills.map((value, index) => (
                <span
                  key={`${value}-${index}`}
                  className={`rounded-full px-3 py-1 text-xs font-extrabold tabular-nums ${
                    value >= 2
                      ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40'
                      : 'border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                  }`}
                >
                  {formatMultiplier(value)}
                </span>
              ))
            ) : (
              <span className="text-xs text-[var(--text-muted)]">
                Flight multipliers will appear here after each launch.
              </span>
            )}
          </div>
          {active && (
            <button
              type="button"
              onClick={cashOut}
              className="rounded-xl bg-[var(--accent-primary)] px-6 py-2.5 text-sm font-black text-[var(--accent-primary-ink)] shadow-[0_0_28px_rgba(0,231,1,0.45)] transition hover:brightness-110"
            >
              Cash Out {formatMultiplier(multiplier)}
            </button>
          )}
        </div>

        {feed.length > 0 && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">
              Practice Player Feed
            </p>
            <div className="grid gap-2 sm:grid-cols-5">
              {feed.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-2 text-center"
                >
                  <p className={`text-xs font-semibold ${entry.color}`}>{entry.name}</p>
                  <p className="mt-1 text-sm font-bold text-white tabular-nums">{formatMultiplier(entry.multiplier)}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </GameWorkspace>
  )
}
