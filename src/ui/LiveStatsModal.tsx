import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  Flame,
  GripHorizontal,
  RotateCcw,
  Snowflake,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react'
import { formatCredits } from '../core/format'
import { playSound } from '../core/audio'
import { walletStore, type SessionPnlPoint } from '../core/walletStore'

export interface LiveStatsModalProps {
  open: boolean
  onClose: () => void
}

export interface LiveStatsCurvePoint {
  index: number
  x: number
  y: number
  pnl: number
  staked: number
  won: boolean | null
  t: number | null
}

export interface LiveStatsCurveGeometry {
  width: number
  height: number
  padX: number
  padY: number
  minPnl: number
  maxPnl: number
  zeroY: number
  points: LiveStatsCurvePoint[]
  peakIndex: number
  troughIndex: number
}

export interface SessionStreakInfo {
  kind: 'hot' | 'cold' | 'neutral'
  count: number
  label: string
}

const DESKTOP_MEDIA_QUERY = '(min-width: 768px)'
const DEFAULT_CANVAS_WIDTH = 312
const DEFAULT_CANVAS_HEIGHT = 136

export function computeWinRatePct(wins: number, losses: number): number {
  const safeWins = Number.isFinite(wins) && wins > 0 ? wins : 0
  const safeLosses = Number.isFinite(losses) && losses > 0 ? losses : 0
  const total = safeWins + safeLosses
  if (total <= 0) return 0
  return Math.round((safeWins / total) * 1000) / 10
}

export function computeSessionStreak(points: readonly SessionPnlPoint[]): SessionStreakInfo {
  if (!points || points.length === 0) {
    return { kind: 'neutral', count: 0, label: 'Ready' }
  }
  const latestWon = Boolean(points[points.length - 1].won)
  let count = 0
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (Boolean(points[i].won) === latestWon) count += 1
    else break
  }
  if (latestWon) {
    return {
      kind: 'hot',
      count,
      label: count >= 3 ? `Hot ${count}W` : `${count}W Streak`,
    }
  }
  return {
    kind: 'cold',
    count,
    label: count >= 3 ? `Cold ${count}L` : `${count}L Skid`,
  }
}

export function computeLiveStatsCurve(
  sessionPoints: readonly SessionPnlPoint[],
  width = DEFAULT_CANVAS_WIDTH,
  height = DEFAULT_CANVAS_HEIGHT,
  padX = 12,
  padY = 16,
): LiveStatsCurveGeometry {
  const safeW = Math.max(40, Math.round(Number.isFinite(width) ? width : DEFAULT_CANVAS_WIDTH))
  const safeH = Math.max(48, Math.round(Number.isFinite(height) ? height : DEFAULT_CANVAS_HEIGHT))

  const series: Array<{ pnl: number; staked: number; won: boolean | null; t: number | null }> = [
    { pnl: 0, staked: 0, won: null, t: null },
    ...sessionPoints.map((pt) => ({
      pnl: Number.isFinite(pt.pnl) ? pt.pnl : 0,
      staked: Number.isFinite(pt.staked) ? pt.staked : 0,
      won: Boolean(pt.won),
      t: Number.isFinite(pt.t) ? pt.t : null,
    })),
  ]

  let minPnl = 0
  let maxPnl = 0
  let peakIndex = 0
  let troughIndex = 0

  for (let i = 0; i < series.length; i += 1) {
    const val = series[i].pnl
    if (val > maxPnl) {
      maxPnl = val
      peakIndex = i
    }
    if (val < minPnl) {
      minPnl = val
      troughIndex = i
    }
  }

  const rawSpan = maxPnl - minPnl
  const margin = rawSpan === 0 ? 10 : Math.max(4, rawSpan * 0.14)
  const domMax = maxPnl + margin
  const domMin = minPnl - margin
  const span = Math.max(10, domMax - domMin)
  const innerW = Math.max(1, safeW - padX * 2)
  const innerH = Math.max(1, safeH - padY * 2)

  const yFor = (val: number) => padY + ((domMax - val) / span) * innerH
  const zeroY = yFor(0)

  const points: LiveStatsCurvePoint[] = series.map((item, idx) => ({
    index: idx,
    x: series.length === 1 ? padX : padX + (idx / (series.length - 1)) * innerW,
    y: yFor(item.pnl),
    pnl: item.pnl,
    staked: item.staked,
    won: item.won,
    t: item.t,
  }))

  return {
    width: safeW,
    height: safeH,
    padX,
    padY,
    minPnl,
    maxPnl,
    zeroY,
    points,
    peakIndex,
    troughIndex,
  }
}

export function findNearestCurveIndex(
  geometry: LiveStatsCurveGeometry,
  canvasX: number,
): number {
  if (geometry.points.length <= 1 || !Number.isFinite(canvasX)) return 0
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < geometry.points.length; i += 1) {
    const dist = Math.abs(geometry.points[i].x - canvasX)
    if (dist < bestDist) {
      bestDist = dist
      bestIdx = i
    }
  }
  return bestIdx
}

function drawProfitCurveCanvas(
  canvas: HTMLCanvasElement,
  geometry: LiveStatsCurveGeometry,
  hoverIndex: number | null,
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined'
    ? Math.min(3, Math.max(1, window.devicePixelRatio || 1))
    : 1
  const { width, height, padX, padY, zeroY, points, peakIndex, troughIndex } = geometry

  const pixelW = Math.round(width * dpr)
  const pixelH = Math.round(height * dpr)
  if (canvas.width !== pixelW) canvas.width = pixelW
  if (canvas.height !== pixelH) canvas.height = pixelH

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  // Subtle horizontal guide lines
  ctx.save()
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)'
  ctx.lineWidth = 1
  for (const frac of [0.22, 0.5, 0.78]) {
    const gy = padY + (height - padY * 2) * frac
    ctx.beginPath()
    ctx.moveTo(padX, gy)
    ctx.lineTo(width - padX, gy)
    ctx.stroke()
  }
  ctx.restore()

  // Dashed zero-line baseline
  ctx.save()
  ctx.setLineDash([4, 4])
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(padX, zeroY)
  ctx.lineTo(width - padX, zeroY)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = 'rgba(148, 163, 184, 0.65)'
  ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText('0', 2, Math.min(height - 4, Math.max(10, zeroY + 3)))
  ctx.restore()

  const traceLine = () => {
    ctx.beginPath()
    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]
      if (i === 0) ctx.moveTo(pt.x, pt.y)
      else ctx.lineTo(pt.x, pt.y)
    }
  }

  const traceArea = () => {
    const first = points[0]
    const last = points[points.length - 1]
    ctx.beginPath()
    ctx.moveTo(first.x, zeroY)
    for (let i = 0; i < points.length; i += 1) {
      ctx.lineTo(points[i].x, points[i].y)
    }
    ctx.lineTo(last.x, zeroY)
    ctx.closePath()
  }

  if (points.length > 1) {
    // Emerald region strictly above zero line
    if (zeroY > 0) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, width, zeroY)
      ctx.clip()

      const posGrad = ctx.createLinearGradient(0, padY, 0, zeroY)
      posGrad.addColorStop(0, 'rgba(0, 231, 1, 0.38)')
      posGrad.addColorStop(1, 'rgba(0, 231, 1, 0.03)')
      traceArea()
      ctx.fillStyle = posGrad
      ctx.fill()

      traceLine()
      ctx.strokeStyle = '#00e701'
      ctx.lineWidth = 2.25
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.shadowColor = 'rgba(0, 231, 1, 0.35)'
      ctx.shadowBlur = 6
      ctx.stroke()
      ctx.restore()
    }

    // Crimson region strictly below zero line
    if (zeroY < height) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, zeroY, width, height - zeroY)
      ctx.clip()

      const negGrad = ctx.createLinearGradient(0, zeroY, 0, height - padY)
      negGrad.addColorStop(0, 'rgba(237, 65, 99, 0.04)')
      negGrad.addColorStop(1, 'rgba(237, 65, 99, 0.42)')
      traceArea()
      ctx.fillStyle = negGrad
      ctx.fill()

      traceLine()
      ctx.strokeStyle = '#ed4163'
      ctx.lineWidth = 2.25
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.shadowColor = 'rgba(237, 65, 99, 0.35)'
      ctx.shadowBlur = 6
      ctx.stroke()
      ctx.restore()
    }
  }

  // Peak & trough markers
  if (peakIndex > 0 && geometry.maxPnl > 0) {
    const peak = points[peakIndex]
    ctx.save()
    ctx.beginPath()
    ctx.arc(peak.x, peak.y, 4.2, 0, Math.PI * 2)
    ctx.fillStyle = '#00e701'
    ctx.fill()
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#0b141d'
    ctx.stroke()
    ctx.restore()
  }

  if (troughIndex > 0 && geometry.minPnl < 0) {
    const trough = points[troughIndex]
    ctx.save()
    ctx.beginPath()
    ctx.arc(trough.x, trough.y, 4.2, 0, Math.PI * 2)
    ctx.fillStyle = '#ed4163'
    ctx.fill()
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#0b141d'
    ctx.stroke()
    ctx.restore()
  }

  // Active point / hover crosshair readout
  const activeIdx =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < points.length
      ? hoverIndex
      : points.length - 1
  const activePt = points[activeIdx]

  if (activePt) {
    const activeColor = activePt.pnl >= 0 ? '#00e701' : '#ed4163'

    if (hoverIndex !== null) {
      ctx.save()
      ctx.setLineDash([3, 3])
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(activePt.x, padY * 0.5)
      ctx.lineTo(activePt.x, height - padY * 0.5)
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(padX, activePt.y)
      ctx.lineTo(width - padX, activePt.y)
      ctx.stroke()
      ctx.restore()

      // Soft highlight ring
      ctx.save()
      ctx.beginPath()
      ctx.arc(activePt.x, activePt.y, 8, 0, Math.PI * 2)
      ctx.fillStyle = activePt.pnl >= 0 ? 'rgba(0, 231, 1, 0.2)' : 'rgba(237, 65, 99, 0.22)'
      ctx.fill()
      ctx.restore()
    }

    ctx.save()
    ctx.beginPath()
    ctx.arc(activePt.x, activePt.y, 4, 0, Math.PI * 2)
    ctx.fillStyle = activeColor
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#0f212e'
    ctx.stroke()
    ctx.restore()
  }
}

export function LiveStatsModal({ open, onClose }: LiveStatsModalProps) {
  const sessionPnlPoints = walletStore((s) => s.sessionPnlPoints)
  const sessionStaked = walletStore((s) => s.sessionStaked)
  const sessionProfit = walletStore((s) => s.sessionProfit)
  const sessionWins = walletStore((s) => s.sessionWins)
  const sessionLosses = walletStore((s) => s.sessionLosses)
  const resetSessionStats = walletStore((s) => s.resetSessionStats)

  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
    return window.matchMedia(DESKTOP_MEDIA_QUERY).matches
  })
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [canvasWidth, setCanvasWidth] = useState(DEFAULT_CANVAS_WIDTH)

  const modalRef = useRef<HTMLDivElement>(null)
  const canvasWrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null)

  // Track responsive mobile-dock (< 768px) vs desktop-floating (>= 768px)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mql = window.matchMedia(DESKTOP_MEDIA_QUERY)
    const onChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches)
      setOffset({ x: 0, y: 0 })
      setDragging(false)
    }
    setIsDesktop(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  // Responsive canvas measurement (zero horizontal overflow)
  useEffect(() => {
    if (!open) return undefined
    const wrap = canvasWrapRef.current
    if (!wrap) return undefined

    const updateWidth = () => {
      const next = Math.max(180, Math.floor(wrap.clientWidth))
      if (next > 0) setCanvasWidth(next)
    }
    updateWidth()

    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(updateWidth)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [open, isDesktop])

  // Smooth desktop drag with strict viewport clamping
  useEffect(() => {
    if (!dragging || !isDesktop) return undefined
    const onPointerMove = (event: PointerEvent) => {
      const start = dragStartRef.current
      if (!start) return
      const dx = event.clientX - start.px
      const dy = event.clientY - start.py
      const modalW = modalRef.current?.offsetWidth ?? 348
      const modalH = modalRef.current?.offsetHeight ?? 360
      const minX = -Math.max(0, window.innerWidth - modalW - 28)
      const maxX = 12
      const minY = -Math.max(0, window.innerHeight - modalH - 80)
      const maxY = 48
      setOffset({
        x: Math.max(minX, Math.min(maxX, start.ox + dx)),
        y: Math.max(minY, Math.min(maxY, start.oy + dy)),
      })
    }
    const onPointerUp = () => {
      setDragging(false)
      dragStartRef.current = null
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [dragging, isDesktop])

  const geometry = useMemo(
    () => computeLiveStatsCurve(sessionPnlPoints, canvasWidth, DEFAULT_CANVAS_HEIGHT),
    [sessionPnlPoints, canvasWidth],
  )

  const winRatePct = useMemo(
    () => computeWinRatePct(sessionWins, sessionLosses),
    [sessionWins, sessionLosses],
  )

  const streak = useMemo(
    () => computeSessionStreak(sessionPnlPoints),
    [sessionPnlPoints],
  )

  // Paint high-DPI HTML5 Canvas curve
  useEffect(() => {
    if (!open || !canvasRef.current) return
    drawProfitCurveCanvas(canvasRef.current, geometry, hoverIndex)
  }, [open, geometry, hoverIndex])

  const handleCanvasPointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      if (rect.width <= 0) return
      const localX = ((event.clientX - rect.left) / rect.width) * geometry.width
      setHoverIndex(findNearestCurveIndex(geometry, localX))
    },
    [geometry],
  )

  const handleCanvasPointerLeave = useCallback(() => {
    setHoverIndex(null)
  }, [])

  if (!open) return null

  const profitPositive = sessionProfit >= 0
  const totalRounds = sessionWins + sessionLosses
  const inspectedPoint =
    hoverIndex !== null && geometry.points[hoverIndex]
      ? geometry.points[hoverIndex]
      : geometry.points[geometry.points.length - 1]

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-label="Live Session Stats"
      data-testid="live-stats-hud"
      style={
        isDesktop
          ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
          : undefined
      }
      className={
        isDesktop
          ? 'fixed bottom-16 right-5 z-[65] w-[348px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/98 shadow-[0_24px_60px_rgba(0,0,0,0.68)] backdrop-blur-md'
          : 'fixed inset-x-2 bottom-2 z-[65] max-h-[82vh] max-w-[calc(100vw-16px)] overflow-y-auto overflow-x-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/98 shadow-[0_-12px_40px_rgba(0,0,0,0.72)] backdrop-blur-md'
      }
    >
      {/* Mobile Bottom-Dock Handle Pill */}
      {!isDesktop && (
        <div className="flex justify-center pt-2">
          <span className="h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
        </div>
      )}

      {/* Draggable Desktop Header / Mobile Dock Header */}
      <div
        onPointerDown={(event) => {
          if (!isDesktop) return
          if ((event.target as HTMLElement).closest('button')) return
          dragStartRef.current = {
            px: event.clientX,
            py: event.clientY,
            ox: offset.x,
            oy: offset.y,
          }
          setDragging(true)
        }}
        className={`flex items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5 select-none ${
          isDesktop ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <BarChart3 className="h-4 w-4 shrink-0 text-[#00e701]" />
          <span className="truncate text-xs font-black tracking-wide text-[var(--text-primary)]">
            Live Stats
          </span>
          {/* Hot / Cold Streak Pill */}
          <span
            data-testid="live-stats-streak-pill"
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black tracking-wide ${
              streak.kind === 'hot'
                ? 'border-[#00e701]/45 bg-[#00e701]/14 text-[#00e701]'
                : streak.kind === 'cold'
                  ? 'border-[#ed4163]/45 bg-[#ed4163]/14 text-[#ff6b86]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
            }`}
          >
            {streak.kind === 'hot' ? (
              <Flame className="h-3 w-3" />
            ) : streak.kind === 'cold' ? (
              <Snowflake className="h-3 w-3" />
            ) : (
              <Activity className="h-3 w-3" />
            )}
            <span>{streak.label}</span>
          </span>
          {isDesktop && (
            <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              setHoverIndex(null)
              resetSessionStats()
            }}
            title="Reset Session"
            aria-label="Reset Session"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 text-[10px] font-extrabold text-[var(--text-secondary)] transition hover:border-[#00e701]/40 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset Session</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click')
              onClose()
            }}
            aria-label="Close live stats"
            className="grid h-7 w-7 place-items-center rounded-md text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="space-y-3 p-3.5">
        {/* Core KPI Grid: Net Profit, Wagered, Wins, Losses */}
        <div className="grid grid-cols-2 gap-2">
          <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Net Profit
            </p>
            <p
              className={`mt-0.5 truncate font-mono text-sm font-black tabular-nums ${
                profitPositive ? 'text-[#00e701]' : 'text-[#ed4163]'
              }`}
            >
              {profitPositive ? '+' : ''}
              {formatCredits(sessionProfit)}
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Wagered
            </p>
            <p className="mt-0.5 truncate font-mono text-sm font-black text-[var(--text-primary)] tabular-nums">
              {formatCredits(sessionStaked)}
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Wins
            </p>
            <p className="mt-0.5 font-mono text-sm font-black text-[#00e701] tabular-nums">
              {sessionWins}
            </p>
          </div>

          <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Losses
            </p>
            <p className="mt-0.5 font-mono text-sm font-black text-[#ed4163] tabular-nums">
              {sessionLosses}
            </p>
          </div>
        </div>

        {/* Win Rate % Bar */}
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Win Rate
            </span>
            <span className="font-mono font-black tabular-nums text-[var(--text-primary)]">
              {totalRounds > 0 ? `${winRatePct.toFixed(1)}%` : '—'}
              <span className="ml-1.5 text-[var(--text-muted)] font-semibold">
                ({sessionWins}W / {sessionLosses}L)
              </span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1b2733]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#00e701] to-emerald-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, winRatePct))}%` }}
            />
          </div>
        </div>

        {/* High-DPI Interactive HTML5 Canvas Green/Red Session Profit Curve */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
            <span className="font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Session PnL Curve
            </span>
            <span
              data-testid="live-stats-crosshair-readout"
              className={`truncate font-mono font-black tabular-nums ${
                inspectedPoint && inspectedPoint.pnl >= 0 ? 'text-[#00e701]' : 'text-[#ed4163]'
              }`}
            >
              {inspectedPoint
                ? `${inspectedPoint.index > 0 ? `R${inspectedPoint.index} · ` : 'Start · '}${inspectedPoint.pnl >= 0 ? '+' : ''}${formatCredits(inspectedPoint.pnl)}`
                : '0.00 GC'}
            </span>
          </div>

          <div ref={canvasWrapRef} className="relative w-full overflow-hidden rounded-lg bg-[#091119]">
            <canvas
              ref={canvasRef}
              data-testid="live-stats-pnl-canvas"
              aria-label="Interactive session profit curve canvas"
              onPointerMove={handleCanvasPointerMove}
              onPointerDown={handleCanvasPointerMove}
              onPointerLeave={handleCanvasPointerLeave}
              style={{ width: '100%', height: `${DEFAULT_CANVAS_HEIGHT}px` }}
              className="block touch-none select-none cursor-crosshair"
            />
          </div>

          {/* Peak & Trough Footer Strip */}
          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-[#00e701]">
              <TrendingUp className="h-3 w-3 shrink-0" />
              <span className="text-[var(--text-muted)]">Peak</span>
              <strong>+{formatCredits(Math.max(0, geometry.maxPnl))}</strong>
            </span>
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-[#ed4163]">
              <TrendingDown className="h-3 w-3 shrink-0" />
              <span className="text-[var(--text-muted)]">Trough</span>
              <strong>{formatCredits(Math.min(0, geometry.minPnl))}</strong>
            </span>
          </div>

          {sessionPnlPoints.length === 0 && (
            <p className="mt-1.5 text-center text-[10px] text-[var(--text-muted)]">
              Place a bet to plot your live green/red session profit curve.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
