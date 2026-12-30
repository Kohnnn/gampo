import { useEffect, useRef } from 'react'
import { Container, Graphics, Text } from 'pixi.js'
import { nextFloat } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export type CoinFace = 'heads' | 'tails'
export interface PixiCoinFlipProps { face?: CoinFace; spinning?: boolean; durationMs?: number; className?: string; onLand?: (face: CoinFace) => void }

export function PixiCoinFlip({ face, spinning = false, durationMs = 1500, className, onLand }: PixiCoinFlipProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    let dispose: (() => void) | undefined
    void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
      const bg = new Graphics()
      const scene = new Container()
      const shadow = new Graphics()
      const coin = new Graphics()
      const spark = new Graphics()
      const caption = new Text({ text: '', style: { fill: 0xfde68a, fontSize: 14, fontWeight: '700' } })
      root.addChild(bg, scene); scene.addChild(shadow, spark, coin, caption); caption.anchor.set(0.5)
      let elapsed = 0
      let landed = !spinning
      const selected = face ?? (nextFloat('coinflip:face') > 0.5 ? 'heads' : 'tails')
      const draw = (scaleX: number, settled: boolean) => { coin.removeChildren().forEach((child) => child.destroy());
        const radius = clamp(Math.min(width, height) * 0.18, 38, 86)
        const metal = selected === 'heads' ? 0xf5c451 : 0xcbd5e1
        const edge = selected === 'heads' ? 0xb7791f : 0x64748b
        shadow.clear().ellipse(0, radius * 0.9, radius * 0.8, radius * 0.16).fill({ color: 0x000000, alpha: 0.35 * (0.7 + Math.abs(scaleX) * 0.3) })
        coin.removeChildren().forEach((child) => child.destroy())
        coin.clear().ellipse(0, 0, radius * Math.max(0.08, Math.abs(scaleX)), radius).fill({ color: edge }).stroke({ color: 0xfff7cf, alpha: 0.8, width: 2 })
        coin.ellipse(0, 0, radius * Math.max(0.06, Math.abs(scaleX) * 0.84), radius * 0.84).fill({ color: metal })
        coin.ellipse(-radius * 0.25 * Math.abs(scaleX), -radius * 0.38, radius * 0.17 * Math.abs(scaleX), radius * 0.3).fill({ color: 0xffffff, alpha: 0.4 })
        if (Math.abs(scaleX) > 0.25) { const glyph = new Text({ text: selected === 'heads' ? 'G' : 'S', style: { fill: 0x7c4a03, fontSize: radius * 0.72, fontWeight: '900' } }); glyph.anchor.set(0.5); coin.addChild(glyph) }
        if (settled) { spark.clear().circle(0, 0, radius * 1.18).stroke({ color: metal, alpha: 0.65, width: 2 }); caption.text = selected.toUpperCase() } else { spark.clear(); caption.text = '' }
      }
      const resize = (w: number, h: number) => { width = w; height = h; bg.clear().rect(0, 0, w, h).fill({ color: 0x060a0c, alpha: 0.84 }); scene.position.set(w / 2, h * 0.47); caption.position.set(0, Math.min(110, h * 0.31)); draw(1, landed) }
      const unsubscribe = subscribeResize(resize)
      resize(width, height)
      const removeTicker = addTicker(app, (ticker) => {
        if (landed) return
        elapsed += ticker.deltaMS
        const t = clamp(elapsed / Math.max(500, durationMs), 0, 1)
        const eased = t * t * (3 - 2 * t)
        draw(Math.cos(eased * 5.5 * Math.PI * 2), false)
        if (t >= 1) { landed = true; draw(1, true); onLand?.(selected) }
      })
      return () => { unsubscribe(); removeTicker() }
    }).then((cleanup) => { if (cancelled) cleanup(); else dispose = cleanup })
    return () => { cancelled = true; dispose?.() }
  }, [face, spinning, durationMs, onLand])
  return <div ref={hostRef} className={className} style={{ minHeight: 240, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }} aria-label="Coin flip animation" />
}
