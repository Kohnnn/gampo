import React, { useEffect, useMemo, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Flame, ShieldCheck, Trophy } from 'lucide-react'

export interface Lane {
  label?: string
  multiplier?: number
  progress?: number
  status?: 'active' | 'safe' | 'hazard' | 'locked'
  color?: number
}

export interface LaneBoardProps {
  lanes?: readonly Lane[]
  activeLane?: number
  /** Visual presentation: 'highway' for Chicken Cross dark-asphalt traffic road, 'crystal' for Snakes path. */
  variant?: 'highway' | 'crystal'
  /** Active round state (enables next-lane interaction in highway mode). */
  active?: boolean
  /** Index of the lane currently occupied by the character (-1 = starting curb). */
  characterLane?: number
  /** Index of the lane where a hazard struck, if any. */
  bustLane?: number | null
  /** Whether fast turbo transitions are enabled. */
  turbo?: boolean
  className?: string
  style?: React.CSSProperties
  onLaneClick?: (index: number, lane: Lane) => void
  cashOutLabel?: string
  onCashOut?: () => void
}

const CAR_SPECS = [
  { body: '#ef4444', trim: '#fca5a5', glow: 'rgba(254,240,138,0.65)', duration: 3.1, delay: 0.2, reverse: false },
  { body: '#3b82f6', trim: '#93c5fd', glow: 'rgba(186,230,253,0.65)', duration: 2.5, delay: 1.1, reverse: true },
  { body: '#f59e0b', trim: '#fde68a', glow: 'rgba(254,249,195,0.68)', duration: 2.8, delay: 0.6, reverse: false },
  { body: '#a855f7', trim: '#d8b4fe', glow: 'rgba(233,213,255,0.62)', duration: 2.2, delay: 1.6, reverse: true },
  { body: '#10b981', trim: '#6ee7b7', glow: 'rgba(209,250,229,0.62)', duration: 2.6, delay: 0.4, reverse: false },
  { body: '#f97316', trim: '#fdba74', glow: 'rgba(254,215,170,0.66)', duration: 2.0, delay: 0.9, reverse: true },
  { body: '#ec4899', trim: '#f9a8d4', glow: 'rgba(251,207,232,0.64)', duration: 2.4, delay: 1.4, reverse: false },
] as const

function TopDownCyberCarCanvas({
  body,
  trim,
  glow,
  reverse,
}: {
  body: string
  trim: string
  glow: string
  reverse: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 48
    const H = 88
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    ctx.save()
    if (reverse) {
      ctx.translate(W / 2, H / 2)
      ctx.rotate(Math.PI)
      ctx.translate(-W / 2, -H / 2)
    }

    // 1. Neon underglow aura beneath the chassis
    const underglow = ctx.createRadialGradient(W / 2, 46, 5, W / 2, 46, 26)
    underglow.addColorStop(0, glow)
    underglow.addColorStop(0.55, `${body}55`)
    underglow.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = underglow
    ctx.beginPath()
    ctx.ellipse(W / 2, 46, 22, 34, 0, 0, Math.PI * 2)
    ctx.fill()

    // 2. Twin volumetric LED headlight cones
    const drawBeam = (xBase: number, xSpreadL: number, xSpreadR: number) => {
      const cone = ctx.createLinearGradient(xBase, 18, xBase, 0)
      cone.addColorStop(0, glow)
      cone.addColorStop(0.45, 'rgba(254, 249, 195, 0.34)')
      cone.addColorStop(1, 'rgba(254, 249, 195, 0)')
      ctx.fillStyle = cone
      ctx.beginPath()
      ctx.moveTo(xBase - 3.5, 18)
      ctx.lineTo(xSpreadL, 0)
      ctx.lineTo(xSpreadR, 0)
      ctx.lineTo(xBase + 3.5, 18)
      ctx.closePath()
      ctx.fill()

      // Focused core volumetric beam
      const core = ctx.createLinearGradient(xBase, 17, xBase, 3)
      core.addColorStop(0, 'rgba(255, 255, 255, 0.72)')
      core.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = core
      ctx.beginPath()
      ctx.moveTo(xBase - 1.5, 17)
      ctx.lineTo(xBase - 4.5, 3)
      ctx.lineTo(xBase + 4.5, 3)
      ctx.lineTo(xBase + 1.5, 17)
      ctx.closePath()
      ctx.fill()
    }
    drawBeam(14, 2, 22)
    drawBeam(34, 26, 46)

    // 3. Ruby brake-light trailing streaks
    const drawBrakeStreak = (xCenter: number) => {
      const streak = ctx.createLinearGradient(xCenter, 72, xCenter, 87)
      streak.addColorStop(0, 'rgba(255, 46, 99, 0.85)')
      streak.addColorStop(0.5, 'rgba(237, 65, 99, 0.32)')
      streak.addColorStop(1, 'rgba(237, 65, 99, 0)')
      ctx.fillStyle = streak
      ctx.beginPath()
      ctx.moveTo(xCenter - 3.5, 72)
      ctx.lineTo(xCenter - 5, 87)
      ctx.lineTo(xCenter + 5, 87)
      ctx.lineTo(xCenter + 3.5, 72)
      ctx.closePath()
      ctx.fill()
    }
    drawBrakeStreak(14.5)
    drawBrakeStreak(33.5)

    // 4. Sculpted metallic racing chassis path
    const chassisPath = () => {
      ctx.beginPath()
      ctx.moveTo(15, 15)
      ctx.quadraticCurveTo(24, 11.5, 33, 15)
      ctx.quadraticCurveTo(39, 17, 40, 24)
      ctx.lineTo(41, 34)
      ctx.quadraticCurveTo(39.5, 45, 41, 56)
      ctx.lineTo(40.5, 67)
      ctx.quadraticCurveTo(39.5, 74, 34, 75)
      ctx.lineTo(14, 75)
      ctx.quadraticCurveTo(8.5, 74, 7.5, 67)
      ctx.lineTo(7, 56)
      ctx.quadraticCurveTo(8.5, 45, 7, 34)
      ctx.lineTo(8, 24)
      ctx.quadraticCurveTo(9, 17, 15, 15)
      ctx.closePath()
    }

    // Drop contact shadow
    ctx.save()
    ctx.fillStyle = 'rgba(2, 6, 14, 0.72)'
    ctx.beginPath()
    ctx.roundRect(7, 16, 34, 60, 10)
    ctx.fill()
    ctx.restore()

    // Metallic painted chassis fill
    const bodyGrad = ctx.createLinearGradient(8, 14, 40, 74)
    bodyGrad.addColorStop(0, trim)
    bodyGrad.addColorStop(0.24, body)
    bodyGrad.addColorStop(0.72, body)
    bodyGrad.addColorStop(1, '#0b1120')
    chassisPath()
    ctx.fillStyle = bodyGrad
    ctx.fill()

    // Sculpted center hood metallic highlight sheen
    ctx.save()
    chassisPath()
    ctx.clip()
    const hoodSheen = ctx.createLinearGradient(10, 14, 38, 14)
    hoodSheen.addColorStop(0, 'rgba(0,0,0,0.28)')
    hoodSheen.addColorStop(0.28, 'rgba(255,255,255,0.28)')
    hoodSheen.addColorStop(0.5, 'rgba(255,255,255,0.08)')
    hoodSheen.addColorStop(0.75, 'rgba(255,255,255,0.22)')
    hoodSheen.addColorStop(1, 'rgba(0,0,0,0.34)')
    ctx.fillStyle = hoodSheen
    ctx.fillRect(6, 12, 36, 65)

    // Hood aero intake vents
    ctx.fillStyle = 'rgba(5, 10, 18, 0.55)'
    ctx.beginPath()
    ctx.roundRect(15, 20, 5.5, 4.5, 1.5)
    ctx.roundRect(27.5, 20, 5.5, 4.5, 1.5)
    ctx.fill()
    ctx.restore()

    // Metallic rim outline
    chassisPath()
    ctx.strokeStyle = trim
    ctx.lineWidth = 1.25
    ctx.stroke()

    // Aerodynamic wing mirrors
    ctx.fillStyle = body
    ctx.strokeStyle = trim
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.roundRect(4.5, 31, 4, 2.6, 1.2)
    ctx.roundRect(39.5, 31, 4, 2.6, 1.2)
    ctx.fill()
    ctx.stroke()

    // 5. Glossy sculpted front windshield
    const glassGrad = ctx.createLinearGradient(12, 26, 36, 40)
    glassGrad.addColorStop(0, '#1e293b')
    glassGrad.addColorStop(0.38, '#020617')
    glassGrad.addColorStop(0.68, '#0f172a')
    glassGrad.addColorStop(1, '#334155')
    ctx.fillStyle = glassGrad
    ctx.beginPath()
    ctx.moveTo(14.5, 26.5)
    ctx.quadraticCurveTo(24, 24, 33.5, 26.5)
    ctx.lineTo(35.5, 37)
    ctx.quadraticCurveTo(24, 35.2, 12.5, 37)
    ctx.closePath()
    ctx.fill()

    // Windshield diagonal specular gleam
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)'
    ctx.beginPath()
    ctx.moveTo(15.5, 27.5)
    ctx.lineTo(20.5, 26.5)
    ctx.lineTo(16.5, 35.5)
    ctx.lineTo(13.5, 35.5)
    ctx.closePath()
    ctx.fill()

    // 6. Carbon roof gleam
    const roofGrad = ctx.createLinearGradient(13, 37, 35, 53)
    roofGrad.addColorStop(0, '#1e293b')
    roofGrad.addColorStop(0.42, '#0b1220')
    roofGrad.addColorStop(0.62, '#1f2937')
    roofGrad.addColorStop(1, '#090d16')
    ctx.fillStyle = roofGrad
    ctx.beginPath()
    ctx.roundRect(13.5, 37, 21, 14.5, 4)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)'
    ctx.lineWidth = 0.8
    ctx.stroke()

    // Subtle carbon diagonal weave sheen on roof
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
    ctx.lineWidth = 1
    for (let sx = 15; sx <= 31; sx += 4) {
      ctx.beginPath()
      ctx.moveTo(sx, 38)
      ctx.lineTo(sx - 2.5, 50.5)
      ctx.stroke()
    }

    // Rear engine louver glass
    ctx.fillStyle = 'rgba(8, 13, 24, 0.92)'
    ctx.beginPath()
    ctx.moveTo(14.5, 52.5)
    ctx.lineTo(33.5, 52.5)
    ctx.lineTo(32, 64)
    ctx.lineTo(16, 64)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'
    ctx.lineWidth = 0.7
    for (let ly = 55; ly <= 62; ly += 2.6) {
      ctx.beginPath()
      ctx.moveTo(16.5, ly)
      ctx.lineTo(31.5, ly)
      ctx.stroke()
    }

    // Rear carbon GT spoiler wing
    ctx.fillStyle = '#090e1a'
    ctx.strokeStyle = trim
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.roundRect(9.5, 67.5, 29, 3.6, 1.5)
    ctx.fill()
    ctx.stroke()

    // 7. Crisp LED headlights & ruby taillights
    ctx.fillStyle = '#fef9c3'
    ctx.shadowColor = '#fef08a'
    ctx.shadowBlur = 5
    ctx.beginPath()
    ctx.roundRect(10.5, 15.2, 6.5, 2.4, 1.2)
    ctx.roundRect(31, 15.2, 6.5, 2.4, 1.2)
    ctx.fill()

    ctx.fillStyle = '#ff2e63'
    ctx.shadowColor = '#fb7185'
    ctx.shadowBlur = 6
    ctx.beginPath()
    ctx.roundRect(10.5, 72.2, 8, 2.5, 1.2)
    ctx.roundRect(29.5, 72.2, 8, 2.5, 1.2)
    ctx.fill()

    ctx.restore()
  }, [body, trim, glow, reverse])

  return (
    <canvas
      ref={canvasRef}
      className="h-14 w-8 drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)] sm:h-16 sm:w-9"
      aria-hidden="true"
    />
  )
}

function ChickenHopperCanvas({ busted }: { busted?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 64
    const H = 64
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)

    // 1. Ground contact shadow
    const shadowGrad = ctx.createRadialGradient(32, 57, 2, 32, 57, 18)
    shadowGrad.addColorStop(0, 'rgba(2, 6, 14, 0.62)')
    shadowGrad.addColorStop(0.65, 'rgba(2, 6, 14, 0.25)')
    shadowGrad.addColorStop(1, 'rgba(2, 6, 14, 0)')
    ctx.fillStyle = shadowGrad
    ctx.beginPath()
    ctx.ellipse(32, 57, 17, 4.5, 0, 0, Math.PI * 2)
    ctx.fill()

    ctx.save()
    if (busted) {
      ctx.translate(32, 34)
      ctx.rotate((24 * Math.PI) / 180)
      ctx.translate(-32, -34)
    }

    // 2. Golden legs & feet
    ctx.strokeStyle = '#d97706'
    ctx.lineWidth = 3.2
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(26, 49)
    ctx.lineTo(24.5, 56.5)
    ctx.moveTo(25.2, 54)
    ctx.lineTo(29.5, 57)
    ctx.moveTo(37, 49)
    ctx.lineTo(37.5, 56.5)
    ctx.moveTo(37.2, 54)
    ctx.lineTo(42, 56.5)
    ctx.stroke()

    ctx.strokeStyle = '#fde047'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(25.5, 49.5)
    ctx.lineTo(24.5, 55.5)
    ctx.moveTo(36.7, 49.5)
    ctx.lineTo(37.2, 55.5)
    ctx.stroke()

    // 3. Sculpted crimson comb
    const combGrad = ctx.createRadialGradient(30, 10, 1, 32, 14, 12)
    combGrad.addColorStop(0, '#fda4af')
    combGrad.addColorStop(0.45, '#ef4444')
    combGrad.addColorStop(1, '#991b1b')
    ctx.fillStyle = combGrad
    ctx.beginPath()
    ctx.moveTo(22.5, 19)
    ctx.bezierCurveTo(21.5, 10.5, 28, 9.5, 29.8, 14)
    ctx.bezierCurveTo(31, 6.5, 38.5, 7, 38.5, 14.2)
    ctx.bezierCurveTo(42, 11.5, 44.5, 15.5, 41, 20)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#7f1d1d'
    ctx.lineWidth = 0.9
    ctx.stroke()

    // Comb specular highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
    ctx.beginPath()
    ctx.ellipse(33.5, 10.8, 2.1, 1.1, -0.35, 0, Math.PI * 2)
    ctx.fill()

    // 4. Tail tuft feathers
    ctx.fillStyle = '#f1f5f9'
    ctx.beginPath()
    ctx.moveTo(15, 35)
    ctx.quadraticCurveTo(8, 29, 11, 25)
    ctx.quadraticCurveTo(15, 27, 17, 31)
    ctx.closePath()
    ctx.fill()

    // 5. Glossy spherical white-gold plumage body
    const bodyGrad = ctx.createRadialGradient(25, 26, 3, 32, 36, 22)
    bodyGrad.addColorStop(0, '#ffffff')
    bodyGrad.addColorStop(0.38, '#fffbeb')
    bodyGrad.addColorStop(0.72, '#fde68a')
    bodyGrad.addColorStop(0.92, '#d6c5a3')
    bodyGrad.addColorStop(1, '#94a3b8')
    ctx.fillStyle = bodyGrad
    ctx.beginPath()
    ctx.ellipse(32, 35.5, 18.5, 16.5, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#e2d4b7'
    ctx.lineWidth = 1.4
    ctx.stroke()

    // Top-left spherical plumage gloss sheen
    const sheenGrad = ctx.createRadialGradient(26, 25, 1, 26, 25, 10)
    sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.85)')
    sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = sheenGrad
    ctx.beginPath()
    ctx.ellipse(26, 25.5, 9, 5.5, -0.35, 0, Math.PI * 2)
    ctx.fill()

    // 6. Sculpted shaded wing
    ctx.save()
    ctx.shadowColor = 'rgba(120, 80, 20, 0.28)'
    ctx.shadowBlur = 4
    ctx.shadowOffsetY = 2
    const wingGrad = ctx.createLinearGradient(16, 31, 30, 44)
    wingGrad.addColorStop(0, '#ffffff')
    wingGrad.addColorStop(0.55, '#fef3c7')
    wingGrad.addColorStop(1, '#cbd5e1')
    ctx.fillStyle = wingGrad
    ctx.beginPath()
    ctx.moveTo(17.5, 35)
    ctx.bezierCurveTo(21, 28.5, 31.5, 31.5, 29.5, 41.5)
    ctx.bezierCurveTo(24.5, 44.5, 16.5, 41.5, 17.5, 35)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    ctx.strokeStyle = 'rgba(180, 145, 90, 0.55)'
    ctx.lineWidth = 1
    ctx.stroke()

    // 7. Wattle under beak
    const wattleGrad = ctx.createRadialGradient(45.5, 35.5, 0.5, 46, 37, 4)
    wattleGrad.addColorStop(0, '#fda4af')
    wattleGrad.addColorStop(0.5, '#ef4444')
    wattleGrad.addColorStop(1, '#991b1b')
    ctx.fillStyle = wattleGrad
    ctx.beginPath()
    ctx.ellipse(46, 37, 3.1, 3.7, 0.15, 0, Math.PI * 2)
    ctx.fill()

    // 8. Specular golden beak
    const beakGrad = ctx.createLinearGradient(46, 26.5, 57, 35.5)
    beakGrad.addColorStop(0, '#fef9c3')
    beakGrad.addColorStop(0.45, '#f59e0b')
    beakGrad.addColorStop(1, '#b45309')
    ctx.fillStyle = beakGrad
    ctx.beginPath()
    ctx.moveTo(46, 26.5)
    ctx.quadraticCurveTo(53.5, 28, 58, 31.2)
    ctx.quadraticCurveTo(52, 34.5, 46, 35.2)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#92400e'
    ctx.lineWidth = 0.9
    ctx.stroke()

    // Beak top specular highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(47.2, 28)
    ctx.lineTo(54.2, 30.2)
    ctx.stroke()

    // 9. Expressive gleaming eye (or crossed X-eye when busted)
    if (busted) {
      ctx.strokeStyle = '#0f172a'
      ctx.lineWidth = 2.6
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(36, 23.8)
      ctx.lineTo(42.5, 30.2)
      ctx.moveTo(42.5, 23.8)
      ctx.lineTo(36, 30.2)
      ctx.stroke()
    } else {
      // Soft iris glow ring
      ctx.fillStyle = '#0f172a'
      ctx.beginPath()
      ctx.arc(39.8, 27.2, 3.8, 0, Math.PI * 2)
      ctx.fill()
      // Deep glossy iris tint
      const eyeGrad = ctx.createRadialGradient(38.8, 28.4, 0.4, 39.8, 27.2, 3.6)
      eyeGrad.addColorStop(0, '#334155')
      eyeGrad.addColorStop(1, '#020617')
      ctx.fillStyle = eyeGrad
      ctx.beginPath()
      ctx.arc(39.8, 27.2, 3.2, 0, Math.PI * 2)
      ctx.fill()
      // Primary bright catchlight
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(41.1, 25.9, 1.35, 0, Math.PI * 2)
      ctx.fill()
      // Secondary lower sparkle
      ctx.fillStyle = 'rgba(254, 240, 138, 0.85)'
      ctx.beginPath()
      ctx.arc(38.5, 28.6, 0.65, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.restore()
  }, [busted])

  return (
    <canvas
      ref={canvasRef}
      className={`h-11 w-11 drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)] sm:h-12 sm:w-12 ${
        busted ? 'saturate-50' : ''
      }`}
      aria-hidden="true"
    />
  )
}

function FeatherBurst() {
  const pieces = [
    { x: -34, y: -26, r: -40, color: '#ffffff' },
    { x: 32, y: -30, r: 52, color: '#fef08a' },
    { x: -28, y: 24, r: -65, color: '#fda4af' },
    { x: 36, y: 20, r: 35, color: '#ffffff' },
    { x: 0, y: -38, r: 15, color: '#fb7185' },
    { x: -40, y: 0, r: -25, color: '#fde68a' },
  ]
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
      {pieces.map((p, idx) => (
        <motion.span
          key={idx}
          initial={{ x: 0, y: 0, scale: 0.4, opacity: 1, rotate: 0 }}
          animate={{ x: p.x, y: p.y, scale: [0.6, 1.15, 0.85], opacity: [1, 0.95, 0], rotate: p.r }}
          transition={{ duration: 0.75, ease: 'easeOut' }}
          className="absolute h-3 w-1.5 rounded-full"
          style={{ backgroundColor: p.color, boxShadow: `0 0 8px ${p.color}` }}
        />
      ))}
    </div>
  )
}

function DustPuff() {
  return (
    <motion.div
      initial={{ opacity: 0.85, scale: 0.45 }}
      animate={{ opacity: 0, scale: 1.65 }}
      transition={{ duration: 0.42, ease: 'easeOut' }}
      className="pointer-events-none absolute bottom-5 h-7 w-12 rounded-full bg-white/30 blur-sm"
    />
  )
}

export function LaneBoard({
  lanes = [
    { label: 'Lane 1', progress: 0.2 },
    { label: 'Lane 2', progress: 0.4 },
    { label: 'Lane 3', progress: 0.7 },
  ],
  activeLane = 0,
  variant = 'crystal',
  active = false,
  characterLane = -1,
  bustLane = null,
  turbo = false,
  className,
  style,
  onLaneClick,
  cashOutLabel = 'Cash Out',
  onCashOut,
}: LaneBoardProps) {
  const safeLanes = useMemo(() => (lanes.length > 0 ? lanes : []), [lanes])

  if (variant === 'highway') {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl border border-[#2f4553] bg-[#0b141c] shadow-[0_20px_50px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)] ${className ?? ''}`}
        style={style}
        aria-label="Multi-lane dark asphalt highway"
      >
        {/* Top & bottom highway curbs */}
        <div
          aria-hidden="true"
          className="h-2.5 w-full bg-[repeating-linear-gradient(90deg,#f59e0b_0_18px,#1e293b_18px_36px)] opacity-85"
        />

        <div className="relative grid grid-cols-7 bg-[linear-gradient(180deg,#121c26_0%,#0d151e_50%,#121c26_100%)]">
          {/* Subtle asphalt grain sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(56,189,248,0.05),transparent_70%)]"
          />

          {safeLanes.map((lane, idx) => {
            const isCleared = idx <= characterLane && bustLane !== idx
            const isHeroHere = idx === characterLane && bustLane !== idx
            const isBust = bustLane === idx
            const isNextUp = active && idx === characterLane + 1 && bustLane === null
            const isCoop = idx === safeLanes.length - 1
            const car = CAR_SPECS[idx % CAR_SPECS.length]
            const multText =
              lane.multiplier !== undefined ? `${lane.multiplier.toFixed(2)}×` : lane.label ?? `L${idx + 1}`

            return (
              <button
                key={idx}
                type="button"
                disabled={!isNextUp}
                onClick={() => isNextUp && onLaneClick?.(idx, lane)}
                aria-label={`${isCoop ? 'Coop' : `Lane ${idx + 1}`} ${multText}`}
                className={`group relative flex min-h-[250px] flex-col items-center justify-between overflow-hidden px-1 py-3.5 transition-colors sm:min-h-[280px] ${
                  idx > 0 ? 'border-l-2 border-dashed border-white/20' : ''
                } ${
                  isBust
                    ? 'bg-[radial-gradient(circle_at_50%_52%,rgba(237,65,99,0.34),rgba(20,9,16,0.92)_75%)]'
                    : isCleared
                      ? 'bg-[radial-gradient(circle_at_50%_52%,rgba(0,231,1,0.14),rgba(11,22,30,0.85)_78%)]'
                      : isNextUp
                        ? 'cursor-pointer bg-[radial-gradient(circle_at_50%_52%,rgba(255,206,0,0.12),rgba(16,28,39,0.9)_75%)] hover:bg-[radial-gradient(circle_at_50%_52%,rgba(255,206,0,0.22),rgba(22,38,52,0.92)_75%)]'
                        : 'bg-transparent'
                }`}
              >
                {/* Animated gliding neon-headlight traffic car on uncleared lanes */}
                {!isCleared && !isBust && (
                  <motion.div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 opacity-80"
                    initial={{ y: car.reverse ? -90 : 300 }}
                    animate={{ y: car.reverse ? 300 : -90 }}
                    transition={{
                      duration: car.duration,
                      delay: car.delay,
                      repeat: Infinity,
                      ease: 'linear',
                    }}
                  >
                    <TopDownCyberCarCanvas
                      body={car.body}
                      trim={car.trim}
                      glow={car.glow}
                      reverse={car.reverse}
                    />
                  </motion.div>
                )}

                {/* Tire screech skid marks on bust lane */}
                {isBust && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-4 left-1/2 flex -translate-x-1/2 gap-3 opacity-60"
                    >
                      <span className="h-full w-1.5 rounded-full bg-black/80 shadow-[0_0_6px_rgba(237,65,99,0.6)]" />
                      <span className="h-full w-1.5 rounded-full bg-black/80 shadow-[0_0_6px_rgba(237,65,99,0.6)]" />
                    </div>
                    <FeatherBurst />
                  </>
                )}

                {/* Top lane badge / Golden trophy barrier on cleared lanes */}
                <div className="relative z-20 flex h-8 items-center justify-center">
                  {isCleared ? (
                    <motion.div
                      initial={{ scale: 0.5, y: -8 }}
                      animate={{ scale: 1, y: 0 }}
                      className="flex items-center gap-1 rounded-full border border-[#ffce00]/75 bg-[linear-gradient(180deg,rgba(255,206,0,0.28),rgba(180,83,9,0.35))] px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#ffce00] shadow-[0_0_14px_rgba(255,206,0,0.4)]"
                    >
                      <Trophy className="h-3 w-3" />
                      <span className="hidden sm:inline">Safe</span>
                    </motion.div>
                  ) : isCoop ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#ffce00]/50 bg-[#ffce00]/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#ffce00]">
                      <Trophy className="h-2.5 w-2.5" /> Coop
                    </span>
                  ) : (
                    <span className="rounded-md bg-black/45 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-slate-400">
                      L{idx + 1}
                    </span>
                  )}
                </div>

                {/* Center: Brushed-steel circular manhole multiplier shield OR hopping chicken */}
                <div className="relative z-20 flex h-24 w-full flex-col items-center justify-center">
                  {/* Brushed-steel manhole shield */}
                  <div
                    className={`relative flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 transition-all sm:h-16 sm:w-16 ${
                      isBust
                        ? 'border-[#ed4163] bg-[radial-gradient(circle_at_35%_30%,#4c1122,#1f070e_75%)] shadow-[0_0_24px_rgba(237,65,99,0.6)]'
                        : isCleared
                          ? 'border-[#00e701] bg-[radial-gradient(circle_at_35%_30%,#14452f,#082018_78%)] shadow-[0_0_20px_rgba(0,231,1,0.42)]'
                          : isNextUp
                            ? 'border-[#ffce00] bg-[radial-gradient(circle_at_30%_25%,#64748b,#334155_58%,#1e293b_100%)] shadow-[0_0_22px_rgba(255,206,0,0.48),inset_0_2px_4px_rgba(255,255,255,0.35)] group-hover:scale-105'
                            : 'border-[#475569] bg-[radial-gradient(circle_at_30%_25%,#475569,#273545_60%,#16202b_100%)] shadow-[inset_0_2px_3px_rgba(255,255,255,0.2),0_6px_14px_rgba(0,0,0,0.55)]'
                    }`}
                  >
                    {/* Manhole steel rivet ring */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-[3px] rounded-full border border-dashed border-white/20"
                    />
                    {isBust ? (
                      <Flame className="h-6 w-6 text-[#ff5c7c]" />
                    ) : isCleared && !isHeroHere ? (
                      <Check className="h-6 w-6 text-[#00e701]" strokeWidth={3} />
                    ) : (
                      <span
                        className={`text-[11px] font-black tabular-nums sm:text-xs ${
                          isNextUp ? 'text-[#fef08a]' : isCleared ? 'text-[#00e701]' : 'text-slate-100'
                        }`}
                      >
                        {multText}
                      </span>
                    )}
                  </div>

                  {/* Animated hopping character with parabolic jump arc + dust puff */}
                  <AnimatePresence>
                    {(isHeroHere || isBust) && (
                      <motion.div
                        key={`hopper-${idx}-${isBust ? 'bust' : 'safe'}`}
                        initial={
                          turbo
                            ? { opacity: 0, scale: 0.85 }
                            : { x: -38, y: -32, scale: 0.78, rotate: -10 }
                        }
                        animate={
                          isBust
                            ? { x: [0, -6, 6, -4, 0], y: [0, -14, 4], scale: [1, 1.12, 0.94] }
                            : { x: 0, y: [-28, 0, -4, 0], scale: [0.95, 1.06, 1], rotate: 0 }
                        }
                        transition={{ duration: turbo ? 0.14 : 0.42, ease: 'easeOut' }}
                        className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
                      >
                        {!isBust && <DustPuff />}
                        <ChickenHopperCanvas busted={isBust} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Bottom multiplier tag */}
                <span
                  className={`relative z-20 rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums sm:text-[11px] ${
                    isBust
                      ? 'bg-[#ed4163]/25 text-[#ff8fa3]'
                      : isCleared
                        ? 'bg-[#00e701]/20 text-[#00e701]'
                        : isNextUp
                          ? 'bg-[#ffce00] text-[#171204] shadow-[0_0_12px_rgba(255,206,0,0.45)]'
                          : 'bg-black/50 text-slate-300'
                  }`}
                >
                  {multText}
                </span>
              </button>
            )
          })}
        </div>

        {/* Bottom curb + optional Cash Out bar */}
        <div
          aria-hidden="true"
          className="h-2.5 w-full bg-[repeating-linear-gradient(90deg,#f59e0b_0_18px,#1e293b_18px_36px)] opacity-85"
        />
        {onCashOut && cashOutLabel && (
          <div className="border-t border-white/10 bg-[#0f212e] p-2.5">
            <button
              type="button"
              onClick={onCashOut}
              className="stake-cta-primary w-full rounded-xl py-2.5 text-xs font-black uppercase tracking-wider"
            >
              {cashOutLabel}
            </button>
          </div>
        )}
      </div>
    )
  }

  // Backwards-compatible Crystal Path variant (used by SnakesGame)
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[linear-gradient(180deg,#0f1d28_0%,#09131b_100%)] p-3.5 shadow-xl ${className ?? ''}`}
      style={style}
      aria-label="Crystal lane progression board"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {safeLanes.map((lane, index) => {
          const isCurrent = index === activeLane
          const isSafe = lane.status === 'safe'
          const isHazard = lane.status === 'hazard'
          const progressPct = Math.round(Math.min(1, Math.max(0, lane.progress ?? 0)) * 100)

          return (
            <button
              key={index}
              type="button"
              onClick={() => onLaneClick?.(index, lane)}
              className={`group relative flex flex-col gap-1.5 rounded-xl border px-3 py-2 text-left transition ${
                isCurrent
                  ? 'border-[#ffce00] bg-[#ffce00]/12 shadow-[0_0_18px_rgba(255,206,0,0.22)]'
                  : isHazard
                    ? 'border-[#ed4163]/55 bg-[#ed4163]/10'
                    : isSafe
                      ? 'border-[#00e701]/45 bg-[#00e701]/10'
                      : 'border-white/10 bg-[#0b151e]/80 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-white">
                  {isHazard ? (
                    <Flame className="h-3.5 w-3.5 text-[#ff5c7c]" />
                  ) : isSafe || isCurrent ? (
                    <ShieldCheck className={`h-3.5 w-3.5 ${isCurrent ? 'text-[#ffce00]' : 'text-[#00e701]'}`} />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-slate-500" />
                  )}
                  {lane.label ?? `Lane ${index + 1}`}
                </span>
                <span
                  className={`text-[10px] font-black uppercase ${
                    isCurrent
                      ? 'text-[#ffce00]'
                      : isHazard
                        ? 'text-[#ff8fa3]'
                        : isSafe
                          ? 'text-[#00e701]'
                          : 'text-slate-500'
                  }`}
                >
                  {isCurrent ? 'HERE' : isHazard ? 'VIPER' : isSafe ? 'CLEARED' : 'LOCKED'}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50">
                <motion.div
                  className="h-full rounded-full"
                  initial={false}
                  animate={{ width: `${progressPct}%` }}
                  style={{
                    backgroundColor: isHazard ? '#ed4163' : isCurrent ? '#ffce00' : '#00e701',
                  }}
                />
              </div>
            </button>
          )
        })}
      </div>

      {onCashOut && cashOutLabel && (
        <button
          type="button"
          onClick={onCashOut}
          className="stake-cta-primary mt-3 w-full rounded-xl py-2.5 text-xs font-black uppercase tracking-wider"
        >
          {cashOutLabel}
        </button>
      )}
    </div>
  )
}
