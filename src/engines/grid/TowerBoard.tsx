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

function DragonEggCanvas({ dimmed }: { dimmed?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 64
    const H = 64
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    // Outer molten aura when active
    if (!dimmed) {
      const aura = ctx.createRadialGradient(32, 34, 8, 32, 34, 30)
      aura.addColorStop(0, 'rgba(255, 206, 0, 0.42)')
      aura.addColorStop(0.6, 'rgba(217, 119, 6, 0.14)')
      aura.addColorStop(1, 'rgba(217, 119, 6, 0)')
      ctx.fillStyle = aura
      ctx.fillRect(0, 0, W, H)
    }

    const traceEgg = () => {
      ctx.beginPath()
      ctx.moveTo(32, 6.5)
      ctx.bezierCurveTo(19.5, 6.5, 12.5, 23.5, 12.5, 38)
      ctx.bezierCurveTo(12.5, 50.5, 20.5, 57.5, 32, 57.5)
      ctx.bezierCurveTo(43.5, 57.5, 51.5, 50.5, 51.5, 38)
      ctx.bezierCurveTo(51.5, 23.5, 44.5, 6.5, 32, 6.5)
      ctx.closePath()
    }

    // Molten 24K radial metallic shading
    const eggGrad = ctx.createRadialGradient(24, 20, 2, 32, 34, 32)
    eggGrad.addColorStop(0, '#fffef0')
    eggGrad.addColorStop(0.24, '#fef08a')
    eggGrad.addColorStop(0.52, '#f59e0b')
    eggGrad.addColorStop(0.82, '#b45309')
    eggGrad.addColorStop(1, '#451a03')

    traceEgg()
    ctx.fillStyle = eggGrad
    ctx.fill()

    // Engraved glowing golden scale chevrons clipped to egg contour
    ctx.save()
    traceEgg()
    ctx.clip()

    const drawChevronRow = (y: number, amp: number, step: number) => {
      // Engraved dark bronze groove
      ctx.beginPath()
      for (let x = 10; x <= 54; x += step) {
        ctx.moveTo(x, y + 1.2)
        ctx.lineTo(x + step / 2, y - amp + 1.2)
        ctx.lineTo(x + step, y + 1.2)
      }
      ctx.strokeStyle = 'rgba(69, 26, 3, 0.62)'
      ctx.lineWidth = 2.6
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()

      // Incandescent molten gold edge highlight
      ctx.beginPath()
      for (let x = 10; x <= 54; x += step) {
        ctx.moveTo(x, y)
        ctx.lineTo(x + step / 2, y - amp)
        ctx.lineTo(x + step, y)
      }
      ctx.strokeStyle = dimmed ? 'rgba(254, 240, 138, 0.5)' : 'rgba(255, 251, 220, 0.92)'
      ctx.lineWidth = 1.65
      ctx.shadowColor = '#ffce00'
      ctx.shadowBlur = dimmed ? 0 : 4
      ctx.stroke()
      ctx.shadowBlur = 0
    }

    drawChevronRow(29.5, 5.2, 11)
    drawChevronRow(39, 5.8, 12)
    drawChevronRow(48.5, 5.2, 12)

    // Warm golden lower rim bounce reflection
    const rimBounce = ctx.createRadialGradient(35, 53, 2, 34, 52, 16)
    rimBounce.addColorStop(0, 'rgba(254, 240, 138, 0.55)')
    rimBounce.addColorStop(1, 'rgba(254, 240, 138, 0)')
    ctx.fillStyle = rimBounce
    ctx.fillRect(10, 36, 44, 24)

    // Bright overhead specular sheen
    ctx.save()
    ctx.translate(25.5, 20.5)
    ctx.rotate(-0.34)
    const specGrad = ctx.createRadialGradient(0, 0, 0.5, 0, 0, 9.5)
    specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)')
    specGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.35)')
    specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = specGrad
    ctx.beginPath()
    ctx.ellipse(0, 0, 5.2, 9.2, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // Pinpoint diamond crown glint
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(24.5, 16.5, 1.8, 0, Math.PI * 2)
    ctx.fill()

    ctx.restore()

    // Metallic 24K bevel outline
    const rimGrad = ctx.createLinearGradient(16, 8, 48, 56)
    rimGrad.addColorStop(0, '#fef9c3')
    rimGrad.addColorStop(0.45, '#ffce00')
    rimGrad.addColorStop(1, '#92400e')
    traceEgg()
    ctx.strokeStyle = rimGrad
    ctx.lineWidth = 1.8
    ctx.stroke()
  }, [dimmed])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`h-8 w-8 sm:h-9 sm:w-9 ${
        dimmed
          ? 'opacity-45 saturate-75'
          : 'drop-shadow-[0_0_14px_rgba(255,206,0,0.85)]'
      }`}
    />
  )
}

function DragonSkullCanvas({ dimmed }: { dimmed?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 64
    const H = 64
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    // Crimson ember halo behind skull
    if (!dimmed) {
      const aura = ctx.createRadialGradient(32, 32, 6, 32, 32, 30)
      aura.addColorStop(0, 'rgba(237, 65, 99, 0.38)')
      aura.addColorStop(0.65, 'rgba(127, 29, 29, 0.14)')
      aura.addColorStop(1, 'rgba(127, 29, 29, 0)')
      ctx.fillStyle = aura
      ctx.fillRect(0, 0, W, H)
    }

    // 1. Sculpted swept ruby-crimson horns
    const drawHorn = (mirror: 1 | -1) => {
      ctx.save()
      ctx.translate(32, 0)
      ctx.scale(mirror, 1)
      const hornGrad = ctx.createLinearGradient(-22, 6, -7, 24)
      hornGrad.addColorStop(0, '#ffe4e6')
      hornGrad.addColorStop(0.35, '#fb7185')
      hornGrad.addColorStop(0.8, '#be123c')
      hornGrad.addColorStop(1, '#4c0519')
      ctx.fillStyle = hornGrad
      ctx.beginPath()
      ctx.moveTo(-13, 24)
      ctx.bezierCurveTo(-22, 18, -24.5, 9.5, -18, 6.5)
      ctx.bezierCurveTo(-16.5, 12.5, -12, 16, -6.5, 18)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = 'rgba(254, 205, 211, 0.75)'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.restore()
    }
    drawHorn(1)
    drawHorn(-1)

    // 2. Sculpted ruby-crimson cranium & fanged snout
    const traceCranium = () => {
      ctx.beginPath()
      ctx.moveTo(16.5, 26.5)
      ctx.bezierCurveTo(16.5, 16.5, 23.5, 12.5, 32, 12.5)
      ctx.bezierCurveTo(40.5, 12.5, 47.5, 16.5, 47.5, 26.5)
      ctx.bezierCurveTo(47.5, 33.5, 43.5, 38.5, 40.5, 42.5)
      ctx.lineTo(39.5, 53)
      ctx.lineTo(34.5, 49.2)
      ctx.lineTo(32, 55)
      ctx.lineTo(29.5, 49.2)
      ctx.lineTo(24.5, 53)
      ctx.lineTo(23.5, 42.5)
      ctx.bezierCurveTo(20.5, 38.5, 16.5, 33.5, 16.5, 26.5)
      ctx.closePath()
    }

    const skullGrad = ctx.createRadialGradient(28, 21, 3, 32, 33, 27)
    skullGrad.addColorStop(0, '#fecdd3')
    skullGrad.addColorStop(0.32, '#f43f5e')
    skullGrad.addColorStop(0.72, '#be123c')
    skullGrad.addColorStop(1, '#4c0519')
    traceCranium()
    ctx.fillStyle = skullGrad
    ctx.fill()

    // Specular forehead sheen & sculpted cheekbone shadow
    ctx.save()
    traceCranium()
    ctx.clip()

    const crownSpec = ctx.createRadialGradient(29, 18, 1, 30, 19, 11)
    crownSpec.addColorStop(0, 'rgba(255, 255, 255, 0.72)')
    crownSpec.addColorStop(0.55, 'rgba(255, 228, 230, 0.22)')
    crownSpec.addColorStop(1, 'rgba(255, 228, 230, 0)')
    ctx.fillStyle = crownSpec
    ctx.beginPath()
    ctx.ellipse(30, 18.5, 9.5, 5.2, -0.15, 0, Math.PI * 2)
    ctx.fill()

    // Center cranial ridge line
    ctx.strokeStyle = 'rgba(255, 241, 242, 0.35)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(32, 14)
    ctx.lineTo(32, 33)
    ctx.stroke()

    // Lower jaw depth shading
    const jawShade = ctx.createLinearGradient(32, 40, 32, 56)
    jawShade.addColorStop(0, 'rgba(0, 0, 0, 0)')
    jawShade.addColorStop(1, 'rgba(15, 2, 8, 0.55)')
    ctx.fillStyle = jawShade
    ctx.fillRect(16, 40, 32, 16)
    ctx.restore()

    // Crisp specular crimson bevel outline
    const rimGrad = ctx.createLinearGradient(18, 13, 46, 54)
    rimGrad.addColorStop(0, '#ffe4e6')
    rimGrad.addColorStop(0.5, '#fb7185')
    rimGrad.addColorStop(1, '#881337')
    traceCranium()
    ctx.strokeStyle = rimGrad
    ctx.lineWidth = 1.5
    ctx.lineJoin = 'round'
    ctx.stroke()

    // 3. Deep shadow sockets with glowing ember-gold eyes
    const drawEyeSocket = (mirror: 1 | -1) => {
      ctx.save()
      ctx.translate(32, 0)
      ctx.scale(mirror, 1)

      // Deep recessed obsidian socket
      ctx.fillStyle = '#090207'
      ctx.beginPath()
      ctx.moveTo(-10.5, 25.5)
      ctx.lineTo(-2.5, 29.2)
      ctx.lineTo(-8.2, 34)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = 'rgba(254, 205, 211, 0.32)'
      ctx.lineWidth = 0.75
      ctx.stroke()

      // Ember-gold glowing iris flare
      const eyeGlow = ctx.createRadialGradient(-6.8, 29.6, 0.4, -6.8, 29.6, 4.4)
      eyeGlow.addColorStop(0, '#ffffff')
      eyeGlow.addColorStop(0.35, '#fef08a')
      eyeGlow.addColorStop(0.7, dimmed ? 'rgba(245,158,11,0.35)' : 'rgba(245,158,11,0.85)')
      eyeGlow.addColorStop(1, 'rgba(245,158,11,0)')
      ctx.fillStyle = eyeGlow
      ctx.beginPath()
      ctx.arc(-6.8, 29.6, 4.4, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#fef9c3'
      ctx.beginPath()
      ctx.arc(-6.8, 29.6, 1.45, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    drawEyeSocket(1)
    drawEyeSocket(-1)

    // 4. Sculpted nasal cleft
    ctx.fillStyle = '#090207'
    ctx.beginPath()
    ctx.moveTo(29.5, 39)
    ctx.lineTo(32, 34.5)
    ctx.lineTo(34.5, 39)
    ctx.closePath()
    ctx.fill()
  }, [dimmed])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`h-8 w-8 sm:h-9 sm:w-9 ${
        dimmed
          ? 'opacity-45 saturate-75'
          : 'drop-shadow-[0_0_16px_rgba(237,65,99,0.9)]'
      }`}
    />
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

                      {(isSafe || isMissedSafe) && <DragonEggCanvas dimmed={isMissedSafe} />}
                      {(isBoom || isMissedDanger) && <DragonSkullCanvas dimmed={isMissedDanger} />}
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
