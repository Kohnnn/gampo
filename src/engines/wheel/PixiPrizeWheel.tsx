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
    const angle = start + (end - start) * index / 8
    points.push(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer)
  }
  for (let index = 8; index >= 0; index -= 1) {
    const angle = start + (end - start) * index / 8
    points.push(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
  }
  return points
}

export const PixiPrizeWheel = forwardRef<PixiPrizeWheelHandle, PixiPrizeWheelProps>(function PixiPrizeWheel({ segments, selectedIndex, spinning = false, onComplete, onSpinStart, size = 420, className, style, children }, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const spinRef = useRef<{ start: number; from: number; to: number; index: number } | null>(null)
  const visualRef = useRef<{ root: Container; wheel: Container; flapper: Graphics; radius: number; rotation: number } | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  completeRef.current = onComplete
  startRef.current = onSpinStart

  const beginSpin = (requested?: number) => {
    const visual = visualRef.current
    if (!visual || segments.length === 0) return
    const index = Math.min(segments.length - 1, Math.max(0, requested ?? selectedIndex ?? nextInt('prize-wheel:target', segments.length)))
    const slice = TAU / segments.length
    const target = -Math.PI / 2 - (index + 0.5) * slice
    const current = visual.rotation
    const delta = 5 * TAU + ((target - current) % TAU + TAU) % TAU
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
      visual.flapper.rotation = -0.12
      visual.rotation = 0
    },
  }), [segments, selectedIndex])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    const app = new Application()
    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        await app.init({ preference: 'webgl', failIfMajorPerformanceCaveat: false, antialias: true, autoDensity: true, resolution: dpr, backgroundAlpha: 0, resizeTo: host })
        if (disposed) return
        host.appendChild(app.canvas)
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'
        const bounds = host.getBoundingClientRect()
        const diameter = Math.max(200, Math.min(bounds.width || Number(size) || 420, bounds.height || Number(size) || 420))
        const radius = diameter * 0.42
        const center = radius + 18
        const root = new Container()
        root.position.set(diameter / 2 - center, diameter / 2 - center)
        const wheel = new Container()
        root.addChild(wheel)
        wheel.position.set(center, center)
        wheel.pivot.set(center, center)
        const base = new Graphics().circle(center, center, radius + 12).fill(0x20150f).stroke({ color: 0xf0bf61, width: 5, alpha: 0.9 }).circle(center, center, radius + 2).fill(0x50301d)
        wheel.addChild(base)
        const slice = TAU / Math.max(1, segments.length)
        segments.forEach((segment, index) => {
          const start = index * slice - Math.PI / 2
          const piece = new Graphics().poly(polygon(center, center, radius * 0.2, radius, start, start + slice - 0.012)).fill(asColor(segment.color, PALETTE[index % PALETTE.length])).stroke({ color: 0xf7d881, width: 1.5, alpha: 0.75 })
          wheel.addChild(piece)
          const label = new Text({ text: segment.label, style: new TextStyle({ fontFamily: 'Georgia, serif', fontSize: Math.max(12, radius * 0.085), fill: 0xfff2c5, fontWeight: '700' }) })
          label.anchor.set(0.5)
          const angle = start + slice / 2
          label.position.set(center + Math.cos(angle) * radius * 0.68, center + Math.sin(angle) * radius * 0.68)
          label.rotation = angle + Math.PI / 2
          wheel.addChild(label)
          const spoke = new Graphics().moveTo(center, center).lineTo(center + Math.cos(start) * radius, center + Math.sin(start) * radius).stroke({ color: 0xe5b857, width: 2, alpha: 0.7 })
          wheel.addChild(spoke)
        })
        const bulbs = new Graphics()
        for (let index = 0; index < 24; index += 1) {
          const angle = index * TAU / 24
          bulbs.circle(center + Math.cos(angle) * (radius + 8), center + Math.sin(angle) * (radius + 8), 3.2).fill(index % 2 === 0 ? 0xffdb71 : 0x9b6423)
        }
        root.addChild(bulbs)
        const flapper = new Graphics().moveTo(center - 12, 5).lineTo(center, 31).lineTo(center + 12, 5).closePath().fill(0xd39a3f).stroke({ color: 0xffecab, width: 2 })
        flapper.pivot.set(center, 8)
        root.addChild(flapper)
        app.stage.addChild(root)
        visualRef.current = { root, wheel, flapper, radius, rotation: 0 }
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
            visual.flapper.rotation = Math.sin(rotation * segments.length * 0.55) * 0.22 * (1 - progress * 0.5)
            if (progress >= 1) {
              spinRef.current = null
              visual.flapper.rotation = -0.12
              completeRef.current?.(segments[spin.index], spin.index)
            }
          } else {
            visual.wheel.rotation += ticker.deltaMS * 0.00002
          }
        }
        app.ticker.add(tick)
        if (spinning) beginSpin(selectedIndex)
      } catch { host.dataset.pixiFallback = 'true' }
    }
    void setup()
    return () => { disposed = true; spinRef.current = null; visualRef.current = null; try { app.destroy(true) } catch { /* optional renderer cleanup */ } }
  }, [size, segments])

  useEffect(() => { if (spinning) beginSpin(selectedIndex) }, [spinning, selectedIndex])
  const containerStyle: CSSProperties = { position: 'relative', width: typeof size === 'number' ? `${size}px` : size, height: typeof size === 'number' ? `${size}px` : size, minWidth: 200, minHeight: 200, overflow: 'hidden', borderRadius: '50%', background: 'radial-gradient(circle,#4d2d1e,#160e0b)', ...style }
  return <div ref={hostRef} className={className} style={containerStyle} aria-label="Prize wheel"><div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div></div>
})


PixiPrizeWheel.displayName = 'PixiPrizeWheel'
