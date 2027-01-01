import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Assets, Container, FillGradient, Graphics, Sprite, Text, Texture, Ticker } from 'pixi.js'

export interface PixiCrashCanvasProps {
  multiplier?: number
  running?: boolean
  crashed?: boolean
  cashoutFlash?: boolean
  onCashout?: () => void
  className?: string
  style?: CSSProperties
  height?: number | string
  maxMultiplier?: number
  reducedMotion?: boolean
}

type ExhaustParticle = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
}

const ROCKET_ASSET = '/assets/games/crash/crash-rocket.webp'
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * clamp(t, 0, 1))
}

function lerpColor(hexA: number, hexB: number, t: number): number {
  const r = lerpChannel((hexA >> 16) & 0xff, (hexB >> 16) & 0xff, t)
  const g = lerpChannel((hexA >> 8) & 0xff, (hexB >> 8) & 0xff, t)
  const b = lerpChannel(hexA & 0xff, hexB & 0xff, t)
  return ((r << 16) | (g << 8) | b) >>> 0
}

function colorForMultiplier(multiplier: number, crashed: boolean): number {
  if (crashed) return 0xef4444
  if (multiplier <= 2) return lerpColor(0x34d399, 0x10b981, (multiplier - 1) / 1)
  if (multiplier <= 5) return lerpColor(0x34d399, 0xfbbf24, (multiplier - 2) / 3)
  return lerpColor(0xfbbf24, 0xf97316, clamp((multiplier - 5) / 8, 0, 1))
}

function createFallbackRocket(): Graphics {
  const g = new Graphics()
  g.moveTo(22, -22)
    .quadraticCurveTo(10, -18, -14, 6)
    .lineTo(-6, 14)
    .quadraticCurveTo(18, -10, 22, -22)
    .fill({ color: 0xe2e8f0 })
    .stroke({ color: 0xef4444, width: 2 })
  g.circle(4, -4, 5).fill({ color: 0x0f172a }).stroke({ color: 0xef4444, width: 2 })
  g.moveTo(-12, 4).lineTo(-24, 18).lineTo(-10, 12).closePath().fill({ color: 0xf97316, alpha: 0.9 })
  return g
}

export function PixiCrashCanvas({
  multiplier = 1,
  running = true,
  crashed = false,
  cashoutFlash = false,
  className,
  style,
  height = 320,
  maxMultiplier = 100,
  reducedMotion = false,
}: PixiCrashCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cashoutRef = useRef(cashoutFlash)
  const crashedRef = useRef(crashed)
  const multiplierRef = useRef(multiplier)
  const runningRef = useRef(running)
  const maxMultiplierRef = useRef(maxMultiplier)
  const reducedMotionRef = useRef(reducedMotion)

  cashoutRef.current = cashoutFlash
  crashedRef.current = crashed
  multiplierRef.current = multiplier
  runningRef.current = running
  maxMultiplierRef.current = maxMultiplier
  reducedMotionRef.current = reducedMotion

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let app: Application | null = null
    let observer: ResizeObserver | null = null
    let ticker: ((ticker: Ticker) => void) | null = null
    const particles: ExhaustParticle[] = []

    const mount = async () => {
      try {
      const rect = host.getBoundingClientRect()
      const width = Math.max(260, Math.round(rect.width || 640))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(220, Number.parseFloat(height) || 320)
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
      })
      if (disposed) {
        try { instance.destroy(true, { children: true }) } catch { /* optional cleanup */ }
        return
      }
      app = instance
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      instance.canvas.style.display = 'block'

      const backdrop = new Graphics()
      const stars = new Graphics()
      const grid = new Graphics()
      const padGraphic = new Graphics()
      const area = new Graphics()
      const line = new Graphics()
      const particleLayer = new Container()
      const glow = new Graphics()
      const rocketHolder = new Container()
      const axisLabels = new Container()

      instance.stage.addChild(backdrop, stars, grid, axisLabels, padGraphic, area, line, particleLayer, glow, rocketHolder)

      const yLabels = Array.from({ length: 4 }, () => {
        const label = new Text({
          text: '',
          style: { fill: 0x64748b, fontSize: 10, fontWeight: '600', fontFamily: 'ui-monospace, monospace' },
        })
        label.anchor.set(1, 0.5)
        axisLabels.addChild(label)
        return label
      })

      const starSeeds = Array.from({ length: 34 }, (_, idx) => ({
        x: ((idx * 73 + 19) % 100) / 100,
        y: ((idx * 41 + 11) % 85) / 100,
        r: 0.7 + (idx % 3) * 0.45,
        phase: idx * 0.9,
      }))

      // Mount fallback vector rocket immediately; swap to bespoke raster sprite once loaded
      const fallbackRocket = createFallbackRocket()
      rocketHolder.addChild(fallbackRocket)

      let rocketSprite: Sprite | null = null
      void Assets.load<Texture>(ROCKET_ASSET)
        .then((texture) => {
          if (disposed || !texture) return
          const sprite = new Sprite(texture)
          sprite.anchor.set(0.54, 0.46)
          const targetSize = 72
          const scale = targetSize / Math.max(texture.width || 1, texture.height || 1)
          sprite.scale.set(scale)
          rocketSprite = sprite
          rocketHolder.removeChildren()
          rocketHolder.addChild(sprite)
        })
        .catch(() => {
          /* Keep clean vector fallback */
        })

      const emberColors = [0xfef08a, 0xfbbf24, 0xf97316, 0xef4444, 0x34d399]
      for (let index = 0; index < 28; index += 1) {
        const size = 1.6 + (index % 4) * 0.85
        const graphic = new Graphics()
          .circle(0, 0, size)
          .fill({ color: emberColors[index % emberColors.length], alpha: 0.92 })
        particleLayer.addChild(graphic)
        particles.push({
          graphic,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          life: (index / 28) * 0.65,
          maxLife: 0.45 + (index % 5) * 0.1,
          size,
        })
      }

      let elapsed = 0
      let crashTimer = 0
      let previousCrash = crashedRef.current

      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000)
        elapsed += delta

        const w = instance.renderer.width / dpr
        const h = instance.renderer.height / dpr
        const padLeft = 46
        const padRight = 24
        const padTop = 24
        const padBottom = 34
        const chartW = Math.max(60, w - padLeft - padRight)
        const chartH = Math.max(60, h - padTop - padBottom)
        const baseline = h - padBottom

        const isRunning = runningRef.current
        const isCrashed = crashedRef.current
        const isCashout = cashoutRef.current
        const rawM = clamp(Number.isFinite(multiplierRef.current) ? multiplierRef.current : 1, 1, maxMultiplierRef.current)
        const isIdle = !isRunning && !isCrashed && rawM <= 1.005
        const displayM = isRunning && !isCrashed ? rawM + Math.sin(elapsed * 2.4) * 0.008 : rawM
        const maxM = Math.max(3, Math.ceil(displayM * 1.32))
        const color = colorForMultiplier(displayM, isCrashed)

        if (isCrashed && !previousCrash) {
          crashTimer = 0
        }
        if (isCrashed) {
          crashTimer += delta
        }
        previousCrash = isCrashed

        // Backdrop
        backdrop.clear()
        const bgGrad = new FillGradient({
          type: 'linear',
          start: { x: 0, y: 0 },
          end: { x: 0, y: h },
          colorStops: [
            { offset: 0, color: '#050914' },
            { offset: 0.65, color: '#08111d' },
            { offset: 1, color: '#060c14' },
          ],
          textureSpace: 'global',
        })
        backdrop.rect(0, 0, w, h).fill(bgGrad)

        // Subtle starfield
        stars.clear()
        for (const star of starSeeds) {
          const twinkle = 0.22 + 0.35 * (0.5 + 0.5 * Math.sin(elapsed * 2.1 + star.phase))
          stars.circle(star.x * w, star.y * h, star.r).fill({ color: 0xcbd5e1, alpha: twinkle })
        }

        // Coordinate grid + axis labels
        grid.clear()
        const vSteps = 6
        const scrollX = isRunning ? (elapsed * 32) % (chartW / vSteps) : 0
        for (let i = 0; i <= vSteps; i += 1) {
          const x = padLeft + (chartW / vSteps) * i - scrollX
          if (x >= padLeft && x <= w - padRight) {
            grid.moveTo(x, padTop).lineTo(x, baseline).stroke({ color: 0x1e293b, alpha: 0.5, width: 1 })
          }
        }
        for (let i = 0; i < yLabels.length; i += 1) {
          const ratio = i / (yLabels.length - 1)
          const y = baseline - chartH * ratio * 0.9
          const tickVal = 1 + (maxM - 1) * ratio
          grid.moveTo(padLeft, y).lineTo(w - padRight, y).stroke({ color: 0x1e293b, alpha: 0.55, width: 1 })
          yLabels[i].text = `${tickVal.toFixed(1)}x`
          yLabels[i].position.set(padLeft - 8, y)
        }
        // Subtle axis border
        grid.moveTo(padLeft, padTop).lineTo(padLeft, baseline).lineTo(w - padRight, baseline).stroke({
          color: 0x334155,
          alpha: 0.8,
          width: 1.5,
        })

        // Launch pad at origin
        const padX = padLeft + 26
        const padY = baseline
        padGraphic.clear()
        padGraphic
          .roundRect(padX - 24, padY - 5, 48, 8, 4)
          .fill({ color: 0x1e293b })
          .stroke({ color: isIdle ? 0x34d399 : 0x64748b, alpha: isIdle ? 0.9 : 0.45, width: 1.5 })
        const beaconAlpha = isIdle ? 0.35 + 0.25 * Math.sin(elapsed * 4.5) : 0.12
        padGraphic.ellipse(padX, padY - 2, 34, 8).fill({ color: 0x34d399, alpha: beaconAlpha })

        // Compute exponential curve points
        const pointCount = 56
        const progress = isIdle
          ? 0
          : clamp((Math.log(Math.max(1, displayM)) / Math.log(maxM)) * 0.94, 0.06, 0.96)
        const points: Array<{ x: number; y: number }> = []
        const startX = padX
        const usableW = Math.max(40, w - padRight - 36 - startX)

        for (let i = 0; i <= pointCount; i += 1) {
          const t = i / pointCount
          if (t > progress && !isIdle) break
          const x = startX + usableW * t
          const normY = (Math.exp(t * 2.45) - 1) / (Math.exp(2.45) - 1)
          const y = baseline - 10 - chartH * normY * 0.88
          points.push({ x, y })
        }

        const current = points[points.length - 1] ?? { x: padX, y: baseline - 24 }
        const prev = points.length >= 2 ? points[points.length - 2] : { x: current.x - 10, y: current.y + 8 }
        const tangent = isIdle ? -Math.PI * 0.32 : Math.atan2(current.y - prev.y, current.x - prev.x)

        // Curve area fill (soft emerald-to-gold gradient)
        area.clear()
        if (points.length > 1) {
          const areaGrad = new FillGradient({
            type: 'linear',
            start: { x: 0, y: current.y },
            end: { x: 0, y: baseline },
            colorStops: [
              { offset: 0, color: isCrashed ? 'rgba(239,68,68,0.28)' : 'rgba(251,191,36,0.24)' },
              { offset: 0.45, color: isCrashed ? 'rgba(239,68,68,0.12)' : 'rgba(52,211,153,0.16)' },
              { offset: 1, color: 'rgba(16,185,129,0.01)' },
            ],
            textureSpace: 'global',
          })
          area.moveTo(points[0].x, baseline)
          points.forEach((pt) => area.lineTo(pt.x, pt.y))
          area.lineTo(current.x, baseline).closePath().fill(areaGrad)
        }

        // Vivid glowing emerald-to-gold exponential curve
        line.clear()
        if (points.length > 1) {
          const lineGrad = new FillGradient({
            type: 'linear',
            start: { x: points[0].x, y: baseline },
            end: { x: current.x, y: current.y },
            colorStops: isCrashed
              ? [
                  { offset: 0, color: '#f97316' },
                  { offset: 1, color: '#ef4444' },
                ]
              : [
                  { offset: 0, color: '#10b981' },
                  { offset: 0.55, color: '#34d399' },
                  { offset: 1, color: '#fbbf24' },
                ],
            textureSpace: 'global',
          })
          line.moveTo(points[0].x, points[0].y)
          points.slice(1).forEach((pt) => line.lineTo(pt.x, pt.y))
          line.stroke({ color, alpha: 0.24, width: 10, cap: 'round', join: 'round' })
          line.moveTo(points[0].x, points[0].y)
          points.slice(1).forEach((pt) => line.lineTo(pt.x, pt.y))
          line.stroke({ fill: lineGrad, width: 3.2, cap: 'round', join: 'round' })
        }

        // Position & orient rocket at leading edge (or poised on launch pad)
        const hoverBob = isIdle ? Math.sin(elapsed * 3.4) * 3.5 : 0
        const rocketX = isIdle ? padX + 4 : current.x
        const rocketY = isIdle ? baseline - 36 + hoverBob : current.y
        const shakeX = isCrashed && crashTimer < 0.35 ? Math.sin(elapsed * 65) * 4 : 0
        const shakeY = isCrashed && crashTimer < 0.35 ? Math.cos(elapsed * 55) * 4 : 0

        rocketHolder.position.set(rocketX + shakeX, rocketY + shakeY)
        // crash-rocket.webp natively points at -45 deg (-PI/4)
        rocketHolder.rotation = tangent + Math.PI / 4
        rocketHolder.alpha = isCrashed ? Math.max(0, 1 - crashTimer * 2.2) : 1
        if (rocketSprite) {
          const pulseScale = isRunning ? 1 + Math.sin(elapsed * 16) * 0.025 : 1
          const baseScale = 72 / Math.max(rocketSprite.texture.width || 1, rocketSprite.texture.height || 1)
          rocketSprite.scale.set(baseScale * pulseScale)
        }

        // Glow, crash shockwave, and cashout ring
        glow.clear()
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 7)
        if (!isCrashed) {
          glow.circle(rocketX, rocketY, 26 + pulse * 10).fill({ color, alpha: 0.1 + pulse * 0.06 })
          glow.circle(rocketX, rocketY, 8 + pulse * 3).fill({ color: 0xfef08a, alpha: isIdle ? 0.35 : 0.65 })
        } else {
          const ringR = 16 + Math.min(110, crashTimer * 170)
          const ringAlpha = Math.max(0, 1 - crashTimer * 1.4)
          glow.circle(rocketX, rocketY, ringR).stroke({ color: 0xfef2f2, alpha: ringAlpha, width: 3.5 })
          glow.circle(rocketX, rocketY, ringR * 0.65).fill({ color: 0xef4444, alpha: ringAlpha * 0.35 })
        }
        if (isCashout) {
          glow
            .circle(rocketX, rocketY, 34 + Math.sin(elapsed * 14) * 6)
            .stroke({ color: 0xfbbf24, alpha: 0.88, width: 4 })
        }

        // Fiery exhaust particles streaming backward from rocket tail
        const tailDirX = -Math.cos(tangent)
        const tailDirY = -Math.sin(tangent)
        const tailOriginX = rocketX + tailDirX * 22
        const tailOriginY = rocketY + tailDirY * 22

        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i]
          p.life += delta * (isRunning ? 1.55 : isCrashed ? 2.1 : 0.9)
          if (p.life >= p.maxLife) {
            p.life = 0
            p.x = tailOriginX + (Math.sin(elapsed * 17 + i) * 4)
            p.y = tailOriginY + (Math.cos(elapsed * 19 + i) * 4)
            if (isCrashed) {
              const burstAngle = (i / particles.length) * Math.PI * 2 + elapsed
              const burstSpeed = 55 + (i % 5) * 26
              p.vx = Math.cos(burstAngle) * burstSpeed
              p.vy = Math.sin(burstAngle) * burstSpeed
            } else {
              const spread = ((i % 7) - 3) * 0.14
              const speed = isRunning ? 70 + (i % 5) * 22 : 24 + (i % 4) * 8
              const dir = Math.atan2(tailDirY, tailDirX) + spread
              p.vx = Math.cos(dir) * speed
              p.vy = Math.sin(dir) * speed
            }
          }
          p.x += p.vx * delta
          p.y += p.vy * delta
          const ratio = clamp(p.life / p.maxLife, 0, 1)
          p.graphic.position.set(p.x, p.y)
          p.graphic.scale.set(1 - ratio * 0.6)
          p.graphic.alpha = isCrashed
            ? Math.max(0, (1 - ratio) * Math.max(0, 1 - crashTimer * 0.9))
            : (1 - ratio) * (isRunning ? 0.92 : 0.48)
        }
      }

      ticker = tick
      instance.ticker.add(tick)
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => {
          if (!app || !app.renderer || disposed) return
          const next = host.getBoundingClientRect()
          if (next.width <= 0 || next.height <= 0) return
          app.renderer.resize(Math.max(260, Math.round(next.width)), resolvedHeight)
        })
        observer.observe(host)
      }
      } catch {
        host.dataset.pixiFallback = 'true'
      }
    }

    void mount()
    return () => {
      disposed = true
      observer?.disconnect()
      observer = null
      if (app && ticker) {
        try { app.ticker.remove(ticker) } catch { /* already stopped */ }
      }
      ticker = null
      try { app?.destroy(true, { children: true, texture: false }) } catch { /* optional cleanup */ }
      app = null
      host.replaceChildren()
    }
  }, [height])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ width: '100%', height, minHeight: 220, borderRadius: 16, overflow: 'hidden', ...style }}
      aria-label="Crash multiplier rocket curve"
    />
  )
}
