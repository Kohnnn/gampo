import { useEffect, useRef, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier } from '../../core/format'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import { GameWorkspace } from '../../ui'
import { PixiSlideRibbon, type PixiSlideRibbonHandle, type SlideRibbonTile } from '../../engines/wheel'

const TILES: readonly SlideRibbonTile[] = [
  { label: '1.1x', multiplier: 1.1, color: '#1b806c' },
  { label: '1.25x', multiplier: 1.25, color: '#216c9e' },
  { label: '1.5x', multiplier: 1.5, color: '#5d438d' },
  { label: '2x', multiplier: 2, color: '#a5662b' },
  { label: '3x', multiplier: 3, color: '#8b3d66' },
  { label: '5x', multiplier: 5, color: '#316e73' },
  { label: '10x', multiplier: 10, color: '#b1772e' },
  { label: '25x', multiplier: 25, color: '#71489a' },
  { label: '50x', multiplier: 50, color: '#9a3f54' },
  { label: '100x', multiplier: 100, color: '#c2852f' },
]
const TARGET_PRESETS = [1.1, 1.5, 2, 3, 5, 10, 25, 50, 100]

type ActiveRound = {
  stake: number
  target: number
  receipt: ReturnType<typeof nextRoll>
  sampledMultiplier: number
  outcomeIndex: number
}

function outcomeIndexFor(multiplier: number) {
  const index = TILES.findIndex((tile) => (tile.multiplier ?? 0) >= multiplier)
  return index === -1 ? TILES.length - 1 : index
}

function sampledMultiplierFor(roll: number) {
  // The curve is intentionally front-loaded so lower targets remain common while
  // every round still comes from the provable fairness receipt.
  return 1.1 + Math.pow(Math.min(1, Math.max(0, roll)), 2.15) * 98.9
}

export function SlideGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [target, setTarget] = useState(2)
  const [round, setRound] = useState<ActiveRound | null>(null)
  const [settled, setSettled] = useState<{ won: boolean; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const ribbonRef = useRef<PixiSlideRibbonHandle | null>(null)
  const pendingRef = useRef<ActiveRound | null>(null)
  const startTimerRef = useRef<number | null>(null)
  const completionTimerRef = useRef<number | null>(null)

  const clearTimers = () => {
    if (startTimerRef.current !== null) {
      window.clearTimeout(startTimerRef.current)
      startTimerRef.current = null
    }
    if (completionTimerRef.current !== null) {
      window.clearTimeout(completionTimerRef.current)
      completionTimerRef.current = null
    }
  }

  const settleRound = (completedTile?: SlideRibbonTile) => {
    const active = pendingRef.current
    if (!active) return
    pendingRef.current = null
    clearTimers()
    const won = active.sampledMultiplier >= active.target
    const payout = won ? active.stake * active.target : 0
    creditReturn(payout, 'slide', {
      target: active.target,
      sampledMultiplier: active.sampledMultiplier,
      ribbonTile: completedTile?.label,
      nonce: active.receipt.nonce,
    })
    const result: BetResult = {
      id: `slide-${active.receipt.nonce}-${Date.now()}`,
      game: 'slide',
      stake: active.stake,
      payout,
      net: payout - active.stake,
      multiplier: won ? active.target : 0,
      won,
      nonce: active.receipt.nonce,
      roll: active.receipt.roll,
      fairness: active.receipt,
      createdAt: Date.now(),
      meta: { target: active.target, sampledMultiplier: active.sampledMultiplier },
    }
    setResults((current) => [result, ...current].slice(0, 12))
    setSettled({ won, multiplier: active.sampledMultiplier })
    setRound(null)
    playSound(won ? (active.target >= 10 ? 'bigwin' : 'win') : 'lose')
  }

  useEffect(() => () => clearTimers(), [])

  const handlePlay = (stake: number, _mode: 'manual' | 'auto') => {
    if (pendingRef.current) return
    const safeStake = Number.isFinite(stake) ? Math.max(1, stake) : 1
    if (!placeStake(safeStake, 'slide')) {
      playSound('lose')
      return
    }
    const receipt = nextRoll('slide')
    const sampledMultiplier = sampledMultiplierFor(receipt.roll)
    const active: ActiveRound = {
      stake: safeStake,
      target,
      receipt,
      sampledMultiplier,
      outcomeIndex: outcomeIndexFor(sampledMultiplier),
    }
    pendingRef.current = active
    setSettled(null)
    setRound(active)
    playSound('spin')
    // The engine starts as soon as its Pixi surface is ready. This retry also
    // covers a slow first renderer initialization without blocking the round.
    clearTimers()
    startTimerRef.current = window.setTimeout(() => {
      startTimerRef.current = null
      ribbonRef.current?.slide(active.outcomeIndex)
    }, 60)
    completionTimerRef.current = window.setTimeout(() => settleRound(), 3200)
  }

  const activeIndex = round?.outcomeIndex ?? outcomeIndexFor(target)
  const targetPercent = ((target - 1.1) / (100 - 1.1)) * 100

  return (
    <GameWorkspace game="slide" onPlay={handlePlay} activeRound={Boolean(round)} results={results}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.24em] text-emerald-300">Target slide</p>
            <h2 className="mt-1 text-2xl font-semibold text-white">Choose a multiplier, then release the ribbon</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-400">The ribbon settles on a provable draw. Reach your target before the line stops to receive the displayed return.</p>
          </div>
          <div className="rounded-2xl border border-gold-300/25 bg-black/20 px-4 py-3 text-right">
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Current target</p>
            <p className="mt-1 text-3xl font-bold text-gold-200">{formatMultiplier(target)}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
          <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
            <span>Target range</span><span className="font-semibold text-emerald-200">1.1x to 100x</span>
          </div>
          <input aria-label="Target multiplier" type="range" min={1.1} max={100} step={0.1} value={target} onChange={(event) => setTarget(Number(event.target.value))} disabled={Boolean(round)} className="mt-3 w-full accent-emerald-400" style={{ background: `linear-gradient(90deg,#34d399 ${targetPercent}%,rgba(255,255,255,.12) ${targetPercent}%)` }} />
          <div className="mt-3 flex flex-wrap gap-2">
            {TARGET_PRESETS.map((preset) => <button key={preset} type="button" disabled={Boolean(round)} onClick={() => setTarget(preset)} className={`rounded-lg border px-3 py-1.5 text-xs transition ${target === preset ? 'border-emerald-300/70 bg-emerald-400/15 text-emerald-100' : 'border-white/10 text-slate-400 hover:border-white/25 hover:text-white'} disabled:cursor-not-allowed disabled:opacity-50`}>{formatMultiplier(preset)}</button>)}
          </div>
        </div>

        <div className="relative overflow-hidden rounded-3xl border border-gold-300/30 bg-[#080b10] p-3 shadow-[0_0_45px_rgba(245,196,81,.1)]">
          <PixiSlideRibbon ref={ribbonRef} tiles={TILES} selectedIndex={activeIndex} sliding={false} width="100%" height={180} onSlideStart={() => playSound('tick')} onComplete={(tile) => settleRound(tile)} />
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center"><span className="rounded-full border border-gold-300/30 bg-black/55 px-3 py-1 text-[10px] uppercase tracking-[0.2em] text-gold-100">settle line</span></div>
        </div>

        <div className={`rounded-2xl border px-4 py-3 ${round ? 'border-emerald-300/30 bg-emerald-400/10' : settled?.won ? 'border-gold-300/35 bg-gold-300/10' : settled ? 'border-rose-300/25 bg-rose-400/10' : 'border-white/10 bg-black/15'}`}>
          {round ? <div className="flex items-center justify-between gap-3"><span className="text-sm text-emerald-100">Ribbon sliding toward its settle point…</span><span className="font-semibold text-white">Target {formatMultiplier(round.target)}</span></div> : settled ? <div className="flex flex-wrap items-center justify-between gap-3"><span className={`text-sm font-semibold ${settled.won ? 'text-gold-100' : 'text-rose-100'}`}>{settled.won ? 'Target reached' : 'Ribbon stopped below target'}</span><span className="font-semibold text-white">Draw {formatMultiplier(settled.multiplier)}</span></div> : <p className="text-sm text-slate-400">Set your target and place a practice-credit round from the dock.</p>}
        </div>

        {results.length > 0 ? <div className="grid grid-cols-3 gap-2 text-center text-xs"><div className="rounded-xl border border-white/10 bg-black/15 px-2 py-2"><p className="text-slate-500">Last draw</p><p className="mt-1 font-semibold text-white">{formatMultiplier(results[0].meta?.sampledMultiplier as number ?? results[0].multiplier)}</p></div><div className="rounded-xl border border-white/10 bg-black/15 px-2 py-2"><p className="text-slate-500">Return</p><p className="mt-1 font-semibold text-emerald-200">{formatCredits(results[0].payout)}</p></div><div className="rounded-xl border border-white/10 bg-black/15 px-2 py-2"><p className="text-slate-500">Status</p><p className={`mt-1 font-semibold ${results[0].won ? 'text-gold-200' : 'text-rose-200'}`}>{results[0].won ? 'Reached' : 'Bust'}</p></div></div> : null}
      </div>
    </GameWorkspace>
  )
}

export default SlideGame
