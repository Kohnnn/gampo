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
      const bg = new Graphics()
      const pegLayer = new Container()
      const bucketLayer = new Container()
      const labelLayer = new Container()
      const trail = new Graphics()
      const ball = new Graphics()
      root.addChild(bg, pegLayer, bucketLayer, labelLayer, trail, ball)
      fillCircle(ball, 0, 0, 7.5, 0xffffff)
      fillCircle(ball, -2, -2, 2, 0xffffff, 0.85)

      const pegs: { x: number; y: number; ring: Graphics }[] = []
      const pulses: { g: Graphics; age: number }[] = []
      const layout = { totalBucketWidth: 0, boardLeft: 0, top: 0, gap: 0, radius: 0, bucketW: 0 }
      const targetReceipt = nextRoll(`plinko:${risk}:target`)
      const chosen = clamp(
        Number.isFinite(targetBucket) ? Math.floor(targetBucket as number) : Math.floor(targetReceipt.roll * multipliers.length),
        0,
        multipliers.length - 1,
      )
      let path: { x: number; y: number }[] = []
      let index = 0
      let elapsed = 0
      let complete = false

      const resize = (w: number, h: number) => {
        bg.clear().rect(0, 0, w, h).fill({ color: 0x050b10, alpha: 0.84 })
        layout.totalBucketWidth = Math.min(w * 0.88, 600)
        layout.boardLeft = (w - layout.totalBucketWidth) / 2
        layout.top = Math.max(26, h * 0.09)
        layout.gap = Math.max(16, Math.min(31, (h - 94) / safeRows))
        layout.radius = clamp(layout.totalBucketWidth / (safeRows * 3.2), 3.2, 5.5)
        layout.bucketW = layout.totalBucketWidth / multipliers.length

        pegLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        bucketLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        labelLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        pegs.length = 0
        pulses.length = 0

        const boardCenterX = layout.boardLeft + layout.totalBucketWidth / 2
        const pegStepX = layout.totalBucketWidth / (safeRows + 1)

        for (let row = 0; row < safeRows; row += 1) {
          for (let col = 0; col <= row; col += 1) {
            const y = layout.top + row * layout.gap
            const x = boardCenterX + (col - row / 2) * pegStepX
            const p = new Graphics()
            fillCircle(p, x, y, layout.radius, colors[risk])
            pegLayer.addChild(p)
            const ring = new Graphics()
            ring.position.set(x, y)
            pegLayer.addChild(ring)
            pegs.push({ x, y, ring })
          }
        }

        const bucketY = layout.top + safeRows * layout.gap + 14
        const bucketH = Math.max(30, Math.min(40, h - bucketY - 12))
        multipliers.forEach((multiplier, i) => {
          const bucketX = layout.boardLeft + i * layout.bucketW
          const bucketCenterX = bucketX + layout.bucketW / 2
          const selected = i === chosen && running
          const g = new Graphics()
          g.roundRect(bucketX + 2, bucketY, Math.max(10, layout.bucketW - 4), bucketH, 8)
            .fill({ color: colors[risk], alpha: selected ? 0.34 : 0.14 })
            .stroke({ color: colors[risk], alpha: selected ? 0.95 : 0.4, width: selected ? 2 : 1 })
          bucketLayer.addChild(g)

          const text = new Text({
            text: `${multiplier}x`,
            style: {
              fill: selected ? 0xffffff : colors[risk],
              fontSize: layout.bucketW < 44 ? 11 : 13,
              fontWeight: '700',
            },
          })
          text.anchor.set(0.5)
          text.position.set(bucketCenterX, bucketY + bucketH / 2)
          labelLayer.addChild(text)
        })

        path = [{ x: boardCenterX, y: layout.top - layout.gap * 0.6 }]
        let offset = 0
        for (let row = 0; row < safeRows; row += 1) {
          const desired = chosen / Math.max(1, multipliers.length - 1)
          const roll = nextFloat(`plinko:${risk}:path:${row}`)
          const dir = roll < desired ? 1 : roll > desired + 0.28 ? -1 : (nextFloat(`plinko:tie:${row}`) > 0.5 ? 1 : -1)
          offset = clamp(offset + dir, -row - 1, row + 1)
          path.push({
            x: boardCenterX + offset * pegStepX * 0.5,
            y: layout.top + row * layout.gap,
          })
        }
        path.push({
          x: layout.boardLeft + (chosen + 0.5) * layout.bucketW,
          y: bucketY + bucketH * 0.4,
        })
        index = 0
        elapsed = 0
        complete = false
        ball.position.set(path[0].x, path[0].y)
      }

      const unsubscribe = subscribeResize(resize)
      resize(width, height)

      const removeTicker = addTicker(app, (ticker) => {
        if (!running || complete || path.length < 2) return
        elapsed += ticker.deltaMS
        while (elapsed > 180 && index < path.length - 1) {
          elapsed -= 180
          index += 1
          const hit = path[index]
          const near = pegs.reduce<{ p?: typeof pegs[number]; d: number }>(
            (best, p) => {
              const d = Math.hypot(p.x - hit.x, p.y - hit.y)
              return d < best.d ? { p, d } : best
            },
            { d: Infinity },
          )
          if (near.p && near.d < (layout.totalBucketWidth / (safeRows + 1)) * 0.62) {
            near.p.ring.clear().circle(0, 0, layout.radius * 1.5).stroke({ color: 0xffffff, alpha: 0.9, width: 2 })
            pulses.push({ g: near.p.ring, age: 0 })
          }
        }
        const from = path[index]
        const to = path[Math.min(path.length - 1, index + 1)]
        const t = clamp(elapsed / 180, 0, 1)
        const ease = t * t * (3 - 2 * t)
        ball.position.set(from.x + (to.x - from.x) * ease, from.y + (to.y - from.y) * ease)
        trail.clear()
        path.slice(Math.max(0, index - 3), index + 1).forEach((point, i) => {
          fillCircle(trail, point.x, point.y, 3 + i, colors[risk], 0.2 + i * 0.12)
        })
        pulses.forEach((pulse) => {
          pulse.age += ticker.deltaMS
          const p = clamp(pulse.age / 360, 0, 1)
          pulse.g.clear().circle(0, 0, layout.radius * (1.5 + p * 2.4)).stroke({ color: colors[risk], alpha: (1 - p) * 0.8, width: 2 })
        })
        for (let i = pulses.length - 1; i >= 0; i -= 1) {
          if (pulses[i].age >= 360) pulses.splice(i, 1)
        }
        if (index >= path.length - 1 && !complete) {
          complete = true
          onBucket?.(chosen, multipliers[chosen])
        }
      })

      return () => {
        unsubscribe()
        removeTicker()
      }
    }).then((cleanup) => {
      if (cancelled) cleanup()
      else dispose = cleanup
    })
    return () => {
      cancelled = true
      dispose?.()
    }
  }, [rows, risk, targetBucket, running, onBucket])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{ minHeight: 360, width: '100%', position: 'relative', overflow: 'hidden', borderRadius: 16 }}
      aria-label={`Plinko board, ${risk} risk`}
    />
  )
}
