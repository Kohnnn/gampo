import { useEffect, useRef, type CSSProperties } from 'react'
import { Application, Container, FillGradient, Graphics, Text, Ticker } from 'pixi.js'
import { AnimatePresence, motion } from 'framer-motion'

export interface CrashPopBadge {
  id: string
  name: string
  multiplier: number
  isPlayer?: boolean
}

export interface PixiCrashCanvasProps {
  multiplier?: number
  running?: boolean
  crashed?: boolean
  cashoutFlash?: boolean
  elapsedSeconds?: number
  autoTarget?: number
  popBadges?: CrashPopBadge[]
  onCashout?: () => void
  className?: string
  style?: CSSProperties
  height?: number | string
  maxMultiplier?: number
  reducedMotion?: boolean
}

type BurstShard = {
  graphic: Graphics
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function formatAxisMultiplier(val: number): string {
  if (val >= 100) return `${Math.round(val)}×`
  if (val >= 10) return `${val.toFixed(0)}×`
  return `${val.toFixed(1)}×`
}

function niceStep(range: number, targetTicks: number): number {
  const rough = range / Math.max(1, targetTicks)
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(0.001, rough))))
  const frac = rough / pow10
  if (frac <= 1.2) return 1 * pow10
  if (frac <= 2.4) return 2 * pow10
  if (frac <= 5.5) return 5 * pow10
  return 10 * pow10
}

export function PixiCrashCanvas({
  multiplier = 1,
  running = false,
  crashed = false,
  cashoutFlash = false,
  elapsedSeconds,
  autoTarget,
  popBadges = [],
  className,
  style,
  height = 380,
  maxMultiplier = 1000,
  reducedMotion = false,
}: PixiCrashCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const cashoutRef = useRef(cashoutFlash)
  const crashedRef = useRef(crashed)
  const multiplierRef = useRef(multiplier)
  const runningRef = useRef(running)
  const elapsedPropRef = useRef(elapsedSeconds)
  const autoTargetRef = useRef(autoTarget)
  const maxMultiplierRef = useRef(maxMultiplier)
  const reducedMotionRef = useRef(reducedMotion)

  cashoutRef.current = cashoutFlash
  crashedRef.current = crashed
  multiplierRef.current = multiplier
  runningRef.current = running
  elapsedPropRef.current = elapsedSeconds
  autoTargetRef.current = autoTarget
  maxMultiplierRef.current = maxMultiplier
  reducedMotionRef.current = reducedMotion

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let app: Application | null = null
    let observer: ResizeObserver | null = null
    let ticker: ((ticker: Ticker) => void) | null = null
    const shards: BurstShard[] = []

    const mount = async () => {
      const rect = host.getBoundingClientRect()
      const width = Math.max(280, Math.round(rect.width || 680))
      const resolvedHeight = typeof height === 'number' ? height : Math.max(260, Number.parseFloat(height) || 380)
      const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const instance = new Application()
      await instance.init({
        width,
        height: resolvedHeight,
        antialias: true,
        autoDensity: true,
        resolution: dpr,
        backgroundAlpha: 0,
        preference: 'webgl',
        failIfMajorPerformanceCaveat: false,
      })
      if (disposed) {
        instance.destroy(true, { children: true })
        return
      }
      app = instance
      host.replaceChildren(instance.canvas)
      instance.canvas.style.width = '100%'
      instance.canvas.style.height = '100%'
      instance.canvas.style.display = 'block'

      const ambient = new Graphics()
      const grid = new Graphics()
      const targetGuide = new Graphics()
      const area = new Graphics()
      const line = new Graphics()
      const beacon = new Graphics()
      const shardLayer = new Container()
      const axisLabels = new Container()

      instance.stage.addChild(ambient, grid, axisLabels, targetGuide, area, line, shardLayer, beacon)

      const yLabels = Array.from({ length: 6 }, () => {
        const label = new Text({
          text: '',
          style: {
            fill: 0x7f94a8,
            fontSize: 11,
            fontWeight: '700',
            fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
          },
        })
        label.anchor.set(1, 0.5)
        axisLabels.addChild(label)
        return label
      })

      const xLabels = Array.from({ length: 6 }, () => {
        const label = new Text({
          text: '',
          style: {
            fill: 0x7f94a8,
            fontSize: 11,
            fontWeight: '700',
            fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
          },
        })
        label.anchor.set(0.5, 0)
        axisLabels.addChild(label)
        return label
      })

      const targetTag = new Text({
        text: '',
        style: {
          fill: 0x38bdf8,
          fontSize: 10,
          fontWeight: '700',
          fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
        },
      })
      targetTag.anchor.set(1, 1)
      axisLabels.addChild(targetTag)

      for (let i = 0; i < 20; i += 1) {
        const graphic = new Graphics()
          .circle(0, 0, 1.8 + (i % 3) * 1.1)
          .fill({ color: i % 3 === 0 ? 0xffb4c2 : 0xed4163, alpha: 0.95 })
        graphic.visible = false
        shardLayer.addChild(graphic)
        shards.push({ graphic, x: 0, y: 0, vx: 0, vy: 0, life: 1, maxLife: 0.65 })
      }

      let clock = 0
      let internalFlightTime = 0
      let crashTimer = 0
      let previousCrash = crashedRef.current
      let previousRunning = runningRef.current
      let smoothMaxY = 2.2
      let smoothMaxX = 8

      const tick = (currentTicker: Ticker) => {
        const delta = reducedMotionRef.current ? 0.016 : Math.min(0.05, currentTicker.deltaMS / 1000)
        clock += delta

        const w = instance.renderer.width / dpr
        const h = instance.renderer.height / dpr
        const padLeft = 58
        const padRight = 24
        const padTop = 26
        const padBottom = 38
        const chartW = Math.max(80, w - padLeft - padRight)
        const chartH = Math.max(80, h - padTop - padBottom)
        const baseline = h - padBottom

        const isRunning = runningRef.current
        const isCrashed = crashedRef.current
        const isCashout = cashoutRef.current
        const rawM = clamp(Number.isFinite(multiplierRef.current) ? multiplierRef.current : 1, 1, maxMultiplierRef.current)
        const isIdle = !isRunning && !isCrashed && rawM <= 1.005

        // Track flight time cleanly
        if (isRunning && !previousRunning) {
          internalFlightTime = 0
        }
        if (isIdle) {
          internalFlightTime = 0
        } else if (isRunning && !isCrashed) {
          internalFlightTime += delta
        }
        previousRunning = isRunning

        const flightSeconds =
          typeof elapsedPropRef.current === 'number' && Number.isFinite(elapsedPropRef.current)
            ? Math.max(0, elapsedPropRef.current)
            : internalFlightTime

        // Dynamic smooth Y-axis scale (1.0x -> 2.2x when idle, scaling smoothly as multiplier climbs)
        const desiredMaxY = isIdle ? 2.2 : Math.max(2.2, 1 + (rawM - 1) * 1.24)
        const desiredMaxX = isIdle ? 8 : Math.max(8, flightSeconds * 1.18)
        const lerpRate = reducedMotionRef.current ? 1 : clamp(delta * 9, 0.08, 1)
        smoothMaxY += (desiredMaxY - smoothMaxY) * lerpRate
        smoothMaxX += (desiredMaxX - smoothMaxX) * lerpRate

        const maxY = Math.max(2.2, smoothMaxY)
        const maxX = Math.max(8, smoothMaxX)

        // Subtle ambient plot spotlight
        ambient.clear()
        const washGrad = new FillGradient({
          type: 'linear',
          start: { x: 0, y: padTop },
          end: { x: 0, y: baseline },
          colorStops: isCrashed
            ? [
                { offset: 0, color: 'rgba(237, 65, 99, 0.10)' },
                { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
              ]
            : isRunning
              ? [
                  { offset: 0, color: 'rgba(0, 231, 1, 0.06)' },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ]
              : [
                  { offset: 0, color: 'rgba(20, 117, 225, 0.04)' },
                  { offset: 1, color: 'rgba(15, 33, 46, 0.0)' },
                ],
          textureSpace: 'global',
        })
        ambient.roundRect(padLeft, padTop, chartW, chartH, 10).fill(washGrad)

        // Coordinate Gridlines & Dynamic Axis Ticks
        grid.clear()

        // Horizontal Y-axis ticks (5 evenly distributed clean steps from 1.0x)
        const yRange = maxY - 1
        const yStep = yRange <= 1.5 ? 0.4 : niceStep(yRange, 4)
        for (let i = 0; i < yLabels.length; i += 1) {
          const val = 1 + i * yStep
          if (val > maxY + 0.001) {
            yLabels[i].visible = false
            continue
          }
          const ratio = (val - 1) / Math.max(0.001, maxY - 1)
          const y = baseline - chartH * ratio
          yLabels[i].visible = true
          yLabels[i].text = formatAxisMultiplier(val)
          yLabels[i].position.set(padLeft - 10, y)
          grid.moveTo(padLeft, y).lineTo(padLeft + chartW, y).stroke({
            color: i === 0 ? 0x3b5364 : 0x243847,
            alpha: i === 0 ? 0.9 : 0.6,
            width: i === 0 ? 1.5 : 1,
          })
        }

        // Vertical X-axis ticks (0s, 2s, 4s, 6s, 8s... scaling dynamically)
        const xStep = maxX <= 9 ? 2 : niceStep(maxX, 4)
        for (let i = 0; i < xLabels.length; i += 1) {
          const sec = i * xStep
          if (sec > maxX + 0.01) {
            xLabels[i].visible = false
            continue
          }
          const ratio = sec / maxX
          const x = padLeft + chartW * ratio
          xLabels[i].visible = true
          xLabels[i].text = `${Math.round(sec)}s`
          xLabels[i].position.set(x, baseline + 10)
          grid.moveTo(x, padTop).lineTo(x, baseline).stroke({
            color: i === 0 ? 0x3b5364 : 0x243847,
            alpha: i === 0 ? 0.9 : 0.45,
            width: i === 0 ? 1.5 : 1,
          })
        }

        // Subtle auto-target horizontal dashed guide line
        targetGuide.clear()
        const targetVal = autoTargetRef.current
        if (targetVal && Number.isFinite(targetVal) && targetVal > 1.05 && targetVal <= maxY * 0.98) {
          const ratio = (targetVal - 1) / Math.max(0.001, maxY - 1)
          const ty = baseline - chartH * ratio
          const dashLen = 6
          const gapLen = 5
          for (let dx = padLeft; dx < padLeft + chartW; dx += dashLen + gapLen) {
            targetGuide
              .moveTo(dx, ty)
              .lineTo(Math.min(padLeft + chartW, dx + dashLen), ty)
              .stroke({ color: 0x38bdf8, alpha: 0.35, width: 1.25 })
          }
          targetTag.visible = true
          targetTag.text = `TARGET ${targetVal.toFixed(2)}×`
          targetTag.position.set(padLeft + chartW - 4, ty - 4)
        } else {
          targetTag.visible = false
        }

        // Compute parabolic live curve ONLY when not idle
        area.clear()
        line.clear()
        beacon.clear()

        const tipProgressX = isIdle ? 0 : clamp(flightSeconds / maxX, 0.015, 0.94)
        const tipProgressY = isIdle ? 0 : clamp((rawM - 1) / Math.max(0.001, maxY - 1), 0, 0.96)
        const tipX = padLeft + chartW * tipProgressX
        const tipY = baseline - chartH * tipProgressY

        if (isCrashed && !previousCrash) {
          crashTimer = 0
          for (let i = 0; i < shards.length; i += 1) {
            const s = shards[i]
            const angle = (i / shards.length) * Math.PI * 2 + (i % 3) * 0.21
            const speed = 75 + (i % 5) * 34
            s.x = tipX
            s.y = tipY
            s.vx = Math.cos(angle) * speed
            s.vy = Math.sin(angle) * speed
            s.life = 0
            s.maxLife = 0.45 + (i % 4) * 0.1
            s.graphic.visible = true
          }
        }
        if (isCrashed) crashTimer += delta
        previousCrash = isCrashed

        // Publish normalized tip position to wrapper CSS custom properties for pop-out badges
        if (wrapperRef.current) {
          wrapperRef.current.style.setProperty('--crash-tip-x', `${((tipX / w) * 100).toFixed(2)}%`)
          wrapperRef.current.style.setProperty('--crash-tip-y', `${((tipY / h) * 100).toFixed(2)}%`)
        }

        const pulse = 0.5 + 0.5 * Math.sin(clock * 6)

        if (isIdle) {
          // Idle at 1.00x: crisp origin beacon ONLY — NO fake pre-drawn curve!
          beacon.circle(padLeft, baseline, 11 + pulse * 4).fill({ color: 0x00e701, alpha: 0.14 + pulse * 0.08 })
          beacon.circle(padLeft, baseline, 5.5).fill({ color: 0x00e701, alpha: 0.92 })
          beacon.circle(padLeft, baseline, 2.5).fill({ color: 0xffffff, alpha: 0.95 })
        } else {
          const steps = 68
          const pts: Array<{ x: number; y: number }> = []
          for (let i = 0; i <= steps; i += 1) {
            const u = i / steps
            const x = padLeft + (tipX - padLeft) * u
            // True smooth upward-opening parabolic curve from (0s, 1.00x) to (t, multiplier)
            const yNorm = Math.pow(u, 2.05)
            const y = baseline - (baseline - tipY) * yNorm
            pts.push({ x, y })
          }

          // Translucent area fill underneath the parabola
          const areaGrad = new FillGradient({
            type: 'linear',
            start: { x: 0, y: tipY },
            end: { x: 0, y: baseline },
            colorStops: isCrashed
              ? [
                  { offset: 0, color: 'rgba(237, 65, 99, 0.28)' },
                  { offset: 0.65, color: 'rgba(237, 65, 99, 0.08)' },
                  { offset: 1, color: 'rgba(237, 65, 99, 0.0)' },
                ]
              : [
                  { offset: 0, color: 'rgba(0, 231, 1, 0.26)' },
                  { offset: 0.55, color: 'rgba(16, 185, 129, 0.10)' },
                  { offset: 1, color: 'rgba(0, 231, 1, 0.0)' },
                ],
            textureSpace: 'global',
          })

          area.moveTo(padLeft, baseline)
          for (const pt of pts) area.lineTo(pt.x, pt.y)
          area.lineTo(tipX, baseline).closePath().fill(areaGrad)

          // Glowing parabolic trajectory line
          const lineGrad = new FillGradient({
            type: 'linear',
            start: { x: padLeft, y: baseline },
            end: { x: tipX, y: tipY },
            colorStops: isCrashed
              ? [
                  { offset: 0, color: '#f43f5e' },
                  { offset: 1, color: '#ed4163' },
                ]
              : [
                  { offset: 0, color: '#00c701' },
                  { offset: 0.65, color: '#00e701' },
                  { offset: 1, color: '#6eff9a' },
                ],
            textureSpace: 'global',
          })

          const glowColor = isCrashed ? 0xed4163 : 0x00e701
          // Outer soft bloom
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ color: glowColor, alpha: 0.14, width: 14, cap: 'round', join: 'round' })

          // Inner halo
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ color: glowColor, alpha: 0.34, width: 7, cap: 'round', join: 'round' })

          // Crisp primary curve
          line.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y)
          line.stroke({ fill: lineGrad, width: 3.5, cap: 'round', join: 'round' })

          // Bright pulsing leading beacon dot at the curve tip (or crimson shatter ring on bust)
          if (!isCrashed) {
            beacon.circle(tipX, tipY, 16 + pulse * 7).fill({ color: 0x00e701, alpha: 0.16 + pulse * 0.08 })
            beacon.circle(tipX, tipY, 8.5 + pulse * 1.5).fill({ color: 0x00e701, alpha: 0.45 })
            beacon.circle(tipX, tipY, 5.5).fill({ color: 0xffffff, alpha: 0.98 })
            beacon.circle(tipX, tipY, 5.5).stroke({ color: 0x00e701, width: 2, alpha: 1 })
            if (isCashout) {
              beacon.circle(tipX, tipY, 24 + pulse * 8).stroke({ color: 0xffce00, width: 2.5, alpha: 0.85 })
            }
          } else {
            const ringR = 10 + Math.min(82, crashTimer * 165)
            const ringAlpha = Math.max(0, 1 - crashTimer * 1.5)
            beacon.circle(tipX, tipY, ringR).stroke({ color: 0xed4163, width: 3, alpha: ringAlpha })
            beacon.circle(tipX, tipY, ringR * 0.55).fill({ color: 0xed4163, alpha: ringAlpha * 0.28 })
            beacon.circle(tipX, tipY, 6).fill({ color: 0xed4163, alpha: 0.95 })
            beacon.circle(tipX, tipY, 3).fill({ color: 0xffe4e6, alpha: 0.95 })
          }
        }

        // Update bust shatter shards
        for (let i = 0; i < shards.length; i += 1) {
          const s = shards[i]
          if (!s.graphic.visible) continue
          s.life += delta
          if (s.life >= s.maxLife || !isCrashed) {
            s.graphic.visible = false
            continue
          }
          s.x += s.vx * delta
          s.y += s.vy * delta
          s.vy += 120 * delta
          const ratio = clamp(s.life / s.maxLife, 0, 1)
          s.graphic.position.set(s.x, s.y)
          s.graphic.alpha = 1 - ratio
          s.graphic.scale.set(1 - ratio * 0.55)
        }
      }

      ticker = tick
      instance.ticker.add(tick)
      observer = new ResizeObserver(() => {
        if (!app || disposed) return
        const next = host.getBoundingClientRect()
        app.renderer.resize(Math.max(280, Math.round(next.width || width)), resolvedHeight)
      })
      observer.observe(host)
    }

    void mount()
    return () => {
      disposed = true
      observer?.disconnect()
      if (app && ticker) app.ticker.remove(ticker)
      app?.destroy(true, { children: true, texture: false })
      app = null
      host.replaceChildren()
    }
  }, [height])

  const isIdle = !running && !crashed && multiplier <= 1.005

  return (
    <div
      ref={wrapperRef}
      className={`relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] ${className ?? ''}`}
      style={{
        width: '100%',
        height,
        minHeight: 280,
        ['--crash-tip-x' as string]: '12%',
        ['--crash-tip-y' as string]: '86%',
        ...style,
      }}
      aria-label="Crash live parabolic multiplier chart"
    >
      <div ref={hostRef} className="h-full w-full" />

      {/* Centered HUGE Stake/Rainbet Tabular Multiplier Readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
        <motion.div
          key={crashed ? 'crashed' : cashoutFlash ? 'collected' : 'live'}
          initial={
            crashed && !reducedMotion
              ? { scale: 1.18, opacity: 0.9 }
              : cashoutFlash && !reducedMotion
                ? { scale: 1.08 }
                : false
          }
          animate={
            crashed && !reducedMotion
              ? { scale: [1.14, 0.96, 1.02, 1], x: [0, -6, 6, -3, 3, 0] }
              : { scale: 1, x: 0 }
          }
          transition={{ duration: 0.32 }}
          className="flex flex-col items-center"
        >
          <span
            className={`text-5xl font-black leading-none tracking-tight tabular-nums sm:text-6xl md:text-7xl ${
              crashed
                ? 'text-[var(--accent-danger)] drop-shadow-[0_0_28px_rgba(237,65,99,0.55)]'
                : cashoutFlash
                  ? 'text-[var(--accent-gold)] drop-shadow-[0_0_28px_rgba(255,206,0,0.48)]'
                  : running
                    ? 'text-white drop-shadow-[0_0_30px_rgba(0,231,1,0.42)]'
                    : 'text-white/95 drop-shadow-[0_4px_20px_rgba(0,0,0,0.45)]'
            }`}
          >
            {multiplier.toFixed(2)}×
          </span>

          {crashed ? (
            <span className="mt-3 rounded-full border border-[var(--accent-danger)]/55 bg-[var(--accent-danger)]/20 px-4 py-1 text-xs font-black uppercase tracking-[0.18em] text-[#ff9bb0] shadow-[0_0_24px_rgba(237,65,99,0.3)] backdrop-blur-sm">
              CRASHED @ {multiplier.toFixed(2)}×
            </span>
          ) : cashoutFlash ? (
            <span className="mt-3 rounded-full border border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/20 px-4 py-1 text-xs font-black uppercase tracking-[0.18em] text-[var(--accent-primary)] backdrop-blur-sm">
              COLLECTED @ {multiplier.toFixed(2)}×
            </span>
          ) : isIdle ? (
            <span className="mt-2.5 rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/85 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--text-secondary)]">
              Ready · Place Practice Stake
            </span>
          ) : (
            <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-primary)]/30 bg-[var(--bg-panel)]/75 px-3 py-0.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--accent-primary)]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-primary)]" />
              Climbing
            </span>
          )}
        </motion.div>
      </div>

      {/* Live Animated Player Collect Badges Popping Off The Curve Tip */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <AnimatePresence>
          {popBadges.map((badge) => (
            <motion.div
              key={badge.id}
              initial={{ opacity: 0, y: 6, scale: 0.78 }}
              animate={{ opacity: 1, y: -26, scale: 1 }}
              exit={{ opacity: 0, y: -56, scale: 0.9 }}
              transition={{ duration: reducedMotion ? 0.12 : 0.75, ease: 'easeOut' }}
              style={{
                left: 'var(--crash-tip-x)',
                top: 'var(--crash-tip-y)',
              }}
              className={`absolute -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-extrabold shadow-lg backdrop-blur-sm tabular-nums ${
                badge.isPlayer
                  ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/25 text-[var(--accent-gold)] shadow-[0_0_18px_rgba(255,206,0,0.4)]'
                  : 'border-[var(--accent-primary)]/45 bg-[var(--bg-panel)]/90 text-[var(--accent-primary)]'
              }`}
            >
              {badge.name} · {badge.multiplier.toFixed(2)}×
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}
