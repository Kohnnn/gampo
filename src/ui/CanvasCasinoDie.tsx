import { useEffect, useRef } from 'react'

export type CasinoDieVariant =
  | 'ruby'
  | 'sapphire'
  | 'ivory'
  | 'emerald'
  | 'gold'
  | 'obsidian'

export interface CanvasCasinoDieProps {
  value: number
  rolling?: boolean
  variant?: CasinoDieVariant
  size?: number
  accentHex?: string
  active?: boolean
  reducedMotion?: boolean
  className?: string
  ariaLabel?: string
  /** When true (e.g. unrevealed shaking die), draws a glowing recessed '?' crest instead of pips. */
  mystery?: boolean
}

interface VariantPalette {
  faceTop: string
  faceMid: string
  faceDeep: string
  bevelSide: string
  bevelBottom: string
  coreGlow: string
  rimStroke: string
  rimInner: string
  ambientHex: string
  pipFill: string
  pipRed14?: boolean
  pipShadow: string
  pipSpec: string
  mysteryColor: string
}

const VARIANT_PALETTES: Record<CasinoDieVariant, VariantPalette> = {
  ruby: {
    faceTop: '#ff6482',
    faceMid: '#dc1e3f',
    faceDeep: '#6c081b',
    bevelSide: '#4a0513',
    bevelBottom: '#2d020a',
    coreGlow: 'rgba(255, 130, 155, 0.36)',
    rimStroke: '#fda4af',
    rimInner: 'rgba(255, 228, 230, 0.38)',
    ambientHex: '#f43f5e',
    pipFill: '#fffaf5',
    pipShadow: 'rgba(55, 4, 14, 0.62)',
    pipSpec: 'rgba(255, 255, 255, 0.92)',
    mysteryColor: '#fef08a',
  },
  sapphire: {
    faceTop: '#56b4ff',
    faceMid: '#1d4ed8',
    faceDeep: '#101b52',
    bevelSide: '#0a123a',
    bevelBottom: '#050821',
    coreGlow: 'rgba(96, 195, 255, 0.36)',
    rimStroke: '#93c5fd',
    rimInner: 'rgba(224, 242, 254, 0.36)',
    ambientHex: '#38bdf8',
    pipFill: '#f8fafc',
    pipShadow: 'rgba(8, 16, 48, 0.65)',
    pipSpec: 'rgba(255, 255, 255, 0.92)',
    mysteryColor: '#e0f2fe',
  },
  ivory: {
    faceTop: '#ffffff',
    faceMid: '#f1f5f9',
    faceDeep: '#cbd5e1',
    bevelSide: '#94a3b8',
    bevelBottom: '#64748b',
    coreGlow: 'rgba(255, 255, 255, 0.55)',
    rimStroke: '#ffffff',
    rimInner: 'rgba(255, 255, 255, 0.72)',
    ambientHex: '#f8fafc',
    pipFill: '#0f172a',
    pipRed14: true,
    pipShadow: 'rgba(15, 23, 42, 0.32)',
    pipSpec: 'rgba(255, 255, 255, 0.65)',
    mysteryColor: '#1e293b',
  },
  emerald: {
    faceTop: '#4ade80',
    faceMid: '#059669',
    faceDeep: '#043b2c',
    bevelSide: '#022c22',
    bevelBottom: '#011c15',
    coreGlow: 'rgba(110, 231, 183, 0.34)',
    rimStroke: '#86efac',
    rimInner: 'rgba(209, 250, 229, 0.35)',
    ambientHex: '#10b981',
    pipFill: '#fef9c3',
    pipShadow: 'rgba(2, 34, 25, 0.62)',
    pipSpec: 'rgba(255, 255, 255, 0.9)',
    mysteryColor: '#fef08a',
  },
  gold: {
    faceTop: '#fef08a',
    faceMid: '#d97706',
    faceDeep: '#78350f',
    bevelSide: '#572308',
    bevelBottom: '#331203',
    coreGlow: 'rgba(254, 240, 138, 0.42)',
    rimStroke: '#fef9c3',
    rimInner: 'rgba(254, 249, 195, 0.48)',
    ambientHex: '#facc15',
    pipFill: '#1c1205',
    pipShadow: 'rgba(254, 240, 138, 0.34)',
    pipSpec: 'rgba(255, 255, 255, 0.6)',
    mysteryColor: '#1c1205',
  },
  obsidian: {
    faceTop: '#263347',
    faceMid: '#121a26',
    faceDeep: '#070b11',
    bevelSide: '#04070c',
    bevelBottom: '#020408',
    coreGlow: 'rgba(148, 163, 184, 0.16)',
    rimStroke: '#64748b',
    rimInner: 'rgba(226, 232, 240, 0.18)',
    ambientHex: '#38bdf8',
    pipFill: '#cbd5e1',
    pipShadow: 'rgba(0, 0, 0, 0.78)',
    pipSpec: 'rgba(255, 255, 255, 0.85)',
    mysteryColor: '#e2e8f0',
  },
}

// Normalized pip coordinates in [-1, 1] face space
const PIP_LAYOUTS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[0, 0]],
  2: [
    [-0.5, -0.5],
    [0.5, 0.5],
  ],
  3: [
    [-0.52, -0.52],
    [0, 0],
    [0.52, 0.52],
  ],
  4: [
    [-0.5, -0.5],
    [0.5, -0.5],
    [-0.5, 0.5],
    [0.5, 0.5],
  ],
  5: [
    [-0.52, -0.52],
    [0.52, -0.52],
    [0, 0],
    [-0.52, 0.52],
    [0.52, 0.52],
  ],
  6: [
    [-0.5, -0.58],
    [0.5, -0.58],
    [-0.5, 0],
    [0.5, 0],
    [-0.5, 0.58],
    [0.5, 0.58],
  ],
}

function parseHexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '')
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b]
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16)
    const g = parseInt(clean.slice(2, 4), 16)
    const b = parseInt(clean.slice(4, 6), 16)
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b]
  }
  return [244, 63, 94]
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = parseHexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w * 0.5, h * 0.5)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

function drawSparkleStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
  color: string,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.beginPath()
  const inner = radius * 0.28
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4
    const r = i % 2 === 0 ? radius : inner
    const px = Math.cos(a) * r
    const py = Math.sin(a) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

export function CanvasCasinoDie({
  value,
  rolling = false,
  variant = 'ruby',
  size,
  accentHex,
  active = false,
  reducedMotion = false,
  className = '',
  ariaLabel,
  mystery = false,
}: CanvasCasinoDieProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const settleStartRef = useRef<number>(-1)
  const prevRollingRef = useRef<boolean>(rolling)
  const prevValueRef = useRef<number>(value)
  const prevMysteryRef = useRef<boolean>(mystery)
  const seedPhaseRef = useRef<number>((Math.abs(Math.round(value)) * 1.6180339 + 0.37) % (Math.PI * 2))

  const safeValue = Math.min(6, Math.max(1, Math.round(Number.isFinite(value) ? value : 1)))

  useEffect(() => {
    const now = performance.now()
    const justSettled = prevRollingRef.current && !rolling
    const justRevealed = prevMysteryRef.current && !mystery
    const valueChangedWhileSettled = !rolling && !mystery && prevValueRef.current !== safeValue

    if ((justSettled || justRevealed || valueChangedWhileSettled) && !reducedMotion) {
      settleStartRef.current = now
    }
    prevRollingRef.current = rolling
    prevValueRef.current = safeValue
    prevMysteryRef.current = mystery
  }, [rolling, safeValue, mystery, reducedMotion])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId: number | null = null
    let cssW = size ?? 64
    let cssH = size ?? 64

    const palette = VARIANT_PALETTES[variant] ?? VARIANT_PALETTES.ruby
    const effectiveAccent = accentHex ?? palette.ambientHex
    const isObsidian = variant === 'obsidian'

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect()
      const nextW = rect.width > 4 ? rect.width : (size ?? 64)
      const nextH = rect.height > 4 ? rect.height : (size ?? 64)
      cssW = nextW
      cssH = nextH
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const backingW = Math.max(1, Math.round(nextW * dpr))
      const backingH = Math.max(1, Math.round(nextH * dpr))
      if (canvas.width !== backingW || canvas.height !== backingH) {
        canvas.width = backingW
        canvas.height = backingH
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const drawFrame = (now: number) => {
      const w = cssW
      const h = cssH
      const dim = Math.min(w, h)
      const cx = w * 0.5
      const cy = h * 0.5
      const phase = seedPhaseRef.current

      ctx.clearRect(0, 0, w, h)

      // Settle flare progress [0..1] over 480ms
      const settleAge = settleStartRef.current > 0 ? now - settleStartRef.current : 9999
      const settleT = !reducedMotion && settleAge >= 0 && settleAge < 480 ? settleAge / 480 : -1

      // 3D Tumble / Settle transforms
      let rot = 0
      let scaleX = 1
      let scaleY = 1
      let liftY = 0
      let extrudeX = dim * 0.055
      let extrudeY = dim * 0.068
      let shownValue = safeValue

      if (rolling && !reducedMotion) {
        const t = now * 0.011 + phase
        rot = Math.sin(t * 1.45) * 0.44 + Math.cos(t * 0.82) * 0.18
        const pitch = Math.sin(t * 1.9 + 0.6)
        const yaw = Math.cos(t * 1.65)
        scaleX = 0.82 + 0.18 * Math.abs(yaw)
        scaleY = 0.82 + 0.18 * Math.abs(pitch)
        liftY = -Math.abs(Math.sin(t * 1.35)) * dim * 0.07
        extrudeX = -yaw * dim * 0.085
        extrudeY = dim * 0.055 + Math.abs(pitch) * dim * 0.045
        if (!mystery) {
          shownValue = ((Math.floor(now / 72) + safeValue) % 6) + 1
        }
      } else if (settleT >= 0) {
        // Elastic impact settle bounce
        const bounce = Math.exp(-settleT * 6.2) * Math.cos(settleT * Math.PI * 3.2)
        const s = 1 + bounce * 0.14
        scaleX = s
        scaleY = 1 / Math.sqrt(Math.max(0.85, s))
        rot = bounce * 0.11
        liftY = -Math.max(0, bounce) * dim * 0.04
      } else if (active && !reducedMotion) {
        const breathe = Math.sin(now * 0.0032 + phase)
        liftY = breathe * dim * 0.015
        extrudeX = dim * (0.052 + breathe * 0.008)
        extrudeY = dim * (0.066 - breathe * 0.006)
      }

      // 1. Ambient Rim Glow Halo
      const glowPulse =
        active || rolling
          ? reducedMotion
            ? 0.46
            : 0.38 + 0.18 * (0.5 + 0.5 * Math.sin(now * 0.0055 + phase))
          : 0.22
      const flareBoost = settleT >= 0 ? (1 - settleT) * 0.42 : 0
      const haloGrad = ctx.createRadialGradient(cx, cy, dim * 0.14, cx, cy, dim * 0.5)
      haloGrad.addColorStop(0, rgbaFromHex(effectiveAccent, Math.min(0.85, glowPulse + flareBoost)))
      haloGrad.addColorStop(0.62, rgbaFromHex(effectiveAccent, Math.min(0.35, (glowPulse + flareBoost) * 0.45)))
      haloGrad.addColorStop(1, rgbaFromHex(effectiveAccent, 0))
      ctx.fillStyle = haloGrad
      ctx.beginPath()
      ctx.arc(cx, cy, dim * 0.5, 0, Math.PI * 2)
      ctx.fill()

      // 2. Ground Soft Contact Shadow
      ctx.save()
      ctx.translate(cx + extrudeX * 0.35, cy + dim * 0.39)
      ctx.scale(1, 0.32)
      const shadowGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, dim * 0.38)
      shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0.55)')
      shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = shadowGrad
      ctx.beginPath()
      ctx.arc(0, 0, dim * 0.38, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      // 3. Transformed 3D Extruded Precision Die
      const faceSize = dim * 0.72
      const half = faceSize * 0.5
      const cornerR = faceSize * 0.21

      ctx.save()
      ctx.translate(cx, cy + liftY - dim * 0.02)
      ctx.rotate(rot)
      ctx.scale(scaleX, scaleY)

      // 3a. Extruded 3D Bevel Depth Layers (multi-step smooth side extrusion)
      const steps = 4
      for (let i = steps; i >= 1; i -= 1) {
        const frac = i / steps
        const ox = extrudeX * frac
        const oy = extrudeY * frac
        roundedRectPath(ctx, -half + ox, -half + oy, faceSize, faceSize, cornerR)
        ctx.fillStyle = i === steps ? palette.bevelBottom : palette.bevelSide
        ctx.fill()
      }

      // Subtle rim highlight along extruded bottom bevel
      roundedRectPath(ctx, -half + extrudeX, -half + extrudeY, faceSize, faceSize, cornerR)
      ctx.lineWidth = Math.max(0.8, dim * 0.014)
      ctx.strokeStyle = rgbaFromHex(effectiveAccent, active || rolling ? 0.45 : 0.22)
      ctx.stroke()

      // 3b. Main Translucent Acrylic / Precision Face Body
      const faceGrad = ctx.createLinearGradient(-half, -half, half, half)
      if (accentHex && !isObsidian && variant !== 'ivory' && variant !== 'gold') {
        faceGrad.addColorStop(0, palette.faceTop)
        faceGrad.addColorStop(0.52, palette.faceMid)
        faceGrad.addColorStop(1, palette.faceDeep)
      } else {
        faceGrad.addColorStop(0, palette.faceTop)
        faceGrad.addColorStop(0.48, palette.faceMid)
        faceGrad.addColorStop(1, palette.faceDeep)
      }

      roundedRectPath(ctx, -half, -half, faceSize, faceSize, cornerR)
      ctx.fillStyle = faceGrad
      ctx.fill()

      // Clip interior effects strictly to die face
      ctx.save()
      roundedRectPath(ctx, -half, -half, faceSize, faceSize, cornerR)
      ctx.clip()

      // Internal backlit acrylic core glow
      const coreGrad = ctx.createRadialGradient(
        -half * 0.22,
        -half * 0.25,
        faceSize * 0.04,
        0,
        0,
        faceSize * 0.72,
      )
      coreGrad.addColorStop(0, isObsidian ? rgbaFromHex(effectiveAccent, active ? 0.24 : 0.1) : palette.coreGlow)
      coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = coreGrad
      ctx.fillRect(-half, -half, faceSize, faceSize)

      // Bottom caustic internal bounce light
      const causticGrad = ctx.createRadialGradient(
        half * 0.28,
        half * 0.78,
        faceSize * 0.02,
        half * 0.2,
        half * 0.75,
        faceSize * 0.52,
      )
      causticGrad.addColorStop(0, rgbaFromHex(effectiveAccent, isObsidian ? 0.3 : 0.35))
      causticGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = causticGrad
      ctx.fillRect(-half, -half, faceSize, faceSize)

      // Curved glass overhead specular reflection
      ctx.beginPath()
      ctx.moveTo(-half * 0.92, -half * 0.92)
      ctx.lineTo(half * 0.92, -half * 0.92)
      ctx.lineTo(half * 0.92, -half * 0.28)
      ctx.quadraticCurveTo(0, -half * 0.02, -half * 0.92, -half * 0.34)
      ctx.closePath()
      const specGrad = ctx.createLinearGradient(0, -half, 0, -half * 0.02)
      specGrad.addColorStop(0, isObsidian ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.44)')
      specGrad.addColorStop(0.55, isObsidian ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.14)')
      specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = specGrad
      ctx.fill()

      // Moving light sheen sweep when active or settling
      if (!reducedMotion && (active || settleT >= 0)) {
        const sweepPos =
          settleT >= 0
            ? -1.3 + settleT * 2.6
            : -1.6 + (((now * 0.00055 + phase) % 1) * 3.2)
        const sx = sweepPos * faceSize
        const sheenGrad = ctx.createLinearGradient(sx - faceSize * 0.28, -half, sx + faceSize * 0.28, half)
        sheenGrad.addColorStop(0, 'rgba(255,255,255,0)')
        sheenGrad.addColorStop(0.5, 'rgba(255,255,255,0.22)')
        sheenGrad.addColorStop(1, 'rgba(255,255,255,0)')
        ctx.fillStyle = sheenGrad
        ctx.fillRect(-half, -half, faceSize, faceSize)
      }

      // Recessed inner machined bevel frame
      const inset = faceSize * 0.075
      roundedRectPath(
        ctx,
        -half + inset,
        -half + inset,
        faceSize - inset * 2,
        faceSize - inset * 2,
        cornerR * 0.72,
      )
      ctx.lineWidth = Math.max(0.85, faceSize * 0.022)
      ctx.strokeStyle = isObsidian
        ? rgbaFromHex(effectiveAccent, active ? 0.52 : 0.22)
        : palette.rimInner
      ctx.stroke()

      // 3c. Recessed Flush Glossy Pips OR Mystery '?' Emblem
      if (mystery) {
        const qFontSize = Math.round(faceSize * 0.56)
        ctx.font = `900 ${qFontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = palette.pipShadow
        ctx.fillText('?', 0, faceSize * 0.055)
        ctx.fillStyle = accentHex ?? palette.mysteryColor
        ctx.shadowColor = rgbaFromHex(effectiveAccent, 0.7)
        ctx.shadowBlur = faceSize * 0.14
        ctx.fillText('?', 0, faceSize * 0.02)
        ctx.shadowBlur = 0
      } else {
        const coords = PIP_LAYOUTS[shownValue] ?? PIP_LAYOUTS[1]
        const basePipR = shownValue === 1 ? faceSize * 0.145 : faceSize * 0.104
        const span = faceSize * 0.52

        for (let i = 0; i < coords.length; i += 1) {
          const [nx, ny] = coords[i]
          const px = nx * span
          const py = ny * span

          // Recessed socket shadow (upper-left shadow, lower-right bright edge)
          ctx.beginPath()
          ctx.arc(px, py + basePipR * 0.14, basePipR * 1.12, 0, Math.PI * 2)
          ctx.fillStyle = palette.pipShadow
          ctx.fill()

          ctx.beginPath()
          ctx.arc(px + basePipR * 0.12, py + basePipR * 0.16, basePipR * 1.04, 0, Math.PI * 2)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
          ctx.fill()

          // Main flush pip color
          const useCrimsonPip = Boolean(palette.pipRed14 && (shownValue === 1 || shownValue === 4))
          const pipColor = isObsidian
            ? active
              ? effectiveAccent
              : '#94a3b8'
            : useCrimsonPip
              ? '#dc2626'
              : palette.pipFill

          const pipGrad = ctx.createRadialGradient(
            px - basePipR * 0.28,
            py - basePipR * 0.28,
            basePipR * 0.1,
            px,
            py,
            basePipR,
          )
          if (isObsidian && active) {
            pipGrad.addColorStop(0, '#ffffff')
            pipGrad.addColorStop(0.35, pipColor)
            pipGrad.addColorStop(1, rgbaFromHex(pipColor, 0.85))
          } else {
            pipGrad.addColorStop(0, pipColor)
            pipGrad.addColorStop(0.75, pipColor)
            pipGrad.addColorStop(1, useCrimsonPip ? '#991b1b' : palette.pipShadow)
          }

          ctx.beginPath()
          ctx.arc(px, py, basePipR, 0, Math.PI * 2)
          ctx.fillStyle = pipGrad
          ctx.fill()

          // Micro-catchlight specular dot
          ctx.beginPath()
          ctx.arc(px - basePipR * 0.3, py - basePipR * 0.3, basePipR * 0.27, 0, Math.PI * 2)
          ctx.fillStyle = palette.pipSpec
          ctx.fill()
        }
      }

      ctx.restore() // end face clip

      // Crisp outer chamfered precision edge stroke
      roundedRectPath(ctx, -half, -half, faceSize, faceSize, cornerR)
      ctx.lineWidth = Math.max(1.25, faceSize * 0.036)
      ctx.strokeStyle =
        isObsidian
          ? active || rolling
            ? effectiveAccent
            : '#3b4a5e'
          : accentHex
            ? accentHex
            : palette.rimStroke
      ctx.stroke()

      ctx.restore() // end 3D die transform

      // 4. Sparkle Impact Flare on Settle!
      if (settleT >= 0 && settleT < 1) {
        const inv = 1 - settleT
        // Expanding crisp impact ring
        const ringR = dim * (0.28 + settleT * 0.24)
        ctx.save()
        ctx.beginPath()
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2)
        ctx.strokeStyle = rgbaFromHex(effectiveAccent, inv * 0.75)
        ctx.lineWidth = Math.max(1, dim * 0.03 * inv)
        ctx.stroke()

        // 8 deterministic sparkle star motes radiating outward
        for (let i = 0; i < 8; i += 1) {
          const angle = (i * Math.PI) / 4 + phase * 0.5 + (i % 2 === 0 ? 0.14 : -0.14)
          const dist = dim * (0.26 + settleT * (0.2 + (i % 3) * 0.04))
          const sx = cx + Math.cos(angle) * dist
          const sy = cy + Math.sin(angle) * dist
          const sr = dim * (0.055 + (i % 2) * 0.025) * inv
          const col = i % 2 === 0 ? `rgba(255, 255, 255, ${(inv * 0.95).toFixed(3)})` : rgbaFromHex(effectiveAccent, inv * 0.9)
          drawSparkleStar(ctx, sx, sy, sr, angle + settleT * 2.4, col)
        }
        ctx.restore()
      }

      // Continue 60fps RAF only when needed (rolling, settle flare, or active shimmer)
      const needsAnim = !reducedMotion && (rolling || active || settleT >= 0)
      if (needsAnim) {
        rafId = window.requestAnimationFrame(drawFrame)
      } else {
        rafId = null
      }
    }

    syncCanvasSize()
    drawFrame(performance.now())

    const ro = new ResizeObserver(() => {
      syncCanvasSize()
      if (rafId === null) {
        drawFrame(performance.now())
      }
    })
    ro.observe(canvas)

    return () => {
      ro.disconnect()
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [safeValue, rolling, variant, size, accentHex, active, reducedMotion, mystery])

  const computedAria =
    ariaLabel === ''
      ? undefined
      : (ariaLabel ?? (rolling ? 'Rolling casino die' : mystery ? 'Hidden casino die' : `Die showing ${safeValue}`))

  return (
    <canvas
      ref={canvasRef}
      role={ariaLabel === '' ? undefined : 'img'}
      aria-hidden={ariaLabel === '' ? true : undefined}
      aria-label={computedAria}
      style={size ? { width: size, height: size } : undefined}
      className={`block select-none ${size ? '' : 'h-14 w-14'} ${className}`.trim()}
    />
  )
}
