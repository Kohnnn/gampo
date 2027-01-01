import { useCallback, useEffect, useRef, useState } from 'react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { evaluateSlide, slideOutcomeFromRoll } from '../../core/gameMath'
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
  return slideOutcomeFromRoll(roll)
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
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
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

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

  const settleRound = useCallback(
    (completedTile?: SlideRibbonTile) => {
      const active = pendingRef.current
      if (!active) return
      pendingRef.current = null
      clearTimers()
      const evaluated = evaluateSlide(active.receipt.roll, active.target)
      const won = evaluated.won
      const payout = won ? round2(active.stake * evaluated.multiplier) : 0
      const net = round2(payout - active.stake)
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
        net,
        multiplier: won ? evaluated.multiplier : 0,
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

      const resolver = autoResolveRef.current
      if (resolver) {
        autoResolveRef.current = null
        resolver({ profit: net, won })
      }
    },
    [creditReturn],
  )

  useEffect(() => () => clearTimers(), [])

  const startSlide = useCallback(
    (stake: number) => {
      if (pendingRef.current) return false
      const safeStake = Number.isFinite(stake) ? Math.max(1, stake) : 1
      if (!placeStake(safeStake, 'slide')) {
        playSound('lose')
        return false
      }
      lastStakeRef.current = safeStake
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
      clearTimers()
      startTimerRef.current = window.setTimeout(() => {
        startTimerRef.current = null
        ribbonRef.current?.slide(active.outcomeIndex)
      }, 60)
      completionTimerRef.current = window.setTimeout(() => settleRound(), 3200)
      return true
    },
    [placeStake, settleRound, target],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startSlide(stake)
    },
    [startSlide],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake('slide', lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startSlide(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startSlide])

  const activeIndex = round?.outcomeIndex ?? outcomeIndexFor(target)
  const targetPercent = ((target - 1.1) / (100 - 1.1)) * 100

  return (
    <GameWorkspace
      game="slide"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={Boolean(round)}
      results={results}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-[#00e701]">Target Slide</p>
            <h2 className="mt-1 text-2xl font-black text-white">Choose a multiplier, then release the ribbon</h2>
            <p className="mt-1 max-w-2xl text-sm text-[#b1bad3]">
              The ribbon settles on a provable draw. Reach your target before the line stops to receive the displayed return.
            </p>
          </div>
          <div className="rounded-2xl border border-[#2f4553] bg-[#0f212e] px-4 py-3 text-right">
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#7f94a8]">Current target</p>
            <p className="mt-1 text-3xl font-black text-[#ffce00] tabular-nums">{formatMultiplier(target)}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-[#2f4553] bg-[#0f212e] p-4">
          <div className="flex items-center justify-between gap-3 text-xs text-[#b1bad3]">
            <span>Target range</span>
            <span className="font-bold text-[#00e701]">1.1× to 100×</span>
          </div>
          <input
            aria-label="Target multiplier"
            type="range"
            min={1.1}
            max={100}
            step={0.1}
            value={target}
            onChange={(event) => setTarget(Number(event.target.value))}
            disabled={Boolean(round)}
            className="mt-3 w-full accent-[#00e701]"
            style={{ background: `linear-gradient(90deg,#00e701 ${targetPercent}%,rgba(255,255,255,.12) ${targetPercent}%)` }}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            {TARGET_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={Boolean(round)}
                onClick={() => setTarget(preset)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  target === preset
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[#2f4553] text-[#b1bad3] hover:text-white'
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {formatMultiplier(preset)}
              </button>
            ))}
          </div>
        </div>

        <div className="relative overflow-hidden rounded-3xl border border-[#2f4553] bg-[#080b10] p-3 shadow-[0_0_45px_rgba(245,196,81,0.08)]">
          <PixiSlideRibbon
            ref={ribbonRef}
            tiles={TILES}
            selectedIndex={activeIndex}
            sliding={false}
            width="100%"
            height={180}
            onSlideStart={() => playSound('tick')}
            onComplete={(tile) => settleRound(tile)}
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
            <span className="rounded-full border border-[#ffce00]/40 bg-black/65 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-[#ffce00]">
              settle line
            </span>
          </div>
        </div>

        <div
          className={`rounded-2xl border px-4 py-3 ${
            round
              ? 'border-[#00e701]/40 bg-[#00e701]/10'
              : settled?.won
                ? 'border-[#00e701]/50 bg-[#00e701]/12'
                : settled
                  ? 'border-[#ed4163]/40 bg-[#ed4163]/10'
                  : 'border-[#2f4553] bg-[#0f212e]'
          }`}
        >
          {round ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-[#00e701]">Ribbon sliding toward its settle point…</span>
              <span className="font-bold text-white tabular-nums">Target {formatMultiplier(round.target)}</span>
            </div>
          ) : settled ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className={`text-sm font-bold ${settled.won ? 'text-[#00e701]' : 'text-[#ed4163]'}`}>
                {settled.won ? 'Target reached!' : 'Ribbon stopped below target'}
              </span>
              <span className="font-bold text-white tabular-nums">Draw {formatMultiplier(settled.multiplier)}</span>
            </div>
          ) : (
            <p className="text-sm text-[#b1bad3]">Set your target and place a practice-credit round from the dock.</p>
          )}
        </div>

        {results.length > 0 && (
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-2 py-2">
              <p className="text-[#7f94a8]">Last draw</p>
              <p className="mt-1 font-bold text-white tabular-nums">
                {formatMultiplier((results[0].meta?.sampledMultiplier as number) ?? results[0].multiplier)}
              </p>
            </div>
            <div className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-2 py-2">
              <p className="text-[#7f94a8]">Return</p>
              <p className="mt-1 font-bold text-[#00e701] tabular-nums">{formatCredits(results[0].payout)}</p>
            </div>
            <div className="rounded-xl border border-[#2f4553] bg-[#0f212e] px-2 py-2">
              <p className="text-[#7f94a8]">Status</p>
              <p className={`mt-1 font-bold ${results[0].won ? 'text-[#00e701]' : 'text-[#ed4163]'}`}>
                {results[0].won ? 'Reached' : 'Bust'}
              </p>
            </div>
          </div>
        )}
      </div>
    </GameWorkspace>
  )
}

export default SlideGame
