import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { BarChart3, GripHorizontal, RotateCcw, X } from 'lucide-react'
import { formatCredits } from '../core/format'
import { playSound } from '../core/audio'
import { walletStore } from '../core/walletStore'

export interface LiveStatsModalProps {
  open: boolean
  onClose: () => void
}

export function LiveStatsModal({ open, onClose }: LiveStatsModalProps) {
  const sessionPnlPoints = walletStore((s) => s.sessionPnlPoints)
  const sessionStaked = walletStore((s) => s.sessionStaked)
  const sessionProfit = walletStore((s) => s.sessionProfit)
  const sessionWins = walletStore((s) => s.sessionWins)
  const sessionLosses = walletStore((s) => s.sessionLosses)
  const resetSessionStats = walletStore((s) => s.resetSessionStats)

  const clipUid = useId().replace(/:/g, '')
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null)

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (!dragging) return undefined
    const onPointerMove = (event: PointerEvent) => {
      const start = dragStartRef.current
      if (!start) return
      const dx = event.clientX - start.px
      const dy = event.clientY - start.py
      setOffset({
        x: Math.max(-720, Math.min(24, start.ox + dx)),
        y: Math.max(-520, Math.min(48, start.oy + dy)),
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
  }, [dragging])

  const chart = useMemo(() => {
    const width = 276
    const height = 104
    const padX = 8
    const padY = 12
    const series = [0, ...sessionPnlPoints.map((pt) => pt.pnl)]

    const minVal = Math.min(0, ...series)
    const maxVal = Math.max(0, ...series)
    const span = Math.max(10, maxVal - minVal)

    const coords = series.map((val, idx) => {
      const x = series.length === 1
        ? padX
        : padX + (idx / (series.length - 1)) * (width - padX * 2)
      const y = padY + ((maxVal - val) / span) * (height - padY * 2)
      return { x, y, val }
    })

    const zeroY = padY + ((maxVal - 0) / span) * (height - padY * 2)
    const linePath = coords
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ')
    const areaPath = coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
      : ''

    return {
      width,
      height,
      padX,
      zeroY,
      coords,
      linePath,
      areaPath,
      last: coords[coords.length - 1],
    }
  }, [sessionPnlPoints])

  if (!open) return null

  const profitPositive = sessionProfit >= 0

  return (
    <div
      role="dialog"
      aria-label="Live Session Stats"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      className="fixed bottom-16 right-5 z-[65] w-[308px] rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/98 shadow-[0_20px_50px_rgba(0,0,0,0.6)] backdrop-blur-md"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={(event) => {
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
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[var(--accent-primary)]" />
          <span className="text-xs font-extrabold tracking-wide text-[var(--text-primary)]">
            Live Stats
          </span>
          <GripHorizontal className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              playSound('click')
              resetSessionStats()
            }}
            title="Reset session stats"
            aria-label="Reset session stats"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 text-[10px] font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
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

      {/* 2x2 KPI Grid */}
      <div className="space-y-3 p-3.5">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Profit
            </p>
            <p
              className={`mt-0.5 truncate text-sm font-black tabular-nums ${
                profitPositive ? 'text-[#00e701]' : 'text-[#ed4163]'
              }`}
            >
              {profitPositive ? '+' : ''}
              {formatCredits(sessionProfit)}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Staked
            </p>
            <p className="mt-0.5 truncate text-sm font-black text-[var(--text-primary)] tabular-nums">
              {formatCredits(sessionStaked)}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Wins
            </p>
            <p className="mt-0.5 text-sm font-black text-[#00e701] tabular-nums">
              {sessionWins}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Losses
            </p>
            <p className="mt-0.5 text-sm font-black text-[#ed4163] tabular-nums">
              {sessionLosses}
            </p>
          </div>
        </div>

        {/* Live Session PnL Sparkline (Emerald above 0, Crimson below 0) */}
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5">
          <div className="mb-1 flex items-center justify-between text-[10px]">
            <span className="font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Session PnL
            </span>
            <span className="font-semibold text-[var(--text-muted)] tabular-nums">
              {sessionPnlPoints.length} {sessionPnlPoints.length === 1 ? 'round' : 'rounds'}
            </span>
          </div>

          <svg
            viewBox={`0 0 ${chart.width} ${chart.height}`}
            className="h-[104px] w-full overflow-visible select-none"
            aria-label="Session practice profit and loss sparkline"
          >
            <defs>
              <clipPath id={`${clipUid}-above`}>
                <rect x="0" y="0" width={chart.width} height={Math.max(0, chart.zeroY)} />
              </clipPath>
              <clipPath id={`${clipUid}-below`}>
                <rect
                  x="0"
                  y={chart.zeroY}
                  width={chart.width}
                  height={Math.max(0, chart.height - chart.zeroY)}
                />
              </clipPath>
              <linearGradient id={`${clipUid}-grad-pos`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00e701" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#00e701" stopOpacity="0.03" />
              </linearGradient>
              <linearGradient id={`${clipUid}-grad-neg`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ed4163" stopOpacity="0.04" />
                <stop offset="100%" stopColor="#ed4163" stopOpacity="0.36" />
              </linearGradient>
            </defs>

            {/* Dashed 0 baseline */}
            <line
              x1={chart.padX}
              y1={chart.zeroY}
              x2={chart.width - chart.padX}
              y2={chart.zeroY}
              stroke="var(--border)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />

            {chart.areaPath && (
              <>
                <path
                  d={chart.areaPath}
                  fill={`url(#${clipUid}-grad-pos)`}
                  clipPath={`url(#${clipUid}-above)`}
                />
                <path
                  d={chart.areaPath}
                  fill={`url(#${clipUid}-grad-neg)`}
                  clipPath={`url(#${clipUid}-below)`}
                />
              </>
            )}

            {chart.coords.length > 1 && (
              <>
                <path
                  d={chart.linePath}
                  fill="none"
                  stroke="#00e701"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  clipPath={`url(#${clipUid}-above)`}
                />
                <path
                  d={chart.linePath}
                  fill="none"
                  stroke="#ed4163"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  clipPath={`url(#${clipUid}-below)`}
                />
              </>
            )}

            {chart.last && (
              <circle
                cx={chart.last.x}
                cy={chart.last.y}
                r="3.5"
                fill={chart.last.val >= 0 ? '#00e701' : '#ed4163'}
                stroke="#0f212e"
                strokeWidth="2"
              />
            )}
          </svg>

          {sessionPnlPoints.length === 0 && (
            <p className="mt-1 text-center text-[10px] text-[var(--text-muted)]">
              Place a practice stake to plot live session PnL.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
