import React, { useEffect, useRef } from 'react'
import { PixiGridBackdrop, type PixiGridBackdropHandle } from './PixiGridBackdrop'

export type TowerTileState = 'hidden' | 'safe' | 'danger' | 'missed-safe' | 'missed-danger'

export interface TowerFloor {
  label?: string
  multiplier?: number
  status?: 'active' | 'safe' | 'danger' | 'locked'
  disabled?: boolean
  tiles?: readonly TowerTileState[]
  pickedTile?: number
}

export interface TowerBoardProps {
  floors?: readonly TowerFloor[]
  activeFloor?: number
  tilesPerFloor?: number
  inRound?: boolean
  className?: string
  style?: React.CSSProperties
  onFloorClick?: (index: number, floor: TowerFloor, tileIndex?: number) => void
}

const DEFAULT_FLOORS: TowerFloor[] = [
  { label: 'Floor 1', multiplier: 1.28, status: 'locked', disabled: true },
  { label: 'Floor 2', multiplier: 1.71, status: 'locked', disabled: true },
  { label: 'Floor 3', multiplier: 2.28, status: 'locked', disabled: true },
  { label: 'Floor 4', multiplier: 3.03, status: 'locked', disabled: true },
  { label: 'Floor 5', multiplier: 4.05, status: 'locked', disabled: true },
  { label: 'Floor 6', multiplier: 5.4, status: 'locked', disabled: true },
  { label: 'Floor 7', multiplier: 7.19, status: 'locked', disabled: true },
  { label: 'Floor 8', multiplier: 9.59, status: 'locked', disabled: true },
]

export function TowerBoard({
  floors,
  activeFloor = 0,
  tilesPerFloor = 4,
  inRound = false,
  className,
  style,
  onFloorClick,
}: TowerBoardProps) {
  const resolvedFloors = floors && floors.length > 0 ? floors : DEFAULT_FLOORS
  const backdropRef = useRef<PixiGridBackdropHandle>(null)
  const prevStatusesRef = useRef<string[]>([])

  useEffect(() => {
    const prev = prevStatusesRef.current
    const total = resolvedFloors.length
    resolvedFloors.forEach((floor, index) => {
      const status = floor.status ?? 'locked'
      if (prev[index] !== status && (status === 'safe' || status === 'danger')) {
        const cols = floor.tiles?.length ?? tilesPerFloor
        const picked = floor.pickedTile ?? Math.floor(cols / 2)
        const nx = 0.24 + ((picked + 0.5) / Math.max(1, cols)) * 0.68
        const visualRow = total - 1 - index
        const ny = (visualRow + 0.5) / Math.max(1, total)
        if (status === 'danger') {
          backdropRef.current?.triggerBurst(nx, ny, '#ff5b62', 'bomb')
        } else {
          const isSummit = index === total - 1
          backdropRef.current?.triggerBurst(
            nx,
            ny,
            isSummit ? '#f5c451' : '#36e5a0',
            isSummit ? 'win' : 'gem',
          )
        }
      }
    })
    prevStatusesRef.current = resolvedFloors.map((floor) => floor.status ?? 'locked')
  }, [resolvedFloors, tilesPerFloor])

  const displayFloors = resolvedFloors
    .map((floor, index) => ({ floor, index }))
    .reverse()

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-gold-400/25 bg-[linear-gradient(180deg,#091217_0%,#070d11_100%)] p-3 shadow-[inset_0_1px_0_rgba(245,196,81,0.16)] sm:p-4 ${className ?? ''}`}
      style={style}
      aria-label="Tower climb board"
    >
      <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-85" intensity={1.15} />

      <div className="relative z-10 flex flex-col gap-2">
        {displayFloors.map(({ floor, index }) => {
          const status = floor.status ?? 'locked'
          const isActive = inRound && status === 'active' && index === activeFloor
          const isCleared = status === 'safe'
          const isDanger = status === 'danger'
          const tileStates: readonly TowerTileState[] =
            floor.tiles && floor.tiles.length > 0
              ? floor.tiles
              : Array.from({ length: Math.max(2, tilesPerFloor) }, () => 'hidden' as const)
          const cols = tileStates.length
          const rowGridClass =
            cols === 2 ? 'grid-cols-2' : cols === 3 ? 'grid-cols-3' : 'grid-cols-4'

          return (
            <div
              key={`${floor.label ?? index}-${index}`}
              className={`grid grid-cols-[88px_1fr] items-center gap-2 rounded-xl border px-2 py-1.5 transition-all sm:grid-cols-[104px_1fr] sm:gap-3 sm:px-2.5 ${
                isActive
                  ? 'border-amber-300/80 bg-amber-400/[0.09] shadow-[0_0_24px_rgba(245,196,81,0.22),inset_0_1px_0_rgba(254,243,199,0.25)]'
                  : isCleared
                    ? 'border-emerald-400/35 bg-emerald-500/[0.06]'
                    : isDanger
                      ? 'border-rose-400/45 bg-rose-500/[0.08]'
                      : 'border-white/[0.07] bg-obsidian-950/65'
              }`}
            >
              <div className="flex flex-col items-start justify-center pl-1">
                <span
                  className={`text-[10px] font-semibold uppercase tracking-[0.16em] ${
                    isActive
                      ? 'text-amber-200'
                      : isCleared
                        ? 'text-emerald-300'
                        : isDanger
                          ? 'text-rose-300'
                          : 'text-slate-500'
                  }`}
                >
                  {floor.label ?? `Floor ${index + 1}`}
                </span>
                <span
                  className={`mt-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs font-black tabular-nums ${
                    isActive
                      ? 'border-amber-300/60 bg-amber-300/20 text-amber-100'
                      : isCleared
                        ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-200'
                        : isDanger
                          ? 'border-rose-400/40 bg-rose-400/15 text-rose-200'
                          : 'border-white/10 bg-black/30 text-slate-300'
                  }`}
                >
                  {(floor.multiplier ?? 1).toFixed(2)}x
                </span>
              </div>

              <div className={`grid ${rowGridClass} gap-2`}>
                {tileStates.map((tileState, tileIndex) => {
                  const isSafe = tileState === 'safe'
                  const isBoom = tileState === 'danger'
                  const isMissedSafe = tileState === 'missed-safe'
                  const isMissedDanger = tileState === 'missed-danger'
                  const clickable = isActive && !floor.disabled && tileState === 'hidden'

                  return (
                    <button
                      key={tileIndex}
                      type="button"
                      disabled={!clickable}
                      onClick={() => {
                        if (clickable) onFloorClick?.(index, floor, tileIndex)
                      }}
                      aria-label={`${floor.label ?? `Floor ${index + 1}`} tile ${tileIndex + 1}`}
                      className={`group relative flex h-11 items-center justify-center overflow-hidden rounded-lg border transition-all duration-150 sm:h-12 ${
                        isSafe
                          ? 'border-emerald-300/75 bg-[radial-gradient(circle_at_50%_40%,rgba(52,211,153,0.34),rgba(10,33,28,0.95))] shadow-[0_0_18px_rgba(52,211,153,0.3)]'
                          : isBoom
                            ? 'border-rose-400/85 bg-[radial-gradient(circle_at_50%_45%,rgba(244,63,94,0.42),rgba(42,13,20,0.96))] shadow-[0_0_20px_rgba(244,63,94,0.4)]'
                            : isMissedSafe
                              ? 'border-emerald-400/20 bg-emerald-950/35 opacity-60'
                              : isMissedDanger
                                ? 'border-rose-400/25 bg-rose-950/35 opacity-65'
                                : clickable
                                  ? 'cursor-pointer border-amber-300/65 bg-[linear-gradient(160deg,#1d292a_0%,#11191d_55%,#0b1014_100%)] shadow-[inset_0_1px_0_rgba(254,243,199,0.28),0_4px_12px_rgba(0,0,0,0.45)] hover:-translate-y-0.5 hover:border-amber-200 hover:shadow-[0_0_18px_rgba(245,196,81,0.38)] active:translate-y-0'
                                  : 'border-white/[0.08] bg-[linear-gradient(160deg,#151e22_0%,#0d1418_60%,#090e12_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                      }`}
                    >
                      {tileState === 'hidden' && (
                        <>
                          <span
                            className={`pointer-events-none absolute inset-[3px] rounded-[5px] border ${
                              clickable ? 'border-amber-300/25' : 'border-white/[0.04]'
                            }`}
                          />
                          <span
                            className={`h-2 w-2 rotate-45 rounded-[2px] transition-transform duration-150 ${
                              clickable
                                ? 'bg-amber-300/80 shadow-[0_0_8px_rgba(251,191,36,0.85)] group-hover:scale-125'
                                : 'bg-slate-600/45'
                            }`}
                          />
                        </>
                      )}

                      {(isSafe || isMissedSafe) && (
                        <img
                          src="/assets/games/mines/gem-green.webp"
                          alt="Safe vault gem"
                          className={`pointer-events-none h-8 w-8 object-contain drop-shadow-[0_0_10px_rgba(52,211,153,0.7)] sm:h-9 sm:w-9 ${
                            isMissedSafe ? 'opacity-65 saturate-75' : ''
                          }`}
                          draggable={false}
                        />
                      )}

                      {isBoom && (
                        <>
                          <img
                            src="/assets/games/mines/bomb-explosion.webp"
                            alt=""
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 m-auto h-11 w-11 object-contain opacity-85"
                            draggable={false}
                          />
                          <img
                            src="/assets/games/mines/bomb.webp"
                            alt="Tower hazard"
                            className="pointer-events-none relative z-10 h-8 w-8 object-contain drop-shadow-[0_0_10px_rgba(244,63,94,0.8)] sm:h-9 sm:w-9"
                            draggable={false}
                          />
                        </>
                      )}

                      {isMissedDanger && (
                        <img
                          src="/assets/games/mines/bomb.webp"
                          alt="Hidden hazard"
                          className="pointer-events-none h-7 w-7 object-contain opacity-75 sm:h-8 sm:w-8"
                          draggable={false}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
