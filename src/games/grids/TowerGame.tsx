import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { TowerBoard, type TowerFloor, type TowerTileState } from '../../engines/grid'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type TowerMode = 'easy' | 'medium' | 'hard' | 'expert' | 'master'

interface TowerRow {
  floor: number
  multiplier: number
  tiles: TowerTileState[]
  pickedTile?: number
}

const TOTAL_FLOORS = 9

const MODES: Record<
  TowerMode,
  { label: string; shortLabel: string; tiles: number; safe: number; multipliers: readonly number[] }
> = {
  easy: {
    label: '3 / 4 safe',
    shortLabel: 'Easy',
    tiles: 4,
    safe: 3,
    multipliers: [1.31, 1.74, 2.32, 3.1, 4.13, 5.51, 7.34, 9.79, 13.05],
  },
  medium: {
    label: '2 / 3 safe',
    shortLabel: 'Medium',
    tiles: 3,
    safe: 2,
    multipliers: [1.47, 2.21, 3.31, 4.96, 7.44, 11.16, 16.74, 25.11, 37.67],
  },
  hard: {
    label: '1 / 2 safe',
    shortLabel: 'Hard',
    tiles: 2,
    safe: 1,
    multipliers: [1.96, 3.92, 7.84, 15.68, 31.36, 62.72, 125.44, 250.88, 501.76],
  },
  expert: {
    label: '1 / 3 safe',
    shortLabel: 'Expert',
    tiles: 3,
    safe: 1,
    multipliers: [2.94, 8.82, 26.46, 79.38, 238.14, 714.42, 2143.26, 6429.78, 19289.34],
  },
  master: {
    label: '1 / 4 safe',
    shortLabel: 'Master',
    tiles: 4,
    safe: 1,
    multipliers: [3.92, 15.68, 62.72, 250.88, 1003.52, 4014.08, 16056.32, 64225.28, 256901.12],
  },
}

const MODE_LIST: readonly TowerMode[] = ['easy', 'medium', 'hard', 'expert', 'master']

let climbAudioCtx: AudioContext | null = null

function playEscalatingChime(floorIndex: number, muted: boolean, volume: number) {
  if (muted || volume <= 0 || typeof window === 'undefined') return
  try {
    const AudioCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return
    if (!climbAudioCtx) climbAudioCtx = new AudioCtor()
    if (climbAudioCtx.state === 'suspended') {
      void climbAudioCtx.resume().catch(() => {})
    }
    const baseFreq = 440 * Math.pow(1.12246, floorIndex) // whole-tone harmonic climb per floor
    const osc = climbAudioCtx.createOscillator()
    const gain = climbAudioCtx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(baseFreq, climbAudioCtx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, climbAudioCtx.currentTime + 0.14)
    gain.gain.setValueAtTime(Math.min(0.16, volume * 0.18), climbAudioCtx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, climbAudioCtx.currentTime + 0.18)
    osc.connect(gain)
    gain.connect(climbAudioCtx.destination)
    osc.start()
    osc.stop(climbAudioCtx.currentTime + 0.19)
  } catch {
    // Optional audio enhancement
  }
}

function buildRows(mode: TowerMode): TowerRow[] {
  const cfg = MODES[mode]
  return cfg.multipliers.map((mult, idx) => ({
    floor: idx + 1,
    multiplier: mult,
    tiles: Array.from({ length: cfg.tiles }, () => 'hidden' as TowerTileState),
  }))
}

function revealRow(tiles: number, hazardIndexes: Set<number>, pickedTile?: number): TowerTileState[] {
  return Array.from({ length: tiles }, (_, idx): TowerTileState => {
    const isHazard = hazardIndexes.has(idx)
    if (pickedTile === idx) return isHazard ? 'danger' : 'safe'
    return isHazard ? 'missed-danger' : 'missed-safe'
  })
}

export function TowerGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const soundMuted = useWalletStore((state) => state.soundMuted)
  const volume = useWalletStore((state) => state.volume)

  const [mode, setMode] = useState<TowerMode>('easy')
  const [inRound, setInRound] = useState(false)
  const [activeFloor, setActiveFloor] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [rows, setRows] = useState<TowerRow[]>(() => buildRows('easy'))
  const [hazards, setHazards] = useState<Set<number>[]>([])
  const [winBanner, setWinBanner] = useState<{ multiplier: number; profit: number; payout: number } | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const config = MODES[mode]
  const multiplier = activeFloor > 0 ? config.multipliers[Math.min(activeFloor - 1, TOTAL_FLOORS - 1)] : 1
  const nextMultiplier = config.multipliers[Math.min(activeFloor, TOTAL_FLOORS - 1)]
  const profit = round2(roundStake * (multiplier - 1))
  const canCashOut = inRound && activeFloor > 0

  const handleModeChange = (nextMode: TowerMode) => {
    if (inRound) return
    setMode(nextMode)
    setActiveFloor(0)
    setRows(buildRows(nextMode))
    setHazards([])
    setWinBanner(null)
    setBigWin(null)
    playSound('click')
  }

  const startRound = (stake: number) => {
    if (inRound || !placeStake(stake, 'tower')) return
    setBigWin(null)
    const cfg = MODES[mode]
    const hazardCount = cfg.tiles - cfg.safe
    const generatedHazards = Array.from({ length: TOTAL_FLOORS }, (_, floorIdx) => {
      const order = shuffle(
        `tower:${mode}:floor:${floorIdx}:${Date.now()}`,
        Array.from({ length: cfg.tiles }, (_, idx) => idx),
      )
      return new Set(order.slice(0, hazardCount))
    })
    setHazards(generatedHazards)
    setRoundStake(stake)
    setActiveFloor(0)
    setRows(buildRows(mode))
    setWinBanner(null)
    setInRound(true)
    playSound('deal')
  }

  const settle = (payout: number, won: boolean, meta?: Record<string, unknown>) => {
    const mult = payout > 0 ? round2(payout / Math.max(1, roundStake)) : 0
    const result: BetResult = {
      id: `tower-${Date.now()}-${results.length}`,
      game: 'tower',
      stake: roundStake,
      payout,
      net: round2(payout - roundStake),
      multiplier: mult,
      won,
      createdAt: Date.now(),
      meta,
    }
    setResults((current) => [result, ...current].slice(0, 10))
    if (won && mult >= 5) {
      setBigWin({ amount: payout, multiplier: mult })
    }
  }

  const cashOut = () => {
    if (!canCashOut) return
    const payout = round2(roundStake * multiplier)
    const collectedProfit = round2(payout - roundStake)
    creditReturn(payout, 'tower', { mode, floor: activeFloor, multiplier })
    settle(payout, true, { mode, floor: activeFloor, multiplier })
    setInRound(false)
    setWinBanner({ multiplier, profit: collectedProfit, payout })
    setRows((current) =>
      current.map((row, index) => ({
        ...row,
        tiles: index < activeFloor ? row.tiles : revealRow(config.tiles, hazards[index] ?? new Set()),
      })),
    )
    playSound('cashout')
  }

  const onTileClick = (floorIndex: number, tileIndex: number) => {
    if (!inRound || floorIndex !== activeFloor) return
    const rowHazards = hazards[floorIndex] ?? new Set<number>()
    const hitHazard = rowHazards.has(tileIndex)

    if (hitHazard) {
      setRows((current) =>
        current.map((row, idx) => ({
          ...row,
          pickedTile: idx === floorIndex ? tileIndex : row.pickedTile,
          tiles:
            idx === floorIndex
              ? revealRow(config.tiles, rowHazards, tileIndex)
              : idx < floorIndex
                ? row.tiles
                : revealRow(config.tiles, hazards[idx] ?? new Set()),
        })),
      )
      settle(0, false, { mode, floor: floorIndex + 1 })
      setWinBanner(null)
      setInRound(false)
      playSound('explode')
      return
    }

    const nextFloor = floorIndex + 1
    playEscalatingChime(floorIndex, soundMuted, volume)
    playSound('win')

    if (nextFloor >= TOTAL_FLOORS) {
      const topMultiplier = config.multipliers[TOTAL_FLOORS - 1]
      const payout = round2(roundStake * topMultiplier)
      creditReturn(payout, 'tower', { mode, floor: TOTAL_FLOORS, complete: true, multiplier: topMultiplier })
      settle(payout, true, { mode, floor: TOTAL_FLOORS, complete: true, multiplier: topMultiplier })
      setRows((current) =>
        current.map((row, idx) => ({
          ...row,
          pickedTile: idx === floorIndex ? tileIndex : row.pickedTile,
          tiles: idx === floorIndex ? revealRow(config.tiles, rowHazards, tileIndex) : row.tiles,
        })),
      )
      setActiveFloor(TOTAL_FLOORS)
      setWinBanner({ multiplier: topMultiplier, profit: round2(payout - roundStake), payout })
      setInRound(false)
      playSound('bigwin')
      return
    }

    setActiveFloor(nextFloor)
    setRows((current) =>
      current.map((row, idx) =>
        idx === floorIndex
          ? { ...row, pickedTile: tileIndex, tiles: revealRow(config.tiles, rowHazards, tileIndex) }
          : row,
      ),
    )
  }

  const boardFloors = useMemo<TowerFloor[]>(
    () =>
      rows.map((row, idx) => {
        const hasDanger = row.tiles.includes('danger')
        const hasSafe = row.tiles.includes('safe')
        const status: TowerFloor['status'] = hasDanger
          ? 'danger'
          : hasSafe
            ? 'safe'
            : inRound && idx === activeFloor
              ? 'active'
              : 'locked'
        return {
          label: `Floor ${row.floor}`,
          multiplier: row.multiplier,
          status,
          disabled: !inRound || idx !== activeFloor,
          tiles: row.tiles,
          pickedTile: row.pickedTile,
        }
      }),
    [activeFloor, inRound, rows],
  )

  return (
    <GameWorkspace
      game="tower"
      onPlay={startRound}
      activeRound={inRound}
      onCashOut={canCashOut ? cashOut : undefined}
      supportsAuto={false}
      expectedMultiplier={nextMultiplier}
      results={results}
      betDockChildren={
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">Difficulty</span>
              <span className="font-bold text-[var(--text-muted)]">{config.label}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {MODE_LIST.map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={inRound}
                  onClick={() => handleModeChange(key)}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    key === 'master' ? 'col-span-2' : ''
                  } ${
                    mode === key
                      ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  } disabled:opacity-45`}
                >
                  {MODES[key].shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 p-2.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Current
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-primary)]">
                {formatMultiplier(multiplier)}
              </p>
            </div>
            <div className="border-l border-[var(--border)] pl-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Next Floor
              </p>
              <p className="mt-0.5 text-sm font-black tabular-nums text-[var(--accent-gold)]">
                {formatMultiplier(nextMultiplier)}
              </p>
            </div>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto flex w-full max-w-[560px] flex-col gap-3.5 py-1">
        {/* Top Live Multiplier Badge + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <motion.span
            key={multiplier}
            initial={{ scale: 0.9 }}
            animate={{ scale: 1 }}
            className="inline-flex items-center gap-2 rounded-full border border-[#ffce00]/45 bg-[#ffce00]/12 px-3.5 py-1 text-xs font-black text-[#ffce00] tabular-nums"
          >
            <span>{formatMultiplier(multiplier)}</span>
            {canCashOut && (
              <span className="text-[var(--accent-primary)]">+{formatCredits(profit)}</span>
            )}
          </motion.span>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 6).map((item) => (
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

        {/* Stake Dragon Tower 3D Board */}
        <div className="relative">
          <TowerBoard
            floors={boardFloors}
            activeFloor={activeFloor}
            tilesPerFloor={config.tiles}
            inRound={inRound}
            turbo={turboMode}
            onFloorClick={(floorIndex, _floor, tileIndex) => {
              if (tileIndex !== undefined) onTileClick(floorIndex, tileIndex)
            }}
          />

          {/* Floating Stake Win Modal */}
          <AnimatePresence>
            {winBanner && !inRound && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.2 }}
                onClick={() => setWinBanner(null)}
                className="absolute left-1/2 top-1/2 z-30 flex min-w-[210px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.75),0_0_30px_rgba(0,231,1,0.34)] backdrop-blur-sm"
              >
                <span className="text-3xl font-black tracking-tight tabular-nums text-[#00e701]">
                  {formatMultiplier(winBanner.multiplier)}
                </span>
                <span className="my-2 h-px w-14 bg-[var(--border)]" aria-hidden="true" />
                <span className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                  +{formatCredits(winBanner.profit)}
                </span>
                <span className="mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  Return {formatCredits(winBanner.payout)}
                </span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
