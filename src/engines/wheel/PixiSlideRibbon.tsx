import { useEffect, useImperativeHandle, useMemo, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'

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
  turbo?: boolean
  onComplete?: (tile: SlideRibbonTile, index: number) => void
  onSlideStart?: () => void
  onTileTick?: (tileIndex: number) => void
  width?: number | string
  height?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

function stakeAccentFor(multiplier: number | undefined, fallback: number): number {
  const m = multiplier ?? 1
  if (m >= 50) return 0xffce00
  if (m >= 10) return 0xa855f7
  if (m >= 5) return 0x00e701
  if (m >= 2) return 0x1475e1
  if (m >= 1.5) return 0x22d3ee
  return fallback
}

function colorValue(value: number | string | undefined, fallback: number): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value.replace('#', ''), 16)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

type TileNode = {
  container: Container
  highlight: Graphics
  baseX: number
  accent: number
}

type RibbonVisual = {
  ribbon: Container
  laser: Graphics
  needleTop: Graphics
  needleBot: Graphics
  winFlash: Graphics
  tileNodes: TileNode[]
  tileWidth: number
  tileHeight: number
  centerX: number
  viewHeight: number
  padLoops: number
  cycleWidth: number
  baseOffset: number
  currentOffset: number
  settled: boolean
  winTileGlobalIndex: number | null
  winFlashProgress: number
}

export const PixiSlideRibbon = forwardRef<PixiSlideRibbonHandle, PixiSlideRibbonProps>(function PixiSlideRibbon(
  {
    tiles,
    multipliers = [1.1, 1.25, 1.5, 2, 3, 5, 10],
    selectedIndex,
    sliding = false,
    turbo = false,
    onComplete,
    onSlideStart,
    onTileTick,
    width = 720,
    height = 180,
    className,
    style,
    children,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const spinRef = useRef<{
    start: number
    duration: number
    from: number
    to: number
    index: number
    targetGlobalIndex: number
    lastTickTile: number
  } | null>(null)
  const visualRef = useRef<RibbonVisual | null>(null)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSlideStart)
  const tickCbRef = useRef(onTileTick)
  const turboRef = useRef(turbo)
  completeRef.current = onComplete
  startRef.current = onSlideStart
  tickCbRef.current = onTileTick
  turboRef.current = turbo

  const normalizedTiles: readonly SlideRibbonTile[] = useMemo(
    () => tiles ?? multipliers.map((multiplier) => ({ label: `${multiplier}×`, multiplier })),
    [tiles, multipliers],
  )

  const beginSlide = (requested?: number) => {
    const visual = visualRef.current
    if (!visual || normalizedTiles.length === 0) return
    const count = normalizedTiles.length
    const index = Math.min(count - 1, Math.max(0, requested ?? selectedIndex ?? nextInt('slide-ribbon:target', count)))
    const rel = ((visual.currentOffset - visual.baseOffset) % visual.cycleWidth + visual.cycleWidth) % visual.cycleWidth
    const normalizedFrom = visual.baseOffset - (visual.cycleWidth - rel)
    visual.ribbon.x = normalizedFrom
    visual.currentOffset = normalizedFrom
    visual.settled = false
    visual.winTileGlobalIndex = null
    visual.winFlashProgress = 0
    visual.tileNodes.forEach((n) => {
      n.container.scale.set(1)
      n.highlight.alpha = 0
    })

    const loops = 3 + nextInt('slide-ribbon:loops', 2)
    const targetTileIndex = (visual.padLoops + loops) * count + index
    const target = visual.centerX - (targetTileIndex + 0.5) * visual.tileWidth
    spinRef.current = {
      start: performance.now(),
      duration: turboRef.current ? 640 : 2650,
      from: normalizedFrom,
      to: target,
      index,
      targetGlobalIndex: targetTileIndex,
      lastTickTile: -1,
    }
    startRef.current?.()
  }

  useImperativeHandle(
    ref,
    () => ({
      slide: beginSlide,
      reset: () => {
        spinRef.current = null
        const visual = visualRef.current
        if (!visual) return
        visual.ribbon.x = visual.baseOffset
        visual.currentOffset = visual.baseOffset
        visual.settled = false
        visual.winTileGlobalIndex = null
        visual.winFlashProgress = 0
        visual.tileNodes.forEach((n) => {
          n.container.scale.set(1)
          n.highlight.alpha = 0
        })
      },
    }),
    [normalizedTiles, selectedIndex],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let observer: ResizeObserver | null = null
    const app = new Application()

    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        await app.init({
          preference: 'webgl',
          failIfMajorPerformanceCaveat: false,
          antialias: true,
          autoDensity: true,
          resolution: dpr,
          backgroundAlpha: 0,
          resizeTo: host,
        })
        if (disposed) return
        host.appendChild(app.canvas)
        app.canvas.style.display = 'block'
        app.canvas.style.width = '100%'
        app.canvas.style.height = '100%'

        const stageRoot = new Container()
        app.stage.addChild(stageRoot)

        const layout = () => {
          if (disposed || normalizedTiles.length === 0) return
          const bounds = host.getBoundingClientRect()
          const viewWidth = Math.max(280, bounds.width || Number(width) || 720)
          const viewHeight = Math.max(120, bounds.height || Number(height) || 180)
          const tileWidth = Math.max(88, Math.min(126, viewWidth / 5.8))
          const tileHeight = Math.min(viewHeight * 0.62, 102)
          const centerX = viewWidth / 2
          const count = normalizedTiles.length
          const minPadTiles = Math.max(8, Math.ceil((viewWidth / 2 + 260) / tileWidth))
          const padLoops = Math.max(2, Math.ceil(minPadTiles / count))
          const totalLoops = Math.max(7, padLoops * 2 + 5)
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

          // Subtle recessed track rail behind cards
          const rail = new Graphics()
            .roundRect(8, viewHeight / 2 - tileHeight / 2 - 10, viewWidth - 16, tileHeight + 20, 14)
            .fill({ color: 0x09131c, alpha: 0.92 })
            .stroke({ color: 0x1e3342, width: 1.5 })
          stageRoot.addChild(rail)

          const ribbon = new Container()
          ribbon.y = viewHeight / 2
          const tileNodes: TileNode[] = []

          for (let tileIdx = 0; tileIdx < totalTiles; tileIdx += 1) {
            const tile = normalizedTiles[tileIdx % count]
            const accent = colorValue(tile.color, stakeAccentFor(tile.multiplier, 0x475569))
            const baseX = (tileIdx + 0.5) * tileWidth
            const cardContainer = new Container()
            cardContainer.position.set(baseX, 0)

            const cw = tileWidth - 10
            const ch = tileHeight

            // Crisp dark-slate beveled Stake card
            const cardBg = new Graphics()
              .roundRect(-cw / 2, -ch / 2, cw, ch, 12)
              .fill({ color: 0x1a2c38 })
              .stroke({ color: 0x2f4553, width: 1.5 })
            // Top subtle inner bevel highlight
            cardBg
              .roundRect(-cw / 2 + 3, -ch / 2 + 2, cw - 6, 3, 2)
              .fill({ color: 0xffffff, alpha: 0.08 })
            // Vibrant color-coded bottom accent bar
            cardBg
              .roundRect(-cw / 2 + 6, ch / 2 - 9, cw - 12, 5, 3)
              .fill({ color: accent, alpha: 0.95 })
            // Soft colored top aura dot
            cardBg.circle(0, -ch / 2 + 16, 4).fill({ color: accent, alpha: 0.9 })

            // Highlight border shown when tile wins
            const highlight = new Graphics()
              .roundRect(-cw / 2 - 2, -ch / 2 - 2, cw + 4, ch + 4, 14)
              .fill({ color: accent, alpha: 0.16 })
              .stroke({ color: accent, width: 3 })
            highlight.alpha = 0

            const label = new Text({
              text: tile.label,
              style: new TextStyle({
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: Math.max(15, Math.min(20, tileWidth * 0.19)),
                fill: 0xffffff,
                fontWeight: '900',
                align: 'center',
              }),
            })
            label.anchor.set(0.5)
            label.position.set(0, 2)

            cardContainer.addChild(cardBg, highlight, label)
            ribbon.addChild(cardContainer)
            tileNodes.push({ container: cardContainer, highlight, baseX, accent })
          }

          ribbon.x = preservedOffset
          stageRoot.addChild(ribbon)

          // Side edge vignette fades
          const fadeW = Math.min(92, viewWidth * 0.14)
          const leftFade = new Graphics().rect(0, 0, fadeW, viewHeight).fill({ color: 0x071018, alpha: 0.65 })
          const rightFade = new Graphics().rect(viewWidth - fadeW, 0, fadeW, viewHeight).fill({ color: 0x071018, alpha: 0.65 })
          stageRoot.addChild(leftFade, rightFade)

          // Win flash bloom behind center laser
          const winFlash = new Graphics()
          stageRoot.addChild(winFlash)

          // Glowing vertical center laser needle
          const laser = new Graphics()
            .moveTo(centerX, 14)
            .lineTo(centerX, viewHeight - 14)
            .stroke({ color: 0x00e701, width: 7, alpha: 0.2 })
            .moveTo(centerX, 14)
            .lineTo(centerX, viewHeight - 14)
            .stroke({ color: 0x00e701, width: 2.5, alpha: 0.92 })
          stageRoot.addChild(laser)

          const needleTop = new Graphics()
            .moveTo(0, 18)
            .lineTo(-9, 3)
            .lineTo(9, 3)
            .closePath()
            .fill(0x00e701)
            .stroke({ color: 0xffffff, width: 1.5 })
          needleTop.position.set(centerX, 4)

          const needleBot = new Graphics()
            .moveTo(0, -18)
            .lineTo(-9, -3)
            .lineTo(9, -3)
            .closePath()
            .fill(0x00e701)
            .stroke({ color: 0xffffff, width: 1.5 })
          needleBot.position.set(centerX, viewHeight - 4)

          stageRoot.addChild(needleTop, needleBot)

          visualRef.current = {
            ribbon,
            laser,
            needleTop,
            needleBot,
            winFlash,
            tileNodes,
            tileWidth,
            tileHeight,
            centerX,
            viewHeight,
            padLoops,
            cycleWidth,
            baseOffset,
            currentOffset: preservedOffset,
            settled: prev?.settled ?? false,
            winTileGlobalIndex: null,
            winFlashProgress: 0,
          }
        }

        layout()
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(layout)
          observer.observe(host)
        }

        const tick = (ticker: Ticker) => {
          const visual = visualRef.current
          if (!visual) return
          const dt = Math.min(0.05, ticker.deltaMS / 1000)
          const spin = spinRef.current

          if (spin) {
            const progress = Math.min(1, (performance.now() - spin.start) / spin.duration)
            const eased = 1 - Math.pow(1 - progress, 4)
            const offset = spin.from + (spin.to - spin.from) * eased
            visual.ribbon.x = offset
            visual.currentOffset = offset

            // Tile-crossing tick SFX
            const currentCenterTile = Math.floor((visual.centerX - offset) / visual.tileWidth)
            if (currentCenterTile !== spin.lastTickTile) {
              spin.lastTickTile = currentCenterTile
              playSound('tick')
              tickCbRef.current?.(currentCenterTile)
              visual.needleTop.rotation = 0.14 * (1 - progress * 0.5)
              visual.needleBot.rotation = -0.14 * (1 - progress * 0.5)
            } else {
              visual.needleTop.rotation *= 0.82
              visual.needleBot.rotation *= 0.82
            }

            if (progress >= 1) {
              const targetGlobal = spin.targetGlobalIndex
              const landedIdx = spin.index
              spinRef.current = null
              visual.settled = true
              visual.needleTop.rotation = 0
              visual.needleBot.rotation = 0
              visual.winTileGlobalIndex = targetGlobal
              visual.winFlashProgress = 0.01
              completeRef.current?.(normalizedTiles[landedIdx], landedIdx)
            }
          } else if (visual.settled && visual.winTileGlobalIndex !== null) {
            // Glowing expansion + win flash on the winning tile
            visual.winFlashProgress = Math.min(1, visual.winFlashProgress + dt * 2.2)
            const node = visual.tileNodes[visual.winTileGlobalIndex]
            if (node) {
              const pop = 1 + Math.sin(Math.min(1, visual.winFlashProgress * 1.4) * Math.PI * 0.5) * 0.11
              node.container.scale.set(pop)
              node.highlight.alpha = 0.72 + Math.sin(performance.now() * 0.008) * 0.25
              visual.winFlash.clear()
              if (visual.winFlashProgress < 0.85) {
                const f = 1 - visual.winFlashProgress / 0.85
                visual.winFlash
                  .circle(visual.centerX, visual.viewHeight / 2, visual.tileWidth * (0.55 + visual.winFlashProgress * 0.65))
                  .fill({ color: node.accent, alpha: f * 0.24 })
              }
            }
          } else if (!visual.settled) {
            let nextOffset = visual.currentOffset - ticker.deltaMS * 0.018
            if (nextOffset < visual.baseOffset - visual.cycleWidth) {
              nextOffset += visual.cycleWidth
            }
            visual.ribbon.x = nextOffset
            visual.currentOffset = nextOffset
          }
        }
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
      try {
        app.destroy(true)
      } catch {
        /* optional renderer cleanup */
      }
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
    minHeight: 120,
    overflow: 'hidden',
    borderRadius: 14,
    background: 'linear-gradient(180deg,#0f212e,#071018)',
    border: '1px solid rgba(47,69,83,0.9)',
    ...style,
  }
  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="Multiplier slide ribbon">
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div>
    </div>
  )
})

PixiSlideRibbon.displayName = 'PixiSlideRibbon'
