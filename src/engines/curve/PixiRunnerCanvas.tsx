import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Container, Graphics, Ticker } from 'pixi.js'

export interface PixiRunnerCanvasProps {
  running?: boolean
  jumping?: boolean
  distance?: number
  multiplier?: number
  crashed?: boolean
  onCheckpoint?: (multiplier: number) => void
  onCrash?: () => void
  className?: string
  style?: CSSProperties
  height?: number | string
  reducedMotion?: boolean
}
type Spark = { graphic: Graphics; x: number; y: number; vx: number; vy: number; life: number; maxLife: number }
type Obstacle = { graphic: Graphics; x: number; width: number; height: number }
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function PixiRunnerCanvas({ running = true, jumping = false, distance = 0, multiplier = 1, crashed = false, onCheckpoint, onCrash, className, style, height = 260, reducedMotion = false }: PixiRunnerCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null); const jumpingRef = useRef(jumping); const crashedRef = useRef(crashed); const onCheckpointRef = useRef(onCheckpoint); const onCrashRef = useRef(onCrash)
  const runningRef = useRef(running); const distanceRef = useRef(distance); const multiplierRef = useRef(multiplier); const reducedMotionRef = useRef(reducedMotion)
  jumpingRef.current = jumping; crashedRef.current = crashed; onCheckpointRef.current = onCheckpoint; onCrashRef.current = onCrash
  runningRef.current = running; distanceRef.current = distance; multiplierRef.current = multiplier; reducedMotionRef.current = reducedMotion
  useEffect(() => {
    const host = hostRef.current; if (!host) return
    let disposed = false; let app: Application | null = null; let observer: ResizeObserver | null = null; let ticker: ((ticker: Ticker) => void) | null = null
    const sparks: Spark[] = []; const obstacles: Obstacle[] = []
    const mount = async () => {
      const rect = host.getBoundingClientRect(); const width = Math.max(260, Math.round(rect.width || 640)); const resolvedHeight = typeof height === 'number' ? height : Math.max(180, Number.parseFloat(height) || 260); const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application(); await instance.init({ width, height: resolvedHeight, antialias: true, autoDensity: true, resolution: dpr, backgroundAlpha: 0, preference: 'webgl' })
      if (disposed) { instance.destroy(true, { children: true }); return }
      app = instance; host.replaceChildren(instance.canvas); instance.canvas.style.width = '100%'; instance.canvas.style.height = '100%'
      const background = new Graphics(); const horizon = new Graphics(); const player = new Graphics(); const obstacleLayer = new Container(); const sparkLayer = new Container(); instance.stage.addChild(background, horizon, obstacleLayer, sparkLayer, player)
      const seeds = [0.85, 1.65, 2.55, 3.45, 4.6]
      seeds.forEach((seed, index) => { const obstacleWidth = 22 + (index % 2) * 8; const obstacleHeight = 42 + (index % 3) * 10; const graphic = new Graphics().roundRect(0, 0, obstacleWidth, obstacleHeight, 6).fill({ color: index % 2 ? 0xf97316 : 0xfb7185, alpha: 0.9 }); obstacleLayer.addChild(graphic); obstacles.push({ graphic, x: seed, width: obstacleWidth, height: obstacleHeight }) })
      for (let index = 0; index < 26; index += 1) { const graphic = new Graphics().circle(0, 0, 1 + (index % 3) * 0.45).fill({ color: index % 2 ? 0xfde68a : 0x67e8f9, alpha: 0.9 }); sparkLayer.addChild(graphic); sparks.push({ graphic, x: 0, y: 0, vx: -20 - (index % 5) * 7, vy: -15 + (index % 6) * 4, life: index * 0.04, maxLife: 0.55 + (index % 4) * 0.12 }) }
      let elapsed = 0; let lastCheckpoint = 0; let crashSent = false
      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000); elapsed += delta
        const canvasWidth = instance.renderer.width / dpr; const canvasHeight = instance.renderer.height / dpr; const ground = canvasHeight * 0.76; const currentMultiplier = multiplierRef.current; const speed = runningRef.current ? 110 + clamp(currentMultiplier, 1, 20) * 5 : 0; const world = distanceRef.current + elapsed * speed * 0.01
        const jumpPhase = jumpingRef.current ? Math.min(1, (elapsed % 0.9) / 0.9) : 0; const jumpArc = jumpingRef.current ? Math.sin(jumpPhase * Math.PI) * canvasHeight * 0.25 : 0
        background.clear().rect(0, 0, canvasWidth, canvasHeight).fill({ color: 0x050816, alpha: 1 }); horizon.clear()
        for (let index = 0; index < 7; index += 1) { const y = canvasHeight * (0.18 + index * 0.08); const offset = (world * (index + 1) * 0.08) % canvasWidth; horizon.moveTo(-offset, y).lineTo(canvasWidth - offset, y).stroke({ color: 0x1e40af, alpha: 0.16, width: 1 }) }
        horizon.moveTo(0, ground).lineTo(canvasWidth, ground).stroke({ color: 0x22d3ee, alpha: 0.7, width: 2 })
        for (let index = 0; index < 12; index += 1) { const x = ((index * 90 - (world * 0.6) % 90) + canvasWidth) % canvasWidth; horizon.moveTo(x, ground).lineTo(canvasWidth / 2 + (x - canvasWidth / 2) * 0.22, canvasHeight).stroke({ color: 0x164e63, alpha: 0.4, width: 1 }) }
        player.clear().roundRect(0, 0, 28, 34, 8).fill({ color: 0x22d3ee, alpha: 0.95 }).circle(21, 10, 3).fill({ color: 0xfef3c7, alpha: 0.9 }); player.position.set(canvasWidth * 0.23, ground - 34 - jumpArc)
        obstacleLayer.children.forEach((child, index) => { const obstacle = obstacles[index]; const x = canvasWidth + obstacle.x * 180 - ((world * 0.9) % (canvasWidth + 260)); obstacle.graphic.position.set(x, ground - obstacle.height) })
        for (const spark of sparks) { spark.life += delta; if (spark.life > spark.maxLife) spark.life = 0; const p = spark.life / spark.maxLife; spark.x = canvasWidth * 0.23 - p * 36 + spark.vx * p * 0.4; spark.y = ground - 8 + spark.vy * p; spark.graphic.position.set(spark.x, spark.y); spark.graphic.alpha = (1 - p) * 0.85 }
        const nextCheckpoint = Math.floor(Math.max(0, multiplierRef.current) * 2) / 2; if (nextCheckpoint > lastCheckpoint) { lastCheckpoint = nextCheckpoint; onCheckpointRef.current?.(nextCheckpoint) }
        const nearObstacle = obstacles.some((obstacle) => { const x = canvasWidth + obstacle.x * 180 - ((world * 0.9) % (canvasWidth + 260)); return x > canvasWidth * 0.18 && x < canvasWidth * 0.3 && !jumpingRef.current })
        if ((crashedRef.current || nearObstacle) && !crashSent) { crashSent = true; onCrashRef.current?.() }
        if (!crashedRef.current && !nearObstacle) crashSent = false
      }
      ticker = tick; instance.ticker.add(tick); observer = new ResizeObserver(() => { if (!app || disposed) return; const next = host.getBoundingClientRect(); app.renderer.resize(Math.max(260, Math.round(next.width || width)), resolvedHeight) }); observer.observe(host)
    }
    void mount(); return () => { disposed = true; observer?.disconnect(); if (app && ticker) app.ticker.remove(ticker); app?.destroy(true, { children: true }); app = null; host.replaceChildren() }
  }, [height])
  return <div ref={hostRef} className={className} style={{ width: '100%', height, minHeight: 180, ...style }} aria-label="Neon runner" />
}
