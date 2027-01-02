import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Flame, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { nextRoll } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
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
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)

  const [predicted, setPredicted] = useState<ColorChoice>('Emerald')
  const [dockStake, setDockStake] = useState(10)
  const [spinning, setSpinning] = useState(false)
  const [winStreak, setWinStreak] = useState(0)
  const [spinSeq, setSpinSeq] = useState(0)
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
      setDockStake(stake)
      playSound('spin')
      triggerHaptic('spinKick')

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setSpinDurationSec(durationSec)
          setTrackOffset(endX)
        })
      })

      timerRef.current = window.setTimeout(() => {
        setSpinning(false)
        setSpinSeq((s) => s + 1)
        setLastLanded({ color: landedColor, won, payout })
        setWinStreak((prev) => (won ? prev + 1 : 0))
        setHistory((prev) => [landedColor, ...prev].slice(0, 14))
        playSound('wheelLand', { volumeScale: 0.7 })
        if (won && payout > 0) {
          creditReturn(payout, 'color', { color: landedColor, multiplier: mult, nonce: receipt.nonce })
          const bigWinThreshold = getBigWinThreshold('color')
          playSound(mult >= bigWinThreshold ? 'bigwin' : 'win')
          triggerHaptic(mult >= bigWinThreshold ? 'bigWin' : 'win')
          if (mult >= bigWinThreshold) {
            setBigWin({ amount: payout, multiplier: mult })
          }
        } else {
          playSound('lose')
          triggerHaptic('tap')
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
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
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
                    triggerHaptic('tap')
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
                  <span className="tabular-nums" style={{ color: cfg.hex }}>{effectiveMultiplier(choice)}×</span>
                </button>
              )
            })}
          </div>
        </div>
      }
    >
      {/* Neon Prism Color Wheel Cabinet */}
      <div className="relative mx-auto flex w-full max-w-4xl flex-col gap-4 overflow-x-clip rounded-3xl border-2 border-amber-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(255,206,0,0.16)_0%,rgba(10,18,30,0.97)_48%,rgba(5,9,16,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,191,36,0.3)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400 via-amber-300 to-rose-500"
        />

        {/* Cabinet Marquee Header: Active Pick + Hot Streak + Recent Rolls Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/45 bg-amber-400/12 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-amber-200">
              <Sparkles className="h-3 w-3 text-amber-300" />
              Prism Wheel
            </span>
            <span className="rounded-full border border-[var(--border)] bg-black/45 px-3 py-1 text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
              Pick: <strong style={{ color: currentChoice.hex }}>{predicted} ({currentChoice.multiplier}×)</strong>
            </span>
            {winStreak > 0 && (
              <motion.span
                key={`color-streak-${winStreak}`}
                initial={reducedMotion ? false : { scale: 0.85 }}
                animate={{ scale: 1 }}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black tabular-nums ${
                  winStreak >= 3
                    ? 'border-amber-300/80 bg-amber-400/20 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.35)]'
                    : 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                }`}
              >
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}× Streak
              </motion.span>
            )}
          </div>

          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
            {history.slice(0, 10).map((item, idx) => (
              <span
                key={`${item}-${idx}`}
                title={item}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[10px] font-black text-slate-950 shadow-md tabular-nums"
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
        <motion.div
          key={`color-carousel-pulse-${spinSeq}`}
          animate={
            lastLanded && !spinning && !reducedMotion
              ? lastLanded.won
                ? { scale: [1, 1.015, 1] }
                : { x: [0, -4, 4, -2, 0] }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.34 }}
          className={`relative overflow-hidden rounded-2xl border bg-[#060c14] py-7 shadow-[inset_0_4px_24px_rgba(0,0,0,0.75)] transition-colors ${
            lastLanded && !spinning
              ? lastLanded.won
                ? 'border-[#00e701]/70 shadow-[0_0_30px_rgba(0,231,1,0.28),inset_0_4px_24px_rgba(0,0,0,0.75)]'
                : 'border-rose-500/45 shadow-[0_0_24px_rgba(237,65,99,0.22),inset_0_4px_24px_rgba(0,0,0,0.75)]'
              : 'border-white/10'
          }`}
        >
          {/* Hit/Miss Ambient Flash */}
          <AnimatePresence>
            {lastLanded && !spinning && !reducedMotion && (
              <motion.div
                key={`color-flash-${spinSeq}`}
                aria-hidden="true"
                initial={{ opacity: 0.7 }}
                animate={{ opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.55 }}
                className="pointer-events-none absolute inset-0 z-10"
                style={{
                  background: lastLanded.won
                    ? 'radial-gradient(circle at 50% 50%, rgba(0,231,1,0.34), transparent 72%)'
                    : 'radial-gradient(circle at 50% 50%, rgba(237,65,99,0.26), transparent 72%)',
                }}
              />
            )}
          </AnimatePresence>

          {/* Side Vignette Masks */}
          <div className="pointer-events-none absolute inset-y-0 left-0 z-20 w-14 bg-gradient-to-r from-[#060c14] to-transparent sm:w-20" />
          <div className="pointer-events-none absolute inset-y-0 right-0 z-20 w-14 bg-gradient-to-l from-[#060c14] to-transparent sm:w-20" />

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
                    <span className="text-lg font-black tabular-nums drop-shadow">{cfg.multiplier}×</span>
                    <span className="text-[10px] font-extrabold uppercase tracking-widest opacity-90">
                      {cfg.short}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </motion.div>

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
                  triggerHaptic('tap')
                }}
                aria-pressed={active}
                className={`relative overflow-hidden rounded-2xl border p-3 text-left transition sm:p-3.5 ${
                  active ? 'scale-[1.02] ring-2 ring-white/80' : 'opacity-80 hover:opacity-100'
                } disabled:cursor-not-allowed disabled:opacity-45`}
                style={{
                  borderColor: active ? cfg.hex : 'var(--border)',
                  background: active ? `${cfg.hex}24` : 'rgba(13,20,30,0.85)',
                  boxShadow: active ? `0 0 22px ${cfg.glow}` : undefined,
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-sm font-black text-white">{choice}</span>
                  <span
                    className="shrink-0 rounded-md px-2 py-0.5 text-xs font-black text-slate-950 tabular-nums"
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
          className={`flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-sm font-bold transition-colors ${
            lastLanded && !spinning
              ? lastLanded.won
                ? 'border-[var(--accent-primary)]/70 bg-[var(--accent-primary)]/14 text-[var(--accent-primary)] shadow-[0_0_20px_rgba(0,231,1,0.22)]'
                : 'border-rose-500/45 bg-rose-950/35 text-rose-200'
              : 'border-white/10 bg-black/35 text-[var(--text-muted)]'
          }`}
        >
          {lastLanded && !spinning ? (
            <>
              <span className="inline-flex min-w-0 items-center gap-2 truncate">
                <Sparkles className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  Landed on <strong style={{ color: COLORS[lastLanded.color].hex }}>{lastLanded.color} ({COLORS[lastLanded.color].multiplier}×)</strong>
                </span>
              </span>
              <span className="shrink-0 font-black tabular-nums">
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

      {/* Sticky Mobile Thumb Action Bar (< md): 4-Color Quick Pills + Spin CTA */}
      <div
        data-mobile-thumb-bar="color-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-4 gap-1">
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
                  triggerHaptic('tap')
                }}
                className={`flex min-h-[36px] items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[10px] font-black transition active:scale-[0.97] disabled:opacity-45 ${
                  active ? 'text-white ring-1 ring-white/80' : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                }`}
                style={active ? { borderColor: cfg.hex, backgroundColor: `${cfg.hex}33` } : undefined}
              >
                <span>{cfg.short}</span>
                <span className="tabular-nums" style={{ color: cfg.hex }}>{effectiveMultiplier(choice)}×</span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          disabled={spinning}
          onClick={() => handlePlay(dockStake)}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {spinning ? 'Spinning…' : `Spin ${predicted} · ${formatCredits(dockStake)}`}
          </span>
        </button>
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
