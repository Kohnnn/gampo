import { useEffect, useImperativeHandle, useMemo, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { nextInt } from '../../core/rng'

export interface SlideRibbonTile {
  label: string
  multiplier?: number
  color?: number | string
}
export interface PixiSlideRibbonHandle {
  slide: (tileIndex?: number) => void
  reset: () => void
}
export interface PixiSlideRibbonProps {
  tiles?: readonly SlideRibbonTile[]
  multipliers?: readonly number[]
  selectedIndex?: number
  sliding?: boolean
  onComplete?: (tile: SlideRibbonTile, index: number) => void
  onSlideStart?: () => void
  width?: number | string
  height?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const COLORS = [0x127d65, 0x216c9e, 0x8b3d66, 0xb1772e, 0x5c4d91]

function colorValue(value: number | string | undefined, fallback: number): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value.replace('#', ''), 16)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

type RibbonVisual = {
  ribbon: Container
  needle: Graphics
  tileWidth: number
  centerX: number
  padLoops: number
  cycleWidth: number
  baseOffset: number
  currentOffset: number
  settled: boolean
}

export const PixiSlideRibbon = forwardRef<PixiSlideRibbonHandle, PixiSlideRibbonProps>(function PixiSlideRibbon({
  tiles,
  multipliers = [1.1, 1.25, 1.5, 2, 3, 5, 10],
  selectedIndex,
  sliding = false,
  onComplete,
  onSlideStart,
  width = 720,
  height = 140,
  className,
  style,
  children,
}, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const spinRef = useRef<{ start: number; from: number; to: number; index: number } | null>(null)
  const visualRef = useRef<RibbonVisual | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSlideStart)
  completeRef.current = onComplete
  startRef.current = onSlideStart

  const normalizedTiles: readonly SlideRibbonTile[] = useMemo(
    () => tiles ?? multipliers.map((multiplier) => ({ label: `${multiplier}x`, multiplier })),
    [tiles, multipliers],
  )

  const beginSlide = (requested?: number) => {
    const visual = visualRef.current
    if (!visual || normalizedTiles.length === 0) return
    const count = normalizedTiles.length
    const index = Math.min(count - 1, Math.max(0, requested ?? selectedIndex ?? nextInt('slide-ribbon:target', count)))
    // Normalize current offset seamlessly into the start band so repeated slides never expose an edge
    const rel = ((visual.currentOffset - visual.baseOffset) % visual.cycleWidth + visual.cycleWidth) % visual.cycleWidth
    const normalizedFrom = visual.baseOffset - (visual.cycleWidth - rel)
    visual.ribbon.x = normalizedFrom
    visual.currentOffset = normalizedFrom
    visual.settled = false
    const loops = 3 + nextInt('slide-ribbon:loops', 2)
    const targetTileIndex = (visual.padLoops + loops) * count + index
    const target = visual.centerX - (targetTileIndex + 0.5) * visual.tileWidth
    spinRef.current = { start: performance.now(), from: normalizedFrom, to: target, index }
    startRef.current?.()
  }

  useImperativeHandle(ref, () => ({
    slide: beginSlide,
    reset: () => {
      spinRef.current = null
      const visual = visualRef.current
      if (!visual) return
      visual.ribbon.x = visual.baseOffset
      visual.currentOffset = visual.baseOffset
      visual.settled = false
      visual.needle.rotation = 0
    },
  }), [normalizedTiles, selectedIndex])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let initialized = false
    let observer: ResizeObserver | null = null
    let tickFn: ((ticker: Ticker) => void) | null = null
    let canvasEl: HTMLCanvasElement | null = null
    const app = new Application()

    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        const initBounds = host.getBoundingClientRect()
        const initWidth = Math.max(280, Math.round(initBounds.width || Number(width) || 720))
        const initHeight = Math.max(92, Math.round(initBounds.height || Number(height) || 140))
        await app.init({
          preference: 'webgl',
          failIfMajorPerformanceCaveat: false,
          antialias: true,
          autoDensity: true,
          resolution: dpr,
          backgroundAlpha: 0,
          width: initWidth,
          height: initHeight,
        })
        initialized = true
        if (disposed) {
          try { app.destroy(true) } catch { /* optional renderer cleanup */ }
          return
        }
        canvasEl = app.canvas
        host.appendChild(app.canvas)
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'

        const stageRoot = new Container()
        app.stage.addChild(stageRoot)

        const layout = (isResizeEvent = false) => {
          if (disposed || !app.renderer || normalizedTiles.length === 0) return
          const bounds = host.getBoundingClientRect()
          if (isResizeEvent && visualRef.current && (bounds.width <= 0 || bounds.height <= 0)) {
            return
          }
          const viewWidth = Math.max(280, Math.round(bounds.width || Number(width) || 720))
          const viewHeight = Math.max(92, Math.round(bounds.height || Number(height) || 140))
          app.renderer.resize(viewWidth, viewHeight)
          const tileWidth = Math.max(76, Math.min(118, viewWidth / 6.5))
          const tileHeight = Math.min(viewHeight * 0.56, 78)
          const centerX = viewWidth / 2
          const count = normalizedTiles.length
          const minPadTiles = Math.max(8, Math.ceil((viewWidth / 2 + 240) / tileWidth))
          const padLoops = Math.max(2, Math.ceil(minPadTiles / count))
          const totalLoops = Math.max(6, padLoops * 2 + 5)
          const totalTiles = totalLoops * count
          const cycleWidth = count * tileWidth
          const startTileIndex = padLoops * count + Math.min(count - 1, Math.max(0, selectedIndex ?? 0))
          const baseOffset = centerX - (startTileIndex + 0.5) * tileWidth

          const prev = visualRef.current
          let preservedOffset = baseOffset
          if (prev && prev.tileWidth > 0) {
            const tileUnderCenter = (prev.centerX - prev.currentOffset) / prev.tileWidth - 0.5
            const modIndex = ((tileUnderCenter % count) + count) % count
            preservedOffset = centerX - (padLoops * count + modIndex + 0.5) * tileWidth
          }

          stageRoot.removeChildren().forEach((child) => child.destroy({ children: true }))

          const ribbon = new Container()
          ribbon.y = viewHeight / 2 + 4
          for (let tileIdx = 0; tileIdx < totalTiles; tileIdx += 1) {
            const tile = normalizedTiles[tileIdx % count]
            const x = tileIdx * tileWidth
            const card = new Graphics()
              .roundRect(x + 4, -tileHeight / 2, tileWidth - 8, tileHeight, 10)
              .fill(colorValue(tile.color, COLORS[tileIdx % COLORS.length]))
              .stroke({ color: 0xf0c760, width: 1.3, alpha: 0.65 })
            ribbon.addChild(card)
            const label = new Text({
              text: tile.label,
              style: new TextStyle({
                fontFamily: 'Georgia, serif',
                fontSize: Math.max(13, tileWidth * 0.19),
                fill: 0xfff2c3,
                fontWeight: '700',
                align: 'center',
              }),
            })
            label.anchor.set(0.5)
            label.position.set(x + tileWidth / 2, 0)
            ribbon.addChild(label)
          }
          ribbon.x = preservedOffset
          stageRoot.addChild(ribbon)

          const centerGuide = new Graphics()
            .moveTo(centerX, 18)
            .lineTo(centerX, viewHeight - 16)
            .stroke({ color: 0xffd45d, width: 2, alpha: 0.4 })
          stageRoot.addChild(centerGuide)

          const leftFade = new Graphics()
            .rect(0, 0, Math.min(72, viewWidth * 0.1), viewHeight)
            .fill({ color: 0x050607, alpha: 0.35 })
          const rightFade = new Graphics()
            .rect(viewWidth - Math.min(72, viewWidth * 0.1), 0, Math.min(72, viewWidth * 0.1), viewHeight)
            .fill({ color: 0x050607, alpha: 0.35 })
          stageRoot.addChild(leftFade, rightFade)

          const needle = new Graphics()
            .moveTo(0, 20)
            .lineTo(-10, 4)
            .lineTo(10, 4)
            .closePath()
            .fill(0xffd45d)
            .stroke({ color: 0xfff0ac, width: 2 })
          needle.position.set(centerX, 6)
          stageRoot.addChild(needle)

          visualRef.current = {
            ribbon,
            needle,
            tileWidth,
            centerX,
            padLoops,
            cycleWidth,
            baseOffset,
            currentOffset: preservedOffset,
            settled: prev?.settled ?? false,
          }
        }

        layout(false)
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => layout(true))
          observer.observe(host)
        }

        const tick = (ticker: Ticker) => {
          const visual = visualRef.current
          if (!visual) return
          const spin = spinRef.current
          if (spin) {
            const progress = Math.min(1, (performance.now() - spin.start) / 2400)
            const eased = 1 - Math.pow(1 - progress, 4)
            const offset = spin.from + (spin.to - spin.from) * eased
            visual.ribbon.x = offset
            visual.currentOffset = offset
            visual.needle.rotation = Math.sin(progress * Math.PI * 10) * 0.08 * (1 - progress)
            if (progress >= 1) {
              spinRef.current = null
              visual.settled = true
              visual.needle.rotation = 0
              completeRef.current?.(normalizedTiles[spin.index], spin.index)
            }
          } else if (!visual.settled) {
            visual.needle.rotation = Math.sin(performance.now() * 0.002) * 0.015
            let nextOffset = visual.currentOffset - ticker.deltaMS * 0.016
            if (nextOffset < visual.baseOffset - visual.cycleWidth) {
              nextOffset += visual.cycleWidth
            }
            visual.ribbon.x = nextOffset
            visual.currentOffset = nextOffset
          }
        }
        tickFn = tick
        app.ticker.add(tick)
        if (sliding) beginSlide(selectedIndex)
      } catch {
        host.dataset.pixiFallback = 'true'
      }
    }
    void setup()
    return () => {
      disposed = true
      observer?.disconnect()
      observer = null
      spinRef.current = null
      visualRef.current = null
      if (initialized && tickFn) {
        try { app.ticker.remove(tickFn) } catch { /* ticker already stopped */ }
      }
      tickFn = null
      if (initialized) {
        try { app.destroy(true) } catch { /* optional renderer cleanup */ }
      }
      try { canvasEl?.remove() } catch { /* already detached */ }
      canvasEl = null
    }
  }, [width, height, normalizedTiles])

  useEffect(() => {
    if (sliding) beginSlide(selectedIndex)
  }, [sliding, selectedIndex])

  const containerStyle: CSSProperties = {
    position: 'relative',
    width: typeof width === 'number' ? `${width}px` : width,
    height: typeof height === 'number' ? `${height}px` : height,
    minWidth: 280,
    minHeight: 92,
    overflow: 'hidden',
    borderRadius: 14,
    background: 'linear-gradient(180deg,#171a1f,#060708)',
    border: '1px solid rgba(244,198,93,.6)',
    ...style,
  }
  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="Multiplier slide ribbon">
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div>
    </div>
  )
})

PixiSlideRibbon.displayName = 'PixiSlideRibbon'
