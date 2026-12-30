import { useEffect, useImperativeHandle, useMemo, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { Application, Container, Graphics, Text, TextStyle, type Ticker } from 'pixi.js'
import { nextInt } from '../../core/rng'

export interface SlideRibbonTile { label: string; multiplier?: number; color?: number | string }
export interface PixiSlideRibbonHandle { slide: (tileIndex?: number) => void; reset: () => void }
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
  if (typeof value === 'string') { const parsed = Number.parseInt(value.replace('#', ''), 16); if (Number.isFinite(parsed)) return parsed }
  return fallback
}

export const PixiSlideRibbon = forwardRef<PixiSlideRibbonHandle, PixiSlideRibbonProps>(function PixiSlideRibbon({ tiles, multipliers = [1.1, 1.25, 1.5, 2, 3, 5, 10], selectedIndex, sliding = false, onComplete, onSlideStart, width = 720, height = 140, className, style, children }, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const spinRef = useRef<{ start: number; from: number; to: number; index: number } | null>(null)
  const visualRef = useRef<{ ribbon: Container; needle: Graphics; tileWidth: number; centerX: number; currentOffset: number } | null>(null)
  const completeRef = useRef(onComplete); const startRef = useRef(onSlideStart)
  completeRef.current = onComplete; startRef.current = onSlideStart
  const normalizedTiles: readonly SlideRibbonTile[] = useMemo(() => tiles ?? multipliers.map((multiplier) => ({ label: `${multiplier}x`, multiplier })), [tiles, multipliers])
  const beginSlide = (requested?: number) => {
    const visual = visualRef.current; if (!visual || normalizedTiles.length === 0) return
    const index = Math.min(normalizedTiles.length - 1, Math.max(0, requested ?? selectedIndex ?? nextInt('slide-ribbon:target', normalizedTiles.length)))
    const loops = 3 + nextInt('slide-ribbon:loops', 3)
    const target = visual.centerX - (index + normalizedTiles.length * loops + 0.5) * visual.tileWidth
    spinRef.current = { start: performance.now(), from: visual.currentOffset, to: target, index }; startRef.current?.()
  }
  useImperativeHandle(ref, () => ({ slide: beginSlide, reset: () => { spinRef.current = null; if (visualRef.current) { visualRef.current.ribbon.x = visualRef.current.centerX; visualRef.current.currentOffset = visualRef.current.centerX } } }), [normalizedTiles, selectedIndex])
  useEffect(() => {
    const host = hostRef.current; if (!host) return
    let disposed = false; const app = new Application()
    const setup = async () => {
      try {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        await app.init({ preference: 'webgl', failIfMajorPerformanceCaveat: false, antialias: true, autoDensity: true, resolution: dpr, backgroundAlpha: 0, resizeTo: host })
        if (disposed) return
        host.appendChild(app.canvas); app.canvas.style.display = 'block'; app.canvas.style.width = '100%'; app.canvas.style.height = '100%'
        const bounds = host.getBoundingClientRect(); const viewWidth = Math.max(280, bounds.width || Number(width) || 720); const viewHeight = Math.max(92, bounds.height || Number(height) || 140)
        const tileWidth = Math.max(66, Math.min(130, viewWidth / 6)); const centerX = viewWidth / 2; const ribbon = new Container(); ribbon.y = viewHeight / 2
        const tileHeight = Math.min(viewHeight * 0.58, 76)
        normalizedTiles.forEach((tile, index) => {
          const x = index * tileWidth
          const card = new Graphics().roundRect(x + 3, -tileHeight / 2, tileWidth - 6, tileHeight, 10).fill(colorValue(tile.color, COLORS[index % COLORS.length])).stroke({ color: 0xf0c760, width: 1.2, alpha: 0.6 })
          ribbon.addChild(card)
          const label = new Text({ text: tile.label, style: new TextStyle({ fontFamily: 'Georgia, serif', fontSize: Math.max(13, tileWidth * 0.18), fill: 0xfff2c3, fontWeight: '700', align: 'center' }) })
          label.anchor.set(0.5); label.position.set(x + tileWidth / 2, 0); ribbon.addChild(label)
        })
        ribbon.x = centerX; app.stage.addChild(ribbon)
        const shade = new Graphics().rect(0, 0, viewWidth, viewHeight).fill({ color: 0x050607, alpha: 0.12 }); shade.zIndex = 5; app.stage.addChild(shade)
        const needle = new Graphics().moveTo(centerX, 12).lineTo(centerX - 13, 28).lineTo(centerX + 13, 28).closePath().fill(0xffd45d).stroke({ color: 0xfff0ac, width: 2 }); needle.zIndex = 6; app.stage.addChild(needle)
        visualRef.current = { ribbon, needle, tileWidth, centerX, currentOffset: centerX }
        const tick = (ticker: Ticker) => {
          const visual = visualRef.current; if (!visual) return; const spin = spinRef.current
          if (spin) {
            const progress = Math.min(1, (performance.now() - spin.start) / 2400); const eased = 1 - Math.pow(1 - progress, 4); const offset = spin.from + (spin.to - spin.from) * eased
            visual.ribbon.x = offset; visual.currentOffset = offset; visual.needle.rotation = Math.sin(progress * Math.PI * 8) * 0.06 * (1 - progress)
            if (progress >= 1) { spinRef.current = null; visual.needle.rotation = 0; completeRef.current?.(normalizedTiles[spin.index], spin.index) }
          } else { visual.needle.rotation = Math.sin(performance.now() * 0.002) * 0.01; visual.ribbon.x += ticker.deltaMS * 0.0007 }
        }
        app.ticker.add(tick); if (sliding) beginSlide(selectedIndex)
      } catch { host.dataset.pixiFallback = 'true' }
    }
    void setup()
    return () => { disposed = true; spinRef.current = null; visualRef.current = null; try { app.destroy(true) } catch { /* optional renderer cleanup */ } }
  }, [width, height, normalizedTiles])
  useEffect(() => { if (sliding) beginSlide(selectedIndex) }, [sliding, selectedIndex])
  const containerStyle: CSSProperties = { position: 'relative', width: typeof width === 'number' ? `${width}px` : width, height: typeof height === 'number' ? `${height}px` : height, minWidth: 280, minHeight: 92, overflow: 'hidden', borderRadius: 14, background: 'linear-gradient(180deg,#171a1f,#060708)', border: '1px solid rgba(244,198,93,.6)', ...style }
  return <div ref={hostRef} className={className} style={containerStyle} aria-label="Multiplier slide ribbon"><div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div></div>
})
PixiSlideRibbon.displayName = 'PixiSlideRibbon'
