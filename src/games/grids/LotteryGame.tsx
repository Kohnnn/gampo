import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles, Tv } from 'lucide-react'
import confetti from 'canvas-confetti'
import type { BetResult } from '../../core/types'
import { nextRoll, shuffle } from '../../core/rng'
import { formatCredits, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { GridTileBoard, type GridTile, type GridTileKind } from '../../engines/grid'

const VAULT_CUTIN_MASCOT = '/assets/games/hosts/host-vault-win.webp?v=2120'
const NUMBERS = Array.from({ length: 49 }, (_, index) => index + 1)
const BASE_TIERS: ReadonlyArray<[string, number, number]> = [
  ['6 matches', 25, 6],
  ['5 matches', 5, 5],
  ['4 matches', 2, 4],
  ['3 matches', 1, 3],
  ['Bonus only', 1.5, 0],
]

// Deterministic bouncing balls inside the studio blower chamber
const DRUM_BALLS = [
  { num: 7, color: '#fbbf24', cx: 112, cy: 108, dx: 26, dy: -34, dur: 1.7, delay: 0.0 },
  { num: 14, color: '#38bdf8', cx: 162, cy: 122, dx: -32, dy: -28, dur: 1.5, delay: 0.15 },
  { num: 23, color: '#fb7185', cx: 204, cy: 102, dx: -24, dy: 30, dur: 1.85, delay: 0.08 },
  { num: 31, color: '#34d399', cx: 136, cy: 138, dx: 34, dy: -42, dur: 1.45, delay: 0.22 },
  { num: 42, color: '#c084fc', cx: 184, cy: 136, dx: -28, dy: -38, dur: 1.6, delay: 0.12 },
  { num: 9, color: '#f97316', cx: 96, cy: 126, dx: 30, dy: -24, dur: 1.75, delay: 0.28 },
  { num: 49, color: '#fde047', cx: 156, cy: 84, dx: 22, dy: 32, dur: 1.55, delay: 0.05 },
  { num: 18, color: '#22d3ee', cx: 218, cy: 124, dx: -36, dy: -20, dur: 1.65, delay: 0.19 },
  { num: 27, color: '#f43f5e', cx: 124, cy: 86, dx: 28, dy: 28, dur: 1.8, delay: 0.31 },
] as const

function detUnit(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
  return x - Math.floor(x)
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-lottery') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2)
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

/** 60fps Next-Gen HTML5 Canvas 3D Pressurized Glass Blower Sphere */
function StudioBlowerDrumCanvas({
  drawing,
  reducedMotion,
  latestBall,
}: {
  drawing: boolean
  reducedMotion: boolean
  latestBall: number | null
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stateRef = useRef({ drawing, reducedMotion })
  stateRef.current = { drawing, reducedMotion }
  const ejectFlashRef = useRef(0)
  const lastBallRef = useRef<number | null>(latestBall)
  const phaseTimeRef = useRef(0)
  const kickDrawRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (latestBall !== null && latestBall !== lastBallRef.current) {
      ejectFlashRef.current = 1
    }
    lastBallRef.current = latestBall
  }, [latestBall])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const LOGICAL_W = 320
    const LOGICAL_H = 192
    const CX = 160
    const CY = 96
    const SPHERE_R = 72

    // Precomputed deterministic vortex orbital parameters per ball
    const ballOrbits = DRUM_BALLS.map((ball, idx) => {
      const seed = ball.num * 71 + idx * 19
      return {
        num: ball.num,
        color: ball.color,
        baseX: ball.cx,
        baseY: ball.cy,
        orbitRx: 26 + detUnit(seed) * 28,
        orbitRy: 22 + detUnit(seed + 2) * 30,
        freqX: 1.55 + detUnit(seed + 5) * 1.15,
        freqY: 1.85 + detUnit(seed + 7) * 1.2,
        freqZ: 1.2 + detUnit(seed + 9) * 0.9,
        phaseX: detUnit(seed + 11) * Math.PI * 2,
        phaseY: detUnit(seed + 13) * Math.PI * 2,
        phaseZ: detUnit(seed + 17) * Math.PI * 2,
      }
    })

    // Deterministic pressurized air-vortex motes
    const airMotes = Array.from({ length: 22 }, (_, i) => {
      const seed = 401 + i * 29
      return {
        angleOffset: detUnit(seed) * Math.PI * 2,
        radiusFrac: 0.22 + detUnit(seed + 3) * 0.72,
        yOffset: detUnit(seed + 5),
        speed: 0.65 + detUnit(seed + 7) * 0.85,
        size: 1.1 + detUnit(seed + 9) * 1.4,
        isGold: i % 3 === 0,
      }
    })

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(200, Math.round(rect.width || LOGICAL_W))
      const cssH = Math.max(120, Math.round(rect.height || LOGICAL_H))
      const targetW = Math.round(cssW * dpr)
      const targetH = Math.round(cssH * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
    }

    syncSize()
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncSize)
      ro.observe(canvas)
    }

    let rafId = 0
    let lastTs = performance.now()

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now

      const { drawing: curDrawing, reducedMotion: curReduced } = stateRef.current
      if (!curReduced) {
        phaseTimeRef.current += dt * (curDrawing ? 2.55 : 0.45)
      }
      if (ejectFlashRef.current > 0) {
        ejectFlashRef.current = Math.max(0, ejectFlashRef.current - dt * 2.4)
      }

      const t = phaseTimeRef.current
      const fitScale = Math.min(canvas.width / LOGICAL_W, canvas.height / LOGICAL_H)
      const offsetX = (canvas.width - LOGICAL_W * fitScale) * 0.5
      const offsetY = (canvas.height - LOGICAL_H * fitScale) * 0.5
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(fitScale, 0, 0, fitScale, offsetX, offsetY)

      const makeGoldCollarGrad = (x0: number, x1: number) => {
        const g = ctx.createLinearGradient(x0, 0, x1, 0)
        g.addColorStop(0, '#78350f')
        g.addColorStop(0.28, '#fde047')
        g.addColorStop(0.5, '#fef9c3')
        g.addColorStop(0.74, '#d97706')
        g.addColorStop(1, '#78350f')
        return g
      }

      // 1. Studio stage ambient pedestal shadow & subtle golden glow
      const stageGlow = ctx.createRadialGradient(CX, CY, 34, CX, CY, 118)
      stageGlow.addColorStop(0, curDrawing ? 'rgba(56, 189, 248, 0.16)' : 'rgba(251, 191, 36, 0.1)')
      stageGlow.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = stageGlow
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H)

      // 2. Brushed-gold studio pedestal base
      ctx.beginPath()
      ctx.moveTo(104, 166)
      ctx.lineTo(216, 166)
      ctx.lineTo(234, 187)
      ctx.lineTo(86, 187)
      ctx.closePath()
      ctx.fillStyle = makeGoldCollarGrad(86, 234)
      ctx.fill()
      ctx.strokeStyle = '#fef08a'
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Pedestal beveled sheen strip
      ctx.beginPath()
      ctx.moveTo(108, 170)
      ctx.lineTo(212, 170)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Air-jet turbine nozzle housing
      roundedRectPath(ctx, 133, 155, 54, 13, 4)
      ctx.fillStyle = '#0f172a'
      ctx.fill()
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 1.4
      ctx.stroke()

      // Glowing turbine jet slits
      const jetPulse = curReduced ? 0.65 : 0.6 + 0.4 * Math.sin(now * (curDrawing ? 0.018 : 0.005))
      for (let v = 0; v < 5; v += 1) {
        const vx = 142 + v * 9
        ctx.fillStyle = curDrawing
          ? `rgba(56, 189, 248, ${(0.55 + 0.4 * jetPulse).toFixed(3)})`
          : 'rgba(251, 191, 36, 0.42)'
        ctx.fillRect(vx - 1.5, 158.5, 3, 6)
      }

      // 3. Top golden suction chute collar
      roundedRectPath(ctx, 141, 8, 38, 20, 6)
      ctx.fillStyle = makeGoldCollarGrad(141, 179)
      ctx.fill()
      ctx.strokeStyle = '#fef08a'
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Chute suction ring inner glow
      if (ejectFlashRef.current > 0 || curDrawing) {
        const chuteAlpha = Math.max(curDrawing ? 0.32 : 0, ejectFlashRef.current * 0.85)
        ctx.save()
        ctx.shadowColor = '#fde047'
        ctx.shadowBlur = 12
        ctx.fillStyle = `rgba(254, 249, 195, ${chuteAlpha.toFixed(3)})`
        ctx.beginPath()
        ctx.ellipse(CX, 24, 13, 3.5, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // 4. Outer brass-gold sphere mounting frame + dark crystal interior
      ctx.beginPath()
      ctx.arc(CX, CY, SPHERE_R + 2.5, 0, Math.PI * 2)
      const interiorGrad = ctx.createRadialGradient(CX - 18, CY - 24, 10, CX, CY, SPHERE_R + 4)
      interiorGrad.addColorStop(0, '#10203d')
      interiorGrad.addColorStop(0.55, '#081226')
      interiorGrad.addColorStop(1, '#040915')
      ctx.fillStyle = interiorGrad
      ctx.fill()
      ctx.strokeStyle = makeGoldCollarGrad(CX - SPHERE_R, CX + SPHERE_R)
      ctx.lineWidth = 4
      ctx.stroke()

      // Clipped crystal chamber interior: pressurized air vortex + 3D balls
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, SPHERE_R, 0, Math.PI * 2)
      ctx.clip()

      // Upward pressurized air-jet plume from bottom turbine nozzle
      const plumeGrad = ctx.createRadialGradient(CX, CY + 68, 4, CX, CY + 36, 74)
      plumeGrad.addColorStop(
        0,
        curDrawing ? `rgba(56, 189, 248, ${(0.34 + 0.14 * jetPulse).toFixed(3)})` : 'rgba(56, 189, 248, 0.1)',
      )
      plumeGrad.addColorStop(0.5, curDrawing ? 'rgba(251, 191, 36, 0.14)' : 'rgba(251, 191, 36, 0.04)')
      plumeGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = plumeGrad
      ctx.fillRect(CX - SPHERE_R, CY - SPHERE_R, SPHERE_R * 2, SPHERE_R * 2)

      // Swirling luminous cyan/gold pressurized air-vortex ribbons
      const ribbonSpin = curReduced ? 0.5 : t * (curDrawing ? 1.85 : 0.45)
      for (let r = 0; r < 3; r += 1) {
        const isGold = r === 1
        ctx.save()
        ctx.translate(CX, CY)
        ctx.rotate(ribbonSpin + (r * Math.PI * 2) / 3)
        ctx.beginPath()
        ctx.moveTo(-54, 18)
        ctx.bezierCurveTo(-18, -46, 26, 44, 56, -14)
        ctx.strokeStyle = isGold
          ? `rgba(251, 191, 36, ${(curDrawing ? 0.46 : 0.16).toFixed(3)})`
          : `rgba(56, 189, 248, ${(curDrawing ? 0.48 : 0.17).toFixed(3)})`
        ctx.lineWidth = curDrawing ? 2.4 : 1.6
        ctx.setLineDash([12, 9])
        ctx.lineDashOffset = curReduced ? 0 : -now * (curDrawing ? 0.08 : 0.015)
        ctx.stroke()
        ctx.restore()
      }

      // Rising pressurized air motes
      if (!curReduced) {
        for (let i = 0; i < airMotes.length; i += 1) {
          const m = airMotes[i]
          const yProg = (m.yOffset + t * m.speed * (curDrawing ? 0.42 : 0.1)) % 1
          const angle = m.angleOffset + t * m.speed * (curDrawing ? 2.4 : 0.6)
          const rCur = Math.sin(yProg * Math.PI) * (SPHERE_R - 8) * m.radiusFrac
          const mx = CX + Math.cos(angle) * rCur
          const my = CY + 62 - yProg * 124
          ctx.fillStyle = m.isGold
            ? `rgba(253, 224, 71, ${(curDrawing ? 0.55 : 0.22).toFixed(3)})`
            : `rgba(125, 211, 252, ${(curDrawing ? 0.58 : 0.22).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(mx, my, m.size, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      // Compute 3D vortex positions for all 9 glossy lottery balls and depth-sort (back -> front)
      const projected = ballOrbits.map((b) => {
        let bx: number
        let by: number
        let bz: number
        if (curReduced) {
          bx = b.baseX
          by = b.baseY
          bz = 0
        } else if (curDrawing) {
          const swirlX = Math.cos(t * b.freqX + b.phaseX) * b.orbitRx
          const swirlY = Math.sin(t * b.freqY + b.phaseY) * b.orbitRy
          bx = CX + swirlX
          by = CY + swirlY
          bz = Math.sin(t * b.freqZ + b.phaseZ)
        } else {
          // Gentle calm float when idle
          bx = b.baseX + Math.sin(t * 1.15 + b.phaseX) * 5.5
          by = b.baseY + Math.cos(t * 1.35 + b.phaseY) * 6.5
          bz = Math.sin(t * 0.8 + b.phaseZ) * 0.35
        }

        // Clamp strictly inside glass sphere cavity
        const dx = bx - CX
        const dy = by - CY
        const dist = Math.hypot(dx, dy)
        const maxDist = SPHERE_R - 14.5
        if (dist > maxDist && dist > 0.001) {
          bx = CX + (dx / dist) * maxDist
          by = CY + (dy / dist) * maxDist
        }

        return { num: b.num, color: b.color, x: bx, y: by, z: bz }
      })

      projected.sort((a, b) => a.z - b.z)

      // Draw each 3D-shaded glossy lottery ball
      for (let i = 0; i < projected.length; i += 1) {
        const b = projected[i]
        const depthScale = 0.88 + (b.z + 1) * 0.11 // 0.88..1.10
        const r = 11.8 * depthScale

        ctx.save()
        ctx.translate(b.x, b.y)

        // Subtle soft shadow underneath ball
        ctx.beginPath()
        ctx.arc(1.5, 2.2, r * 0.96, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.38)'
        ctx.fill()

        // 3D spherical shaded body
        const ballGrad = ctx.createRadialGradient(-r * 0.34, -r * 0.38, r * 0.12, 0, 0, r)
        ballGrad.addColorStop(0, '#ffffff')
        ballGrad.addColorStop(0.24, b.color)
        ballGrad.addColorStop(0.82, b.color)
        ballGrad.addColorStop(1, '#090d16')
        ctx.beginPath()
        ctx.arc(0, 0, r, 0, Math.PI * 2)
        ctx.fillStyle = ballGrad
        ctx.fill()

        // Soft rim tint
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)'
        ctx.lineWidth = 0.9
        ctx.stroke()

        // Bright white number medallion
        const medR = r * 0.54
        ctx.beginPath()
        ctx.arc(0, 0.3, medR, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'
        ctx.fill()

        // Crisp lottery number
        ctx.font = `900 ${(7.8 * depthScale).toFixed(1)}px Inter, system-ui, -apple-system, sans-serif`
        ctx.fillStyle = '#0f172a'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(b.num), 0, 0.6)

        // Glossy overhead studio specular highlight on sphere
        ctx.beginPath()
        ctx.ellipse(-r * 0.32, -r * 0.36, r * 0.28, r * 0.16, -0.55, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.62)'
        ctx.fill()

        ctx.restore()
      }

      ctx.restore() // End sphere clip

      // 5. Translucent 3D crystal glass refraction & overhead specular crescent
      const glassGrad = ctx.createRadialGradient(CX - 22, CY - 28, 6, CX, CY, SPHERE_R)
      glassGrad.addColorStop(0, 'rgba(255, 255, 255, 0.22)')
      glassGrad.addColorStop(0.42, 'rgba(56, 189, 248, 0.05)')
      glassGrad.addColorStop(0.84, 'rgba(15, 23, 42, 0.26)')
      glassGrad.addColorStop(0.95, 'rgba(56, 189, 248, 0.18)')
      glassGrad.addColorStop(1, 'rgba(251, 191, 36, 0.32)')
      ctx.beginPath()
      ctx.arc(CX, CY, SPHERE_R, 0, Math.PI * 2)
      ctx.fillStyle = glassGrad
      ctx.fill()

      // Curved overhead studio specular crescent
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, SPHERE_R - 11, -Math.PI * 0.84, -Math.PI * 0.42)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.56)'
      ctx.lineWidth = 3.2
      ctx.lineCap = 'round'
      ctx.stroke()

      // Subtle warm lower-right crystal rim bounce
      ctx.beginPath()
      ctx.arc(CX, CY, SPHERE_R - 8, Math.PI * 0.16, Math.PI * 0.38)
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.34)'
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.stroke()
      ctx.restore()

      if (!curReduced || ejectFlashRef.current > 0) {
        rafId = window.requestAnimationFrame(render)
      } else {
        rafId = 0
      }
    }

    const kickDraw = () => {
      if (!rafId) {
        lastTs = performance.now()
        rafId = window.requestAnimationFrame(render)
      }
    }
    kickDrawRef.current = kickDraw

    if (ro) {
      ro.disconnect()
      ro = new ResizeObserver(() => {
        syncSize()
        kickDraw()
      })
      ro.observe(canvas)
    }

    rafId = window.requestAnimationFrame(render)
    return () => {
      kickDrawRef.current = null
      if (rafId) window.cancelAnimationFrame(rafId)
      ro?.disconnect()
    }
  }, [])

  useEffect(() => {
    kickDrawRef.current?.()
  }, [drawing, reducedMotion, latestBall])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Live studio pressurized lottery ball blower drum"
      className="block h-[156px] w-full max-w-[320px] select-none sm:h-[176px]"
    />
  )
}

/** Responsive Animated Canvas Live Studio Ball Blower Drum */
function LiveBallBlowerDrum({
  drawing,
  revealedCount,
  latestBall,
  latestIsHit,
  latestIsBonus,
  reducedMotion,
}: {
  drawing: boolean
  revealedCount: number
  latestBall: number | null
  latestIsHit: boolean
  latestIsBonus: boolean
  reducedMotion: boolean
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border-2 border-amber-400/40 bg-[radial-gradient(ellipse_at_50%_18%,rgba(251,191,36,0.16)_0%,rgba(14,22,42,0.96)_52%,#070c18_100%)] px-4 py-3 shadow-[inset_0_1px_0_rgba(253,230,138,0.28),0_20px_46px_rgba(0,0,0,0.58)]">
      {/* Studio Stage Top Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/15 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-amber-200">
          <Tv className="h-3 w-3 text-amber-300" />
          Live Studio Blower Drum
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/45 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-200 tabular-nums">
          <span className={`h-2 w-2 rounded-full ${drawing ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-300'}`} />
          {drawing ? `Drawing Ball ${revealedCount}/7` : revealedCount === 7 ? 'Draw Settled' : 'Chamber Ready'}
        </span>
      </div>

      {/* Animated 3D Canvas Crystal Chamber */}
      <div className="relative mx-auto flex max-w-[340px] items-center justify-center">
        <StudioBlowerDrumCanvas
          drawing={drawing}
          reducedMotion={reducedMotion}
          latestBall={latestBall}
        />

        {/* Live Ejected Ball Spotlight Callout */}
        <AnimatePresence mode="wait">
          {latestBall !== null && (
            <motion.div
              key={`ejected-${latestBall}-${revealedCount}`}
              initial={{ scale: 0.4, y: 14, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.7, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 360, damping: 20 }}
              className={`absolute right-1 top-2 flex flex-col items-center rounded-xl border px-3 py-1.5 backdrop-blur ${
                latestIsHit
                  ? 'border-amber-300 bg-amber-400/20 shadow-[0_0_24px_rgba(251,191,36,0.55)]'
                  : latestIsBonus
                    ? 'border-amber-400/70 bg-amber-500/15'
                    : 'border-cyan-400/45 bg-slate-900/85'
              }`}
            >
              <span className="text-[9px] font-black uppercase tracking-wider text-amber-200">
                {latestIsHit ? 'MATCH!' : latestIsBonus ? 'BONUS' : `BALL #${revealedCount}`}
              </span>
              <span className="text-lg font-black text-white tabular-nums">{latestBall}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

export function LotteryGame() {
  const [stake, setStake] = useState(10)
  const [ticket, setTicket] = useState<number[]>([])
  const [bonus, setBonus] = useState<number | null>(null)
  const [bonusMode, setBonusMode] = useState(false)
  const [active, setActive] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [drawNumbers, setDrawNumbers] = useState<number[]>([])
  const [revealedCount, setRevealedCount] = useState(0)
  const [winBurst, setWinBurst] = useState<string | null>(null)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [message, setMessage] = useState('Choose six ticket numbers and one bonus ball.')
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const turboMode = useWalletStore((state) => state.turboMode)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const oddsMode = oddsModeStore((state) => state.mode)
  const tiers = useMemo(
    () =>
      BASE_TIERS.map(([label, mult, matchReq]) => ({
        label,
        multValue: oddsPayoutMultiplier(mult, 0.95, oddsMode),
        formatted: `${oddsPayoutMultiplier(mult, 0.95, oddsMode).toFixed(2)}×`,
        matchReq,
      })),
    [oddsMode],
  )
  const lastStakeRef = useRef(10)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const activeTicketRef = useRef<{ ticket: number[]; bonus: number | null }>({ ticket: [], bonus: null })
  const drawn = drawNumbers.slice(0, revealedCount)

  const liveMainMatches = useMemo(() => {
    const mainDrawn = drawn.slice(0, 6)
    return ticket.filter((n) => mainDrawn.includes(n)).length
  }, [drawn, ticket])

  const liveBonusHit = drawn.length >= 7 && bonus !== null && drawn[6] === bonus
  const latestBall = drawn.length > 0 ? drawn[drawn.length - 1] : null
  const latestIsBonus = drawn.length === 7
  const latestIsHit =
    latestBall !== null && (latestIsBonus ? bonus === latestBall : ticket.includes(latestBall))

  const cells = useMemo<GridTile[]>(
    () =>
      NUMBERS.map((number) => {
        const isDrawn = drawn.includes(number)
        const isSelected = ticket.includes(number) || bonus === number
        const kind: GridTileKind = isDrawn ? 'ball' : isSelected ? 'gem' : 'number'
        return {
          id: number,
          kind,
          value: number,
          label: String(number),
          revealed: true,
          accent: isDrawn && isSelected ? '#00e701' : isDrawn ? '#ffce00' : isSelected ? '#1475e1' : '#2f4553',
        }
      }),
    [bonus, drawn, ticket],
  )

  const finish = useCallback(
    (winning: number[]) => {
      const drawnMain = winning.slice(0, 6)
      const winningBonus = winning[6]
      const currentTicket = activeTicketRef.current.ticket.length === 6 ? activeTicketRef.current.ticket : ticket
      const currentBonus = activeTicketRef.current.bonus ?? bonus
      const matches = currentTicket.filter((number) => drawnMain.includes(number)).length
      const bonusHit = currentBonus !== null && currentBonus === winningBonus
      const baseMultiplier =
        matches >= 6 ? 25 : matches === 5 ? 5 : matches === 4 ? 2 : matches === 3 ? 1 : bonusHit ? 1.5 : 0
      const multiplier = baseMultiplier > 0 ? oddsPayoutMultiplier(baseMultiplier, 0.95, oddsMode) : 0
      const payout = round2(stake * multiplier)
      const net = round2(payout - stake)
      const bigWinThreshold = getBigWinThreshold('lottery')
      if (payout > 0) {
        creditReturn(payout, 'lottery', { matches, bonusHit, multiplier })
        setWinBurst(`${matches} Match${matches === 1 ? '' : 'es'}${bonusHit ? ' + Bonus' : ''} · +${formatCredits(payout)}`)
        if (multiplier >= 10) {
          setCutIn({
            id: `lottery-cutin-${Date.now()}`,
            title: `${multiplier.toFixed(1)}× STUDIO JACKPOT!`,
            subtitle: `${matches} Matched Balls${bonusHit ? ' + Bonus' : ''} · +${formatCredits(payout)}`,
            badge: 'GOLDEN DRAW',
            mascotSrc: VAULT_CUTIN_MASCOT,
            accentHex: '#fbbf24',
            secondaryHex: '#047857',
            durationMs: 920,
          })
        }
        if (multiplier >= bigWinThreshold) {
          setBigWin({ amount: payout, multiplier })
        } else {
          confetti({ particleCount: 90, spread: 75, origin: { y: 0.55 } })
        }
      } else {
        setWinBurst(null)
      }
      const result: BetResult = {
        id: `lottery-${Date.now()}`,
        game: 'lottery',
        stake,
        payout,
        net,
        multiplier,
        won: payout > 0,
        nonce: nextRoll('lottery:result').nonce,
        createdAt: Date.now(),
        meta: { matches, bonusHit, winningBonus },
      }
      setResults((previous) => [result, ...previous].slice(0, 10))
      setActive(false)
      setDrawing(false)
      setMessage(
        payout > 0
          ? `${matches} matches${bonusHit ? ' plus the bonus ball' : ''}! ${formatCredits(payout)} returned.`
          : 'Draw complete. Build a new ticket for the next studio draw.',
      )
      playSound(payout > 0 ? (multiplier >= bigWinThreshold ? 'bigwin' : 'win') : 'lose')
      triggerHaptic(payout > 0 ? (multiplier >= bigWinThreshold ? 'bigWin' : 'win') : 'tap')
      const resolve = autoResolveRef.current
      if (resolve) {
        autoResolveRef.current = null
        resolve({ profit: net, won: payout >= stake })
      }
    },
    [bonus, creditReturn, oddsMode, stake, ticket],
  )

  useEffect(() => {
    if (!drawing || drawNumbers.length < 7) return
    const timer = window.setTimeout(() => {
      const nextCount = revealedCount + 1
      setRevealedCount(nextCount)
      playSound('tick')
      if (nextCount >= 7) finish(drawNumbers)
    }, turboMode ? 55 : 260)
    return () => window.clearTimeout(timer)
  }, [drawNumbers, drawing, finish, revealedCount, turboMode])

  const toggleNumber = (number: number) => {
    if (active || drawing) return
    triggerHaptic('tap')
    if (bonusMode) {
      setBonus((current) => (current === number ? null : number))
      return
    }
    setTicket((current) =>
      current.includes(number) ? current.filter((value) => value !== number) : current.length >= 6 ? current : [...current, number],
    )
  }

  const quickPick = () => {
    if (active || drawing) return
    const picks = shuffle('lottery:quick-pick', NUMBERS)
    setTicket(picks.slice(0, 6).sort((a, b) => a - b))
    setBonus(picks[6])
    setBonusMode(false)
    playSound('click')
    triggerHaptic('tap')
  }

  const clearTicket = () => {
    if (active || drawing) return
    setTicket([])
    setBonus(null)
    setWinBurst(null)
    setMessage('Ticket cleared. Choose six numbers and one bonus ball.')
    playSound('click')
    triggerHaptic('tap')
  }

  const start = useCallback(
    (amount: number) => {
      if (active || drawing) return false
      let currentTicket = ticket
      let currentBonus = bonus
      if (currentTicket.length !== 6 || currentBonus === null) {
        const picks = shuffle('lottery:auto-pick', NUMBERS)
        currentTicket = picks.slice(0, 6).sort((a, b) => a - b)
        currentBonus = picks[6]
        setTicket(currentTicket)
        setBonus(currentBonus)
        setBonusMode(false)
      }
      const safeStake = Math.max(1, Math.min(amount, balance))
      if (!placeStake(safeStake, 'lottery')) return false
      setBigWin(null)
      lastStakeRef.current = safeStake
      activeTicketRef.current = { ticket: currentTicket, bonus: currentBonus }
      setWinBurst(null)
      setStake(safeStake)
      setDrawNumbers(shuffle('lottery:draw', NUMBERS).slice(0, 7))
      setRevealedCount(0)
      setActive(true)
      setDrawing(true)
      setMessage('Live ball blower in motion — balls revealing one by one.')
      playSound('spin')
      triggerHaptic('spinKick')
      return true
    },
    [active, balance, bonus, drawing, placeStake, ticket],
  )

  const handleAutoTick = useCallback(async () => {
    const amount = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!start(amount)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [start])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    start(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || (!active && !drawing))

  const meterProgressPct = Math.min(100, Math.round((liveMainMatches / 6) * 100))

  return (
    <GameWorkspace
      game="lottery"
      onPlay={(amount) => start(amount)}
      activeRound={active}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={oddsPayoutMultiplier(25, 0.95, oddsMode)}
      results={results}
      stake={stake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setStake(val)
      }}
      betDockChildren={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--text-secondary)]">Ticket</span>
            <strong className="font-black text-[var(--accent-gold)] tabular-nums">
              {ticket.length}/6 · B: {bonus ?? '—'}
            </strong>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={quickPick}
              disabled={active}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-xs font-extrabold text-[var(--accent-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
            >
              Quick Pick
            </button>
            <button
              type="button"
              onClick={clearTicket}
              disabled={active}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-input)] py-2 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              Clear
            </button>
          </div>
          <button
            type="button"
            onClick={() => setBonusMode((current) => !current)}
            disabled={active}
            className={`w-full rounded-lg border py-2 text-xs font-extrabold transition disabled:opacity-40 ${
              bonusMode
                ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
            }`}
          >
            {bonusMode ? 'Picking Bonus Ball…' : 'Select Bonus Ball'}
          </button>
        </div>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4 overflow-x-clip">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-amber-400/35 bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-bold text-[var(--text-secondary)] tabular-nums">
            Ticket {ticket.length}/6 · Bonus <strong className="text-[var(--accent-gold)]">{bonus ?? '—'}</strong>
          </span>

          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((item) => (
              <span
                key={item.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                  item.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                {item.multiplier.toFixed(1)}×
              </span>
            ))}
          </div>
        </div>

        {/* Live Studio Ball Blower Drum */}
        <LiveBallBlowerDrum
          drawing={drawing}
          revealedCount={revealedCount}
          latestBall={latestBall}
          latestIsHit={latestIsHit}
          latestIsBonus={latestIsBonus}
          reducedMotion={reducedMotion}
        />

        {/* Animated Drawn Ball Ribbon with Glowing Matched-Number Golden Spotlights */}
        <div
          className="relative flex min-h-[62px] flex-wrap items-center justify-center gap-2.5 overflow-hidden rounded-xl border border-amber-400/30 bg-[linear-gradient(180deg,rgba(17,24,39,0.92)_0%,rgba(9,14,24,0.96)_100%)] px-3 py-2.5"
          aria-live="polite"
        >
          <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-300/80">
            Drawn Balls
          </span>
          <AnimatePresence>
            {drawn.map((number, idx) => {
              const isBonusBall = idx === 6
              const isHit = isBonusBall ? bonus === number : ticket.includes(number)
              return (
                <motion.div
                  key={`${number}-${idx}`}
                  initial={{ opacity: 0, scale: 0.35, y: -14 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 18 }}
                  className="relative flex items-center justify-center"
                >
                  {/* Golden Spotlight Cone behind matched balls */}
                  {isHit && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-2 rounded-full bg-amber-300/45 blur-md"
                    />
                  )}
                  <span
                    className={`relative z-10 grid h-10 w-10 place-items-center rounded-full border-2 text-sm font-black tabular-nums ${
                      isHit
                        ? 'border-yellow-200 bg-gradient-to-b from-amber-300 via-yellow-400 to-amber-500 text-[#1b1203] shadow-[0_0_22px_rgba(251,191,36,0.9)]'
                        : isBonusBall
                          ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                          : 'border-cyan-400/55 bg-cyan-500/15 text-[var(--text-primary)]'
                    }`}
                  >
                    {number}
                  </span>
                </motion.div>
              )
            })}
          </AnimatePresence>
          {drawn.length === 0 && (
            <span className="text-xs font-semibold text-slate-400">Spin the blower drum to draw 6 balls + Bonus</span>
          )}
        </div>

        {/* Ticket Match Tier Progress Meter */}
        <div className="rounded-xl border border-amber-400/25 bg-[var(--bg-panel)]/90 px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold">
            <span className="text-amber-200">
              Ticket Match Tier Meter · {liveMainMatches}/6 Matched
              {liveBonusHit ? ' + BONUS HIT!' : ''}
            </span>
            <span className="text-xs font-black text-[var(--accent-primary)] tabular-nums">
              {meterProgressPct}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/55 p-[2px]">
            <motion.div
              animate={{ width: `${Math.max(liveBonusHit ? 18 : 0, meterProgressPct)}%` }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-yellow-400 shadow-[0_0_12px_rgba(251,191,36,0.7)]"
            />
          </div>
        </div>

        <GridTileBoard rows={7} columns={7} game="lottery" cells={cells} onTileClick={(index) => toggleNumber(index + 1)} cashOutLabel="" />

        <div className="flex h-9 items-center justify-center overflow-hidden">
          <AnimatePresence>
            {winBurst && !drawing && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-xl border border-amber-300/60 bg-amber-400/18 px-4 py-1.5 text-xs font-black text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.28)]"
              >
                <Sparkles className="h-4 w-4 text-amber-300" /> {winBurst}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {tiers.map((tier) => {
            const isTierActive =
              drawn.length > 0 &&
              ((tier.matchReq > 0 && liveMainMatches === tier.matchReq) ||
                (tier.matchReq === 0 && liveMainMatches < 3 && liveBonusHit))
            return (
              <div
                key={tier.label}
                className={`rounded-xl border p-2 text-center transition ${
                  isTierActive
                    ? 'border-amber-300 bg-amber-400/20 shadow-[0_0_18px_rgba(251,191,36,0.35)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]'
                }`}
              >
                <p className={`text-[10px] font-semibold ${isTierActive ? 'text-amber-200' : 'text-[var(--text-muted)]'}`}>
                  {tier.label}
                </p>
                <p className="mt-0.5 text-sm font-black text-[var(--accent-primary)] tabular-nums">{tier.formatted}</p>
              </div>
            )
          })}
        </div>

        <p className="text-center text-xs font-semibold text-[var(--text-secondary)]">{message}</p>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Quick Pick | Bonus | Draw CTA */}
      <div
        data-mobile-thumb-bar="lottery-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex items-center gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <button
          type="button"
          disabled={active || drawing}
          onClick={quickPick}
          className="flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-amber-400/45 bg-amber-400/15 px-3 py-2 text-xs font-extrabold text-amber-200 active:scale-[0.97] disabled:opacity-40"
        >
          Quick
        </button>
        <button
          type="button"
          disabled={active || drawing}
          onClick={() => {
            playSound('click')
            triggerHaptic('tap')
            setBonusMode((current) => !current)
          }}
          className={`flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border px-2.5 py-2 text-xs font-extrabold active:scale-[0.97] disabled:opacity-40 ${
            bonusMode
              ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
              : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
          }`}
        >
          B:{bonus ?? '—'}
        </button>
        <button
          type="button"
          disabled={active || drawing}
          onClick={() => start(readDockStake(stake))}
          className="gampo-cta-primary flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {drawing ? `Drawing ${revealedCount}/7` : `Draw (${ticket.length}/6) · ${formatCredits(stake)}`}
          </span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="lottery"
        gameTitle="Lottery"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
