import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Award, Flame, Sparkles, Target } from 'lucide-react'
import confetti from 'canvas-confetti'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { nextFloat } from '../../core/rng'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { oddsModeStore, oddsPayoutMultiplier, oddsWinChance } from '../../core/oddsModeStore'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult, GameSlug } from '../../core/types'

const game: GameSlug = 'darts'
const CUTIN_MASCOT_SRC = '/assets/games/hosts/host-gameshow-win.webp?v=2120'

const tiers = [
  { id: 'easy', label: 'Easy', ringLabel: 'Double Ring Zone', multiplier: 1.25, chance: 0.78, targetRadius: 118 },
  { id: 'med', label: 'Medium', ringLabel: 'Triple Ring Zone', multiplier: 2.1, chance: 0.46, targetRadius: 84 },
  { id: 'hard', label: 'Hard', ringLabel: 'Outer Bull Zone', multiplier: 4.2, chance: 0.23, targetRadius: 46 },
  { id: 'expert', label: 'Expert', ringLabel: 'VIP Bullseye', multiplier: 8.5, chance: 0.11, targetRadius: 22 },
] as const

const DARTBOARD_NUMBERS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5] as const

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-darts') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function detUnit(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
  return x - Math.floor(x)
}

interface DartSpark {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  color: string
}

function buildStaticDartboardLayer(sizePx: number): HTMLCanvasElement {
  const off = document.createElement('canvas')
  off.width = sizePx
  off.height = sizePx
  const ctx = off.getContext('2d')
  if (!ctx) return off

  const LOGICAL = 360
  const CX = 180
  const CY = 180
  const scale = sizePx / LOGICAL
  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  // 1. Brushed obsidian-gold outer championship bezel
  const cabinetGrad = ctx.createRadialGradient(CX - 28, CY - 34, 118, CX, CY, 176)
  cabinetGrad.addColorStop(0, '#1e293b')
  cabinetGrad.addColorStop(0.76, '#0b111c')
  cabinetGrad.addColorStop(0.93, '#1e293b')
  cabinetGrad.addColorStop(0.975, '#f59e0b')
  cabinetGrad.addColorStop(1, '#78350f')

  ctx.beginPath()
  ctx.arc(CX, CY, 175, 0, Math.PI * 2)
  ctx.fillStyle = cabinetGrad
  ctx.fill()

  // Outer brass bezel trim
  ctx.beginPath()
  ctx.arc(CX, CY, 173.5, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)'
  ctx.lineWidth = 2
  ctx.stroke()

  // Inner number-ring recessed channel
  ctx.beginPath()
  ctx.arc(CX, CY, 144, 0, Math.PI * 2)
  ctx.fillStyle = '#070c14'
  ctx.fill()

  // Subtle metallic number wire ring
  ctx.beginPath()
  ctx.arc(CX, CY, 159, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)'
  ctx.lineWidth = 1.2
  ctx.stroke()

  // 2. 20 Textured Sisal Bristle Sectors + Ruby/Emerald Double & Triple Rings
  const drawAnnularSector = (
    rInner: number,
    rOuter: number,
    startRad: number,
    endRad: number,
    fill: string | CanvasGradient,
  ) => {
    ctx.beginPath()
    ctx.arc(CX, CY, rOuter, startRad, endRad, false)
    ctx.arc(CX, CY, rInner, endRad, startRad, true)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }

  for (let idx = 0; idx < DARTBOARD_NUMBERS.length; idx += 1) {
    const startDeg = -99 + idx * 18
    const endDeg = startDeg + 18
    const startRad = (startDeg * Math.PI) / 180
    const endRad = (endDeg * Math.PI) / 180
    const midRad = ((startDeg + endDeg) * 0.5 * Math.PI) / 180
    const isEven = idx % 2 === 0

    // Sisal bristle bed radial gradient
    const bedGrad = ctx.createRadialGradient(CX, CY, 22, CX, CY, 142)
    if (isEven) {
      bedGrad.addColorStop(0, '#0c1320')
      bedGrad.addColorStop(0.55, '#111927')
      bedGrad.addColorStop(1, '#090e18')
    } else {
      bedGrad.addColorStop(0, '#273449')
      bedGrad.addColorStop(0.55, '#1d283a')
      bedGrad.addColorStop(1, '#141d2c')
    }
    drawAnnularSector(26, 140, startRad, endRad, bedGrad)

    // Subtle deterministic sisal fiber shading inside each sector
    ctx.save()
    ctx.beginPath()
    ctx.arc(CX, CY, 139, startRad, endRad, false)
    ctx.arc(CX, CY, 26, endRad, startRad, true)
    ctx.closePath()
    ctx.clip()
    for (let f = 0; f < 16; f += 1) {
      const seed = idx * 97 + f * 13
      const t = detUnit(seed)
      const fiberRad = startRad + t * (endRad - startRad)
      const r0 = 28 + detUnit(seed + 1) * 44
      const r1 = r0 + 36 + detUnit(seed + 2) * 52
      ctx.beginPath()
      ctx.moveTo(CX + Math.cos(fiberRad) * r0, CY + Math.sin(fiberRad) * r0)
      ctx.lineTo(CX + Math.cos(fiberRad) * Math.min(139, r1), CY + Math.sin(fiberRad) * Math.min(139, r1))
      ctx.strokeStyle = isEven
        ? `rgba(148, 163, 184, ${(0.025 + detUnit(seed + 3) * 0.035).toFixed(3)})`
        : `rgba(248, 250, 252, ${(0.035 + detUnit(seed + 3) * 0.045).toFixed(3)})`
      ctx.lineWidth = 0.85
      ctx.stroke()
    }
    ctx.restore()

    // Vibrant Ruby & Emerald Double Ring (128..140)
    const doubleGrad = ctx.createRadialGradient(CX, CY, 126, CX, CY, 141)
    if (isEven) {
      doubleGrad.addColorStop(0, '#be123c')
      doubleGrad.addColorStop(0.55, '#ef4444')
      doubleGrad.addColorStop(1, '#991b1b')
    } else {
      doubleGrad.addColorStop(0, '#047857')
      doubleGrad.addColorStop(0.55, '#00e701')
      doubleGrad.addColorStop(1, '#065f46')
    }
    drawAnnularSector(128, 140, startRad, endRad, doubleGrad)

    // Vibrant Ruby & Emerald Triple Ring (76..88)
    const tripleGrad = ctx.createRadialGradient(CX, CY, 74, CX, CY, 89)
    if (isEven) {
      tripleGrad.addColorStop(0, '#be123c')
      tripleGrad.addColorStop(0.55, '#ef4444')
      tripleGrad.addColorStop(1, '#991b1b')
    } else {
      tripleGrad.addColorStop(0, '#047857')
      tripleGrad.addColorStop(0.55, '#00e701')
      tripleGrad.addColorStop(1, '#065f46')
    }
    drawAnnularSector(76, 88, startRad, endRad, tripleGrad)

    // Glowing championship ring numbers
    const numX = CX + Math.cos(midRad) * 159
    const numY = CY + Math.sin(midRad) * 159
    ctx.save()
    ctx.font = '900 11.5px Inter, system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = 'rgba(251, 191, 36, 0.5)'
    ctx.shadowBlur = 5
    ctx.fillStyle = '#fef08a'
    ctx.fillText(String(DARTBOARD_NUMBERS[idx]), numX, numY)
    ctx.restore()
  }

  // 3. Metallic Outer Bull & Radiant Gold-Trimmed Bullseye
  const outerBullGrad = ctx.createRadialGradient(CX - 5, CY - 5, 4, CX, CY, 26)
  outerBullGrad.addColorStop(0, '#10b981')
  outerBullGrad.addColorStop(0.65, '#065f46')
  outerBullGrad.addColorStop(1, '#022c22')
  ctx.beginPath()
  ctx.arc(CX, CY, 26, 0, Math.PI * 2)
  ctx.fillStyle = outerBullGrad
  ctx.fill()

  const bullGrad = ctx.createRadialGradient(CX - 3, CY - 3, 1.5, CX, CY, 13)
  bullGrad.addColorStop(0, '#fb7185')
  bullGrad.addColorStop(0.5, '#ef4444')
  bullGrad.addColorStop(1, '#991b1b')
  ctx.beginPath()
  ctx.arc(CX, CY, 13, 0, Math.PI * 2)
  ctx.fillStyle = bullGrad
  ctx.fill()

  // 4. Raised Beveled Golden Metallic Spider Wires (shadow pass + brass pass + highlight)
  const wireRings = [140, 128, 88, 76, 26, 13]
  const strokeSpider = (dx: number, dy: number, color: string, width: number) => {
    ctx.save()
    ctx.translate(dx, dy)
    ctx.strokeStyle = color
    ctx.lineWidth = width

    for (let idx = 0; idx < 20; idx += 1) {
      const rad = ((-99 + idx * 18) * Math.PI) / 180
      ctx.beginPath()
      ctx.moveTo(CX + Math.cos(rad) * 26, CY + Math.sin(rad) * 26)
      ctx.lineTo(CX + Math.cos(rad) * 140, CY + Math.sin(rad) * 140)
      ctx.stroke()
    }
    for (const r of wireRings) {
      ctx.beginPath()
      ctx.arc(CX, CY, r, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }

  strokeSpider(1.1, 1.4, 'rgba(0, 0, 0, 0.72)', 2.2)
  strokeSpider(0, 0, '#d97706', 1.65)
  strokeSpider(-0.45, -0.45, 'rgba(254, 249, 195, 0.72)', 0.75)

  // Radiant gold center bullseye pin
  const centerPin = ctx.createRadialGradient(CX - 1, CY - 1, 0.5, CX, CY, 4.2)
  centerPin.addColorStop(0, '#ffffff')
  centerPin.addColorStop(0.45, '#fef08a')
  centerPin.addColorStop(1, '#b45309')
  ctx.beginPath()
  ctx.arc(CX, CY, 4, 0, Math.PI * 2)
  ctx.fillStyle = centerPin
  ctx.fill()

  // 5. Overhead stadium spotlight vignette
  const spotGrad = ctx.createRadialGradient(CX, CY - 64, 18, CX, CY, 185)
  spotGrad.addColorStop(0, 'rgba(254, 249, 195, 0.11)')
  spotGrad.addColorStop(0.48, 'rgba(251, 191, 36, 0.02)')
  spotGrad.addColorStop(0.84, 'rgba(2, 6, 18, 0.16)')
  spotGrad.addColorStop(1, 'rgba(2, 6, 18, 0.42)')
  ctx.beginPath()
  ctx.arc(CX, CY, 174, 0, Math.PI * 2)
  ctx.fillStyle = spotGrad
  ctx.fill()

  return off
}

function ChampionshipDartboardCanvas({
  targetRadius,
  tierId,
  tierLabel,
  throwing,
  hit,
  throwKey,
  dartCoords,
  reducedMotion,
  turboMode,
}: {
  targetRadius: number
  tierId: (typeof tiers)[number]['id']
  tierLabel: string
  throwing: boolean
  hit: number | null
  throwKey: number
  dartCoords: { x: number; y: number } | null
  reducedMotion: boolean
  turboMode: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const staticBoardRef = useRef<HTMLCanvasElement | null>(null)
  const flightStartRef = useRef<number>(0)
  const impactStartRef = useRef<number>(0)
  const lastThrowKeyRef = useRef<number>(0)
  const lastImpactKeyRef = useRef<number>(0)
  const sparksRef = useRef<DartSpark[]>([])
  const kickDrawRef = useRef<(() => void) | null>(null)

  const stateRef = useRef({
    targetRadius,
    tierId,
    throwing,
    hit,
    throwKey,
    dartCoords,
    reducedMotion,
    turboMode,
  })
  stateRef.current = {
    targetRadius,
    tierId,
    throwing,
    hit,
    throwKey,
    dartCoords,
    reducedMotion,
    turboMode,
  }

  // Track throw flight start
  useEffect(() => {
    if (throwKey > 0 && throwKey !== lastThrowKeyRef.current) {
      lastThrowKeyRef.current = throwKey
      flightStartRef.current = performance.now()
      sparksRef.current = []
    }
  }, [throwKey])

  // Trigger deterministic radial spark burst & shockwave when dart impacts
  useEffect(() => {
    const showImpact = !throwing && hit !== null && dartCoords !== null
    if (!showImpact || throwKey === 0 || throwKey === lastImpactKeyRef.current) return
    lastImpactKeyRef.current = throwKey
    impactStartRef.current = performance.now()

    if (reducedMotion) {
      sparksRef.current = []
      return
    }

    const isWin = hit > 0
    const count = isWin ? 30 : 18
    const burst: DartSpark[] = []
    for (let i = 0; i < count; i += 1) {
      const seed = throwKey * 149 + i * 23
      const angle = detUnit(seed) * Math.PI * 2
      const speed = 44 + detUnit(seed + 4) * (isWin ? 132 : 84)
      const color = isWin
        ? i % 3 === 0
          ? '#fef9c3'
          : i % 2 === 0
            ? '#00e701'
            : '#fbbf24'
        : i % 2 === 0
          ? '#f43f5e'
          : '#fda4af'
      burst.push({
        x: dartCoords.x,
        y: dartCoords.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.8 + detUnit(seed + 9) * 2.5,
        life: 0,
        maxLife: 0.4 + detUnit(seed + 13) * 0.42,
        color,
      })
    }
    sparksRef.current = burst
  }, [dartCoords, hit, reducedMotion, throwKey, throwing])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const LOGICAL = 360
    const CX = 180
    const CY = 180

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const cssSize = Math.max(200, Math.round(rect.width || 330))
      const px = Math.round(cssSize * dpr)
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px
        canvas.height = px
        staticBoardRef.current = buildStaticDartboardLayer(px)
      } else if (!staticBoardRef.current) {
        staticBoardRef.current = buildStaticDartboardLayer(px)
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

    const drawDart3D = (
      x: number,
      y: number,
      scale: number,
      tiltOffset: number,
      flightAccent: string,
      flightSecondary: string,
      shadowDist: number,
    ) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(scale, scale)

      // Cast shadow on sisal board
      ctx.beginPath()
      ctx.ellipse(4 + shadowDist * 0.55, 5 + shadowDist * 0.7, 7 + shadowDist * 0.14, 3.2, 0.25, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.max(0.22, 0.62 - shadowDist * 0.008).toFixed(3)})`
      ctx.fill()

      const tailX = 24 + tiltOffset
      const tailY = -31 - Math.abs(tiltOffset) * 0.3

      // Steel needle pin point
      ctx.beginPath()
      ctx.arc(0, 0, 3.6, 0, Math.PI * 2)
      ctx.fillStyle = '#fef9c3'
      ctx.fill()
      ctx.strokeStyle = '#090d14'
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Knurled gold-brass barrel shaft
      const barrelGrad = ctx.createLinearGradient(0, 0, tailX, tailY)
      barrelGrad.addColorStop(0, '#92400e')
      barrelGrad.addColorStop(0.25, '#fde047')
      barrelGrad.addColorStop(0.6, '#f59e0b')
      barrelGrad.addColorStop(1, '#78350f')
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(tailX, tailY)
      ctx.strokeStyle = barrelGrad
      ctx.lineWidth = 4.6
      ctx.lineCap = 'round'
      ctx.stroke()

      // Specular metallic highlight line along barrel
      ctx.beginPath()
      ctx.moveTo(2, -3)
      ctx.lineTo(tailX * 0.72, tailY * 0.72)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
      ctx.lineWidth = 1.1
      ctx.stroke()

      // Dual 3D angled neon championship flights
      ctx.beginPath()
      ctx.moveTo(tailX * 0.74, tailY * 0.74)
      ctx.lineTo(tailX + 12, tailY + 2)
      ctx.lineTo(tailX + 7, tailY - 12)
      ctx.lineTo(tailX - 5, tailY - 4)
      ctx.closePath()
      ctx.fillStyle = flightAccent
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.1
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(tailX * 0.68, tailY * 0.68)
      ctx.lineTo(tailX - 3, tailY - 12)
      ctx.lineTo(tailX + 10, tailY - 9)
      ctx.lineTo(tailX + 1, tailY + 3)
      ctx.closePath()
      ctx.fillStyle = flightSecondary
      ctx.fill()
      ctx.strokeStyle = '#fef08a'
      ctx.lineWidth = 0.9
      ctx.stroke()

      ctx.restore()
    }

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000))
      lastTs = now

      const {
        targetRadius: curR,
        tierId: curTier,
        throwing: curThrowing,
        hit: curHit,
        dartCoords: curCoords,
        reducedMotion: curReduced,
        turboMode: curTurbo,
      } = stateRef.current

      const showImpact = !curThrowing && curHit !== null && curCoords !== null
      const scale = canvas.width / LOGICAL
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, LOGICAL, LOGICAL)

      // 1. Blit pre-rendered championship bristle & brass-spider board
      if (staticBoardRef.current) {
        ctx.drawImage(staticBoardRef.current, 0, 0, LOGICAL, LOGICAL)
      }

      // 2. Glowing active difficulty target zone ring
      const pulse = curReduced ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0055)
      const zoneColor = showImpact && curHit && curHit > 0 ? '#00e701' : '#fbbf24'
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, curR, 0, Math.PI * 2)
      ctx.fillStyle = curThrowing
        ? 'rgba(251, 191, 36, 0.12)'
        : showImpact && curHit && curHit > 0
          ? 'rgba(0, 231, 1, 0.11)'
          : 'rgba(0, 231, 1, 0.055)'
      ctx.fill()

      ctx.shadowColor = zoneColor
      ctx.shadowBlur = 10 + pulse * 6
      ctx.strokeStyle = zoneColor
      ctx.lineWidth = showImpact ? 3.8 : 2.8
      if (curTier !== 'expert') {
        ctx.setLineDash([9, 5])
        if (!curReduced) {
          ctx.lineDashOffset = -(now * 0.025)
        }
      }
      ctx.stroke()
      ctx.restore()

      // 3. Impact shockwave ring & radial flash at exact dartCoords
      if (showImpact && curCoords) {
        const impactAge = (now - impactStartRef.current) / 1000
        const isWin = Boolean(curHit && curHit > 0)
        const waveP = curReduced ? 0.35 : Math.min(1, impactAge / 0.52)

        // Glowing impact bloom
        const flashAlpha = curReduced ? 0.45 : Math.max(0.18, 0.85 * (1 - waveP * 0.72))
        const flashGrad = ctx.createRadialGradient(curCoords.x, curCoords.y, 2, curCoords.x, curCoords.y, 34)
        flashGrad.addColorStop(
          0,
          isWin ? `rgba(0, 231, 1, ${flashAlpha.toFixed(3)})` : `rgba(239, 68, 68, ${flashAlpha.toFixed(3)})`,
        )
        flashGrad.addColorStop(
          0.55,
          isWin
            ? `rgba(251, 191, 36, ${(flashAlpha * 0.35).toFixed(3)})`
            : `rgba(244, 63, 94, ${(flashAlpha * 0.35).toFixed(3)})`,
        )
        flashGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
        ctx.beginPath()
        ctx.arc(curCoords.x, curCoords.y, 34, 0, Math.PI * 2)
        ctx.fillStyle = flashGrad
        ctx.fill()

        // Expanding shockwave ring
        if (!curReduced && impactAge < 0.58) {
          const fade = Math.max(0, 1 - impactAge / 0.58)
          ctx.save()
          ctx.beginPath()
          ctx.arc(curCoords.x, curCoords.y, 8 + waveP * 38, 0, Math.PI * 2)
          ctx.strokeStyle = isWin
            ? `rgba(0, 231, 1, ${(fade * 0.92).toFixed(3)})`
            : `rgba(244, 63, 94, ${(fade * 0.92).toFixed(3)})`
          ctx.lineWidth = 3.2 * fade + 0.8
          ctx.shadowColor = isWin ? '#00e701' : '#f43f5e'
          ctx.shadowBlur = 12
          ctx.stroke()
          ctx.restore()
        } else {
          ctx.beginPath()
          ctx.arc(curCoords.x, curCoords.y, 16, 0, Math.PI * 2)
          ctx.strokeStyle = isWin ? 'rgba(0, 231, 1, 0.55)' : 'rgba(244, 63, 94, 0.55)'
          ctx.lineWidth = 2
          ctx.stroke()
        }
      }

      // 4. Animated 3D Flying Dart Trajectory with Motion Streak OR Stuck Pin
      if (curCoords && (curThrowing || showImpact)) {
        if (curThrowing && !curReduced) {
          const flightDuration = curTurbo ? 230 : 600
          const rawT = Math.min(1, (now - flightStartRef.current) / flightDuration)
          const easeT = 1 - Math.pow(1 - rawT, 2.4)
          const startX = CX + (curCoords.x - CX) * 0.18
          const startY = 352
          const arcLift = Math.sin(easeT * Math.PI) * 44
          const curX = startX + (curCoords.x - startX) * easeT
          const curY = startY + (curCoords.y - startY) * easeT - arcLift
          const curScale = 1.95 - 0.95 * easeT
          const altitude = (1 - easeT) * 34 + arcLift * 0.4

          // Luminous motion streak ribbon behind flying dart
          ctx.save()
          const streakGrad = ctx.createLinearGradient(startX, startY, curX, curY)
          streakGrad.addColorStop(0, 'rgba(251, 191, 36, 0)')
          streakGrad.addColorStop(0.55, 'rgba(251, 191, 36, 0.28)')
          streakGrad.addColorStop(1, 'rgba(254, 249, 195, 0.85)')
          ctx.beginPath()
          ctx.moveTo(
            startX + (curCoords.x - startX) * Math.max(0, easeT - 0.35),
            startY + (curCoords.y - startY) * Math.max(0, easeT - 0.35) - Math.sin(Math.max(0, easeT - 0.35) * Math.PI) * 44,
          )
          ctx.quadraticCurveTo(curX + 6, curY + 18, curX, curY)
          ctx.strokeStyle = streakGrad
          ctx.lineWidth = 4.5 * (1 - easeT * 0.45)
          ctx.lineCap = 'round'
          ctx.stroke()
          ctx.restore()

          drawDart3D(curX, curY, curScale, (1 - easeT) * 8, '#fbbf24', '#f59e0b', altitude)
        } else {
          // Stuck dart with subtle damped impact vibration
          const impactAge = (now - impactStartRef.current) / 1000
          const wobble =
            !curReduced && impactAge < 0.36
              ? Math.sin(impactAge * 58) * Math.exp(-impactAge * 10) * 5.2
              : 0
          const isWin = Boolean(curHit && curHit > 0)
          drawDart3D(
            curCoords.x,
            curCoords.y,
            1,
            wobble,
            isWin ? '#00e701' : '#f43f5e',
            isWin ? '#22c55e' : '#ef4444',
            0,
          )
        }
      }

      // 5. Radial Impact Spark Burst
      const sparks = sparksRef.current
      if (sparks.length > 0) {
        let alive = 0
        ctx.save()
        for (let i = 0; i < sparks.length; i += 1) {
          const sp = sparks[i]
          sp.life += dt
          if (sp.life < sp.maxLife) {
            sp.vx *= Math.pow(0.14, dt)
            sp.vy *= Math.pow(0.14, dt)
            sp.vy += 42 * dt
            sp.x += sp.vx * dt
            sp.y += sp.vy * dt
            const alpha = Math.max(0, 1 - sp.life / sp.maxLife)
            ctx.globalAlpha = alpha
            ctx.fillStyle = sp.color
            ctx.shadowColor = sp.color
            ctx.shadowBlur = 7
            ctx.beginPath()
            ctx.arc(sp.x, sp.y, sp.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2)
            ctx.fill()
            sparks[alive] = sp
            alive += 1
          }
        }
        sparks.length = alive
        ctx.restore()
      }

      if (!curReduced || curThrowing || sparks.length > 0) {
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
  }, [targetRadius, tierId, throwing, hit, throwKey, dartCoords, reducedMotion, turboMode])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`VIP Neon Championship Dartboard, ${tierLabel} target zone`}
      className="block aspect-square h-auto w-full select-none"
    />
  )
}

// Deterministic visual landing coordinate derived strictly from throwKey + outcome
function resolveDartImpactCoords(
  throwKey: number,
  targetRadius: number,
  won: boolean,
  tierId: (typeof tiers)[number]['id'],
): { x: number; y: number } {
  const goldenAngleRad = ((throwKey * 137.508) % 360) * (Math.PI / 180)
  const frac = ((throwKey * 37) % 100) / 100
  if (won) {
    const r = tierId === 'expert' ? frac * 9 : Math.max(8, targetRadius * (0.32 + frac * 0.52))
    return { x: 180 + Math.cos(goldenAngleRad) * r, y: 180 + Math.sin(goldenAngleRad) * r }
  }
  const missRadius = Math.min(144, Math.max(targetRadius + 16, 128 + frac * 14))
  return { x: 180 + Math.cos(goldenAngleRad) * missRadius, y: 180 + Math.sin(goldenAngleRad) * missRadius }
}

export function DartsGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)

  const effectiveTiers = useMemo(
    () =>
      tiers.map((item) => ({
        ...item,
        multiplier: oddsPayoutMultiplier(item.multiplier, 0.96, oddsMode),
        chance: oddsWinChance(item.chance, oddsMode),
      })),
    [oddsMode],
  )

  const [tierId, setTierId] = useState<(typeof tiers)[number]['id']>('med')
  const [dockStake, setDockStake] = useState(10)
  const [throwing, setThrowing] = useState(false)
  const [hit, setHit] = useState<number | null>(null)
  const [hitOutcome, setHitOutcome] = useState<boolean | null>(null)
  const [throwKey, setThrowKey] = useState(0)
  const [winStreak, setWinStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [lastPayout, setLastPayout] = useState(0)
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)
  const [results, setResults] = useState<BetResult[]>([])

  useEffect(() => {
    if (!bigWin) return undefined
    const timer = window.setTimeout(() => setBigWin(null), 2600)
    return () => window.clearTimeout(timer)
  }, [bigWin])

  const lastStakeRef = useRef(10)
  const timerRef = useRef<number | null>(null)
  const tier = effectiveTiers.find((item) => item.id === tierId) ?? effectiveTiers[1]

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const executeThrow = useCallback(
    (stake: number): Promise<{ profit: number; won: boolean }> => {
      if (throwing || !placeStake(stake, game)) {
        return Promise.resolve({ profit: 0, won: false })
      }
      lastStakeRef.current = stake
      setDockStake(stake)
      setBigWin(null)
      setCutIn(null)
      const success = nextFloat(`darts:${tier.id}:hit:${Date.now()}`) < tier.chance
      setHit(null)
      setHitOutcome(success)
      setThrowKey((k) => k + 1)
      setThrowing(true)
      playSound('deal')
      triggerHaptic('spinKick')

      const flightMs = turboMode ? 240 : 620
      return new Promise((resolve) => {
        timerRef.current = window.setTimeout(() => {
          setThrowing(false)
          const payout = success ? round2(stake * tier.multiplier) : 0
          const net = round2(payout - stake)
          if (payout > 0) creditReturn(payout, game, { tier: tier.id, multiplier: tier.multiplier })
          setHit(success ? tier.multiplier : 0)
          setLastPayout(payout)
          if (success) {
            setWinStreak((prev) => {
              const next = prev + 1
              setBestStreak((best) => Math.max(best, next))
              return next
            })
          } else {
            setWinStreak(0)
          }
          playSound(success ? (tier.id === 'expert' || tier.id === 'hard' ? 'bigwin' : 'win') : 'lose')

          const isBullseyeHit = success && tier.id === 'expert'
          if (success && (isBullseyeHit || tier.multiplier >= 10)) {
            setCutIn({
              id: `darts-cutin-${Date.now()}`,
              title: isBullseyeHit ? `BULLSEYE ${formatMultiplier(tier.multiplier)}` : `CHAMPION HIT ${formatMultiplier(tier.multiplier)}`,
              subtitle: `VIP NEON DARTBOARD · +${formatCredits(payout)}`,
              badge: isBullseyeHit ? 'DEAD CENTER' : 'PRECISION STRIKE',
              mascotSrc: CUTIN_MASCOT_SRC,
              accentHex: '#fbbf24',
              secondaryHex: '#064e3b',
            })
          }

          if (success && tier.multiplier >= getBigWinThreshold('darts')) {
            setBigWin({ amount: payout, multiplier: tier.multiplier })
            triggerHaptic('bigWin')
          } else if (success) {
            triggerHaptic('win')
            if (tier.multiplier >= 4 && !reducedMotion) {
              confetti({ particleCount: 80, spread: 70, origin: { y: 0.55 } })
            }
          } else {
            triggerHaptic('slamStop')
          }

          const result: BetResult = {
            id: `darts-${Date.now()}`,
            game,
            stake,
            payout,
            net,
            multiplier: success ? tier.multiplier : 0,
            won: success,
            createdAt: Date.now(),
            meta: { tier: tier.id, chance: tier.chance },
          }
          setResults((items) => [result, ...items].slice(0, 12))
          resolve({ profit: net, won: success })
        }, flightMs)
      })
    },
    [creditReturn, placeStake, reducedMotion, throwing, tier, turboMode],
  )

  const onPlay = useCallback(
    (stake: number) => {
      void executeThrow(stake)
    },
    [executeThrow],
  )

  const onAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return executeThrow(stake)
  }, [executeThrow])

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    onPlay(readDockStake(lastStakeRef.current))
  }, Boolean(bigWin) || !throwing)

  const dartCoords = useMemo(() => {
    if (throwKey === 0 || hitOutcome === null) return null
    return resolveDartImpactCoords(throwKey, tier.targetRadius, hitOutcome, tier.id)
  }, [hitOutcome, throwKey, tier.id, tier.targetRadius])

  const showImpact = !throwing && hit !== null && dartCoords !== null

  return (
    <GameWorkspace
      game={game}
      onPlay={onPlay}
      supportsAuto
      onAutoTick={onAutoTick}
      activeRound={throwing}
      expectedMultiplier={tier.multiplier}
      results={results}
      stake={dockStake}
      onStakeChange={(val) => {
        lastStakeRef.current = val
        setDockStake(val)
      }}
      betDockChildren={
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[var(--text-secondary)]">Target Ring Difficulty</span>
          <div className="grid grid-cols-2 gap-1.5">
            {effectiveTiers.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={throwing}
                onClick={() => {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                  triggerHaptic('tap')
                }}
                className={`rounded-lg border px-2.5 py-2 text-left text-xs font-bold transition ${
                  tier.id === item.id
                    ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-white'
                } disabled:opacity-45`}
              >
                <div className="flex items-center justify-between">
                  <span>{item.label}</span>
                  <span className="tabular-nums">{item.multiplier}×</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="mx-auto w-full max-w-3xl space-y-3.5 overflow-x-clip">
        {/* Recent Throws Strip + Hit Streak Badge */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-[var(--bg-panel)] px-3.5 py-1 text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
              <Target className="h-3.5 w-3.5 text-amber-300" />
              {tier.label} · {tier.multiplier.toFixed(2)}× ({Math.round(tier.chance * 100)}%)
            </span>
            <motion.span
              key={`darts-streak-${winStreak}`}
              initial={reducedMotion ? false : { scale: 0.86 }}
              animate={{ scale: 1 }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-black tabular-nums ${
                winStreak > 0
                  ? 'border-amber-400/75 bg-amber-400/20 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.32)]'
                  : 'border-white/12 bg-black/35 text-slate-400'
              }`}
            >
              <Flame className={`h-3 w-3 ${winStreak > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
              Streak: {winStreak}
              {bestStreak > 1 && <span className="text-[10px] opacity-75">· Best {bestStreak}</span>}
            </motion.span>
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {results.slice(0, 7).map((r) => (
              <span
                key={r.id}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-black tabular-nums ${
                  r.won
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)]'
                    : 'border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                }`}
              >
                {r.won ? `${r.multiplier.toFixed(2)}×` : '0×'}
              </span>
            ))}
          </div>
        </div>

        {/* Difficulty Tier Selector Cards */}
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {effectiveTiers.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => {
                if (!throwing) {
                  setTierId(item.id)
                  setHit(null)
                  setHitOutcome(null)
                  playSound('click')
                  triggerHaptic('tap')
                }
              }}
              className={`rounded-xl border p-2.5 text-left transition ${
                tier.id === item.id
                  ? 'border-amber-300 bg-amber-400/15 shadow-[0_0_20px_rgba(251,191,36,0.22)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-amber-400/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-white">{item.label}</span>
                <span className="text-[10px] font-bold text-slate-400 tabular-nums">{Math.round(item.chance * 100)}%</span>
              </div>
              <div className="mt-0.5 text-[10px] font-semibold text-amber-200/80">{item.ringLabel}</div>
              <div className="mt-1 text-lg font-black text-amber-300 tabular-nums">
                {item.multiplier.toFixed(2)}×
              </div>
            </button>
          ))}
        </div>

        {/* VIP Neon Championship Canvas Dartboard Stage */}
        <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-3xl border border-amber-400/35 bg-[radial-gradient(circle_at_50%_45%,rgba(251,191,36,0.14),rgba(7,12,20,0.96)_68%)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.62)] sm:p-5">
          {/* Hit-Multiplier Ribbon */}
          <div className="mb-3 flex w-full max-w-md items-center justify-between rounded-full border border-amber-400/30 bg-black/55 px-4 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-black uppercase tracking-wider text-amber-200">
              <Award className="h-3.5 w-3.5 text-amber-300" />
              VIP Championship Board
            </span>
            <span className="font-black text-[#00e701] tabular-nums">
              {tier.ringLabel} · {tier.multiplier.toFixed(2)}×
            </span>
          </div>

          <div className="relative mx-auto w-full max-w-[330px]">
            {/* Crisp Outer Impact Flash Ring on Dart Reveal */}
            <AnimatePresence>
              {showImpact && !reducedMotion && (
                <motion.span
                  key={`dart-outer-ring-${throwKey}`}
                  aria-hidden="true"
                  initial={{ scale: 0.72, opacity: 0.95 }}
                  animate={{ scale: 1.18, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.55, ease: 'easeOut' }}
                  className={`pointer-events-none absolute inset-1 z-20 rounded-full border-4 ${
                    hit && hit > 0
                      ? 'border-[#00e701] shadow-[0_0_36px_rgba(0,231,1,0.75)]'
                      : 'border-rose-500 shadow-[0_0_30px_rgba(244,63,94,0.65)]'
                  }`}
                />
              )}
            </AnimatePresence>
            <ChampionshipDartboardCanvas
              targetRadius={tier.targetRadius}
              tierId={tier.id}
              tierLabel={tier.label}
              throwing={throwing}
              hit={hit}
              throwKey={throwKey}
              dartCoords={dartCoords}
              reducedMotion={reducedMotion}
              turboMode={turboMode}
            />
          </div>

          {/* Animated Hit-Multiplier Ribbon Overlay */}
          <AnimatePresence mode="wait">
            {showImpact && (
              <motion.div
                key={`ribbon-${throwKey}`}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                className={`mt-3 inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-black uppercase tracking-wider shadow-lg ${
                  hit && hit > 0
                    ? 'border-[#00e701] bg-[#00e701]/20 text-[#00e701] shadow-[0_0_24px_rgba(0,231,1,0.35)]'
                    : 'border-rose-400/60 bg-rose-500/18 text-rose-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                {hit && hit > 0
                  ? `${tier.id === 'expert' ? 'BULLSEYE!' : 'TARGET HIT!'} ${formatMultiplier(hit)} · +${formatCredits(lastPayout)}`
                  : 'OFF TARGET · 0.00×'}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Live Telemetry Bar */}
        <AnimatePresence mode="wait">
          <motion.div
            key={`${throwing}-${hit}`}
            initial={{ opacity: 0.7 }}
            animate={{ opacity: 1 }}
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
              hit && hit > 0
                ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]'
                : 'border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
            }`}
          >
            <span className="font-bold">
              {throwing
                ? 'Dart in flight toward target ring…'
                : hit === null
                  ? `${tier.label} (${tier.ringLabel}) armed — throw from the dock`
                  : hit > 0
                    ? `Target Struck! ${hit.toFixed(2)}× (+${formatCredits(lastPayout)})`
                    : 'Dart landed outside the target zone'}
            </span>
            <span className="font-extrabold text-[var(--accent-gold)] tabular-nums">
              {Math.round(tier.chance * 100)}% zone
            </span>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Sticky Mobile Thumb Action Bar (< md): Ring Difficulty + Throw Dart CTA */}
      <div
        data-mobile-thumb-bar="darts-actions"
        className="sticky bottom-0 z-30 mt-2.5 flex flex-col gap-1.5 rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
      >
        <div className="grid grid-cols-4 gap-1">
          {effectiveTiers.map((item) => (
            <button
              key={`mobile-tier-${item.id}`}
              type="button"
              disabled={throwing}
              onClick={() => {
                setTierId(item.id)
                setHit(null)
                setHitOutcome(null)
                playSound('click')
                triggerHaptic('tap')
              }}
              className={`min-h-[34px] rounded-xl border px-1.5 py-1 text-[10px] font-black transition active:scale-[0.97] disabled:opacity-45 ${
                tier.id === item.id
                  ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={throwing}
          onClick={() => onPlay(readDockStake(dockStake))}
          className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-wider active:scale-[0.98] disabled:opacity-45"
        >
          <Target className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {throwing ? 'In Flight…' : `Throw (${tier.multiplier.toFixed(2)}×) · ${formatCredits(dockStake)}`}
          </span>
        </button>
      </div>

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="darts"
        gameTitle="Darts"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
