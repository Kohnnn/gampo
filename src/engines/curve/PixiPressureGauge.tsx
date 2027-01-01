import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Container, Graphics, Text, TextStyle, Ticker } from 'pixi.js'

export interface PixiPressureGaugeProps {
  pressure?: number
  multiplier?: number
  active?: boolean
  mode?: 'Pump' | 'Drill' | string
  cashoutFlash?: boolean
  burst?: boolean
  onCashout?: () => void
  className?: string
  style?: CSSProperties
  size?: number
  reducedMotion?: boolean
}

type ConfettiShard = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  rot: number
  vrot: number
  life: number
  maxLife: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t)
}

function lerpHex(c1: number, c2: number, t: number): number {
  const r = lerpChannel((c1 >> 16) & 0xff, (c2 >> 16) & 0xff, t)
  const g = lerpChannel((c1 >> 8) & 0xff, (c2 >> 8) & 0xff, t)
  const b = lerpChannel(c1 & 0xff, c2 & 0xff, t)
  return (r << 16) | (g << 8) | b
}

/** Stake Pump color ramp: #00e701 emerald -> #ffce00 gold -> #f97316 orange -> #ed4163 crimson */
function balloonColorFor(p: number): number {
  const v = clamp(p, 0, 1)
  if (v < 0.35) return lerpHex(0x00e701, 0xffce00, v / 0.35)
  if (v < 0.7) return lerpHex(0xffce00, 0xf97316, (v - 0.35) / 0.35)
  return lerpHex(0xf97316, 0xed4163, (v - 0.7) / 0.3)
}

export function PixiPressureGauge({
  pressure = 0.25,
  multiplier = 1,
  active = false,
  mode = 'Pump',
  cashoutFlash = false,
  burst = false,
  onCashout,
  className,
  style,
  size = 320,
  reducedMotion = false,
}: PixiPressureGaugeProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cashoutRef = useRef(cashoutFlash)
  const burstRef = useRef(burst)
  const onCashoutRef = useRef(onCashout)
  const pressureRef = useRef(pressure)
  const multiplierRef = useRef(multiplier)
  const activeRef = useRef(active)
  const reducedMotionRef = useRef(reducedMotion)

  cashoutRef.current = cashoutFlash
  burstRef.current = burst
  onCashoutRef.current = onCashout
  pressureRef.current = pressure
  multiplierRef.current = multiplier
  activeRef.current = active
  reducedMotionRef.current = reducedMotion

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let app: Application | null = null
    let observer: ResizeObserver | null = null
    let ticker: ((ticker: Ticker) => void) | null = null
    const shards: ConfettiShard[] = []

    const mount = async () => {
      const box = host.getBoundingClientRect()
      const dimension = Math.max(220, Math.round(Math.min(box.width || size, size)))
      const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application()
      await instance.init({
        width: dimension,
        height: dimension,
        antialias: true,
        autoDensity: true,
        resolution: dpr,
        backgroundAlpha: 0,
        preference: 'webgl',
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

      const stage = new Container()
      const rim = new Graphics()
      const needle = new Graphics()
      const aura = new Graphics()
      const balloon = new Graphics()
      const veins = new Graphics()
      const nozzle = new Graphics()
      const shockwave = new Graphics()
      const shardLayer = new Container()

      const multText = new Text({
        text: '1.00×',
        style: new TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 30,
          fontWeight: '900',
          fill: 0xffffff,
          dropShadow: { alpha: 0.7, blur: 8, color: 0x000000, distance: 2 },
        }),
      })
      multText.anchor.set(0.5)

      const subText = new Text({
        text: 'READY',
        style: new TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 11,
          fontWeight: '800',
          letterSpacing: 1.8,
          fill: 0xb1bad3,
        }),
      })
      subText.anchor.set(0.5)

      stage.addChild(rim, needle, aura, nozzle, balloon, veins, shockwave, shardLayer, multText, subText)
      instance.stage.addChild(stage)

      let elapsed = 0
      let smoothPressure = clamp(pressureRef.current, 0, 1)
      let wasBurst = burstRef.current
      let burstAnim = 0
      let previousCashout = cashoutRef.current

      const spawnPopShards = (cx: number, cy: number) => {
        const palette = [0xed4163, 0xffce00, 0xf97316, 0x00e701, 0xffffff, 0xfda4af]
        for (let i = 0; i < 36; i += 1) {
          const g = new Graphics()
          const w = 5 + (i % 4) * 2.5
          const h = 3 + (i % 3) * 2
          g.roundRect(-w / 2, -h / 2, w, h, 1.5).fill({ color: palette[i % palette.length], alpha: 0.96 })
          shardLayer.addChild(g)
          const angle = (i / 36) * Math.PI * 2 + ((i % 5) - 2) * 0.08
          const speed = 110 + (i % 7) * 32
          shards.push({
            graphic: g,
            x: cx,
            y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            rot: angle,
            vrot: ((i % 2 === 0 ? 1 : -1) * (4 + (i % 5) * 1.4)),
            life: 0,
            maxLife: 0.55 + (i % 4) * 0.14,
          })
        }
      }

      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000)
        elapsed += delta

        const width = instance.renderer.width / dpr
        const height = instance.renderer.height / dpr
        const cx = width / 2
        const cy = height / 2 - 4
        const outerR = Math.min(width, height) * 0.43

        const targetP = clamp(Number.isFinite(pressureRef.current) ? pressureRef.current : 0, 0, 1)
        smoothPressure += (targetP - smoothPressure) * Math.min(1, delta * 9.5)

        const isBurst = burstRef.current
        const isCashout = cashoutRef.current
        const isActive = activeRef.current

        if (isBurst && !wasBurst) {
          burstAnim = 0.001
          spawnPopShards(cx, cy)
        }
        wasBurst = isBurst
        if (isBurst && burstAnim > 0) burstAnim = Math.min(1, burstAnim + delta * 1.8)
        if (!isBurst) burstAnim = 0

        const fillColor = isBurst ? 0xed4163 : isCashout ? 0x00e701 : balloonColorFor(smoothPressure)

        // Metallic outer rim pressure gauge (240° sweep)
        const startA = Math.PI * 0.8
        const sweepA = Math.PI * 1.4
        const fillEndA = startA + sweepA * smoothPressure

        rim.clear()
        rim.circle(cx, cy, outerR + 6).fill({ color: 0x0d1822, alpha: 0.92 }).stroke({ color: 0x2f4553, width: 2.5 })
        rim.arc(cx, cy, outerR - 4, startA, startA + sweepA).stroke({ color: 0x1e303e, width: 10, cap: 'round' })
        if (smoothPressure > 0.01) {
          rim.arc(cx, cy, outerR - 4, startA, fillEndA).stroke({ color: fillColor, width: 10, cap: 'round', alpha: 0.95 })
        }

        // Tick graduations around metallic bezel
        for (let i = 0; i <= 16; i += 1) {
          const a = startA + (i / 16) * sweepA
          const major = i % 4 === 0
          const r1 = outerR - (major ? 16 : 13)
          const r2 = outerR - 10
          rim
            .moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
            .lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2)
            .stroke({ color: i / 16 <= smoothPressure ? fillColor : 0x475569, width: major ? 2 : 1.1, alpha: 0.85 })
        }

        // Metallic rim needle vibrating nervously as pressure nears burst
        const jitter =
          isActive && !isBurst && !reducedMotionRef.current
            ? Math.sin(elapsed * (18 + smoothPressure * 34)) * (0.012 + smoothPressure * smoothPressure * 0.055)
            : 0
        const needleA = fillEndA + jitter
        needle.clear()
        const tipR = outerR - 14
        const baseR = outerR + 4
        const perp = needleA + Math.PI / 2
        needle
          .moveTo(cx + Math.cos(needleA) * tipR, cy + Math.sin(needleA) * tipR)
          .lineTo(cx + Math.cos(needleA) * baseR + Math.cos(perp) * 4.5, cy + Math.sin(needleA) * baseR + Math.sin(perp) * 4.5)
          .lineTo(cx + Math.cos(needleA) * baseR - Math.cos(perp) * 4.5, cy + Math.sin(needleA) * baseR - Math.sin(perp) * 4.5)
          .closePath()
          .fill({ color: 0xfef08a })
          .stroke({ color: 0x0f172a, width: 1.2 })

        // Bottom metallic valve nozzle
        const nozzleY = cy + outerR * 0.72
        nozzle.clear()
        nozzle
          .roundRect(cx - 14, nozzleY - 8, 28, 18, 4)
          .fill({ color: 0x334155 })
          .stroke({ color: 0x94a3b8, width: 1.5 })
        nozzle.roundRect(cx - 19, nozzleY + 6, 38, 8, 3).fill({ color: 0x1e293b }).stroke({ color: 0x64748b, width: 1.2 })

        // Glossy 3D-shaded translucent pressure sphere physically inflating
        const tremble =
          isActive && !isBurst && !reducedMotionRef.current && smoothPressure > 0.45
            ? Math.sin(elapsed * (22 + smoothPressure * 30)) * (smoothPressure * 3.2)
            : 0
        const breathe = !isBurst && !reducedMotionRef.current ? Math.sin(elapsed * 3.6) * 2.2 : 0
        const sphereR = outerR * (0.34 + smoothPressure * 0.36) + breathe
        const sx = cx + tremble
        const sy = cy - smoothPressure * 5 + Math.cos(elapsed * 26) * (tremble * 0.45)

        aura.clear()
        balloon.clear()
        veins.clear()

        if (!isBurst) {
          // Outer soft neon aura
          aura.circle(sx, sy, sphereR * 1.32).fill({ color: fillColor, alpha: 0.12 + smoothPressure * 0.1 })
          aura.circle(sx, sy, sphereR * 1.14).fill({ color: fillColor, alpha: 0.16 })

          // Balloon knot connecting to valve
          balloon
            .moveTo(sx - 7, sy + sphereR - 2)
            .lineTo(sx + 7, sy + sphereR - 2)
            .lineTo(cx + 5, nozzleY - 6)
            .lineTo(cx - 5, nozzleY - 6)
            .closePath()
            .fill({ color: fillColor, alpha: 0.85 })

          // Translucent main 3D sphere body
          balloon
            .circle(sx, sy, sphereR)
            .fill({ color: fillColor, alpha: 0.34 })
            .stroke({ color: fillColor, width: 3.2, alpha: 0.95 })

          // Inner volume core shading
          balloon.circle(sx, sy + sphereR * 0.08, sphereR * 0.86).fill({ color: fillColor, alpha: 0.24 })

          // Glossy top-left 3D specular highlight crescent
          balloon
            .ellipse(sx - sphereR * 0.32, sy - sphereR * 0.34, sphereR * 0.24, sphereR * 0.13)
            .fill({ color: 0xffffff, alpha: 0.58 })
          balloon.circle(sx - sphereR * 0.44, sy - sphereR * 0.14, sphereR * 0.055).fill({ color: 0xffffff, alpha: 0.45 })

          // High-pressure wobble stress veins when pressure > 50%
          if (smoothPressure > 0.48) {
            const veinAlpha = clamp((smoothPressure - 0.48) * 1.6, 0, 0.72)
            for (let v = 0; v < 5; v += 1) {
              const va = (v / 5) * Math.PI * 2 + elapsed * 0.5
              const r0 = sphereR * 0.52
              const r1 = sphereR * 0.88
              const midA = va + Math.sin(elapsed * 16 + v * 2.1) * 0.12
              veins
                .moveTo(sx + Math.cos(va) * r0, sy + Math.sin(va) * r0)
                .lineTo(sx + Math.cos(midA) * ((r0 + r1) / 2), sy + Math.sin(midA) * ((r0 + r1) / 2))
                .lineTo(sx + Math.cos(va + 0.08) * r1, sy + Math.sin(va + 0.08) * r1)
                .stroke({ color: 0xfff1f2, alpha: veinAlpha, width: 1.5 })
            }
          }
        }

        // Pop shockwave ring
        shockwave.clear()
        if (isBurst && burstAnim > 0 && burstAnim < 1) {
          const waveR = outerR * (0.25 + burstAnim * 0.95)
          shockwave.circle(cx, cy, waveR).stroke({ color: 0xff8fa3, alpha: (1 - burstAnim) * 0.95, width: 5 * (1 - burstAnim) + 1 })
          shockwave.circle(cx, cy, waveR * 0.72).stroke({ color: 0xffce00, alpha: (1 - burstAnim) * 0.7, width: 2.5 })
        }

        // Update radial confetti shards on pop
        for (let i = shards.length - 1; i >= 0; i -= 1) {
          const sh = shards[i]
          sh.life += delta
          sh.x += sh.vx * delta
          sh.y += sh.vy * delta
          sh.vy += 190 * delta
          sh.vx *= 0.96
          sh.rot += sh.vrot * delta
          const p = clamp(sh.life / sh.maxLife, 0, 1)
          sh.graphic.position.set(sh.x, sh.y)
          sh.graphic.rotation = sh.rot
          sh.graphic.alpha = 1 - p
          if (p >= 1) {
            sh.graphic.destroy()
            shards.splice(i, 1)
          }
        }

        // Live center text readout
        const multVal = multiplierRef.current
        multText.text = isBurst ? 'POP!' : `${(multVal > 0 ? multVal : 1).toFixed(2)}×`
        multText.style.fill = isBurst ? 0xff8fa3 : isCashout ? 0x00e701 : 0xffffff
        multText.position.set(isBurst ? cx : sx, (isBurst ? cy : sy) - 6)

        subText.text = isBurst
          ? 'OVERPRESSURE'
          : isCashout
            ? 'COLLECTED'
            : `${Math.round(smoothPressure * 100)}% PSI`
        subText.style.fill = isBurst ? 0xed4163 : isCashout ? 0x00e701 : 0xe2e8f0
        subText.position.set(isBurst ? cx : sx, (isBurst ? cy : sy) + 18)

        if (cashoutRef.current && !previousCashout) onCashoutRef.current?.()
        previousCashout = cashoutRef.current
      }

      ticker = tick
      instance.ticker.add(tick)
      observer = new ResizeObserver(() => {
        if (!app || disposed) return
        const next = host.getBoundingClientRect()
        const nextSize = Math.max(220, Math.round(Math.min(next.width || size, size)))
        app.renderer.resize(nextSize, nextSize)
      })
      observer.observe(host)
    }

    void mount()
    return () => {
      disposed = true
      observer?.disconnect()
      if (app && ticker) app.ticker.remove(ticker)
      app?.destroy(true, { children: true })
      app = null
      host.replaceChildren()
    }
  }, [size])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ width: '100%', height: size, maxWidth: size, margin: '0 auto', ...style }}
      aria-label={`${mode} pressure balloon gauge`}
    />
  )
}
