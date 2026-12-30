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

function drawWheel(root: Container, radius: number, rotation: number, highlight: RouletteNumber | null, ballAngle: number, sparks: number): {
  ball: Graphics
  beam: Graphics
  sparkLayer: Graphics
  turret: Graphics
} {
  root.removeChildren().forEach((child) => child.destroy())
  const center = radius + 16
  const wheel = new Container()
  wheel.rotation = rotation
  root.addChild(wheel)

  const bowl = new Graphics()
    .circle(center, center, radius + 14)
    .fill({ color: 0x301912, alpha: 1 })
    .stroke({ color: 0x9e6a2e, width: 7, alpha: 0.95 })
    .circle(center, center, radius + 4)
    .fill({ color: 0x55251b, alpha: 1 })
    .stroke({ color: 0xc7964a, width: 2, alpha: 0.8 })
  wheel.addChild(bowl)

  const pocketOuter = radius - 5
  const pocketInner = radius - 50
  const slice = TAU / EUROPEAN_ROULETTE_NUMBERS.length
  EUROPEAN_ROULETTE_NUMBERS.forEach((number, index) => {
    const start = index * slice - Math.PI / 2
    const end = start + slice - 0.008
    const pocket = new Graphics().poly(wedgePoints(center, center, pocketInner, pocketOuter, start, end)).fill(pocketColor(number))
    if (highlight === number) pocket.stroke({ color: 0xffdb74, width: 4, alpha: 1 })
    else pocket.stroke({ color: 0x5f4930, width: 1, alpha: 1 })
    wheel.addChild(pocket)

    const labelAngle = start + slice / 2
    const [tx, ty] = polar(center, center, radius - 28, labelAngle)
    const label = new Text({
      text: String(number),
      style: new TextStyle({
        fontFamily: 'Georgia, serif',
        fontSize: Math.max(11, radius * 0.085),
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

  const deflectors = new Graphics()
  for (let index = 0; index < 8; index += 1) {
    const angle = index * TAU / 8 + 0.2
    const [x, y] = polar(center, center, radius * 0.64, angle)
    const diamond = [x, y - 8, x + 7, y, x, y + 8, x - 7, y]
    deflectors.poly(diamond).fill(0xc18a3d).stroke({ color: 0xffdb83, width: 1.5, alpha: 0.95 })
  }
  wheel.addChild(deflectors)

  const turret = new Graphics()
    .circle(center, center, radius * 0.31).fill(0x5e3a21).stroke({ color: 0xe7bd64, width: 4, alpha: 0.9 })
    .circle(center, center, radius * 0.2).fill(0xc18a42).stroke({ color: 0xffedb0, width: 2, alpha: 0.85 })
    .circle(center, center, radius * 0.085).fill(0x6b421f)
  wheel.addChild(turret)

  const beam = new Graphics()
  if (highlight !== null) {
    const index = EUROPEAN_ROULETTE_NUMBERS.indexOf(highlight as RouletteNumber)
    const angle = index * slice - Math.PI / 2 + slice / 2 + rotation
    const [x, y] = polar(center, center, radius + 5, angle)
    beam.moveTo(center, center).lineTo(x, y).stroke({ color: 0xffd94a, width: 2.5, alpha: 0.78 })
  }
  root.addChild(beam)

  const ball = new Graphics()
    .circle(center, center, Math.max(5, radius * 0.045))
    .fill(0xfff9da).stroke({ color: 0xffffff, width: 1.25, alpha: 0.95 })
  root.addChild(ball)
  const orbit = radius * 0.73
  ball.position.set(Math.cos(ballAngle) * orbit, Math.sin(ballAngle) * orbit)

  const sparkLayer = new Graphics()
  for (let index = 0; index < sparks; index += 1) {
    const angle = (index / Math.max(1, sparks)) * TAU
    const distance = radius * (0.5 + (index % 3) * 0.04)
    const [x, y] = polar(center, center, distance, angle)
    sparkLayer.circle(x, y, 2 + (index % 3)).fill({ color: 0xffd95e, alpha: 0.8 - index / Math.max(1, sparks) * 0.4 })
  }
  root.addChild(sparkLayer)

  return { ball, beam, sparkLayer, turret }
}

export const PixiRouletteWheel = forwardRef<PixiRouletteWheelHandle, PixiRouletteWheelProps>(function PixiRouletteWheel({
  target,
  spinning = false,
  onComplete,
  onSpinStart,
  size = 460,
  className,
  style,
  children,
}, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const spinRef = useRef<{ start: number; duration: number; target: RouletteNumber; from: number; to: number } | null>(null)
  const visualRef = useRef<{ root: Container; wheel: Container; ball: Graphics; turret: Graphics; radius: number; currentRotation: number } | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  completeRef.current = onComplete
  startRef.current = onSpinStart

  const beginSpin = (requested?: RouletteNumber) => {
    const visual = visualRef.current
    if (!visual) return
    const chosen = requested ?? target ?? EUROPEAN_ROULETTE_NUMBERS[nextInt('roulette:target', EUROPEAN_ROULETTE_NUMBERS.length) as RouletteNumber]
    const index = EUROPEAN_ROULETTE_NUMBERS.indexOf(chosen)
    const slice = TAU / EUROPEAN_ROULETTE_NUMBERS.length
    const targetAngle = -index * slice - slice / 2
    const current = visual.currentRotation
    const turns = 5 + nextInt('roulette:turns', 3)
    const delta = turns * TAU + ((targetAngle - current) % TAU + TAU) % TAU
    visual.currentRotation = current
    spinRef.current = { start: performance.now(), duration: 3000, target: chosen, from: current, to: current + delta }
    startRef.current?.()
  }

  useImperativeHandle(ref, () => ({
    spin: beginSpin,
    reset: () => {
      spinRef.current = null
      const visual = visualRef.current
      if (!visual) return
      visual.wheel.rotation = 0
      visual.turret.rotation = 0
      visual.currentRotation = 0
      visual.ball.position.set(0, -visual.radius * 0.73)
    },
  }), [target])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    const app = new Application()
    appRef.current = app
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
        const diameter = Math.max(220, Math.min(bounds.width || Number(size) || 460, bounds.height || Number(size) || 460))
        const radius = diameter * 0.43
        const root = new Container()
        root.position.set(diameter / 2 - (radius + 16), diameter / 2 - (radius + 16))
        const visual = drawWheel(root, radius, 0, null, 0, 0)
        app.stage.addChild(root)
        visualRef.current = { root, wheel: root.children[0] as Container, ball: visual.ball, turret: visual.turret, radius, currentRotation: 0 }
        const center = radius + 16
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
            current.turret.rotation = -rotation * 0.65
            const ballAngle = -rotation * 1.8 - progress * TAU * 1.75
            const orbit = current.radius * (0.73 + (1 - progress) * 0.1)
            current.ball.position.set(Math.cos(ballAngle) * orbit, Math.sin(ballAngle) * orbit)
            if (progress >= 1) {
              spinRef.current = null
              current.currentRotation = rotation
              const pocketAngle = EUROPEAN_ROULETTE_NUMBERS.indexOf(spin.target) * (TAU / EUROPEAN_ROULETTE_NUMBERS.length) - Math.PI / 2 + (TAU / EUROPEAN_ROULETTE_NUMBERS.length) / 2 + rotation
              const finished = drawWheel(current.root, current.radius, rotation, spin.target, pocketAngle, 14)
              current.wheel = current.root.children[0] as Container
              current.ball = finished.ball
              current.turret = finished.turret
              completeRef.current?.(spin.target)
            }
          } else {
            current.wheel.rotation += ticker.deltaMS * 0.00006
            current.turret.rotation -= ticker.deltaMS * 0.00003
          }
        }
        app.ticker.add(tick)
        if (spinning) beginSpin(target)
      } catch {
        host.dataset.pixiFallback = 'true'
      }
    }
    void setup()
    return () => {
      disposed = true
      spinRef.current = null
      visualRef.current = null
      try { app.destroy(true) } catch { /* optional renderer cleanup */ }
      appRef.current = null
    }
  }, [size])

  useEffect(() => {
    if (spinning) beginSpin(target)
  }, [spinning, target])

  const containerStyle: CSSProperties = {
    position: 'relative',
    width: typeof size === 'number' ? `${size}px` : size,
    height: typeof size === 'number' ? `${size}px` : size,
    minWidth: 220,
    minHeight: 220,
    overflow: 'hidden',
    borderRadius: '50%',
    background: 'radial-gradient(circle, #5d2c20 0%, #2b1613 70%, #120b0a 100%)',
    ...style,
  }
  return <div ref={hostRef} className={className} style={containerStyle} aria-label="European roulette wheel"><div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div></div>
})

PixiRouletteWheel.displayName = 'PixiRouletteWheel'
