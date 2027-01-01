import { useEffect, useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui/GameWorkspace'
import { PixiCrashCanvas } from '../../engines/curve'
import { formatMultiplier, round2 } from '../../core/format'
import { crashPointFromRoll } from '../../core/gameMath'
import { nextRange, nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

type FeedEntry = { id: string; name: string; multiplier: number; color: string }

const colors = ['text-cyan-300', 'text-violet-300', 'text-amber-300', 'text-emerald-300']

export function CrashGame() {
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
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

  useEffect(() => {
    if (!active || crashed) return undefined
    const timer = window.setInterval(() => {
      setMultiplier((value) =>
        Number(Math.min(crashAt, value + (reducedMotion ? 0.08 : 0.035 + value * 0.012)).toFixed(3)),
      )
    }, reducedMotion ? 120 : 70)
    return () => window.clearInterval(timer)
  }, [active, crashed, crashAt, reducedMotion])

  useEffect(() => {
    if (!active || crashed) return
    if (crashAt >= autoTarget && multiplier >= autoTarget) {
      cashOut(autoTarget)
      return
    }
    if (multiplier < crashAt) return
    setCrashed(true)
    setActive(false)
    playSound('explode')
    const now = Date.now()
    const losses: BetResult[] = [roundStake, secondRoundStake]
      .filter((stake) => stake > 0)
      .map((stake, index) => ({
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
  }, [active, crashed, multiplier, crashAt, autoTarget, roundStake, secondRoundStake])

  function cashOut(targetOverride?: number) {
    if (!active || crashed) return
    const exitMultiplier = Math.min(crashAt, Math.max(1, targetOverride ?? multiplier))
    if (exitMultiplier <= 1 && crashAt <= 1) return
    setActive(false)
    setCashoutFlash(true)
    window.setTimeout(() => setCashoutFlash(false), 700)
    playSound('cashout')
    const now = Date.now()
    const stakes = [roundStake, secondRoundStake].filter((stake) => stake > 0)
    const wins = stakes.map((stake, index) => {
      const payout = round2(stake * exitMultiplier)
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
  }

  function startRound(stake: number) {
    if (active) return
    const remaining = balance - stake
    const second = dual && remaining >= 1 && Number.isFinite(secondStake) && secondStake >= 1
      ? Math.min(secondStake, remaining)
      : 0
    const total = stake + second
    if (total > balance || !placeStake(stake, 'crash') || (second > 0 && !placeStake(second, 'crash'))) return
    const stopRoll = nextRoll('crash:stop')
    const generatedStop = crashPointFromRoll(stopRoll.roll)
    setCrashAt(generatedStop)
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
  }

  const currentLabel = crashed
    ? `Burst at ${formatMultiplier(crashAt)}`
    : active
      ? 'Flight in progress'
      : 'Ready for takeoff'
  const historyPills = useMemo(() => results.slice(0, 7).map((result) => result.multiplier), [results])

  return (
    <GameWorkspace
      game="crash"
      onPlay={startRound}
      activeRound={active}
      onCashOut={active && multiplier > 1 ? () => cashOut() : undefined}
      results={results}
      betDockChildren={
        <>
          <label className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-slate-300">
            <span>Dual line</span>
            <input
              type="checkbox"
              checked={dual}
              disabled={active}
              onChange={(event) => setDual(event.target.checked)}
            />
          </label>
          {dual && (
            <label className="block text-xs text-slate-500">
              Second line
              <input
                type="number"
                min={1}
                value={secondStake}
                onChange={(event) => setSecondStake(Math.max(1, Number(event.target.value) || 1))}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-white"
              />
            </label>
          )}
          <label className="block text-xs text-slate-500">
            Auto cashout target
            <input
              type="number"
              min={1.1}
              max={1000}
              step={0.1}
              value={autoTarget}
              onChange={(event) => setAutoTarget(Math.min(1000, Math.max(1.1, Number(event.target.value) || 1.1)))}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-white"
            />
          </label>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs uppercase tracking-[.2em] text-emerald-300/80">Rocket curve</p>
            <p className="mt-1 text-sm text-slate-300">{currentLabel}</p>
          </div>
          <span
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${
              crashed
                ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                : active
                  ? 'border-amber-300/45 bg-amber-400/15 text-amber-200'
                  : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'
            }`}
          >
            {crashed ? 'Impact' : active ? 'In Orbit' : 'Practice flight'}
          </span>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-emerald-400/20 bg-[#050914] shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
          <PixiCrashCanvas
            multiplier={multiplier}
            running={active}
            crashed={crashed}
            cashoutFlash={cashoutFlash}
            reducedMotion={reducedMotion}
            height={320}
            maxMultiplier={Math.max(6, Math.min(1000, crashAt * 1.4))}
          />
          <div className="pointer-events-none absolute left-5 top-4 rounded-xl border border-white/10 bg-obsidian-950/70 px-3.5 py-2 backdrop-blur-sm">
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400">
              {crashed ? 'Crashed At' : active ? 'Live Flight' : 'Launch Ready'}
            </p>
            <p
              className={`text-3xl font-black tabular-nums leading-tight sm:text-4xl ${
                crashed ? 'text-rose-400' : cashoutFlash ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              {formatMultiplier(multiplier)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {historyPills.length > 0 ? (
              historyPills.map((value, index) => (
                <span
                  key={`${value}-${index}`}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold tabular-nums ${
                    value >= 2
                      ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                      : 'border-white/10 bg-black/20 text-slate-400'
                  }`}
                >
                  {formatMultiplier(value)}
                </span>
              ))
            ) : (
              <span className="text-xs text-slate-500">Flight multipliers will appear here after each launch.</span>
            )}
          </div>
          {active && multiplier > 1 && (
            <button
              type="button"
              onClick={() => cashOut()}
              className="rounded-2xl border-2 border-emerald-300 bg-emerald-400 px-6 py-3 text-sm font-black text-obsidian-950 shadow-[0_0_30px_rgba(52,211,153,.65)] transition hover:bg-emerald-300"
            >
              Cash Out {formatMultiplier(multiplier)}
            </button>
          )}
        </div>

        {feed.length > 0 && (
          <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
            <p className="mb-2 text-[10px] uppercase tracking-[.2em] text-slate-500">Practice player feed</p>
            <div className="grid gap-2 sm:grid-cols-5">
              {feed.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-white/5 bg-obsidian-900/70 px-2 py-2 text-center"
                >
                  <p className={`text-xs font-semibold ${entry.color}`}>{entry.name}</p>
                  <p className="mt-1 text-sm font-bold tabular-nums text-white">{formatMultiplier(entry.multiplier)}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </GameWorkspace>
  )
}
