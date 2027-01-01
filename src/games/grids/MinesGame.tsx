import { useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, Shuffle, Sparkles } from 'lucide-react'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from '../../engines/grid'
import { nextInt, shuffle } from '../../core/rng'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

const TOTAL_TILES = 25
const MINE_COUNTS = Array.from({ length: 24 }, (_, idx) => idx + 1)

// Deterministic 8-ray sparkle burst geometry for safe gem reveals
const GEM_SPARKLE_RAYS = [
  { angle: 0, dist: 30, size: 5.5, color: '#86efac' },
  { angle: 45, dist: 26, size: 4.5, color: '#fde047' },
  { angle: 90, dist: 30, size: 5.5, color: '#00e701' },
  { angle: 135, dist: 26, size: 4.5, color: '#fde047' },
  { angle: 180, dist: 30, size: 5.5, color: '#86efac' },
  { angle: 225, dist: 26, size: 4.5, color: '#fde047' },
  { angle: 270, dist: 30, size: 5.5, color: '#00e701' },
  { angle: 315, dist: 26, size: 4.5, color: '#fde047' },
] as const

type TileState = {
  id: number
  kind: 'hidden' | 'gem' | 'bomb'
  revealed: boolean
  detonated?: boolean
  missed?: boolean
}

type WinBannerState = {
  multiplier: number
  profit: number
  payout: number
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-mines') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function makeInitialTiles(): TileState[] {
  return Array.from({ length: TOTAL_TILES }, (_, index) => ({
    id: index,
    kind: 'hidden',
    revealed: false,
  }))
}

function minesMultiplier(picks: number, mineCount: number, effectiveRtp = 0.97): number {
  if (picks <= 0) return 1
  let survivalProbability = 1
  for (let step = 0; step < picks; step += 1) {
    survivalProbability *= (TOTAL_TILES - mineCount - step) / (TOTAL_TILES - step)
  }
  if (survivalProbability <= 0) return 1
  return round2(Math.min(500, effectiveRtp / survivalProbability))
}

function formatCompactGc(amount: number): string {
  const safe = Number.isFinite(amount) ? round2(amount) : 0
  return Number.isInteger(safe) ? `${safe.toLocaleString()} GC` : `${safe.toFixed(2)} GC`
}

function EmeraldGemSvg({ dimmed }: { dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none h-[66%] w-[66%] select-none ${
        dimmed ? 'opacity-50 saturate-75' : 'drop-shadow-[0_0_16px_rgba(0,231,1,0.82)]'
      }`}
    >
      <defs>
        <linearGradient id="mines-gem-top" x1="18" y1="10" x2="62" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#d9ffe0" />
          <stop offset="45%" stopColor="#00e701" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id="mines-gem-left" x1="12" y1="24" x2="40" y2="72" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#065f46" />
        </linearGradient>
        <linearGradient id="mines-gem-right" x1="68" y1="24" x2="40" y2="72" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#022c22" />
        </linearGradient>
      </defs>
      <polygon points="24,12 56,12 70,30 40,70 10,30" fill="url(#mines-gem-top)" />
      <polygon points="24,12 10,30 26,30" fill="#6ee7b7" fillOpacity="0.72" />
      <polygon points="56,12 70,30 54,30" fill="#047857" fillOpacity="0.75" />
      <polygon points="10,30 26,30 40,70" fill="url(#mines-gem-left)" />
      <polygon points="70,30 54,30 40,70" fill="url(#mines-gem-right)" />
      <polygon points="26,30 54,30 40,70" fill="#00e701" fillOpacity="0.58" />
      <polygon points="28,17 52,17 56,28 24,28" fill="#ecfdf5" fillOpacity="0.72" />
      <polygon
        points="24,12 56,12 70,30 40,70 10,30"
        stroke="#bbf7d0"
        strokeOpacity="0.9"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M10 30H70M26 30L40 70L54 30M24 12L26 30M56 12L54 30" stroke="#ecfdf5" strokeOpacity="0.42" strokeWidth="1.1" />
    </svg>
  )
}

function GemBurstSparkles({ turbo }: { turbo: boolean }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
      <motion.span
        initial={{ scale: 0.3, opacity: 0.9 }}
        animate={{ scale: 1.55, opacity: 0 }}
        transition={{ duration: turbo ? 0.16 : 0.42, ease: 'easeOut' }}
        className="absolute inset-2 rounded-full border-2 border-emerald-300/80 shadow-[0_0_16px_rgba(0,231,1,0.7)]"
      />
      {GEM_SPARKLE_RAYS.map((ray) => {
        const rad = (ray.angle * Math.PI) / 180
        const tx = Math.cos(rad) * ray.dist
        const ty = Math.sin(rad) * ray.dist
        return (
          <motion.span
            key={ray.angle}
            initial={{ x: 0, y: 0, scale: 1.1, opacity: 1, rotate: 0 }}
            animate={{ x: tx, y: ty, scale: 0.15, opacity: 0, rotate: 90 }}
            transition={{ duration: turbo ? 0.18 : 0.46, ease: 'easeOut' }}
            style={{
              width: ray.size,
              height: ray.size,
              backgroundColor: ray.color,
              boxShadow: `0 0 8px ${ray.color}`,
            }}
            className="absolute left-1/2 top-1/2 -ml-[2.5px] -mt-[2.5px] rotate-45 rounded-[1px]"
          />
        )
      })}
    </span>
  )
}

function NavalMineSvg({ detonated, dimmed }: { detonated?: boolean; dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none h-[68%] w-[68%] select-none ${
        detonated
          ? 'drop-shadow-[0_0_20px_rgba(255,48,88,0.95)]'
          : dimmed
            ? 'opacity-50 saturate-75'
            : 'drop-shadow-[0_0_10px_rgba(244,63,94,0.65)]'
      }`}
    >
      <defs>
        <radialGradient id="mines-bomb-body" cx="36%" cy="32%" r="65%">
          <stop offset="0%" stopColor="#64748b" />
          <stop offset="48%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#090d16" />
        </radialGradient>
        <radialGradient id="mines-bomb-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff1f2" />
          <stop offset="40%" stopColor="#ff2e55" />
          <stop offset="100%" stopColor="#9f1239" />
        </radialGradient>
      </defs>
      {detonated && (
        <path
          d="M40 3 L47 21 L66 11 L57 29 L77 35 L59 45 L71 64 L50 56 L40 77 L30 56 L9 64 L21 45 L3 35 L23 29 L14 11 L33 21 Z"
          fill="#ff2e55"
          fillOpacity="0.38"
        />
      )}
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
        <g key={deg} transform={`rotate(${deg} 40 40)`}>
          <rect x="37" y="9" width="6" height="12" rx="2.5" fill="#334155" stroke="#0f172a" strokeWidth="1" />
          <circle cx="40" cy="11" r="2.2" fill={detonated ? '#fb7185' : '#94a3b8'} />
        </g>
      ))}
      <circle cx="40" cy="40" r="21" fill="url(#mines-bomb-body)" stroke="#475569" strokeWidth="1.6" />
      <circle cx="40" cy="40" r="8.5" fill="url(#mines-bomb-core)" />
      <circle cx="40" cy="40" r="8.5" stroke="#fda4af" strokeOpacity="0.7" strokeWidth="1.2" />
      <path d="M27 32 C29 26, 35 23, 41 23" stroke="#e2e8f0" strokeOpacity="0.45" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}

export function MinesGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtp = oddsBoostedRtp(0.97, oddsMode)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)

  const [bombCount, setBombCount] = useState<number>(3)
  const [inRound, setInRound] = useState(false)
  const [picks, setPicks] = useState(0)
  const [cells, setCells] = useState<TileState[]>(makeInitialTiles)
  const [bombs, setBombs] = useState<Set<number>>(new Set())
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [winBanner, setWinBanner] = useState<WinBannerState | null>(null)
  const [detonationSeq, setDetonationSeq] = useState(0)
  const [detonatedOrigin, setDetonatedOrigin] = useState<{ xPct: number; yPct: number }>({ xPct: 50, yPct: 50 })
  const backdropRef = useRef<PixiGridBackdropHandle>(null)

  const safeTotal = TOTAL_TILES - bombCount
  const multiplier = useMemo(() => minesMultiplier(picks, bombCount, effectiveRtp), [picks, bombCount, effectiveRtp])
  const nextTileMultiplier = useMemo(
    () => (picks < safeTotal ? minesMultiplier(picks + 1, bombCount, effectiveRtp) : multiplier),
    [picks, safeTotal, bombCount, effectiveRtp, multiplier],
  )
  const effectivePreviewStake = inRound && roundStake > 0 ? roundStake : readDockStake(10)
  const nextSafeProfit = round2(effectivePreviewStake * Math.max(0, nextTileMultiplier - 1))
  const profit = round2(roundStake * (multiplier - 1))
  const canCashOut = inRound && picks > 0

  // Escalating ambient danger pulse intensity as safe picks stack up
  const dangerLevel = inRound
    ? Math.min(1, (picks / Math.max(1, Math.min(7, safeTotal))) * (0.72 + bombCount / 36))
    : 0

  const finish = (payout: number, won: boolean, meta?: Record<string, unknown>) => {
    const result: BetResult = {
      id: `mines-${Date.now()}-${results.length}`,
      game: 'mines',
      stake: roundStake,
      payout,
      net: round2(payout - roundStake),
      multiplier: payout > 0 ? round2(payout / Math.max(1, roundStake)) : 0,
      won,
      createdAt: Date.now(),
      meta,
    }
    setResults((current) => [result, ...current].slice(0, 8))
  }

  const startRound = (amount: number) => {
    if (inRound || !placeStake(amount, 'mines')) return
    const positions = shuffle('mines:bombs', Array.from({ length: TOTAL_TILES }, (_, index) => index)).slice(
      0,
      bombCount,
    )
    setBombs(new Set(positions))
    setCells(makeInitialTiles())
    setRoundStake(amount)
    setPicks(0)
    setWinBanner(null)
    setInRound(true)
    playSound('deal')
  }

  const cashOut = (picksOverride = picks) => {
    if (!inRound || picksOverride <= 0) return
    const effectiveMultiplier = minesMultiplier(picksOverride, bombCount, effectiveRtp)
    const payout = round2(roundStake * effectiveMultiplier)
    const collectedProfit = round2(payout - roundStake)
    creditReturn(payout, 'mines', { picks: picksOverride, mines: bombCount, multiplier: effectiveMultiplier })
    if (effectiveMultiplier >= getBigWinThreshold('mines')) {
      setBigWin({ amount: payout, multiplier: effectiveMultiplier })
      playSound('bigwin')
    } else {
      playSound('cashout')
    }
    backdropRef.current?.triggerBurst(0.5, 0.5, '#00e701', 'win')
    finish(payout, true, { picks: picksOverride, mines: bombCount, multiplier: effectiveMultiplier })
    setWinBanner({
      multiplier: effectiveMultiplier,
      profit: collectedProfit,
      payout,
    })
    setCells((current) =>
      current.map((tile, idx) =>
        tile.revealed
          ? tile
          : {
              ...tile,
              revealed: true,
              kind: bombs.has(idx) ? 'bomb' : 'gem',
              missed: true,
            },
      ),
    )
    setInRound(false)
    setBombs(new Set())
  }

  const onTileClick = (index: number) => {
    if (!inRound || cells[index]?.revealed) return
    const isBomb = bombs.has(index)
    const nx = ((index % 5) + 0.5) / 5
    const ny = (Math.floor(index / 5) + 0.5) / 5
    backdropRef.current?.triggerBurst(nx, ny, isBomb ? '#ff2e55' : '#00e701', isBomb ? 'bomb' : 'gem')

    if (isBomb) {
      playSound('explode')
      setDetonatedOrigin({ xPct: nx * 100, yPct: ny * 100 })
      setDetonationSeq((seq) => seq + 1)
      setCells((current) =>
        current.map((tile, idx) => {
          if (idx === index) {
            return { ...tile, revealed: true, kind: 'bomb', detonated: true }
          }
          if (tile.revealed) return tile
          return {
            ...tile,
            revealed: true,
            kind: bombs.has(idx) ? 'bomb' : 'gem',
            missed: true,
          }
        }),
      )
      finish(0, false, { picks, bombs: bombCount })
      setWinBanner(null)
      setInRound(false)
      setPicks(0)
      return
    }

    const nextPicks = picks + 1
    // Studio pentatonic pitch-escalating gem reveal chime
    playSound('minesReveal', { step: Math.max(0, nextPicks - 1) })

    const nextCells = cells.map((tile, idx): TileState =>
      idx === index ? { ...tile, revealed: true, kind: 'gem' } : tile,
    )
    setCells(nextCells)
    setPicks(nextPicks)
    if (nextPicks >= safeTotal) {
      cashOut(nextPicks)
    }
  }

  const pickRandomTile = () => {
    if (!inRound) return
    const hiddenIndices = cells
      .map((tile, idx) => (!tile.revealed ? idx : -1))
      .filter((idx) => idx >= 0)
    if (!hiddenIndices.length) return
    const chosen = hiddenIndices[nextInt(`mines:random:${Date.now()}:${picks}`, hiddenIndices.length)]
    onTileClick(chosen)
  }

  const dangerBorderClass =
    dangerLevel >= 0.65
      ? 'border-rose-500/65 shadow-[0_0_40px_rgba(244,63,94,0.34),inset_0_0_28px_rgba(244,63,94,0.16)]'
      : dangerLevel >= 0.25
        ? 'border-amber-400/55 shadow-[0_0_32px_rgba(245,196,81,0.24),inset_0_0_20px_rgba(245,196,81,0.12)]'
        : 'border-amber-400/20 shadow-[0_14px_36px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,224,130,0.14)]'

  return (
    <GameWorkspace
      game="mines"
      onPlay={startRound}
      activeRound={inRound}
      onCashOut={canCashOut ? () => cashOut() : undefined}
      supportsAuto={false}
      expectedMultiplier={inRound ? nextTileMultiplier : minesMultiplier(1, bombCount, effectiveRtp)}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          {/* Mines Dropdown + Read-Only Gems Counter */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="mines-count-select"
                className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]"
              >
                Mines
              </label>
              <select
                id="mines-count-select"
                disabled={inRound}
                value={bombCount}
                onChange={(event) => {
                  setBombCount(Number(event.target.value))
                  playSound('click')
                }}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-extrabold tabular-nums text-white outline-none transition focus:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {MINE_COUNTS.map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">Gems</span>
              <div
                aria-label="Gems count"
                className="flex h-[34px] w-full items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-3 text-xs font-extrabold tabular-nums text-emerald-300"
              >
                {safeTotal}
              </div>
            </div>
          </div>

          {/* Compact Next Multiplier + Total Profit Readout */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Next Multiplier
                </p>
                <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-gold)]">
                  {formatMultiplier(nextTileMultiplier)}
                </p>
              </div>
              <div className="border-l border-[var(--border)] pl-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Total Profit ({formatMultiplier(multiplier)})
                </p>
                <p
                  className={`mt-0.5 text-sm font-black tabular-nums ${
                    profit > 0 ? 'text-[var(--accent-primary)]' : 'text-white'
                  }`}
                >
                  {profit > 0 ? `+${formatCredits(profit)}` : formatCredits(0)}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {(effectiveRtp * 100).toFixed(1)}% RTP
            </span>
          </div>

          {/* Pick Random Tile CTA during active round */}
          {inRound && (
            <button
              type="button"
              onClick={pickRandomTile}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-400/35 bg-gradient-to-b from-[#232f40] to-[#151d28] px-3 py-2.5 text-xs font-extrabold text-amber-100 shadow-[0_4px_0_#0b1018] transition hover:border-amber-300/60 hover:brightness-110 active:translate-y-[2px] active:shadow-[0_1px_0_#0b1018]"
            >
              <Shuffle className="h-3.5 w-3.5 text-amber-300" />
              Pick Random Tile
            </button>
          )}
        </div>
      }
    >
      <div className="relative mx-auto flex w-full max-w-[520px] flex-col items-center justify-center gap-3 py-1">
        {/* Prominent Next Tile Payout & Multiplier Preview Pill directly above the board */}
        <div
          aria-live="polite"
          className="relative z-20 flex w-full max-w-[476px] flex-wrap items-center justify-between gap-2 rounded-full border border-amber-400/30 bg-gradient-to-r from-[#121925]/95 via-[#182231]/95 to-[#121925]/95 px-4 py-2 shadow-[0_8px_24px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,224,130,0.2)]"
        >
          <div className="flex items-center gap-2 text-xs font-extrabold tabular-nums">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <span className="text-[var(--text-secondary)]">Next Safe:</span>
            <span className="text-amber-300">{formatMultiplier(nextTileMultiplier)}</span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--accent-primary)]">+{formatCompactGc(nextSafeProfit)}</span>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-black tabular-nums">
            {inRound && picks > 0 ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 ${
                  dangerLevel >= 0.65
                    ? 'border-rose-400/50 bg-rose-500/20 text-rose-200 animate-pulse'
                    : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {dangerLevel >= 0.5 && <Flame className="h-3 w-3 text-rose-400" />}
                {picks}/{safeTotal} Cleared
              </span>
            ) : (
              <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-2.5 py-0.5 text-amber-200/90">
                {bombCount} Mines · {safeTotal} Gems
              </span>
            )}
          </div>
        </div>

        {/* Escalating Ambient Danger-Pulse Obsidian Vault Frame */}
        <motion.div
          key={`mines-board-shake-${detonationSeq}`}
          animate={
            detonationSeq > 0 && !reducedMotion && !inRound
              ? { x: [0, -7, 7, -4, 4, 0], y: [0, 3, -3, 2, -1, 0] }
              : { x: 0, y: 0 }
          }
          transition={{ duration: 0.34 }}
          className={`relative flex w-full max-w-[476px] items-center justify-center overflow-hidden rounded-2xl border bg-gradient-to-b from-[#0d1420]/95 via-[#090e17]/95 to-[#060910]/95 p-3.5 transition-all duration-300 sm:p-4 ${dangerBorderClass}`}
        >
          <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-65" intensity={1.15} />

          {/* Escalating Ambient Danger-Pulse Edge Glow Aura */}
          {inRound && picks > 0 && (
            <motion.div
              aria-hidden="true"
              animate={
                reducedMotion
                  ? { opacity: 0.35 + dangerLevel * 0.4 }
                  : { opacity: [0.22 + dangerLevel * 0.25, 0.55 + dangerLevel * 0.38, 0.22 + dangerLevel * 0.25] }
              }
              transition={{ duration: Math.max(0.65, 1.8 - dangerLevel * 0.95), repeat: Infinity, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-0 rounded-2xl"
              style={{
                boxShadow:
                  dangerLevel >= 0.65
                    ? 'inset 0 0 38px rgba(244, 63, 94, 0.55), inset 0 0 14px rgba(251, 191, 36, 0.32)'
                    : 'inset 0 0 28px rgba(245, 196, 81, 0.36)',
              }}
            />
          )}

          {/* Dramatic Crimson Shockwave Ring + Flash on Mine Detonation */}
          <AnimatePresence>
            {detonationSeq > 0 && !inRound && !reducedMotion && (
              <motion.div
                key={`crimson-shockwave-${detonationSeq}`}
                aria-hidden="true"
                initial={{ opacity: 0.95 }}
                animate={{ opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.65, ease: 'easeOut' }}
                className="pointer-events-none absolute inset-0 z-30 overflow-hidden rounded-2xl"
              >
                <div
                  className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,46,85,0.28),rgba(190,18,60,0.42)_85%)]"
                />
                <motion.span
                  initial={{ scale: 0.15, opacity: 1 }}
                  animate={{ scale: 3.4, opacity: 0 }}
                  transition={{ duration: 0.62, ease: 'easeOut' }}
                  style={{
                    left: `${detonatedOrigin.xPct}%`,
                    top: `${detonatedOrigin.yPct}%`,
                  }}
                  className="absolute h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-rose-400 shadow-[0_0_32px_rgba(255,46,85,0.95),inset_0_0_24px_rgba(255,46,85,0.5)]"
                />
                <motion.span
                  initial={{ scale: 0.1, opacity: 0.9 }}
                  animate={{ scale: 4.2, opacity: 0 }}
                  transition={{ duration: 0.72, delay: 0.06, ease: 'easeOut' }}
                  style={{
                    left: `${detonatedOrigin.xPct}%`,
                    top: `${detonatedOrigin.yPct}%`,
                  }}
                  className="absolute h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-300/80"
                />
              </motion.div>
            )}
          </AnimatePresence>

          {/* 5x5 3D Beveled Obsidian-and-Gold Tile Grid */}
          <div
            className="relative z-10 grid w-full grid-cols-5 gap-2.5 sm:gap-3"
            role="grid"
            aria-label="5 by 5 mines vault board"
          >
            {cells.map((tile, index) => {
              const isGem = tile.revealed && tile.kind === 'gem'
              const isBomb = tile.revealed && tile.kind === 'bomb'
              const clickable = inRound && !tile.revealed

              return (
                <motion.button
                  key={tile.id}
                  type="button"
                  disabled={!clickable}
                  onClick={() => onTileClick(index)}
                  aria-label={`Vault tile ${index + 1}`}
                  initial={false}
                  animate={
                    tile.revealed
                      ? { scale: tile.detonated ? [1.16, 0.96, 1] : tile.missed ? 1 : [0.84, 1.07, 1] }
                      : { scale: 1 }
                  }
                  transition={{ duration: turboMode ? 0.08 : 0.24, ease: 'easeOut' }}
                  className={`group relative flex aspect-square items-center justify-center overflow-visible rounded-xl transition-all duration-150 ${
                    isGem
                      ? tile.missed
                        ? 'border border-[#1e293b] bg-[#09111c]/85 opacity-55'
                        : 'border border-[#00e701]/60 bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.34),rgba(7,24,22,0.96)_72%)] shadow-[inset_0_2px_12px_rgba(0,0,0,0.7),0_0_24px_rgba(0,231,1,0.3)]'
                      : isBomb
                        ? tile.detonated
                          ? 'border-2 border-rose-500 bg-[radial-gradient(circle_at_50%_50%,rgba(255,46,85,0.56),rgba(38,9,18,0.98)_72%)] shadow-[0_0_32px_rgba(244,63,94,0.72)]'
                          : 'border border-rose-500/25 bg-[#09111c]/85 opacity-55'
                        : clickable
                          ? 'cursor-pointer border border-amber-400/30 bg-gradient-to-b from-[#232d3f] via-[#151c29] to-[#0d121c] shadow-[0_6px_0_#070a10,0_7px_0_rgba(245,196,81,0.22),inset_0_1px_0_rgba(255,225,140,0.28)] hover:-translate-y-0.5 hover:border-amber-300/65 hover:from-[#2b374d] hover:via-[#1b2434] hover:to-[#111826] hover:shadow-[0_7px_0_#070a10,0_8px_14px_rgba(245,196,81,0.22),inset_0_1px_0_rgba(255,235,165,0.4)] active:translate-y-[4px] active:shadow-[0_2px_0_#070a10,inset_0_2px_6px_rgba(0,0,0,0.65)]'
                          : 'border border-amber-400/18 bg-gradient-to-b from-[#1e2636]/90 via-[#131925]/90 to-[#0c111a]/90 shadow-[0_5px_0_#070a10,inset_0_1px_0_rgba(255,225,140,0.16)] opacity-90'
                  }`}
                >
                  {/* 3D Obsidian-and-Gold Bevel Sheen + Engraved Diamond Crest on Unrevealed Tiles */}
                  {!tile.revealed && (
                    <>
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-2 top-1 h-[2px] rounded-full bg-gradient-to-r from-transparent via-amber-200/40 to-transparent"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-[5px] rounded-lg border border-amber-400/10 transition-colors group-hover:border-amber-300/30"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none h-2.5 w-2.5 rotate-45 rounded-[2px] border border-amber-400/30 bg-amber-400/10 transition-all group-hover:scale-110 group-hover:border-amber-300/65 group-hover:bg-amber-300/20"
                      />
                    </>
                  )}

                  {isGem && !tile.missed && !reducedMotion && <GemBurstSparkles turbo={turboMode} />}
                  {isGem && <EmeraldGemSvg dimmed={tile.missed} />}
                  {isBomb && <NavalMineSvg detonated={tile.detonated} dimmed={tile.missed} />}
                </motion.button>
              )
            })}
          </div>

          {/* Centered Floating Win Modal over Grid upon Collecting */}
          <AnimatePresence>
            {winBanner && !inRound && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                onClick={() => setWinBanner(null)}
                aria-label={`Collected ${formatMultiplier(winBanner.multiplier)} for ${formatCredits(winBanner.payout)}`}
                className="absolute z-40 flex min-w-[214px] flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[#121e28]/96 px-7 py-5 text-center shadow-[0_16px_48px_rgba(0,0,0,0.75),0_0_36px_rgba(0,231,1,0.38)] backdrop-blur-sm"
              >
                <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                  {formatMultiplier(winBanner.multiplier)}
                </span>
                <span className="my-2.5 h-px w-16 bg-amber-400/35" aria-hidden="true" />
                <span className="text-sm font-extrabold tabular-nums text-white">
                  +{formatCredits(winBanner.profit)}
                </span>
                <span className="mt-0.5 text-[11px] font-semibold tabular-nums text-[#b1bad3]">
                  Return {formatCredits(winBanner.payout)}
                </span>
              </motion.button>
            )}
          </AnimatePresence>
        </motion.div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="mines"
        gameTitle="Mines"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
