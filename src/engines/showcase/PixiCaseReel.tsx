import { useEffect, useRef } from 'react'
import { Graphics, Text } from 'pixi.js'
import { nextInt } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export interface CaseReelItem { id: string; label: string; rarity?: string; color?: number; image?: string }
export interface PixiCaseReelProps { items?: CaseReelItem[]; spinning?: boolean; selectedIndex?: number; durationMs?: number; className?: string; onDrop?: (item: CaseReelItem) => void }
const defaults: CaseReelItem[] = [
 { id: 'common', label: 'Common', rarity: 'common', color: 0x94a3b8 }, { id: 'rare', label: 'Rare', rarity: 'rare', color: 0x38bdf8 }, { id: 'epic', label: 'Epic', rarity: 'epic', color: 0xa855f7 }, { id: 'legendary', label: 'Legendary', rarity: 'legendary', color: 0xf5c451 },
]
export function PixiCaseReel({ items = defaults, spinning = false, selectedIndex, durationMs = 2600, className, onDrop }: PixiCaseReelProps) {
 const hostRef = useRef<HTMLDivElement>(null)
 useEffect(() => { const host = hostRef.current; if (!host) return undefined; const source = items.length ? items : defaults; let dispose: (() => void) | undefined; let cancelled = false
  void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
   const bg = new Graphics(); const reel = new Graphics(); const needle = new Graphics(); const light = new Graphics(); const caption = new Text({ text: '', style: { fill: 0xfde68a, fontSize: 15, fontWeight: '700' } }); root.addChild(bg, light, reel, needle, caption); caption.anchor.set(0.5)
   let stageW = Math.max(1, width); let stageH = Math.max(1, height)
   let elapsed = 0; let done = !spinning; let offset = 0; const selected = clamp(Number.isFinite(selectedIndex) ? Math.floor(selectedIndex as number) : nextInt('case-reel:drop', source.length), 0, source.length - 1); const itemWidth = 124
   const resize = (w: number, h: number) => { if (w <= 0 || h <= 0) return; stageW = w; stageH = h; bg.clear().rect(0, 0, w, h).fill({ color: 0x070b0f, alpha: 0.9 }); reel.position.set(w / 2, h * 0.48); needle.position.set(w / 2, h * 0.48); caption.position.set(w / 2, h * 0.87); draw(w, h) }
   const draw = (w: number, h: number) => { reel.removeChildren().forEach((child) => child.destroy()); reel.clear(); const viewport = Math.max(40, Math.min(w * 0.88, 720)); reel.roundRect(-viewport / 2, -72, viewport, 144, 16).fill({ color: 0x0b131a, alpha: 0.95 }).stroke({ color: 0xd4a72c, width: 2, alpha: 0.75 }); for (let i = -8; i <= 8; i++) { const index = ((i + selected) % source.length + source.length) % source.length; const x = i * itemWidth - offset; const entry = source[index]; reel.roundRect(x - 54, -52, 108, 104, 12).fill({ color: entry.color ?? 0x64748b, alpha: 0.3 }).stroke({ color: entry.color ?? 0x64748b, width: 2, alpha: 0.8 }); const text = new Text({ text: entry.label, style: { fill: 0xffffff, fontSize: 12, fontWeight: '700', align: 'center', wordWrap: true, wordWrapWidth: 90 } }); text.anchor.set(0.5); text.position.set(x, 0); reel.addChild(text) } needle.clear().moveTo(0, -82).lineTo(-10, -66).lineTo(10, -66).closePath().fill({ color: 0xf5c451 }).stroke({ color: 0xfff7cf, width: 2 }); light.clear().rect(-viewport / 2, -76, viewport, 4).fill({ color: 0xfde68a, alpha: 0.35 }) }
   const unsubscribe = subscribeResize(resize); resize(width, height)
   const removeTicker = addTicker(app, (ticker) => { if (done) return; elapsed += ticker.deltaMS; const t = clamp(elapsed / Math.max(900, durationMs), 0, 1); const ease = 1 - Math.pow(1 - t, 3); offset = (ease * (source.length * itemWidth * 3 + selected * itemWidth)) % itemWidth; draw(stageW, stageH); light.alpha = 0.25 + Math.sin(elapsed / 100) * 0.2; if (t >= 1) { done = true; offset = 0; draw(stageW, stageH); caption.text = source[selected].label; onDrop?.(source[selected]) } })
   return () => { unsubscribe(); removeTicker() }
  }).then((cleanup) => { if (cancelled) cleanup(); else dispose = cleanup }); return () => { cancelled = true; dispose?.() }
 }, [items, spinning, selectedIndex, durationMs, onDrop])
 return <div ref={hostRef} className={className} style={{ minHeight: 260, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }} aria-label="Case opening reel" />
}
