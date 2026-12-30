import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Container, Graphics, Ticker } from 'pixi.js'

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

type Particle = { graphic: Graphics; x: number; y: number; vx: number; vy: number; life: number; maxLife: number }
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const colorForMultiplier = (multiplier: number): number => {
  if (multiplier < 2) return 0x34d399
  if (multiplier < 5) {
    const t = (multiplier - 2) / 3
    return ((Math.round(52 + t * 193) << 16) | (Math.round(211 - t * 15) << 8) | Math.round(153 - t * 78)) >>> 0
  }
  return 0xef4444
}

function drawScene(width: number, height: number, multiplier: number, elapsed: number, crashed: boolean, cashoutFlash: boolean, line: Graphics, area: Graphics, grid: Graphics, glow: Graphics) {
  const pad = Math.max(18, Math.min(width, height) * 0.08)
  const chartW = Math.max(1, width - pad * 2)
  const chartH = Math.max(1, height - pad * 2)
  const baseline = height - pad
  const maxM = Math.max(4, Math.ceil(multiplier * 1.25))
  const points: Array<{ x: number; y: number }> = []
  const pointCount = 48
  for (let index = 0; index <= pointCount; index += 1) {
    const t = index / pointCount
    const x = pad + chartW * t
    const curveM = 1 + (maxM - 1) * (Math.exp(t * 2.35) - 1) / (Math.exp(2.35) - 1)
    const y = baseline - chartH * clamp(curveM / maxM, 0, 1) * 0.88
    points.push({ x, y })
  }
  const progress = clamp((Math.log(Math.max(1, multiplier)) / Math.log(maxM)) * 0.92, 0.04, 1)
  const activePoints = points.filter((_, index) => index / pointCount <= progress)
  const current = activePoints[activePoints.length - 1] ?? points[0]
  const color = colorForMultiplier(multiplier)

  grid.clear()
  grid.rect(0, 0, width, height).fill({ color: 0x050711, alpha: 1 })
  const scroll = (elapsed * 24) % 44
  for (let x = pad - scroll; x <= width - pad; x += 44) grid.moveTo(x, pad).lineTo(x, baseline).stroke({ color: 0x334155, alpha: 0.2, width: 1 })
  for (let y = baseline + scroll; y >= pad; y -= 44) grid.moveTo(pad, y).lineTo(width - pad, y).stroke({ color: 0x334155, alpha: 0.22, width: 1 })
  grid.rect(pad, pad, chartW, chartH).stroke({ color: 0x64748b, alpha: 0.32, width: 1 })

  area.clear()
  if (activePoints.length > 1) {
    area.moveTo(activePoints[0].x, baseline)
    activePoints.forEach((point) => area.lineTo(point.x, point.y))
    area.lineTo(current.x, baseline).closePath().fill({ color, alpha: 0.12 })
  }
  line.clear()
  if (activePoints.length > 1) {
    line.moveTo(activePoints[0].x, activePoints[0].y)
    activePoints.slice(1).forEach((point) => line.lineTo(point.x, point.y))
    line.stroke({ color, alpha: 0.28, width: 9 })
    line.stroke({ color, alpha: 0.98, width: 3 })
  }
  glow.clear()
  const pulse = 0.42 + Math.sin(elapsed * 7) * 0.18
  glow.circle(current.x, current.y, 16 + pulse * 8).fill({ color, alpha: 0.08 + pulse * 0.05 })
  glow.circle(current.x, current.y, 5 + pulse * 2).fill({ color, alpha: 0.92 })
  if (crashed) glow.circle(current.x, current.y, 22 + ((elapsed * 90) % 90)).stroke({ color: 0xfef2f2, alpha: 0.9 - ((elapsed * 90) % 90) / 120, width: 3 })
  if (cashoutFlash) glow.circle(current.x, current.y, 30 + Math.sin(elapsed * 12) * 5).stroke({ color: 0xfbbf24, alpha: 0.82, width: 4 })
}

export function PixiCrashCanvas({ multiplier = 1, running = true, crashed = false, cashoutFlash = false, onCashout, className, style, height = 320, maxMultiplier = 100, reducedMotion = false }: PixiCrashCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cashoutRef = useRef(cashoutFlash)
  const crashedRef = useRef(crashed)
  const onCashoutRef = useRef(onCashout)
  const multiplierRef = useRef(multiplier)
  const runningRef = useRef(running)
  const maxMultiplierRef = useRef(maxMultiplier)
  const reducedMotionRef = useRef(reducedMotion)
  cashoutRef.current = cashoutFlash
  crashedRef.current = crashed
  onCashoutRef.current = onCashout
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
    const particles: Particle[] = []
    const mount = async () => {
      const rect = host.getBoundingClientRect()
      const width = Math.max(240, Math.round(rect.width || 640))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(220, Number.parseFloat(height) || 320)
      const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application()
      await instance.init({ width, height: resolvedHeight, antialias: true, autoDensity: true, resolution: dpr, backgroundAlpha: 0, preference: 'webgl' })
      if (disposed) { instance.destroy(true, { children: true }); return }
      app = instance
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      const grid = new Graphics(); const area = new Graphics(); const line = new Graphics(); const glow = new Graphics(); const particleLayer = new Container()
      instance.stage.addChild(grid, area, line, particleLayer, glow)
      for (let index = 0; index < 18; index += 1) {
        const graphic = new Graphics().circle(0, 0, 1.4 + (index % 3) * 0.5).fill({ color: 0xfbbf24, alpha: 0.7 })
        particleLayer.addChild(graphic)
        particles.push({ graphic, x: 0, y: 0, vx: -8 - (index % 4) * 4, vy: -8 + (index % 5) * 3, life: index * 0.04, maxLife: 0.7 + (index % 4) * 0.15 })
      }
      let elapsed = 0; let previousCashout = cashoutRef.current; let previousCrash = crashedRef.current
      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000)
        elapsed += delta
        const currentMultiplier = multiplierRef.current
        const safeMultiplier = clamp(Number.isFinite(currentMultiplier) ? currentMultiplier : 1, 1, maxMultiplierRef.current)
        const displayMultiplier = runningRef.current && !crashedRef.current ? safeMultiplier + Math.sin(elapsed * 2.3) * 0.01 : safeMultiplier
        const canvasWidth = instance.renderer.width / dpr; const canvasHeight = instance.renderer.height / dpr
        drawScene(canvasWidth, canvasHeight, displayMultiplier, elapsed, crashedRef.current, cashoutRef.current, line, area, grid, glow)
        const originX = Math.max(18, Math.min(canvasWidth, canvasHeight) * 0.08); const originY = canvasHeight - originX
        for (const particle of particles) {
          particle.life += delta; if (particle.life > particle.maxLife) particle.life = 0
          const p = particle.life / particle.maxLife
          particle.x = canvasWidth * 0.28 - p * 70 + particle.vx * p * 2; particle.y = originY - p * 90 + particle.vy * p * 2
          particle.graphic.position.set(particle.x, particle.y); particle.graphic.alpha = (1 - p) * 0.8
        }
        if (cashoutRef.current && !previousCashout) onCashoutRef.current?.()
        if (crashedRef.current && !previousCrash) for (const particle of particles) particle.life = 0
        previousCashout = cashoutRef.current; previousCrash = crashedRef.current
      }
      ticker = tick; instance.ticker.add(tick)
      observer = new ResizeObserver(() => { if (!app || disposed) return; const next = host.getBoundingClientRect(); app.renderer.resize(Math.max(240, Math.round(next.width || width)), resolvedHeight) })
      observer.observe(host)
    }
    void mount()
    return () => { disposed = true; observer?.disconnect(); if (app && ticker) app.ticker.remove(ticker); app?.destroy(true, { children: true }); app = null; host.replaceChildren() }
  }, [height])
  return <div ref={hostRef} className={className} style={{ width: '100%', height, minHeight: 180, ...style }} aria-label="Crash multiplier curve" />
}
