import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import type { BetResult } from '../../core/types'
import { nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { PixiSlideRibbon, type PixiSlideRibbonHandle, type SlideRibbonTile } from '../../engines/wheel'

const TILES: readonly SlideRibbonTile[] = [
  { label: '1.12×', multiplier: 1.12, color: '#475569' },
  { label: '1.35×', multiplier: 1.35, color: '#22d3ee' },
  { label: '1.75×', multiplier: 1.75, color: '#38bdf8' },
  { label: '2.25×', multiplier: 2.25, color: '#1475e1' },
  { label: '3.45×', multiplier: 3.45, color: '#00e701' },
  { label: '5.80×', multiplier: 5.8, color: '#10b981' },
  { label: '12.40×', multiplier: 12.4, color: '#a855f7' },
  { label: '24.80×', multiplier: 24.8, color: '#f97316' },
  { label: '50.00×', multiplier: 50, color: '#ed4163' },
  { label: '100.0×', multiplier: 100, color: '#ffce00' },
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
  return 1.1 + Math.pow(Math.min(1, Math.max(0, roll)), 2.15) * 98.9
}

function readDockStake(game: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById(`stake-${game}`) as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function badgeColorFor(mult: number): string {
  if (mult >= 50) return '#ffce00'
  if (mult >= 10) return '#a855f7'
  if (mult >= 3) return '#00e701'
  if (mult >= 2) return '#1475e1'
  return '#38bdf8'
}

export function SlideGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const [target, setTarget] = useState(2)
  const [round, setRound] = useState<ActiveRound | null>(null)
  const [settled, setSettled] = useState<{ won: boolean; multiplier: number } | null>(null)
  const [shockwaveKey, setShockwaveKey] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  const ribbonRef = useRef<PixiSlideRibbonHandle | null>(null)
  const pendingRef = useRef<ActiveRound | null>(null)
  const completionTimerRef = useRef<number | null>(null)
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const clearCompletionTimer = () => {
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
      clearCompletionTimer()
      const won = active.sampledMultiplier >= active.target
      const effectiveTarget = oddsPayoutMultiplier(active.target, 0.97, oddsMode)
      const payout = won ? round2(active.stake * effectiveTarget) : 0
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
        multiplier: won ? effectiveTarget : 0,
        won,
        nonce: active.receipt.nonce,
        roll: active.receipt.roll,
        fairness: active.receipt,
        createdAt: Date.now(),
        meta: { target: active.target, sampledMultiplier: active.sampledMultiplier },
      }
      setResults((current) => [result, ...current].slice(0, 14))
      setSettled({ won, multiplier: active.sampledMultiplier })
      setShockwaveKey((k) => k + 1)
      setRound(null)
      playSound('slotWheelLand')
      if (won && effectiveTarget >= getBigWinThreshold('slide')) {
        setBigWin({ amount: payout, multiplier: effectiveTarget })
        playSound('bigwin')
      } else {
        playSound(won ? 'win' : 'lose')
      }

      const resolver = autoResolveRef.current
      if (resolver) {
        autoResolveRef.current = null
        resolver({ profit: net, won })
      }
    },
    [creditReturn, oddsMode],
  )

  useEffect(() => () => clearCompletionTimer(), [])

  const startSlide = useCallback(
    (stake: number) => {
      if (pendingRef.current) return false
      const safeStake = Number.isFinite(stake) ? Math.max(1, stake) : 1
      if (!placeStake(safeStake, 'slide')) {
        playSound('lose')
        return false
      }
      setBigWin(null)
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
      window.setTimeout(() => ribbonRef.current?.slide(active.outcomeIndex), 60)
      completionTimerRef.current = window.setTimeout(() => settleRound(), turboMode ? 1100 : 3400)
      return true
    },
    [placeStake, settleRound, target, turboMode],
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

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake('slide', lastStakeRef.current))
  }, Boolean(bigWin) || !round)

  return (
    <GameWorkspace
      game="slide"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={Boolean(round)}
      expectedMultiplier={oddsPayoutMultiplier(target, 0.97, oddsMode)}
      results={results}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Target Multiplier</span>
            <strong className="font-black text-[var(--accent-gold)] tabular-nums">
              {formatMultiplier(target)}
            </strong>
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
            className="w-full accent-[var(--accent-primary)]"
            style={{ background: `linear-gradient(90deg,var(--accent-primary) ${targetPercent}%,rgba(255,255,255,.12) ${targetPercent}%)` }}
          />
          <div className="grid grid-cols-3 gap-1">
            {TARGET_PRESETS.slice(0, 6).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={Boolean(round)}
                onClick={() => {
                  playSound('click')
                  setTarget(preset)
                }}
                className={`rounded-md border py-1.5 text-[11px] font-bold tabular-nums transition ${
                  target === preset
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                } disabled:opacity-45`}
              >
                {formatMultiplier(preset)}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        {/* Live Recent-Multiplier History Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-500/30 bg-[#0d1924]/90 px-3.5 py-2 shadow-inner">
          <div className="inline-flex items-center gap-2 text-xs">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <span className="font-semibold text-[var(--text-muted)]">Target</span>
            <strong className="font-black text-[var(--accent-gold)] tabular-nums">
              {formatMultiplier(target)}
            </strong>
          </div>

          <div
            aria-label="Recent slide outcomes"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {results.length === 0 ? (
              <span className="text-[11px] font-semibold text-slate-500">Launch ribbon to log outcomes</span>
            ) : (
              results.slice(0, 10).map((item) => {
                const drawnMult = Number(item.meta?.sampledMultiplier ?? item.multiplier)
                const accent = badgeColorFor(drawnMult)
                return (
                  <span
                    key={item.id}
                    style={{
                      borderColor: `${accent}99`,
                      backgroundColor: item.won ? `${accent}28` : 'rgba(15,23,42,0.75)',
                      color: item.won ? '#ffffff' : '#94a3b8',
                    }}
                    className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums"
                  >
                    {drawnMult.toFixed(2)}×
                  </span>
                )
              })
            )}
          </div>
        </div>

        {/* High-Contrast Metallic Bezel Slide Ribbon Stage + Brass Pointer Glow + Shockwave Ring */}
        <div className="relative overflow-hidden rounded-2xl border-[3px] border-slate-400/55 bg-[linear-gradient(180deg,#253647_0%,#0f1c28_18%,#09131c_82%,#253647_100%)] p-2.5 shadow-[0_22px_50px_rgba(0,0,0,0.6),inset_0_2px_4px_rgba(255,255,255,0.22)]">
          {/* Crisp Brass Center Pointer Glow Top & Bottom */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-0.5 z-20 -translate-x-1/2"
          >
            <span className="block h-3.5 w-6 rounded-b-lg border border-amber-200 bg-gradient-to-b from-amber-200 via-amber-400 to-amber-700 shadow-[0_0_20px_rgba(251,191,36,0.9)]" />
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0.5 left-1/2 z-20 -translate-x-1/2"
          >
            <span className="block h-3.5 w-6 rounded-t-lg border border-amber-200 bg-gradient-to-t from-amber-200 via-amber-400 to-amber-700 shadow-[0_0_20px_rgba(251,191,36,0.9)]" />
          </div>

          {/* Landing Shockwave Ring centered on laser needle */}
          <AnimatePresence>
            {shockwaveKey > 0 && settled && (
              <motion.div
                key={shockwaveKey}
                initial={{ scale: 0.35, opacity: 0.9 }}
                animate={{ scale: 2.1, opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.6, ease: 'easeOut' }}
                aria-hidden="true"
                className={`pointer-events-none absolute left-1/2 top-1/2 z-20 h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 ${
                  settled.won
                    ? 'border-[#00e701] shadow-[0_0_32px_rgba(0,231,1,0.75)]'
                    : 'border-rose-500 shadow-[0_0_28px_rgba(244,63,94,0.65)]'
                }`}
              />
            )}
          </AnimatePresence>

          <PixiSlideRibbon
            ref={ribbonRef}
            tiles={TILES}
            selectedIndex={activeIndex}
            sliding={false}
            turbo={turboMode}
            width="100%"
            height={216}
            onTileTick={(idx) => playSound('reelTick', { step: idx })}
            onComplete={(tile) => settleRound(tile)}
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center">
            <span className="rounded-full border border-amber-300/60 bg-[var(--bg-canvas)]/90 px-3 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.2em] text-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.3)]">
              Brass Laser Settle Line
            </span>
          </div>
        </div>

        {/* Quick Preset Strip */}
        <div className="flex flex-wrap justify-center gap-1.5">
          {TARGET_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={Boolean(round)}
              onClick={() => {
                playSound('click')
                setTarget(preset)
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs font-extrabold tabular-nums transition ${
                target === preset
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              } disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {formatMultiplier(preset)}
            </button>
          ))}
        </div>

        {/* Status Bar */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-bold ${
            round
              ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]'
              : settled?.won
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : settled
                  ? 'border-[var(--accent-danger)]/40 bg-[var(--accent-danger)]/10 text-[var(--accent-danger)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
          }`}
        >
          <span>
            {round
              ? `Sliding toward brass laser needle · Target ${formatMultiplier(round.target)}`
              : settled
                ? settled.won
                  ? `Target hit! Landed ${formatMultiplier(settled.multiplier)}`
                  : `Stopped at ${formatMultiplier(settled.multiplier)} (below ${formatMultiplier(target)})`
                : 'Select target multiplier and start round'}
          </span>
          {results.length > 0 && (
            <span className="text-[var(--text-primary)] tabular-nums">
              Return {formatCredits(results[0].payout)}
            </span>
          )}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="slide"
        gameTitle="Slide"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default SlideGame
