import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Assets, Container, FillGradient, Graphics, Sprite, Texture, Ticker } from 'pixi.js'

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

type Spark = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
}

type Hurdle = {
  container: Container
  beam: Graphics
  seed: number
  width: number
  height: number
}

const DINO_ASSET = '/assets/games/dino/dino-cyber.webp'
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function buildFallbackDino(): Graphics {
  const g = new Graphics()
  g.roundRect(-24, -46, 48, 36, 10).fill({ color: 0x164e63 }).stroke({ color: 0x22d3ee, width: 2 })
  g.roundRect(10, -56, 26, 20, 6).fill({ color: 0x0e7490 }).stroke({ color: 0x67e8f9, width: 1.5 })
  g.circle(26, -48, 3).fill({ color: 0x67e8f9 })
  g.roundRect(-14, -12, 10, 12, 3).fill({ color: 0x22d3ee })
  g.roundRect(6, -12, 10, 12, 3).fill({ color: 0x22d3ee })
  return g
}

function drawLaserHurdle(g: Graphics, width: number, height: number, pulse: number) {
  g.clear()
  // Outer crimson energy bloom
  g.roundRect(-6, -height - 4, width + 12, height + 6, 8).fill({ color: 0xf43f5e, alpha: 0.16 + pulse * 0.1 })
  // Mid laser beam
  g.roundRect(2, -height, width - 4, height, 4).fill({ color: 0xfb7185, alpha: 0.85 })
  // Hot white-rose core
  g.roundRect(width * 0.34, -height + 3, Math.max(3, width * 0.32), height - 6, 2).fill({
    color: 0xfff1f2,
    alpha: 0.95,
  })
  // Armored emitter base
  g.roundRect(-4, -9, width + 8, 9, 3)
    .fill({ color: 0x1e293b })
    .stroke({ color: 0xf43f5e, alpha: 0.9, width: 1.5 })
  // Top emitter cap spark
  g.circle(width / 2, -height, 4.5 + pulse * 1.8).fill({ color: 0xfda4af, alpha: 0.9 })
}

export function PixiRunnerCanvas({
  running = true,
  jumping = false,
  distance = 0,
  multiplier = 1,
  crashed = false,
  onCheckpoint,
  onCrash,
  className,
  style,
  height = 260,
  reducedMotion = false,
}: PixiRunnerCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const jumpingRef = useRef(jumping)
  const crashedRef = useRef(crashed)
  const onCheckpointRef = useRef(onCheckpoint)
  const onCrashRef = useRef(onCrash)
  const runningRef = useRef(running)
  const distanceRef = useRef(distance)
  const multiplierRef = useRef(multiplier)
  const reducedMotionRef = useRef(reducedMotion)

  jumpingRef.current = jumping
  crashedRef.current = crashed
  onCheckpointRef.current = onCheckpoint
  onCrashRef.current = onCrash
  runningRef.current = running
  distanceRef.current = distance
  multiplierRef.current = multiplier
  reducedMotionRef.current = reducedMotion

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let app: Application | null = null
    let observer: ResizeObserver | null = null
    let ticker: ((ticker: Ticker) => void) | null = null
    const sparks: Spark[] = []
    const hurdles: Hurdle[] = []

    const mount = async () => {
      try {
      const rect = host.getBoundingClientRect()
      const width = Math.max(260, Math.round(rect.width || 640))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(190, Number.parseFloat(height) || 260)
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

      const background = new Graphics()
      const skyline = new Graphics()
      const horizon = new Graphics()
      const aura = new Graphics()
      const obstacleLayer = new Container()
      const sparkLayer = new Container()
      const dinoHolder = new Container()

      instance.stage.addChild(background, skyline, horizon, obstacleLayer, sparkLayer, aura, dinoHolder)

      // Fallback cyber-dino until raster texture loads
      const fallbackDino = buildFallbackDino()
      dinoHolder.addChild(fallbackDino)

      void Assets.load<Texture>(DINO_ASSET)
        .then((texture) => {
          if (disposed || !texture) return
          const sprite = new Sprite(texture)
          sprite.anchor.set(0.5, 0.96)
          // Preserve ~512x274 aspect ratio cleanly around ~62px tall (~114px wide)
          const targetH = 62
          const scale = targetH / Math.max(1, texture.height)
          sprite.scale.set(scale)
          dinoHolder.removeChildren()
          dinoHolder.addChild(sprite)
        })
        .catch(() => {
          /* Keep clean vector fallback */
        })

      // Glowing crimson laser hurdles
      const seeds = [0.95, 1.85, 2.85, 3.85]
      seeds.forEach((seed, index) => {
        const container = new Container()
        const beam = new Graphics()
        const hurdleWidth = 14 + (index % 2) * 4
        const hurdleHeight = 40 + (index % 3) * 8
        drawLaserHurdle(beam, hurdleWidth, hurdleHeight, 0.5)
        container.addChild(beam)
        obstacleLayer.addChild(container)
        hurdles.push({ container, beam, seed, width: hurdleWidth, height: hurdleHeight })
      })

      // Spark trail particles
      const sparkPalette = [0x67e8f9, 0x22d3ee, 0xfde68a, 0x38bdf8]
      for (let index = 0; index < 28; index += 1) {
        const graphic = new Graphics()
          .circle(0, 0, 1.2 + (index % 3) * 0.6)
          .fill({ color: sparkPalette[index % sparkPalette.length], alpha: 0.92 })
        sparkLayer.addChild(graphic)
        sparks.push({
          graphic,
          x: 0,
          y: 0,
          vx: -90 - (index % 5) * 28,
          vy: -18 + (index % 6) * 7,
          life: (index / 28) * 0.5,
          maxLife: 0.35 + (index % 4) * 0.09,
        })
      }

      let elapsed = 0
      let trackScroll = 0
      let lastCheckpoint = 0
      let crashSent = false
      let wasJumping = false
      let jumpElapsed = 0

      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000)
        elapsed += delta

        const w = instance.renderer.width / dpr
        const h = instance.renderer.height / dpr
        const ground = h * 0.78
        const horizonY = h * 0.44
        const isRunning = runningRef.current
        const isCrashed = crashedRef.current
        const isJumping = jumpingRef.current
        const currentMultiplier = multiplierRef.current

        const speed = isRunning && !isCrashed ? 210 + clamp(currentMultiplier, 1, 15) * 18 : 0
        trackScroll += speed * delta
        const world = distanceRef.current * 14 + trackScroll

        // Smooth deterministic jump arc triggered when jumping becomes true
        if (isJumping && !wasJumping) {
          jumpElapsed = 0
        }
        wasJumping = isJumping
        if (isJumping) {
          jumpElapsed += delta
        } else {
          jumpElapsed = 0
        }
        const jumpDuration = reducedMotionRef.current ? 0.14 : 0.62
        const jumpPhase = isJumping ? clamp(jumpElapsed / jumpDuration, 0, 1) : 0
        const jumpArc = isJumping ? Math.sin(jumpPhase * Math.PI) * h * 0.32 : 0

        // Deep cyberpunk sky backdrop
        background.clear()
        const skyGrad = new FillGradient({
          type: 'linear',
          start: { x: 0, y: 0 },
          end: { x: 0, y: h },
          colorStops: [
            { offset: 0, color: '#040714' },
            { offset: 0.45, color: '#09152b' },
            { offset: 0.78, color: '#071022' },
            { offset: 1, color: '#040814' },
          ],
          textureSpace: 'global',
        })
        background.rect(0, 0, w, h).fill(skyGrad)

        // Parallax neon skyline + stars
        skyline.clear()
        for (let i = 0; i < 20; i += 1) {
          const sx = (((i * 97 + 23) - world * 0.04) % w + w) % w
          const sy = ((i * 37 + 11) % Math.max(20, Math.floor(horizonY - 14))) + 8
          skyline.circle(sx, sy, 0.8 + (i % 2) * 0.5).fill({ color: 0xbae6fd, alpha: 0.35 })
        }
        // Far cyber silhouette ridge
        const ridgeW = 68
        const ridgeOffset = (world * 0.14) % ridgeW
        for (let x = -ridgeW; x < w + ridgeW; x += ridgeW) {
          const idx = Math.floor((x + world * 0.14) / ridgeW)
          const bH = 14 + (Math.abs(idx * 29) % 28)
          skyline
            .rect(x - ridgeOffset, horizonY - bH, ridgeW - 10, bH)
            .fill({ color: 0x0f1f3d, alpha: 0.75 })
            .stroke({ color: 0x22d3ee, alpha: 0.14, width: 1 })
        }

        // Parallax neon horizon speed grid
        horizon.clear()
        horizon.moveTo(0, horizonY).lineTo(w, horizonY).stroke({ color: 0x38bdf8, alpha: 0.35, width: 1.5 })
        // Horizontal perspective depth lines between horizon and bottom
        for (let i = 1; i <= 5; i += 1) {
          const ratio = Math.pow(i / 5, 1.5)
          const y = horizonY + (h - horizonY) * ratio
          horizon.moveTo(0, y).lineTo(w, y).stroke({ color: 0x0e7490, alpha: 0.25 + ratio * 0.22, width: 1 })
        }
        // Scrolling perspective floor speed lines
        const colSpacing = 74
        const gridShift = (world * 0.65) % colSpacing
        for (let x = -colSpacing; x <= w + colSpacing * 2; x += colSpacing) {
          const gx = x - gridShift
          const topX = w * 0.5 + (gx - w * 0.5) * 0.32
          horizon.moveTo(topX, horizonY).lineTo(gx, h).stroke({ color: 0x155e75, alpha: 0.38, width: 1 })
        }
        // Glowing neon track surface
        horizon.moveTo(0, ground).lineTo(w, ground).stroke({ color: 0x22d3ee, alpha: 0.25, width: 8 })
        horizon.moveTo(0, ground).lineTo(w, ground).stroke({ color: 0x67e8f9, alpha: 0.9, width: 2 })

        // Cyber-dino positioning, aura ring, and jump tilt
        const dinoX = w * 0.22
        const strideBob = isRunning && !isJumping && !isCrashed ? Math.abs(Math.sin(elapsed * 16)) * 3.5 : 0
        const idleBob = !isRunning && !isCrashed ? Math.sin(elapsed * 3.2) * 1.6 : 0
        const dinoY = ground - jumpArc - strideBob + idleBob

        dinoHolder.position.set(dinoX, dinoY)
        if (isCrashed) {
          dinoHolder.rotation = -0.32
          dinoHolder.alpha = 0.78
        } else if (isJumping) {
          // Tilt upward smoothly on launch, level at peak, dip slightly into landing
          dinoHolder.rotation = -0.26 * Math.cos(jumpPhase * Math.PI)
          dinoHolder.alpha = 1
        } else if (isRunning) {
          dinoHolder.rotation = 0.04 + Math.sin(elapsed * 16) * 0.03
          dinoHolder.alpha = 1
        } else {
          dinoHolder.rotation = 0
          dinoHolder.alpha = 1
        }

        // Crisp neon aura ring underneath/around cyber-dino
        aura.clear()
        const auraPulse = 0.5 + 0.5 * Math.sin(elapsed * 6)
        const shadowScale = clamp(1 - jumpArc / (h * 0.5), 0.45, 1)
        const auraColor = isCrashed ? 0xf43f5e : 0x22d3ee
        aura.ellipse(dinoX, ground + 2, 42 * shadowScale, 8 * shadowScale).fill({ color: auraColor, alpha: 0.16 + auraPulse * 0.08 })
        aura.ellipse(dinoX, ground + 2, 34 * shadowScale, 5.5 * shadowScale).stroke({ color: auraColor, alpha: 0.65, width: 1.5 })
        aura.circle(dinoX, dinoY - 28, 36 + auraPulse * 6).fill({ color: auraColor, alpha: 0.07 })

        // Update glowing crimson laser hurdles
        const loopSpan = Math.max(w + 340, 960)
        const hurdlePulse = 0.5 + 0.5 * Math.sin(elapsed * 12)
        let collided = false

        hurdles.forEach((hurdle) => {
          const offset = (world * 0.88) % loopSpan
          const rawX = w + hurdle.seed * 240 - offset
          const x = ((rawX + 120) % loopSpan) - 120
          hurdle.container.position.set(x, ground)
          hurdle.container.visible = isRunning || isCrashed
          if (isRunning || isCrashed) {
            drawLaserHurdle(hurdle.beam, hurdle.width, hurdle.height, hurdlePulse)
          }
          if (isRunning && !isCrashed) {
            const hitX = x + hurdle.width > dinoX - 18 && x < dinoX + 26
            const hitY = jumpArc < hurdle.height * 0.72
            if (hitX && hitY) {
              collided = true
            }
          }
        })

        // Spark trail streaming from cyber-dino feet
        for (let i = 0; i < sparks.length; i += 1) {
          const spark = sparks[i]
          spark.life += delta * (isRunning ? 1.5 : 0.7)
          if (spark.life >= spark.maxLife) {
            spark.life = 0
            spark.x = dinoX - 24 + ((i % 5) - 2) * 5
            spark.y = dinoY - 6 - (i % 4) * 5
          }
          spark.x += spark.vx * delta * (isRunning ? 1.2 : 0.25)
          spark.y += spark.vy * delta
          const ratio = clamp(spark.life / spark.maxLife, 0, 1)
          spark.graphic.position.set(spark.x, spark.y)
          spark.graphic.alpha = isRunning ? (1 - ratio) * 0.9 : (1 - ratio) * 0.28
        }

        // Checkpoints & crash reporting
        if (isRunning) {
          const nextCheckpoint = Math.floor(Math.max(0, currentMultiplier) * 2) / 2
          if (nextCheckpoint > lastCheckpoint) {
            lastCheckpoint = nextCheckpoint
            onCheckpointRef.current?.(nextCheckpoint)
          }
        } else if (!isCrashed) {
          lastCheckpoint = 0
        }

        if (isRunning && (isCrashed || collided) && !crashSent) {
          crashSent = true
          onCrashRef.current?.()
        }
        if (!isCrashed && !collided) {
          crashSent = false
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
      style={{ width: '100%', height, minHeight: 200, borderRadius: 14, overflow: 'hidden', ...style }}
      aria-label="Cyber-dino neon sprint track"
    />
  )
}
