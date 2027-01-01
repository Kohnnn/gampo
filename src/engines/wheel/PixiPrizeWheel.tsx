import { useEffect, useImperativeHandle, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { nextInt } from '../../core/rng'

export interface PrizeWheelSegment {
  label: string
  color?: number | string
  value?: number | string
}

export interface PixiPrizeWheelHandle {
  spin: (segmentIndex?: number) => void
  reset: () => void
}

export interface PixiPrizeWheelProps {
  segments: readonly PrizeWheelSegment[]
  selectedIndex?: number
  spinning?: boolean
  onComplete?: (segment: PrizeWheelSegment, index: number) => void
  onSpinStart?: () => void
  size?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const PALETTE = [0x10a77d, 0xd89a37, 0x922e4a, 0x256d9b, 0x683f95, 0xb45b31]
const TAU = Math.PI * 2

function asColor(color: PrizeWheelSegment['color'], fallback: number): number {
  if (typeof color === 'number') return color
  if (typeof color === 'string') {
    const normalized = color.trim().replace('#', '')
    const value = Number.parseInt(normalized, 16)
    if (Number.isFinite(value)) return value
  }
  return fallback
}

function polygon(cx: number, cy: number, inner: number, outer: number, start: number, end: number): number[] {
  const points: number[] = []
  for (let index = 0; index <= 8; index += 1) {
    const angle = start + ((end - start) * index) / 8
    points.push(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer)
  }
  for (let index = 8; index >= 0; index -= 1) {
    const angle = start + ((end - start) * index) / 8
    points.push(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
  }
  return points
}

type PrizeWheelVisual = {
  root: Container
  wheel: Container
  flapper: Graphics
  radius: number
  rotation: number
  settled: boolean
}

export const PixiPrizeWheel = forwardRef<PixiPrizeWheelHandle, PixiPrizeWheelProps>(function PixiPrizeWheel({
  segments,
  selectedIndex,
  spinning = false,
  onComplete,
  onSpinStart,
  size = 380,
  className,
  style,
  children,
}, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const spinRef = useRef<{ start: number; from: number; to: number; index: number } | null>(null)
  const visualRef = useRef<PrizeWheelVisual | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  completeRef.current = onComplete
  startRef.current = onSpinStart

  const beginSpin = (requested?: number) => {
    const visual = visualRef.current
    if (!visual || segments.length === 0) return
    const index = Math.min(segments.length - 1, Math.max(0, requested ?? selectedIndex ?? nextInt('prize-wheel:target', segments.length)))
    const slice = TAU / segments.length
    const target = -(index + 0.5) * slice
    const current = visual.rotation
    const delta = 5 * TAU + ((target - current) % TAU + TAU) % TAU
    visual.settled = false
    spinRef.current = { start: performance.now(), from: current, to: current + delta, index }
    startRef.current?.()
  }

  useImperativeHandle(ref, () => ({
    spin: beginSpin,
    reset: () => {
      spinRef.current = null
      const visual = visualRef.current
      if (!visual) return
      visual.wheel.rotation = 0
      visual.flapper.rotation = 0
      visual.rotation = 0
      visual.settled = false
    },
  }), [segments, selectedIndex])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let initialized = false
    let observer: ResizeObserver | null = null
    let tickFn: ((ticker: Ticker) => void) | null = null
    let canvasEl: HTMLCanvasElement | null = null
    const app = new Application()

    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        const initBounds = host.getBoundingClientRect()
        const fallbackSize = typeof size === 'number' ? size : 380
        const initWidth = Math.max(200, Math.round(initBounds.width || fallbackSize))
        const initHeight = Math.max(200, Math.round(initBounds.height || fallbackSize))
        await app.init({
          preference: 'webgl',
          failIfMajorPerformanceCaveat: false,
          antialias: true,
          autoDensity: true,
          resolution: dpr,
          backgroundAlpha: 0,
          width: initWidth,
          height: initHeight,
        })
        initialized = true
        if (disposed) {
          try { app.destroy(true) } catch { /* optional renderer cleanup */ }
          return
        }
        canvasEl = app.canvas
        host.appendChild(app.canvas)
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'

        const root = new Container()
        app.stage.addChild(root)

        const layout = (isResizeEvent = false) => {
          if (disposed || !app.renderer) return
          const bounds = host.getBoundingClientRect()
          if (isResizeEvent && visualRef.current && (bounds.width <= 0 || bounds.height <= 0)) {
            return
          }
          const viewWidth = Math.max(200, Math.round(bounds.width || fallbackSize))
          const viewHeight = Math.max(200, Math.round(bounds.height || fallbackSize))
          app.renderer.resize(viewWidth, viewHeight)
          const diameter = Math.min(viewWidth, viewHeight)
          const radius = diameter * 0.42
          const center = radius + 18
          const prev = visualRef.current
          const rotation = prev?.rotation ?? 0
          const settled = prev?.settled ?? false

          root.removeChildren().forEach((child) => child.destroy({ children: true }))
          root.position.set(viewWidth / 2 - center, viewHeight / 2 - center)

          const wheel = new Container()
          wheel.position.set(center, center)
          wheel.pivot.set(center, center)
          wheel.rotation = rotation
          root.addChild(wheel)

          const base = new Graphics()
            .circle(center, center, radius + 12)
            .fill(0x20150f)
            .stroke({ color: 0xf0bf61, width: 5, alpha: 0.92 })
            .circle(center, center, radius + 2)
            .fill(0x50301d)
          wheel.addChild(base)

          const slice = TAU / Math.max(1, segments.length)
          const labelSize = segments.length > 30 ? Math.max(8, radius * 0.055) : Math.max(11, radius * 0.08)
          segments.forEach((segment, index) => {
            const start = index * slice - Math.PI / 2
            const piece = new Graphics()
              .poly(polygon(center, center, radius * 0.2, radius, start, start + slice - 0.012))
              .fill(asColor(segment.color, PALETTE[index % PALETTE.length]))
              .stroke({ color: 0xf7d881, width: 1.4, alpha: 0.75 })
            wheel.addChild(piece)

            const label = new Text({
              text: segment.label,
              style: new TextStyle({
                fontFamily: 'Georgia, serif',
                fontSize: labelSize,
                fill: 0xfff2c5,
                fontWeight: '700',
              }),
            })
            label.anchor.set(0.5)
            const angle = start + slice / 2
            label.position.set(center + Math.cos(angle) * radius * 0.7, center + Math.sin(angle) * radius * 0.7)
            label.rotation = angle + Math.PI / 2
            wheel.addChild(label)

            const spoke = new Graphics()
              .moveTo(center, center)
              .lineTo(center + Math.cos(start) * radius, center + Math.sin(start) * radius)
              .stroke({ color: 0xe5b857, width: 1.6, alpha: 0.7 })
            wheel.addChild(spoke)
          })

          const hub = new Graphics()
            .circle(center, center, radius * 0.21)
            .fill(0x1f140e)
            .stroke({ color: 0xf0bf61, width: 3, alpha: 0.92 })
            .circle(center, center, radius * 0.11)
            .fill(0xcf9438)
          wheel.addChild(hub)

          const bulbs = new Graphics()
          for (let index = 0; index < 24; index += 1) {
            const angle = (index * TAU) / 24
            bulbs
              .circle(center + Math.cos(angle) * (radius + 8), center + Math.sin(angle) * (radius + 8), 3.2)
              .fill(index % 2 === 0 ? 0xffdb71 : 0x9b6423)
          }
          root.addChild(bulbs)

          const flapper = new Graphics()
            .moveTo(-11, -6)
            .lineTo(0, 22)
            .lineTo(11, -6)
            .closePath()
            .fill(0xe6ac3c)
            .stroke({ color: 0xffecab, width: 2 })
            .circle(0, 0, 3.2)
            .fill(0xfff4c8)
          flapper.position.set(center, 12)
          root.addChild(flapper)

          visualRef.current = { root, wheel, flapper, radius, rotation, settled }
        }

        layout(false)
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => layout(true))
          observer.observe(host)
        }

        const tick = (ticker: Ticker) => {
          const visual = visualRef.current
          if (!visual) return
          const spin = spinRef.current
          if (spin) {
            const progress = Math.min(1, (performance.now() - spin.start) / 2900)
            const eased = 1 - Math.pow(1 - progress, 3)
            const rotation = spin.from + (spin.to - spin.from) * eased
            visual.wheel.rotation = rotation
            visual.rotation = rotation
            visual.flapper.rotation = Math.sin(rotation * segments.length * 0.55) * 0.24 * (1 - progress * 0.5)
            if (progress >= 1) {
              spinRef.current = null
              visual.settled = true
              visual.flapper.rotation = 0
              completeRef.current?.(segments[spin.index], spin.index)
            }
          } else if (!visual.settled) {
            visual.wheel.rotation += ticker.deltaMS * 0.000025
            visual.rotation = visual.wheel.rotation
          }
        }
        tickFn = tick
        app.ticker.add(tick)
        if (spinning) beginSpin(selectedIndex)
      } catch {
        host.dataset.pixiFallback = 'true'
      }
    }
    void setup()
    return () => {
      disposed = true
      observer?.disconnect()
      observer = null
      spinRef.current = null
      visualRef.current = null
      if (initialized && tickFn) {
        try { app.ticker.remove(tickFn) } catch { /* ticker already stopped */ }
      }
      tickFn = null
      if (initialized) {
        try { app.destroy(true) } catch { /* optional renderer cleanup */ }
      }
      try { canvasEl?.remove() } catch { /* already detached */ }
      canvasEl = null
    }
  }, [size, segments])

  useEffect(() => {
    if (spinning) beginSpin(selectedIndex)
  }, [spinning, selectedIndex])

  const containerStyle: CSSProperties = {
    position: 'relative',
    width: '100%',
    maxWidth: typeof size === 'number' ? size : size,
    aspectRatio: '1 / 1',
    margin: '0 auto',
    minWidth: 200,
    minHeight: 200,
    overflow: 'hidden',
    borderRadius: '50%',
    background: 'radial-gradient(circle,#4d2d1e,#160e0b)',
    ...style,
  }
  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="Prize wheel">
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div>
    </div>
  )
})

PixiPrizeWheel.displayName = 'PixiPrizeWheel'
