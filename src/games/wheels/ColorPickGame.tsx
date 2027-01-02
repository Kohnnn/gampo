import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { formatCredits, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

type ColorChoice = 'Emerald' | 'Sapphire' | 'Ruby' | 'Gold'

const COLORS: Record<
  ColorChoice,
  { multiplier: number; hex: string; glow: string; bg: string; short: string }
> = {
  Emerald: { multiplier: 2, hex: '#00e701', glow: 'rgba(0,231,1,0.45)', bg: 'from-emerald-500 to-emerald-700', short: 'EM' },
  Sapphire: { multiplier: 2, hex: '#1475e1', glow: 'rgba(20,117,225,0.45)', bg: 'from-blue-500 to-blue-700', short: 'SA' },
  Ruby: { multiplier: 5, hex: '#ed4163', glow: 'rgba(237,65,99,0.5)', bg: 'from-rose-500 to-rose-700', short: 'RU' },
  Gold: { multiplier: 14, hex: '#ffce00', glow: 'rgba(255,206,0,0.55)', bg: 'from-amber-400 to-amber-600', short: 'AU' },
}

const CHOICE_ORDER: ColorChoice[] = ['Emerald', 'Sapphire', 'Ruby', 'Gold']

// 15-tile classic wheel strip: 6 Emerald (2x), 6 Sapphire (2x), 2 Ruby (5x), 1 Gold (14x)
const PATTERN: ColorChoice[] = [
  'Gold',
  'Emerald', 'Sapphire', 'Emerald', 'Sapphire', 'Ruby',
  'Emerald', 'Sapphire', 'Emerald', 'Sapphire', 'Ruby',
  'Emerald', 'Sapphire', 'Emerald', 'Sapphire',
]

const TILE_W = 84
const TILE_GAP = 8
const STRIDE = TILE_W + TILE_GAP
const BASE_LOOPS = 6
const STRIP_TILES: ColorChoice[] = Array.from(
  { length: PATTERN.length * BASE_LOOPS },
  (_, idx) => PATTERN[idx % PATTERN.length],
)

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-color') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

export function ColorPickGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)

  const [predicted, setPredicted] = useState<ColorChoice>('Emerald')
  const [spinning, setSpinning] = useState(false)
  const [trackOffset, setTrackOffset] = useState(PATTERN.length * STRIDE)
  const [spinDurationSec, setSpinDurationSec] = useState(2.2)
  const [lastLanded, setLastLanded] = useState<{ color: ColorChoice; won: boolean; payout: number } | null>(null)
  const [history, setHistory] = useState<ColorChoice[]>(['Emerald', 'Sapphire', 'Ruby', 'Emerald', 'Sapphire'])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const lastStakeRef = useRef(10)
  const timerRef = useRef<number | null>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const effectiveMultiplier = useCallback(
    (choice: ColorChoice) => oddsPayoutMultiplier(COLORS[choice].multiplier, 0.96, oddsMode),
    [oddsMode],
  )

  const currentChoice = useMemo(
    () => ({ ...COLORS[predicted], multiplier: effectiveMultiplier(predicted) }),
    [effectiveMultiplier, predicted],
  )

  const startSpin = useCallback(
    (stake: number) => {
      if (spinning || !placeStake(stake, 'color')) return false
      setBigWin(null)
      lastStakeRef.current = stake

      const receipt = nextRoll('color')
      const landedIdx = Math.min(PATTERN.length - 1, Math.floor(receipt.roll * PATTERN.length))
      const landedColor = PATTERN[landedIdx]
      const won = landedColor === predicted
      const mult = effectiveMultiplier(landedColor)
      const payout = won ? round2(stake * mult) : 0
      const net = round2(payout - stake)

      const viewWidth = viewportRef.current?.clientWidth || 640
      const centerOffset = viewWidth / 2 - TILE_W / 2
      const startTileIndex = PATTERN.length + (landedIdx % PATTERN.length)
      const targetTileIndex = PATTERN.length * (turboMode ? 2 : 4) + landedIdx

      // Reset seamlessly to start band first, then animate smoothly to targetTileIndex
      const startX = centerOffset - startTileIndex * STRIDE
      const endX = centerOffset - targetTileIndex * STRIDE
      const durationSec = turboMode ? 0.42 : 2.2

      setSpinning(true)
      setLastLanded(null)
      setSpinDurationSec(0)
      setTrackOffset(startX)
      playSound('spin')

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setSpinDurationSec(durationSec)
          setTrackOffset(endX)
        })
      })

      timerRef.current = window.setTimeout(() => {
        setSpinning(false)
        setLastLanded({ color: landedColor, won, payout })
        setHistory((prev) => [landedColor, ...prev].slice(0, 14))
        if (won && payout > 0) {
          creditReturn(payout, 'color', { color: landedColor, multiplier: mult, nonce: receipt.nonce })
          const bigWinThreshold = getBigWinThreshold('color')
          playSound(mult >= bigWinThreshold ? 'bigwin' : 'win')
          if (mult >= bigWinThreshold) {
            setBigWin({ amount: payout, multiplier: mult })
          }
        } else {
          playSound('lose')
        }

        const result: BetResult = {
          id: `color-${Date.now()}-${receipt.nonce}`,
          game: 'color',
          stake,
          payout,
          net,
          multiplier: won ? mult : 0,
          won,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: { predicted, landed: landedColor },
        }
        setResults((prev) => [result, ...prev].slice(0, 12))

        const resolve = autoResolveRef.current
        if (resolve) {
          autoResolveRef.current = null
          resolve({ profit: net, won })
        }
      }, Math.round(durationSec * 1000) + 60)

      return true
    },
    [creditReturn, effectiveMultiplier, placeStake, predicted, spinning, turboMode],
  )

  const handlePlay = useCallback(
    (stake: number) => {
      startSpin(stake)
    },
    [startSpin],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startSpin(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startSpin])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    handlePlay(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || !spinning)

  return (
    <GameWorkspace
      game="color"
      onPlay={handlePlay}
      supportsAuto
      onAutoTick={handleAutoTick}
      activeRound={spinning}
      expectedMultiplier={currentChoice.multiplier}
      results={results}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Quick Color Pick</span>
          <div className="grid grid-cols-2 gap-1.5">
            {CHOICE_ORDER.map((choice) => {
              const cfg = COLORS[choice]
              return (
                <button
                  key={choice}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    setPredicted(choice)
                    playSound('click')
                  }}
                  className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-extrabold transition ${
                    predicted === choice
                      ? 'text-white ring-1 ring-white/70'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                  } disabled:opacity-45`}
                  style={
                    predicted === choice
                      ? { borderColor: cfg.hex, backgroundColor: `${cfg.hex}2a` }
                      : undefined
                  }
                >
                  <span>{choice}</span>
                  <span style={{ color: cfg.hex }}>{effectiveMultiplier(choice)}×</span>
                </button>
              )
            })}
          </div>
        </div>
      }
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-5">
        {/* Streak History Pill Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-extrabold text-[var(--text-primary)]">
            Pick: <strong style={{ color: currentChoice.hex }}>{predicted} ({currentChoice.multiplier}×)</strong>
          </span>

          <div className="flex items-center gap-1.5 overflow-hidden">
            {history.slice(0, 10).map((item, idx) => (
              <span
                key={`${item}-${idx}`}
                title={item}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[10px] font-black text-slate-950 shadow-md"
                style={{
                  backgroundColor: COLORS[item].hex,
                  opacity: idx === 0 ? 1 : Math.max(0.45, 1 - idx * 0.06),
                }}
              >
                {COLORS[item].multiplier}×
              </span>
            ))}
          </div>
        </div>

        {/* Kinetic Neon Tile Carousel with Center Glowing Laser Pointer */}
        <div className="relative overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--bg-canvas)] py-8 shadow-[inset_0_4px_24px_rgba(0,0,0,0.65)]">
          {/* Side Vignette Masks */}
          <div className="pointer-events-none absolute inset-y-0 left-0 z-20 w-20 bg-gradient-to-r from-[var(--bg-canvas)] to-transparent" />
          <div className="pointer-events-none absolute inset-y-0 right-0 z-20 w-20 bg-gradient-to-l from-[var(--bg-canvas)] to-transparent" />

          {/* Glowing Vertical Center Laser Pointer */}
          <div className="pointer-events-none absolute inset-y-2 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center justify-between">
            <div className="h-0 w-0 border-x-[9px] border-t-[13px] border-x-transparent border-t-[var(--accent-gold)] drop-shadow-[0_0_10px_rgba(255,206,0,0.95)]" />
            <div className="h-full w-[2.5px] bg-gradient-to-b from-[var(--accent-gold)] via-white to-[var(--accent-gold)] shadow-[0_0_14px_rgba(255,206,0,0.9)]" />
            <div className="h-0 w-0 border-x-[9px] border-b-[13px] border-x-transparent border-b-[var(--accent-gold)] drop-shadow-[0_0_10px_rgba(255,206,0,0.95)]" />
          </div>

          {/* Sliding Tile Strip */}
          <div ref={viewportRef} className="relative h-[96px] w-full overflow-hidden">
            <div
              className="flex items-center"
              style={{
                gap: `${TILE_GAP}px`,
                transform: `translate3d(${trackOffset}px, 0, 0)`,
                transition:
                  spinDurationSec > 0
                    ? `transform ${spinDurationSec}s cubic-bezier(0.08, 0.85, 0.14, 1)`
                    : 'none',
              }}
            >
              {STRIP_TILES.map((color, idx) => {
                const cfg = COLORS[color]
                return (
                  <div
                    key={idx}
                    style={{
                      width: TILE_W,
                      minWidth: TILE_W,
                      height: 88,
                      boxShadow: `0 6px 20px ${cfg.glow}, inset 0 1px 0 rgba(255,255,255,0.35)`,
                    }}
                    className={`flex flex-col items-center justify-center rounded-2xl border border-white/25 bg-gradient-to-b ${cfg.bg} text-white`}
                  >
                    <span className="text-lg font-black drop-shadow">{cfg.multiplier}×</span>
                    <span className="text-[10px] font-extrabold uppercase tracking-widest opacity-90">
                      {cfg.short}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Interactive Color Tier Selector Cards */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {CHOICE_ORDER.map((choice) => {
            const cfg = COLORS[choice]
            const active = predicted === choice
            return (
              <button
                key={choice}
                type="button"
                disabled={spinning}
                onClick={() => {
                  setPredicted(choice)
                  playSound('click')
                }}
                aria-pressed={active}
                className={`relative overflow-hidden rounded-2xl border p-3.5 text-left transition ${
                  active ? 'scale-[1.02] ring-2 ring-white/80' : 'opacity-80 hover:opacity-100'
                } disabled:cursor-not-allowed disabled:opacity-45`}
                style={{
                  borderColor: active ? cfg.hex : 'var(--border)',
                  background: active ? `${cfg.hex}24` : 'var(--bg-panel)',
                  boxShadow: active ? `0 0 22px ${cfg.glow}` : undefined,
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-white">{choice}</span>
                  <span
                    className="rounded-md px-2 py-0.5 text-xs font-black text-slate-950"
                    style={{ backgroundColor: cfg.hex }}
                  >
                    {effectiveMultiplier(choice)}×
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {choice === 'Gold' ? '1 / 15 jackpot slot' : choice === 'Ruby' ? '2 / 15 ruby slots' : '6 / 15 core slots'}
                </p>
              </button>
            )
          })}
        </div>

        {/* Result Readout Bar (fixed height so spin/settle causes 0px shift) */}
        <div
          aria-live="polite"
          className={`flex min-h-[48px] items-center justify-between rounded-2xl border px-4 py-2.5 text-sm font-bold transition-colors ${
            lastLanded && !spinning
              ? lastLanded.won
                ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
              : 'border-[var(--border)] bg-[var(--bg-panel)]/70 text-[var(--text-muted)]'
          }`}
        >
          {lastLanded && !spinning ? (
            <>
              <span className="inline-flex items-center gap-2">
                <Sparkles className="h-4 w-4" />
                Landed on <strong style={{ color: COLORS[lastLanded.color].hex }}>{lastLanded.color} ({COLORS[lastLanded.color].multiplier}×)</strong>
              </span>
              <span className="font-black tabular-nums">
                {lastLanded.won ? `+${formatCredits(lastLanded.payout)}` : 'No Match'}
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-2 text-xs font-semibold">
                <Sparkles className="h-3.5 w-3.5 opacity-60" />
                {spinning ? 'Wheel spinning…' : 'Choose a color & spin'}
              </span>
              <span className="text-xs font-bold tabular-nums opacity-70">—</span>
            </>
          )}
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="color"
        gameTitle="Color Pick"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default ColorPickGame
