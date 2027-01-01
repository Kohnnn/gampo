import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Assets, Container, FillGradient, Graphics, Sprite, Text, TextStyle, Texture, Ticker } from 'pixi.js'

export interface PixiRunnerCanvasProps {
  running?: boolean
  jumping?: boolean
  distance?: number
  multiplier?: number
  crashed?: boolean
  /** Visual theme: 'dino' neon runner or 'drill' subterranean strata bore. */
  variant?: 'dino' | 'drill'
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
  g.roundRect(-6, -height - 4, width + 12, height + 6, 8).fill({ color: 0xed4163, alpha: 0.18 + pulse * 0.12 })
  g.roundRect(2, -height, width - 4, height, 4).fill({ color: 0xfb7185, alpha: 0.88 })
  g.roundRect(width * 0.34, -height + 3, Math.max(3, width * 0.32), height - 6, 2).fill({
    color: 0xfff1f2,
    alpha: 0.96,
  })
  g.roundRect(-4, -9, width + 8, 9, 3)
    .fill({ color: 0x1e293b })
    .stroke({ color: 0xed4163, alpha: 0.92, width: 1.5 })
  g.circle(width / 2, -height, 4.5 + pulse * 1.8).fill({ color: 0xfda4af, alpha: 0.92 })
}

export function PixiRunnerCanvas({
  running = true,
  jumping = false,
  distance = 0,
  multiplier = 1,
  crashed = false,
  variant = 'dino',
  onCheckpoint,
  onCrash,
  className,
  style,
  height = 270,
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
  const variantRef = useRef(variant)

  jumpingRef.current = jumping
  crashedRef.current = crashed
  onCheckpointRef.current = onCheckpoint
  onCrashRef.current = onCrash
  runningRef.current = running
  distanceRef.current = distance
  multiplierRef.current = multiplier
  reducedMotionRef.current = reducedMotion
  variantRef.current = variant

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
      const rect = host.getBoundingClientRect()
      const width = Math.max(260, Math.round(rect.width || 640))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(190, Number.parseFloat(height) || 270)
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
        instance.destroy(true, { children: true })
        return
      }
      app = instance
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      instance.canvas.style.display = 'block'

      const background = new Graphics()
      const strata = new Graphics()
      const horizon = new Graphics()
      const aura = new Graphics()
      const obstacleLayer = new Container()
      const sparkLayer = new Container()
      const dinoHolder = new Container()

      // Crisp glowing multiplier readout HUD right on canvas
      const multHud = new Text({
        text: '1.00×',
        style: new TextStyle({
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 34,
          fontWeight: '900',
          fill: 0x00e701,
          dropShadow: { alpha: 0.78, blur: 10, color: 0x000000, distance: 2 },
        }),
      })
      multHud.anchor.set(1, 0)

      instance.stage.addChild(background, strata, horizon, obstacleLayer, sparkLayer, aura, dinoHolder, multHud)

      const fallbackDino = buildFallbackDino()
      dinoHolder.addChild(fallbackDino)

      if (variantRef.current === 'dino') {
        void Assets.load<Texture>(DINO_ASSET)
          .then((texture) => {
            if (disposed || !texture) return
            const sprite = new Sprite(texture)
            sprite.anchor.set(0.5, 0.96)
            const targetH = 64
            const scale = targetH / Math.max(1, texture.height)
            sprite.scale.set(scale)
            dinoHolder.removeChildren()
            dinoHolder.addChild(sprite)
          })
          .catch(() => {
            /* Keep vector fallback */
          })
      }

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

      const isDrillMode = variantRef.current === 'drill'
      const sparkPalette = isDrillMode
        ? [0xffce00, 0xf97316, 0xfde68a, 0x94a3b8]
        : [0x67e8f9, 0x00e701, 0xfde68a, 0x38bdf8]
      for (let index = 0; index < 36; index += 1) {
        const graphic = new Graphics()
        if (isDrillMode && index % 3 === 0) {
          // Shattering rock debris shards
          graphic.poly([-4, -2, 3, -4, 4, 3, -2, 4]).fill({ color: 0x64748b, alpha: 0.95 })
        } else {
          graphic.circle(0, 0, 1.4 + (index % 3) * 0.7).fill({ color: sparkPalette[index % sparkPalette.length], alpha: 0.94 })
        }
        sparkLayer.addChild(graphic)
        sparks.push({
          graphic,
          x: 0,
          y: 0,
          vx: isDrillMode ? (index % 2 === 0 ? 1 : -1) * (60 + (index % 5) * 28) : -95 - (index % 5) * 30,
          vy: isDrillMode ? -95 - (index % 5) * 35 : -24 + (index % 6) * 8,
          life: (index / 36) * 0.5,
          maxLife: 0.36 + (index % 4) * 0.1,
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
        const isDrill = variantRef.current === 'drill'

        const speed = isRunning && !isCrashed ? 215 + clamp(currentMultiplier, 1, 15) * 20 : 0
        trackScroll += speed * delta
        const world = distanceRef.current * 14 + trackScroll

        // Update crisp glowing multiplier HUD
        multHud.text = isCrashed ? 'BUST' : `${Math.max(1, currentMultiplier).toFixed(2)}×`
        multHud.style.fill = isCrashed ? 0xed4163 : currentMultiplier >= 5 ? 0xffce00 : 0x00e701
        multHud.position.set(w - 18, 12)

        if (isDrill) {
          // Subterranean rock strata parallax + spinning auger + shattering rock debris sparks
          dinoHolder.visible = false
          obstacleLayer.visible = false
          background.clear()
          const rockGrad = new FillGradient({
            type: 'linear',
            start: { x: 0, y: 0 },
            end: { x: 0, y: h },
            colorStops: [
              { offset: 0, color: '#141118' },
              { offset: 0.45, color: '#1f1612' },
              { offset: 0.85, color: '#2b160d' },
              { offset: 1, color: '#3b140b' },
            ],
            textureSpace: 'global',
          })
          background.rect(0, 0, w, h).fill(rockGrad)

          // Scrolling geological rock strata bands
          strata.clear()
          const bandH = 38
          const scrollY = (world * 0.45) % bandH
          for (let row = -1; row < Math.ceil(h / bandH) + 1; row += 1) {
            const y = row * bandH - scrollY
            const bandIdx = Math.floor((row * bandH + world * 0.45) / bandH)
            const shade = bandIdx % 2 === 0 ? 0x261d19 : 0x1c1614
            strata.rect(0, y, w * 0.34, bandH - 3).fill({ color: shade, alpha: 0.88 })
            strata.rect(w * 0.66, y, w * 0.34, bandH - 3).fill({ color: shade, alpha: 0.88 })
            // Glowing mineral seam flecks
            strata
              .rect(w * 0.34 - 14, y + 10, 12, 4)
              .fill({ color: 0xf59e0b, alpha: 0.35 })
              .rect(w * 0.66 + 2, y + 18, 14, 4)
              .fill({ color: 0xf97316, alpha: 0.35 })
          }

          // Bore shaft walls + molten glow at drill head
          horizon.clear()
          horizon.moveTo(w * 0.34, 0).lineTo(w * 0.34, h).stroke({ color: 0xf59e0b, alpha: 0.55, width: 2.5 })
          horizon.moveTo(w * 0.66, 0).lineTo(w * 0.66, h).stroke({ color: 0xf59e0b, alpha: 0.55, width: 2.5 })

          const drillX = w * 0.5 + (isRunning && !isCrashed ? Math.sin(elapsed * 44) * 2.5 : 0)
          const drillY = h * 0.62
          aura.clear()
          aura
            .circle(drillX, drillY + 12, 44 + Math.sin(elapsed * 14) * 5)
            .fill({ color: isCrashed ? 0xed4163 : 0xf97316, alpha: 0.24 })
          // Vector drill auger cone
          aura
            .moveTo(drillX - 24, drillY - 40)
            .lineTo(drillX + 24, drillY - 40)
            .lineTo(drillX, drillY + 26)
            .closePath()
            .fill({ color: 0xd97706 })
            .stroke({ color: 0xfef08a, width: 2 })
          for (let f = 0; f < 4; f += 1) {
            const fy = drillY - 32 + f * 14 + ((elapsed * 70) % 14)
            if (fy < drillY + 20) {
              const halfW = Math.max(4, 22 * (1 - (fy - (drillY - 40)) / 66))
              aura.moveTo(drillX - halfW, fy).lineTo(drillX + halfW, fy + 4).stroke({ color: 0xfef3c7, width: 2 })
            }
          }

          // Sparks & shattering rock debris erupting from bore tip
          for (let i = 0; i < sparks.length; i += 1) {
            const sp = sparks[i]
            sp.life += delta * (isRunning ? 1.8 : 0.4)
            if (sp.life >= sp.maxLife) {
              sp.life = 0
              sp.x = drillX + ((i % 7) - 3) * 5
              sp.y = drillY + 18
            }
            sp.x += sp.vx * delta * (isRunning ? 1.2 : 0.2)
            sp.y += (sp.vy + 180 * sp.life) * delta
            const ratio = clamp(sp.life / sp.maxLife, 0, 1)
            sp.graphic.position.set(sp.x, sp.y)
            sp.graphic.alpha = isRunning ? (1 - ratio) * 0.95 : 0.12
          }
          return
        }

        // Standard Cyber-Dino Runner Mode
        dinoHolder.visible = true
        obstacleLayer.visible = true

        if (isJumping && !wasJumping) jumpElapsed = 0
        wasJumping = isJumping
        if (isJumping) jumpElapsed += delta
        else jumpElapsed = 0

        const jumpDuration = reducedMotionRef.current ? 0.14 : 0.62
        const jumpPhase = isJumping ? clamp(jumpElapsed / jumpDuration, 0, 1) : 0
        const jumpArc = isJumping ? Math.sin(jumpPhase * Math.PI) * h * 0.34 : 0

        background.clear()
        const skyGrad = new FillGradient({
          type: 'linear',
          start: { x: 0, y: 0 },
          end: { x: 0, y: h },
          colorStops: [
            { offset: 0, color: '#050b14' },
            { offset: 0.45, color: '#0c1a2c' },
            { offset: 0.78, color: '#091522' },
            { offset: 1, color: '#050c14' },
          ],
          textureSpace: 'global',
        })
        background.rect(0, 0, w, h).fill(skyGrad)

        // Parallax neon skyline + subsurface rock strata below track
        strata.clear()
        for (let i = 0; i < 20; i += 1) {
          const sx = (((i * 97 + 23) - world * 0.04) % w + w) % w
          const sy = ((i * 37 + 11) % Math.max(20, Math.floor(horizonY - 14))) + 8
          strata.circle(sx, sy, 0.8 + (i % 2) * 0.5).fill({ color: 0xbae6fd, alpha: 0.35 })
        }
        const ridgeW = 68
        const ridgeOffset = (world * 0.14) % ridgeW
        for (let x = -ridgeW; x < w + ridgeW; x += ridgeW) {
          const idx = Math.floor((x + world * 0.14) / ridgeW)
          const bH = 14 + (Math.abs(idx * 29) % 28)
          strata
            .rect(x - ridgeOffset, horizonY - bH, ridgeW - 10, bH)
            .fill({ color: 0x132436, alpha: 0.78 })
            .stroke({ color: 0x22d3ee, alpha: 0.16, width: 1 })
        }
        // Parallax subsurface ground strata layers below ground line
        const strataStep = 56
        const strataShift = (world * 0.75) % strataStep
        for (let x = -strataStep; x < w + strataStep; x += strataStep) {
          strata
            .roundRect(x - strataShift, ground + 10, strataStep - 14, 7, 3)
            .fill({ color: 0x1a2c38, alpha: 0.75 })
          strata
            .roundRect(x - strataShift * 1.15 + 18, ground + 24, strataStep - 18, 6, 3)
            .fill({ color: 0x0f212e, alpha: 0.85 })
        }

        // Parallax perspective horizon grid
        horizon.clear()
        horizon.moveTo(0, horizonY).lineTo(w, horizonY).stroke({ color: 0x38bdf8, alpha: 0.32, width: 1.5 })
        for (let i = 1; i <= 4; i += 1) {
          const ratio = Math.pow(i / 4, 1.5)
          const y = horizonY + (ground - horizonY) * ratio
          horizon.moveTo(0, y).lineTo(w, y).stroke({ color: 0x0e7490, alpha: 0.24 + ratio * 0.2, width: 1 })
        }
        const colSpacing = 74
        const gridShift = (world * 0.65) % colSpacing
        for (let x = -colSpacing; x <= w + colSpacing * 2; x += colSpacing) {
          const gx = x - gridShift
          const topX = w * 0.5 + (gx - w * 0.5) * 0.32
          horizon.moveTo(topX, horizonY).lineTo(gx, ground).stroke({ color: 0x155e75, alpha: 0.35, width: 1 })
        }
        horizon.moveTo(0, ground).lineTo(w, ground).stroke({ color: 0x00e701, alpha: 0.24, width: 8 })
        horizon.moveTo(0, ground).lineTo(w, ground).stroke({ color: 0x67e8f9, alpha: 0.92, width: 2 })

        const dinoX = w * 0.22
        const strideBob = isRunning && !isJumping && !isCrashed ? Math.abs(Math.sin(elapsed * 16)) * 3.5 : 0
        const idleBob = !isRunning && !isCrashed ? Math.sin(elapsed * 3.2) * 1.6 : 0
        const dinoY = ground - jumpArc - strideBob + idleBob

        dinoHolder.position.set(dinoX, dinoY)
        if (isCrashed) {
          dinoHolder.rotation = -0.34
          dinoHolder.alpha = 0.78
        } else if (isJumping) {
          dinoHolder.rotation = -0.28 * Math.cos(jumpPhase * Math.PI)
          dinoHolder.alpha = 1
        } else if (isRunning) {
          dinoHolder.rotation = 0.04 + Math.sin(elapsed * 16) * 0.03
          dinoHolder.alpha = 1
        } else {
          dinoHolder.rotation = 0
          dinoHolder.alpha = 1
        }

        aura.clear()
        const auraPulse = 0.5 + 0.5 * Math.sin(elapsed * 6)
        const shadowScale = clamp(1 - jumpArc / (h * 0.5), 0.42, 1)
        const auraColor = isCrashed ? 0xed4163 : 0x00e701
        aura.ellipse(dinoX, ground + 2, 42 * shadowScale, 8 * shadowScale).fill({ color: auraColor, alpha: 0.16 + auraPulse * 0.08 })
        aura.ellipse(dinoX, ground + 2, 34 * shadowScale, 5.5 * shadowScale).stroke({ color: auraColor, alpha: 0.65, width: 1.5 })
        aura.circle(dinoX, dinoY - 28, 36 + auraPulse * 6).fill({ color: auraColor, alpha: 0.07 })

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
            if (hitX && hitY) collided = true
          }
        })

        for (let i = 0; i < sparks.length; i += 1) {
          const spark = sparks[i]
          spark.life += delta * (isRunning ? 1.55 : 0.7)
          if (spark.life >= spark.maxLife) {
            spark.life = 0
            spark.x = dinoX - 24 + ((i % 5) - 2) * 5
            spark.y = dinoY - 6 - (i % 4) * 5
          }
          spark.x += spark.vx * delta * (isRunning ? 1.25 : 0.25)
          spark.y += spark.vy * delta
          const ratio = clamp(spark.life / spark.maxLife, 0, 1)
          spark.graphic.position.set(spark.x, spark.y)
          spark.graphic.alpha = isRunning ? (1 - ratio) * 0.92 : (1 - ratio) * 0.28
        }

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
        if (!isCrashed && !collided) crashSent = false
      }

      ticker = tick
      instance.ticker.add(tick)
      observer = new ResizeObserver(() => {
        if (!app || disposed) return
        const next = host.getBoundingClientRect()
        app.renderer.resize(Math.max(260, Math.round(next.width || width)), resolvedHeight)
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
  }, [height, variant])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ width: '100%', height, minHeight: 200, borderRadius: 14, overflow: 'hidden', ...style }}
      aria-label={variant === 'drill' ? 'Subterranean rock strata drill bore' : 'Cyber-dino neon sprint track'}
    />
  )
}
