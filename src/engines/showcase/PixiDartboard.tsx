import { useEffect, useRef } from 'react'
import { Graphics, Text } from 'pixi.js'
import { nextRange } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'
export interface PixiDartboardProps { throwing?: boolean; multiplier?: number; className?: string; onHit?: (multiplier: number) => void }
export function PixiDartboard({ throwing = false, multiplier = 1, className, onHit }: PixiDartboardProps) {
 const hostRef = useRef<HTMLDivElement>(null)
 useEffect(() => { const host = hostRef.current; if (!host) return undefined; let dispose: (() => void) | undefined; let cancelled = false
  void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
   const bg = new Graphics(); const board = new Graphics(); const dart = new Graphics(); const impact = new Graphics(); const caption = new Text({ text: '', style: { fill: 0xfde68a, fontSize: 14, fontWeight: '700' } }); root.addChild(bg, board, impact, dart, caption); caption.anchor.set(0.5)
   let cx = width / 2; let cy = height / 2; let radius = 80; let elapsed = 0; let landed = !throwing; const angle = nextRange('darts:angle', -Math.PI * 0.85, -Math.PI * 0.15); const hitMultiplier = Math.max(1, Number.isFinite(multiplier) ? multiplier : 1)
   const drawBoard = (w: number, h: number) => { bg.clear().rect(0, 0, w, h).fill({ color: 0x070b0d, alpha: 0.88 }); cx = w / 2; cy = h * 0.48; radius = clamp(Math.min(w, h) * 0.31, 70, 140); board.clear().circle(cx, cy, radius).fill({ color: 0x342017 }).stroke({ color: 0xd4a72c, width: 4 }); board.circle(cx, cy, radius * 0.82).fill({ color: 0x0f766e, alpha: 0.9 }).stroke({ color: 0xffffff, alpha: 0.7, width: 2 }); board.circle(cx, cy, radius * 0.54).fill({ color: 0x7f1d1d, alpha: 0.9 }).stroke({ color: 0xffffff, alpha: 0.7, width: 2 }); board.circle(cx, cy, radius * 0.16).fill({ color: 0xf5c451 }).stroke({ color: 0xffffff, width: 2 }); caption.position.set(cx, cy + radius + 24) }
   const unsubscribe = subscribeResize(drawBoard); drawBoard(width, height)
   const removeTicker = addTicker(app, (ticker) => { if (landed) return; elapsed += ticker.deltaMS; const t = clamp(elapsed / 1100, 0, 1); const eased = t * t * (3 - 2 * t); const sx = cx - Math.cos(angle) * radius * 2.2; const sy = cy - Math.sin(angle) * radius * 2.2; const hx = cx + Math.cos(angle) * radius * 0.11; const hy = cy + Math.sin(angle) * radius * 0.11; const x = sx + (hx - sx) * eased; const y = sy + (hy - sy) * eased; dart.clear().moveTo(x, y).lineTo(x - 18, y - 18).stroke({ color: 0xe5e7eb, width: 3 }).circle(x, y, 4).fill({ color: 0xf5c451 }); if (t >= 1) { landed = true; impact.clear().circle(hx, hy, radius * 0.16).stroke({ color: 0xffffff, alpha: 0.9, width: 3 }); caption.text = `${hitMultiplier.toFixed(2)}x`; onHit?.(hitMultiplier) } })
   return () => { unsubscribe(); removeTicker() }
  }).then((cleanup) => { if (cancelled) cleanup(); else dispose = cleanup }); return () => { cancelled = true; dispose?.() }
 }, [throwing, multiplier, onHit])
 return <div ref={hostRef} className={className} style={{ minHeight: 300, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }} aria-label="Darts target board" />
}
