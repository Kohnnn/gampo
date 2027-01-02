import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Bomb, Flame, ShieldCheck, Shuffle, Sparkles } from 'lucide-react'
import type { BetResult } from '../../core/types'
import { nextInt, shuffle } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-clucknboom') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

type GridSize = 4 | 5 | 6

interface CluckTile {
  id: number
  kind: 'hidden' | 'chicken' | 'c4'
  revealed: boolean
  detonated?: boolean
  missed?: boolean
}

const GRID_OPTIONS: readonly GridSize[] = [4, 5, 6]
const FEATHER_OFFSETS = [
  { x: -24, y: -22, rot: -35 },
  { x: 24, y: -20, rot: 40 },
  { x: -18, y: 18, rot: -65 },
  { x: 20, y: 16, rot: 55 },
  { x: 0, y: -28, rot: 12 },
] as const

let cluckPitchCtx: AudioContext | null = null

function playSafeCluckChime(step: number) {
  const { soundMuted, volume, sfxVolume } = walletStore.getState()
  const effectiveVolume = volume * sfxVolume
  if (soundMuted || effectiveVolume <= 0 || typeof window === 'undefined') return
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) {
      playSound('minesReveal')
      return
    }
    if (!cluckPitchCtx) cluckPitchCtx = new AudioCtor()
    if (cluckPitchCtx.state === 'suspended') {
      void cluckPitchCtx.resume().catch(() => undefined)
    }
    const semitone = Math.min(22, step - 1)
    const freq = 466.16 * Math.pow(2, semitone / 12)
    const now = cluckPitchCtx.currentTime
    const osc = cluckPitchCtx.createOscillator()
    const harmonic = cluckPitchCtx.createOscillator()
    const gain = cluckPitchCtx.createGain()

    osc.type = 'triangle'
    osc.frequency.setValueAtTime(freq, now)
    harmonic.type = 'sine'
    harmonic.frequency.setValueAtTime(freq * 1.5, now)

    const peak = Math.min(0.18, effectiveVolume * 0.2)
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(peak, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)

    osc.connect(gain)
    harmonic.connect(gain)
    gain.connect(cluckPitchCtx.destination)

    osc.start(now)
    harmonic.start(now)
    osc.stop(now + 0.19)
    harmonic.stop(now + 0.19)
  } catch {
    playSound('minesReveal')
  }
}

function makeTiles(total: number): CluckTile[] {
  return Array.from({ length: total }, (_, id) => ({
    id,
    kind: 'hidden',
    revealed: false,
  }))
}

function cluckMultiplier(picks: number, totalTiles: number, c4Count: number, rtp = 0.97): number {
  if (picks <= 0) return 1
  let survival = 1
  for (let i = 0; i < picks; i += 1) {
    survival *= (totalTiles - c4Count - i) / (totalTiles - i)
  }
  if (survival <= 0) return 1
  return round2(Math.min(1000, rtp / survival))
}

function TacticalChickenSvg({ dimmed }: { dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none h-[70%] w-[70%] select-none ${
        dimmed ? 'opacity-45 saturate-75' : 'drop-shadow-[0_0_14px_rgba(0,231,1,0.75)]'
      }`}
    >
      {/* Tactical emerald halo */}
      <circle cx="40" cy="42" r="28" fill="#00e701" fillOpacity="0.14" />
      {/* Crest comb */}
      <path
        d="M34 14 C34 10, 40 9, 41 14 C43 10, 49 11, 48 17 C51 15, 54 19, 50 23 L32 23 Z"
        fill="#de4c41"
        stroke="#7f1d1d"
        strokeWidth="1.2"
      />
      {/* Chicken head & armored body */}
      <path
        d="M24 58 C22 44, 26 24, 41 22 C54 21, 61 32, 59 46 C58 58, 50 64, 40 64 C30 64, 25 62, 24 58 Z"
        fill="#f8fafc"
        stroke="#cbd5e1"
        strokeWidth="1.8"
      />
      {/* Tactical kevlar vest */}
      <path
        d="M26 48 C34 45, 48 45, 56 49 L54 61 C46 64, 34 64, 27 60 Z"
        fill="#1e293b"
        stroke="#00e701"
        strokeWidth="1.5"
      />
      <rect x="35" y="51" width="12" height="6" rx="1.5" fill="#00e701" fillOpacity="0.85" />
      {/* Cyber NVG tactical visor */}
      <rect x="30" y="29" width="24" height="9" rx="4.5" fill="#0d1117" stroke="#00e701" strokeWidth="1.6" />
      <circle cx="37" cy="33.5" r="2.6" fill="#00e701" />
      <circle cx="47" cy="33.5" r="2.6" fill="#00e701" />
      {/* Golden beak */}
      <polygon points="54,36 65,40 54,44" fill="#f5a623" stroke="#b45309" strokeWidth="1.2" strokeLinejoin="round" />
      {/* Tactical headset earcup */}
      <rect x="24" y="29" width="5" height="10" rx="2.5" fill="#334155" stroke="#94a3b8" strokeWidth="1" />
    </svg>
  )
}

function TacticalC4Svg({ detonated, dimmed }: { detonated?: boolean; dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none h-[72%] w-[72%] select-none ${
        detonated
          ? 'drop-shadow-[0_0_20px_rgba(222,76,65,0.95)]'
          : dimmed
            ? 'opacity-45 saturate-75'
            : 'drop-shadow-[0_0_12px_rgba(222,76,65,0.7)]'
      }`}
    >
      {detonated && (
        <path
          d="M40 4 L48 22 L68 12 L58 30 L76 38 L58 47 L69 66 L49 58 L40 76 L31 58 L11 66 L22 47 L4 38 L22 30 L12 12 L32 22 Z"
          fill="#de4c41"
          fillOpacity="0.4"
        />
      )}
      {/* C4 charge bricks */}
      <rect x="16" y="22" width="48" height="38" rx="6" fill="#3f3a32" stroke="#1e242c" strokeWidth="2" />
      {/* Tactical strapping bands */}
      <rect x="25" y="22" width="6" height="38" fill="#151b23" />
      <rect x="49" y="22" width="6" height="38" fill="#151b23" />
      {/* Digital armed timer module */}
      <rect x="24" y="29" width="32" height="16" rx="3" fill="#0d1117" stroke="#de4c41" strokeWidth="1.4" />
      <text
        x="40"
        y="40.5"
        textAnchor="middle"
        fill="#ff5c50"
        fontSize="9.5"
        fontWeight="900"
        fontFamily="monospace"
      >
        7355
      </text>
      {/* Armed LED + wires */}
      <circle cx="52" cy="52" r="3.2" fill="#ff3b30" />
      <path d="M22 22 C24 14, 34 12, 40 16" stroke="#de4c41" strokeWidth="2" strokeLinecap="round" />
      <path d="M58 22 C56 14, 46 12, 40 16" stroke="#f5a623" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function CluckNBoomGame() {
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const effectiveRtp = oddsBoostedRtp(0.97, oddsMode)

  const [gridSize, setGridSize] = useState<GridSize>(5)
  const [c4Count, setC4Count] = useState<number>(3)
  const [dockStake, setDockStake] = useState<number>(10)
  const [winStreak, setWinStreak] = useState<number>(0)
  const [inRound, setInRound] = useState(false)
  const [picks, setPicks] = useState(0)
  const [tiles, setTiles] = useState<CluckTile[]>(() => makeTiles(25))
  const [c4Set, setC4Set] = useState<Set<number>>(new Set())
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [statusMessage, setStatusMessage] = useState<string>('Configure grid & C4 charges, then deploy.')

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const totalTiles = gridSize * gridSize
  const maxC4 = totalTiles - 2
  const safeTotal = totalTiles - c4Count

  const currentMultiplier = useMemo(
    () => cluckMultiplier(picks, totalTiles, c4Count, effectiveRtp),
    [picks, totalTiles, c4Count, effectiveRtp],
  )
  const nextMultiplier = useMemo(
    () => (picks < safeTotal ? cluckMultiplier(picks + 1, totalTiles, c4Count, effectiveRtp) : currentMultiplier),
    [picks, safeTotal, totalTiles, c4Count, effectiveRtp, currentMultiplier],
  )
  const liveReturn = round2(roundStake * currentMultiplier)
  const canCashOut = inRound && picks > 0

  const multiplierLadder = useMemo(() => {
    const startStep = Math.max(1, picks)
    const count = Math.min(safeTotal, 8)
    const items: Array<{ step: number; mult: number }> = []
    for (let i = 0; i < count; i += 1) {
      const step = startStep + i
      if (step > safeTotal) break
      items.push({ step, mult: cluckMultiplier(step, totalTiles, c4Count, effectiveRtp) })
    }
    return items
  }, [picks, safeTotal, totalTiles, c4Count, effectiveRtp])

  const handleGridChange = (nextSize: GridSize) => {
    if (inRound) return
    playSound('click')
    triggerHaptic('tap')
    const nextTotal = nextSize * nextSize
    const nextMaxC4 = nextTotal - 2
    setGridSize(nextSize)
    setC4Count((prev) => Math.min(prev, nextMaxC4))
    setTiles(makeTiles(nextTotal))
    setPicks(0)
    setStatusMessage(`Switched to ${nextSize}×${nextSize} tactical sector.`)
  }

  const recordResult = (payout: number, won: boolean, meta?: Record<string, unknown>) => {
    setWinStreak((prev) => (won ? prev + 1 : 0))
    const result: BetResult = {
      id: `clucknboom-${Date.now()}-${results.length}`,
      game: 'clucknboom',
      stake: roundStake,
      payout,
      net: round2(payout - roundStake),
      multiplier: payout > 0 ? round2(payout / Math.max(1, roundStake)) : 0,
      won,
      createdAt: Date.now(),
      meta,
    }
    setResults((prev) => [result, ...prev].slice(0, 12))
  }

  const startRound = (amount: number) => {
    if (inRound || !placeStake(amount, 'clucknboom')) {
      if (!inRound) playSound('lose')
      return
    }
    const indices = Array.from({ length: totalTiles }, (_, idx) => idx)
    const armed = shuffle('clucknboom:c4', indices).slice(0, c4Count)
    setC4Set(new Set(armed))
    setTiles(makeTiles(totalTiles))
    setRoundStake(amount)
    setDockStake(amount)
    setPicks(0)
    setBigWin(null)
    setInRound(true)
    setStatusMessage(`Sector live: ${c4Count} armed C4 hidden across ${totalTiles} tiles.`)
    playSound('c4Beep', { step: 0, volumeScale: 0.9 })
    triggerHaptic('spinKick')
  }

  const cashOut = (picksOverride = picks) => {
    if (!inRound || picksOverride <= 0) return
    const mult = cluckMultiplier(picksOverride, totalTiles, c4Count, effectiveRtp)
    const payout = round2(roundStake * mult)
    creditReturn(payout, 'clucknboom', {
      gridSize,
      c4Count,
      picks: picksOverride,
      multiplier: mult,
    })
    recordResult(payout, true, { gridSize, c4Count, picks: picksOverride, multiplier: mult })
    setTiles((curr) =>
      curr.map((tile, idx) =>
        tile.revealed
          ? tile
          : {
              ...tile,
              revealed: true,
              kind: c4Set.has(idx) ? 'c4' : 'chicken',
              missed: true,
            },
      ),
    )
    setInRound(false)
    setC4Set(new Set())
    setStatusMessage(`Extracted ${picksOverride} tactical chickens at ${formatMultiplier(mult)} (+${formatCredits(payout)})!`)
    if (mult >= getBigWinThreshold('clucknboom')) {
      setBigWin({ amount: payout, multiplier: mult })
      playSound('bigwin')
      triggerHaptic('bigWin')
    } else {
      playSound('cashout')
      triggerHaptic('cashout')
    }
  }

  const handleTileClick = (index: number) => {
    if (!inRound || tiles[index]?.revealed) return
    const isC4 = c4Set.has(index)

    if (isC4) {
      playSound('c4Boom')
      triggerHaptic('mineBoom')
      setTiles((curr) =>
        curr.map((tile, idx) => {
          if (idx === index) {
            return { ...tile, revealed: true, kind: 'c4', detonated: true }
          }
          if (tile.revealed) return tile
          return {
            ...tile,
            revealed: true,
            kind: c4Set.has(idx) ? 'c4' : 'chicken',
            missed: true,
          }
        }),
      )
      recordResult(0, false, { gridSize, c4Count, picks })
      setInRound(false)
      setPicks(0)
      setStatusMessage('BOOM! C4 detonated — all remaining charges revealed.')
      return
    }

    const nextPicks = picks + 1
    playSafeCluckChime(nextPicks)
    playSound('c4Beep', { step: Math.min(8, nextPicks), volumeScale: 0.55 })
    triggerHaptic('win')
    setTiles((curr) =>
      curr.map((tile, idx) =>
        idx === index ? { ...tile, revealed: true, kind: 'chicken' } : tile,
      ),
    )
    setPicks(nextPicks)
    const mult = cluckMultiplier(nextPicks, totalTiles, c4Count, effectiveRtp)
    setStatusMessage(
      `Safe chicken rescued (${nextPicks}/${safeTotal}) · Live return ${formatCredits(round2(roundStake * mult))}`,
    )

    if (nextPicks >= safeTotal) {
      cashOut(nextPicks)
    }
  }

  const pickRandomSafe = () => {
    if (!inRound) return
    const hidden = tiles
      .map((tile, idx) => (!tile.revealed ? idx : -1))
      .filter((idx) => idx >= 0)
    if (hidden.length === 0) return
    const chosen = hidden[nextInt(`clucknboom:random:${picks}:${hidden.length}`, hidden.length)]
    handleTileClick(chosen)
  }

  const c4Options = useMemo(
    () => Array.from({ length: maxC4 }, (_, idx) => idx + 1),
    [maxC4],
  )

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (canCashOut) {
      cashOut()
      return
    }
    if (!inRound) {
      startRound(readDockStake(roundStake || 10))
    }
  }, Boolean(bigWin) || !inRound || canCashOut)

  return (
    <GameWorkspace
      game="clucknboom"
      onPlay={startRound}
      activeRound={inRound}
      onCashOut={canCashOut ? () => cashOut() : undefined}
      supportsAuto={false}
      expectedMultiplier={inRound ? nextMultiplier : cluckMultiplier(1, totalTiles, c4Count, effectiveRtp)}
      results={results}
      stake={dockStake}
      onStakeChange={setDockStake}
      betDockChildren={
        <div className="space-y-3">
          {/* Grid Size Selector */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">
              Tactical Grid Size
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {GRID_OPTIONS.map((size) => (
                <button
                  key={size}
                  type="button"
                  disabled={inRound}
                  onClick={() => handleGridChange(size)}
                  className={`rounded-lg border py-2 text-xs font-extrabold tabular-nums transition ${
                    gridSize === size
                      ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {size}×{size}
                </button>
              ))}
            </div>
          </div>

          {/* C4 Count + Safe Chickens */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="cluck-c4-select"
                className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]"
              >
                C4 Bombs
              </label>
              <select
                id="cluck-c4-select"
                disabled={inRound}
                value={c4Count}
                onChange={(e) => {
                  setC4Count(Number(e.target.value))
                  playSound('click')
                }}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-extrabold tabular-nums text-[#ff766b] outline-none focus:border-[#de4c41] disabled:opacity-45"
              >
                {c4Options.map((n) => (
                  <option key={n} value={n}>
                    {n} C4
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[var(--text-secondary)]">
                Safe Chickens
              </span>
              <div className="flex h-[34px] items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 text-xs font-extrabold tabular-nums text-[#00e701]">
                {Math.max(0, safeTotal - picks)} / {safeTotal}
              </div>
            </div>
          </div>

          {/* Next Multiplier & Live Return */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Next Hit
                </span>
                <strong className="text-sm font-black text-[#f5a623] tabular-nums">
                  {formatMultiplier(nextMultiplier)}
                </strong>
              </div>
              <div className="border-l border-[var(--border)] pl-2.5">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Live Return
                </span>
                <strong className="text-sm font-black text-[#00e701] tabular-nums">
                  {inRound && picks > 0 ? formatCredits(liveReturn) : formatCredits(0)}
                </strong>
              </div>
            </div>
          </div>

          {/* Random Safe Pick & Cash Out Tactical Controls (always rendered in fixed 2-col row for 0px dock shift) */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!inRound}
              onClick={pickRandomSafe}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#344254] bg-[#222c38] px-2.5 py-2 text-[11px] font-extrabold text-white transition hover:border-[#00e701]/60 hover:bg-[#2a3646] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
              <span className="truncate">Random Pick</span>
            </button>
            <button
              type="button"
              disabled={!canCashOut}
              onClick={() => cashOut()}
              className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-black transition disabled:cursor-not-allowed disabled:opacity-40 ${
                canCashOut
                  ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701] hover:bg-[#00e701]/25'
                  : 'border-[#344254] bg-[#1a222d] text-slate-400'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {canCashOut ? `Collect ${formatCredits(liveReturn)}` : 'Collect'}
              </span>
            </button>
          </div>
        </div>
      }
    >
      {/* Tactical Neon C4 Arcade Cabinet */}
      <div className="relative mx-auto flex w-full max-w-2xl flex-col gap-3.5 overflow-x-clip rounded-3xl border-2 border-emerald-400/35 bg-[radial-gradient(ellipse_at_50%_0%,rgba(0,231,1,0.16)_0%,rgba(10,17,24,0.97)_48%,rgba(5,9,14,0.99)_100%)] p-3.5 shadow-[0_24px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(74,222,128,0.24)] sm:p-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#00e701] via-amber-400 to-rose-500"
        />

        {/* Top Telemetry & Recent Rounds Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/45 bg-[#00e701]/12 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-[#00e701]">
              <Bomb className="h-3 w-3 text-amber-300" />
              Tactical Sector
            </span>
            {winStreak > 0 && (
              <motion.span
                key={`cluck-streak-${winStreak}`}
                initial={reducedMotion ? false : { scale: 0.85 }}
                animate={{ scale: 1 }}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300/70 bg-amber-400/20 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums"
              >
                <Flame className="h-3 w-3 text-amber-300" />
                {winStreak}× Streak
              </motion.span>
            )}
          </div>
          <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(2)}×
              </span>
            ))}
          </div>
        </div>

        {/* Live Step-by-Step Multiplier Ladder */}
        <div className="rounded-xl border border-white/10 bg-black/40 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[var(--text-muted)]">
              <Flame className="h-3.5 w-3.5 text-[#f5a623]" />
              Multiplier Ladder ({gridSize}×{gridSize} · {c4Count} C4)
            </span>
            <span className="font-extrabold text-[#00e701] tabular-nums">
              Current: {formatMultiplier(currentMultiplier)}
            </span>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {multiplierLadder.map(({ step, mult }) => {
              const cleared = step <= picks
              const isNext = step === picks + 1
              return (
                <div
                  key={step}
                  className={`flex min-w-[74px] shrink-0 flex-col items-center rounded-lg border px-2.5 py-1.5 text-center transition ${
                    cleared
                      ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                      : isNext
                        ? 'border-[#f5a623] bg-[#f5a623]/15 text-[#f5a623] shadow-[0_0_14px_rgba(245,166,35,0.2)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span className="text-[9px] font-bold uppercase tracking-wider opacity-75">
                    Pick {step}
                  </span>
                  <strong className="text-xs font-black tabular-nums">{mult.toFixed(2)}×</strong>
                </div>
              )
            })}
          </div>
        </div>

        {/* Isometric-Styled Dark Slate Grid Stage */}
        <div className="relative rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_50%_0%,rgba(0,231,1,0.08),transparent_62%),#0d1117] p-4 shadow-2xl sm:p-5">
          <div
            role="grid"
            aria-label={`${gridSize} by ${gridSize} Cluck N Boom tactical grid`}
            className="mx-auto grid w-full gap-2 sm:gap-2.5"
            style={{
              maxWidth: gridSize === 6 ? '500px' : gridSize === 5 ? '460px' : '410px',
              gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
            }}
          >
            {tiles.map((tile, index) => {
              const isChicken = tile.revealed && tile.kind === 'chicken'
              const isC4 = tile.revealed && tile.kind === 'c4'
              const clickable = inRound && !tile.revealed

              return (
                <motion.button
                  key={`${gridSize}-${tile.id}`}
                  type="button"
                  disabled={!clickable}
                  onClick={() => handleTileClick(index)}
                  aria-label={`Tactical tile ${index + 1}`}
                  initial={false}
                  animate={
                    tile.revealed
                      ? tile.detonated
                        ? { scale: [1.15, 0.96, 1] }
                        : tile.missed
                          ? { scale: 1 }
                          : { scale: [0.86, 1.06, 1] }
                      : { scale: 1 }
                  }
                  transition={{ duration: turboMode ? 0.08 : 0.24, ease: 'easeOut' }}
                  className={`group relative flex aspect-square items-center justify-center overflow-hidden rounded-xl transition-all duration-150 ${
                    isChicken
                      ? tile.missed
                        ? 'border border-[#26303d] bg-[#151b23]/80 opacity-55'
                        : 'border border-[#00e701]/65 bg-[radial-gradient(circle_at_50%_45%,rgba(0,231,1,0.28),rgba(13,17,23,0.96)_72%)] shadow-[0_0_24px_rgba(0,231,1,0.28),inset_0_2px_10px_rgba(0,0,0,0.65)]'
                      : isC4
                        ? tile.detonated
                          ? 'border-2 border-[#de4c41] bg-[radial-gradient(circle_at_50%_50%,rgba(222,76,65,0.52),rgba(34,11,11,0.98)_74%)] shadow-[0_0_32px_rgba(222,76,65,0.72)]'
                          : 'border border-[#de4c41]/35 bg-[#191417]/85 opacity-55'
                        : clickable
                          ? 'cursor-pointer border border-[#324052] bg-gradient-to-b from-[#25303f] to-[#19212c] shadow-[0_5px_0_#0a0e13,inset_0_1px_0_rgba(255,255,255,0.12)] hover:-translate-y-0.5 hover:border-[#00e701]/60 hover:from-[#2c394b] hover:to-[#1f2836] active:translate-y-[3px] active:shadow-[0_2px_0_#0a0e13]'
                          : 'border border-[#26303d] bg-gradient-to-b from-[#1f2834] to-[#151b23] shadow-[0_4px_0_#0a0e13] opacity-90'
                  }`}
                >
                  {/* Unrevealed isometric subtle emblem */}
                  {!tile.revealed && (
                    <span className="h-2.5 w-2.5 rounded-sm rotate-45 border border-white/15 bg-white/5 transition group-hover:border-[#00e701]/60 group-hover:bg-[#00e701]/25" />
                  )}

                  {/* Safe Chicken + Feather Particle Pop */}
                  {isChicken && (
                    <>
                      {!tile.missed && !turboMode && (
                        <AnimatePresence>
                          {FEATHER_OFFSETS.map((f, idx) => (
                            <motion.span
                              key={idx}
                              aria-hidden="true"
                              initial={{ opacity: 0.95, x: 0, y: 0, scale: 0.6, rotate: 0 }}
                              animate={{ opacity: 0, x: f.x, y: f.y, scale: 1.15, rotate: f.rot }}
                              transition={{ duration: 0.55, ease: 'easeOut' }}
                              className="pointer-events-none absolute h-2.5 w-1.5 rounded-full bg-gradient-to-b from-white to-[#00e701]"
                            />
                          ))}
                        </AnimatePresence>
                      )}
                      <TacticalChickenSvg dimmed={tile.missed} />
                    </>
                  )}

                  {/* C4 Detonator + Shockwave Ring */}
                  {isC4 && (
                    <>
                      {tile.detonated && !turboMode && (
                        <motion.span
                          aria-hidden="true"
                          initial={{ scale: 0.25, opacity: 0.95 }}
                          animate={{ scale: 2.2, opacity: 0 }}
                          transition={{ duration: 0.55, ease: 'easeOut' }}
                          className="pointer-events-none absolute h-12 w-12 rounded-full border-4 border-[#de4c41]"
                        />
                      )}
                      <TacticalC4Svg detonated={tile.detonated} dimmed={tile.missed} />
                    </>
                  )}
                </motion.button>
              )
            })}
          </div>
        </div>

        {/* Bottom Status & Action Bar (fixed height with persistent controls so round start/end causes 0px shift) */}
        <div className="flex min-h-[48px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-2 text-xs font-bold">
          <div className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
            {inRound ? (
              <Sparkles className="h-4 w-4 shrink-0 text-[#00e701]" />
            ) : (
              <Bomb className="h-4 w-4 shrink-0 text-[#de4c41]" />
            )}
            <span className="truncate">{statusMessage}</span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={!inRound}
              onClick={pickRandomSafe}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-extrabold text-white transition hover:border-[#00e701]/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5 text-[#00e701]" />
              Random Pick
            </button>
            <button
              type="button"
              disabled={!canCashOut}
              onClick={() => cashOut()}
              className={`rounded-lg px-3.5 py-1.5 text-[11px] font-black transition disabled:cursor-not-allowed disabled:opacity-40 ${
                canCashOut
                  ? 'stake-cta-primary'
                  : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
              }`}
            >
              {canCashOut ? `Collect · ${formatCredits(liveReturn)}` : 'Collect'}
            </button>
          </div>
        </div>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Random Pick + Collect / Deploy CTA */}
      <div
        data-mobile-thumb-bar="clucknboom-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-2 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        {inRound ? (
          <>
            <button
              type="button"
              onClick={pickRandomSafe}
              className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[var(--bg-canvas)] px-3 py-2 text-xs font-extrabold text-white active:scale-[0.97]"
            >
              <Shuffle className="h-3.5 w-3.5 text-[#00e701]" />
              <span>Random</span>
            </button>
            <button
              type="button"
              disabled={!canCashOut}
              onClick={() => cashOut()}
              className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45 ${
                canCashOut
                  ? 'border border-amber-300/80 bg-gradient-to-r from-[#00e701] via-[#22c55e] to-[#facc15] text-[#041407]'
                  : 'border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
              }`}
            >
              <span className="truncate">{canCashOut ? `Collect ${formatMultiplier(currentMultiplier)}` : 'Tap a Safe Tile'}</span>
              {canCashOut && (
                <span className="shrink-0 rounded-md bg-black/20 px-2 py-0.5 tabular-nums">
                  {formatCredits(liveReturn)}
                </span>
              )}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => startRound(dockStake)}
            className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98]"
          >
            <Bomb className="h-4 w-4 shrink-0" />
            <span className="truncate">
              Deploy ({gridSize}×{gridSize} · {c4Count} C4) · {formatCredits(dockStake)}
            </span>
          </button>
        )}
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="clucknboom"
        gameTitle="Cluck 'N' Boom"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default CluckNBoomGame
