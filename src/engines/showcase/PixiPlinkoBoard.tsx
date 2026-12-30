import { useEffect, useRef } from 'react'
import { Container, Graphics, Text } from 'pixi.js'
import { nextFloat, nextRoll } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export type PlinkoRisk = 'low' | 'medium' | 'high'
export interface PixiPlinkoBoardProps {
  rows?: number
  risk?: PlinkoRisk
  targetBucket?: number
  running?: boolean
  className?: string
  onBucket?: (bucket: number, multiplier: number) => void
}

const colors: Record<PlinkoRisk, number> = { low: 0x10b981, medium: 0xf5c451, high: 0xef4444 }
const ladders: Record<PlinkoRisk, number[]> = {
  low: [1.4, 1.15, 1, 0.85, 0.7, 0.85, 1, 1.15, 1.4],
  medium: [5, 2, 1.4, 0.9, 0.5, 0.9, 1.4, 2, 5],
  high: [15, 5, 2, 0.5, 0.2, 0.5, 2, 5, 15],
}
const fillCircle = (g: Graphics, x: number, y: number, r: number, color: number, alpha = 1) => g.circle(x, y, r).fill({ color, alpha })

/** Deterministic, animated PixiJS v8 Plinko board. */
export function PixiPlinkoBoard({ rows = 12, risk = 'medium', targetBucket, running = true, className, onBucket }: PixiPlinkoBoardProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    const safeRows = clamp(Math.round(rows), 8, 16)
    const multipliers = ladders[risk]
    let dispose: (() => void) | undefined
    void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
      const bg = new Graphics(); const board = new Container(); const labels = new Container(); const trail = new Graphics(); const ball = new Graphics()
      root.addChild(bg, board, labels); board.addChild(trail, ball); fillCircle(ball, 0, 0, 8, 0xffffff); fillCircle(ball, -2, -2, 2, 0xffffff, 0.8)
      const pegs: { x: number; y: number; ring: Graphics }[] = []; const pulses: { g: Graphics; age: number }[] = []
      const layout = { w: 0, top: 0, gap: 0, radius: 0, bucket: 0 }
      const targetReceipt = nextRoll(`plinko:${risk}:target`)
      const chosen = clamp(Number.isFinite(targetBucket) ? Math.floor(targetBucket as number) : Math.floor(targetReceipt.roll * multipliers.length), 0, multipliers.length - 1)
      let path: { x: number; y: number }[] = []; let index = 0; let elapsed = 0; let complete = false
      const resize = (w: number, h: number) => {
        bg.clear().rect(0, 0, w, h).fill({ color: 0x050b10, alpha: 0.84 }); layout.w = Math.min(w * 0.86, 600); layout.top = Math.max(28, h * 0.1); layout.gap = Math.max(17, Math.min(33, h * 0.58 / safeRows)); layout.radius = clamp(layout.w / (safeRows * 3), 3.5, 6); layout.bucket = layout.w / multipliers.length; board.position.set((w - layout.w) / 2, 0)
        for (const peg of pegs) { peg.ring.destroy() }; pegs.length = 0
        labels.removeChildren().forEach((child) => child.destroy())
        for (let row = 0; row < safeRows; row++) for (let col = 0; col <= row; col++) { const y = layout.top + row * layout.gap; const x = layout.w / 2 + (col - row / 2) * layout.w / (safeRows + 1); const p = new Graphics(); fillCircle(p, x, y, layout.radius, colors[risk]); board.addChild(p); const ring = new Graphics(); ring.position.set(x, y); board.addChild(ring); pegs.push({ x, y, ring }) }
        const bucketY = layout.top + safeRows * layout.gap + 22
        multipliers.forEach((multiplier, bucket) => { const x = bucket * layout.bucket; const selected = bucket === chosen; const g = new Graphics(); g.roundRect(x + 2, bucketY, layout.bucket - 4, Math.max(28, h - bucketY - 10), 8).fill({ color: colors[risk], alpha: selected ? 0.34 : 0.13 }).stroke({ color: colors[risk], alpha: selected ? 0.9 : 0.35, width: selected ? 2 : 1 }); board.addChild(g); const text = new Text({ text: `${multiplier}x`, style: { fill: selected ? 0xffffff : colors[risk], fontSize: 13, fontWeight: '700' } }); text.anchor.set(0.5); text.position.set(x + layout.bucket / 2, bucketY + 18); labels.addChild(text) })
        path = [{ x: layout.w / 2, y: layout.top - layout.gap * 0.8 }]; let offset = 0
        for (let row = 0; row < safeRows; row++) { const desired = chosen / Math.max(1, multipliers.length - 1); const roll = nextFloat(`plinko:${risk}:path:${row}`); const dir = roll < desired ? 1 : roll > desired + 0.28 ? -1 : (nextFloat(`plinko:tie:${row}`) > 0.5 ? 1 : -1); offset = clamp(offset + dir, -row - 1, row + 1); path.push({ x: layout.w / 2 + offset * layout.w / (safeRows + 1) * 0.5, y: layout.top + row * layout.gap }) }
        path.push({ x: (chosen + 0.5) * layout.bucket, y: bucketY + 6 }); index = 0; elapsed = 0; complete = false; ball.position.set(path[0].x, path[0].y)
      }
      const unsubscribe = subscribeResize(resize); resize(width, height)
      const removeTicker = addTicker(app, (ticker) => {
        if (!running || complete || path.length < 2) return
        elapsed += ticker.deltaMS; while (elapsed > 180 && index < path.length - 1) { elapsed -= 180; index++; const hit = path[index]; const near = pegs.reduce<{ p?: typeof pegs[number]; d: number }>((best, p) => { const d = Math.hypot(p.x - hit.x, p.y - hit.y); return d < best.d ? { p, d } : best }, { d: Infinity }); if (near.p && near.d < layout.w / (safeRows + 1) * 0.62) { near.p.ring.clear().circle(0, 0, layout.radius * 1.5).stroke({ color: 0xffffff, alpha: 0.9, width: 2 }); pulses.push({ g: near.p.ring, age: 0 }) } }
        const from = path[index]; const to = path[Math.min(path.length - 1, index + 1)]; const t = clamp(elapsed / 180, 0, 1); const ease = t * t * (3 - 2 * t); ball.position.set(from.x + (to.x - from.x) * ease, from.y + (to.y - from.y) * ease); trail.clear(); path.slice(Math.max(0, index - 3), index + 1).forEach((point, i) => fillCircle(trail, point.x, point.y, 3 + i, colors[risk], 0.2 + i * 0.12)); pulses.forEach((pulse) => { pulse.age += ticker.deltaMS; const p = clamp(pulse.age / 360, 0, 1); pulse.g.clear().circle(0, 0, layout.radius * (1.5 + p * 2.4)).stroke({ color: colors[risk], alpha: (1 - p) * 0.8, width: 2 }) }); for (let i = pulses.length - 1; i >= 0; i--) if (pulses[i].age >= 360) pulses.splice(i, 1)
        if (index >= path.length - 1 && !complete) { complete = true; onBucket?.(chosen, multipliers[chosen]) }
      })
      return () => { unsubscribe(); removeTicker() }
    }).then((cleanup) => { if (cancelled) cleanup(); else dispose = cleanup })
    return () => { cancelled = true; dispose?.() }
  }, [rows, risk, targetBucket, running, onBucket])
  return <div ref={hostRef} className={className} style={{ minHeight: 320, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }} aria-label={`Plinko board, ${risk} risk`} />
}
