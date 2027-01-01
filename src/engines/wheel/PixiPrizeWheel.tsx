import { useEffect, useImperativeHandle, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'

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
  turbo?: boolean
  centerLabel?: string
  onComplete?: (segment: PrizeWheelSegment, index: number) => void
  onSpinStart?: () => void
  size?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const PALETTE = [0x475569, 0x00e701, 0x1475e1, 0xffce00, 0xa855f7, 0xf97316, 0xed4163]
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

function arcSlice(cx: number, cy: number, inner: number, outer: number, start: number, end: number): number[] {
  const steps = Math.max(4, Math.ceil(((end - start) / TAU) * 64))
  const points: number[] = []
  for (let i = 0; i <= steps; i += 1) {
    const angle = start + ((end - start) * i) / steps
    points.push(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer)
  }
  for (let i = steps; i >= 0; i -= 1) {
    const angle = start + ((end - start) * i) / steps
    points.push(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
  }
  return points
}

type PrizeWheelVisual = {
  root: Container
  wheel: Container
  flapper: Graphics
  hubValueText: Text
  hubRing: Graphics
  center: number
  radius: number
  rotation: number
  settled: boolean
  flapperAngle: number
  flapperVel: number
  lastPinIndex: number
}

export const PixiPrizeWheel = forwardRef<PixiPrizeWheelHandle, PixiPrizeWheelProps>(function PixiPrizeWheel(
  {
    segments,
    selectedIndex,
    spinning = false,
    turbo = false,
    centerLabel,
    onComplete,
    onSpinStart,
    size = 390,
    className,
    style,
    children,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const spinRef = useRef<{ start: number; duration: number; from: number; to: number; index: number } | null>(null)
  const visualRef = useRef<PrizeWheelVisual | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  const turboRef = useRef(turbo)
  const centerLabelRef = useRef(centerLabel)
  completeRef.current = onComplete
  startRef.current = onSpinStart
  turboRef.current = turbo
  centerLabelRef.current = centerLabel

  const beginSpin = (requested?: number) => {
    const visual = visualRef.current
    if (!visual || segments.length === 0) return
    const index = Math.min(
      segments.length - 1,
      Math.max(0, requested ?? selectedIndex ?? nextInt('prize-wheel:target', segments.length)),
    )
    const slice = TAU / segments.length
    const target = -(index + 0.5) * slice
    const current = visual.rotation
    const delta = (turboRef.current ? 3 : 6) * TAU + (((target - current) % TAU) + TAU) % TAU
    visual.settled = false
    visual.hubValueText.text = '...'
    visual.hubValueText.style.fill = 0xb1bad3
    spinRef.current = {
      start: performance.now(),
      duration: turboRef.current ? 680 : 3200,
      from: current,
      to: current + delta,
      index,
    }
    startRef.current?.()
  }

  useImperativeHandle(
    ref,
    () => ({
      spin: beginSpin,
      reset: () => {
        spinRef.current = null
        const visual = visualRef.current
        if (!visual) return
        visual.wheel.rotation = 0
        visual.flapper.rotation = 0
        visual.flapperAngle = 0
        visual.flapperVel = 0
        visual.rotation = 0
        visual.settled = false
      },
    }),
    [segments, selectedIndex],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let observer: ResizeObserver | null = null
    const app = new Application()

    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        await app.init({
          preference: 'webgl',
          failIfMajorPerformanceCaveat: false,
          antialias: true,
          autoDensity: true,
          resolution: dpr,
          backgroundAlpha: 0,
          resizeTo: host,
        })
        if (disposed) return
        host.appendChild(app.canvas)
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'

        const root = new Container()
        app.stage.addChild(root)

        const layout = () => {
          if (disposed) return
          const bounds = host.getBoundingClientRect()
          const viewWidth = Math.max(220, bounds.width || (typeof size === 'number' ? size : 390))
          const viewHeight = Math.max(220, bounds.height || (typeof size === 'number' ? size : 390))
          const diameter = Math.min(viewWidth, viewHeight)
          const radius = diameter * 0.42
          const center = radius + 20
          const prev = visualRef.current
          const rotation = prev?.rotation ?? 0
          const settled = prev?.settled ?? false

          root.removeChildren().forEach((child) => child.destroy({ children: true }))
          root.position.set(viewWidth / 2 - center, viewHeight / 2 - center)

          // Outer dark-slate metallic housing
          const housing = new Graphics()
            .circle(center, center, radius + 16)
            .fill({ color: 0x0b1620 })
            .stroke({ color: 0x2f4553, width: 4 })
            .circle(center, center, radius + 11)
            .stroke({ color: 0x1a2c38, width: 2 })
          root.addChild(housing)

          const wheel = new Container()
          wheel.position.set(center, center)
          wheel.pivot.set(center, center)
          wheel.rotation = rotation
          root.addChild(wheel)

          // Sharp matte dark-slate wheel disc
          const disc = new Graphics()
            .circle(center, center, radius + 2)
            .fill({ color: 0x152531 })
            .stroke({ color: 0x2f4553, width: 2 })
          wheel.addChild(disc)

          const slice = TAU / Math.max(1, segments.length)
          const showSegmentLabels = segments.length <= 30
          const labelSize = segments.length > 20 ? Math.max(8, radius * 0.06) : Math.max(11, radius * 0.08)

          segments.forEach((segment, index) => {
            const start = index * slice - Math.PI / 2
            const end = start + slice
            const segColor = asColor(segment.color, PALETTE[index % PALETTE.length])

            // Matte inner dark-slate wedge
            const innerWedge = new Graphics()
              .poly(arcSlice(center, center, radius * 0.34, radius * 0.86, start, end))
              .fill({ color: index % 2 === 0 ? 0x1a2c38 : 0x203543 })
              .stroke({ color: 0x0d1922, width: 1.2, alpha: 0.9 })
            wheel.addChild(innerWedge)

            // Vibrant Stake outer color band
            const band = new Graphics()
              .poly(arcSlice(center, center, radius * 0.84, radius, start + 0.004, end - 0.004))
              .fill({ color: segColor })
            wheel.addChild(band)

            if (showSegmentLabels) {
              const label = new Text({
                text: segment.label,
                style: new TextStyle({
                  fontFamily: 'Inter, system-ui, sans-serif',
                  fontSize: labelSize,
                  fill: Number(segment.value) > 0 ? 0xf8fafc : 0x7a8ca3,
                  fontWeight: '800',
                }),
              })
              label.anchor.set(0.5)
              const mid = start + slice / 2
              label.position.set(center + Math.cos(mid) * radius * 0.65, center + Math.sin(mid) * radius * 0.65)
              label.rotation = mid + Math.PI / 2
              wheel.addChild(label)
            }

            // Metallic rim segment pin (interacts with top flapper)
            const pin = new Graphics()
              .circle(center + Math.cos(start) * (radius + 3), center + Math.sin(start) * (radius + 3), segments.length >= 40 ? 2.1 : 2.9)
              .fill({ color: 0xe2e8f0 })
              .stroke({ color: 0x0f172a, width: 0.8 })
            wheel.addChild(pin)
          })

          // Sleek metallic center hub (stationary on top of wheel)
          const hubRing = new Graphics()
            .circle(center, center, radius * 0.34)
            .fill({ color: 0x0f212e })
            .stroke({ color: 0x2f4553, width: 4 })
            .circle(center, center, radius * 0.28)
            .stroke({ color: 0x475569, width: 1.5, alpha: 0.7 })
          root.addChild(hubRing)

          const hubValueText = new Text({
            text: centerLabelRef.current ?? (prev?.hubValueText.text || '0.00×'),
            style: new TextStyle({
              fontFamily: 'Inter, system-ui, sans-serif',
              fontSize: Math.max(18, Math.round(radius * 0.165)),
              fill: 0xffffff,
              fontWeight: '900',
            }),
          })
          hubValueText.anchor.set(0.5)
          hubValueText.position.set(center, center)
          root.addChild(hubValueText)

          // Physically flexing top flapper pointer
          const flapper = new Graphics()
            .moveTo(-11, -6)
            .lineTo(11, -6)
            .lineTo(4, 24)
            .lineTo(0, 30)
            .lineTo(-4, 24)
            .closePath()
            .fill({ color: 0xed4163 })
            .stroke({ color: 0xffffff, width: 2 })
            .circle(0, 0, 4.5)
            .fill({ color: 0xf8fafc })
          flapper.position.set(center, 11)
          root.addChild(flapper)

          visualRef.current = {
            root,
            wheel,
            flapper,
            hubValueText,
            hubRing,
            center,
            radius,
            rotation,
            settled,
            flapperAngle: 0,
            flapperVel: 0,
            lastPinIndex: Math.floor((rotation / TAU) * segments.length),
          }
        }

        layout()
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(layout)
          observer.observe(host)
        }

        const tick = (ticker: Ticker) => {
          const visual = visualRef.current
          if (!visual) return
          const dt = Math.min(0.05, ticker.deltaMS / 1000)
          const spin = spinRef.current

          if (spin) {
            const progress = Math.min(1, (performance.now() - spin.start) / spin.duration)
            const eased = 1 - Math.pow(1 - progress, 3.6)
            const rotation = spin.from + (spin.to - spin.from) * eased
            visual.wheel.rotation = rotation
            visual.rotation = rotation

            // Detect pin crossing under top flapper -> spring impulse + crisp tick SFX
            const pinIdx = Math.floor((rotation / TAU) * segments.length)
            if (pinIdx !== visual.lastPinIndex) {
              visual.lastPinIndex = pinIdx
              const speedFactor = Math.max(0.25, 1 - progress * 0.65)
              visual.flapperVel = -10.5 * speedFactor
              playSound('tick')
            }

            // Spring-damper flapper physics
            const stiffness = 175
            const damping = 14
            const accel = -stiffness * visual.flapperAngle - damping * visual.flapperVel
            visual.flapperVel += accel * dt
            visual.flapperAngle = Math.max(-0.55, Math.min(0.25, visual.flapperAngle + visual.flapperVel * dt))
            visual.flapper.rotation = visual.flapperAngle

            if (progress >= 1) {
              const landedSegment = segments[spin.index]
              const landedIndex = spin.index
              spinRef.current = null
              visual.settled = true
              visual.flapperAngle = 0
              visual.flapperVel = 0
              visual.flapper.rotation = 0
              const mult = Number(landedSegment?.value ?? 0)
              visual.hubValueText.text = `${mult.toFixed(2)}×`
              visual.hubValueText.style.fill = mult > 0 ? 0x00e701 : 0xed4163
              completeRef.current?.(landedSegment, landedIndex)
            }
          } else {
            // Settle flapper smoothly to vertical rest
            visual.flapperAngle *= 0.85
            visual.flapper.rotation = visual.flapperAngle
            if (!visual.settled) {
              visual.wheel.rotation += ticker.deltaMS * 0.000022
              visual.rotation = visual.wheel.rotation
            }
          }
        }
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
      try {
        app.destroy(true)
      } catch {
        /* optional renderer cleanup */
      }
    }
  }, [size, segments])

  useEffect(() => {
    if (spinning) beginSpin(selectedIndex)
  }, [spinning, selectedIndex])

  useEffect(() => {
    if (visualRef.current && centerLabel !== undefined) {
      visualRef.current.hubValueText.text = centerLabel
    }
  }, [centerLabel])

  const containerStyle: CSSProperties = {
    position: 'relative',
    width: '100%',
    maxWidth: typeof size === 'number' ? size : size,
    aspectRatio: '1 / 1',
    margin: '0 auto',
    minWidth: 220,
    minHeight: 220,
    overflow: 'hidden',
    borderRadius: '50%',
    background: 'radial-gradient(circle,#152531,#09121a)',
    ...style,
  }
  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="Stake prize wheel">
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div>
    </div>
  )
})

PixiPrizeWheel.displayName = 'PixiPrizeWheel'
