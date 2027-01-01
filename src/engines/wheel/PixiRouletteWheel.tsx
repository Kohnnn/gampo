import { useEffect, useImperativeHandle, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { nextInt } from '../../core/rng'

export const EUROPEAN_ROULETTE_NUMBERS = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23,
  10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const

export type RouletteNumber = (typeof EUROPEAN_ROULETTE_NUMBERS)[number]

export interface PixiRouletteWheelHandle {
  spin: (target?: RouletteNumber) => void
  reset: () => void
}

export interface PixiRouletteWheelProps {
  target?: RouletteNumber
  spinning?: boolean
  onComplete?: (number: RouletteNumber) => void
  onSpinStart?: () => void
  size?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const TAU = Math.PI * 2

function pocketColor(number: number): number {
  if (number === 0) return 0x157246
  return RED_NUMBERS.has(number) ? 0x9c2734 : 0x1c2029
}

function polar(cx: number, cy: number, radius: number, angle: number): [number, number] {
  return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]
}

function wedgePoints(cx: number, cy: number, inner: number, outer: number, start: number, end: number): number[] {
  const points: number[] = []
  const samples = 6
  for (let index = 0; index <= samples; index += 1) {
    const angle = start + (end - start) * (index / samples)
    points.push(...polar(cx, cy, outer, angle))
  }
  for (let index = samples; index >= 0; index -= 1) {
    const angle = start + (end - start) * (index / samples)
    points.push(...polar(cx, cy, inner, angle))
  }
  return points
}

function drawWheel(
  root: Container,
  radius: number,
  rotation: number,
  highlight: RouletteNumber | null,
  ballAngle: number,
  sparks: number,
): {
  wheel: Container
  ball: Graphics
  beam: Graphics
  sparkLayer: Graphics
  turret: Graphics
  center: number
} {
  root.removeChildren().forEach((child) => child.destroy({ children: true }))
  const center = radius + 16
  const wheel = new Container()
  wheel.pivot.set(center, center)
  wheel.position.set(center, center)
  wheel.rotation = rotation
  root.addChild(wheel)

  const bowl = new Graphics()
    .circle(center, center, radius + 14)
    .fill({ color: 0x301912, alpha: 1 })
    .stroke({ color: 0x9e6a2e, width: 7, alpha: 0.95 })
    .circle(center, center, radius + 4)
    .fill({ color: 0x55251b, alpha: 1 })
    .stroke({ color: 0xc7964a, width: 2, alpha: 0.85 })
  wheel.addChild(bowl)

  const pocketOuter = radius - 5
  const pocketInner = Math.max(radius * 0.64, radius - 46)
  const slice = TAU / EUROPEAN_ROULETTE_NUMBERS.length
  EUROPEAN_ROULETTE_NUMBERS.forEach((number, index) => {
    const start = index * slice - Math.PI / 2
    const end = start + slice - 0.008
    const pocket = new Graphics()
      .poly(wedgePoints(center, center, pocketInner, pocketOuter, start, end))
      .fill(pocketColor(number))
    if (highlight === number) pocket.stroke({ color: 0xffdb74, width: 3.5, alpha: 1 })
    else pocket.stroke({ color: 0x5f4930, width: 1, alpha: 1 })
    wheel.addChild(pocket)

    const labelAngle = start + slice / 2
    const [tx, ty] = polar(center, center, (pocketInner + pocketOuter) * 0.525, labelAngle)
    const label = new Text({
      text: String(number),
      style: new TextStyle({
        fontFamily: 'Georgia, serif',
        fontSize: Math.max(9.5, radius * 0.078),
        fill: number === 0 ? 0xd8f5c4 : 0xfff3d0,
        fontWeight: '700',
        align: 'center',
      }),
    })
    label.anchor.set(0.5)
    label.position.set(tx, ty)
    label.rotation = labelAngle + Math.PI / 2
    wheel.addChild(label)
  })

  const frets = new Graphics()
  for (let index = 0; index < 37; index += 1) {
    const angle = index * slice - Math.PI / 2
    const [x1, y1] = polar(center, center, pocketInner - 1, angle)
    const [x2, y2] = polar(center, center, pocketOuter + 2, angle)
    frets.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: 0xd7b46e, width: 1.25, alpha: 0.8 })
  }
  wheel.addChild(frets)

  const innerRing = new Graphics()
    .circle(center, center, pocketInner - 2)
    .fill({ color: 0x451f17, alpha: 1 })
    .stroke({ color: 0xd6a652, width: 2, alpha: 0.85 })
  wheel.addChild(innerRing)

  const deflectors = new Graphics()
  for (let index = 0; index < 8; index += 1) {
    const angle = (index * TAU) / 8 + 0.2
    const [x, y] = polar(center, center, radius * 0.5, angle)
    const diamond = [x, y - 6, x + 5, y, x, y + 6, x - 5, y]
    deflectors.poly(diamond).fill(0xc18a3d).stroke({ color: 0xffdb83, width: 1.3, alpha: 0.95 })
  }
  wheel.addChild(deflectors)

  const turret = new Graphics()
    .circle(center, center, radius * 0.31)
    .fill(0x5e3a21)
    .stroke({ color: 0xe7bd64, width: 4, alpha: 0.92 })
    .circle(center, center, radius * 0.2)
    .fill(0xc18a42)
    .stroke({ color: 0xffedb0, width: 2, alpha: 0.85 })
    .circle(center, center, radius * 0.085)
    .fill(0x6b421f)
  for (let index = 0; index < 4; index += 1) {
    const angle = (index * TAU) / 4
    const [sx, sy] = polar(center, center, radius * 0.27, angle)
    turret
      .moveTo(center, center)
      .lineTo(sx, sy)
      .stroke({ color: 0xf4cf7b, width: 2.2, alpha: 0.9 })
      .circle(sx, sy, Math.max(2.5, radius * 0.024))
      .fill(0xffe7a0)
  }
  turret.pivot.set(center, center)
  turret.position.set(center, center)
  wheel.addChild(turret)

  const beam = new Graphics()
  if (highlight !== null) {
    const index = EUROPEAN_ROULETTE_NUMBERS.indexOf(highlight)
    const angle = index * slice - Math.PI / 2 + slice / 2 + rotation
    const [x, y] = polar(center, center, radius + 4, angle)
    beam.moveTo(center, center).lineTo(x, y).stroke({ color: 0xffd94a, width: 2.5, alpha: 0.72 })
  }
  root.addChild(beam)

  const ballRadius = Math.max(5, radius * 0.044)
  const ball = new Graphics()
    .circle(0, 0, ballRadius)
    .fill(0xfff9da)
    .stroke({ color: 0xffffff, width: 1.25, alpha: 0.95 })
    .circle(-ballRadius * 0.26, -ballRadius * 0.26, ballRadius * 0.28)
    .fill({ color: 0xffffff, alpha: 0.85 })
  root.addChild(ball)
  const orbit = radius * 0.71
  ball.position.set(center + Math.cos(ballAngle) * orbit, center + Math.sin(ballAngle) * orbit)

  const sparkLayer = new Graphics()
  for (let index = 0; index < sparks; index += 1) {
    const angle = (index / Math.max(1, sparks)) * TAU
    const distance = radius * (0.5 + (index % 3) * 0.04)
    const [x, y] = polar(center, center, distance, angle)
    sparkLayer.circle(x, y, 2 + (index % 3)).fill({ color: 0xffd95e, alpha: 0.8 - (index / Math.max(1, sparks)) * 0.4 })
  }
  root.addChild(sparkLayer)

  const indicator = new Graphics()
    .moveTo(center - 9, center - radius - 15)
    .lineTo(center + 9, center - radius - 15)
    .lineTo(center, center - radius + 3)
    .closePath()
    .fill(0xf5c85b)
    .stroke({ color: 0xfff3c4, width: 1.8, alpha: 0.98 })
  root.addChild(indicator)

  return { wheel, ball, beam, sparkLayer, turret, center }
}

type RouletteVisualState = {
  root: Container
  wheel: Container
  ball: Graphics
  turret: Graphics
  radius: number
  center: number
  currentRotation: number
  ballAngle: number
  highlight: RouletteNumber | null
  sparks: number
  settled: boolean
}

export const PixiRouletteWheel = forwardRef<PixiRouletteWheelHandle, PixiRouletteWheelProps>(function PixiRouletteWheel({
  target,
  spinning = false,
  onComplete,
  onSpinStart,
  size = 340,
  className,
  style,
  children,
}, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const spinRef = useRef<{ start: number; duration: number; target: RouletteNumber; from: number; to: number } | null>(null)
  const visualRef = useRef<RouletteVisualState | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  completeRef.current = onComplete
  startRef.current = onSpinStart

  const beginSpin = (requested?: RouletteNumber) => {
    const visual = visualRef.current
    if (!visual) return
    const chosen = requested ?? target ?? EUROPEAN_ROULETTE_NUMBERS[nextInt('roulette:target', EUROPEAN_ROULETTE_NUMBERS.length)]
    const index = EUROPEAN_ROULETTE_NUMBERS.indexOf(chosen)
    const slice = TAU / EUROPEAN_ROULETTE_NUMBERS.length
    const targetAngle = -index * slice - slice / 2
    const current = visual.currentRotation
    const turns = 5 + nextInt('roulette:turns', 3)
    const delta = turns * TAU + ((targetAngle - current) % TAU + TAU) % TAU
    visual.highlight = null
    visual.sparks = 0
    visual.settled = false
    const cleared = drawWheel(visual.root, visual.radius, current, null, visual.ballAngle, 0)
    visual.wheel = cleared.wheel
    visual.ball = cleared.ball
    visual.turret = cleared.turret
    visual.center = cleared.center
    spinRef.current = { start: performance.now(), duration: 3000, target: chosen, from: current, to: current + delta }
    startRef.current?.()
  }

  useImperativeHandle(ref, () => ({
    spin: beginSpin,
    reset: () => {
      spinRef.current = null
      const visual = visualRef.current
      if (!visual) return
      visual.currentRotation = 0
      visual.ballAngle = -Math.PI / 2
      visual.highlight = null
      visual.sparks = 0
      visual.settled = false
      const rebuilt = drawWheel(visual.root, visual.radius, 0, null, -Math.PI / 2, 0)
      visual.wheel = rebuilt.wheel
      visual.ball = rebuilt.ball
      visual.turret = rebuilt.turret
      visual.center = rebuilt.center
    },
  }), [target])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let initialized = false
    let observer: ResizeObserver | null = null
    let tickFn: ((ticker: Ticker) => void) | null = null
    let canvasEl: HTMLCanvasElement | null = null
    const app = new Application()
    appRef.current = app

    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        const initBounds = host.getBoundingClientRect()
        const fallbackSize = typeof size === 'number' ? size : 340
        const initWidth = Math.max(220, Math.round(initBounds.width || fallbackSize))
        const initHeight = Math.max(220, Math.round(initBounds.height || fallbackSize))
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
          const viewWidth = Math.max(220, Math.round(bounds.width || fallbackSize))
          const viewHeight = Math.max(220, Math.round(bounds.height || fallbackSize))
          app.renderer.resize(viewWidth, viewHeight)
          const diameter = Math.min(viewWidth, viewHeight)
          const radius = diameter * 0.42
          const center = radius + 16
          const prev = visualRef.current
          const rotation = prev?.currentRotation ?? 0
          const ballAngle = prev?.ballAngle ?? -Math.PI / 2
          const highlight = prev?.highlight ?? null
          const sparks = prev?.sparks ?? 0
          const settled = prev?.settled ?? false
          root.position.set(viewWidth / 2 - center, viewHeight / 2 - center)
          const drawn = drawWheel(root, radius, rotation, highlight, ballAngle, sparks)
          visualRef.current = {
            root,
            wheel: drawn.wheel,
            ball: drawn.ball,
            turret: drawn.turret,
            radius,
            center: drawn.center,
            currentRotation: rotation,
            ballAngle,
            highlight,
            sparks,
            settled,
          }
        }

        layout(false)
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => layout(true))
          observer.observe(host)
        }

        const tick = (ticker: Ticker) => {
          const current = visualRef.current
          if (!current) return
          const spin = spinRef.current
          if (spin) {
            const elapsed = performance.now() - spin.start
            const progress = Math.min(1, elapsed / spin.duration)
            const eased = 1 - Math.pow(1 - progress, 3)
            const rotation = spin.from + (spin.to - spin.from) * eased
            current.wheel.rotation = rotation
            current.currentRotation = rotation
            current.turret.rotation = -rotation * 0.65
            const ballAngle = -Math.PI / 2 - (1 - eased) * 3 * TAU
            const orbit = current.radius * (0.71 + (1 - eased) * 0.14)
            current.ballAngle = ballAngle
            current.ball.position.set(
              current.center + Math.cos(ballAngle) * orbit,
              current.center + Math.sin(ballAngle) * orbit,
            )
            if (progress >= 1) {
              spinRef.current = null
              current.currentRotation = rotation
              current.highlight = spin.target
              current.sparks = 14
              current.settled = true
              const slice = TAU / EUROPEAN_ROULETTE_NUMBERS.length
              const pocketAngle = EUROPEAN_ROULETTE_NUMBERS.indexOf(spin.target) * slice - Math.PI / 2 + slice / 2 + rotation
              current.ballAngle = pocketAngle
              const finished = drawWheel(current.root, current.radius, rotation, spin.target, pocketAngle, 14)
              current.wheel = finished.wheel
              current.ball = finished.ball
              current.turret = finished.turret
              current.center = finished.center
              completeRef.current?.(spin.target)
            }
          } else if (!current.settled) {
            current.wheel.rotation += ticker.deltaMS * 0.00006
            current.currentRotation = current.wheel.rotation
            current.turret.rotation -= ticker.deltaMS * 0.00003
          }
        }
        tickFn = tick
        app.ticker.add(tick)
        if (spinning) beginSpin(target)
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
      appRef.current = null
    }
  }, [size])

  useEffect(() => {
    if (spinning) beginSpin(target)
  }, [spinning, target])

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
    background: 'radial-gradient(circle, #5d2c20 0%, #2b1613 70%, #120b0a 100%)',
    ...style,
  }
  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="European roulette wheel">
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div>
    </div>
  )
})

PixiRouletteWheel.displayName = 'PixiRouletteWheel'
