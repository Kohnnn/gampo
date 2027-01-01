import { useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { TowerBoard, type TowerFloor, type TowerTileState } from '../../engines/grid'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type TowerMode = 'easy' | 'medium' | 'hard'

const TOTAL_FLOORS = 8

const modes: Record<
  TowerMode,
  { label: string; shortLabel: string; tiles: number; safe: number; multipliers: readonly number[] }
> = {
  easy: {
    label: 'Easy · 3 / 4 safe',
    shortLabel: 'Easy',
    tiles: 4,
    safe: 3,
    multipliers: [1.28, 1.71, 2.28, 3.03, 4.05, 5.4, 7.19, 9.59],
  },
  medium: {
    label: 'Medium · 2 / 3 safe',
    shortLabel: 'Medium',
    tiles: 3,
    safe: 2,
    multipliers: [1.44, 2.16, 3.24, 4.86, 7.29, 10.94, 16.4, 24.5],
  },
  hard: {
    label: 'Hard · 1 / 2 safe',
    shortLabel: 'Hard',
    tiles: 2,
    safe: 1,
    multipliers: [1.92, 3.84, 7.68, 15.36, 30.72, 61.44, 122.88, 245.76],
  },
}

function buildIdleFloors(mode: TowerMode): TowerFloor[] {
  const cfg = modes[mode]
  return cfg.multipliers.map((mult, index) => ({
    label: `Floor ${index + 1}`,
    multiplier: mult,
    status: 'locked',
    disabled: true,
    tiles: Array.from({ length: cfg.tiles }, () => 'hidden' as const),
  }))
}

function buildActiveFloors(mode: TowerMode): TowerFloor[] {
  const cfg = modes[mode]
  return cfg.multipliers.map((mult, index) => ({
    label: `Floor ${index + 1}`,
    multiplier: mult,
    status: index === 0 ? 'active' : 'locked',
    disabled: index !== 0,
    tiles: Array.from({ length: cfg.tiles }, () => 'hidden' as const),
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
  const [mode, setMode] = useState<TowerMode>('easy')
  const [inRound, setInRound] = useState(false)
  const [activeFloor, setActiveFloor] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [floors, setFloors] = useState<TowerFloor[]>(() => buildIdleFloors('easy'))
  const [hazards, setHazards] = useState<Set<number>[]>([])
  const [results, setResults] = useState<BetResult[]>([])

  const config = modes[mode]
  const multiplier = activeFloor > 0 ? config.multipliers[Math.min(activeFloor - 1, TOTAL_FLOORS - 1)] : 1
  const nextMultiplier = config.multipliers[Math.min(activeFloor, TOTAL_FLOORS - 1)]
  const profit = round2(roundStake * (multiplier - 1))
  const canCashOut = inRound && activeFloor > 0

  const handleModeChange = (nextMode: TowerMode) => {
    if (inRound) return
    setMode(nextMode)
    setActiveFloor(0)
    setFloors(buildIdleFloors(nextMode))
    setHazards([])
    playSound('click')
  }

  const startRound = (stake: number) => {
    if (inRound || !placeStake(stake, 'tower')) return
    const cfg = modes[mode]
    const hazardCount = cfg.tiles - cfg.safe
    const generatedHazards = Array.from({ length: TOTAL_FLOORS }, (_, floorIdx) => {
      const order = shuffle(
        `tower:${mode}:floor:${floorIdx}`,
        Array.from({ length: cfg.tiles }, (_, idx) => idx),
      )
      return new Set(order.slice(0, hazardCount))
    })
    setHazards(generatedHazards)
    setRoundStake(stake)
    setActiveFloor(0)
    setFloors(buildActiveFloors(mode))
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
    setResults((current) => [result, ...current].slice(0, 8))
  }

  const cashOut = () => {
    if (!canCashOut) return
    const payout = round2(roundStake * multiplier)
    creditReturn(payout, 'tower', { mode, floor: activeFloor, multiplier })
    settle(payout, true, { mode, floor: activeFloor, multiplier })
    setInRound(false)
    setFloors((current) =>
      current.map((floor, index) => ({
        ...floor,
        status: index < activeFloor ? 'safe' : 'locked',
        disabled: true,
        tiles:
          index < activeFloor
            ? floor.tiles
            : revealRow(config.tiles, hazards[index] ?? new Set()),
      })),
    )
    playSound('cashout')
  }

  const onFloorClick = (floorIndex: number, _floor: TowerFloor, tileIndex = 0) => {
    if (!inRound || floorIndex !== activeFloor) return
    const rowHazards = hazards[floorIndex] ?? new Set<number>()
    const hitHazard = rowHazards.has(tileIndex)

    if (hitHazard) {
      setFloors((current) =>
        current.map((floor, idx) => ({
          ...floor,
          status: idx === floorIndex ? 'danger' : idx < floorIndex ? 'safe' : 'locked',
          disabled: true,
          pickedTile: idx === floorIndex ? tileIndex : floor.pickedTile,
          tiles:
            idx === floorIndex
              ? revealRow(config.tiles, rowHazards, tileIndex)
              : idx < floorIndex
                ? floor.tiles
                : revealRow(config.tiles, hazards[idx] ?? new Set()),
        })),
      )
      settle(0, false, { mode, floor: floorIndex + 1 })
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
      setFloors((current) =>
        current.map((floor, idx) => ({
          ...floor,
          status: 'safe',
          disabled: true,
          pickedTile: idx === floorIndex ? tileIndex : floor.pickedTile,
          tiles: idx === floorIndex ? revealRow(config.tiles, rowHazards, tileIndex) : floor.tiles,
        })),
      )
      setActiveFloor(TOTAL_FLOORS)
      setInRound(false)
      playSound('bigwin')
      return
    }

    setActiveFloor(nextFloor)
    setFloors((current) =>
      current.map((floor, idx) => {
        if (idx === floorIndex) {
          return {
            ...floor,
            status: 'safe',
            disabled: true,
            pickedTile: tileIndex,
            tiles: revealRow(config.tiles, rowHazards, tileIndex),
          }
        }
        if (idx === nextFloor) {
          return { ...floor, status: 'active', disabled: false }
        }
        return floor
      }),
    )
  }

  const floorRows = useMemo(() => floors, [floors])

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
            <p className="text-xs text-slate-400">Difficulty pattern</p>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {(Object.keys(modes) as TowerMode[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={inRound}
                  onClick={() => handleModeChange(key)}
                  className={`rounded-lg border px-2 py-2 text-xs font-semibold capitalize transition ${
                    mode === key
                      ? 'border-amber-300/70 bg-amber-400/20 text-amber-100'
                      : 'border-white/10 bg-black/20 text-slate-400 hover:border-white/20 hover:text-white'
                  } disabled:opacity-50`}
                >
                  {modes[key].shortLabel}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">{config.label} · 8 floors</p>
          </div>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-black/25 p-2.5 text-xs">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Current</p>
              <p className="mt-0.5 font-black tabular-nums text-emerald-300">{formatMultiplier(multiplier)}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Next Floor</p>
              <p className="mt-0.5 font-black tabular-nums text-amber-200">{formatMultiplier(nextMultiplier)}</p>
            </div>
          </div>
        </div>
      }
    >
      <div className="relative mx-auto w-full max-w-2xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold-400/20 bg-obsidian-950/75 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(251,191,36,0.85)]" />
            <span className="font-semibold text-slate-200">{config.label}</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-400">
              {inRound ? `Climbing Floor ${Math.min(activeFloor + 1, TOTAL_FLOORS)} / ${TOTAL_FLOORS}` : '8-floor vault climb'}
            </span>
          </div>
          <span className="font-bold tabular-nums text-gold-200">
            {formatMultiplier(multiplier)} live return
          </span>
        </div>

        <TowerBoard
          floors={floorRows}
          activeFloor={activeFloor}
          tilesPerFloor={config.tiles}
          inRound={inRound}
          onFloorClick={onFloorClick}
        />

        <button
          type="button"
          onClick={cashOut}
          disabled={!canCashOut}
          className={`w-full rounded-xl border-2 px-4 py-3 text-sm font-black tracking-wide transition ${
            canCashOut
              ? 'cursor-pointer border-emerald-300 bg-emerald-500 text-obsidian-950 shadow-[0_0_24px_rgba(52,211,153,.55)] hover:bg-emerald-400'
              : 'cursor-not-allowed border-white/10 bg-obsidian-900/70 text-slate-500'
          }`}
        >
          {canCashOut
            ? `CASH OUT ${formatMultiplier(multiplier)} (+${formatCredits(profit)})`
            : inRound
              ? 'Clear Floor 1 to Unlock Cash Out'
              : 'Place Practice Bet in the Dock to Start Climb'}
        </button>
      </div>
    </GameWorkspace>
  )
}
