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
  return RED_NUMBERS.has(number) ? 0xc81e3a : 0x131c25
}

function pocketWellShade(number: number): number {
  if (number === 0) return 0x007536
  return RED_NUMBERS.has(number) ? 0x8e1227 : 0x0a1017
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
  ballTrail: Graphics
  ballShadow: Graphics
  ball: Graphics
  center: number
} {
  root.removeChildren().forEach((child) => child.destroy({ children: true }))
  const center = radius + 16

  // 1. 3D-Shaded Polished Mahogany Outer Rim & Sloped Ball Track
  const outerBowl = new Graphics()
  outerBowl
    // Deep drop-shadow lip under the mahogany bowl
    .circle(center, center + 3, radius + 15)
    .fill({ color: 0x050202, alpha: 0.55 })
    // Outer antique brass bezel
    .circle(center, center, radius + 14.5)
    .fill({ color: 0x1c0c08 })
    .stroke({ color: 0x9b7232, width: 3.5, alpha: 0.96 })
    // Outer mahogany crown
    .circle(center, center, radius + 11)
    .fill({ color: 0x421d13 })
    .stroke({ color: 0xe6c16d, width: 1.8, alpha: 0.92 })
    // Warm mid-tone polished mahogany ridge
    .circle(center, center, radius + 6.5)
    .fill({ color: 0x5c2b1c })
    // Inner mahogany highlight ring
    .circle(center, center, radius + 2.5)
    .fill({ color: 0x4a2115 })
    // Recessed sloped ball track
    .circle(center, center, radius - 3)
    .fill({ color: 0x2a120c })
    .stroke({ color: 0x82442e, width: 2, alpha: 0.8 })
    // Ball track inner lip & deep recess shadow
    .circle(center, center, radius * 0.86)
    .stroke({ color: 0x140704, width: 3, alpha: 0.88 })
  root.addChild(outerBowl)

  // 3D Mahogany specular highlight & bottom warm rim bounce
  const woodSheen = new Graphics()
  woodSheen
    .arc(center, center, radius + 8, -Math.PI * 0.88, -Math.PI * 0.14)
    .stroke({ color: 0xb9724e, width: 4, alpha: 0.42, cap: 'round' })
    .arc(center, center, radius + 3.5, -Math.PI * 0.78, -Math.PI * 0.24)
    .stroke({ color: 0xf4c794, width: 1.5, alpha: 0.24, cap: 'round' })
    .arc(center, center, radius + 8.5, Math.PI * 0.18, Math.PI * 0.82)
    .stroke({ color: 0x120604, width: 3.5, alpha: 0.45, cap: 'round' })
  root.addChild(woodSheen)

  // 8 Brushed Brass Diamond & Canoe Deflectors with 3D drop shadows and facet highlights
  const deflectors = new Graphics()
  const defR = radius * 0.905
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * TAU) / 8 + Math.PI / 8
    const [dx, dy] = polar(center, center, defR, angle)
    const tangX = -Math.sin(angle)
    const tangY = Math.cos(angle)
    const radX = Math.cos(angle)
    const radY = Math.sin(angle)
    const long = i % 2 === 0 ? 8.2 : 4.6
    const wide = i % 2 === 0 ? 3.4 : 5.6
    const shadowPts = [
      dx + tangX * long + 1.2, dy + tangY * long + 1.6,
      dx + radX * wide + 1.2, dy + radY * wide + 1.6,
      dx - tangX * long + 1.2, dy - tangY * long + 1.6,
      dx - radX * wide + 1.2, dy - radY * wide + 1.6,
    ]
    const pts = [
      dx + tangX * long, dy + tangY * long,
      dx + radX * wide, dy + radY * wide,
      dx - tangX * long, dy - tangY * long,
      dx - radX * wide, dy - radY * wide,
    ]
    const facetPts = [
      dx + tangX * long, dy + tangY * long,
      dx + radX * wide, dy + radY * wide,
      dx, dy,
    ]
    deflectors
      .poly(shadowPts)
      .fill({ color: 0x090302, alpha: 0.55 })
      .poly(pts)
      .fill({ color: 0xc99c46 })
      .stroke({ color: 0xfff1bf, width: 1.1, alpha: 0.92 })
      .poly(facetPts)
      .fill({ color: 0xfbe5a2, alpha: 0.55 })
  }
  root.addChild(deflectors)

  // 2. Rotating Inner Rotor (Number Band, Recessed Pockets, Brushed Gold Frets, Walnut Cone)
  const rotor = new Container()
  rotor.pivot.set(center, center)
  rotor.position.set(center, center)
  rotor.rotation = rotation
  root.addChild(rotor)

  const outerRimR = radius * 0.838
  const numberOuterR = radius * 0.82
  const numberInnerR = radius * 0.674
  const pocketInnerR = radius * 0.556

  // Brushed brass rotor outer collar
  const rotorRim = new Graphics()
  rotorRim
    .circle(center, center, outerRimR)
    .fill({ color: 0x0e151d })
    .stroke({ color: 0xe6c16c, width: 3.6, alpha: 0.96 })
  rotor.addChild(rotorRim)

  let winMidAngle: number | null = null

  // 37 European Single-Zero Pockets + Upright High-Contrast Numbers
  EUROPEAN_ROULETTE_NUMBERS.forEach((number, index) => {
    const start = index * SLICE - Math.PI / 2
    const end = start + SLICE
    const midAngle = start + SLICE / 2
    const isWin = highlight === number
    if (isWin) winMidAngle = midAngle

    // Outer number ring wedge
    const numWedge = new Graphics()
      .poly(wedgePoints(center, center, numberInnerR, numberOuterR, start, end))
      .fill({ color: pocketColor(number) })
    rotor.addChild(numWedge)

    // Recessed inner ball pocket well
    const wellWedge = new Graphics()
      .poly(wedgePoints(center, center, pocketInnerR, numberInnerR, start, end))
      .fill({ color: pocketWellShade(number) })
    rotor.addChild(wellWedge)

    if (isWin) {
      const winGlow = new Graphics()
        .poly(wedgePoints(center, center, pocketInnerR, numberOuterR, start, end))
        .fill({ color: 0xffe074, alpha: 0.28 })
        .stroke({ color: 0xfff0a6, width: 2.8, alpha: 1 })
      rotor.addChild(winGlow)
    }

    // Legible upright radial pocket number
    const [tx, ty] = polar(center, center, (numberInnerR + numberOuterR) * 0.505, midAngle)
    const label = new Text({
      text: String(number),
      style: new TextStyle({
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
        fontSize: Math.max(8.5, Math.min(12.5, radius * 0.072)),
        fill: isWin ? 0xfffbe0 : 0xffffff,
        fontWeight: '800',
        align: 'center',
      }),
    })
    label.anchor.set(0.5)
    label.position.set(tx, ty)
    label.rotation = midAngle + Math.PI / 2
    rotor.addChild(label)
  })

  // Brushed Brass Pocket Fret Dividers & Separator Rings
  const frets = new Graphics()
  for (let i = 0; i < 37; i += 1) {
    const angle = i * SLICE - Math.PI / 2
    const [x1, y1] = polar(center, center, pocketInnerR, angle)
    const [x2, y2] = polar(center, center, numberOuterR + 1, angle)
    frets.moveTo(x1, y1).lineTo(x2, y2).stroke({ color: 0xe8c574, width: 1.35, alpha: 0.94 })
  }
  frets
    .circle(center, center, numberInnerR)
    .stroke({ color: 0xd9b15f, width: 1.5, alpha: 0.88 })
    .circle(center, center, pocketInnerR)
    .stroke({ color: 0xebca7c, width: 2.6, alpha: 0.96 })
  rotor.addChild(frets)

  // Inner 3D Beveled Mahogany Cone
  const innerCone = new Graphics()
  innerCone
    .circle(center, center, pocketInnerR - 1.5)
    .fill({ color: 0x3b1a12 })
    .circle(center, center, pocketInnerR * 0.86)
    .fill({ color: 0x2a120c })
    .stroke({ color: 0xa67338, width: 1.6, alpha: 0.78 })
    .circle(center, center, pocketInnerR * 0.64)
    .fill({ color: 0x1b0b08 })
    .arc(center, center, pocketInnerR * 0.75, -Math.PI * 0.82, -Math.PI * 0.18)
    .stroke({ color: 0x8f4d32, width: 2.2, alpha: 0.35, cap: 'round' })
  rotor.addChild(innerCone)

  // 3. Central Brushed Brass Turret Cross-Spinner
  const turret = new Container()
  turret.pivot.set(center, center)
  turret.position.set(center, center)
  rotor.addChild(turret)

  const turretBase = new Graphics()
  const turretOuter = radius * 0.255
  turretBase
    // Subtle cast shadow under turret collar
    .circle(center + 1.5, center + 2.5, turretOuter + 2)
    .fill({ color: 0x050202, alpha: 0.45 })
    .circle(center, center, turretOuter)
    .fill({ color: 0x332414 })
    .stroke({ color: 0xe4bc62, width: 3.6, alpha: 0.96 })
    .circle(center, center, turretOuter * 0.74)
    .fill({ color: 0xa67b32 })
    .stroke({ color: 0xfce7ad, width: 1.6, alpha: 0.92 })

  // 4 Tapered Brushed Brass Cross-Spinner Arms with Specular Ridge & Finials
  for (let i = 0; i < 4; i += 1) {
    const angle = (i * TAU) / 4 + Math.PI / 4
    const [sx, sy] = polar(center, center, radius * 0.345, angle)
    const [mx, my] = polar(center, center, radius * 0.135, angle)
    turretBase
      .moveTo(mx + 1.5, my + 2)
      .lineTo(sx + 1.5, sy + 2)
      .stroke({ color: 0x080302, width: 4.5, alpha: 0.42, cap: 'round' })
      .moveTo(mx, my)
      .lineTo(sx, sy)
      .stroke({ color: 0xdeb65c, width: 4.2, alpha: 0.96, cap: 'round' })
      .moveTo(mx, my)
      .lineTo(sx, sy)
      .stroke({ color: 0xfff6d4, width: 1.4, alpha: 0.9, cap: 'round' })
      .circle(sx, sy, Math.max(4.4, radius * 0.034))
      .fill({ color: 0xe8bf66 })
      .stroke({ color: 0xfff4c9, width: 1.2, alpha: 0.96 })
      .circle(sx - 1.2, sy - 1.2, Math.max(1.5, radius * 0.012))
      .fill({ color: 0xffffff, alpha: 0.75 })
  }
  turretBase
    .circle(center, center, radius * 0.1)
    .fill({ color: 0xf2cf7a })
    .stroke({ color: 0xfff8de, width: 1.6, alpha: 0.96 })
    .circle(center - radius * 0.022, center - radius * 0.022, radius * 0.038)
    .fill({ color: 0xffffff, alpha: 0.78 })
  turret.addChild(turretBase)

  // 4. Warm Spotlight Cone over the Winning Pocket once settled
  if (highlight !== null && winMidAngle !== null) {
    const worldWinAngle = winMidAngle + rotation
    const coneSpread = SLICE * 1.45
    const spotlight = new Graphics()
    spotlight
      .poly(
        wedgePoints(
          center,
          center,
          radius * 0.14,
          radius + 6,
          worldWinAngle - coneSpread,
          worldWinAngle + coneSpread,
        ),
      )
      .fill({ color: 0xffe28a, alpha: 0.14 })
      .poly(
        wedgePoints(
          center,
          center,
          pocketInnerR * 0.95,
          numberOuterR + 4,
          worldWinAngle - SLICE * 0.65,
          worldWinAngle + SLICE * 0.65,
        ),
      )
      .fill({ color: 0xfff0b3, alpha: 0.2 })
    root.addChild(spotlight)
  }

  // 5. Ivory Ball Trail + Shadow + Glossy Ivory Ball
  const ballR = Math.max(4.8, radius * 0.044)
  const ballTrail = new Graphics()
  root.addChild(ballTrail)

  const ballShadow = new Graphics()
    .circle(2.2, 2.8, ballR * 1.08)
    .fill({ color: 0x000000, alpha: 0.5 })
  root.addChild(ballShadow)

  const ball = new Graphics()
    .circle(0, 0, ballR)
    .fill({ color: 0xfaf7ee })
    .stroke({ color: 0xd2cab7, width: 1.05, alpha: 0.92 })
    .circle(-ballR * 0.28, -ballR * 0.28, ballR * 0.36)
    .fill({ color: 0xffffff, alpha: 0.96 })
  root.addChild(ball)

  const bx = center + Math.cos(ballAngle) * ballOrbit
  const by = center + Math.sin(ballAngle) * ballOrbit
  ball.position.set(bx, by)
  ballShadow.position.set(bx, by)

  // Top Brushed Brass Index Finial
  const pointer = new Graphics()
    .moveTo(center - 7.5, center - radius - 14.5)
    .lineTo(center + 7.5, center - radius - 14.5)
    .lineTo(center, center - radius - 1)
    .closePath()
    .fill({ color: 0xf0ca6e })
    .stroke({ color: 0xfff6d4, width: 1.4, alpha: 0.96 })
  root.addChild(pointer)

  return { rotor, turret, ballTrail, ballShadow, ball, center }
}

type WheelVisualState = {
  root: Container
  rotor: Container
  turret: Container
  ballTrail: Graphics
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
    visual.ballTrail = rebuilt.ballTrail
    visual.ballShadow = rebuilt.ballShadow
    visual.ball = rebuilt.ball
    visual.center = rebuilt.center

    spinRef.current = {
      start: performance.now(),
      duration: turboRef.current ? 850 : 3650,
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
        visual.ballTrail = rebuilt.ballTrail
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
          const ballOrbit = prev ? (prev.settled ? radius * 0.616 : radius * 0.905) : radius * 0.905
          const highlight = prev?.highlight ?? null
          const settled = prev?.settled ?? false
          root.position.set(viewWidth / 2 - center, viewHeight / 2 - center)
          const drawn = buildWheelScene(root, radius, rotation, highlight, ballAngle, ballOrbit)
          visualRef.current = {
            root,
            rotor: drawn.rotor,
            turret: drawn.turret,
            ballTrail: drawn.ballTrail,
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
          const pocketWellMidR = current.radius * 0.616
          const outerTrackR = current.radius * 0.905

          if (spin) {
            const elapsed = performance.now() - spin.start
            const p = Math.min(1, elapsed / spin.duration)
            // Smooth cubic wheel deceleration
            const wheelEased = 1 - Math.pow(1 - p, 3)
            const wheelRot = spin.wheelFrom + (spin.wheelTo - spin.wheelFrom) * wheelEased
            current.rotor.rotation = wheelRot
            current.currentRotation = wheelRot
            current.turret.rotation = -wheelRot * 0.55

            // Exact live world angle of winning pocket center
            const pocketLocalAngle = spin.targetIndex * SLICE - Math.PI / 2 + SLICE / 2
            const finalPocketWorldAngle = pocketLocalAngle + spin.wheelTo

            // Physics-driven counter-rotating ivory ball:
            // high-velocity outer mahogany track -> deflector knock -> damped multi-hop pocket bounce
            const ballEased = 1 - Math.pow(1 - p, 2.85)
            const totalBallTravel =
              finalPocketWorldAngle -
              spin.ballExtraTurns * TAU -
              spin.ballStartAngle
            let ballAngle = spin.ballStartAngle + totalBallTravel * ballEased

            let orbitR = outerTrackR
            if (p > 0.52 && p < 0.82) {
              // Spiral inward across brass diamond deflectors with crisp radial knocks
              const u = (p - 0.52) / 0.3
              const dropEase = u * u * (3 - 2 * u)
              const deflectorKnock = Math.sin(u * Math.PI * 4) * (1 - u) * current.radius * 0.028
              orbitR = outerTrackR - (outerTrackR - pocketWellMidR) * dropEase + deflectorKnock
              ballAngle += Math.sin(u * Math.PI * 5) * (1 - u) * 0.06
            } else if (p >= 0.82) {
              // Multi-hop damped pocket bounce settling cleanly into the exact winning pocket
              const u = (p - 0.82) / 0.18
              const damp = Math.exp(-4.2 * u) * (1 - u)
              const radialBounce = Math.abs(Math.sin(u * Math.PI * 3.5)) * damp * current.radius * 0.068
              const angularChatter = Math.sin(u * Math.PI * 4.5) * damp * 0.055
              orbitR = pocketWellMidR + radialBounce
              const livePocketAngle = pocketLocalAngle + wheelRot
              const blend = Math.min(1, u * 1.45)
              ballAngle = ballAngle * (1 - blend) + (livePocketAngle + angularChatter) * blend
            }

            current.ballAngle = ballAngle
            current.ballOrbit = orbitR
            const bx = current.center + Math.cos(ballAngle) * orbitR
            const by = current.center + Math.sin(ballAngle) * orbitR
            current.ball.position.set(bx, by)
            current.ballShadow.position.set(bx, by)

            // Subtle ivory motion trail while orbiting fast
            current.ballTrail.clear()
            if (p < 0.72) {
              const tailStrength = (1 - p / 0.72) * 0.38
              const tailSpan = 0.24 * (1 - p * 0.7)
              current.ballTrail
                .arc(current.center, current.center, orbitR, ballAngle, ballAngle + tailSpan)
                .stroke({ color: 0xfff8e1, width: Math.max(3, current.radius * 0.03), alpha: tailStrength, cap: 'round' })
            }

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
              current.ballTrail = finished.ballTrail
              current.ballShadow = finished.ballShadow
              current.ball = finished.ball
              current.center = finished.center
              setSettledNumber(spin.target)
              completeRef.current?.(spin.target)
            }
          } else if (!current.settled) {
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
