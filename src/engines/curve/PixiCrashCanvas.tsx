import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Application, Container, FillGradient, Graphics, Text, Ticker } from 'pixi.js'
import { AnimatePresence, motion } from 'framer-motion'

export type CrashRegimeId = 'emerald' | 'cyan' | 'gold' | 'plasma'

export interface CrashRegimeMeta {
  id: CrashRegimeId
  tierIndex: 0 | 1 | 2 | 3
  label: 'LIFTOFF' | 'ORBIT 2×' | 'HYPERDRIVE 5×' | 'SUPERNOVA 15×'
  minMultiplier: number
  accentHex: string
}

export const CRASH_REGIMES: readonly CrashRegimeMeta[] = [
  { id: 'emerald', tierIndex: 0, label: 'LIFTOFF', minMultiplier: 1, accentHex: '#00e701' },
  { id: 'cyan', tierIndex: 1, label: 'ORBIT 2×', minMultiplier: 2, accentHex: '#22d3ee' },
  { id: 'gold', tierIndex: 2, label: 'HYPERDRIVE 5×', minMultiplier: 5, accentHex: '#fbbf24' },
  { id: 'plasma', tierIndex: 3, label: 'SUPERNOVA 15×', minMultiplier: 15, accentHex: '#e879f9' },
] as const

export function getCrashRegime(multiplier: number): CrashRegimeMeta {
  if (multiplier >= 15) return CRASH_REGIMES[3]
  if (multiplier >= 5) return CRASH_REGIMES[2]
  if (multiplier >= 2) return CRASH_REGIMES[1]
  return CRASH_REGIMES[0]
}

export interface CrashPopBadge {
  id: string
  name: string
  multiplier: number
  isPlayer?: boolean
}

export interface PixiCrashCanvasProps {
  multiplier?: number
  running?: boolean
  crashed?: boolean
  cashoutFlash?: boolean
  elapsedSeconds?: number
  autoTarget?: number
  popBadges?: CrashPopBadge[]
  onCashout?: () => void
  className?: string
  style?: CSSProperties
  height?: number | string
  maxMultiplier?: number
  reducedMotion?: boolean
}

type BurstShard = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  rotSpeed: number
  life: number
  maxLife: number
}

type ThrusterSpark = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  tint: number
  baseScale: number
}

type Rgb = readonly [number, number, number]

type ThermalPalette = {
  tier: CrashRegimeId
  glowHex: number
  coreStart: string
  coreMid: string
  coreEnd: string
  areaTop: string
  areaMid: string
  ambientTop: string
  auraRgb: Rgb
  flameOuter: number
  flameInner: number
  sparkPrimary: number
  sparkSecondary: number
}

type PaletteStop = {
  glow: Rgb
  coreStart: Rgb
  coreMid: Rgb
  coreEnd: Rgb
  areaTopAlpha: number
  areaMid: Rgb
  areaMidAlpha: number
  ambientAlpha: number
  flameOuter: Rgb
  flameInner: Rgb
  sparkPrimary: Rgb
  sparkSecondary: Rgb
}

const REGIME_STOPS: Record<CrashRegimeId, PaletteStop> = {
  emerald: {
    glow: [0, 231, 1],
    coreStart: [0, 199, 1],
    coreMid: [0, 231, 1],
    coreEnd: [167, 243, 208],
    areaTopAlpha: 0.28,
    areaMid: [16, 185, 129],
    areaMidAlpha: 0.11,
    ambientAlpha: 0.08,
    flameOuter: [0, 231, 1],
    flameInner: [220, 252, 231],
    sparkPrimary: [74, 222, 128],
    sparkSecondary: [56, 189, 248],
  },
  cyan: {
    glow: [34, 211, 238],
    coreStart: [2, 132, 199],
    coreMid: [34, 211, 238],
    coreEnd: [224, 242, 254],
    areaTopAlpha: 0.30,
    areaMid: [14, 165, 233],
    areaMidAlpha: 0.12,
    ambientAlpha: 0.10,
    flameOuter: [14, 165, 233],
    flameInner: [224, 242, 254],
    sparkPrimary: [56, 189, 248],
    sparkSecondary: [103, 232, 249],
  },
  gold: {
    glow: [251, 191, 36],
    coreStart: [217, 119, 6],
    coreMid: [251, 191, 36],
    coreEnd: [254, 249, 195],
    areaTopAlpha: 0.32,
    areaMid: [245, 158, 11],
    areaMidAlpha: 0.13,
    ambientAlpha: 0.11,
    flameOuter: [245, 158, 11],
    flameInner: [254, 249, 195],
    sparkPrimary: [253, 224, 71],
    sparkSecondary: [249, 115, 22],
  },
  plasma: {
    glow: [232, 121, 249],
    coreStart: [244, 63, 94],
    coreMid: [217, 70, 239],
    coreEnd: [250, 232, 255],
    areaTopAlpha: 0.34,
    areaMid: [236, 72, 153],
    areaMidAlpha: 0.15,
    ambientAlpha: 0.13,
    flameOuter: [244, 63, 94],
    flameInner: [250, 232, 255],
    sparkPrimary: [232, 121, 249],
    sparkSecondary: [251, 113, 133],
  },
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp(t, 0, 1)
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ]
}

function rgbToNumber(c: Rgb): number {
  return (c[0] << 16) | (c[1] << 8) | c[2]
}

function rgbToCss(c: Rgb): string {
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}

function rgbaToCss(c: Rgb, alpha: number): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha.toFixed(3)})`
}

function blendPalette(a: PaletteStop, b: PaletteStop, t: number, tier: CrashRegimeId): ThermalPalette {
  const k = clamp(t, 0, 1)
  const glow = lerpRgb(a.glow, b.glow, k)
  const coreStart = lerpRgb(a.coreStart, b.coreStart, k)
  const coreMid = lerpRgb(a.coreMid, b.coreMid, k)
  const coreEnd = lerpRgb(a.coreEnd, b.coreEnd, k)
  const areaMid = lerpRgb(a.areaMid, b.areaMid, k)
  const flameOuter = lerpRgb(a.flameOuter, b.flameOuter, k)
  const flameInner = lerpRgb(a.flameInner, b.flameInner, k)
  const sparkPrimary = lerpRgb(a.sparkPrimary, b.sparkPrimary, k)
  const sparkSecondary = lerpRgb(a.sparkSecondary, b.sparkSecondary, k)
  const areaTopAlpha = a.areaTopAlpha + (b.areaTopAlpha - a.areaTopAlpha) * k
  const areaMidAlpha = a.areaMidAlpha + (b.areaMidAlpha - a.areaMidAlpha) * k
  const ambientAlpha = a.ambientAlpha + (b.ambientAlpha - a.ambientAlpha) * k

  return {
    tier,
    glowHex: rgbToNumber(glow),
    coreStart: rgbToCss(coreStart),
    coreMid: rgbToCss(coreMid),
    coreEnd: rgbToCss(coreEnd),
    areaTop: rgbaToCss(glow, areaTopAlpha),
    areaMid: rgbaToCss(areaMid, areaMidAlpha),
    ambientTop: rgbaToCss(glow, ambientAlpha),
    auraRgb: glow,
    flameOuter: rgbToNumber(flameOuter),
    flameInner: rgbToNumber(flameInner),
    sparkPrimary: rgbToNumber(sparkPrimary),
    sparkSecondary: rgbToNumber(sparkSecondary),
  }
}

function getThermalPalette(multiplier: number): ThermalPalette {
  const tier = getCrashRegime(multiplier).id
  if (multiplier < 1.8) {
    return blendPalette(REGIME_STOPS.emerald, REGIME_STOPS.emerald, 0, tier)
  }
  if (multiplier < 2.35) {
    return blendPalette(REGIME_STOPS.emerald, REGIME_STOPS.cyan, (multiplier - 1.8) / 0.55, tier)
  }
  if (multiplier < 4.5) {
    return blendPalette(REGIME_STOPS.cyan, REGIME_STOPS.cyan, 0, tier)
  }
  if (multiplier < 5.6) {
    return blendPalette(REGIME_STOPS.cyan, REGIME_STOPS.gold, (multiplier - 4.5) / 1.1, tier)
  }
  if (multiplier < 13.5) {
    return blendPalette(REGIME_STOPS.gold, REGIME_STOPS.gold, 0, tier)
  }
  if (multiplier < 16.5) {
    return blendPalette(REGIME_STOPS.gold, REGIME_STOPS.plasma, (multiplier - 13.5) / 3, tier)
  }
  return blendPalette(REGIME_STOPS.plasma, REGIME_STOPS.plasma, 0, tier)
}

function clipSegmentToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): [number, number, number, number] | null {
  const dx = x1 - x0
  const dy = y1 - y0
  let t0 = 0
  let t1 = 1
  const checks: Array<[number, number]> = [
    [-dx, x0 - minX],
    [dx, maxX - x0],
    [-dy, y0 - minY],
    [dy, maxY - y0],
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-6) {
      if (q < 0) return null
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return null
        if (r > t0) t0 = r
      } else {
        if (r < t0) return null
        if (r < t1) t1 = r
      }
    }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy]
}

function deterministicUnit(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return s - Math.floor(s)
}

function formatAxisMultiplier(val: number): string {
  if (val >= 100) return `${Math.round(val)}×`
  if (val >= 10) return `${val.toFixed(0)}×`
  return `${val.toFixed(1)}×`
}

function niceStep(range: number, targetTicks: number): number {
  const rough = range / Math.max(1, targetTicks)
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(0.001, rough))))
  const frac = rough / pow10
  if (frac <= 1.2) return 1 * pow10
  if (frac <= 2.4) return 2 * pow10
  if (frac <= 5.5) return 5 * pow10
  return 10 * pow10
}

function CrashRecoveryTrajectory({
  stroke,
  tipX,
  tipY,
  isIdle,
}: {
  stroke: string
  tipX: number
  tipY: number
  isIdle: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 640
    const H = 360
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    // Subtle telemetry gridlines
    ctx.strokeStyle = 'rgba(36, 56, 71, 0.58)'
    ctx.lineWidth = 1
    for (const gy of [80, 140, 200, 260, 320]) {
      ctx.beginPath()
      ctx.moveTo(56, gy)
      ctx.lineTo(612, gy)
      ctx.stroke()
    }

    if (!isIdle) {
      const ctrlX = (58 + tipX) * 0.56
      const areaGrad = ctx.createLinearGradient(0, tipY, 0, 320)
      areaGrad.addColorStop(0, `${stroke}48`)
      areaGrad.addColorStop(1, `${stroke}00`)

      ctx.fillStyle = areaGrad
      ctx.beginPath()
      ctx.moveTo(58, 320)
      ctx.quadraticCurveTo(ctrlX, 320, tipX, tipY)
      ctx.lineTo(tipX, 320)
      ctx.closePath()
      ctx.fill()

      ctx.save()
      ctx.strokeStyle = stroke
      ctx.lineWidth = 4
      ctx.lineCap = 'round'
      ctx.shadowColor = stroke
      ctx.shadowBlur = 14
      ctx.beginPath()
      ctx.moveTo(58, 320)
      ctx.quadraticCurveTo(ctrlX, 320, tipX, tipY)
      ctx.stroke()
      ctx.restore()

      // Luminous trajectory head
      const halo = ctx.createRadialGradient(tipX, tipY, 1, tipX, tipY, 14)
      halo.addColorStop(0, stroke)
      halo.addColorStop(1, `${stroke}00`)
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(tipX, tipY, 14, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = stroke
      ctx.beginPath()
      ctx.arc(tipX, tipY, 6.5, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(tipX, tipY, 2.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [stroke, tipX, tipY, isIdle])

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <canvas ref={canvasRef} className="h-full w-full" />
      <div
        className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] backdrop-blur-sm"
        style={{
          borderColor: `${stroke}66`,
          backgroundColor: 'rgba(11, 22, 32, 0.82)',
          color: stroke,
          boxShadow: `0 0 18px ${stroke}33`,
        }}
      >
        <span
          className="h-1.5 w-1.5 animate-pulse rounded-full"
          style={{ backgroundColor: stroke, boxShadow: `0 0 8px ${stroke}` }}
        />
        Live Trajectory Recovery
      </div>
    </div>
  )
}

export function PixiCrashCanvas({
  multiplier = 1,
  running = false,
  crashed = false,
  cashoutFlash = false,
  elapsedSeconds,
  autoTarget,
  popBadges = [],
  className,
  style,
  height = 380,
  maxMultiplier = 1000,
  reducedMotion = false,
}: PixiCrashCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const [contextLost, setContextLost] = useState(false)
  const [recoveryEpoch, setRecoveryEpoch] = useState(0)
  const recoveryAttemptsRef = useRef(0)
  const cashoutRef = useRef(cashoutFlash)
  const crashedRef = useRef(crashed)
  const multiplierRef = useRef(multiplier)
  const runningRef = useRef(running)
  const elapsedPropRef = useRef(elapsedSeconds)
  const autoTargetRef = useRef(autoTarget)
  const maxMultiplierRef = useRef(maxMultiplier)
  const reducedMotionRef = useRef(reducedMotion)
  const liveTipPctRef = useRef<{ x: number; y: number }>({ x: 14, y: 82 })
  const badgeAnchorRef = useRef<Map<string, { xPct: number; yPct: number; sway: number }>>(new Map())

  cashoutRef.current = cashoutFlash
  crashedRef.current = crashed
  multiplierRef.current = multiplier
  runningRef.current = running
  elapsedPropRef.current = elapsedSeconds
  autoTargetRef.current = autoTarget
  maxMultiplierRef.current = maxMultiplier
  reducedMotionRef.current = reducedMotion

  // Snapshot the live curve tip position when each parachute eject badge first spawns
  const activeIds = new Set(popBadges.map((b) => b.id))
  for (const key of Array.from(badgeAnchorRef.current.keys())) {
    if (!activeIds.has(key)) badgeAnchorRef.current.delete(key)
  }
  popBadges.forEach((badge, idx) => {
    if (!badgeAnchorRef.current.has(badge.id)) {
      const hash = badge.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), idx * 17)
      const swayDir = hash % 2 === 0 ? 1 : -1
      badgeAnchorRef.current.set(badge.id, {
        xPct: clamp(liveTipPctRef.current.x, 12, 90),
        yPct: clamp(liveTipPctRef.current.y, 12, 82),
        sway: swayDir * (10 + (hash % 12)),
      })
    }
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let isContextLost = false
    let app: Application | null = null
    let observer: ResizeObserver | null = null
    let ticker: ((ticker: Ticker) => void) | null = null
    let boundCanvas: HTMLCanvasElement | null = null
    let handleContextLost: ((event: Event) => void) | null = null
    let handleContextRestored: (() => void) | null = null
    let recoveryTimer: ReturnType<typeof setTimeout> | null = null
    const shards: BurstShard[] = []
    const sparks: ThrusterSpark[] = []
    const cashoutSparks: ThrusterSpark[] = []

    const mount = async () => {
      const rect = host.getBoundingClientRect()
      const width = Math.max(280, Math.round(rect.width || 680))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(260, Number.parseFloat(height) || 380)
      const isMobileViewport =
        typeof window !== 'undefined' &&
        (window.innerWidth < 768 || (typeof navigator !== 'undefined' && /Mobi|Android/i.test(navigator.userAgent)))
      const dpr = Math.min(isMobileViewport ? 1.5 : 2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application()
      try {
        await instance.init({
          width,
          height: resolvedHeight,
          antialias: true,
          autoDensity: true,
          resolution: dpr,
          backgroundAlpha: 0,
          preference: 'webgl',
          failIfMajorPerformanceCaveat: false,
        })
      } catch {
        if (!disposed) setContextLost(true)
        try {
          instance.destroy(true, { children: true })
        } catch {
          // ignore cleanup failure on failed init
        }
        return
      }
      if (disposed) {
        instance.destroy(true, { children: true })
        return
      }
      app = instance
      setContextLost(false)
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      instance.canvas.style.display = 'block'

      boundCanvas = instance.canvas
      handleContextLost = (event: Event) => {
        event.preventDefault()
        isContextLost = true
        if (!disposed) setContextLost(true)
        try {
          if (instance.ticker.started) instance.ticker.stop()
        } catch {
          // ignore ticker stop errors during context loss
        }
        if (recoveryTimer) {
          clearTimeout(recoveryTimer)
          recoveryTimer = null
        }
        if (!disposed && recoveryAttemptsRef.current < 5) {
          const backoffMs = 420 + recoveryAttemptsRef.current * 140
          recoveryTimer = setTimeout(() => {
            recoveryTimer = null
            if (disposed || !isContextLost) return
            recoveryAttemptsRef.current += 1
            setRecoveryEpoch((epoch) => epoch + 1)
          }, backoffMs)
        }
      }

      handleContextRestored = () => {
        isContextLost = false
        if (recoveryTimer) {
          clearTimeout(recoveryTimer)
          recoveryTimer = null
        }
        if (disposed) return
        recoveryAttemptsRef.current = 0
        setContextLost(false)
        try {
          const next = host.getBoundingClientRect()
          instance.renderer.resize(Math.max(280, Math.round(next.width || width)), resolvedHeight)
          if (!instance.ticker.started) instance.ticker.start()
        } catch {
          if (recoveryAttemptsRef.current < 5) {
            recoveryAttemptsRef.current += 1
            setRecoveryEpoch((epoch) => epoch + 1)
          }
        }
      }

      boundCanvas.addEventListener('webglcontextlost', handleContextLost, false)
      boundCanvas.addEventListener('webglcontextrestored', handleContextRestored, false)

      const sceneRoot = new Container()
      const ambient = new Graphics()
      const speedStreaks = new Graphics()
      const grid = new Graphics()
      const targetGuide = new Graphics()
      const area = new Graphics()
      const line = new Graphics()
      const exhaustLayer = new Container()
      const shockwave = new Graphics()
      const shardLayer = new Container()
      const cashoutSparkLayer = new Container()
      const rocketLayer = new Container()
      const rocketFlame = new Graphics()
      const rocketHull = new Graphics()
      const beacon = new Graphics()
      const axisLabels = new Container()

      // Sleek metallic delta-dart rocket cone geometry (drawn facing +X, rotated along tangent)
      rocketHull
        // Swept tail fins
        .poly([-11, -3, -17, -11, -5, -5])
        .fill({ color: 0x334155, alpha: 0.96 })
        .poly([-11, 3, -17, 11, -5, 5])
        .fill({ color: 0x334155, alpha: 0.96 })
        // Nozzle collar
        .roundRect(-14, -4.2, 5, 8.4, 2)
        .fill({ color: 0x1e293b, alpha: 1 })
        // Main aerodynamic fuselage dart
        .poly([16, 0, 4, -6.5, -11, -4.8, -11, 4.8, 4, 6.5])
        .fill({ color: 0xe2e8f0, alpha: 1 })
        // Upper metallic specular highlight
        .poly([15, -0.5, 4, -5.6, -10, -4, -10, -0.5])
        .fill({ color: 0xffffff, alpha: 0.55 })
        // Fuselage outline
        .poly([16, 0, 4, -6.5, -11, -4.8, -11, 4.8, 4, 6.5])
        .stroke({ color: 0x94a3b8, width: 1.1, alpha: 0.9 })
        // Glowing cockpit canopy
        .ellipse(4.5, 0, 4.4, 2.3)
        .fill({ color: 0x38bdf8, alpha: 0.95 })
        .ellipse(5.5, -0.6, 2.1, 0.9)
        .fill({ color: 0xe0f2fe, alpha: 0.95 })

      rocketLayer.addChild(rocketFlame, rocketHull)
      rocketLayer.visible = false

      sceneRoot.addChild(
        ambient,
        speedStreaks,
        grid,
        axisLabels,
        targetGuide,
        area,
        line,
        exhaustLayer,
        shockwave,
        shardLayer,
        cashoutSparkLayer,
        beacon,
        rocketLayer,
      )
      instance.stage.addChild(sceneRoot)

      const yLabels = Array.from({ length: 6 }, () => {
        const label = new Text({
          text: '',
          style: {
            fill: 0x7f94a8,
            fontSize: 11,
            fontWeight: '700',
            fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
          },
        })
        label.anchor.set(1, 0.5)
        axisLabels.addChild(label)
        return label
      })

      const xLabels = Array.from({ length: 6 }, () => {
        const label = new Text({
          text: '',
          style: {
            fill: 0x7f94a8,
            fontSize: 11,
            fontWeight: '700',
            fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
          },
        })
        label.anchor.set(0.5, 0)
        axisLabels.addChild(label)
        return label
      })

      const targetTag = new Text({
        text: '',
        style: {
          fill: 0x38bdf8,
          fontSize: 10,
          fontWeight: '700',
          fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
        },
      })
      targetTag.anchor.set(1, 1)
      axisLabels.addChild(targetTag)

      // Deterministic crash debris shard pool (28 shards)
      for (let i = 0; i < 28; i += 1) {
        const graphic = new Graphics()
        if (i % 3 === 0) {
          graphic
            .poly([-3.5, 0, 0, -2, 4, 0, 0, 2])
            .fill({ color: 0xffd1dc, alpha: 0.98 })
        } else {
          graphic
            .circle(0, 0, 1.8 + (i % 4) * 0.9)
            .fill({ color: i % 2 === 0 ? 0xed4163 : 0xf97316, alpha: 0.95 })
        }
        graphic.visible = false
        shardLayer.addChild(graphic)
        shards.push({ graphic, x: 0, y: 0, vx: 0, vy: 0, rotSpeed: 0, life: 1, maxLife: 0.72 })
      }

      // Deterministic thruster exhaust spark pool (36 particles)
      for (let i = 0; i < 36; i += 1) {
        const graphic = new Graphics()
          .circle(0, 0, 2.2)
          .fill({ color: 0xffffff, alpha: 1 })
        graphic.visible = false
        exhaustLayer.addChild(graphic)
        sparks.push({
          graphic,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: 1,
          maxLife: 0.42,
          tint: 0x4ade80,
          baseScale: 1,
        })
      }

      // Deterministic cashout celebration spark pool (20 particles)
      for (let i = 0; i < 20; i += 1) {
        const graphic = new Graphics()
          .poly([0, -3.4, 2.4, 0, 0, 3.4, -2.4, 0])
          .fill({ color: 0xffffff, alpha: 1 })
        graphic.visible = false
        cashoutSparkLayer.addChild(graphic)
        cashoutSparks.push({
          graphic,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: 1,
          maxLife: 0.65,
          tint: 0xfde047,
          baseScale: 1,
        })
      }

      let clock = 0
      let streakPhase = 0
      let internalFlightTime = 0
      let crashTimer = 0
      let crashShakeTimer = 1
      let cashoutTimer = 1
      let cashoutShakeTimer = 1
      let cashoutOrigin = { x: 0, y: 0, mult: 1 }
      let previousCrash = crashedRef.current
      let previousCashout = cashoutRef.current
      let previousRunning = runningRef.current
      let smoothMaxY = 2.2
      let smoothMaxX = 8
      let sparkCursor = 0
      let sparkEmitAccum = 0
      let emitSeed = 1

      const tick = (currentTicker: Ticker) => {
        if (isContextLost || disposed) return
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000)
        clock += delta

        const w = instance.renderer.width / dpr
        const h = instance.renderer.height / dpr
        const padLeft = 58
        const padRight = 26
        const padTop = 26
        const padBottom = 38
        const chartW = Math.max(80, w - padLeft - padRight)
        const chartH = Math.max(80, h - padTop - padBottom)
        const baseline = h - padBottom

        const isRunning = runningRef.current
        const isCrashed = crashedRef.current
        const isCashout = cashoutRef.current
        const rawM = clamp(Number.isFinite(multiplierRef.current) ? multiplierRef.current : 1, 1, maxMultiplierRef.current)
        const isIdle = !isRunning && !isCrashed && rawM <= 1.005
        const thermal = getThermalPalette(rawM)

        // Track flight time cleanly
        if (isRunning && !previousRunning) {
          internalFlightTime = 0
        }
        if (isIdle) {
          internalFlightTime = 0
        } else if (isRunning && !isCrashed) {
          internalFlightTime += delta
        }
        previousRunning = isRunning

        const flightSeconds =
          typeof elapsedPropRef.current === 'number' && Number.isFinite(elapsedPropRef.current)
            ? Math.max(0, elapsedPropRef.current)
            : internalFlightTime

        // Dynamic smooth Y-axis scale (1.0x -> 2.2x when idle, scaling smoothly as multiplier climbs)
        const desiredMaxY = isIdle ? 2.2 : Math.max(2.2, 1 + (rawM - 1) * 1.24)
        const desiredMaxX = isIdle ? 8 : Math.max(8, flightSeconds * 1.18)
        const lerpRate = reducedMotionRef.current ? 1 : clamp(delta * 9, 0.08, 1)
        smoothMaxY += (desiredMaxY - smoothMaxY) * lerpRate
        smoothMaxX += (desiredMaxX - smoothMaxX) * lerpRate

        const maxY = Math.max(2.2, smoothMaxY)
        const maxX = Math.max(8, smoothMaxX)

        const tipProgressX = isIdle ? 0 : clamp(flightSeconds / maxX, 0.015, 0.92)
        const tipProgressY = isIdle ? 0 : clamp((rawM - 1) / Math.max(0.001, maxY - 1), 0, 0.94)
        const tipX = padLeft + chartW * tipProgressX
        const tipY = baseline - chartH * tipProgressY

        if (isCrashed && !previousCrash) {
          crashTimer = 0
          crashShakeTimer = 0
          for (let i = 0; i < shards.length; i += 1) {
            const s = shards[i]
            const angle = (i / shards.length) * Math.PI * 2 + (deterministicUnit(i * 7 + rawM * 13) - 0.5) * 0.32
            const speed = 90 + deterministicUnit(i * 19 + 5) * 195
            s.x = tipX
            s.y = tipY
            s.vx = Math.cos(angle) * speed
            s.vy = Math.sin(angle) * speed
            s.rotSpeed = (i % 2 === 0 ? 1 : -1) * (4 + (i % 5) * 2)
            s.life = 0
            s.maxLife = 0.48 + (i % 5) * 0.11
            s.graphic.visible = true
          }
        }
        if (isCrashed) crashTimer += delta
        if (crashShakeTimer < 0.45) crashShakeTimer += delta
        previousCrash = isCrashed

        if (isCashout && !previousCashout) {
          cashoutTimer = 0
          cashoutShakeTimer = 0
          cashoutOrigin = { x: tipX, y: tipY, mult: rawM }
          const bigWinCashout = rawM >= 5
          for (let i = 0; i < cashoutSparks.length; i += 1) {
            const sp = cashoutSparks[i]
            const angle = (i / cashoutSparks.length) * Math.PI * 2 + (deterministicUnit(i * 11 + rawM * 5) - 0.5) * 0.25
            const speed = (bigWinCashout ? 115 : 80) + deterministicUnit(i * 23 + 3) * (bigWinCashout ? 165 : 110)
            sp.x = tipX
            sp.y = tipY
            sp.vx = Math.cos(angle) * speed
            sp.vy = Math.sin(angle) * speed
            sp.life = 0
            sp.maxLife = (bigWinCashout ? 0.52 : 0.38) + deterministicUnit(i * 17) * 0.22
            sp.tint = i % 3 === 0 ? 0xffffff : bigWinCashout || i % 2 === 0 ? 0xfbbf24 : 0x00e701
            sp.baseScale = (bigWinCashout ? 1.15 : 0.85) + deterministicUnit(i * 29) * 0.6
            sp.graphic.tint = sp.tint
            sp.graphic.visible = !reducedMotionRef.current
          }
        }
        if (cashoutTimer < 0.82) cashoutTimer += delta
        if (cashoutShakeTimer < 0.38) cashoutShakeTimer += delta
        previousCashout = isCashout

        // Deterministic damped micro screen-shake on crash burst OR cashout win
        if (!reducedMotionRef.current) {
          let shakeX = 0
          let shakeY = 0
          if (crashShakeTimer < 0.42) {
            const decay = Math.exp(-crashShakeTimer * 9.5) * (1 - crashShakeTimer / 0.42)
            shakeX += Math.sin(crashShakeTimer * 74 + 0.4) * 7.5 * decay
            shakeY += Math.cos(crashShakeTimer * 61 + 1.1) * 5.2 * decay
          }
          if (cashoutShakeTimer < 0.34) {
            const amp = cashoutOrigin.mult >= 15 ? 6.5 : cashoutOrigin.mult >= 5 ? 5.2 : cashoutOrigin.mult >= 2 ? 3.0 : 1.8
            const decay = Math.exp(-cashoutShakeTimer * 10.5) * (1 - cashoutShakeTimer / 0.34)
            shakeX += Math.sin(cashoutShakeTimer * 66 + 0.8) * amp * decay
            shakeY += Math.cos(cashoutShakeTimer * 52 + 0.3) * (amp * 0.72) * decay
          }
          sceneRoot.position.set(shakeX, shakeY)
        } else if (sceneRoot.x !== 0 || sceneRoot.y !== 0) {
          sceneRoot.position.set(0, 0)
        }

        const pulse = 0.5 + 0.5 * Math.sin(clock * 7.5)

        // Escalating Multiplier Regime Aura backdrop wash + dynamic halo following the rocket
        ambient.clear()
        const washGrad = new FillGradient({
          type: 'linear',
          start: { x: 0, y: padTop },
          end: { x: 0, y: baseline },
          colorStops: isCrashed
            ? [
                { offset: 0, color: 'rgba(237, 65, 99, 0.18)' },
                { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
              ]
            : isRunning
              ? [
                  { offset: 0, color: thermal.ambientTop },
                  { offset: 0.55, color: rgbaToCss(thermal.auraRgb, 0.04) },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ]
              : [
                  { offset: 0, color: 'rgba(20, 117, 225, 0.045)' },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ],
          textureSpace: 'global',
        })
        ambient.roundRect(padLeft, padTop, chartW, chartH, 10).fill(washGrad)

        // Subtle regime bloom concentric rings centered on the live rocket position
        if (isRunning && !isCrashed) {
          const regimeBoost = rawM >= 15 ? 1.55 : rawM >= 5 ? 1.32 : rawM >= 2 ? 1.12 : 0.92
          ambient
            .circle(tipX, tipY, (62 + pulse * 14) * regimeBoost)
            .fill({ color: thermal.glowHex, alpha: 0.045 + pulse * 0.025 })
          ambient
            .circle(tipX, tipY, (32 + pulse * 8) * regimeBoost)
            .fill({ color: thermal.glowHex, alpha: 0.075 + pulse * 0.035 })
        }

        // Accelerating Cinema Speed Streak Lines past 2x / 5x / 10x / 50x
        speedStreaks.clear()
        if (isRunning && !isCrashed) {
          const streakCount = rawM >= 50 ? 34 : rawM >= 10 ? 24 : rawM >= 5 ? 16 : rawM >= 2 ? 10 : 4
          const streakVelocity = rawM >= 50 ? 520 : rawM >= 10 ? 355 : rawM >= 5 ? 245 : rawM >= 2 ? 160 : 78
          const streakLenBase = rawM >= 50 ? 64 : rawM >= 10 ? 44 : rawM >= 5 ? 30 : rawM >= 2 ? 20 : 12
          const streakAlphaBase = rawM >= 50 ? 0.44 : rawM >= 10 ? 0.32 : rawM >= 5 ? 0.24 : rawM >= 2 ? 0.16 : 0.08
          const streakAngle = rawM >= 10 ? 0.42 : rawM >= 5 ? 0.36 : 0.28
          const dirX = -Math.cos(streakAngle)
          const dirY = Math.sin(streakAngle)
          if (!reducedMotionRef.current) {
            streakPhase += delta * streakVelocity
          }

          const wrapW = chartW + 140
          const wrapH = chartH + 100
          for (let i = 0; i < streakCount; i += 1) {
            const u0 = deterministicUnit(i * 13.7 + 1.3)
            const v0 = deterministicUnit(i * 29.1 + 4.7)
            const speedMul = 0.72 + deterministicUnit(i * 7.9 + 2.1) * 0.65
            const len = streakLenBase * (0.65 + deterministicUnit(i * 19.3) * 0.85)
            const travel = streakPhase * speedMul
            const rawX = ((u0 * wrapW + dirX * travel) % wrapW + wrapW) % wrapW
            const rawY = ((v0 * wrapH + dirY * travel) % wrapH + wrapH) % wrapH
            const sx = padLeft - 40 + rawX
            const sy = padTop - 30 + rawY
            const ex = sx - dirX * len
            const ey = sy - dirY * len
            const clipped = clipSegmentToRect(sx, sy, ex, ey, padLeft + 2, padTop + 2, padLeft + chartW - 2, baseline - 2)
            if (!clipped) continue
            const [cx0, cy0, cx1, cy1] = clipped
            const isHotCore = rawM >= 10 && i % 4 === 0
            speedStreaks
              .moveTo(cx0, cy0)
              .lineTo(cx1, cy1)
              .stroke({
                color: isHotCore ? 0xffffff : i % 3 === 0 ? thermal.sparkSecondary : thermal.glowHex,
                alpha: clamp(streakAlphaBase * (0.65 + deterministicUnit(i * 5.3) * 0.65), 0.05, 0.72),
                width: isHotCore ? 1.8 : rawM >= 50 ? 1.5 : 1.15,
                cap: 'round',
              })
          }
        }

        // Coordinate Gridlines & Dynamic Axis Ticks
        grid.clear()

        const yRange = maxY - 1
        const yStep = yRange <= 1.5 ? 0.4 : niceStep(yRange, 4)
        for (let i = 0; i < yLabels.length; i += 1) {
          const val = 1 + i * yStep
          if (val > maxY + 0.001) {
            yLabels[i].visible = false
            continue
          }
          const ratio = (val - 1) / Math.max(0.001, maxY - 1)
          const y = baseline - chartH * ratio
          yLabels[i].visible = true
          yLabels[i].text = formatAxisMultiplier(val)
          yLabels[i].position.set(padLeft - 10, y)
          grid.moveTo(padLeft, y).lineTo(padLeft + chartW, y).stroke({
            color: i === 0 ? 0x3b5364 : 0x243847,
            alpha: i === 0 ? 0.9 : 0.6,
            width: i === 0 ? 1.5 : 1,
          })
        }

        const xStep = maxX <= 9 ? 2 : niceStep(maxX, 4)
        for (let i = 0; i < xLabels.length; i += 1) {
          const sec = i * xStep
          if (sec > maxX + 0.01) {
            xLabels[i].visible = false
            continue
          }
          const ratio = sec / maxX
          const x = padLeft + chartW * ratio
          xLabels[i].visible = true
          xLabels[i].text = `${Math.round(sec)}s`
          xLabels[i].position.set(x, baseline + 10)
          grid.moveTo(x, padTop).lineTo(x, baseline).stroke({
            color: i === 0 ? 0x3b5364 : 0x243847,
            alpha: i === 0 ? 0.9 : 0.45,
            width: i === 0 ? 1.5 : 1,
          })
        }

        // Subtle auto-target horizontal dashed guide line
        targetGuide.clear()
        const targetVal = autoTargetRef.current
        if (targetVal && Number.isFinite(targetVal) && targetVal > 1.05 && targetVal <= maxY * 0.98) {
          const ratio = (targetVal - 1) / Math.max(0.001, maxY - 1)
          const ty = baseline - chartH * ratio
          const dashLen = 6
          const gapLen = 5
          for (let dx = padLeft; dx < padLeft + chartW; dx += dashLen + gapLen) {
            targetGuide
              .moveTo(dx, ty)
              .lineTo(Math.min(padLeft + chartW, dx + dashLen), ty)
              .stroke({ color: 0x38bdf8, alpha: 0.38, width: 1.25 })
          }
          targetTag.visible = true
          targetTag.text = `TARGET ${targetVal.toFixed(2)}×`
          targetTag.position.set(padLeft + chartW - 4, ty - 4)
        } else {
          targetTag.visible = false
        }

        area.clear()
        line.clear()
        beacon.clear()
        shockwave.clear()

        const tipXPct = (tipX / w) * 100
        const tipYPct = (tipY / h) * 100
        liveTipPctRef.current = { x: tipXPct, y: tipYPct }

        if (wrapperRef.current) {
          wrapperRef.current.style.setProperty('--crash-tip-x', `${tipXPct.toFixed(2)}%`)
          wrapperRef.current.style.setProperty('--crash-tip-y', `${tipYPct.toFixed(2)}%`)
        }

        if (isIdle) {
          rocketLayer.visible = false
          beacon.circle(padLeft, baseline, 11 + pulse * 4).fill({ color: 0x00e701, alpha: 0.14 + pulse * 0.08 })
          beacon.circle(padLeft, baseline, 5.5).fill({ color: 0x00e701, alpha: 0.92 })
          beacon.circle(padLeft, baseline, 2.5).fill({ color: 0xffffff, alpha: 0.95 })
        } else {
          const steps = 68
          const pts: Array<{ x: number; y: number }> = []
          for (let i = 0; i <= steps; i += 1) {
            const u = i / steps
            const x = padLeft + (tipX - padLeft) * u
            const yNorm = Math.pow(u, 2.05)
            const y = baseline - (baseline - tipY) * yNorm
            pts.push({ x, y })
          }

          // Translucent area fill underneath the parabola
          const areaGrad = new FillGradient({
            type: 'linear',
            start: { x: 0, y: tipY },
            end: { x: 0, y: baseline },
            colorStops: isCrashed
              ? [
                  { offset: 0, color: 'rgba(237, 65, 99, 0.30)' },
                  { offset: 0.65, color: 'rgba(237, 65, 99, 0.09)' },
                  { offset: 1, color: 'rgba(237, 65, 99, 0.0)' },
                ]
              : [
                  { offset: 0, color: thermal.areaTop },
                  { offset: 0.55, color: thermal.areaMid },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ],
            textureSpace: 'global',
          })

          area.moveTo(padLeft, baseline)
          for (const pt of pts) area.lineTo(pt.x, pt.y)
          area.lineTo(tipX, baseline).closePath().fill(areaGrad)

          // Glowing Multi-Layer Plasma Rocket Trail
          const lineGrad = new FillGradient({
            type: 'linear',
            start: { x: padLeft, y: baseline },
            end: { x: tipX, y: tipY },
            colorStops: isCrashed
              ? [
                  { offset: 0, color: '#be123c' },
                  { offset: 1, color: '#fb7185' },
                ]
              : [
                  { offset: 0, color: thermal.coreStart },
                  { offset: 0.62, color: thermal.coreMid },
                  { offset: 1, color: thermal.coreEnd },
                ],
            textureSpace: 'global',
          })

          const glowColor = isCrashed ? 0xed4163 : thermal.glowHex
          const trailBoost = rawM >= 15 ? 1.25 : rawM >= 5 ? 1.15 : rawM >= 2 ? 1.06 : 1

          // Layer 1: Wide outer ionized plasma bloom
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({
            color: glowColor,
            alpha: (0.11 + pulse * 0.045) * trailBoost,
            width: 24 * trailBoost,
            cap: 'round',
            join: 'round',
          })

          // Layer 2: Secondary plasma sheath
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({
            color: glowColor,
            alpha: 0.28 + pulse * 0.06,
            width: 12 * trailBoost,
            cap: 'round',
            join: 'round',
          })

          // Layer 3: Crisp gradient plasma core
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ fill: lineGrad, width: 4.2, cap: 'round', join: 'round' })

          // Layer 4: White-hot inner leading filament along upper 55% of curve
          if (!isCrashed) {
            const leadStart = Math.floor(pts.length * 0.45)
            line.moveTo(pts[leadStart].x, pts[leadStart].y)
            for (let i = leadStart + 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
            line.stroke({ color: 0xffffff, alpha: 0.62 + pulse * 0.26, width: 1.7, cap: 'round', join: 'round' })
          }

          // Compute exact tangent angle at curve tip for the rocket cone
          const tangentDx = Math.max(18, tipX - padLeft)
          const tangentDy = -(baseline - tipY) * 2.05
          const rocketAngle = Math.atan2(tangentDy, tangentDx)

          if (!isCrashed) {
            rocketLayer.visible = true
            rocketLayer.position.set(tipX, tipY)
            rocketLayer.rotation = rocketAngle

            // Multi-layer animated plasma thruster plume behind nozzle
            const tierScale =
              thermal.tier === 'plasma' ? 1.48 : thermal.tier === 'gold' ? 1.28 : thermal.tier === 'cyan' ? 1.12 : 1
            const flameLen = (15 + pulse * 10) * tierScale
            const flameWidth = (4.8 + pulse * 1.5) * (0.95 + tierScale * 0.08)
            rocketFlame.clear()
            rocketFlame
              .poly([-11, -flameWidth * 1.45, -12 - flameLen * 1.25, 0, -11, flameWidth * 1.45])
              .fill({ color: thermal.glowHex, alpha: 0.28 })
              .poly([-12, -flameWidth, -12 - flameLen, 0, -12, flameWidth])
              .fill({ color: thermal.flameOuter, alpha: 0.78 })
              .poly([-12, -flameWidth * 0.5, -12 - flameLen * 0.64, 0, -12, flameWidth * 0.5])
              .fill({ color: thermal.flameInner, alpha: 0.98 })

            // Plasma aura around rocket nose
            beacon.circle(tipX, tipY, 22 + pulse * 8).fill({ color: glowColor, alpha: 0.16 + pulse * 0.08 })
            if (isCashout) {
              beacon.circle(tipX, tipY, 28 + pulse * 9).stroke({ color: 0xffce00, width: 2.5, alpha: 0.9 })
            }

            // Emit deterministic thruster exhaust sparks while running
            if (isRunning && !reducedMotionRef.current) {
              sparkEmitAccum += delta
              const emitInterval =
                thermal.tier === 'plasma' ? 0.014 : thermal.tier === 'gold' ? 0.02 : thermal.tier === 'cyan' ? 0.024 : 0.028
              while (sparkEmitAccum >= emitInterval) {
                sparkEmitAccum -= emitInterval
                const sp = sparks[sparkCursor % sparks.length]
                sparkCursor += 1
                emitSeed += 1
                const nozzleOffset = 14
                const exhaustAngle = rocketAngle + Math.PI + (deterministicUnit(emitSeed * 3.7) - 0.5) * 0.62
                const speed = (78 + deterministicUnit(emitSeed * 11.3) * 115) * tierScale
                sp.x = tipX - Math.cos(rocketAngle) * nozzleOffset
                sp.y = tipY - Math.sin(rocketAngle) * nozzleOffset
                sp.vx = Math.cos(exhaustAngle) * speed
                sp.vy = Math.sin(exhaustAngle) * speed
                sp.life = 0
                sp.maxLife = 0.28 + deterministicUnit(emitSeed * 5.9) * 0.22
                sp.tint = emitSeed % 3 === 0 ? thermal.sparkSecondary : thermal.sparkPrimary
                sp.baseScale = 0.72 + deterministicUnit(emitSeed * 9.1) * 0.92
                sp.graphic.tint = sp.tint
                sp.graphic.visible = true
              }
            }
          } else {
            rocketLayer.visible = false
            // Dramatic expanding triple shockwave rings + debris blast flash on crash
            const t1 = clamp(crashTimer / 0.68, 0, 1)
            const t2 = clamp((crashTimer - 0.08) / 0.76, 0, 1)
            const t3 = clamp((crashTimer - 0.16) / 0.82, 0, 1)
            const flashAlpha = clamp(1 - crashTimer * 4.2, 0, 1)

            if (flashAlpha > 0) {
              shockwave.circle(tipX, tipY, 34 + (1 - flashAlpha) * 44).fill({
                color: 0xffd1dc,
                alpha: flashAlpha * 0.52,
              })
              shockwave.circle(tipX, tipY, 18 + (1 - flashAlpha) * 26).fill({
                color: 0xffffff,
                alpha: flashAlpha * 0.72,
              })
            }

            if (t1 < 1) {
              const r1 = 12 + t1 * (reducedMotionRef.current ? 42 : 128)
              shockwave.circle(tipX, tipY, r1).stroke({
                color: 0xed4163,
                width: 4 * (1 - t1 * 0.65),
                alpha: (1 - t1) * 0.95,
              })
              shockwave.circle(tipX, tipY, r1 * 0.62).fill({
                color: 0xed4163,
                alpha: (1 - t1) * 0.22,
              })
            }

            if (t2 > 0 && t2 < 1 && !reducedMotionRef.current) {
              const r2 = 8 + t2 * 168
              shockwave.circle(tipX, tipY, r2).stroke({
                color: 0xf97316,
                width: 2.5 * (1 - t2 * 0.5),
                alpha: (1 - t2) * 0.78,
              })
            }

            if (t3 > 0 && t3 < 1 && !reducedMotionRef.current) {
              const r3 = 16 + t3 * 204
              shockwave.circle(tipX, tipY, r3).stroke({
                color: 0xffd1dc,
                width: 1.5,
                alpha: (1 - t3) * 0.48,
              })
            }

            beacon.circle(tipX, tipY, 6.5).fill({ color: 0xed4163, alpha: 0.95 })
            beacon.circle(tipX, tipY, 3).fill({ color: 0xffe4e6, alpha: 0.98 })
          }
        }

        // Expanding golden/emerald shockwave rings on cashout win (extra intense for >= 5x big cashouts)
        if (cashoutTimer < 0.78) {
          const isBigCashout = cashoutOrigin.mult >= 5
          const primaryRingColor = isBigCashout ? 0xffce00 : 0x00e701
          const secondaryRingColor = isBigCashout ? 0xffffff : 0xfbbf24
          const ct1 = clamp(cashoutTimer / 0.62, 0, 1)
          const ct2 = clamp((cashoutTimer - 0.1) / 0.68, 0, 1)
          const flashA = clamp(1 - cashoutTimer * 4.5, 0, 1)

          if (flashA > 0) {
            shockwave.circle(cashoutOrigin.x, cashoutOrigin.y, 26 + (1 - flashA) * 38).fill({
              color: primaryRingColor,
              alpha: flashA * (isBigCashout ? 0.46 : 0.34),
            })
          }
          if (ct1 < 1) {
            const maxR1 = reducedMotionRef.current ? 46 : isBigCashout ? 172 : 122
            const r1 = 10 + ct1 * maxR1
            shockwave.circle(cashoutOrigin.x, cashoutOrigin.y, r1).stroke({
              color: primaryRingColor,
              width: (isBigCashout ? 4.2 : 3.2) * (1 - ct1 * 0.6),
              alpha: (1 - ct1) * 0.95,
            })
          }
          if (ct2 > 0 && ct2 < 1 && !reducedMotionRef.current) {
            const r2 = 12 + ct2 * (isBigCashout ? 216 : 154)
            shockwave.circle(cashoutOrigin.x, cashoutOrigin.y, r2).stroke({
              color: secondaryRingColor,
              width: isBigCashout ? 2.6 : 1.8,
              alpha: (1 - ct2) * (isBigCashout ? 0.85 : 0.62),
            })
          }
        }

        // Update deterministic thruster exhaust spark pool
        for (let i = 0; i < sparks.length; i += 1) {
          const sp = sparks[i]
          if (!sp.graphic.visible) continue
          sp.life += delta
          if (sp.life >= sp.maxLife || isIdle) {
            sp.graphic.visible = false
            continue
          }
          sp.x += sp.vx * delta
          sp.y += sp.vy * delta
          sp.vy += 38 * delta
          const ratio = clamp(sp.life / sp.maxLife, 0, 1)
          sp.graphic.position.set(sp.x, sp.y)
          sp.graphic.alpha = (1 - ratio) * 0.9
          sp.graphic.scale.set(sp.baseScale * (1 - ratio * 0.72))
        }

        // Update deterministic cashout celebration sparks
        for (let i = 0; i < cashoutSparks.length; i += 1) {
          const sp = cashoutSparks[i]
          if (!sp.graphic.visible) continue
          sp.life += delta
          if (sp.life >= sp.maxLife) {
            sp.graphic.visible = false
            continue
          }
          sp.x += sp.vx * delta
          sp.y += sp.vy * delta
          sp.vy += 90 * delta
          const ratio = clamp(sp.life / sp.maxLife, 0, 1)
          sp.graphic.position.set(sp.x, sp.y)
          sp.graphic.rotation = ratio * 4.5
          sp.graphic.alpha = (1 - ratio) * 0.95
          sp.graphic.scale.set(sp.baseScale * (1 - ratio * 0.6))
        }

        // Update bust shatter debris shards
        for (let i = 0; i < shards.length; i += 1) {
          const s = shards[i]
          if (!s.graphic.visible) continue
          s.life += delta
          if (s.life >= s.maxLife || !isCrashed) {
            s.graphic.visible = false
            continue
          }
          s.x += s.vx * delta
          s.y += s.vy * delta
          s.vy += 155 * delta
          const ratio = clamp(s.life / s.maxLife, 0, 1)
          s.graphic.position.set(s.x, s.y)
          s.graphic.rotation += s.rotSpeed * delta
          s.graphic.alpha = 1 - ratio
          s.graphic.scale.set(1 - ratio * 0.5)
        }
      }

      ticker = tick
      instance.ticker.add(tick)
      observer = new ResizeObserver(() => {
        if (!app || disposed || isContextLost) return
        const next = host.getBoundingClientRect()
        app.renderer.resize(Math.max(280, Math.round(next.width || width)), resolvedHeight)
      })
      observer.observe(host)
    }

    void mount()
    return () => {
      disposed = true
      if (recoveryTimer) {
        clearTimeout(recoveryTimer)
        recoveryTimer = null
      }
      if (boundCanvas) {
        if (handleContextLost) boundCanvas.removeEventListener('webglcontextlost', handleContextLost, false)
        if (handleContextRestored) boundCanvas.removeEventListener('webglcontextrestored', handleContextRestored, false)
        boundCanvas = null
      }
      observer?.disconnect()
      if (app && ticker) app.ticker.remove(ticker)
      app?.destroy(true, { children: true, texture: false })
      app = null
      host.replaceChildren()
    }
  }, [height, recoveryEpoch])

  const isIdle = !running && !crashed && multiplier <= 1.005
  const regime = getCrashRegime(multiplier)
  const thermalTier = regime.id

  const multiplierTextClass = crashed
    ? 'text-[var(--accent-danger)] drop-shadow-[0_0_30px_rgba(237,65,99,0.65)]'
    : cashoutFlash
      ? 'text-[var(--accent-gold)] drop-shadow-[0_0_28px_rgba(255,206,0,0.52)]'
      : running
        ? thermalTier === 'plasma'
          ? 'text-[#f5d0fe] drop-shadow-[0_0_36px_rgba(232,121,249,0.72)]'
          : thermalTier === 'gold'
            ? 'text-[#fef08a] drop-shadow-[0_0_32px_rgba(251,191,36,0.62)]'
            : thermalTier === 'cyan'
              ? 'text-[#e0f2fe] drop-shadow-[0_0_32px_rgba(34,211,238,0.62)]'
              : 'text-white drop-shadow-[0_0_30px_rgba(0,231,1,0.48)]'
        : 'text-white/95 drop-shadow-[0_4px_20px_rgba(0,0,0,0.45)]'

  const regimeBorderAuraClass = crashed
    ? 'border-[var(--accent-danger)]/60 shadow-[inset_0_0_36px_rgba(237,65,99,0.22),0_0_24px_rgba(237,65,99,0.18)]'
    : cashoutFlash
      ? 'border-[var(--accent-gold)]/70 shadow-[inset_0_0_36px_rgba(255,206,0,0.24),0_0_28px_rgba(255,206,0,0.22)]'
      : running
        ? thermalTier === 'plasma'
          ? 'border-fuchsia-400/65 shadow-[inset_0_0_44px_rgba(217,70,239,0.26),0_0_30px_rgba(217,70,239,0.22)]'
          : thermalTier === 'gold'
            ? 'border-amber-400/60 shadow-[inset_0_0_38px_rgba(251,191,36,0.22),0_0_26px_rgba(251,191,36,0.18)]'
            : thermalTier === 'cyan'
              ? 'border-cyan-400/55 shadow-[inset_0_0_34px_rgba(34,211,238,0.18),0_0_24px_rgba(34,211,238,0.16)]'
              : 'border-[var(--accent-primary)]/45 shadow-[inset_0_0_30px_rgba(0,231,1,0.14)]'
        : 'border-[var(--border)]'

  const fallbackStroke = crashed ? '#ed4163' : regime.accentHex
  const fallbackTipX = isIdle ? 58 : clamp(58 + Math.min(1, Math.log10(Math.max(1, multiplier)) / 1.4) * 520, 90, 595)
  const fallbackTipY = isIdle ? 320 : clamp(320 - Math.min(1, Math.log10(Math.max(1, multiplier)) / 1.4) * 245, 56, 305)

  return (
    <div
      ref={wrapperRef}
      className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-canvas)] transition-all duration-300 ${regimeBorderAuraClass} ${className ?? ''}`}
      style={{
        width: '100%',
        height,
        minHeight: 280,
        ['--crash-tip-x' as string]: '12%',
        ['--crash-tip-y' as string]: '86%',
        ...style,
      }}
      aria-label="Crash live parabolic multiplier chart"
    >
      <div ref={hostRef} className="h-full w-full" />

      {/* Resilient Canvas/CSS Glowing Recovery Trajectory Banner when WebGL Context is Recovering */}
      {contextLost && (
        <CrashRecoveryTrajectory
          stroke={fallbackStroke}
          tipX={fallbackTipX}
          tipY={fallbackTipY}
          isIdle={isIdle}
        />
      )}

      {/* Brief Crimson Debris Flash Vignette on Crash */}
      <AnimatePresence>
        {crashed && !reducedMotion && (
          <motion.div
            key="crash-flash-vignette"
            initial={{ opacity: 0.72 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.48, ease: 'easeOut' }}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-2xl bg-[radial-gradient(circle_at_center,rgba(255,140,165,0.22),rgba(237,65,99,0.34)_85%)]"
          />
        )}
      </AnimatePresence>

      {/* Brief Golden/Emerald Cashout Burst Vignette */}
      <AnimatePresence>
        {cashoutFlash && !reducedMotion && (
          <motion.div
            key="cashout-flash-vignette"
            initial={{ opacity: 0.65 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: 'easeOut' }}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-2xl bg-[radial-gradient(circle_at_center,rgba(255,206,0,0.24),rgba(0,231,1,0.18)_78%)]"
          />
        )}
      </AnimatePresence>

      {/* Centered GamPo Tabular Multiplier Readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
        <motion.div
          key={crashed ? 'crashed' : cashoutFlash ? 'collected' : 'live'}
          initial={
            crashed && !reducedMotion
              ? { scale: 1.2, opacity: 0.92 }
              : cashoutFlash && !reducedMotion
                ? { scale: 1.1 }
                : false
          }
          animate={
            crashed && !reducedMotion
              ? { scale: [1.16, 0.95, 1.03, 1], x: [0, -7, 7, -4, 4, 0] }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.34 }}
          className="flex flex-col items-center"
        >
          <span
            className={`text-5xl font-black leading-none tracking-tight tabular-nums transition-colors duration-200 sm:text-6xl md:text-7xl ${multiplierTextClass}`}
          >
            {multiplier.toFixed(2)}×
          </span>

          {crashed ? (
            <span className="mt-3 rounded-full border border-[var(--accent-danger)]/55 bg-[var(--accent-danger)]/20 px-4 py-1 text-xs font-black uppercase tracking-[0.18em] text-[#ff9bb0] shadow-[0_0_24px_rgba(237,65,99,0.32)] backdrop-blur-sm">
              CRASHED @ {multiplier.toFixed(2)}×
            </span>
          ) : cashoutFlash ? (
            <span className="mt-3 rounded-full border border-[var(--accent-gold)]/70 bg-[#2a2107]/88 px-4 py-1 text-xs font-black uppercase tracking-[0.18em] text-[var(--accent-gold)] shadow-[0_0_24px_rgba(255,206,0,0.38)] backdrop-blur-sm">
              COLLECTED @ {multiplier.toFixed(2)}×
            </span>
          ) : isIdle ? (
            <span className="mt-2.5 rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--text-secondary)]">
              Ready · Place Bet
            </span>
          ) : (
            <span
              className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full border bg-[var(--bg-panel)]/80 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.16em] transition-colors ${
                thermalTier === 'plasma'
                  ? 'border-fuchsia-400/55 text-fuchsia-200 shadow-[0_0_18px_rgba(232,121,249,0.35)]'
                  : thermalTier === 'gold'
                    ? 'border-amber-400/55 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.3)]'
                    : thermalTier === 'cyan'
                      ? 'border-cyan-400/55 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.28)]'
                      : 'border-[var(--accent-primary)]/40 text-[var(--accent-primary)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${reducedMotion ? '' : 'animate-pulse'} ${
                  thermalTier === 'plasma'
                    ? 'bg-fuchsia-400'
                    : thermalTier === 'gold'
                      ? 'bg-amber-400'
                      : thermalTier === 'cyan'
                        ? 'bg-cyan-400'
                        : 'bg-[var(--accent-primary)]'
                }`}
              />
              {regime.label}
            </span>
          )}
        </motion.div>
      </div>

      {/* Live Parachute-Drift Cashout Eject Badges Detaching Off The Curve */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <AnimatePresence>
          {popBadges.map((badge) => {
            const anchor = badgeAnchorRef.current.get(badge.id) ?? {
              xPct: 50,
              yPct: 45,
              sway: 12,
            }
            return (
              <motion.div
                key={badge.id}
                initial={{ opacity: 0, y: -6, x: 0, scale: 0.78 }}
                animate={
                  reducedMotion
                    ? { opacity: 1, y: 12, x: 0, scale: 1 }
                    : {
                        opacity: [0, 1, 1, 0.85],
                        y: [-6, 10, 34, 56],
                        x: [0, anchor.sway, -anchor.sway * 0.65, anchor.sway * 0.4],
                        scale: [0.8, 1.04, 1, 0.94],
                      }
                }
                exit={{ opacity: 0, y: 74, scale: 0.86 }}
                transition={{ duration: reducedMotion ? 0.14 : 1.15, ease: 'easeOut' }}
                style={{
                  left: `${anchor.xPct.toFixed(2)}%`,
                  top: `${anchor.yPct.toFixed(2)}%`,
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
              >
                {/* Crisp Styled CSS Glowing Parachute Emblem (Dome Arc + Drop Cords) */}
                <span
                  aria-hidden="true"
                  className="relative mb-0.5 flex h-4 w-6 flex-col items-center justify-start opacity-95"
                >
                  {/* Parachute dome canopy arc */}
                  <span
                    className={`relative block h-2.5 w-6 overflow-hidden rounded-t-full border border-b-0 ${
                      badge.isPlayer
                        ? 'border-[#fef08a] bg-gradient-to-b from-[#fef08a] via-[#fbbf24] to-[#d97706] shadow-[0_0_10px_rgba(251,191,36,0.75)]'
                        : 'border-[#a7f3d0] bg-gradient-to-b from-[#a7f3d0] via-[#34d399] to-[#059669] shadow-[0_0_10px_rgba(52,211,153,0.7)]'
                    }`}
                  >
                    <span className="absolute inset-x-1 top-0.5 h-1 rounded-full bg-white/45 blur-[0.5px]" />
                  </span>
                  {/* Converging CSS drop cords */}
                  <span className="relative h-1.5 w-5">
                    <span
                      className={`absolute left-1 top-0 h-2 w-[1px] origin-top -rotate-[32deg] ${
                        badge.isPlayer ? 'bg-[#fde68a]/85' : 'bg-[#6ee7b7]/85'
                      }`}
                    />
                    <span
                      className={`absolute left-1/2 top-0 h-1.5 w-[1px] -translate-x-1/2 ${
                        badge.isPlayer ? 'bg-[#fde68a]/85' : 'bg-[#6ee7b7]/85'
                      }`}
                    />
                    <span
                      className={`absolute right-1 top-0 h-2 w-[1px] origin-top rotate-[32deg] ${
                        badge.isPlayer ? 'bg-[#fde68a]/85' : 'bg-[#6ee7b7]/85'
                      }`}
                    />
                  </span>
                </span>
                <div
                  className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold shadow-lg backdrop-blur-sm tabular-nums ${
                    badge.isPlayer
                      ? 'border-[var(--accent-gold)] bg-[#241c09]/92 text-[var(--accent-gold)] shadow-[0_0_20px_rgba(255,206,0,0.45)]'
                      : 'border-[var(--accent-primary)]/45 bg-[var(--bg-panel)]/92 text-[var(--accent-primary)]'
                  }`}
                >
                  {badge.isPlayer
                    ? `YOU · ${badge.multiplier.toFixed(2)}×`
                    : `${badge.name} · +${badge.multiplier.toFixed(2)}×`}
                </div>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </div>
  )
}
