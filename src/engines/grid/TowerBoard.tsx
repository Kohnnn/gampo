import React, { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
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
  turbo?: boolean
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

function DragonEggSvg({ dimmed }: { dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`h-8 w-8 sm:h-9 sm:w-9 ${
        dimmed
          ? 'opacity-45 saturate-75'
          : 'drop-shadow-[0_0_14px_rgba(255,206,0,0.85)]'
      }`}
    >
      <defs>
        <radialGradient id="dragon-egg-grad" cx="38%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="42%" stopColor="#ffce00" />
          <stop offset="82%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#78350f" />
        </radialGradient>
      </defs>
      {/* Egg silhouette */}
      <path
        d="M32 7 C20 7 13 24 13 38 C13 50 21 57 32 57 C43 57 51 50 51 38 C51 24 44 7 32 7 Z"
        fill="url(#dragon-egg-grad)"
        stroke="#fef08a"
        strokeWidth="2"
      />
      {/* Dragon scales / energy chevrons */}
      <path
        d="M20 33 L26 27 L32 33 L38 27 L44 33"
        stroke="#78350f"
        strokeOpacity="0.55"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18 42 L25 36 L32 42 L39 36 L46 42"
        stroke="#fef9c3"
        strokeOpacity="0.7"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Specular crest glint */}
      <ellipse cx="26" cy="21" rx="4.5" ry="7.5" transform="rotate(-18 26 21)" fill="#ffffff" fillOpacity="0.55" />
    </svg>
  )
}

function DragonSkullSvg({ dimmed }: { dimmed?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`h-8 w-8 sm:h-9 sm:w-9 ${
        dimmed
          ? 'opacity-45 saturate-75'
          : 'drop-shadow-[0_0_16px_rgba(237,65,99,0.9)]'
      }`}
    >
      <defs>
        <linearGradient id="dragon-skull-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fda4af" />
          <stop offset="48%" stopColor="#ed4163" />
          <stop offset="100%" stopColor="#7f1d1d" />
        </linearGradient>
      </defs>
      {/* Swept dragon horns */}
      <path d="M19 23 C11 17 9 10 14 7 C16 13 20 16 25 18 Z" fill="#ff8fa3" />
      <path d="M45 23 C53 17 55 10 50 7 C48 13 44 16 39 18 Z" fill="#ff8fa3" />
      {/* Cranium + snout */}
      <path
        d="M17 26 C17 17 24 13 32 13 C40 13 47 17 47 26 C47 33 43 38 40 42 L39 52 L34 49 L32 54 L30 49 L25 52 L24 42 C21 38 17 33 17 26 Z"
        fill="url(#dragon-skull-grad)"
        stroke="#fecdd3"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Glowing fiery eyes */}
      <polygon points="22,26 29,29 24,33" fill="#0f0710" />
      <polygon points="42,26 35,29 40,33" fill="#0f0710" />
      <circle cx="25.5" cy="29.5" r="1.6" fill="#fef08a" />
      <circle cx="38.5" cy="29.5" r="1.6" fill="#fef08a" />
      {/* Nasal ridge */}
      <path d="M30 37 L32 34 L34 37 Z" fill="#0f0710" />
    </svg>
  )
}

export function TowerBoard({
  floors,
  activeFloor = 0,
  tilesPerFloor = 4,
  inRound = false,
  turbo = false,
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
          backdropRef.current?.triggerBurst(nx, ny, '#ed4163', 'bomb')
        } else {
          const isSummit = index === total - 1
          backdropRef.current?.triggerBurst(
            nx,
            ny,
            isSummit ? '#ffce00' : '#00e701',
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

  const progressRatio = Math.min(1, Math.max(0, activeFloor / Math.max(1, resolvedFloors.length)))

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-[#f59e0b]/30 bg-[linear-gradient(180deg,#16111c_0%,#0f1924_48%,#140f15_100%)] p-3 shadow-[0_22px_54px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,206,0,0.2)] sm:p-4 ${className ?? ''}`}
      style={style}
      aria-label="Dragon Tower climb board"
    >
      {/* Ember/gold vertical parallax glow climbing with activeFloor */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-all duration-500"
        style={{
          background: `radial-gradient(ellipse 80% 42% at 50% ${Math.round(92 - progressRatio * 74)}%, rgba(245,158,11,0.22), rgba(237,65,99,0.08) 46%, transparent 78%)`,
        }}
      />
      <PixiGridBackdrop ref={backdropRef} className="pointer-events-none opacity-80" intensity={1.15} />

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

          return (
            <div
              key={`${floor.label ?? index}-${index}`}
              className={`grid grid-cols-[76px_1fr] items-center gap-2 rounded-xl border px-2 py-1.5 transition-all sm:grid-cols-[92px_1fr] sm:gap-2.5 sm:px-2.5 ${
                isActive
                  ? 'border-[#ffce00] bg-[#ffce00]/[0.1] shadow-[0_0_24px_rgba(255,206,0,0.28),inset_0_1px_0_rgba(254,243,199,0.25)]'
                  : isCleared
                    ? 'border-[#00e701]/40 bg-[#00e701]/[0.06]'
                    : isDanger
                      ? 'border-[#ed4163]/55 bg-[#ed4163]/[0.09]'
                      : 'border-white/[0.06] bg-[#0b131b]/75'
              }`}
            >
              <div className="flex flex-col items-start justify-center pl-0.5">
                <span
                  className={`text-[9px] font-bold uppercase tracking-[0.16em] ${
                    isActive
                      ? 'text-[#ffce00]'
                      : isCleared
                        ? 'text-[#00e701]'
                        : isDanger
                          ? 'text-[#ff8fa3]'
                          : 'text-slate-500'
                  }`}
                >
                  {floor.label ?? `F${index + 1}`}
                </span>
                <span
                  className={`mt-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-black tabular-nums ${
                    isActive
                      ? 'border-[#ffce00]/70 bg-[#ffce00]/20 text-[#fef08a]'
                      : isCleared
                        ? 'border-[#00e701]/45 bg-[#00e701]/15 text-[#00e701]'
                        : isDanger
                          ? 'border-[#ed4163]/50 bg-[#ed4163]/15 text-[#ff8fa3]'
                          : 'border-white/10 bg-black/35 text-slate-300'
                  }`}
                >
                  {(floor.multiplier ?? 1).toFixed(2)}×
                </span>
              </div>

              <div
                className="grid gap-2"
                style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
              >
                {tileStates.map((tileState, tileIndex) => {
                  const isSafe = tileState === 'safe'
                  const isBoom = tileState === 'danger'
                  const isMissedSafe = tileState === 'missed-safe'
                  const isMissedDanger = tileState === 'missed-danger'
                  const clickable = isActive && !floor.disabled && tileState === 'hidden'

                  return (
                    <motion.button
                      key={tileIndex}
                      type="button"
                      disabled={!clickable}
                      onClick={() => {
                        if (clickable) onFloorClick?.(index, floor, tileIndex)
                      }}
                      initial={false}
                      animate={
                        isSafe || isBoom
                          ? { scale: [0.88, 1.06, 1] }
                          : isActive
                            ? { scale: 1 }
                            : { scale: 1 }
                      }
                      transition={{ duration: turbo ? 0.08 : 0.22 }}
                      aria-label={`${floor.label ?? `Floor ${index + 1}`} tile ${tileIndex + 1}`}
                      className={`group relative flex h-11 items-center justify-center overflow-hidden rounded-xl border transition-all duration-150 sm:h-12 ${
                        isSafe
                          ? 'border-[#ffce00]/80 bg-[radial-gradient(circle_at_50%_40%,rgba(255,206,0,0.34),rgba(20,32,26,0.96))] shadow-[0_0_20px_rgba(255,206,0,0.34)]'
                          : isBoom
                            ? 'border-[#ed4163] bg-[radial-gradient(circle_at_50%_45%,rgba(237,65,99,0.48),rgba(42,10,19,0.96))] shadow-[0_0_24px_rgba(237,65,99,0.5)]'
                            : isMissedSafe
                              ? 'border-[#ffce00]/20 bg-[#1a1f24]/65 opacity-60'
                              : isMissedDanger
                                ? 'border-[#ed4163]/25 bg-[#241319]/65 opacity-65'
                                : clickable
                                  ? 'cursor-pointer border-[#ffce00]/65 bg-[linear-gradient(180deg,#33495a_0%,#243644_65%,#1a2934_100%)] shadow-[0_4px_0_#13202a,inset_0_1px_0_rgba(254,243,199,0.28)] hover:-translate-y-0.5 hover:border-[#fef08a] hover:brightness-110 active:translate-y-[2px] active:shadow-[0_2px_0_#13202a]'
                                  : 'border-white/[0.08] bg-[linear-gradient(180deg,#253642_0%,#1a2731_70%,#131e27_100%)] shadow-[0_3px_0_#0d161d,inset_0_1px_0_rgba(255,255,255,0.06)] opacity-80'
                      }`}
                    >
                      {tileState === 'hidden' && (
                        <>
                          <span
                            className={`pointer-events-none absolute inset-x-2 top-1 h-[2px] rounded-full ${
                              clickable ? 'bg-[#ffce00]/35' : 'bg-white/10'
                            }`}
                          />
                          <span
                            className={`h-2.5 w-2.5 rotate-45 rounded-[2px] transition-transform duration-150 ${
                              clickable
                                ? 'animate-pulse bg-[#ffce00] shadow-[0_0_10px_rgba(255,206,0,0.9)] group-hover:scale-125'
                                : 'bg-slate-500/45'
                            }`}
                          />
                        </>
                      )}

                      {(isSafe || isMissedSafe) && <DragonEggSvg dimmed={isMissedSafe} />}
                      {(isBoom || isMissedDanger) && <DragonSkullSvg dimmed={isMissedDanger} />}
                    </motion.button>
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
