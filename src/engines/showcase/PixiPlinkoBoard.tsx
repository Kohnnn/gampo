import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Application, Container, Graphics, Text, type Ticker } from 'pixi.js'
import { playSound } from '../../core/audio'
import { nextFloat } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { clamp } from './pixiShared'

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
  reducedMotion?: boolean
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

type BucketFlare = {
  gfx: Graphics
  x: number
  y: number
  color: number
  accent: number
  life: number
  maxLife: number
  mega: boolean
  seed: number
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
  afterImages: Array<{ x: number; y: number }>
  trailSampleAccum: number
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

/** Multi-ball studio PixiJS v8 Plinko board with true binomial peg-to-peg physics, radial neon peg shockwaves, 5-point luminous after-image trails, high-multiplier bucket flares, and micro board recoil bounce. */
export const PixiPlinkoBoard = forwardRef<PixiPlinkoBoardHandle, PixiPlinkoBoardProps>(function PixiPlinkoBoard(
  {
    rows = 12,
    risk = 'medium',
    targetBucket,
    running = false,
    turbo = false,
    reducedMotion,
    className,
    onBucket,
    onBallLanded,
    onPegHit,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const storeReducedMotion = useWalletStore((state) => state.reducedMotion)
  const effectiveReducedMotion = reducedMotion ?? storeReducedMotion
  const [contextLost, setContextLost] = useState(false)
  const [recoveryEpoch, setRecoveryEpoch] = useState(0)
  const recoveryAttemptsRef = useRef(0)

  const onBucketRef = useRef(onBucket)
  const onBallLandedRef = useRef(onBallLanded)
  const onPegHitRef = useRef(onPegHit)
  const turboRef = useRef(turbo)
  const reducedMotionRef = useRef(effectiveReducedMotion)
  const dropFnRef = useRef<((payload: PlinkoDropPayload) => void) | null>(null)
  const pendingQueueRef = useRef<PlinkoDropPayload[]>([])

  onBucketRef.current = onBucket
  onBallLandedRef.current = onBallLanded
  onPegHitRef.current = onPegHit
  turboRef.current = turbo
  reducedMotionRef.current = effectiveReducedMotion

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
    let disposed = false
    let isContextLost = false
    const safeRows = clamp(Math.round(rows), 8, 16) as PlinkoRows
    const multipliers = getPlinkoMultipliers(safeRows, risk)
    const bucketCount = multipliers.length // Always safeRows + 1

    let app: Application | null = null
    let resizeObserver: ResizeObserver | null = null
    let tickerFn: ((ticker: Ticker) => void) | null = null
    let boundCanvas: HTMLCanvasElement | null = null
    let handleContextLost: ((event: Event) => void) | null = null
    let handleContextRestored: (() => void) | null = null
    let recoveryTimer: ReturnType<typeof setTimeout> | null = null
    const activeBalls: ActiveBall[] = []
    const bucketFlares: BucketFlare[] = []

    const mount = async () => {
      const initW = Math.max(1, Math.round(host.clientWidth || 560))
      const initH = Math.max(1, Math.round(host.clientHeight || 480))
      const isMobileViewport =
        typeof window !== 'undefined' &&
        (window.innerWidth < 768 || (typeof navigator !== 'undefined' && /Mobi|Android/i.test(navigator.userAgent)))
      const dpr = Math.min(isMobileViewport ? 1.5 : 2, Math.max(1, globalThis.devicePixelRatio || 1))

      const instance = new Application()
      try {
        await instance.init({
          antialias: true,
          autoDensity: true,
          backgroundAlpha: 0,
          resolution: dpr,
          preference: 'webgl',
          failIfMajorPerformanceCaveat: false,
          width: initW,
          height: initH,
        })
      } catch {
        if (!disposed) setContextLost(true)
        try {
          instance.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true })
        } catch {
          // ignore cleanup failure on failed init
        }
        return
      }

      if (disposed) {
        instance.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true })
        return
      }

      app = instance
      setContextLost(false)
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      instance.canvas.style.display = 'block'

      const boardRoot = new Container()
      const stageBg = new Graphics()
      const pegLayer = new Container()
      const bucketLayer = new Container()
      const flareLayer = new Container()
      const trailLayer = new Container()
      const ballLayer = new Container()
      boardRoot.addChild(stageBg, pegLayer, bucketLayer, flareLayer, trailLayer, ballLayer)
      instance.stage.addChild(boardRoot)

      const pegs: PegNode[] = []
      const pegMap = new Map<string, PegNode>()
      const buckets: BucketView[] = []

      let boardRecoilTimer = 1
      let boardRecoilAmp = 0
      let boardRecoilDirX = 0
      let flareSeq = 0

      const metrics = {
        w: initW,
        h: initH,
        cx: initW / 2,
        topY: 32,
        dx: 32,
        dy: 28,
        pegRadius: 4,
        ballRadius: 6,
        bucketY: initH - 48,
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
        gfx.circle(0, 0, r * 2.05).fill({ color: ballColor, alpha: 0.28 })
        gfx.circle(0, 0, r * 1.28).fill({ color: ballColor, alpha: 0.52 })
        gfx.circle(0, 0, r).fill({ color: 0xffffff, alpha: 1 })
        gfx.circle(0, 0, r * 0.88).stroke({ color: ballColor, width: 1.6, alpha: 0.96 })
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
          afterImages: [{ x: positions[0].x, y: positions[0].y }],
          trailSampleAccum: 0,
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
          glow.roundRect(-bw / 2 - 5, -7, bw + 10, bh + 15, radius + 5).fill({ color: fill, alpha: 0.38 })
          glow.roundRect(-bw / 2 - 2.5, -3, bw + 5, bh + 8, radius + 3).fill({ color: fill, alpha: 0.66 })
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
          heatFlare.roundRect(-bw / 2, 0, bw, bh, radius).fill({ color: 0xffffff, alpha: 0.68 })
          heatFlare.roundRect(-bw / 2 - 1, -1, bw + 2, bh + 2, radius + 1).stroke({
            color: 0xffffff,
            width: 2,
            alpha: 0.96,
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

      boundCanvas = instance.canvas
      handleContextLost = (event: Event) => {
        event.preventDefault()
        isContextLost = true
        if (!disposed) setContextLost(true)
        try {
          if (instance.ticker.started) instance.ticker.stop()
        } catch {
          // ignore ticker pause errors during context loss
        }
        if (recoveryTimer) {
          clearTimeout(recoveryTimer)
          recoveryTimer = null
        }
        if (!disposed && recoveryAttemptsRef.current < 5) {
          const backoffMs = 420 + recoveryAttemptsRef.current * 140
          recoveryTimer = setTimeout(() => {
            recoveryTimer = null
            if (disposed || !isContextLost) return
            // Preserve any in-flight balls so PlinkoGame settlement promises never deadlock across recovery remount
            if (activeBalls.length > 0) {
              const preserved = activeBalls.splice(0, activeBalls.length).map((b) => b.payload)
              pendingQueueRef.current.unshift(...preserved)
            }
            recoveryAttemptsRef.current += 1
            setRecoveryEpoch((epoch) => epoch + 1)
          }, backoffMs)
        }
      }

      handleContextRestored = () => {
        isContextLost = false
        if (recoveryTimer) {
          clearTimeout(recoveryTimer)
          recoveryTimer = null
        }
        if (disposed) return
        recoveryAttemptsRef.current = 0
        setContextLost(false)
        try {
          const w = Math.max(1, Math.round(host.clientWidth || initW))
          const h = Math.max(1, Math.round(host.clientHeight || initH))
          instance.renderer.resize(w, h)
          resize(w, h)
          if (!instance.ticker.started) instance.ticker.start()
        } catch {
          if (recoveryAttemptsRef.current < 5) {
            recoveryAttemptsRef.current += 1
            setRecoveryEpoch((epoch) => epoch + 1)
          }
        }
      }

      boundCanvas.addEventListener('webglcontextlost', handleContextLost, false)
      boundCanvas.addEventListener('webglcontextrestored', handleContextRestored, false)

      resizeObserver = new ResizeObserver(() => {
        if (disposed || isContextLost || !app) return
        const w = Math.max(1, Math.round(host.clientWidth || initW))
        const h = Math.max(1, Math.round(host.clientHeight || initH))
        if (w === metrics.w && h === metrics.h) return
        app.renderer.resize(w, h)
        resize(w, h)
      })
      resizeObserver.observe(host)
      resize(initW, initH)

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

      const tick = (ticker: Ticker) => {
        if (disposed || isContextLost) return
        const dtMs = Math.min(48, ticker.deltaMS)
        const dtSec = dtMs / 1000
        const stepDurationMs = turboRef.current ? 58 : 118
        const isReducedMotion = reducedMotionRef.current

        // Micro board recoil bounce on >= 5x or outer edge bucket hits
        if (boardRecoilTimer < 0.42) {
          boardRecoilTimer += dtSec
          if (!isReducedMotion && boardRecoilTimer < 0.42) {
            const p = clamp(boardRecoilTimer / 0.42, 0, 1)
            const damp = Math.exp(-p * 4.8) * (1 - p)
            const ry = Math.sin(p * Math.PI * 2.5) * boardRecoilAmp * damp
            const rx = boardRecoilDirX * Math.sin(p * Math.PI * 3.0) * (boardRecoilAmp * 0.34) * damp
            boardRoot.position.set(rx, ry)
          } else {
            boardRoot.position.set(0, 0)
          }
        } else if (boardRoot.x !== 0 || boardRoot.y !== 0) {
          boardRoot.position.set(0, 0)
        }

        // Animate radial neon shockwave rings + micro-flares radiating from every impacted peg
        for (const p of pegs) {
          if (p.flash > 0) {
            p.flash = Math.max(0, p.flash - dtMs / 400)
            const progress = 1 - p.flash
            p.dot.scale.set(1 + p.flash * (isReducedMotion ? 0.25 : 0.56))
            p.dot.tint = p.flash > 0.45 ? 0xffffff : rippleAccent
            p.ring.clear()

            // Luminous impact halo at peg center
            p.ring
              .circle(0, 0, metrics.pegRadius * (1.85 + progress * 1.15))
              .fill({ color: rippleAccent, alpha: p.flash * 0.28 })

            // Wave 1: crisp expanding radial neon shockwave ring
            p.ring
              .circle(0, 0, metrics.pegRadius * (1.35 + progress * (isReducedMotion ? 2.2 : 4.4)))
              .stroke({
                color: p.flash > 0.52 ? 0xffffff : rippleAccent,
                alpha: p.flash * 0.94,
                width: 2.2 * (0.45 + p.flash * 0.55),
              })

            if (!isReducedMotion) {
              // Wave 2: trailing staggered plasma shockwave ring
              const wave2 = clamp((progress - 0.14) / 0.86, 0, 1)
              if (wave2 > 0 && wave2 < 1) {
                p.ring
                  .circle(0, 0, metrics.pegRadius * (1.2 + wave2 * 5.8))
                  .stroke({
                    color: ballAccent,
                    alpha: (1 - wave2) * 0.68,
                    width: 1.6,
                  })
              }

              // Wave 3: wide outer harmonic neon shockwave ring
              const wave3 = clamp((progress - 0.28) / 0.72, 0, 1)
              if (wave3 > 0 && wave3 < 1) {
                p.ring
                  .circle(0, 0, metrics.pegRadius * (1.5 + wave3 * 7.2))
                  .stroke({
                    color: 0x38bdf8,
                    alpha: (1 - wave3) * 0.42,
                    width: 1.15,
                  })
              }

              // Deterministic 6-ray radial neon impact spark ticks
              const rayInner = metrics.pegRadius * (1.4 + progress * 2.1)
              const rayOuter = rayInner + metrics.pegRadius * (1.35 * p.flash)
              const baseRot = (p.row * 0.52 + p.col * 0.77) % (Math.PI / 3)
              for (let k = 0; k < 6; k += 1) {
                const ang = baseRot + (k * Math.PI) / 3
                p.ring
                  .moveTo(Math.cos(ang) * rayInner, Math.sin(ang) * rayInner)
                  .lineTo(Math.cos(ang) * rayOuter, Math.sin(ang) * rayOuter)
                  .stroke({
                    color: k % 2 === 0 ? 0xffffff : rippleAccent,
                    alpha: p.flash * 0.85,
                    width: 1.25,
                    cap: 'round',
                  })
              }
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
            b.bounce = Math.max(0, b.bounce - dtMs / 340)
            b.heat = Math.max(0, b.heat - dtMs / 620)
            const recoilCurve = Math.sin(b.bounce * Math.PI)
            const recoilY = isReducedMotion ? 0 : recoilCurve * 10.5
            b.container.y = b.baseY + recoilY
            b.container.scale.set(
              1 + recoilCurve * (isReducedMotion ? 0.03 : 0.1),
              1 - recoilCurve * (isReducedMotion ? 0.02 : 0.085),
            )
            b.glow.alpha = Math.min(1, b.heat * 1.25)
            b.heatFlare.alpha = Math.pow(b.bounce, 1.4) * 0.92
          } else if (b.container.y !== b.baseY || b.container.scale.x !== 1) {
            b.container.y = b.baseY
            b.container.scale.set(1, 1)
            b.glow.alpha = 0
            b.heatFlare.alpha = 0
          }
        }

        // Animate high-multiplier & outer-edge bucket flare shockwaves + light pillars + deterministic spark fans
        for (let fIdx = bucketFlares.length - 1; fIdx >= 0; fIdx -= 1) {
          const flare = bucketFlares[fIdx]
          flare.life += dtSec
          if (flare.life >= flare.maxLife) {
            flare.gfx.destroy()
            bucketFlares.splice(fIdx, 1)
            continue
          }
          const prog = clamp(flare.life / flare.maxLife, 0, 1)
          const inv = 1 - prog
          const g = flare.gfx
          g.clear()

          // Upward luminous vertical flare pillar from struck slot
          const pillarH = (flare.mega ? 155 : 105) * (0.35 + prog * 0.65)
          const pillarW = metrics.bucketW * (flare.mega ? 1.35 : 1.05) * (0.55 + inv * 0.45)
          g.roundRect(flare.x - pillarW / 2, flare.y - pillarH, pillarW, pillarH, pillarW * 0.4).fill({
            color: flare.color,
            alpha: inv * inv * (flare.mega ? 0.36 : 0.25),
          })
          g.roundRect(flare.x - pillarW * 0.24, flare.y - pillarH * 0.85, pillarW * 0.48, pillarH * 0.85, pillarW * 0.2).fill({
            color: 0xffffff,
            alpha: inv * inv * (flare.mega ? 0.42 : 0.26),
          })

          // Primary expanding radial shockwave ring
          const r1 = metrics.bucketW * 0.38 + prog * (isReducedMotion ? 24 : flare.mega ? 84 : 58)
          g.circle(flare.x, flare.y, r1).stroke({
            color: flare.mega ? 0xffce00 : flare.color,
            alpha: inv * 0.94,
            width: (flare.mega ? 3.2 : 2.4) * (0.4 + inv * 0.6),
          })

          if (!isReducedMotion) {
            // Secondary staggered incandescent ring
            const p2 = clamp((prog - 0.14) / 0.86, 0, 1)
            if (p2 > 0 && p2 < 1) {
              const r2 = metrics.bucketW * 0.32 + p2 * (flare.mega ? 116 : 78)
              g.circle(flare.x, flare.y, r2).stroke({
                color: 0xffffff,
                alpha: (1 - p2) * (flare.mega ? 0.82 : 0.62),
                width: flare.mega ? 2.1 : 1.5,
              })
            }

            // Mega 3rd outer overdrive ring
            if (flare.mega) {
              const p3 = clamp((prog - 0.26) / 0.74, 0, 1)
              if (p3 > 0 && p3 < 1) {
                g.circle(flare.x, flare.y, metrics.bucketW * 0.4 + p3 * 146).stroke({
                  color: flare.accent,
                  alpha: (1 - p3) * 0.58,
                  width: 1.4,
                })
              }
            }

            // Deterministic upward radial flare spark burst
            const rayCount = flare.mega ? 14 : 10
            for (let k = 0; k < rayCount; k += 1) {
              const frac = rayCount > 1 ? k / (rayCount - 1) : 0.5
              // Fan upward across [-165 deg .. -15 deg] with deterministic micro phase
              const phaseJitter = Math.sin(flare.seed * 7.3 + k * 4.1) * 0.08
              const angle = -Math.PI * (0.08 + frac * 0.84) + phaseJitter
              const dist = (flare.mega ? 86 : 56) * (0.65 + Math.abs(Math.cos(k * 2.1 + flare.seed)) * 0.45) * prog
              const len = (flare.mega ? 13 : 9) * inv
              const sx = flare.x + Math.cos(angle) * dist
              const sy = flare.y + Math.sin(angle) * dist
              const ex = sx + Math.cos(angle) * len
              const ey = sy + Math.sin(angle) * len
              g.moveTo(sx, sy).lineTo(ex, ey).stroke({
                color: k % 3 === 0 ? 0xffffff : flare.mega && k % 2 === 0 ? 0xffce00 : flare.color,
                alpha: inv * 0.92,
                width: flare.mega ? 2.1 : 1.6,
                cap: 'round',
              })
            }
          }
        }

        // Step every active ball simultaneously with luminous 5-point motion after-image trails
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
            const bucketIdx = ball.payload.bucket
            const bucketView = buckets[bucketIdx]
            const isOuterEdge = bucketIdx <= 1 || bucketIdx >= bucketCount - 2
            const isExtremeEdge = bucketIdx === 0 || bucketIdx === bucketCount - 1
            const isHighMult = ball.payload.multiplier >= 5
            const isMegaHit = ball.payload.multiplier >= 15 || isExtremeEdge

            if (bucketView) {
              bucketView.bounce = 1
              bucketView.heat = isMegaHit ? 1.55 : isHighMult || isOuterEdge ? 1.25 : 1

              if (isHighMult || isOuterEdge) {
                flareSeq += 1
                const flareGfx = new Graphics()
                flareLayer.addChild(flareGfx)
                bucketFlares.push({
                  gfx: flareGfx,
                  x: bucketView.container.x,
                  y: metrics.bucketY + metrics.bucketH * 0.35,
                  color: bucketView.color,
                  accent: ballAccent,
                  life: 0,
                  maxLife: isMegaHit ? 0.78 : 0.56,
                  mega: isMegaHit,
                  seed: flareSeq + bucketIdx * 13,
                })
                // Trigger deterministic micro board recoil bounce
                boardRecoilTimer = 0
                boardRecoilAmp = isMegaHit ? 8.5 : 5.5
                boardRecoilDirX = bucketIdx < (bucketCount - 1) / 2 ? -1 : bucketIdx > (bucketCount - 1) / 2 ? 1 : 0
              }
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

          // Capture time-paced 5-point motion after-image snapshots so trail spacing is crisp across 60Hz/120Hz displays
          ball.trailSampleAccum += dtMs
          const sampleIntervalMs = turboRef.current ? 11 : 20
          if (ball.trailSampleAccum >= sampleIntervalMs) {
            ball.trailSampleAccum %= sampleIntervalMs
            ball.afterImages.push({ x, y })
            if (ball.afterImages.length > 5) ball.afterImages.shift()
          }

          ball.trail.clear()
          const pts = ball.afterImages
          const count = pts.length
          if (count >= 1) {
            // Sleek luminous ribbon connecting the 5 motion after-images into the live ball
            for (let idx = 0; idx < count; idx += 1) {
              const p0 = pts[idx]
              const p1 = idx + 1 < count ? pts[idx + 1] : { x, y }
              const frac = (idx + 1) / (count + 1)
              ball.trail
                .moveTo(p0.x, p0.y)
                .lineTo(p1.x, p1.y)
                .stroke({
                  color: ballAccent,
                  alpha: frac * frac * 0.34,
                  width: metrics.ballRadius * (0.36 + frac * 1.15),
                  cap: 'round',
                })
              ball.trail
                .moveTo(p0.x, p0.y)
                .lineTo(p1.x, p1.y)
                .stroke({
                  color: 0xffffff,
                  alpha: frac * frac * 0.46,
                  width: metrics.ballRadius * (0.14 + frac * 0.46),
                  cap: 'round',
                })
            }

            // Luminous 5-point motion after-image spheres tapering cleanly behind the live chip
            for (let idx = 0; idx < count; idx += 1) {
              const pt = pts[idx]
              const frac = (idx + 1) / (count + 1) // oldest -> newest
              const outerR = metrics.ballRadius * (0.56 + frac * 0.88)
              const coreR = metrics.ballRadius * (0.3 + frac * 0.5)
              ball.trail.circle(pt.x, pt.y, outerR).fill({
                color: ballAccent,
                alpha: frac * frac * 0.34,
              })
              ball.trail.circle(pt.x, pt.y, coreR).fill({
                color: 0xffffff,
                alpha: frac * frac * 0.58,
              })
              ball.trail.circle(pt.x, pt.y, coreR * 1.08).stroke({
                color: ballAccent,
                alpha: frac * 0.52,
                width: 1.1,
              })
            }
          }
        }
      }

      tickerFn = tick
      instance.ticker.add(tick)
    }

    void mount()

    return () => {
      disposed = true
      dropFnRef.current = null
      if (recoveryTimer) {
        clearTimeout(recoveryTimer)
        recoveryTimer = null
      }
      if (boundCanvas) {
        if (handleContextLost) boundCanvas.removeEventListener('webglcontextlost', handleContextLost, false)
        if (handleContextRestored) boundCanvas.removeEventListener('webglcontextrestored', handleContextRestored, false)
        boundCanvas = null
      }
      resizeObserver?.disconnect()
      resizeObserver = null
      if (app && tickerFn) {
        try {
          app.ticker.remove(tickerFn)
        } catch {
          // already removed
        }
      }
      if (app) {
        try {
          app.ticker.stop()
        } catch {
          // already stopped
        }
        try {
          app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false, context: true })
        } catch {
          // already destroyed
        }
        app = null
      }
      host.replaceChildren()
    }
  }, [rows, risk, targetBucket, running, recoveryEpoch])

  const fallbackRows = clamp(Math.round(rows), 8, 16) as PlinkoRows
  const fallbackMults = getPlinkoMultipliers(fallbackRows, risk)

  return (
    <div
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
    >
      <div ref={hostRef} className="h-full w-full" />

      {/* Resilient SVG Pyramid Fallback during WebGL Context Recovery */}
      {contextLost && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-between rounded-2xl bg-[#0f212e]/75 px-4 py-6"
        >
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            {Array.from({ length: Math.min(8, fallbackRows) }, (_, r) => (
              <div key={r} className="flex items-center justify-center gap-4">
                {Array.from({ length: r + 3 }, (_, c) => (
                  <span key={c} className="h-1.5 w-1.5 rounded-full bg-slate-200/80 shadow-[0_0_6px_rgba(255,255,255,0.4)]" />
                ))}
              </div>
            ))}
          </div>
          <div className="flex w-full max-w-[540px] items-center justify-center gap-1">
            {fallbackMults.map((mult, idx) => (
              <span
                key={idx}
                className="flex-1 truncate rounded py-1 text-center text-[10px] font-black text-slate-950"
                style={{ backgroundColor: plinkoHeatHex(idx, fallbackMults.length) }}
              >
                {mult}×
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
})

PixiPlinkoBoard.displayName = 'PixiPlinkoBoard'
