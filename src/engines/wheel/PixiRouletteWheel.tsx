import { useEffect, useImperativeHandle, useRef, useState, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { AnimatePresence, motion } from 'framer-motion'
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
  turbo?: boolean
  onComplete?: (number: RouletteNumber) => void
  onSpinStart?: () => void
  size?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const TAU = Math.PI * 2
const SLICE = TAU / EUROPEAN_ROULETTE_NUMBERS.length

function pocketColor(number: number): number {
  if (number === 0) return 0x00a84f
  return RED_NUMBERS.has(number) ? 0xc81e3a : 0x141d26
}

function pocketWellShade(number: number): number {
  if (number === 0) return 0x007c3a
  return RED_NUMBERS.has(number) ? 0x911428 : 0x0c131a
}

function numberColorLabel(number: RouletteNumber): 'GREEN' | 'RED' | 'BLACK' {
  if (number === 0) return 'GREEN'
  return RED_NUMBERS.has(number) ? 'RED' : 'BLACK'
}

function polar(cx: number, cy: number, radius: number, angle: number): [number, number] {
  return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]
}

function wedgePoints(cx: number, cy: number, inner: number, outer: number, start: number, end: number): number[] {
  const points: number[] = []
  const samples = 6
  for (let i = 0; i <= samples; i += 1) {
    const angle = start + (end - start) * (i / samples)
    points.push(...polar(cx, cy, outer, angle))
  }
  for (let i = samples; i >= 0; i -= 1) {
    const angle = start + (end - start) * (i / samples)
    points.push(...polar(cx, cy, inner, angle))
  }
  return points
}

function buildWheelScene(
  root: Container,
  radius: number,
  rotation: number,
  highlight: RouletteNumber | null,
  ballAngle: number,
  ballOrbit: number,
): {
  rotor: Container
  turret: Container
  ballShadow: Graphics
  ball: Graphics
  center: number
} {
  root.removeChildren().forEach((child) => child.destroy({ children: true }))
  const center = radius + 16

  // Static Outer Polished Mahogany / Walnut Bowl + Ball Track + Gold Deflectors
  const outerBowl = new Graphics()
  outerBowl
    .circle(center, center, radius + 14)
    .fill({ color: 0x1a0c08 })
    .stroke({ color: 0x8f672e, width: 3.5, alpha: 0.95 })
    .circle(center, center, radius + 10)
    .fill({ color: 0x3b1c13 })
    .stroke({ color: 0xd8b263, width: 2, alpha: 0.9 })
    // Mahogany sheen gradient ring
    .circle(center, center, radius + 4)
    .fill({ color: 0x52281c })
    // Recessed sloped ball track
    .circle(center, center, radius - 3)
    .fill({ color: 0x2c140e })
    .stroke({ color: 0x703b28, width: 2, alpha: 0.75 })
    // Inner track groove shadow
    .circle(center, center, radius * 0.855)
    .stroke({ color: 0x160906, width: 2, alpha: 0.8 })
  root.addChild(outerBowl)

  // Subtle top-left mahogany specular rim sheen
  const woodSheen = new Graphics()
  woodSheen
    .arc(center, center, radius + 6, -Math.PI * 0.88, -Math.PI * 0.16)
    .stroke({ color: 0x9b5a3c, width: 3.5, alpha: 0.35, cap: 'round' })
  root.addChild(woodSheen)

  // 8 Brushed Metallic Gold Diamond Deflectors on the static wooden apron
  const deflectors = new Graphics()
  const defR = radius * 0.905
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * TAU) / 8 + Math.PI / 8
    const [dx, dy] = polar(center, center, defR, angle)
    const tangX = -Math.sin(angle)
    const tangY = Math.cos(angle)
    const radX = Math.cos(angle)
    const radY = Math.sin(angle)
    const long = i % 2 === 0 ? 7.5 : 4.5
    const wide = i % 2 === 0 ? 3.2 : 5.2
    const pts = [
      dx + tangX * long, dy + tangY * long,
      dx + radX * wide, dy + radY * wide,
      dx - tangX * long, dy - tangY * long,
      dx - radX * wide, dy - radY * wide,
    ]
    deflectors
      .poly(pts)
      .fill({ color: 0xd9b15f })
      .stroke({ color: 0xfff0b8, width: 1.1, alpha: 0.92 })
  }
  root.addChild(deflectors)

  // Rotating Inner Rotor (Number Band, Recessed Pockets, Gold Frets, Mahogany Cone)
  const rotor = new Container()
  rotor.pivot.set(center, center)
  rotor.position.set(center, center)
  rotor.rotation = rotation
  root.addChild(rotor)

  const outerRimR = radius * 0.835
  const numberOuterR = radius * 0.818
  const numberInnerR = radius * 0.675
  const pocketInnerR = radius * 0.56

  // Brushed gold rotor outer rim
  const rotorRim = new Graphics()
  rotorRim
    .circle(center, center, outerRimR)
    .fill({ color: 0x101820 })
    .stroke({ color: 0xe3be6d, width: 3.5, alpha: 0.96 })
  rotor.addChild(rotorRim)

  // 37 European Single-Zero Pockets + Upright High-Contrast Numbers
  EUROPEAN_ROULETTE_NUMBERS.forEach((number, index) => {
    const start = index * SLICE - Math.PI / 2
    const end = start + SLICE
    const isWin = highlight === number

    // Outer number ring wedge
    const numWedge = new Graphics()
      .poly(wedgePoints(center, center, numberInnerR, numberOuterR, start, end))
      .fill({ color: pocketColor(number) })
    rotor.addChild(numWedge)

    // Recessed inner ball pocket well (richer darker tone for depth)
    const wellWedge = new Graphics()
      .poly(wedgePoints(center, center, pocketInnerR, numberInnerR, start, end))
      .fill({ color: pocketWellShade(number) })
    rotor.addChild(wellWedge)

    if (isWin) {
      const winGlow = new Graphics()
        .poly(wedgePoints(center, center, pocketInnerR, numberOuterR, start, end))
        .fill({ color: 0xffd95e, alpha: 0.16 })
        .stroke({ color: 0xffe484, width: 2.6, alpha: 1 })
      rotor.addChild(winGlow)
    }

    // Legible upright radial pocket number
    const midAngle = start + SLICE / 2
    const [tx, ty] = polar(center, center, (numberInnerR + numberOuterR) * 0.505, midAngle)
    const label = new Text({
      text: String(number),
      style: new TextStyle({
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
        fontSize: Math.max(8.5, Math.min(12.5, radius * 0.072)),
        fill: isWin ? 0xfff8d6 : 0xffffff,
        fontWeight: '800',
        align: 'center',
      }),
    })
    label.anchor.set(0.5)
    label.position.set(tx, ty)
    label.rotation = midAngle + Math.PI / 2
    rotor.addChild(label)
  })

  // Brushed Gold Pocket Fret Dividers & Separator Rings
  const frets = new Graphics()
  for (let i = 0; i < 37; i += 1) {
    const angle = i * SLICE - Math.PI / 2
    const [x1, y1] = polar(center, center, pocketInnerR, angle)
    const [x2, y2] = polar(center, center, numberOuterR + 1, angle)
    frets.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: 0xe6c478, width: 1.35, alpha: 0.92 })
  }
  frets
    .circle(center, center, numberInnerR)
    .stroke({ color: 0xd9b15f, width: 1.5, alpha: 0.85 })
    .circle(center, center, pocketInnerR)
    .stroke({ color: 0xe6c478, width: 2.5, alpha: 0.95 })
  rotor.addChild(frets)

  // Inner Beveled Walnut Cone
  const innerCone = new Graphics()
  innerCone
    .circle(center, center, pocketInnerR - 1.5)
    .fill({ color: 0x351811 })
    .circle(center, center, pocketInnerR * 0.84)
    .fill({ color: 0x26110c })
    .stroke({ color: 0x8e5c2c, width: 1.5, alpha: 0.7 })
    .circle(center, center, pocketInnerR * 0.62)
    .fill({ color: 0x1a0c09 })
  rotor.addChild(innerCone)

  // Central Metallic Turret Cross-Spinner
  const turret = new Container()
  turret.pivot.set(center, center)
  turret.position.set(center, center)
  rotor.addChild(turret)

  const turretBase = new Graphics()
  const turretOuter = radius * 0.25
  turretBase
    .circle(center, center, turretOuter)
    .fill({ color: 0x2b2118 })
    .stroke({ color: 0xdcb45c, width: 3.5, alpha: 0.96 })
    .circle(center, center, turretOuter * 0.72)
    .fill({ color: 0x9b722f })
    .stroke({ color: 0xfbe3a4, width: 1.5, alpha: 0.9 })

  // 4 Tapered Cross-Spinner Arms with Spherical Finials
  for (let i = 0; i < 4; i += 1) {
    const angle = (i * TAU) / 4 + Math.PI / 4
    const [sx, sy] = polar(center, center, radius * 0.34, angle)
    const [mx, my] = polar(center, center, radius * 0.14, angle)
    turretBase
      .moveTo(mx, my)
      .lineTo(sx, sy)
      .stroke({ color: 0xecc874, width: 3.6, alpha: 0.96, cap: 'round' })
      .moveTo(mx, my)
      .lineTo(sx, sy)
      .stroke({ color: 0xfff3cb, width: 1.3, alpha: 0.85, cap: 'round' })
      .circle(sx, sy, Math.max(4, radius * 0.032))
      .fill({ color: 0xe5bc63 })
      .stroke({ color: 0xfff2c2, width: 1.2, alpha: 0.95 })
  }
  turretBase
    .circle(center, center, radius * 0.095)
    .fill({ color: 0xf2ce79 })
    .stroke({ color: 0xfff7da, width: 1.5, alpha: 0.95 })
    .circle(center - radius * 0.02, center - radius * 0.02, radius * 0.035)
    .fill({ color: 0xffffff, alpha: 0.7 })
  turret.addChild(turretBase)

  // Ivory Ball Shadow + Glossy Ivory Ball
  const ballR = Math.max(4.8, radius * 0.043)
  const ballShadow = new Graphics()
    .circle(2, 2.5, ballR * 1.05)
    .fill({ color: 0x000000, alpha: 0.45 })
  root.addChild(ballShadow)

  const ball = new Graphics()
    .circle(0, 0, ballR)
    .fill({ color: 0xf8f5eb })
    .stroke({ color: 0xd6cfc0, width: 1, alpha: 0.9 })
    .circle(-ballR * 0.28, -ballR * 0.28, ballR * 0.34)
    .fill({ color: 0xffffff, alpha: 0.95 })
  root.addChild(ball)

  const bx = center + Math.cos(ballAngle) * ballOrbit
  const by = center + Math.sin(ballAngle) * ballOrbit
  ball.position.set(bx, by)
  ballShadow.position.set(bx, by)

  // Top Brass Pointer Triangle
  const pointer = new Graphics()
    .moveTo(center - 7, center - radius - 14)
    .lineTo(center + 7, center - radius - 14)
    .lineTo(center, center - radius - 1)
    .closePath()
    .fill({ color: 0xf0ca6e })
    .stroke({ color: 0xfff4cd, width: 1.4, alpha: 0.95 })
  root.addChild(pointer)

  return { rotor, turret, ballShadow, ball, center }
}

type WheelVisualState = {
  root: Container
  rotor: Container
  turret: Container
  ballShadow: Graphics
  ball: Graphics
  radius: number
  center: number
  currentRotation: number
  ballAngle: number
  ballOrbit: number
  highlight: RouletteNumber | null
  settled: boolean
}

type SpinAnimation = {
  start: number
  duration: number
  target: RouletteNumber
  targetIndex: number
  wheelFrom: number
  wheelTo: number
  ballStartAngle: number
  ballExtraTurns: number
}

export const PixiRouletteWheel = forwardRef<PixiRouletteWheelHandle, PixiRouletteWheelProps>(function PixiRouletteWheel(
  {
    target,
    spinning = false,
    turbo = false,
    onComplete,
    onSpinStart,
    size = 340,
    className,
    style,
    children,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const spinRef = useRef<SpinAnimation | null>(null)
  const visualRef = useRef<WheelVisualState | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  const turboRef = useRef(turbo)
  const [settledNumber, setSettledNumber] = useState<RouletteNumber | null>(null)

  completeRef.current = onComplete
  startRef.current = onSpinStart
  turboRef.current = turbo

  const beginSpin = (requested?: RouletteNumber) => {
    const visual = visualRef.current
    if (!visual) return
    const chosen =
      requested ??
      target ??
      EUROPEAN_ROULETTE_NUMBERS[nextInt('roulette:target', EUROPEAN_ROULETTE_NUMBERS.length)]
    const targetIndex = EUROPEAN_ROULETTE_NUMBERS.indexOf(chosen)
    // Bring winning pocket cleanly near top (-PI/2)
    const desiredModRot = -(targetIndex * SLICE + SLICE / 2)
    const current = visual.currentRotation
    const turns = turboRef.current ? 3 : 5 + nextInt('roulette:turns', 2)
    const forwardDelta = turns * TAU + (((desiredModRot - current) % TAU) + TAU) % TAU

    visual.highlight = null
    visual.settled = false
    setSettledNumber(null)

    const outerOrbit = visual.radius * 0.905
    visual.ballOrbit = outerOrbit
    const rebuilt = buildWheelScene(visual.root, visual.radius, current, null, visual.ballAngle, outerOrbit)
    visual.rotor = rebuilt.rotor
    visual.turret = rebuilt.turret
    visual.ballShadow = rebuilt.ballShadow
    visual.ball = rebuilt.ball
    visual.center = rebuilt.center

    spinRef.current = {
      start: performance.now(),
      duration: turboRef.current ? 850 : 3400,
      target: chosen,
      targetIndex,
      wheelFrom: current,
      wheelTo: current + forwardDelta,
      ballStartAngle: visual.ballAngle,
      ballExtraTurns: turboRef.current ? 3 : 6,
    }
    startRef.current?.()
  }

  useImperativeHandle(
    ref,
    () => ({
      spin: beginSpin,
      reset: () => {
        spinRef.current = null
        setSettledNumber(null)
        const visual = visualRef.current
        if (!visual) return
        visual.currentRotation = 0
        visual.ballAngle = -Math.PI / 2
        visual.ballOrbit = visual.radius * 0.905
        visual.highlight = null
        visual.settled = false
        const rebuilt = buildWheelScene(visual.root, visual.radius, 0, null, -Math.PI / 2, visual.ballOrbit)
        visual.rotor = rebuilt.rotor
        visual.turret = rebuilt.turret
        visual.ballShadow = rebuilt.ballShadow
        visual.ball = rebuilt.ball
        visual.center = rebuilt.center
      },
    }),
    [target],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let observer: ResizeObserver | null = null
    const app = new Application()
    appRef.current = app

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
          const viewWidth = Math.max(220, bounds.width || (typeof size === 'number' ? size : 340))
          const viewHeight = Math.max(220, bounds.height || (typeof size === 'number' ? size : 340))
          const diameter = Math.min(viewWidth, viewHeight)
          const radius = diameter * 0.43
          const center = radius + 16
          const prev = visualRef.current
          const rotation = prev?.currentRotation ?? 0
          const ballAngle = prev?.ballAngle ?? -Math.PI / 2
          const ballOrbit = prev ? (prev.settled ? radius * 0.618 : radius * 0.905) : radius * 0.905
          const highlight = prev?.highlight ?? null
          const settled = prev?.settled ?? false
          root.position.set(viewWidth / 2 - center, viewHeight / 2 - center)
          const drawn = buildWheelScene(root, radius, rotation, highlight, ballAngle, ballOrbit)
          visualRef.current = {
            root,
            rotor: drawn.rotor,
            turret: drawn.turret,
            ballShadow: drawn.ballShadow,
            ball: drawn.ball,
            radius,
            center: drawn.center,
            currentRotation: rotation,
            ballAngle,
            ballOrbit,
            highlight,
            settled,
          }
        }

        layout()
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(layout)
          observer.observe(host)
        }

        const tick = (ticker: Ticker) => {
          const current = visualRef.current
          if (!current) return
          const spin = spinRef.current
          const pocketWellMidR = current.radius * 0.618
          const outerTrackR = current.radius * 0.905

          if (spin) {
            const elapsed = performance.now() - spin.start
            const p = Math.min(1, elapsed / spin.duration)
            // Smooth wheel cubic deceleration
            const wheelEased = 1 - Math.pow(1 - p, 3)
            const wheelRot = spin.wheelFrom + (spin.wheelTo - spin.wheelFrom) * wheelEased
            current.rotor.rotation = wheelRot
            current.currentRotation = wheelRot
            current.turret.rotation = -wheelRot * 0.55

            // Exact live world angle of the winning pocket center
            const pocketLocalAngle = spin.targetIndex * SLICE - Math.PI / 2 + SLICE / 2
            const finalPocketWorldAngle = pocketLocalAngle + spin.wheelTo

            // Physics-driven counter-rotating ivory ball:
            // orbits fast on outer wooden track, deflects inward, drops & gently bounces into exact winning pocket
            const ballEased = 1 - Math.pow(1 - p, 2.75)
            const totalBallTravel =
              finalPocketWorldAngle -
              spin.ballExtraTurns * TAU -
              spin.ballStartAngle
            let ballAngle = spin.ballStartAngle + totalBallTravel * ballEased

            let orbitR = outerTrackR
            if (p > 0.54 && p < 0.86) {
              // Spiral inward across deflector apron with subtle deflector deflection
              const u = (p - 0.54) / 0.32
              const dropEase = u * u * (3 - 2 * u)
              const deflectorNudge = Math.sin(u * Math.PI * 3) * (1 - u) * current.radius * 0.022
              orbitR = outerTrackR - (outerTrackR - pocketWellMidR) * dropEase + deflectorNudge
              ballAngle += Math.sin(u * Math.PI * 4) * (1 - u) * 0.055
            } else if (p >= 0.86) {
              // Settle with a crisp damped bounce right inside the exact winning pocket
              const u = (p - 0.86) / 0.14
              const damp = Math.exp(-4.5 * u) * (1 - u)
              const radialBounce = Math.abs(Math.sin(u * Math.PI * 2.5)) * damp * current.radius * 0.052
              const angularJiggle = Math.sin(u * Math.PI * 3) * damp * 0.045
              orbitR = pocketWellMidR + radialBounce
              // Lock smoothly to moving winning pocket angle
              const livePocketAngle = pocketLocalAngle + wheelRot
              const blend = Math.min(1, u * 1.4)
              ballAngle = ballAngle * (1 - blend) + (livePocketAngle + angularJiggle) * blend
            }

            current.ballAngle = ballAngle
            current.ballOrbit = orbitR
            const bx = current.center + Math.cos(ballAngle) * orbitR
            const by = current.center + Math.sin(ballAngle) * orbitR
            current.ball.position.set(bx, by)
            current.ballShadow.position.set(bx, by)

            if (p >= 1) {
              spinRef.current = null
              current.currentRotation = spin.wheelTo
              current.highlight = spin.target
              current.settled = true
              const exactPocketAngle = pocketLocalAngle + spin.wheelTo
              current.ballAngle = exactPocketAngle
              current.ballOrbit = pocketWellMidR
              const finished = buildWheelScene(
                current.root,
                current.radius,
                spin.wheelTo,
                spin.target,
                exactPocketAngle,
                pocketWellMidR,
              )
              current.rotor = finished.rotor
              current.turret = finished.turret
              current.ballShadow = finished.ballShadow
              current.ball = finished.ball
              current.center = finished.center
              setSettledNumber(spin.target)
              completeRef.current?.(spin.target)
            }
          } else if (!current.settled) {
            // Subtle idle rotation
            const step = ticker.deltaMS * 0.00009
            current.rotor.rotation += step
            current.currentRotation = current.rotor.rotation
            current.turret.rotation -= step * 0.5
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
      observer?.disconnect()
      observer = null
      spinRef.current = null
      visualRef.current = null
      try {
        app.destroy(true)
      } catch {
        /* optional renderer cleanup */
      }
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
    overflow: 'visible',
    ...style,
  }

  const badgeTone =
    settledNumber === null
      ? ''
      : settledNumber === 0
        ? 'border-[#3df28d] bg-[#00a84f] text-white shadow-[0_0_28px_rgba(0,168,79,0.58)]'
        : RED_NUMBERS.has(settledNumber)
          ? 'border-[#ff7389] bg-[#c81e3a] text-white shadow-[0_0_28px_rgba(200,30,58,0.58)]'
          : 'border-[#64748b] bg-[#141d26] text-white shadow-[0_0_28px_rgba(15,23,42,0.75)]'

  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="European roulette wheel">
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        {children}
        {/* Crisp Floating Winning-Number Callout Badge */}
        <AnimatePresence>
          {settledNumber !== null && (
            <motion.div
              key={`roulette-callout-${settledNumber}`}
              initial={{ opacity: 0, scale: 0.65, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 380, damping: 22 }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <div
                className={`flex flex-col items-center rounded-2xl border-2 px-4 py-2 text-center backdrop-blur-sm ${badgeTone}`}
              >
                <span className="text-2xl font-black leading-none tabular-nums">
                  {settledNumber}
                </span>
                <span className="mt-1 text-[10px] font-black uppercase tracking-[0.18em] opacity-95">
                  {numberColorLabel(settledNumber)}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
})

PixiRouletteWheel.displayName = 'PixiRouletteWheel'
