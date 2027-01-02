import { useEffect, useImperativeHandle, useRef, forwardRef, type CSSProperties, type ReactNode } from 'react'
import { nextInt } from '../../core/rng'
import { playSound } from '../../core/audio'

export interface PrizeWheelSegment {
  label: string
  color?: number | string
  value?: number | string
}

export interface PixiPrizeWheelHandle {
  spin: (segmentIndex?: number) => void
  reset: () => void
}

export interface PixiPrizeWheelProps {
  segments: readonly PrizeWheelSegment[]
  selectedIndex?: number
  spinning?: boolean
  turbo?: boolean
  centerLabel?: string
  onComplete?: (segment: PrizeWheelSegment, index: number) => void
  onSpinStart?: () => void
  size?: number | string
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const PALETTE = [0x475569, 0x00e701, 0x1475e1, 0xffce00, 0xa855f7, 0xf97316, 0xed4163]
const TAU = Math.PI * 2
const LED_COUNT = 24
const SPARK_COUNT = 28

interface RGB {
  r: number
  g: number
  b: number
}

function asColorNumber(color: PrizeWheelSegment['color'], fallback: number): number {
  if (typeof color === 'number' && Number.isFinite(color)) return color
  if (typeof color === 'string') {
    const normalized = color.trim().replace('#', '')
    const value = Number.parseInt(normalized, 16)
    if (Number.isFinite(value)) return value
  }
  return fallback
}

function numToRgb(hex: number): RGB {
  return {
    r: (hex >> 16) & 255,
    g: (hex >> 8) & 255,
    b: hex & 255,
  }
}

function rgba(c: RGB, alpha = 1): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  }
}

const WHITE_RGB: RGB = { r: 255, g: 255, b: 255 }
const DEEP_RGB: RGB = { r: 7, g: 14, b: 24 }
const GOLD_RGB: RGB = { r: 253, g: 224, b: 71 }

interface SpinState {
  start: number
  duration: number
  from: number
  to: number
  index: number
}

interface WheelEngineState {
  rotation: number
  settled: boolean
  flapperAngle: number
  flapperVel: number
  lastPinIndex: number
  hubText: string
  hubTextColor: string
  landedIndex: number | null
  settleTime: number
  ledClock: number
}

export const PixiPrizeWheel = forwardRef<PixiPrizeWheelHandle, PixiPrizeWheelProps>(function PixiPrizeWheel(
  {
    segments,
    selectedIndex,
    spinning = false,
    turbo = false,
    centerLabel,
    onComplete,
    onSpinStart,
    size = 390,
    className,
    style,
    children,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const spinRef = useRef<SpinState | null>(null)
  const segmentsRef = useRef<readonly PrizeWheelSegment[]>(segments)
  const completeRef = useRef(onComplete)
  const startRef = useRef(onSpinStart)
  const turboRef = useRef(turbo)
  const centerLabelRef = useRef(centerLabel)
  const sideRef = useRef<number>(typeof size === 'number' ? Math.max(220, size) : 360)
  const wasSpinningPropRef = useRef<boolean>(false)

  segmentsRef.current = segments
  completeRef.current = onComplete
  startRef.current = onSpinStart
  turboRef.current = turbo
  centerLabelRef.current = centerLabel

  const stateRef = useRef<WheelEngineState>({
    rotation: 0,
    settled: false,
    flapperAngle: 0,
    flapperVel: 0,
    lastPinIndex: 0,
    hubText: centerLabel ?? '0.00×',
    hubTextColor: '#fef08a',
    landedIndex: null,
    settleTime: -1,
    ledClock: 0,
  })

  const beginSpin = (requested?: number) => {
    const activeSegments = segmentsRef.current
    if (activeSegments.length === 0) return
    const st = stateRef.current
    const index = Math.min(
      activeSegments.length - 1,
      Math.max(0, requested ?? selectedIndex ?? nextInt('prize-wheel:target', activeSegments.length)),
    )
    const slice = TAU / activeSegments.length
    const target = -(index + 0.5) * slice
    const current = st.rotation
    const delta = (turboRef.current ? 3 : 6) * TAU + (((target - current) % TAU) + TAU) % TAU
    st.settled = false
    st.landedIndex = null
    st.settleTime = -1
    st.hubText = '...'
    st.hubTextColor = '#cbd5e1'
    st.lastPinIndex = Math.floor((current / TAU) * activeSegments.length)
    spinRef.current = {
      start: performance.now(),
      duration: turboRef.current ? 680 : 3200,
      from: current,
      to: current + delta,
      index,
    }
    startRef.current?.()
  }

  useImperativeHandle(
    ref,
    () => ({
      spin: beginSpin,
      reset: () => {
        spinRef.current = null
        const st = stateRef.current
        st.rotation = 0
        st.settled = false
        st.flapperAngle = 0
        st.flapperVel = 0
        st.lastPinIndex = 0
        st.landedIndex = null
        st.settleTime = -1
        st.hubText = centerLabelRef.current ?? '0.00×'
        st.hubTextColor = '#fef08a'
      },
    }),
    [segments, selectedIndex],
  )

  // Reset landing highlight cleanly when wheel configuration changes while idle
  useEffect(() => {
    if (!spinRef.current) {
      const st = stateRef.current
      st.landedIndex = null
      st.settleTime = -1
      st.lastPinIndex = Math.floor((st.rotation / TAU) * Math.max(1, segments.length))
    }
  }, [segments])

  useEffect(() => {
    if (centerLabel !== undefined && !spinRef.current) {
      stateRef.current.hubText = centerLabel
    }
  }, [centerLabel])

  useEffect(() => {
    if (spinning && !wasSpinningPropRef.current && !spinRef.current) {
      beginSpin(selectedIndex)
    }
    wasSpinningPropRef.current = spinning
  }, [spinning, selectedIndex])

  useEffect(() => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return

    let disposed = false
    let rafId = 0
    let lastNow = performance.now()
    const fallbackSize = typeof size === 'number' ? Math.max(220, size) : 360

    const syncCanvasMetrics = () => {
      const rect = host.getBoundingClientRect()
      const rawW = rect.width > 0 ? rect.width : fallbackSize
      const rawH = rect.height > 0 ? rect.height : rawW
      const side = Math.max(220, Math.floor(Math.min(rawW, rawH)))
      sideRef.current = side
      const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
      const targetPx = Math.round(side * dpr)
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx
        canvas.height = targetPx
      }
      canvas.style.width = `${side}px`
      canvas.style.height = `${side}px`
    }

    syncCanvasMetrics()

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncCanvasMetrics)
      observer.observe(host)
    }

    const drawFrame = (now: number) => {
      if (disposed) return
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000))
      lastNow = now

      const st = stateRef.current
      const activeSegments = segmentsRef.current
      const segCount = Math.max(1, activeSegments.length)
      const spin = spinRef.current

      // Physics & rotation step
      if (spin) {
        const progress = Math.min(1, (now - spin.start) / spin.duration)
        const eased = 1 - Math.pow(1 - progress, 3.6)
        const rotation = spin.from + (spin.to - spin.from) * eased
        st.rotation = rotation
        st.ledClock += dt * (11 - progress * 5)

        const pinIdx = Math.floor((rotation / TAU) * segCount)
        if (pinIdx !== st.lastPinIndex) {
          st.lastPinIndex = pinIdx
          const speedFactor = Math.max(0.28, 1 - progress * 0.65)
          st.flapperVel = -11.5 * speedFactor
          playSound('tick')
        }

        const stiffness = 190
        const damping = 14
        const accel = -stiffness * st.flapperAngle - damping * st.flapperVel
        st.flapperVel += accel * dt
        st.flapperAngle = Math.max(-0.56, Math.min(0.24, st.flapperAngle + st.flapperVel * dt))

        if (progress >= 1) {
          const landedSegment = activeSegments[spin.index]
          const landedIndex = spin.index
          spinRef.current = null
          st.settled = true
          st.landedIndex = landedIndex
          st.settleTime = now
          st.flapperAngle = 0
          st.flapperVel = 0
          const mult = Number(landedSegment?.value ?? 0)
          st.hubText = `${mult.toFixed(2)}×`
          st.hubTextColor = mult > 0 ? '#4ade80' : '#fb7185'
          completeRef.current?.(landedSegment, landedIndex)
        }
      } else {
        st.flapperAngle *= Math.pow(0.06, dt)
        if (Math.abs(st.flapperAngle) < 0.001) st.flapperAngle = 0
        st.ledClock += dt * (st.landedIndex !== null && now - st.settleTime < 2200 ? 7.5 : 2.6)
        if (!st.settled) {
          st.rotation += dt * 0.022
        }
      }

      // Render mathematically dead-centered 24K Macau Gold Broadcast Wheel
      const ctx = canvas.getContext('2d')
      if (ctx) {
        const dpr = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1))
        const side = sideRef.current
        const targetPx = Math.round(side * dpr)
        if (canvas.width !== targetPx || canvas.height !== targetPx) {
          canvas.width = targetPx
          canvas.height = targetPx
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, side, side)

        const cx = side / 2
        const cy = side / 2
        const outerR = side * 0.488
        const bezelInnerR = side * 0.422
        const wheelR = side * 0.408
        const bandInnerR = wheelR * 0.815
        const hubR = wheelR * 0.345
        const slice = TAU / segCount

        const settleAge = st.settleTime > 0 ? (now - st.settleTime) / 1000 : 99
        const settleFlash = st.landedIndex !== null && settleAge < 1.8 ? Math.max(0, 1 - settleAge / 1.8) : 0
        const landedSeg = st.landedIndex !== null ? activeSegments[st.landedIndex] : null
        const landedWon = Number(landedSeg?.value ?? 0) > 0

        // 1. Deep studio radial spotlight vignette
        const bgGrad = ctx.createRadialGradient(cx, cy, wheelR * 0.12, cx, cy, outerR)
        bgGrad.addColorStop(0, '#142636')
        bgGrad.addColorStop(0.75, '#0b1521')
        bgGrad.addColorStop(1, '#050a12')
        ctx.beginPath()
        ctx.arc(cx, cy, outerR, 0, TAU)
        ctx.fillStyle = bgGrad
        ctx.fill()

        // 2. Brushed 24K Gold Bevel Outer Housing
        const goldBevel = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR)
        goldBevel.addColorStop(0, '#fef9c3')
        goldBevel.addColorStop(0.18, '#f59e0b')
        goldBevel.addColorStop(0.38, '#fde68a')
        goldBevel.addColorStop(0.56, '#92400e')
        goldBevel.addColorStop(0.76, '#fbbf24')
        goldBevel.addColorStop(0.92, '#78350f')
        goldBevel.addColorStop(1, '#fef08a')

        ctx.beginPath()
        ctx.arc(cx, cy, outerR, 0, TAU)
        ctx.arc(cx, cy, bezelInnerR, 0, TAU, true)
        ctx.fillStyle = goldBevel
        ctx.fill()

        // Outer metallic rim highlight & recessed inner bevel channel
        ctx.beginPath()
        ctx.arc(cx, cy, outerR - 1, 0, TAU)
        ctx.lineWidth = 1.6
        ctx.strokeStyle = 'rgba(254, 249, 195, 0.78)'
        ctx.stroke()

        ctx.beginPath()
        ctx.arc(cx, cy, bezelInnerR + 2.5, 0, TAU)
        ctx.lineWidth = 3.2
        ctx.strokeStyle = 'rgba(45, 22, 4, 0.85)'
        ctx.stroke()

        ctx.beginPath()
        ctx.arc(cx, cy, bezelInnerR, 0, TAU)
        ctx.lineWidth = 1.5
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.65)'
        ctx.stroke()

        // Dark recessed gap shadow around spinning wheel
        ctx.beginPath()
        ctx.arc(cx, cy, bezelInnerR - 1, 0, TAU)
        ctx.fillStyle = '#060c14'
        ctx.fill()

        // 3. 24 Chasing Luminous Studio LED Bulbs
        const ledOrbit = (outerR + bezelInnerR) * 0.5
        const ledRadius = Math.max(2.2, side * 0.0105)
        const chaseIdx = Math.floor(st.ledClock)
        for (let i = 0; i < LED_COUNT; i += 1) {
          const angle = (i / LED_COUNT) * TAU - Math.PI / 2
          const lx = cx + Math.cos(angle) * ledOrbit
          const ly = cy + Math.sin(angle) * ledOrbit

          const wave = Math.sin(st.ledClock * 1.4 - i * 0.55)
          const isChaseLit = (i + chaseIdx) % 3 === 0 || wave > 0.55
          const isWinBurst = settleFlash > 0 && landedWon

          // Socket recess
          ctx.beginPath()
          ctx.arc(lx, ly, ledRadius * 1.32, 0, TAU)
          ctx.fillStyle = 'rgba(28, 15, 4, 0.9)'
          ctx.fill()

          if (isChaseLit || isWinBurst) {
            const glowR = ledRadius * (isWinBurst ? 2.9 : 2.35)
            const glow = ctx.createRadialGradient(lx, ly, ledRadius * 0.2, lx, ly, glowR)
            glow.addColorStop(0, isWinBurst ? 'rgba(254, 249, 195, 0.95)' : 'rgba(253, 224, 71, 0.85)')
            glow.addColorStop(0.5, isWinBurst ? 'rgba(74, 222, 128, 0.45)' : 'rgba(245, 158, 11, 0.35)')
            glow.addColorStop(1, 'rgba(245, 158, 11, 0)')
            ctx.beginPath()
            ctx.arc(lx, ly, glowR, 0, TAU)
            ctx.fillStyle = glow
            ctx.fill()
          }

          ctx.beginPath()
          ctx.arc(lx, ly, ledRadius, 0, TAU)
          ctx.fillStyle =
            isWinBurst && i % 2 === 0
              ? '#ecfccb'
              : isChaseLit
                ? '#fef9c3'
                : 'rgba(180, 130, 50, 0.48)'
          ctx.fill()
        }

        // 4. Spinning Wheel Disc + Jewel-Faceted Beveled Segments
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(st.rotation)

        // Base disc backing
        ctx.beginPath()
        ctx.arc(0, 0, wheelR, 0, TAU)
        ctx.fillStyle = '#0d1924'
        ctx.fill()

        const showAllLabels = segCount <= 30
        const fontSize =
          segCount <= 12
            ? Math.max(11, Math.round(wheelR * 0.095))
            : segCount <= 20
              ? Math.max(9.5, Math.round(wheelR * 0.078))
              : segCount <= 30
                ? Math.max(8, Math.round(wheelR * 0.064))
                : Math.max(7.5, Math.round(wheelR * 0.056))

        for (let i = 0; i < segCount; i += 1) {
          const segment = activeSegments[i]
          const start = i * slice - Math.PI / 2
          const end = start + slice
          const mid = start + slice / 2
          const segHex = asColorNumber(segment.color, PALETTE[i % PALETTE.length])
          const segRgb = numToRgb(segHex)
          const multVal = Number(segment.value ?? 0)
          const isLandedWedge = st.landedIndex === i && st.settled

          // Inner jewel-faceted wedge (hubR -> bandInnerR)
          ctx.beginPath()
          ctx.moveTo(Math.cos(start) * hubR, Math.sin(start) * hubR)
          ctx.arc(0, 0, bandInnerR, start, end)
          ctx.arc(0, 0, hubR, end, start, true)
          ctx.closePath()

          const innerTint =
            multVal > 0
              ? mixRgb(DEEP_RGB, segRgb, 0.24)
              : i % 2 === 0
                ? { r: 22, g: 38, b: 54 }
                : { r: 17, g: 30, b: 44 }
          const innerGrad = ctx.createRadialGradient(0, 0, hubR, 0, 0, bandInnerR)
          innerGrad.addColorStop(0, rgba(mixRgb(innerTint, DEEP_RGB, 0.45), 1))
          innerGrad.addColorStop(0.68, rgba(innerTint, 1))
          innerGrad.addColorStop(1, rgba(mixRgb(innerTint, WHITE_RGB, 0.08), 1))
          ctx.fillStyle = innerGrad
          ctx.fill()

          // Subtle diagonal facet highlight on first half of wedge
          ctx.beginPath()
          ctx.moveTo(Math.cos(start) * hubR, Math.sin(start) * hubR)
          ctx.arc(0, 0, bandInnerR, start, mid)
          ctx.arc(0, 0, hubR, mid, start, true)
          ctx.closePath()
          ctx.fillStyle = 'rgba(255, 255, 255, 0.045)'
          ctx.fill()

          // Outer vibrant jewel color band (bandInnerR -> wheelR)
          ctx.beginPath()
          ctx.arc(0, 0, wheelR, start, end)
          ctx.arc(0, 0, bandInnerR, end, start, true)
          ctx.closePath()

          const bandGrad = ctx.createRadialGradient(0, 0, bandInnerR, 0, 0, wheelR)
          bandGrad.addColorStop(0, rgba(mixRgb(segRgb, DEEP_RGB, 0.28), 1))
          bandGrad.addColorStop(0.55, rgba(segRgb, 1))
          bandGrad.addColorStop(1, rgba(mixRgb(segRgb, WHITE_RGB, 0.34), 1))
          ctx.fillStyle = bandGrad
          ctx.fill()

          // Glowing landing wedge highlight flash
          if (isLandedWedge) {
            const pulse = 0.24 + 0.22 * Math.sin(now * 0.01) + settleFlash * 0.36
            ctx.beginPath()
            ctx.arc(0, 0, wheelR, start, end)
            ctx.arc(0, 0, hubR, end, start, true)
            ctx.closePath()
            ctx.fillStyle = rgba(multVal > 0 ? mixRgb(segRgb, GOLD_RGB, 0.45) : WHITE_RGB, Math.min(0.62, pulse))
            ctx.fill()

            ctx.lineWidth = 2.2
            ctx.strokeStyle = multVal > 0 ? '#fef08a' : '#fda4af'
            ctx.stroke()
          }

          // Crisp radial metallic gold/slate divider
          ctx.beginPath()
          ctx.moveTo(Math.cos(start) * hubR, Math.sin(start) * hubR)
          ctx.lineTo(Math.cos(start) * wheelR, Math.sin(start) * wheelR)
          ctx.lineWidth = segCount >= 40 ? 0.85 : 1.15
          ctx.strokeStyle = 'rgba(254, 243, 199, 0.22)'
          ctx.stroke()

          // Clear rotated multiplier labels
          if (showAllLabels || multVal > 0) {
            ctx.save()
            const labelR = (hubR + bandInnerR) * 0.54
            ctx.translate(Math.cos(mid) * labelR, Math.sin(mid) * labelR)
            ctx.rotate(mid + Math.PI / 2)
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.font = `900 ${fontSize}px Inter, system-ui, sans-serif`
            ctx.fillStyle = 'rgba(2, 6, 16, 0.72)'
            ctx.fillText(segment.label, 0, 1)
            ctx.fillStyle = isLandedWedge ? '#fef9c3' : multVal > 0 ? '#f8fafc' : '#8598b0'
            ctx.fillText(segment.label, 0, 0)
            ctx.restore()
          }
        }

        // Gold inner band trim ring separating inner facet from jewel outer band
        ctx.beginPath()
        ctx.arc(0, 0, bandInnerR, 0, TAU)
        ctx.lineWidth = 1.4
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.36)'
        ctx.stroke()

        // Outer metallic rim ring of wheel disc
        ctx.beginPath()
        ctx.arc(0, 0, wheelR, 0, TAU)
        ctx.lineWidth = 2
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.55)'
        ctx.stroke()

        // 5. Polished Metallic Rim Pins
        const pinOrbit = wheelR - 1.5
        const pinR = segCount >= 40 ? Math.max(1.7, side * 0.0052) : Math.max(2.3, side * 0.0072)
        for (let i = 0; i < segCount; i += 1) {
          const pinAngle = i * slice - Math.PI / 2
          const px = Math.cos(pinAngle) * pinOrbit
          const py = Math.sin(pinAngle) * pinOrbit

          ctx.beginPath()
          ctx.arc(px + 0.8, py + 1.0, pinR, 0, TAU)
          ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
          ctx.fill()

          const pinGrad = ctx.createRadialGradient(px - pinR * 0.35, py - pinR * 0.35, 0.2, px, py, pinR)
          pinGrad.addColorStop(0, '#ffffff')
          pinGrad.addColorStop(0.55, '#fde68a')
          pinGrad.addColorStop(1, '#92400e')
          ctx.beginPath()
          ctx.arc(px, py, pinR, 0, TAU)
          ctx.fillStyle = pinGrad
          ctx.fill()
        }

        ctx.restore()

        // 6. Stationary Studio Metallic Radial Glare Sheen (does not rotate with wheel)
        const glare = ctx.createLinearGradient(cx - wheelR * 0.85, cy - wheelR, cx + wheelR * 0.75, cy + wheelR * 0.85)
        glare.addColorStop(0, 'rgba(255, 255, 255, 0.14)')
        glare.addColorStop(0.32, 'rgba(255, 255, 255, 0.02)')
        glare.addColorStop(0.65, 'rgba(0, 0, 0, 0)')
        glare.addColorStop(1, 'rgba(0, 0, 0, 0.26)')
        ctx.beginPath()
        ctx.arc(cx, cy, wheelR, 0, TAU)
        ctx.fillStyle = glare
        ctx.fill()

        // 7. Deterministic Spark Burst on Settle (ZERO Math.random!)
        if (st.landedIndex !== null && settleAge >= 0 && settleAge < 1.15) {
          const progress = settleAge / 1.15
          const fade = Math.pow(1 - progress, 1.5)
          const seed = (st.landedIndex + 1) * 1.6180339
          const originX = cx
          const originY = cy - wheelR * 0.88
          const burstColor = landedWon
            ? numToRgb(asColorNumber(landedSeg?.color, 0xfbbf24))
            : { r: 251, g: 113, b: 133 }

          for (let i = 0; i < SPARK_COUNT; i += 1) {
            const frac = i / SPARK_COUNT
            const spread = Math.PI * 0.12 + frac * Math.PI * 0.76 + Math.sin(seed + i * 2.3) * 0.12
            const speed = (0.38 + 0.62 * Math.abs(Math.sin(seed * 3.1 + i * 1.7))) * side * 0.28
            const dist = speed * Math.pow(progress, 0.65)
            const sx = originX + Math.cos(spread) * dist * (i % 2 === 0 ? 1 : -1)
            const sy = originY + Math.sin(spread) * dist * 0.72 + progress * progress * side * 0.05
            const sr = Math.max(1.2, (1 - progress * 0.6) * (i % 3 === 0 ? 3.2 : 2.1))

            ctx.beginPath()
            ctx.arc(sx, sy, sr, 0, TAU)
            ctx.fillStyle = rgba(i % 2 === 0 ? GOLD_RGB : mixRgb(burstColor, WHITE_RGB, 0.35), fade)
            ctx.fill()
          }
        }

        // 8. Sleek Recessed Dark-Gold Center Hub
        // Outer drop shadow
        ctx.beginPath()
        ctx.arc(cx, cy + 2, hubR + 3, 0, TAU)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.62)'
        ctx.fill()

        // Brushed 24K gold hub bezel
        const hubBevel = ctx.createLinearGradient(cx - hubR, cy - hubR, cx + hubR, cy + hubR)
        hubBevel.addColorStop(0, '#fef9c3')
        hubBevel.addColorStop(0.28, '#f59e0b')
        hubBevel.addColorStop(0.55, '#78350f')
        hubBevel.addColorStop(0.82, '#fde047')
        hubBevel.addColorStop(1, '#92400e')
        ctx.beginPath()
        ctx.arc(cx, cy, hubR, 0, TAU)
        ctx.fillStyle = hubBevel
        ctx.fill()

        // Recessed dark-obsidian core face
        const coreR = hubR * 0.84
        const coreGrad = ctx.createRadialGradient(cx, cy - coreR * 0.35, coreR * 0.08, cx, cy, coreR)
        coreGrad.addColorStop(0, '#1e2c3b')
        coreGrad.addColorStop(0.55, '#0d1722')
        coreGrad.addColorStop(1, '#050a11')
        ctx.beginPath()
        ctx.arc(cx, cy, coreR, 0, TAU)
        ctx.fillStyle = coreGrad
        ctx.fill()

        // Subtle inner gold hairline
        ctx.beginPath()
        ctx.arc(cx, cy, coreR * 0.88, 0, TAU)
        ctx.lineWidth = 1.1
        ctx.strokeStyle = settleFlash > 0 && landedWon ? 'rgba(74, 222, 128, 0.78)' : 'rgba(253, 224, 71, 0.4)'
        ctx.stroke()

        // Live Multiplier Readout inside Hub
        const hubFontSize = Math.max(15, Math.round(hubR * 0.46))
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = `900 ${hubFontSize}px Inter, system-ui, sans-serif`
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)'
        ctx.fillText(st.hubText, cx, cy + 1.5)
        ctx.fillStyle = st.hubTextColor
        ctx.fillText(st.hubText, cx, cy)

        // 9. Physically Spring-Damper Flexing Ruby-Gold Top Clapper
        const clapperPivotY = cy - (outerR + bezelInnerR) * 0.5 + 1
        const clapperLen = Math.max(24, side * 0.088)
        const clapperHalfW = Math.max(9, side * 0.031)

        ctx.save()
        ctx.translate(cx, clapperPivotY)
        ctx.rotate(st.flapperAngle)

        // Clapper drop shadow
        ctx.beginPath()
        ctx.moveTo(-clapperHalfW, -5)
        ctx.lineTo(clapperHalfW, -5)
        ctx.lineTo(clapperHalfW * 0.42, clapperLen * 0.78)
        ctx.lineTo(0, clapperLen)
        ctx.lineTo(-clapperHalfW * 0.42, clapperLen * 0.78)
        ctx.closePath()
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
        ctx.save()
        ctx.translate(1.5, 2.5)
        ctx.fill()
        ctx.restore()

        // Sculpted Ruby-Gold Clapper Body
        const clapperGrad = ctx.createLinearGradient(0, -6, 0, clapperLen)
        clapperGrad.addColorStop(0, '#fef08a')
        clapperGrad.addColorStop(0.28, '#f43f5e')
        clapperGrad.addColorStop(0.75, '#be123c')
        clapperGrad.addColorStop(1, '#fbbf24')
        ctx.beginPath()
        ctx.moveTo(-clapperHalfW, -5)
        ctx.lineTo(clapperHalfW, -5)
        ctx.lineTo(clapperHalfW * 0.42, clapperLen * 0.78)
        ctx.lineTo(0, clapperLen)
        ctx.lineTo(-clapperHalfW * 0.42, clapperLen * 0.78)
        ctx.closePath()
        ctx.fillStyle = clapperGrad
        ctx.fill()
        ctx.lineWidth = 1.8
        ctx.strokeStyle = '#fef9c3'
        ctx.stroke()

        // Center ridge highlight
        ctx.beginPath()
        ctx.moveTo(0, 1)
        ctx.lineTo(0, clapperLen - 4)
        ctx.lineWidth = 1.2
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
        ctx.stroke()

        // 24K Gold Pivot Rivet Cap
        const pivotR = Math.max(4.5, side * 0.0155)
        const pivotGrad = ctx.createRadialGradient(-1.2, -1.2, 0.4, 0, 0, pivotR)
        pivotGrad.addColorStop(0, '#ffffff')
        pivotGrad.addColorStop(0.45, '#fde047')
        pivotGrad.addColorStop(1, '#92400e')
        ctx.beginPath()
        ctx.arc(0, 0, pivotR, 0, TAU)
        ctx.fillStyle = pivotGrad
        ctx.fill()
        ctx.lineWidth = 1.2
        ctx.strokeStyle = '#451a03'
        ctx.stroke()

        ctx.restore()
      }

      rafId = window.requestAnimationFrame(drawFrame)
    }

    rafId = window.requestAnimationFrame(drawFrame)

    return () => {
      disposed = true
      observer?.disconnect()
      observer = null
      if (rafId) window.cancelAnimationFrame(rafId)
      spinRef.current = null
    }
  }, [size])

  const containerStyle: CSSProperties = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: typeof size === 'number' ? size : size,
    aspectRatio: '1 / 1',
    margin: '0 auto',
    minWidth: 220,
    minHeight: 220,
    overflow: 'hidden',
    borderRadius: '50%',
    background: 'radial-gradient(circle, #152531 0%, #09121a 100%)',
    ...style,
  }

  return (
    <div ref={hostRef} className={className} style={containerStyle} aria-label="GamPo prize wheel">
      <canvas
        ref={canvasRef}
        style={{
          display: 'block',
          margin: '0 auto',
          userSelect: 'none',
          pointerEvents: 'none',
        }}
      />
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>{children}</div>
    </div>
  )
})

PixiPrizeWheel.displayName = 'PixiPrizeWheel'
