import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Container, Graphics, Ticker } from 'pixi.js'

export interface PixiPressureGaugeProps {
  pressure?: number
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

type Ember = { graphic: Graphics; angle: number; radius: number; speed: number; life: number; maxLife: number }
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function PixiPressureGauge({ pressure = 0.45, active = true, mode = 'Pump', cashoutFlash = false, burst = false, onCashout, className, style, size = 300, reducedMotion = false }: PixiPressureGaugeProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cashoutRef = useRef(cashoutFlash); const burstRef = useRef(burst); const onCashoutRef = useRef(onCashout)
  const pressureRef = useRef(pressure); const activeRef = useRef(active); const modeRef = useRef(mode); const reducedMotionRef = useRef(reducedMotion)
  cashoutRef.current = cashoutFlash; burstRef.current = burst; onCashoutRef.current = onCashout
  pressureRef.current = pressure; activeRef.current = active; modeRef.current = mode; reducedMotionRef.current = reducedMotion
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false; let app: Application | null = null; let observer: ResizeObserver | null = null; let ticker: ((ticker: Ticker) => void) | null = null
    const embers: Ember[] = []
    const mount = async () => {
      try {
      const box = host.getBoundingClientRect(); const dimension = Math.max(180, Math.round(Math.min(box.width || size, size))); const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application()
      await instance.init({ width: dimension, height: dimension, antialias: true, autoDensity: true, resolution: dpr, backgroundAlpha: 0, preference: 'webgl' })
      if (disposed) { try { instance.destroy(true, { children: true }) } catch { /* optional */ } return }
      app = instance; host.replaceChildren(instance.canvas); instance.canvas.style.width = '100%'; instance.canvas.style.height = '100%'
      const stage = new Container(); const background = new Graphics(); const ring = new Graphics(); const orb = new Graphics(); const shockwave = new Graphics(); const emberLayer = new Container()
      stage.addChild(background, ring, emberLayer, orb, shockwave); instance.stage.addChild(stage)
      for (let index = 0; index < 22; index += 1) {
        const graphic = new Graphics().circle(0, 0, 1.2 + (index % 3) * 0.55).fill({ color: index % 4 === 0 ? 0xfef3c7 : 0xf59e0b, alpha: 0.85 })
        emberLayer.addChild(graphic); embers.push({ graphic, angle: index * 0.73, radius: 34 + (index % 6) * 5, speed: 0.4 + (index % 5) * 0.08, life: index * 0.08, maxLife: 1.1 + (index % 4) * 0.12 })
      }
      let elapsed = 0; let previousCashout = cashoutRef.current
      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000); elapsed += delta
        const width = instance.renderer.width / dpr; const height = instance.renderer.height / dpr; const cx = width / 2; const cy = height / 2; const radius = Math.min(width, height) * 0.34
        const currentPressure = pressureRef.current; const currentMode = modeRef.current
        const value = clamp(Number.isFinite(currentPressure) ? currentPressure : 0, 0, 1); const accent = currentMode.toLowerCase().includes('drill') ? 0xf59e0b : 0x22d3ee
        background.clear().rect(0, 0, width, height).fill({ color: 0x070b16, alpha: 1 })
        for (let index = 0; index < 4; index += 1) background.circle(cx, cy, radius + index * 12).stroke({ color: accent, alpha: 0.04, width: 1 })
        ring.clear(); ring.arc(cx, cy, radius, -Math.PI * 0.75, Math.PI * 0.75).stroke({ color: 0x334155, alpha: 0.6, width: 14 }); ring.arc(cx, cy, radius, -Math.PI * 0.75, -Math.PI * 0.75 + Math.PI * 1.5 * value).stroke({ color: accent, alpha: 0.95, width: 14 }); ring.arc(cx, cy, radius + 12, -Math.PI * 0.75, -Math.PI * 0.75 + Math.PI * 1.5 * value).stroke({ color: accent, alpha: 0.25, width: 4 })
        const pulse = 1 + Math.sin(elapsed * 4.5) * 0.08
        orb.clear(); orb.circle(cx, cy, radius * 0.52 * pulse).fill({ color: accent, alpha: 0.08 }); orb.circle(cx, cy, radius * 0.38 * pulse).fill({ color: accent, alpha: 0.16 }); orb.circle(cx, cy, radius * 0.2 * pulse).fill({ color: 0xf8fafc, alpha: 0.9 }); orb.circle(cx, cy, radius * 0.16 * pulse).fill({ color: accent, alpha: 0.95 })
        shockwave.clear(); if (burstRef.current) { const wave = (elapsed * 130) % (radius * 2); shockwave.circle(cx, cy, wave).stroke({ color: 0xfef2f2, alpha: Math.max(0, 1 - wave / (radius * 2)), width: 4 }) }
        for (const ember of embers) { ember.life += delta; if (ember.life > ember.maxLife) ember.life = 0; const p = ember.life / ember.maxLife; const orbit = ember.radius + p * radius * 0.38; ember.graphic.position.set(cx + Math.cos(ember.angle + elapsed * ember.speed) * orbit, cy + Math.sin(ember.angle + elapsed * ember.speed) * orbit); ember.graphic.alpha = activeRef.current ? (1 - p) * 0.9 : 0 }
        if (cashoutRef.current && !previousCashout) onCashoutRef.current?.(); previousCashout = cashoutRef.current
      }
      ticker = tick; instance.ticker.add(tick)
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => { if (!app || !app.renderer || disposed) return; const next = host.getBoundingClientRect(); if (next.width <= 0 || next.height <= 0) return; const nextSize = Math.max(180, Math.round(Math.min(next.width, size))); app.renderer.resize(nextSize, nextSize) }); observer.observe(host)
      }
      } catch { host.dataset.pixiFallback = 'true' }
    }
    void mount()
    return () => { disposed = true; observer?.disconnect(); observer = null; if (app && ticker) { try { app.ticker.remove(ticker) } catch { /* already stopped */ } } ticker = null; try { app?.destroy(true, { children: true }) } catch { /* optional */ } app = null; host.replaceChildren() }
  }, [size])
  return <div ref={hostRef} className={className} style={{ width: '100%', height: size, maxWidth: size, ...style }} aria-label={`${mode} pressure gauge`} />
}
