import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Skull } from 'lucide-react'
import { GameWorkspace } from '../../ui'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type TowerMode = 'easy' | 'medium' | 'hard' | 'expert'
type TileStatus = 'hidden' | 'safe' | 'danger' | 'missed-safe' | 'missed-danger'

interface TowerRow {
  floor: number
  multiplier: number
  tiles: TileStatus[]
}

const TOTAL_FLOORS = 8

const MODES: Record<
  TowerMode,
  { label: string; shortLabel: string; tiles: number; safe: number; multipliers: readonly number[] }
> = {
  easy: {
    label: '3 / 4 safe',
    shortLabel: 'Easy',
    tiles: 4,
    safe: 3,
    multipliers: [1.28, 1.71, 2.28, 3.03, 4.05, 5.4, 7.19, 9.59],
  },
  medium: {
    label: '2 / 3 safe',
    shortLabel: 'Medium',
    tiles: 3,
    safe: 2,
    multipliers: [1.44, 2.16, 3.24, 4.86, 7.29, 10.94, 16.4, 24.5],
  },
  hard: {
    label: '1 / 2 safe',
    shortLabel: 'Hard',
    tiles: 2,
    safe: 1,
    multipliers: [1.92, 3.84, 7.68, 15.36, 30.72, 61.44, 122.88, 245.76],
  },
  expert: {
    label: '1 / 3 safe',
    shortLabel: 'Expert',
    tiles: 3,
    safe: 1,
    multipliers: [2.88, 8.64, 25.92, 77.76, 233.28, 699.84, 1500, 3000],
  },
}

function buildRows(mode: TowerMode): TowerRow[] {
  const cfg = MODES[mode]
  return cfg.multipliers.map((mult, idx) => ({
    floor: idx + 1,
    multiplier: mult,
    tiles: Array.from({ length: cfg.tiles }, () => 'hidden' as TileStatus),
  }))
}

function revealRow(tiles: number, hazardIndexes: Set<number>, pickedTile?: number): TileStatus[] {
  return Array.from({ length: tiles }, (_, idx): TileStatus => {
    const isHazard = hazardIndexes.has(idx)
    if (pickedTile === idx) return isHazard ? 'danger' : 'safe'
    return isHazard ? 'missed-danger' : 'missed-safe'
  })
}

function SafeGemSvg({ dimmed }: { dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`h-6 w-6 sm:h-7 sm:w-7 ${
        dimmed ? 'opacity-40 saturate-75' : 'drop-shadow-[0_0_12px_rgba(0,231,1,0.75)]'
      }`}
    >
      <polygon points="20,10 44,10 56,24 32,56 8,24" fill="#00e701" />
      <polygon points="20,10 44,10 48,24 16,24" fill="#b8ffbe" fillOpacity="0.65" />
      <polygon points="8,24 22,24 32,56" fill="#059669" fillOpacity="0.72" />
      <polygon points="56,24 42,24 32,56" fill="#047857" fillOpacity="0.82" />
      <polygon
        points="20,10 44,10 56,24 32,56 8,24"
        stroke="#d1fae5"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function TowerGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)

  const [mode, setMode] = useState<TowerMode>('easy')
  const [inRound, setInRound] = useState(false)
  const [activeFloor, setActiveFloor] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [rows, setRows] = useState<TowerRow[]>(() => buildRows('easy'))
  const [hazards, setHazards] = useState<Set<number>[]>([])
  const [winBanner, setWinBanner] = useState<{ multiplier: number; profit: number; payout: number } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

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
    playSound('click')
  }

  const startRound = (stake: number) => {
    if (inRound || !placeStake(stake, 'tower')) return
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
    const result: BetResult = {
      id: `tower-${Date.now()}-${results.length}`,
      game: 'tower',
      stake: roundStake,
      payout,
      net: round2(payout - roundStake),
      multiplier: payout > 0 ? round2(payout / Math.max(1, roundStake)) : 0,
      won,
      createdAt: Date.now(),
      meta,
    }
    setResults((current) => [result, ...current].slice(0, 10))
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
    playSound('win')

    if (nextFloor >= TOTAL_FLOORS) {
      const topMultiplier = config.multipliers[TOTAL_FLOORS - 1]
      const payout = round2(roundStake * topMultiplier)
      creditReturn(payout, 'tower', { mode, floor: TOTAL_FLOORS, complete: true, multiplier: topMultiplier })
      settle(payout, true, { mode, floor: TOTAL_FLOORS, complete: true, multiplier: topMultiplier })
      setRows((current) =>
        current.map((row, idx) => ({
          ...row,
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
          ? { ...row, tiles: revealRow(config.tiles, rowHazards, tileIndex) }
          : row,
      ),
    )
  }

  // Render floors bottom-up (Floor 8 at top, Floor 1 at bottom)
  const displayRows = useMemo(
    () => rows.map((row, idx) => ({ row, floorIndex: idx })).reverse(),
    [rows],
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
              {(Object.keys(MODES) as TowerMode[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={inRound}
                  onClick={() => handleModeChange(key)}
                  className={`rounded-lg border px-2 py-2 text-xs font-extrabold transition ${
                    mode === key
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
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
      <div className="relative mx-auto flex w-full max-w-[540px] flex-col gap-3.5 py-1">
        {/* Compact Top Live Multiplier Badge + Recent Outcomes Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <motion.span
            key={multiplier}
            initial={{ scale: 0.9 }}
            animate={{ scale: 1 }}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/12 px-3.5 py-1 text-xs font-black text-[var(--accent-primary)] tabular-nums"
          >
            <span>{formatMultiplier(multiplier)}</span>
            {canCashOut && (
              <span className="text-[var(--text-primary)]">+{formatCredits(profit)}</span>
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

        {/* 8-Floor 3D Beveled Stake Slate Tower */}
        <div className="relative rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 shadow-xl sm:p-4">
          <div className="space-y-2">
            {displayRows.map(({ row, floorIndex }) => {
              const isCurrent = inRound && floorIndex === activeFloor
              const isCleared = floorIndex < activeFloor
              return (
                <div
                  key={row.floor}
                  className={`flex items-center gap-2.5 rounded-xl p-1.5 transition ${
                    isCurrent
                      ? 'bg-[var(--accent-primary)]/8 ring-1 ring-[var(--accent-primary)]/45'
                      : ''
                  }`}
                >
                  <span
                    className={`w-16 shrink-0 text-right text-xs font-black tabular-nums ${
                      isCurrent
                        ? 'text-[var(--accent-primary)]'
                        : isCleared
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {formatMultiplier(row.multiplier)}
                  </span>

                  <div
                    className="grid flex-1 gap-2"
                    style={{ gridTemplateColumns: `repeat(${config.tiles}, minmax(0, 1fr))` }}
                  >
                    {row.tiles.map((tile, tileIdx) => {
                      const clickable = isCurrent && tile === 'hidden'
                      const isSafe = tile === 'safe' || tile === 'missed-safe'
                      const isDanger = tile === 'danger' || tile === 'missed-danger'
                      const isDimmed = tile === 'missed-safe' || tile === 'missed-danger'

                      return (
                        <motion.button
                          key={tileIdx}
                          type="button"
                          disabled={!clickable}
                          onClick={() => onTileClick(floorIndex, tileIdx)}
                          aria-label={`Floor ${row.floor} tile ${tileIdx + 1}`}
                          initial={false}
                          animate={
                            tile === 'safe' || tile === 'danger'
                              ? { scale: [0.9, 1.04, 1] }
                              : { scale: 1 }
                          }
                          transition={{ duration: turboMode ? 0.08 : 0.2 }}
                          className={`relative flex h-11 items-center justify-center rounded-xl transition-all duration-150 sm:h-12 ${
                            tile === 'safe'
                              ? 'border border-[#00e701]/60 bg-[radial-gradient(circle_at_50%_46%,rgba(0,231,1,0.28),rgba(7,24,36,0.95)_75%)] shadow-[0_0_18px_rgba(0,231,1,0.25)]'
                              : tile === 'danger'
                                ? 'border-2 border-[#ed4163] bg-[radial-gradient(circle_at_50%_50%,rgba(237,65,99,0.45),rgba(38,9,18,0.96)_74%)] text-[#ff6b89] shadow-[0_0_22px_rgba(237,65,99,0.5)]'
                                : isDimmed
                                  ? 'border border-[var(--border)]/60 bg-[var(--bg-canvas)]/75 opacity-55'
                                  : clickable
                                    ? 'cursor-pointer bg-[#2f4553] shadow-[0_4px_0_#1e3340] hover:-translate-y-0.5 hover:bg-[#3a5465] hover:shadow-[0_5px_0_#1e3340] active:translate-y-[2px] active:shadow-[0_2px_0_#1e3340]'
                                    : 'bg-[#2f4553]/70 shadow-[0_4px_0_#1e3340]/70 opacity-75'
                          }`}
                        >
                          {tile === 'hidden' && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-x-2 top-1 h-[2px] rounded-full bg-white/10"
                            />
                          )}
                          {isSafe && <SafeGemSvg dimmed={isDimmed} />}
                          {isDanger && (
                            <Skull
                              className={`h-5 w-5 ${
                                isDimmed ? 'text-[#ed4163]/55' : 'text-[#ff5c7c] drop-shadow-[0_0_10px_rgba(237,65,99,0.75)]'
                              }`}
                            />
                          )}
                        </motion.button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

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
                className="absolute left-1/2 top-1/2 z-30 flex min-w-[200px] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border-[3px] border-[#00e701] bg-[var(--bg-panel)]/95 px-6 py-4 text-center shadow-[0_18px_48px_rgba(0,0,0,0.72),0_0_30px_rgba(0,231,1,0.34)] backdrop-blur-sm"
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
    </GameWorkspace>
  )
}
