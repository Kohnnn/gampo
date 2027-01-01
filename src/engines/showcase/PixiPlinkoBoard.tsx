import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Container, Graphics, Text } from 'pixi.js'
import { playSound } from '../../core/audio'
import { nextFloat } from '../../core/rng'
import { addTicker, clamp, mountPixiScene } from './pixiShared'

export type PlinkoRisk = 'low' | 'medium' | 'high'
export type PlinkoRows = 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16

/** Canonical binomial Plinko multiplier tables (every row R has exactly R + 1 buckets). */
export const PLINKO_MULTIPLIERS: Record<PlinkoRows, Record<PlinkoRisk, readonly number[]>> = {
  8: {
    low: [5.6, 2.1, 1.1, 1, 0.5, 1, 1.1, 2.1, 5.6],
    medium: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
    high: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29],
  },
  9: {
    low: [5.6, 2, 1.6, 1, 0.7, 0.7, 1, 1.6, 2, 5.6],
    medium: [18, 4, 1.7, 0.9, 0.5, 0.5, 0.9, 1.7, 4, 18],
    high: [43, 7, 2, 0.6, 0.2, 0.2, 0.6, 2, 7, 43],
  },
  10: {
    low: [8.9, 3, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 3, 8.9],
    medium: [22, 5, 2, 1.4, 0.6, 0.4, 0.6, 1.4, 2, 5, 22],
    high: [76, 10, 3, 0.9, 0.3, 0.2, 0.3, 0.9, 3, 10, 76],
  },
  11: {
    low: [8.4, 3, 1.9, 1.3, 1, 0.7, 0.7, 1, 1.3, 1.9, 3, 8.4],
    medium: [24, 6, 3, 1.8, 0.7, 0.5, 0.5, 0.7, 1.8, 3, 6, 24],
    high: [120, 14, 5.2, 1.4, 0.4, 0.2, 0.2, 0.4, 1.4, 5.2, 14, 120],
  },
  12: {
    low: [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
    medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
    high: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
  },
  13: {
    low: [8.1, 4, 3, 1.9, 1.2, 0.9, 0.7, 0.7, 0.9, 1.2, 1.9, 3, 4, 8.1],
    medium: [43, 13, 6, 3, 1.3, 0.7, 0.4, 0.4, 0.7, 1.3, 3, 6, 13, 43],
    high: [260, 37, 11, 4, 1, 0.2, 0.2, 0.2, 0.2, 1, 4, 11, 37, 260],
  },
  14: {
    low: [7.1, 4, 1.9, 1.4, 1.3, 1.1, 1, 0.5, 1, 1.1, 1.3, 1.4, 1.9, 4, 7.1],
    medium: [58, 15, 7, 4, 1.9, 1, 0.5, 0.2, 0.5, 1, 1.9, 4, 7, 15, 58],
    high: [420, 56, 18, 5, 1.9, 0.3, 0.2, 0.2, 0.2, 0.3, 1.9, 5, 18, 56, 420],
  },
  15: {
    low: [15, 8, 3, 2, 1.5, 1.1, 1, 0.7, 0.7, 1, 1.1, 1.5, 2, 3, 8, 15],
    medium: [88, 18, 11, 5, 3, 1.3, 0.5, 0.3, 0.3, 0.5, 1.3, 3, 5, 11, 18, 88],
    high: [620, 83, 27, 8, 3, 0.5, 0.2, 0.2, 0.2, 0.2, 0.5, 3, 8, 27, 83, 620],
  },
  16: {
    low: [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16],
    medium: [110, 41, 10, 5, 3, 1.5, 1, 0.5, 0.3, 0.5, 1, 1.5, 3, 5, 10, 41, 110],
    high: [1000, 130, 26, 9, 4, 2, 0.2, 0.2, 0.2, 0.2, 0.2, 2, 4, 9, 26, 130, 1000],
  },
}

export function getPlinkoMultipliers(rows: number, risk: PlinkoRisk): readonly number[] {
  const safeRows = clamp(Math.round(rows), 8, 16) as PlinkoRows
  return PLINKO_MULTIPLIERS[safeRows][risk]
}

export function plinkoHeatHex(bucketIndex: number, totalBuckets: number): string {
  const edge = Math.abs(bucketIndex - (totalBuckets - 1) / 2) / Math.max(1, (totalBuckets - 1) / 2)
  if (edge < 0.5) {
    const t = edge * 2
    const r = 255
    const g = Math.round(200 - t * 85)
    const b = 0
    return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
  }
  const t = (edge - 0.5) * 2
  const r = 255
  const g = Math.round(115 * (1 - t))
  const b = Math.round(t * 63)
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`
}

function heatColorNumber(bucketIndex: number, totalBuckets: number): { fill: number; lip: number; textColor: number } {
  const edge = Math.abs(bucketIndex - (totalBuckets - 1) / 2) / Math.max(1, (totalBuckets - 1) / 2)
  let r: number
  let g: number
  let b: number
  if (edge < 0.5) {
    const t = edge * 2
    r = 255
    g = Math.round(200 - t * 85)
    b = 0
  } else {
    const t = (edge - 0.5) * 2
    r = 255
    g = Math.round(115 * (1 - t))
    b = Math.round(t * 63)
  }
  const fill = (r << 16) | (g << 8) | b
  const lip = (Math.round(r * 0.62) << 16) | (Math.round(g * 0.56) << 8) | Math.round(b * 0.58)
  const textColor = edge > 0.72 ? 0xffffff : 0x09131c
  return { fill, lip, textColor }
}

function formatBucketLabel(mult: number, compact: boolean): string {
  if (mult >= 100) return `${mult}`
  if (compact && mult >= 10) return `${mult}×`
  return `${mult}×`
}

export interface PlinkoDropPayload {
  id: string
  directions: Array<0 | 1>
  bucket: number
  multiplier: number
  stake: number
}

export interface PixiPlinkoBoardHandle {
  dropBall: (payload: PlinkoDropPayload) => void
}

export interface PixiPlinkoBoardProps {
  rows?: number
  risk?: PlinkoRisk
  targetBucket?: number
  running?: boolean
  turbo?: boolean
  className?: string
  onBucket?: (bucket: number, multiplier: number) => void
  onBallLanded?: (payload: PlinkoDropPayload) => void
  onPegHit?: (row: number, col: number) => void
}

type PegNode = {
  row: number
  col: number
  x: number
  y: number
  dot: Graphics
  ring: Graphics
  flash: number
}

type BucketView = {
  container: Container
  glow: Graphics
  heatFlare: Graphics
  baseY: number
  bounce: number
  heat: number
  color: number
}

type ActiveBall = {
  payload: PlinkoDropPayload
  gfx: Graphics
  trail: Graphics
  /** Waypoints: entry -> row 0 peg -> ... -> row R-1 peg -> bucket center */
  step: number
  t: number
  entryJitter: number
  positions: Array<{ x: number; y: number }>
  pegIndices: Array<{ row: number; col: number } | null>
  history: Array<{ x: number; y: number }>
}

const riskBallAccent: Record<PlinkoRisk, number> = {
  low: 0x00e701,
  medium: 0xffce00,
  high: 0xff335c,
}

const riskRippleAccent: Record<PlinkoRisk, number> = {
  low: 0x34d399,
  medium: 0x38bdf8,
  high: 0xf43f5e,
}

/** Multi-ball studio PixiJS v8 Plinko board with true binomial peg-to-peg physics, concentric neon ripples, comet trails, and incandescent bucket recoil. */
export const PixiPlinkoBoard = forwardRef<PixiPlinkoBoardHandle, PixiPlinkoBoardProps>(function PixiPlinkoBoard(
  {
    rows = 12,
    risk = 'medium',
    targetBucket,
    running = false,
    turbo = false,
    className,
    onBucket,
    onBallLanded,
    onPegHit,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const onBucketRef = useRef(onBucket)
  const onBallLandedRef = useRef(onBallLanded)
  const onPegHitRef = useRef(onPegHit)
  const turboRef = useRef(turbo)
  const dropFnRef = useRef<((payload: PlinkoDropPayload) => void) | null>(null)
  const pendingQueueRef = useRef<PlinkoDropPayload[]>([])

  onBucketRef.current = onBucket
  onBallLandedRef.current = onBallLanded
  onPegHitRef.current = onPegHit
  turboRef.current = turbo

  useImperativeHandle(
    ref,
    () => ({
      dropBall: (payload) => {
        if (dropFnRef.current) {
          dropFnRef.current(payload)
        } else {
          pendingQueueRef.current.push(payload)
        }
      },
    }),
    [],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    const safeRows = clamp(Math.round(rows), 8, 16) as PlinkoRows
    const multipliers = getPlinkoMultipliers(safeRows, risk)
    const bucketCount = multipliers.length // Always safeRows + 1
    let dispose: (() => void) | undefined

    void mountPixiScene(host, (app, root, width, height, subscribeResize) => {
      const stageBg = new Graphics()
      const pegLayer = new Container()
      const bucketLayer = new Container()
      const trailLayer = new Container()
      const ballLayer = new Container()
      root.addChild(stageBg, pegLayer, bucketLayer, trailLayer, ballLayer)

      const pegs: PegNode[] = []
      const pegMap = new Map<string, PegNode>()
      const buckets: BucketView[] = []
      const activeBalls: ActiveBall[] = []

      const metrics = {
        w: width,
        h: height,
        cx: width / 2,
        topY: 32,
        dx: 32,
        dy: 28,
        pegRadius: 4,
        ballRadius: 6,
        bucketY: height - 48,
        bucketH: 32,
        bucketW: 36,
      }

      const buildBallPath = (payload: PlinkoDropPayload, entryJitter: number) => {
        const positions: Array<{ x: number; y: number }> = []
        const pegIndices: Array<{ row: number; col: number } | null> = []

        positions.push({ x: metrics.cx + entryJitter, y: Math.max(8, metrics.topY - metrics.dy * 0.85) })
        pegIndices.push(null)

        let pos = 0
        for (let r = 0; r < safeRows; r += 1) {
          const pegCol = Math.round(pos + (r + 2) / 2)
          positions.push({
            x: metrics.cx + pos * metrics.dx,
            y: metrics.topY + r * metrics.dy,
          })
          pegIndices.push({ row: r, col: pegCol })
          const dir = payload.directions[r] ?? 0
          pos += dir === 1 ? 0.5 : -0.5
        }

        const finalX = metrics.cx + (payload.bucket - safeRows / 2) * metrics.dx
        positions.push({ x: finalX, y: metrics.bucketY + metrics.bucketH * 0.36 })
        pegIndices.push(null)

        return { positions, pegIndices }
      }

      const spawnBall = (payload: PlinkoDropPayload) => {
        const jitter = (nextFloat(`plinko:jitter:${payload.id}`) - 0.5) * metrics.dx * 0.22
        const { positions, pegIndices } = buildBallPath(payload, jitter)

        const gfx = new Graphics()
        const ballColor = riskBallAccent[risk]
        const r = metrics.ballRadius
        gfx.circle(0, 0, r * 1.95).fill({ color: ballColor, alpha: 0.28 })
        gfx.circle(0, 0, r * 1.25).fill({ color: ballColor, alpha: 0.5 })
        gfx.circle(0, 0, r).fill({ color: 0xffffff, alpha: 1 })
        gfx.circle(0, 0, r * 0.88).stroke({ color: ballColor, width: 1.6, alpha: 0.95 })
        gfx.circle(-r * 0.28, -r * 0.28, r * 0.34).fill({ color: 0xffffff, alpha: 0.98 })
        gfx.position.set(positions[0].x, positions[0].y)

        const trail = new Graphics()
        trailLayer.addChild(trail)
        ballLayer.addChild(gfx)

        activeBalls.push({
          payload,
          gfx,
          trail,
          step: 0,
          t: 0,
          entryJitter: jitter,
          positions,
          pegIndices,
          history: [{ x: positions[0].x, y: positions[0].y }],
        })
      }

      dropFnRef.current = spawnBall

      const resize = (w: number, h: number) => {
        metrics.w = w
        metrics.h = h
        metrics.cx = w / 2

        const bottomCols = safeRows + 2
        const horizontalPad = Math.max(16, w * 0.04)
        const maxBoardW = Math.min(w - horizontalPad * 2, 720)
        const dxByW = maxBoardW / Math.max(1, bottomCols - 1)

        const topMargin = Math.max(24, h * 0.065)
        const bucketAreaH = Math.max(46, Math.min(54, h * 0.12))
        const availablePegH = Math.max(160, h - topMargin - bucketAreaH - 18)
        const dyByH = availablePegH / Math.max(1, safeRows)

        // Crisp equilateral Plinko pyramid proportions
        metrics.dx = clamp(Math.min(dxByW, dyByH * 1.18), 20, 56)
        metrics.dy = clamp(Math.min(dyByH, metrics.dx * 0.9), 18, 46)

        const totalPyramidH = (safeRows - 1) * metrics.dy
        const totalVisualH = totalPyramidH + metrics.dy * 0.85 + 36
        metrics.topY = Math.max(22, (h - totalVisualH) / 2 + 8)
        metrics.pegRadius = clamp(metrics.dx * 0.115, 2.8, 5.2)
        metrics.ballRadius = clamp(metrics.dx * 0.21, 4.5, 8.2)
        metrics.bucketY = metrics.topY + safeRows * metrics.dy + 2
        metrics.bucketH = clamp(metrics.dx * 0.78, 25, 34)
        metrics.bucketW = Math.max(18, metrics.dx - 4)

        stageBg.clear()
        stageBg
          .roundRect(0, 0, w, h, 16)
          .fill({ color: 0x0f212e, alpha: 0.28 })

        pegLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        bucketLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
        pegs.length = 0
        pegMap.clear()
        buckets.length = 0

        for (let r = 0; r < safeRows; r += 1) {
          const pegCount = r + 3
          const y = metrics.topY + r * metrics.dy
          for (let c = 0; c < pegCount; c += 1) {
            const x = metrics.cx + (c - (pegCount - 1) / 2) * metrics.dx

            const ring = new Graphics()
            ring.position.set(x, y)
            pegLayer.addChild(ring)

            const dot = new Graphics()
            dot.circle(0, 0, metrics.pegRadius + 1.4).fill({ color: 0x94a3b8, alpha: 0.24 })
            dot.circle(0, 0, metrics.pegRadius).fill({ color: 0xe2e8f0, alpha: 0.96 })
            dot.circle(-metrics.pegRadius * 0.28, -metrics.pegRadius * 0.28, metrics.pegRadius * 0.34).fill({
              color: 0xffffff,
              alpha: 0.88,
            })
            dot.position.set(x, y)
            pegLayer.addChild(dot)

            const node: PegNode = { row: r, col: c, x, y, dot, ring, flash: 0 }
            pegs.push(node)
            pegMap.set(`${r}:${c}`, node)
          }
        }

        // Rebuild heat-gradient rounded multiplier buckets (EXACTLY safeRows + 1 buckets)
        const compactLabels = safeRows >= 14
        const fontSize = safeRows >= 15 ? 9.5 : safeRows >= 13 ? 10.5 : safeRows >= 11 ? 11.5 : 12.5
        for (let i = 0; i < bucketCount; i += 1) {
          const mult = multipliers[i]
          const { fill, lip, textColor } = heatColorNumber(i, bucketCount)
          const bx = metrics.cx + (i - safeRows / 2) * metrics.dx
          const bw = metrics.bucketW
          const bh = metrics.bucketH
          const radius = Math.min(7, bw * 0.22)

          const container = new Container()
          container.position.set(bx, metrics.bucketY)

          // Outer incandescent heat aura behind bucket
          const glow = new Graphics()
          glow.roundRect(-bw / 2 - 5, -7, bw + 10, bh + 15, radius + 5).fill({ color: fill, alpha: 0.35 })
          glow.roundRect(-bw / 2 - 2.5, -3, bw + 5, bh + 8, radius + 3).fill({ color: fill, alpha: 0.62 })
          glow.alpha = 0
          container.addChild(glow)

          const pill = new Graphics()
          // 3D bottom lip
          pill.roundRect(-bw / 2, 3.5, bw, bh, radius).fill({ color: lip, alpha: 0.98 })
          // Main vibrant face
          pill.roundRect(-bw / 2, 0, bw, bh, radius).fill({ color: fill, alpha: 0.98 })
          // Crisp top sheen
          pill.roundRect(-bw / 2 + 1.5, 1, Math.max(4, bw - 3), Math.max(3, bh * 0.26), radius - 1).fill({
            color: 0xffffff,
            alpha: 0.24,
          })
          container.addChild(pill)

          // White-hot incandescent impact flash rim over the bucket face
          const heatFlare = new Graphics()
          heatFlare.roundRect(-bw / 2, 0, bw, bh, radius).fill({ color: 0xffffff, alpha: 0.65 })
          heatFlare.roundRect(-bw / 2 - 1, -1, bw + 2, bh + 2, radius + 1).stroke({
            color: 0xffffff,
            width: 2,
            alpha: 0.95,
          })
          heatFlare.alpha = 0
          container.addChild(heatFlare)

          const label = new Text({
            text: formatBucketLabel(mult, compactLabels),
            style: {
              fill: textColor,
              fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
              fontSize,
              fontWeight: '800',
              letterSpacing: -0.3,
            },
          })
          label.anchor.set(0.5)
          label.position.set(0, bh / 2)
          container.addChild(label)

          bucketLayer.addChild(container)
          buckets.push({ container, glow, heatFlare, baseY: metrics.bucketY, bounce: 0, heat: 0, color: fill })
        }

        for (const ball of activeBalls) {
          const rebuilt = buildBallPath(ball.payload, ball.entryJitter)
          ball.positions = rebuilt.positions
          ball.pegIndices = rebuilt.pegIndices
        }
      }

      const unsubscribe = subscribeResize(resize)
      resize(width, height)

      if (pendingQueueRef.current.length > 0) {
        const queued = pendingQueueRef.current.splice(0, pendingQueueRef.current.length)
        queued.forEach((p) => spawnBall(p))
      }

      if (running && Number.isFinite(targetBucket)) {
        const clampedBucket = clamp(Math.floor(targetBucket as number), 0, bucketCount - 1)
        const dirs: Array<0 | 1> = Array.from({ length: safeRows }, (_, idx) => (idx < clampedBucket ? 1 : 0))
        for (let i = dirs.length - 1; i > 0; i -= 1) {
          const j = Math.floor(nextFloat(`plinko:legacy:${i}`) * (i + 1))
          const tmp = dirs[i]
          dirs[i] = dirs[j]
          dirs[j] = tmp
        }
        spawnBall({
          id: `legacy-${Date.now()}`,
          directions: dirs,
          bucket: clampedBucket,
          multiplier: multipliers[clampedBucket],
          stake: 0,
        })
      }

      const rippleAccent = riskRippleAccent[risk]
      const ballAccent = riskBallAccent[risk]

      const removeTicker = addTicker(app, (ticker) => {
        const dtMs = Math.min(48, ticker.deltaMS)
        const stepDurationMs = turboRef.current ? 58 : 118

        // Animate glowing neon concentric ripple waves radiating from every impacted peg
        for (const p of pegs) {
          if (p.flash > 0) {
            p.flash = Math.max(0, p.flash - dtMs / 380)
            const progress = 1 - p.flash
            p.dot.scale.set(1 + p.flash * 0.52)
            p.dot.tint = p.flash > 0.45 ? 0xffffff : rippleAccent
            p.ring.clear()

            // Luminous impact halo at peg center
            p.ring
              .circle(0, 0, metrics.pegRadius * (1.8 + progress * 1.1))
              .fill({ color: rippleAccent, alpha: p.flash * 0.24 })

            // Wave 1: primary bright expanding concentric neon ring
            p.ring
              .circle(0, 0, metrics.pegRadius * (1.35 + progress * 3.8))
              .stroke({
                color: p.flash > 0.55 ? 0xffffff : rippleAccent,
                alpha: p.flash * 0.92,
                width: 2.1 * (0.45 + p.flash * 0.55),
              })

            // Wave 2: trailing staggered concentric plasma ring
            const wave2 = clamp((progress - 0.16) / 0.84, 0, 1)
            if (wave2 > 0 && wave2 < 1) {
              p.ring
                .circle(0, 0, metrics.pegRadius * (1.2 + wave2 * 5.1))
                .stroke({
                  color: ballAccent,
                  alpha: (1 - wave2) * 0.62,
                  width: 1.5,
                })
            }

            // Wave 3: soft wide outer harmonic ripple
            const wave3 = clamp((progress - 0.3) / 0.7, 0, 1)
            if (wave3 > 0 && wave3 < 1) {
              p.ring
                .circle(0, 0, metrics.pegRadius * (1.5 + wave3 * 6.4))
                .stroke({
                  color: 0x38bdf8,
                  alpha: (1 - wave3) * 0.36,
                  width: 1.1,
                })
            }
          } else if (p.dot.scale.x !== 1) {
            p.dot.scale.set(1)
            p.dot.tint = 0xffffff
            p.ring.clear()
          }
        }

        // Animate dynamic multiplier bucket recoil + incandescent heat glow
        for (const b of buckets) {
          if (b.bounce > 0 || b.heat > 0) {
            b.bounce = Math.max(0, b.bounce - dtMs / 320)
            b.heat = Math.max(0, b.heat - dtMs / 540)
            const recoilCurve = Math.sin(b.bounce * Math.PI)
            const recoilY = recoilCurve * 9.5
            b.container.y = b.baseY + recoilY
            b.container.scale.set(1 + recoilCurve * 0.085, 1 - recoilCurve * 0.075)
            b.glow.alpha = Math.min(1, b.heat * 1.15)
            b.heatFlare.alpha = Math.pow(b.bounce, 1.5) * 0.85
          } else if (b.container.y !== b.baseY || b.container.scale.x !== 1) {
            b.container.y = b.baseY
            b.container.scale.set(1, 1)
            b.glow.alpha = 0
            b.heatFlare.alpha = 0
          }
        }

        // Step every active ball simultaneously with luminous fading comet trails
        for (let i = activeBalls.length - 1; i >= 0; i -= 1) {
          const ball = activeBalls[i]
          ball.t += dtMs / stepDurationMs

          while (ball.t >= 1 && ball.step < ball.positions.length - 1) {
            ball.t -= 1
            ball.step += 1

            const pegRef = ball.pegIndices[ball.step]
            if (pegRef) {
              const hitPeg = pegMap.get(`${pegRef.row}:${pegRef.col}`)
              if (hitPeg) {
                hitPeg.flash = 1
              }
              const rowCols = pegRef.row + 3
              const normPan = rowCols > 1 ? ((pegRef.col / (rowCols - 1)) - 0.5) * 0.72 : 0
              playSound('plinkoPeg', { step: pegRef.row, pan: normPan })
              onPegHitRef.current?.(pegRef.row, pegRef.col)
            }
          }

          if (ball.step >= ball.positions.length - 1) {
            const bucketView = buckets[ball.payload.bucket]
            if (bucketView) {
              bucketView.bounce = 1
              bucketView.heat = 1
            }

            ball.gfx.destroy()
            ball.trail.destroy()
            activeBalls.splice(i, 1)

            onBallLandedRef.current?.(ball.payload)
            onBucketRef.current?.(ball.payload.bucket, ball.payload.multiplier)
            continue
          }

          const from = ball.positions[ball.step]
          const to = ball.positions[ball.step + 1]
          const t = clamp(ball.t, 0, 1)
          const easeX = t * (2 - t)
          const gravityY = t * t
          const hop = ball.step === 0 ? 0 : Math.sin(t * Math.PI) * -(metrics.dy * 0.24)
          const x = from.x + (to.x - from.x) * easeX
          const y = from.y + (to.y - from.y) * gravityY + hop

          ball.gfx.position.set(x, y)

          ball.history.push({ x, y })
          if (ball.history.length > 14) ball.history.shift()

          ball.trail.clear()
          const histLen = ball.history.length
          if (histLen >= 2) {
            // Outer tapered neon comet glow segments
            for (let hIdx = 1; hIdx < histLen; hIdx += 1) {
              const prev = ball.history[hIdx - 1]
              const curr = ball.history[hIdx]
              const frac = hIdx / (histLen - 1)
              const widthOuter = metrics.ballRadius * (0.35 + frac * 1.45)
              const widthCore = metrics.ballRadius * (0.14 + frac * 0.62)

              ball.trail
                .moveTo(prev.x, prev.y)
                .lineTo(curr.x, curr.y)
                .stroke({ color: ballAccent, alpha: frac * frac * 0.36, width: widthOuter, cap: 'round' })

              ball.trail
                .moveTo(prev.x, prev.y)
                .lineTo(curr.x, curr.y)
                .stroke({ color: 0xffffff, alpha: frac * frac * 0.55, width: widthCore, cap: 'round' })
            }

            // Luminous comet pearl nodes along the tail
            for (let hIdx = 0; hIdx < histLen - 1; hIdx += 2) {
              const pt = ball.history[hIdx]
              const frac = (hIdx + 1) / histLen
              ball.trail.circle(pt.x, pt.y, metrics.ballRadius * (0.2 + frac * 0.32)).fill({
                color: ballAccent,
                alpha: frac * 0.28,
              })
            }
          }
        }
      })

      return () => {
        dropFnRef.current = null
        unsubscribe()
        removeTicker()
      }
    }).then((cleanup) => {
      if (cancelled) cleanup()
      else dispose = cleanup
    })

    return () => {
      cancelled = true
      dropFnRef.current = null
      dispose?.()
    }
  }, [rows, risk, targetBucket, running])

  return (
    <div
      ref={hostRef}
      className={className}
      style={{
        minHeight: 460,
        height: '100%',
        width: '100%',
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 16,
      }}
      aria-label={`Plinko board, ${rows} rows, ${risk} risk`}
    />
  )
})

PixiPlinkoBoard.displayName = 'PixiPlinkoBoard'
