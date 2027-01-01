import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Application, Container, Graphics } from 'pixi.js'

export type GridBurstKind = 'gem' | 'bomb' | 'win'
export interface PixiGridBackdropHandle {
  triggerBurst: (nx: number, ny: number, color?: string | number, kind?: GridBurstKind) => void
}
export interface PixiGridBackdropProps {
  className?: string
  style?: React.CSSProperties
  intensity?: number
  paused?: boolean
  onReady?: (app: Application) => void
}

type Particle = { node: Graphics; x: number; y: number; vx: number; vy: number; life: number; maxLife: number; size: number }
type Shockwave = { node: Graphics; x: number; y: number; age: number; maxAge: number; color: string | number }

const toColor = (color: string | number | undefined, fallback: number) => color ?? fallback

/** Ambient WebGL layer intended to sit underneath interactive grid boards. */
export const PixiGridBackdrop = forwardRef<PixiGridBackdropHandle, PixiGridBackdropProps>(function PixiGridBackdrop(
  { className, style, intensity = 1, paused = false, onReady },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const pausedRef = useRef(paused)
  const onReadyRef = useRef(onReady)
  pausedRef.current = paused
  onReadyRef.current = onReady
  const burstsRef = useRef<{ nx: number; ny: number; color: string | number; kind: GridBurstKind }[]>([])
  useImperativeHandle(ref, () => ({
    triggerBurst(nx, ny, color, kind = 'gem') {
      burstsRef.current.push({
        nx: Math.min(1, Math.max(0, Number(nx) || 0)),
        ny: Math.min(1, Math.max(0, Number(ny) || 0)),
        color: toColor(color, kind === 'bomb' ? 0xff5b62 : kind === 'win' ? 0xf5c451 : 0x29e0a0),
        kind,
      })
    },
  }), [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let initialized = false
    let observer: ResizeObserver | null = null
    let tickFn: (() => void) | null = null
    let canvasEl: HTMLCanvasElement | null = null
    const app = new Application()
    appRef.current = app
    const particles: Particle[] = []
    const waves: Shockwave[] = []
    const field = new Container()
    const effects = new Container()
    const mount = async () => {
      try {
        const initWidth = Math.max(1, host.clientWidth || 320)
        const initHeight = Math.max(1, host.clientHeight || 240)
        await app.init({
          background: 0x07100f,
          backgroundAlpha: 0.78,
          antialias: true,
          autoDensity: true,
          resolution: Math.min(2, globalThis.devicePixelRatio || 1),
          width: initWidth,
          height: initHeight,
        })
        initialized = true
        if (disposed) {
          try { app.destroy(true, { children: true }) } catch { /* optional cleanup */ }
          return
        }
        canvasEl = app.canvas
        host.appendChild(app.canvas)
        app.canvas.setAttribute('aria-hidden', 'true')
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'
        app.stage.addChild(field, effects)
        onReadyRef.current?.(app)

        const resize = () => {
          if (disposed || !app.renderer) return
          const w = host.clientWidth
          const h = host.clientHeight
          if (w <= 0 || h <= 0) return
          app.renderer.resize(w, h)
        }
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(resize)
          observer.observe(host)
        }

        const seedParticles = Math.max(18, Math.round(42 * Math.max(0.3, intensity)))
        for (let index = 0; index < seedParticles; index += 1) {
          const node = new Graphics()
          const size = 0.8 + ((index * 17) % 10) / 10
          node.circle(0, 0, size).fill({ color: index % 5 === 0 ? 0x52f3b0 : 0x1b8067, alpha: 0.16 + (index % 4) * 0.05 })
          const x = ((index * 47 + 13) % 101) / 100
          const y = ((index * 71 + 29) % 101) / 100
          field.addChild(node)
          particles.push({ node, x, y, vx: ((index % 3) - 1) * 0.000018, vy: (0.000015 + (index % 4) * 0.000006) * (index % 2 ? 1 : -1), life: 0, maxLife: 1, size })
        }
        const tick = () => {
          if (pausedRef.current || disposed) return
          const width = Math.max(1, host.clientWidth || initWidth)
          const height = Math.max(1, host.clientHeight || initHeight)
          for (const particle of particles) {
            particle.x = (particle.x + particle.vx + 1) % 1
            particle.y = (particle.y + particle.vy + 1) % 1
            particle.node.position.set(particle.x * width, particle.y * height)
          }
          for (const request of burstsRef.current.splice(0)) {
            const x = request.nx * width
            const y = request.ny * height
            const wave = new Graphics().circle(x, y, 8).stroke({ color: request.color, alpha: 0.9, width: request.kind === 'win' ? 3 : 2 })
            effects.addChild(wave)
            waves.push({ node: wave, x, y, age: 0, maxAge: request.kind === 'bomb' ? 0.42 : 0.62, color: request.color })
            const count = request.kind === 'win' ? 18 : 12
            for (let index = 0; index < count; index += 1) {
              const spark = new Graphics().circle(0, 0, request.kind === 'bomb' ? 2.4 : 1.8).fill({ color: request.color, alpha: 0.95 })
              const angle = (index / count) * Math.PI * 2
              const speed = 0.16 + (index % 4) * 0.045
              effects.addChild(spark)
              particles.push({ node: spark, x: request.nx, y: request.ny, vx: Math.cos(angle) * speed / width, vy: Math.sin(angle) * speed / height, life: 0, maxLife: 0.45 + (index % 3) * 0.1, size: 2 })
            }
          }
          for (let index = waves.length - 1; index >= 0; index -= 1) {
            const wave = waves[index]
            wave.age += 1 / 60
            const progress = Math.min(1, wave.age / wave.maxAge)
            wave.node.clear().circle(wave.x, wave.y, 8 + progress * Math.min(width, height) * 0.12).stroke({ color: wave.color, alpha: (1 - progress) * 0.8, width: 2.5 * (1 - progress) + 0.5 })
            if (progress >= 1) { wave.node.destroy(); waves.splice(index, 1) }
          }
          for (let index = particles.length - 1; index >= 0; index -= 1) {
            const particle = particles[index]
            if (particle.maxLife < 1) {
              particle.life += 1 / 60
              particle.x += particle.vx
              particle.y += particle.vy
              particle.node.position.set(particle.x * width, particle.y * height)
              particle.node.alpha = Math.max(0, 1 - particle.life / particle.maxLife)
              if (particle.life >= particle.maxLife) { particle.node.destroy(); particles.splice(index, 1) }
            }
          }
        }
        tickFn = tick
        app.ticker.add(tick)
      } catch {
        host.dataset.pixiFallback = 'true'
      }
    }
    void mount()
    return () => {
      disposed = true
      observer?.disconnect()
      observer = null
      burstsRef.current.length = 0
      if (initialized && tickFn) {
        try { app.ticker.remove(tickFn) } catch { /* ticker already stopped */ }
      }
      tickFn = null
      appRef.current = null
      if (initialized) {
        try { app.destroy(true, { children: true, texture: false }) } catch { /* Pixi cleanup is best effort */ }
      }
      try { canvasEl?.remove() } catch { /* already detached */ }
      canvasEl = null
    }
  }, [intensity])

  return <div ref={hostRef} className={className} style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', ...style }} />
})
