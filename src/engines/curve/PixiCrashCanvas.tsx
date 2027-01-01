import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Container, FillGradient, Graphics, Text, Ticker } from 'pixi.js'
import { AnimatePresence, motion } from 'framer-motion'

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

type ThermalPalette = {
  tier: 'emerald' | 'gold' | 'plasma'
  glowHex: number
  coreStart: string
  coreMid: string
  coreEnd: string
  areaTop: string
  areaMid: string
  ambientTop: string
  flameOuter: number
  flameInner: number
  sparkPrimary: number
  sparkSecondary: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function getThermalPalette(multiplier: number): ThermalPalette {
  if (multiplier >= 10) {
    return {
      tier: 'plasma',
      glowHex: 0xd946ef,
      coreStart: '#f43f5e',
      coreMid: '#d946ef',
      coreEnd: '#f5d0fe',
      areaTop: 'rgba(217, 70, 239, 0.30)',
      areaMid: 'rgba(244, 63, 94, 0.13)',
      ambientTop: 'rgba(217, 70, 239, 0.11)',
      flameOuter: 0xf43f5e,
      flameInner: 0xf5d0fe,
      sparkPrimary: 0xe879f9,
      sparkSecondary: 0xfb7185,
    }
  }
  if (multiplier >= 2.5) {
    return {
      tier: 'gold',
      glowHex: 0xfbbf24,
      coreStart: '#d97706',
      coreMid: '#fbbf24',
      coreEnd: '#fef08a',
      areaTop: 'rgba(251, 191, 36, 0.28)',
      areaMid: 'rgba(245, 158, 11, 0.11)',
      ambientTop: 'rgba(251, 191, 36, 0.09)',
      flameOuter: 0xf59e0b,
      flameInner: 0xfef9c3,
      sparkPrimary: 0xfde047,
      sparkSecondary: 0xf97316,
    }
  }
  return {
    tier: 'emerald',
    glowHex: 0x00e701,
    coreStart: '#00c701',
    coreMid: '#00e701',
    coreEnd: '#86efac',
    areaTop: 'rgba(0, 231, 1, 0.26)',
    areaMid: 'rgba(16, 185, 129, 0.10)',
    ambientTop: 'rgba(0, 231, 1, 0.07)',
    flameOuter: 0x00e701,
    flameInner: 0xdcfce7,
    sparkPrimary: 0x4ade80,
    sparkSecondary: 0x38bdf8,
  }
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
    let app: Application | null = null
    let observer: ResizeObserver | null = null
    let ticker: ((ticker: Ticker) => void) | null = null
    const shards: BurstShard[] = []
    const sparks: ThrusterSpark[] = []

    const mount = async () => {
      const rect = host.getBoundingClientRect()
      const width = Math.max(280, Math.round(rect.width || 680))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(260, Number.parseFloat(height) || 380)
      const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application()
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
      if (disposed) {
        instance.destroy(true, { children: true })
        return
      }
      app = instance
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      instance.canvas.style.display = 'block'

      const ambient = new Graphics()
      const grid = new Graphics()
      const targetGuide = new Graphics()
      const area = new Graphics()
      const line = new Graphics()
      const exhaustLayer = new Container()
      const shockwave = new Graphics()
      const shardLayer = new Container()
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

      instance.stage.addChild(
        ambient,
        grid,
        axisLabels,
        targetGuide,
        area,
        line,
        exhaustLayer,
        shockwave,
        shardLayer,
        beacon,
        rocketLayer,
      )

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

      // Deterministic thruster exhaust spark pool (32 particles)
      for (let i = 0; i < 32; i += 1) {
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

      let clock = 0
      let internalFlightTime = 0
      let crashTimer = 0
      let previousCrash = crashedRef.current
      let previousRunning = runningRef.current
      let smoothMaxY = 2.2
      let smoothMaxX = 8
      let sparkCursor = 0
      let sparkEmitAccum = 0
      let emitSeed = 1

      const tick = (currentTicker: Ticker) => {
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

        // Subtle ambient plot spotlight reflecting thermal tier
        ambient.clear()
        const washGrad = new FillGradient({
          type: 'linear',
          start: { x: 0, y: padTop },
          end: { x: 0, y: baseline },
          colorStops: isCrashed
            ? [
                { offset: 0, color: 'rgba(237, 65, 99, 0.14)' },
                { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
              ]
            : isRunning
              ? [
                  { offset: 0, color: thermal.ambientTop },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ]
              : [
                  { offset: 0, color: 'rgba(20, 117, 225, 0.04)' },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ],
          textureSpace: 'global',
        })
        ambient.roundRect(padLeft, padTop, chartW, chartH, 10).fill(washGrad)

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

        const tipProgressX = isIdle ? 0 : clamp(flightSeconds / maxX, 0.015, 0.92)
        const tipProgressY = isIdle ? 0 : clamp((rawM - 1) / Math.max(0.001, maxY - 1), 0, 0.94)
        const tipX = padLeft + chartW * tipProgressX
        const tipY = baseline - chartH * tipProgressY

        if (isCrashed && !previousCrash) {
          crashTimer = 0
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
        previousCrash = isCrashed

        const tipXPct = (tipX / w) * 100
        const tipYPct = (tipY / h) * 100
        liveTipPctRef.current = { x: tipXPct, y: tipYPct }

        if (wrapperRef.current) {
          wrapperRef.current.style.setProperty('--crash-tip-x', `${tipXPct.toFixed(2)}%`)
          wrapperRef.current.style.setProperty('--crash-tip-y', `${tipYPct.toFixed(2)}%`)
        }

        const pulse = 0.5 + 0.5 * Math.sin(clock * 7.5)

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

          // Ionized plasma trajectory ribbon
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

          // Wide outer ionized plasma bloom
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ color: glowColor, alpha: 0.14 + pulse * 0.05, width: 18, cap: 'round', join: 'round' })

          // Mid plasma halo
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ color: glowColor, alpha: 0.34, width: 8.5, cap: 'round', join: 'round' })

          // Crisp gradient plasma core
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ fill: lineGrad, width: 3.8, cap: 'round', join: 'round' })

          // White-hot leading plasma filament along upper 45% of curve
          if (!isCrashed) {
            const leadStart = Math.floor(pts.length * 0.55)
            line.moveTo(pts[leadStart].x, pts[leadStart].y)
            for (let i = leadStart + 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
            line.stroke({ color: 0xffffff, alpha: 0.55 + pulse * 0.25, width: 1.5, cap: 'round', join: 'round' })
          }

          // Compute exact tangent angle at curve tip for the rocket cone
          const tangentDx = Math.max(18, tipX - padLeft)
          const tangentDy = -(baseline - tipY) * 2.05
          const rocketAngle = Math.atan2(tangentDy, tangentDx)

          if (!isCrashed) {
            rocketLayer.visible = true
            rocketLayer.position.set(tipX, tipY)
            rocketLayer.rotation = rocketAngle

            // Animated plasma thruster plume behind nozzle
            const flameLen = (14 + pulse * 9) * (thermal.tier === 'plasma' ? 1.35 : thermal.tier === 'gold' ? 1.18 : 1)
            const flameWidth = 4.6 + pulse * 1.4
            rocketFlame.clear()
            rocketFlame
              .poly([-12, -flameWidth, -12 - flameLen, 0, -12, flameWidth])
              .fill({ color: thermal.flameOuter, alpha: 0.72 })
              .poly([-12, -flameWidth * 0.52, -12 - flameLen * 0.65, 0, -12, flameWidth * 0.52])
              .fill({ color: thermal.flameInner, alpha: 0.96 })

            // Subtle plasma aura around rocket nose
            beacon.circle(tipX, tipY, 20 + pulse * 7).fill({ color: glowColor, alpha: 0.14 + pulse * 0.08 })
            if (isCashout) {
              beacon.circle(tipX, tipY, 28 + pulse * 9).stroke({ color: 0xffce00, width: 2.5, alpha: 0.9 })
            }

            // Emit deterministic thruster exhaust sparks while running
            if (isRunning && !reducedMotionRef.current) {
              sparkEmitAccum += delta
              const emitInterval = thermal.tier === 'plasma' ? 0.018 : 0.028
              while (sparkEmitAccum >= emitInterval) {
                sparkEmitAccum -= emitInterval
                const sp = sparks[sparkCursor % sparks.length]
                sparkCursor += 1
                emitSeed += 1
                const nozzleOffset = 14
                const exhaustAngle = rocketAngle + Math.PI + (deterministicUnit(emitSeed * 3.7) - 0.5) * 0.62
                const speed = 75 + deterministicUnit(emitSeed * 11.3) * 110
                sp.x = tipX - Math.cos(rocketAngle) * nozzleOffset
                sp.y = tipY - Math.sin(rocketAngle) * nozzleOffset
                sp.vx = Math.cos(exhaustAngle) * speed
                sp.vy = Math.sin(exhaustAngle) * speed
                sp.life = 0
                sp.maxLife = 0.28 + deterministicUnit(emitSeed * 5.9) * 0.22
                sp.tint = emitSeed % 3 === 0 ? thermal.sparkSecondary : thermal.sparkPrimary
                sp.baseScale = 0.7 + deterministicUnit(emitSeed * 9.1) * 0.9
                sp.graphic.tint = sp.tint
                sp.graphic.visible = true
              }
            }
          } else {
            rocketLayer.visible = false
            // Dramatic expanding dual shockwave rings + debris blast flash on crash
            const t1 = clamp(crashTimer / 0.68, 0, 1)
            const t2 = clamp((crashTimer - 0.09) / 0.76, 0, 1)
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
              const r1 = 12 + t1 * 124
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

            if (t2 > 0 && t2 < 1) {
              const r2 = 8 + t2 * 162
              shockwave.circle(tipX, tipY, r2).stroke({
                color: 0xf97316,
                width: 2.5 * (1 - t2 * 0.5),
                alpha: (1 - t2) * 0.78,
              })
            }

            beacon.circle(tipX, tipY, 6.5).fill({ color: 0xed4163, alpha: 0.95 })
            beacon.circle(tipX, tipY, 3).fill({ color: 0xffe4e6, alpha: 0.98 })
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
        if (!app || disposed) return
        const next = host.getBoundingClientRect()
        app.renderer.resize(Math.max(280, Math.round(next.width || width)), resolvedHeight)
      })
      observer.observe(host)
    }

    void mount()
    return () => {
      disposed = true
      observer?.disconnect()
      if (app && ticker) app.ticker.remove(ticker)
      app?.destroy(true, { children: true, texture: false })
      app = null
      host.replaceChildren()
    }
  }, [height])

  const isIdle = !running && !crashed && multiplier <= 1.005
  const thermalTier = multiplier >= 10 ? 'plasma' : multiplier >= 2.5 ? 'gold' : 'emerald'

  const multiplierTextClass = crashed
    ? 'text-[var(--accent-danger)] drop-shadow-[0_0_30px_rgba(237,65,99,0.65)]'
    : cashoutFlash
      ? 'text-[var(--accent-gold)] drop-shadow-[0_0_28px_rgba(255,206,0,0.52)]'
      : running
        ? thermalTier === 'plasma'
          ? 'text-[#f5d0fe] drop-shadow-[0_0_34px_rgba(217,70,239,0.68)]'
          : thermalTier === 'gold'
            ? 'text-[#fef08a] drop-shadow-[0_0_32px_rgba(251,191,36,0.58)]'
            : 'text-white drop-shadow-[0_0_30px_rgba(0,231,1,0.45)]'
        : 'text-white/95 drop-shadow-[0_4px_20px_rgba(0,0,0,0.45)]'

  return (
    <div
      ref={wrapperRef}
      className={`relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] ${className ?? ''}`}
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

      {/* Centered GamPo Tabular Multiplier Readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
        <motion.div
          key={crashed ? 'crashed' : cashoutFlash ? 'collected' : 'live'}
          initial={
            crashed && !reducedMotion
              ? { scale: 1.2, opacity: 0.92 }
              : cashoutFlash && !reducedMotion
                ? { scale: 1.08 }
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
            <span className="mt-3 rounded-full border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/20 px-4 py-1 text-xs font-black uppercase tracking-[0.18em] text-[var(--accent-primary)] backdrop-blur-sm">
              COLLECTED @ {multiplier.toFixed(2)}×
            </span>
          ) : isIdle ? (
            <span className="mt-2.5 rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--text-secondary)]">
              Ready · Place Practice Stake
            </span>
          ) : (
            <span
              className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full border bg-[var(--bg-panel)]/75 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.16em] transition-colors ${
                thermalTier === 'plasma'
                  ? 'border-fuchsia-400/45 text-fuchsia-300'
                  : thermalTier === 'gold'
                    ? 'border-amber-400/45 text-amber-300'
                    : 'border-[var(--accent-primary)]/30 text-[var(--accent-primary)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 animate-pulse rounded-full ${
                  thermalTier === 'plasma'
                    ? 'bg-fuchsia-400'
                    : thermalTier === 'gold'
                      ? 'bg-amber-400'
                      : 'bg-[var(--accent-primary)]'
                }`}
              />
              {thermalTier === 'plasma'
                ? 'Hyper Plasma'
                : thermalTier === 'gold'
                  ? 'Overdrive'
                  : 'Climbing'}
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
                {/* Miniature Parachute Canopy */}
                <svg
                  viewBox="0 0 28 16"
                  className="mb-0.5 h-3.5 w-6 opacity-90"
                  aria-hidden="true"
                >
                  <path
                    d="M3 10 C5 2, 23 2, 25 10 Z"
                    fill={badge.isPlayer ? '#fbbf24' : '#34d399'}
                    fillOpacity="0.88"
                    stroke={badge.isPlayer ? '#fef08a' : '#a7f3d0'}
                    strokeWidth="1"
                  />
                  <path
                    d="M5 10 L14 15.5 M14 10 L14 15.5 M23 10 L14 15.5"
                    stroke={badge.isPlayer ? '#fde68a' : '#6ee7b7'}
                    strokeOpacity="0.7"
                    strokeWidth="0.9"
                  />
                </svg>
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
