import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics } from 'pixi.js'
import { nextRange } from '../../core/rng'

export interface ChipTossRequest { fromX: number; fromY: number; color?: number | string }
export interface PixiTableStageHandle {
  triggerChipToss: (fromX: number, fromY: number, color?: number | string) => void
  triggerWinPulse: () => void
}
export interface PixiTableStageProps {
  children?: ReactNode
  className?: string
  style?: CSSProperties
  activeSeat?: number | null
  showFelt?: boolean
  onReady?: (handle: PixiTableStageHandle) => void
}
type TossParticle = { node: Graphics; x: number; y: number; vx: number; vy: number; age: number; life: number }
function parseColor(color: number | string | undefined, fallback: number): number {
  if (typeof color === 'number' && Number.isFinite(color)) return color
  if (typeof color === 'string') { const parsed = Number.parseInt(color.trim().replace(/^#/, ''), 16); if (Number.isFinite(parsed)) return parsed }
  return fallback
}

export const PixiTableStage = forwardRef<PixiTableStageHandle, PixiTableStageProps>(function PixiTableStage(
  { children, className, style, activeSeat = 0, showFelt = true, onReady }, forwardedRef,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<PixiTableStageHandle>({ triggerChipToss: () => undefined, triggerWinPulse: () => undefined })
  useImperativeHandle(forwardedRef, () => handleRef.current, [])
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof window === 'undefined') return
    let disposed = false
    let initialized = false
    let app: Application | null = null
    let pulse: Graphics | null = null
    let seatRing: Graphics | null = null
    let tickFn: (() => void) | null = null
    let canvasEl: HTMLCanvasElement | null = null
    const particles: TossParticle[] = []
    const stage = new Container()
    let observer: ResizeObserver | null = null
    const resize = (isObserverCallback = false) => {
      if (!app || !app.renderer || disposed) return
      const rect = host.getBoundingClientRect()
      if (isObserverCallback && (rect.width <= 0 || rect.height <= 0)) return
      const width = Math.max(1, rect.width || 640); const height = Math.max(1, rect.height || 360)
      app.renderer.resize(width, height); stage.position.set(width / 2, height / 2)
      const scale = Math.min(width / 900, height / 620); stage.scale.set(Math.max(0.45, scale))
      if (seatRing) seatRing.position.set(0, 180)
    }
    const drawTable = () => {
      if (!showFelt) return
      const felt = new Graphics().ellipse(0, 0, 430, 255).fill({ color: 0x064b3a, alpha: 0.98 }).ellipse(0, 0, 416, 241).stroke({ width: 5, color: 0x9e6c2e, alpha: 0.95 }).ellipse(0, 0, 398, 224).stroke({ width: 2, color: 0xe8c76a, alpha: 0.46 })
      stage.addChild(felt)
      stage.addChild(new Graphics().ellipse(-65, -65, 190, 80).fill({ color: 0x9ce6c1, alpha: 0.08 }).ellipse(115, 60, 165, 64).fill({ color: 0x230d21, alpha: 0.12 }))
      stage.addChild(new Graphics().circle(0, 0, 110).fill({ color: 0xf8d477, alpha: 0.045 }))
      seatRing = new Graphics().ellipse(0, 180, 78, 25).stroke({ width: 3, color: 0xf5c451, alpha: activeSeat == null ? 0 : 0.82 }); stage.addChild(seatRing)
      pulse = new Graphics().circle(0, 0, 110).stroke({ width: 12, color: 0xf5c451, alpha: 0 }); stage.addChild(pulse)
      stage.addChild(new Graphics().moveTo(-92, -145).lineTo(92, -145).stroke({ width: 1, color: 0xf5c451, alpha: 0.25 }))
    }
    const triggerChipToss = (fromX: number, fromY: number, color?: number | string) => {
      if (!app || disposed) return
      const tint = parseColor(color, 0xf5c451); const rect = host.getBoundingClientRect(); const originX = fromX - rect.width / 2; const originY = fromY - rect.height / 2
      for (let index = 0; index < 7; index += 1) {
        const node = new Graphics().circle(0, 0, 5 + (index % 2)).fill({ color: tint, alpha: 0.9 }).stroke({ width: 1, color: 0xffefb0, alpha: 0.65 }); const spread = nextRange(`table-chip-toss:${index}`, -22, 22)
        node.position.set(originX, originY); stage.addChild(node); particles.push({ node, x: originX, y: originY, vx: spread / 32 - originX / 32, vy: (20 - originY) / 32 - 3.1, age: 0, life: 36 + index * 2 })
      }
    }
    const triggerWinPulse = () => { if (pulse) { pulse.alpha = 1; pulse.scale.set(0.4) } }
    handleRef.current = { triggerChipToss, triggerWinPulse }
    void (async () => {
      try {
        const instance = new Application(); const rect = host.getBoundingClientRect(); const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        await instance.init({ width: Math.max(1, rect.width || 640), height: Math.max(1, rect.height || 360), resolution: dpr, autoDensity: true, antialias: true, backgroundAlpha: 0, preference: 'webgl', failIfMajorPerformanceCaveat: false })
        initialized = true
        if (disposed) { try { instance.destroy(true) } catch { /* optional cleanup */ } return }
        app = instance
        canvasEl = instance.canvas
        instance.stage.addChild(stage); drawTable(); instance.canvas.dataset.pixiCanvas = 'true'; instance.canvas.style.position = 'absolute'; instance.canvas.style.inset = '0'; instance.canvas.style.width = '100%'; instance.canvas.style.height = '100%'; instance.canvas.style.pointerEvents = 'none'; host.prepend(instance.canvas); resize(false)
        if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(() => resize(true)); observer.observe(host) }
        tickFn = () => {
          for (let index = particles.length - 1; index >= 0; index -= 1) { const particle = particles[index]; particle.age += 1; particle.vy += 0.11; particle.x += particle.vx; particle.y += particle.vy; particle.node.position.set(particle.x, particle.y); particle.node.alpha = Math.max(0, 1 - particle.age / particle.life); if (particle.age >= particle.life) { particle.node.destroy(); particles.splice(index, 1) } }
          if (pulse && pulse.alpha > 0) { pulse.scale.x += 0.035; pulse.scale.y += 0.035; pulse.alpha *= 0.94 }
          if (seatRing) seatRing.rotation += 0.0015
        }
        instance.ticker.add(tickFn); onReady?.(handleRef.current)
      } catch { /* CSS fallback remains visible if renderer setup fails. */ }
    })()
    return () => {
      disposed = true; observer?.disconnect(); observer = null
      particles.forEach((particle) => { try { particle.node.destroy() } catch { /* optional */ } }); particles.length = 0
      if (initialized && app && tickFn) { try { app.ticker.remove(tickFn) } catch { /* already stopped */ } }
      tickFn = null
      if (initialized) { try { app?.destroy(true) } catch { /* optional cleanup */ } }
      try { canvasEl?.remove() } catch { /* already detached */ }
      canvasEl = null; app = null
    }
  }, [activeSeat, onReady, showFelt])
  return <div ref={hostRef} className={`relative isolate min-h-[320px] overflow-hidden rounded-[2rem] bg-[radial-gradient(circle_at_50%_44%,#11634d_0%,#083d31_48%,#090b13_100%)] ${className ?? ''}`} style={style}>
    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_15%,rgba(255,239,176,0.13),transparent_48%)]" aria-hidden="true" />
    <div className="relative z-10 h-full w-full">{children}</div>
  </div>
})
export default PixiTableStage
