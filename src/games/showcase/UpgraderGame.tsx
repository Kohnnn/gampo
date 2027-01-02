import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowLeftRight,
  Check,
  Coins,
  Crosshair,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react'
import type { BetResult, CaseDrop } from '../../core/types'
import { nextRange, nextRoll } from '../../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { useWalletStore } from '../../core/walletStore'
import {
  WEAR_BANDS,
  WEAR_META,
  buildArmoryCatalog,
  formatFloatWear,
  loadCsPricesIndex,
  loadCustomCases,
  loadOfficialCases,
  rolledDropToCaseDrop,
  type ArmorySkinEntry,
  type RolledSkinDrop,
} from '../../core/csEconomy'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { useGameSpacebar } from '../../core/useGameSpacebar'

type RadarMode = 'under' | 'over'
type CatalogFilter = 'all' | '1.5x' | '2x' | '5x' | '10x' | 'knives' | 'covert' | 'gems'

const FILTER_PILLS: ReadonlyArray<{ id: CatalogFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: '1.5x', label: '1.5×' },
  { id: '2x', label: '2×' },
  { id: '5x', label: '5×' },
  { id: '10x', label: '10×' },
  { id: 'knives', label: 'Knives ★' },
  { id: 'covert', label: 'Covert' },
  { id: 'gems', label: 'Doppler Gems' },
]

const GEM_PHASES = new Set(['Ruby', 'Sapphire', 'Emerald', 'Black Pearl'])

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5)
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

const WEAPON_FALLBACK_SRC = '/assets/games/covers/cases.webp'

function detUnit(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
  return x - Math.floor(x)
}

function dropImage(drop: CaseDrop): string {
  const meta = drop.meta as Record<string, unknown> | undefined
  return typeof meta?.image === 'string' ? meta.image : ''
}

function dropWearShort(drop: CaseDrop): string {
  const meta = drop.meta as Record<string, unknown> | undefined
  return typeof meta?.wearShort === 'string' ? meta.wearShort : 'FT'
}

function dropColor(drop: CaseDrop): string {
  const meta = drop.meta as Record<string, unknown> | undefined
  return typeof meta?.color === 'string' ? meta.color : '#8847ff'
}

function dropValueGc(drop: CaseDrop): number {
  const val = Number(drop.value ?? (drop.meta as Record<string, unknown> | undefined)?.valueGc ?? 0)
  return Number.isFinite(val) && val > 0 ? round2(val) : 0
}

function phaseBadgeStyle(phase?: string): string {
  if (phase === 'Ruby') return 'bg-rose-500/20 text-rose-300 border-rose-400/50'
  if (phase === 'Sapphire') return 'bg-blue-500/20 text-blue-300 border-blue-400/50'
  if (phase === 'Emerald') return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
  if (phase === 'Black Pearl') return 'bg-purple-500/20 text-purple-300 border-purple-400/50'
  return 'bg-sky-500/20 text-sky-300 border-sky-400/40'
}

function handleSkinImageError(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget
  if (img.dataset.fallbackApplied === '1') return
  img.dataset.fallbackApplied = '1'
  img.src = WEAPON_FALLBACK_SRC
}

interface RadarSpark {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  color: string
}

function UpgraderRadarCanvas({
  winChance,
  mode,
  pointerAngle,
  spinning,
  outcome,
  outcomeKey,
  reducedMotion,
}: {
  winChance: number
  mode: RadarMode
  pointerAngle: number
  spinning: boolean
  outcome: 'idle' | 'win' | 'miss'
  outcomeKey: number
  reducedMotion: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stateRef = useRef({
    winChance,
    mode,
    pointerAngle,
    spinning,
    outcome,
    reducedMotion,
  })
  const sonarAngleRef = useRef(0)
  const prevPointerRef = useRef(pointerAngle)
  const trailStrengthRef = useRef(0)
  const burstProgressRef = useRef(1)
  const burstTypeRef = useRef<'none' | 'win' | 'miss'>('none')
  const sparksRef = useRef<RadarSpark[]>([])
  const lastOutcomeKeyRef = useRef(outcomeKey)
  const kickDrawRef = useRef<(() => void) | null>(null)

  stateRef.current = {
    winChance,
    mode,
    pointerAngle,
    spinning,
    outcome,
    reducedMotion,
  }

  // Trigger deterministic radial spark-lock burst on win or crimson impact flash on miss
  useEffect(() => {
    if (outcomeKey === lastOutcomeKeyRef.current) return
    lastOutcomeKeyRef.current = outcomeKey
    if (outcome === 'idle') return

    burstTypeRef.current = outcome
    burstProgressRef.current = 0

    if (reducedMotion) {
      sparksRef.current = []
      burstProgressRef.current = 1
      return
    }

    const rad = ((pointerAngle - 90) * Math.PI) / 180
    const originX = 140 + Math.cos(rad) * 107
    const originY = 140 + Math.sin(rad) * 107
    const count = outcome === 'win' ? 28 : 18
    const nextSparks: RadarSpark[] = []
    for (let i = 0; i < count; i += 1) {
      const seed = outcomeKey * 131 + i * 17
      const angle = detUnit(seed) * Math.PI * 2
      const speed = 38 + detUnit(seed + 3) * (outcome === 'win' ? 112 : 76)
      const palette =
        outcome === 'win'
          ? i % 3 === 0
            ? '#fef9c3'
            : i % 2 === 0
              ? '#00e701'
              : '#6ee7b7'
          : i % 2 === 0
            ? '#de4c41'
            : '#fda4af'
      nextSparks.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.6 + detUnit(seed + 7) * 2.4,
        life: 0,
        maxLife: 0.42 + detUnit(seed + 11) * 0.38,
        color: palette,
      })
    }
    sparksRef.current = nextSparks
  }, [outcome, outcomeKey, pointerAngle, reducedMotion])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const LOGICAL = 280
    const CX = 140
    const CY = 140

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(160, Math.round(rect.width || LOGICAL))
      const cssH = Math.max(160, Math.round(rect.height || LOGICAL))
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

      const {
        winChance: curChance,
        mode: curMode,
        pointerAngle: curAngle,
        spinning: curSpinning,
        outcome: curOutcome,
        reducedMotion: curReduced,
      } = stateRef.current

      // Estimate angular speed for dynamic motion trail
      const rawDelta = curAngle - prevPointerRef.current
      prevPointerRef.current = curAngle
      const instantSpeed = Math.abs(rawDelta) / Math.max(dt, 0.016)
      const targetTrail = curReduced
        ? 0
        : curSpinning
          ? clamp(instantSpeed / 420, 0.14, 1)
          : 0
      trailStrengthRef.current += (targetTrail - trailStrengthRef.current) * Math.min(1, dt * 10)

      if (!curReduced) {
        const sonarSpeed = curSpinning ? 2.65 : 0.72
        sonarAngleRef.current = (sonarAngleRef.current + dt * sonarSpeed) % (Math.PI * 2)
      }

      if (burstProgressRef.current < 1) {
        burstProgressRef.current = Math.min(1, burstProgressRef.current + dt * 1.65)
      }

      const activeSparks = sparksRef.current
      if (activeSparks.length > 0) {
        let aliveCount = 0
        for (let i = 0; i < activeSparks.length; i += 1) {
          const sp = activeSparks[i]
          sp.life += dt
          if (sp.life < sp.maxLife) {
            sp.vx *= Math.pow(0.18, dt)
            sp.vy *= Math.pow(0.18, dt)
            sp.x += sp.vx * dt
            sp.y += sp.vy * dt
            activeSparks[aliveCount] = sp
            aliveCount += 1
          }
        }
        activeSparks.length = aliveCount
      }

      const scaleX = canvas.width / LOGICAL
      const scaleY = canvas.height / LOGICAL
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
      ctx.clearRect(0, 0, LOGICAL, LOGICAL)

      // 1. Machined dark-titanium outer bezel with metallic sheen
      const bezelGrad = ctx.createLinearGradient(18, 12, 262, 268)
      bezelGrad.addColorStop(0, '#2c3b4f')
      bezelGrad.addColorStop(0.24, '#131c28')
      bezelGrad.addColorStop(0.5, '#3b4e66')
      bezelGrad.addColorStop(0.76, '#0d141f')
      bezelGrad.addColorStop(1, '#273548')

      ctx.beginPath()
      ctx.arc(CX, CY, 137, 0, Math.PI * 2)
      ctx.fillStyle = bezelGrad
      ctx.fill()

      // Outer chamfer rim stroke
      ctx.beginPath()
      ctx.arc(CX, CY, 136.2, 0, Math.PI * 2)
      ctx.strokeStyle =
        curOutcome === 'win' && !curSpinning
          ? 'rgba(0, 231, 1, 0.55)'
          : curOutcome === 'miss' && !curSpinning
            ? 'rgba(222, 76, 65, 0.55)'
            : 'rgba(148, 163, 184, 0.28)'
      ctx.lineWidth = 1.4
      ctx.stroke()

      // Inner recessed titanium bezel lip
      ctx.beginPath()
      ctx.arc(CX, CY, 123, 0, Math.PI * 2)
      ctx.fillStyle = '#090e16'
      ctx.fill()
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)'
      ctx.lineWidth = 1
      ctx.stroke()

      // 2. Holographic inner radar cavity
      const cavityGrad = ctx.createRadialGradient(CX, CY - 14, 12, CX, CY, 118)
      cavityGrad.addColorStop(0, '#121d2b')
      cavityGrad.addColorStop(0.62, '#0c131d')
      cavityGrad.addColorStop(1, '#060a11')
      ctx.beginPath()
      ctx.arc(CX, CY, 97, 0, Math.PI * 2)
      ctx.fillStyle = cavityGrad
      ctx.fill()

      // 3. Sweeping emerald phosphor sonar beam inside radar cavity
      if (!curReduced) {
        ctx.save()
        ctx.beginPath()
        ctx.arc(CX, CY, 96, 0, Math.PI * 2)
        ctx.clip()

        const sweepHead = sonarAngleRef.current - Math.PI / 2
        const sweepSpan = curSpinning ? 0.95 : 0.68
        const slices = 14
        for (let s = 0; s < slices; s += 1) {
          const frac0 = s / slices
          const frac1 = (s + 1) / slices
          const a0 = sweepHead - sweepSpan * (1 - frac0)
          const a1 = sweepHead - sweepSpan * (1 - frac1)
          const alpha = Math.pow(frac1, 2.1) * (curSpinning ? 0.22 : 0.13)
          ctx.beginPath()
          ctx.moveTo(CX, CY)
          ctx.arc(CX, CY, 96, a0, a1)
          ctx.closePath()
          ctx.fillStyle = `rgba(0, 231, 1, ${alpha.toFixed(4)})`
          ctx.fill()
        }

        // Crisp leading phosphor sweep line
        ctx.beginPath()
        ctx.moveTo(CX, CY)
        ctx.lineTo(CX + Math.cos(sweepHead) * 96, CY + Math.sin(sweepHead) * 96)
        ctx.strokeStyle = curSpinning ? 'rgba(0, 231, 1, 0.42)' : 'rgba(0, 231, 1, 0.22)'
        ctx.lineWidth = 1.2
        ctx.stroke()
        ctx.restore()
      }

      // 4. Concentric engraved tactical rings & crosshair hairlines
      ctx.save()
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)'
      ctx.lineWidth = 0.9
      ctx.beginPath()
      ctx.arc(CX, CY, 95, 0, Math.PI * 2)
      ctx.stroke()

      ctx.setLineDash([3, 4])
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)'
      ctx.beginPath()
      ctx.arc(CX, CY, 74, 0, Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([])

      ctx.strokeStyle = 'rgba(100, 116, 139, 0.16)'
      ctx.beginPath()
      ctx.arc(CX, CY, 52, 0, Math.PI * 2)
      ctx.stroke()

      // Cardinal tactical crosshair hairlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'
      ctx.beginPath()
      ctx.moveTo(CX, CY - 95)
      ctx.lineTo(CX, CY + 95)
      ctx.moveTo(CX - 95, CY)
      ctx.lineTo(CX + 95, CY)
      ctx.stroke()
      ctx.restore()

      // 5. Machined recessed track trench (r = 107, width 15)
      const TRACK_R = 107
      ctx.beginPath()
      ctx.arc(CX, CY, TRACK_R, 0, Math.PI * 2)
      ctx.strokeStyle = '#151e29'
      ctx.lineWidth = 16
      ctx.stroke()

      // Subtle track inner/outer metallic grooves
      ctx.beginPath()
      ctx.arc(CX, CY, TRACK_R + 8, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(CX, CY, TRACK_R - 8, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)'
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Precision engraved bezel tick marks (60 ticks)
      for (let i = 0; i < 60; i += 1) {
        const rad = (i / 60) * Math.PI * 2 - Math.PI / 2
        const isMajor = i % 15 === 0
        const isMid = i % 5 === 0
        const rInner = isMajor ? 116 : isMid ? 118 : 119.5
        const rOuter = 122.5
        ctx.beginPath()
        ctx.moveTo(CX + Math.cos(rad) * rInner, CY + Math.sin(rad) * rInner)
        ctx.lineTo(CX + Math.cos(rad) * rOuter, CY + Math.sin(rad) * rOuter)
        ctx.strokeStyle = isMajor
          ? 'rgba(226, 232, 240, 0.6)'
          : isMid
            ? 'rgba(148, 163, 184, 0.36)'
            : 'rgba(100, 116, 139, 0.22)'
        ctx.lineWidth = isMajor ? 1.5 : 0.9
        ctx.stroke()
      }

      // 0, 25, 50, 75 Engraved Bezel Labels
      ctx.save()
      ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.fillStyle = '#94a3b8'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const marks = [0, 25, 50, 75] as const
      for (const mark of marks) {
        const pos = polarToCartesian(CX, CY, 130, mark * 3.6)
        ctx.fillText(String(mark), pos.x, pos.y)
      }
      ctx.restore()

      // 6. Multi-pass glowing neon emerald win sector arc (#00e701)
      if (curChance > 0) {
        const startDeg = curMode === 'under' ? 0 : Math.max(0, 360 - curChance * 3.6)
        const endDeg = curMode === 'under' ? curChance * 3.6 : 360
        const startRad = ((startDeg - 90) * Math.PI) / 180
        const endRad = ((endDeg - 90) * Math.PI) / 180

        // Pass 1: Ambient outer neon bloom
        ctx.save()
        ctx.beginPath()
        ctx.arc(CX, CY, TRACK_R, startRad, endRad)
        ctx.strokeStyle = 'rgba(0, 231, 1, 0.22)'
        ctx.lineWidth = 22
        ctx.lineCap = 'butt'
        ctx.shadowColor = '#00e701'
        ctx.shadowBlur = 16
        ctx.stroke()
        ctx.restore()

        // Pass 2: Main vibrant neon emerald band
        ctx.save()
        ctx.beginPath()
        ctx.arc(CX, CY, TRACK_R, startRad, endRad)
        ctx.strokeStyle = '#00e701'
        ctx.lineWidth = 14.5
        ctx.lineCap = 'butt'
        ctx.shadowColor = 'rgba(0, 231, 1, 0.85)'
        ctx.shadowBlur = 8
        ctx.stroke()
        ctx.restore()

        // Pass 3: Luminous plasma core filament
        ctx.beginPath()
        ctx.arc(CX, CY, TRACK_R, startRad, endRad)
        ctx.strokeStyle = 'rgba(218, 255, 224, 0.78)'
        ctx.lineWidth = 3
        ctx.stroke()

        // Luminous edge boundary ticks
        for (const edgeRad of [startRad, endRad]) {
          ctx.beginPath()
          ctx.moveTo(CX + Math.cos(edgeRad) * (TRACK_R - 9), CY + Math.sin(edgeRad) * (TRACK_R - 9))
          ctx.lineTo(CX + Math.cos(edgeRad) * (TRACK_R + 9), CY + Math.sin(edgeRad) * (TRACK_R + 9))
          ctx.strokeStyle = '#ecfdf5'
          ctx.lineWidth = 2
          ctx.stroke()
        }
      }

      // 7. Outcome flash ring / crimson miss pulse
      if (burstTypeRef.current !== 'none' && burstProgressRef.current < 1 && !curReduced) {
        const p = burstProgressRef.current
        const fade = 1 - p
        if (burstTypeRef.current === 'win') {
          ctx.save()
          ctx.beginPath()
          ctx.arc(CX, CY, 74 + p * 60, 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(0, 231, 1, ${(fade * 0.78).toFixed(3)})`
          ctx.lineWidth = 4.5 * fade + 1
          ctx.shadowColor = '#00e701'
          ctx.shadowBlur = 14
          ctx.stroke()
          ctx.restore()
        } else {
          ctx.save()
          const missFlash = ctx.createRadialGradient(CX, CY, 20, CX, CY, 128)
          missFlash.addColorStop(0, 'rgba(222, 76, 65, 0)')
          missFlash.addColorStop(0.75, `rgba(222, 76, 65, ${(fade * 0.28).toFixed(3)})`)
          missFlash.addColorStop(1, `rgba(222, 76, 65, ${(fade * 0.06).toFixed(3)})`)
          ctx.beginPath()
          ctx.arc(CX, CY, 128, 0, Math.PI * 2)
          ctx.fillStyle = missFlash
          ctx.fill()

          ctx.beginPath()
          ctx.arc(CX, CY, TRACK_R + p * 22, 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(222, 76, 65, ${(fade * 0.85).toFixed(3)})`
          ctx.lineWidth = 3.5 * fade + 0.8
          ctx.stroke()
          ctx.restore()
        }
      } else if (curOutcome !== 'idle' && !curSpinning) {
        // Subtle settled status halo around inner hub
        ctx.beginPath()
        ctx.arc(CX, CY, 94, 0, Math.PI * 2)
        ctx.strokeStyle =
          curOutcome === 'win' ? 'rgba(0, 231, 1, 0.35)' : 'rgba(222, 76, 65, 0.35)'
        ctx.lineWidth = 2
        ctx.stroke()
      }

      // 8. High-energy rotating laser pointer needle + fading motion trail
      const needleRad = ((curAngle - 90) * Math.PI) / 180
      const needleColor =
        curOutcome !== 'idle' && !curSpinning
          ? curOutcome === 'win'
            ? '#00e701'
            : '#de4c41'
          : '#f5a623'

      // Motion comet trail behind needle during spin
      if (trailStrengthRef.current > 0.02) {
        const trailArc = 0.62 * trailStrengthRef.current
        const steps = 12
        for (let t = 0; t < steps; t += 1) {
          const f0 = t / steps
          const f1 = (t + 1) / steps
          const a0 = needleRad - trailArc * (1 - f0)
          const a1 = needleRad - trailArc * (1 - f1)
          const alpha = Math.pow(f1, 1.9) * 0.48 * trailStrengthRef.current
          ctx.beginPath()
          ctx.arc(CX, CY, TRACK_R, a0, a1)
          ctx.strokeStyle = `rgba(245, 166, 35, ${alpha.toFixed(4)})`
          ctx.lineWidth = 14 * f1 + 2
          ctx.stroke()
        }
      }

      // Laser pointer shaft + precision head
      ctx.save()
      ctx.translate(CX, CY)
      ctx.rotate(needleRad + Math.PI / 2)

      // Outer laser beam from inner rim through track
      ctx.shadowColor = needleColor
      ctx.shadowBlur = 12
      const beamGrad = ctx.createLinearGradient(0, -124, 0, -64)
      beamGrad.addColorStop(0, '#ffffff')
      beamGrad.addColorStop(0.28, needleColor)
      beamGrad.addColorStop(1, 'rgba(245, 166, 35, 0.04)')
      ctx.beginPath()
      ctx.moveTo(0, -122)
      ctx.lineTo(0, -66)
      ctx.strokeStyle = beamGrad
      ctx.lineWidth = 3.2
      ctx.lineCap = 'round'
      ctx.stroke()

      // Machined holographic arrowhead pointing inward at track
      ctx.beginPath()
      ctx.moveTo(0, -112)
      ctx.lineTo(-6.5, -126)
      ctx.lineTo(0, -123)
      ctx.lineTo(6.5, -126)
      ctx.closePath()
      ctx.fillStyle = needleColor
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1
      ctx.stroke()

      // Bright laser lock contact dot on the track ring
      ctx.beginPath()
      ctx.arc(0, -TRACK_R, 3.6, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.restore()

      // 9. Outcome radial sparks
      if (activeSparks.length > 0) {
        ctx.save()
        for (let i = 0; i < activeSparks.length; i += 1) {
          const sp = activeSparks[i]
          const alpha = Math.max(0, 1 - sp.life / sp.maxLife)
          ctx.globalAlpha = alpha
          ctx.fillStyle = sp.color
          ctx.shadowColor = sp.color
          ctx.shadowBlur = 6
          ctx.beginPath()
          ctx.arc(sp.x, sp.y, sp.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }

      if (
        !curReduced ||
        curSpinning ||
        activeSparks.length > 0 ||
        burstProgressRef.current < 1
      ) {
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

    const handleResize = () => {
      syncSize()
      kickDraw()
    }
    if (ro) {
      ro.disconnect()
      ro = new ResizeObserver(handleResize)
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
  }, [winChance, mode, pointerAngle, spinning, outcome, outcomeKey, reducedMotion])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Upgrader radar dial"
      className="block h-full w-full select-none"
    />
  )
}

export function UpgraderGame() {
  const location = useLocation()
  const balance = useWalletStore((s) => s.balance)
  const caseInventory = useWalletStore((s) => s.caseInventory)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)
  const updateCaseInventory = useWalletStore((s) => s.updateCaseInventory)
  const turboMode = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(95, oddsMode)

  const [catalog, setCatalog] = useState<ArmorySkinEntry[]>([])
  const [loadingCatalog, setLoadingCatalog] = useState(true)
  const [catalogError, setCatalogError] = useState('')

  const [selectedDropIds, setSelectedDropIds] = useState<Set<string>>(new Set())
  const [gcStake, setGcStake] = useState<number>(25)
  const [targetSkin, setTargetSkin] = useState<ArmorySkinEntry | null>(null)
  const [mode, setMode] = useState<RadarMode>('under')
  const [mobilePickerTab, setMobilePickerTab] = useState<'mine' | 'target'>('target')

  const [searchQuery, setSearchQuery] = useState('')
  const [activeFilter, setActiveFilter] = useState<CatalogFilter>('all')
  const [visibleLimit, setVisibleLimit] = useState(42)

  const [spinning, setSpinning] = useState(false)
  const [pointerAngle, setPointerAngle] = useState(0)
  const [outcomeKey, setOutcomeKey] = useState(0)
  const [lastRoll, setLastRoll] = useState<number | null>(null)
  const [lastOutcome, setLastOutcome] = useState<{
    won: boolean
    roll: number
    winChance: number
    awardedDrop?: CaseDrop
    awardedRolled?: RolledSkinDrop
    sold?: boolean
  } | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const rafRef = useRef<number | null>(null)
  const spinningRef = useRef(false)
  const currentAngleRef = useRef(0)

  // Hydrate skin selection if routed from Inventory or Cases ("Send to Upgrader")
  useEffect(() => {
    const navState = location.state as
      | { selectedDropId?: string; selectedDropIds?: string[] }
      | null
    if (!navState) return
    const incoming = [
      ...(typeof navState.selectedDropId === 'string' ? [navState.selectedDropId] : []),
      ...(Array.isArray(navState.selectedDropIds) ? navState.selectedDropIds : []),
    ]
    if (!incoming.length) return
    const validIds = new Set(caseInventory.map((d) => d.id))
    const matched = incoming.filter((id) => validIds.has(id))
    if (matched.length > 0) {
      setSelectedDropIds(new Set(matched))
      setGcStake(0)
      setMobilePickerTab('target')
    }
  }, [location.state, caseInventory])

  // Hydrate real CS2 Buff163 catalog lazily
  useEffect(() => {
    let mounted = true
    setLoadingCatalog(true)
    Promise.all([loadCsPricesIndex(), loadOfficialCases(), loadCustomCases()])
      .then(([pricesIndex, official, custom]) => {
        if (!mounted) return
        const armory = buildArmoryCatalog(pricesIndex, [...official, ...custom])
        setCatalog(armory)
        // Pick an iconic ~50-120 GC target skin by default so users can spin immediately
        const defaultTarget =
          armory.find((skin) => skin.valueGc >= 45 && skin.valueGc <= 115 && skin.image) ??
          armory.find((skin) => skin.valueGc >= 25 && skin.image) ??
          armory[0] ??
          null
        setTargetSkin((prev) => prev ?? defaultTarget)
        setLoadingCatalog(false)
      })
      .catch((err) => {
        if (!mounted) return
        setCatalogError(err instanceof Error ? err.message : 'Unable to load CS2 skin prices.')
        setLoadingCatalog(false)
      })
    return () => {
      mounted = false
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // Clean out selected IDs that are no longer in inventory
  useEffect(() => {
    const validIds = new Set(caseInventory.map((d) => d.id))
    setSelectedDropIds((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [caseInventory])

  // Clamp gcStake to available balance
  const safeGcStake = useMemo(
    () => round2(clamp(gcStake, 0, Math.max(0, balance))),
    [gcStake, balance],
  )

  const selectedSkinsTotal = useMemo(() => {
    let sum = 0
    for (const drop of caseInventory) {
      if (selectedDropIds.has(drop.id)) sum += dropValueGc(drop)
    }
    return round2(sum)
  }, [caseInventory, selectedDropIds])

  const totalInputValue = useMemo(
    () => round2(selectedSkinsTotal + safeGcStake),
    [selectedSkinsTotal, safeGcStake],
  )

  const targetValue = targetSkin?.valueGc ?? 0

  const winChance = useMemo(() => {
    if (totalInputValue <= 0 || targetValue <= 0) return 0
    return round2(clamp((totalInputValue / targetValue) * effectiveRtpPct, 1, 80))
  }, [effectiveRtpPct, totalInputValue, targetValue])

  const upgradeMultiplier = useMemo(() => {
    if (totalInputValue <= 0 || targetValue <= 0) return 0
    return round2(targetValue / totalInputValue)
  }, [totalInputValue, targetValue])

  const canUpgrade =
    !spinning &&
    Boolean(targetSkin) &&
    totalInputValue > 0 &&
    targetValue > totalInputValue * 1.05 &&
    winChance >= 1 &&
    winChance <= 80

  const filteredCatalog = useMemo(() => {
    const term = searchQuery.trim().toLowerCase()
    const baseInput = Math.max(1, totalInputValue > 0 ? totalInputValue : 25)

    return catalog.filter((skin) => {
      if (term) {
        const hay = `${skin.name} ${skin.weapon} ${skin.rarity} ${skin.wear} ${skin.phase ?? ''}`.toLowerCase()
        if (!hay.includes(term)) return false
      }
      const ratio = skin.valueGc / baseInput
      if (activeFilter === '1.5x') return ratio >= 1.25 && ratio <= 1.85
      if (activeFilter === '2x') return ratio >= 1.8 && ratio <= 3.2
      if (activeFilter === '5x') return ratio >= 4.0 && ratio <= 7.5
      if (activeFilter === '10x') return ratio >= 8.0 && ratio <= 22.0
      if (activeFilter === 'knives') return skin.isRare || skin.name.startsWith('★ ')
      if (activeFilter === 'covert') return skin.rarity.toLowerCase().includes('covert')
      if (activeFilter === 'gems') return Boolean(skin.phase && GEM_PHASES.has(skin.phase))
      return true
    })
  }, [activeFilter, catalog, searchQuery, totalInputValue])

  const toggleDropSelection = (id: string) => {
    if (spinningRef.current) return
    playSound('click')
    triggerHaptic('tap')
    setSelectedDropIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSellAwarded = () => {
    if (!lastOutcome?.awardedDrop || lastOutcome.sold) return
    const drop = lastOutcome.awardedDrop
    const value = dropValueGc(drop)
    updateCaseInventory((inv) => inv.filter((item) => item.id !== drop.id))
    creditReturn(value, 'upgrader', { soldSkin: drop.label, valueGc: value })
    playSound('cashout')
    setLastOutcome((prev) => (prev ? { ...prev, sold: true } : prev))
  }

  // Compute next ~1.8x–2.5x higher-value target skin for 1-Click Chain Upgrade
  const nextChainTarget = useMemo(() => {
    if (!lastOutcome?.won || !lastOutcome.awardedDrop || lastOutcome.sold) return null
    const wonVal = dropValueGc(lastOutcome.awardedDrop)
    if (wonVal <= 0 || catalog.length === 0) return null
    const minBand = wonVal * 1.8
    const maxBand = wonVal * 2.5
    const ideal = wonVal * 2.1

    const inBand = catalog.filter(
      (skin) => skin.valueGc >= minBand && skin.valueGc <= maxBand && skin.image,
    )
    if (inBand.length > 0) {
      return [...inBand].sort(
        (a, b) => Math.abs(a.valueGc - ideal) - Math.abs(b.valueGc - ideal),
      )[0]
    }

    const higherFallback = catalog
      .filter((skin) => skin.valueGc >= wonVal * 1.35)
      .sort((a, b) => a.valueGc - b.valueGc)
    return higherFallback[0] ?? null
  }, [catalog, lastOutcome])

  const handleChainUpgrade = () => {
    if (!lastOutcome?.won || !lastOutcome.awardedDrop || lastOutcome.sold || !nextChainTarget) return
    const wonDropId = lastOutcome.awardedDrop.id
    setSelectedDropIds(new Set([wonDropId]))
    setGcStake(0)
    setTargetSkin(nextChainTarget)
    setLastOutcome(null)
    setBigWin(null)
    playSound('chip')
  }

  const runUpgrade = useCallback(
    (dockStakeFallback?: number) => {
      if (spinningRef.current || !targetSkin) return

      let effectiveGcStake = safeGcStake
      if (selectedSkinsTotal <= 0 && effectiveGcStake <= 0 && dockStakeFallback && dockStakeFallback > 0) {
        effectiveGcStake = round2(Math.min(balance, dockStakeFallback))
        setGcStake(effectiveGcStake)
      }

      const inputTotal = round2(selectedSkinsTotal + effectiveGcStake)
      if (inputTotal <= 0 || targetSkin.valueGc <= inputTotal * 1.05) {
        playSound('lose')
        return
      }

      if (effectiveGcStake > 0 && !placeStake(effectiveGcStake, 'upgrader')) {
        playSound('lose')
        return
      }

      // Consume selected armory skins immediately on spin lock
      const consumedIds = new Set(selectedDropIds)
      if (consumedIds.size > 0) {
        updateCaseInventory((inv) => inv.filter((item) => !consumedIds.has(item.id)))
        setSelectedDropIds(new Set())
      }

      const computedChance = round2(clamp((inputTotal / targetSkin.valueGc) * effectiveRtpPct, 1, 80))
      const computedMult = round2(targetSkin.valueGc / inputTotal)

      const receipt = nextRoll('upgrader')
      const rolledVal = round2(receipt.roll * 100)
      const won = mode === 'under' ? rolledVal < computedChance : rolledVal >= 100 - computedChance

      setBigWin(null)
      setLastOutcome(null)
      spinningRef.current = true
      setSpinning(true)
      playSound('caseOpen')
      triggerHaptic('spinKick')

      const targetDeg = (rolledVal / 100) * 360
      const startDeg = currentAngleRef.current % 360
      const extraSpins = turboMode ? 2 : 5
      const deltaDeg = extraSpins * 360 + ((targetDeg - startDeg + 360) % 360)
      const durationMs = turboMode ? 850 : 3500
      const startTs = performance.now()
      let lastTickStep = Math.floor(startDeg / 18)

      const step = (now: number) => {
        const progress = Math.min(1, (now - startTs) / durationMs)
        const eased = easeOutQuint(progress)
        const angle = startDeg + deltaDeg * eased
        currentAngleRef.current = angle
        setPointerAngle(angle)

        const tickStep = Math.floor(angle / 18)
        if (tickStep !== lastTickStep) {
          lastTickStep = tickStep
          playSound('upgraderTick', { step: tickStep % 8 })
        }

        if (progress < 1) {
          rafRef.current = window.requestAnimationFrame(step)
          return
        }

        rafRef.current = null
        setLastRoll(rolledVal)
        setOutcomeKey((k) => k + 1)

        if (won) {
          // Mint authentic CS2 float & wear inside target skin's wear band
          const [bandLo, bandHi] = WEAR_BANDS[targetSkin.wear]
          const skinLo = clamp(targetSkin.minFloat, 0, 0.9999)
          const skinHi = clamp(targetSkin.maxFloat, skinLo + 0.0001, 1)
          const lo = Math.max(skinLo, bandLo)
          const hi = Math.min(skinHi, bandHi)
          const rolledFloat =
            Math.round((hi > lo ? nextRange('upgrader:float', lo, hi) : nextRange('upgrader:float', skinLo, skinHi)) * 1_000_000) /
            1_000_000
          const wearInfo = WEAR_META[targetSkin.wear] ?? formatFloatWear(rolledFloat)

          const rolledSkin: RolledSkinDrop = {
            item: {
              id: targetSkin.id,
              name: targetSkin.name,
              image: targetSkin.image,
              rarity: targetSkin.rarity,
              color: targetSkin.color,
              isRare: targetSkin.isRare,
              minFloat: targetSkin.minFloat,
              maxFloat: targetSkin.maxFloat,
              statTrak: targetSkin.statTrak,
              isDoppler: targetSkin.isDoppler,
              medianValueGc: targetSkin.valueGc,
              valueGc: targetSkin.valueGc,
              wearPrices: targetSkin.wears,
              stWearPrices: targetSkin.st,
              dopplerPrices: targetSkin.doppler,
              wear: targetSkin.wear,
              phase: targetSkin.phase,
            },
            name: targetSkin.name,
            image: targetSkin.image,
            rarity: targetSkin.rarity,
            color: targetSkin.color,
            isRare: targetSkin.isRare,
            floatValue: rolledFloat,
            wear: wearInfo.wear,
            wearShort: wearInfo.wearShort,
            wearBadgeColor: wearInfo.badgeColor,
            statTrak: targetSkin.statTrak,
            phase: targetSkin.phase,
            valueGc: targetSkin.valueGc,
            fairness: receipt,
          }

          const awardedDrop = rolledDropToCaseDrop(rolledSkin, 'upgrader')
          updateCaseInventory((inv) => [awardedDrop, ...inv])

          setLastOutcome({
            won: true,
            roll: rolledVal,
            winChance: computedChance,
            awardedDrop,
            awardedRolled: rolledSkin,
            sold: false,
          })

          if (computedMult >= 5) {
            setCutIn({
              id: `upgrader-vault-${receipt.nonce}-${Date.now()}`,
              title: `${formatMultiplier(computedMult)} UPGRADE!`,
              subtitle: `${targetSkin.name} · ${formatCredits(targetSkin.valueGc)}`,
              badge: targetSkin.isRare ? '★ KNIFE VAULT HIT' : 'VAULT UPGRADE',
              mascotSrc: '/assets/games/hosts/host-vault-win.webp',
              accentHex: '#00e701',
              secondaryHex: '#0f172a',
              durationMs: 1150,
            })
          }

          if (computedMult >= getBigWinThreshold('upgrader') || targetSkin.isRare) {
            setBigWin({ amount: targetSkin.valueGc, multiplier: computedMult })
            triggerHaptic('bigWin')
          } else {
            triggerHaptic('win')
          }
          playSound('upgraderHit')
          if (targetSkin.isRare) {
            playSound('caseKnife', { volumeScale: 0.8 })
          }
        } else {
          setLastOutcome({
            won: false,
            roll: rolledVal,
            winChance: computedChance,
          })
          playSound('upgraderMiss')
          triggerHaptic('mineBoom')
        }

        const betResult: BetResult = {
          id: `upgrader-${receipt.nonce}-${Date.now()}`,
          game: 'upgrader',
          stake: inputTotal,
          payout: won ? targetSkin.valueGc : 0,
          net: round2((won ? targetSkin.valueGc : 0) - inputTotal),
          multiplier: won ? computedMult : 0,
          won,
          nonce: receipt.nonce,
          roll: receipt.roll,
          fairness: receipt,
          createdAt: Date.now(),
          meta: {
            target: targetSkin.name,
            targetValue: targetSkin.valueGc,
            mode,
            winChance: computedChance,
            rolledVal,
          },
        }
        setResults((prev) => [betResult, ...prev].slice(0, 12))

        spinningRef.current = false
        setSpinning(false)
      }

      rafRef.current = window.requestAnimationFrame(step)
    },
    [
      balance,
      effectiveRtpPct,
      mode,
      placeStake,
      safeGcStake,
      selectedDropIds,
      selectedSkinsTotal,
      targetSkin,
      turboMode,
      updateCaseInventory,
    ],
  )

  const radarOutcome: 'idle' | 'win' | 'miss' =
    lastOutcome && !spinning ? (lastOutcome.won ? 'win' : 'miss') : 'idle'

  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    runUpgrade(safeGcStake || 10)
  }, Boolean(bigWin) || !spinning)

  return (
    <GameWorkspace
      game="upgrader"
      hideBetDock
      activeRound={spinning}
      results={results}
    >
      {/* 3-Column Target-Skin Radar Layout (Wheel order-1 on < xl mobile + sticky Spin thumb bar + 2-col picker tabs) */}
      <div className="grid w-full min-w-0 grid-cols-1 gap-2.5 overflow-x-clip sm:gap-3 xl:grid-cols-[minmax(0,0.95fr)_minmax(240px,1.05fr)_minmax(0,1.2fr)]">
        {/* Compact 2-Column Picker Tabs (< xl only): My Skins | Target Skins */}
        <div
          role="tablist"
          aria-label="Upgrader skin pickers"
          className="order-3 grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-1 xl:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePickerTab === 'mine'}
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              setMobilePickerTab('mine')
            }}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-black transition ${
              mobilePickerTab === 'mine'
                ? 'bg-[#00e701] text-[#04180b] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-white'
            }`}
          >
            <span>My Skins</span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums ${
                mobilePickerTab === 'mine'
                  ? 'bg-black/20 text-[#04180b]'
                  : 'bg-white/10 text-[var(--text-muted)]'
              }`}
            >
              {caseInventory.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePickerTab === 'target'}
            onClick={() => {
              playSound('click')
              triggerHaptic('tap')
              setMobilePickerTab('target')
            }}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-black transition ${
              mobilePickerTab === 'target'
                ? 'bg-[#00e701] text-[#04180b] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-white'
            }`}
          >
            <span>Target Skins</span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums ${
                mobilePickerTab === 'target'
                  ? 'bg-black/20 text-[#04180b]'
                  : 'bg-white/10 text-[var(--text-muted)]'
              }`}
            >
              {filteredCatalog.length}
            </span>
          </button>
        </div>

        {/* LEFT PANEL: Armory Skins Selection + GC Balance Slider */}
        <section
          className={`order-4 min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 sm:p-3.5 xl:order-1 ${
            mobilePickerTab === 'mine' ? 'flex' : 'hidden xl:flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div>
              <h2 className="text-xs font-black uppercase tracking-wider text-white">
                Your Input
              </h2>
              <p className="text-[10px] text-[var(--text-muted)]">
                Armory skins + GC balance
              </p>
            </div>
            <span className="rounded-md bg-[#00e701]/15 px-2 py-0.5 text-[11px] font-black text-[#00e701] tabular-nums">
              {formatCredits(totalInputValue)}
            </span>
          </div>

          {/* GC Stake Balance Slider */}
          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-bold text-[var(--text-secondary)]">
                <Coins className="h-3.5 w-3.5 text-[#f5a623]" />
                Add GC Stake
              </span>
              <strong className="font-black text-[#00e701] tabular-nums">
                {formatCredits(safeGcStake)}
              </strong>
            </div>
            <input
              type="range"
              aria-label="Upgrade GC stake slider"
              min={0}
              max={Math.max(10, Math.floor(balance))}
              step={1}
              disabled={spinning}
              value={safeGcStake}
              onChange={(e) => setGcStake(Number(e.target.value))}
              className="mt-2 w-full accent-[#00e701]"
            />
            <div className="mt-2 grid grid-cols-4 gap-1">
              {[0, 25, 100, 250].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    playSound('chip')
                    setGcStake(Math.min(balance, amt))
                  }}
                  className="rounded border border-[var(--border)] bg-[var(--bg-panel)] py-1 text-[10px] font-bold text-[var(--text-secondary)] hover:border-[#00e701]/50 hover:text-white tabular-nums"
                >
                  {amt === 0 ? '0' : `${amt}`}
                </button>
              ))}
            </div>
          </div>

          {/* Armory Inventory Selector */}
          <div className="mt-3 flex items-center justify-between text-[11px]">
            <span className="font-bold text-[var(--text-secondary)]">
              Armory ({caseInventory.length})
            </span>
            {selectedDropIds.size > 0 && (
              <button
                type="button"
                disabled={spinning}
                onClick={() => setSelectedDropIds(new Set())}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-[#de4c41] hover:underline"
              >
                <Trash2 className="h-3 w-3" />
                Clear ({selectedDropIds.size})
              </button>
            )}
          </div>

          <div className="mt-2 max-h-[340px] flex-1 space-y-1.5 overflow-y-auto pr-1">
            {caseInventory.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 px-3 py-8 text-center">
                <Package className="h-6 w-6 text-[var(--text-muted)]" />
                <p className="mt-2 text-xs font-bold text-[var(--text-secondary)]">
                  Armory Empty
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Use GC Stake above or unbox CS2 skins first.
                </p>
                <Link
                  to="/cases"
                  className="mt-3 rounded-lg border border-[#00e701]/40 bg-[#00e701]/10 px-3 py-1.5 text-[11px] font-extrabold text-[#00e701] hover:bg-[#00e701]/20"
                >
                  Open CS2 Cases
                </Link>
              </div>
            ) : (
              caseInventory.map((drop) => {
                const selected = selectedDropIds.has(drop.id)
                const val = dropValueGc(drop)
                const img = dropImage(drop)
                const wear = dropWearShort(drop)
                const accent = dropColor(drop)
                return (
                  <button
                    key={drop.id}
                    type="button"
                    disabled={spinning}
                    onClick={() => toggleDropSelection(drop.id)}
                    className={`flex w-full items-center gap-2 rounded-xl border p-2 text-left transition ${
                      selected
                        ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_12px_rgba(0,231,1,0.16)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] hover:border-white/25'
                    }`}
                  >
                    <div
                      className="relative grid h-11 w-14 shrink-0 place-items-center rounded-lg bg-[#0d1117]"
                      style={{ borderBottom: `2px solid ${accent}` }}
                    >
                      {img ? (
                        <img
                          src={img}
                          alt=""
                          onError={handleSkinImageError}
                          className="max-h-9 max-w-12 object-contain"
                        />
                      ) : (
                        <img
                          src={WEAPON_FALLBACK_SRC}
                          alt=""
                          className="max-h-9 max-w-12 object-contain"
                        />
                      )}
                      {selected && (
                        <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-[#00e701] text-[#041d08]">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-bold text-white">
                        {drop.label ?? 'CS2 Skin'}
                      </p>
                      <div className="mt-0.5 flex items-center justify-between gap-1">
                        <span className="rounded bg-white/10 px-1 py-0.5 text-[9px] font-extrabold text-[var(--text-secondary)]">
                          {wear}
                        </span>
                        <span className="text-[11px] font-black text-[#00e701] tabular-nums">
                          {formatCredits(val)}
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </section>

        {/* CENTER STAGE: Precision 360° Neon Circular Radar Dial (order-1 on < xl mobile!) */}
        <section
          className={`order-1 flex min-w-0 flex-col items-center justify-between overflow-hidden rounded-2xl border p-2.5 transition-colors duration-300 sm:p-3.5 xl:order-2 ${
            lastOutcome && !spinning
              ? lastOutcome.won
                ? 'border-[#00e701]/70 bg-[radial-gradient(circle_at_50%_40%,rgba(0,231,1,0.16),#0d1117_70%)]'
                : 'border-[#de4c41]/70 bg-[radial-gradient(circle_at_50%_40%,rgba(222,76,65,0.2),#0d1117_70%)]'
              : 'border-[var(--border)] bg-[radial-gradient(circle_at_50%_38%,rgba(0,199,77,0.12),#0d1117_70%)]'
          }`}
        >
          {/* Mode Toggle + Multiplier Readout */}
          <div className="flex w-full items-center justify-between gap-2">
            <button
              type="button"
              disabled={spinning}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setMode((prev) => (prev === 'under' ? 'over' : 'under'))
              }}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-[11px] font-extrabold text-white transition hover:border-[#00e701]/60 sm:px-3 sm:text-xs"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-[#00e701]" />
              <span className="truncate">
                {mode === 'under' ? `Roll Under ${winChance.toFixed(2)}` : `Roll Over ${(100 - winChance).toFixed(2)}`}
              </span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className="hidden items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1.5 text-[10px] font-bold tabular-nums sm:inline-flex"
                style={{ color: oddsCfg.accentHex }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
                {oddsCfg.shortLabel} · {effectiveRtpPct.toFixed(1)}%
              </span>
              <div className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-right sm:px-3">
                <span className="text-[10px] font-bold text-[var(--text-muted)]">Mult </span>
                <strong className="text-xs font-black text-[#f5a623] tabular-nums">
                  {upgradeMultiplier > 0 ? formatMultiplier(upgradeMultiplier) : '—'}
                </strong>
              </div>
            </div>
          </div>

          {/* 360° Next-Gen Tactical Holographic Radar Dial Canvas (compact 204px on phones so wheel + spin CTA fit above the fold!) */}
          <div className="relative my-1.5 flex h-[204px] w-[204px] items-center justify-center sm:my-2 sm:h-[248px] sm:w-[248px]">
            <UpgraderRadarCanvas
              winChance={winChance}
              mode={mode}
              pointerAngle={pointerAngle}
              spinning={spinning}
              outcome={radarOutcome}
              outcomeKey={outcomeKey}
              reducedMotion={reducedMotion}
            />

            {/* Center Target Skin & Chance Hub */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-12 text-center">
              {targetSkin && (
                <img
                  key={targetSkin.id}
                  src={targetSkin.image || WEAPON_FALLBACK_SRC}
                  alt={targetSkin.name}
                  onError={handleSkinImageError}
                  className="h-16 w-24 object-contain drop-shadow-[0_6px_14px_rgba(0,0,0,0.75)]"
                />
              )}
              <span className="mt-1 font-mono text-2xl font-black text-[#00e701] tabular-nums">
                {winChance > 0 ? `${winChance.toFixed(2)}%` : '0.00%'}
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {lastRoll !== null && !spinning ? `Rolled ${lastRoll.toFixed(2)}` : 'Win Chance'}
              </span>
            </div>
          </div>

          {/* Selected Target Readout + Upgrade CTA */}
          <div className="w-full space-y-2.5">
            {targetSkin ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-center">
                <p className="truncate text-xs font-extrabold text-white">
                  {targetSkin.name}{' '}
                  <span className="text-[10px] text-[var(--text-muted)]">[{targetSkin.wear}]</span>
                  {targetSkin.phase ? ` · ${targetSkin.phase}` : ''}
                </p>
                <p className="mt-0.5 text-xs font-black text-[#00e701] tabular-nums">
                  {formatCredits(targetSkin.valueGc)}{' '}
                  <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                    Buff163 Ref
                  </span>
                </p>
              </div>
            ) : (
              <p className="text-center text-xs text-[var(--text-muted)]">
                Select a target CS2 skin from the right catalog.
              </p>
            )}

            <button
              type="button"
              disabled={!canUpgrade}
              onClick={() => runUpgrade()}
              className="gampo-cta-primary hidden w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-black md:flex"
            >
              <Crosshair className="h-4 w-4" />
              {spinning
                ? 'Scanning Radar…'
                : targetValue <= totalInputValue * 1.05 && targetSkin
                  ? 'Pick Higher-Value Target'
                  : `Upgrade Now (${winChance.toFixed(2)}%)`}
            </button>

            {/* Post-Spin Win/Loss Action Banner (reserved height so radar stays locked) */}
            <div className="min-h-[84px]">
              {lastOutcome && !spinning ? (
                <div
                  className={`rounded-xl border p-3 text-xs ${
                    lastOutcome.won
                      ? 'border-[#00e701]/65 bg-[#00e701]/12'
                      : 'border-[#de4c41]/60 bg-[#de4c41]/12'
                  }`}
                >
                  {lastOutcome.won && lastOutcome.awardedRolled ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-black text-[#00e701]">
                          <ShieldCheck className="h-4 w-4" />
                          UPGRADE SECURED!
                        </span>
                        <span className="font-mono text-[10px] font-bold text-white/80 tabular-nums">
                          Float {lastOutcome.awardedRolled.floatValue.toFixed(6)} · {lastOutcome.awardedRolled.wearShort}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="flex items-center justify-center rounded-lg border border-[#00e701]/40 bg-[#0d1117]/70 py-1.5 text-[11px] font-bold text-[#00e701]">
                          {lastOutcome.sold ? 'Sold for GC' : 'Kept in Armory'}
                        </div>
                        <button
                          type="button"
                          disabled={lastOutcome.sold}
                          onClick={handleSellAwarded}
                          className="rounded-lg border border-[#f5a623]/60 bg-[#f5a623]/20 py-1.5 text-[11px] font-black text-[#f5a623] transition hover:bg-[#f5a623]/30 disabled:opacity-45"
                        >
                          Sell for {formatCredits(lastOutcome.awardedRolled.valueGc)}
                        </button>
                      </div>
                      {!lastOutcome.sold && nextChainTarget && (
                        <button
                          type="button"
                          onClick={handleChainUpgrade}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#00e701] bg-gradient-to-r from-[#00e701]/25 via-[#00e701]/15 to-[#f5a623]/20 px-3 py-2 text-left transition hover:brightness-115"
                        >
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-[#00e701]">
                            <Zap className="h-3.5 w-3.5 shrink-0 fill-current" />
                            Chain Upgrade → Next Tier
                          </span>
                          <span className="truncate font-mono text-[10px] font-black text-amber-200 tabular-nums">
                            {formatMultiplier(
                              nextChainTarget.valueGc /
                                Math.max(0.01, lastOutcome.awardedRolled.valueGc),
                            )}{' '}
                            · {formatCredits(nextChainTarget.valueGc)}
                          </span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="py-3 text-center font-bold text-[#ff766b]">
                      Radar missed at {lastOutcome.roll.toFixed(2)} — input consumed.
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex min-h-[84px] items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/50 px-3 text-center text-xs font-semibold text-[var(--text-muted)]">
                  {spinning ? 'Scanning radar outcome…' : 'Select target skin & spin radar'}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Sticky Bottom Mobile Spin Upgrade Thumb Bar (< md) */}
        <div
          data-mobile-thumb-bar="upgrader-spin"
          className="order-2 sticky bottom-0 z-30 flex flex-col gap-1.5 rounded-2xl border border-[var(--border)] bg-[#0c141d]/96 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md md:hidden"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="truncate text-[var(--text-muted)]">
              In{' '}
              <strong className="font-black text-white tabular-nums">
                {formatCredits(totalInputValue)}
              </strong>{' '}
              →{' '}
              <strong className="font-black text-[#00e701] tabular-nums">
                {targetSkin ? formatCredits(targetSkin.valueGc) : '—'}
              </strong>
            </span>
            <span className="shrink-0 font-mono text-[11px] font-black text-[#f5a623] tabular-nums">
              {upgradeMultiplier > 0 ? formatMultiplier(upgradeMultiplier) : '—'}
            </span>
          </div>

          <button
            type="button"
            disabled={!canUpgrade}
            onClick={() => runUpgrade()}
            className="gampo-cta-primary flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-black active:scale-[0.98]"
          >
            <Crosshair className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {spinning
                ? 'Spinning Radar…'
                : targetValue <= totalInputValue * 1.05 && targetSkin
                  ? 'Pick Higher-Value Target'
                  : `Spin Upgrade (${winChance.toFixed(1)}%)`}
            </span>
          </button>
        </div>

        {/* RIGHT PANEL: Real-Priced Buff163 CS2 Target Skin Catalog */}
        <section
          className={`order-5 min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 sm:p-3.5 xl:order-3 ${
            mobilePickerTab === 'target' ? 'flex' : 'hidden xl:flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div>
              <h2 className="text-xs font-black uppercase tracking-wider text-white">
                Target CS2 Skin
              </h2>
              <p className="text-[10px] text-[var(--text-muted)]">
                Buff163 Ref catalog ({filteredCatalog.length})
              </p>
            </div>
            {loadingCatalog && <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#00e701]" />}
          </div>

          {/* Search Input */}
          <label className="mt-2.5 flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 focus-within:border-[#00e701]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setVisibleLimit(42)
              }}
              placeholder="Search AWP, Karambit, Doppler…"
              aria-label="Search CS2 target skins"
              className="w-full bg-transparent text-xs text-white outline-none placeholder:text-[var(--text-muted)]"
            />
          </label>

          {/* Filter Pills */}
          <div className="mt-2 flex flex-wrap items-center gap-1 pb-1">
            {FILTER_PILLS.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  playSound('click')
                  setActiveFilter(pill.id)
                  setVisibleLimit(42)
                }}
                className={`shrink-0 rounded-md border px-2 py-1 text-[10px] font-extrabold transition ${
                  activeFilter === pill.id
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Target Catalog Grid */}
          <div className="mt-2 max-h-[380px] flex-1 overflow-y-auto pr-1">
            {catalogError ? (
              <p className="rounded-lg border border-[#de4c41]/50 bg-[#de4c41]/10 p-3 text-xs text-[#ff766b]">
                {catalogError}
              </p>
            ) : loadingCatalog ? (
              <div className="grid grid-cols-2 gap-2">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="h-28 animate-pulse rounded-xl bg-[var(--bg-canvas)]" />
                ))}
              </div>
            ) : filteredCatalog.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--text-muted)]">
                No CS2 skins match your filter.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {filteredCatalog.slice(0, visibleLimit).map((skin) => {
                    const isSelected = targetSkin?.id === skin.id
                    const wearMeta = WEAR_META[skin.wear]
                    const impliedChance =
                      totalInputValue > 0 && skin.valueGc > 0
                        ? clamp((totalInputValue / skin.valueGc) * 95, 1, 80)
                        : 0
                    return (
                      <button
                        key={skin.id}
                        type="button"
                        disabled={spinning}
                        onClick={() => {
                          playSound('click')
                          triggerHaptic('tap')
                          setTargetSkin(skin)
                        }}
                        className={`group flex flex-col justify-between rounded-xl border p-2 text-left transition ${
                          isSelected
                            ? 'border-[#00e701] bg-[#00e701]/12 shadow-[0_0_16px_rgba(0,231,1,0.18)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] hover:border-white/30'
                        }`}
                        style={{ borderTopColor: isSelected ? '#00e701' : skin.color, borderTopWidth: '2px' }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className="rounded px-1 py-0.5 text-[9px] font-black"
                            style={{
                              backgroundColor: `${wearMeta.badgeColor}22`,
                              color: wearMeta.badgeColor,
                            }}
                          >
                            {skin.wear}
                          </span>
                          {skin.phase ? (
                            <span
                              className={`truncate rounded border px-1 py-0.5 text-[8px] font-black ${phaseBadgeStyle(skin.phase)}`}
                            >
                              {skin.phase}
                            </span>
                          ) : (
                            <span className="text-[9px] font-bold text-[var(--text-muted)] tabular-nums">
                              {impliedChance > 0 ? `${impliedChance.toFixed(1)}%` : ''}
                            </span>
                          )}
                        </div>

                        <div className="my-1.5 flex h-12 items-center justify-center">
                          <img
                            src={skin.image || WEAPON_FALLBACK_SRC}
                            alt=""
                            loading="lazy"
                            onError={handleSkinImageError}
                            className="max-h-12 max-w-full object-contain transition-transform group-hover:scale-105"
                          />
                        </div>

                        <div>
                          <p className="truncate text-[10px] font-bold text-white" title={skin.name}>
                            {skin.name}
                          </p>
                          <p className="mt-0.5 text-[11px] font-black text-[#00e701] tabular-nums">
                            {formatCredits(skin.valueGc)}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>

                {filteredCatalog.length > visibleLimit && (
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((prev) => prev + 42)}
                    className="mt-2.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] py-2 text-[11px] font-bold text-[var(--text-secondary)] hover:text-white"
                  >
                    Load more ({filteredCatalog.length - visibleLimit} remaining)
                  </button>
                )}
              </>
            )}
          </div>
        </section>
      </div>

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="upgrader"
        gameTitle="Upgrader"
        onClose={() => setBigWin(null)}
      />

      <AnimeCutInOverlay payload={cutIn} onComplete={() => setCutIn(null)} reducedMotion={reducedMotion} />
    </GameWorkspace>
  )
}

export default UpgraderGame
