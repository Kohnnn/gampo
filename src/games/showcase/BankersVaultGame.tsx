import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Briefcase,
  CheckCircle2,
  Crown,
  Flame,
  KeyRound,
  Lock,
  PhoneCall,
  PhoneIncoming,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trophy,
  Unlock,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import { formatCredits, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import {
  getOddsModeConfig,
  oddsBoostedRtp,
  oddsModeStore,
  oddsPayoutMultiplier,
} from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat, nextRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

const GAME_SLUG: GameSlug = 'bankers-vault'
const BASE_RTP_PCT = 96.35
const VAULT_EV_DIVISOR = 46.5 // Sum of 16 base multipliers = 716.85 -> mean = 44.803125 -> 44.803125 / 46.5 = 96.35% RTP

const LOW_MULTIPLIERS = [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2.5] as const
const HIGH_MULTIPLIERS = [4, 6, 10, 15, 25, 50, 100, 500] as const
const ALL_BASE_MULTIPLIERS: readonly number[] = [...LOW_MULTIPLIERS, ...HIGH_MULTIPLIERS]

// 4 Rounds of opening: 4 + 4 + 4 + 2 = 14 opened -> Final 2 remain!
const ROUND_OPEN_QUOTAS = [4, 4, 4, 2] as const
const BANKER_ROUND_FACTORS = [0.78, 0.85, 0.91, 0.96] as const

const TOP_UP_SEGMENTS = [
  { addMult: 5, label: '+5×', color: '#0284c7' },
  { addMult: 10, label: '+10×', color: '#059669' },
  { addMult: 15, label: '+15×', color: '#7c3aed' },
  { addMult: 25, label: '+25×', color: '#d97706' },
  { addMult: 35, label: '+35×', color: '#e11d48' },
  { addMult: 50, label: '+50×', color: '#eab308' },
] as const

type ShowPhase = 'vault-lock' | 'top-up' | 'arena'
type ArenaSubStage = 'opening' | 'banker-offer' | 'final-two' | 'settled'

interface BriefcaseItem {
  caseNumber: number // 1..16
  slotIndex: number // 0..15 index in ALL_BASE_MULTIPLIERS
  baseMult: number
  topUpMult: number
  opened: boolean
  isPlayerCase: boolean
  openedInRound: number | null
}

interface BankerOfferState {
  roundIndex: number // 0..3
  remainingCount: number
  expectedMeanMult: number
  roundFactor: number
  offerMult: number
  offerGc: number
  commentary: string
}

interface SettledShowSummary {
  decision: 'DEAL' | 'KEEP' | 'SWAP'
  payoutGc: number
  effectiveMult: number
  wonCaseMult: number
  playerOriginalCaseNumber: number
  playerOriginalCaseMult: number
  playerOriginalCaseGc: number
  otherFinalCaseNumber: number | null
  otherFinalCaseMult: number | null
  lastBankerOfferGc: number | null
  beatBanker: boolean
  headline: string
}

interface RoundHistoryItem {
  id: string
  decision: 'DEAL' | 'CASE'
  payoutGc: number
  stakeGc: number
  wonMult: number
  playerCaseMult: number
  bankerOfferGc: number | null
  beatBanker: boolean
}

interface AdaptiveStakePreset {
  label: string
  amount: number
  isPct?: boolean
}

// ---------------------------------------------------------------------------
// Provably-Fair Helpers (100% nextFloat — ZERO non-deterministic RNG)
// ---------------------------------------------------------------------------

function fairFisherYates<T>(scope: string, items: readonly T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(nextFloat(`${scope}:${i}`) * (i + 1)))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

function getAdaptiveStakePresets(balance: number): AdaptiveStakePreset[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', amount: 1_000 },
      { label: '10K', amount: 10_000 },
      { label: '50K', amount: 50_000 },
      { label: '100K', amount: 100_000 },
      { label: '1%', amount: Math.max(1_000, Math.round(balance * 0.01)), isPct: true },
      { label: '5%', amount: Math.max(1_000, Math.round(balance * 0.05)), isPct: true },
    ]
  }
  return [
    { label: '10', amount: 10 },
    { label: '50', amount: 50 },
    { label: '250', amount: 250 },
    { label: '1K', amount: 1_000 },
  ]
}

function formatMultBadge(mult: number): string {
  const clean = round2(mult)
  if (Number.isInteger(clean)) return `${clean}×`
  return `${clean}×`
}

function buildBankerCommentary(remainingCases: readonly BriefcaseItem[], roundIndex: number): string {
  const highLeft = remainingCases.filter((c) => c.baseMult >= 25).length
  const hasTop500 = remainingCases.some((c) => c.baseMult >= 500)
  const has100 = remainingCases.some((c) => c.baseMult >= 100 && c.baseMult < 500)

  if (hasTop500 && has100) {
    return roundIndex >= 2
      ? 'BANKER SWEATING! 500× & 100× STILL LIVE — MASSIVE OFFER!'
      : 'BOTH TITAN CASES LIVE! BANKER CALLS WITH SERIOUS RESPECT!'
  }
  if (hasTop500) {
    return roundIndex === 3
      ? 'FINAL TWO WITH 500× STILL ALIVE! TAKE THE DEAL OR RISK IT ALL?'
      : '500× VAULT CROWN STILL HIDDEN — BANKER RAISES THE OFFER!'
  }
  if (highLeft === 0) {
    return 'ALL HIGH GOLD CASES GONE — BANKER SENDS A COLD STEEL OFFER!'
  }
  return roundIndex >= 2
    ? 'LATE-ROUND PRESSURE! CALIBRATED EV OFFER ON THE LINE!'
    : 'THE CRIMSON PHONE IS RINGING — CHECK THE LIVE EV OFFER!'
}

function detUnit(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
  return x - Math.floor(x)
}

function easeOutExpoVault(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)
}

interface VaultSpark {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  color: string
}

// ---------------------------------------------------------------------------
// Phase 1 Visual: Concentric 3-Ring Titanium Vault Lock Canvas (60fps)
// ---------------------------------------------------------------------------

function TitaniumVaultLockCanvas({
  ringAngles,
  ringLocked,
  spinning,
  guaranteedMode,
  reducedMotion,
  turboMode,
}: {
  ringAngles: [number, number, number]
  ringLocked: [boolean, boolean, boolean]
  spinning: boolean
  guaranteedMode: boolean
  reducedMotion: boolean
  turboMode: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animRingsRef = useRef<
    Array<{ start: number; from: number; to: number; cur: number; dur: number }>
  >([
    { start: 0, from: ringAngles[0], to: ringAngles[0], cur: ringAngles[0], dur: 1 },
    { start: 0, from: ringAngles[1], to: ringAngles[1], cur: ringAngles[1], dur: 1 },
    { start: 0, from: ringAngles[2], to: ringAngles[2], cur: ringAngles[2], dur: 1 },
  ])
  const prevLockedRef = useRef<[boolean, boolean, boolean]>([false, false, false])
  const sparksRef = useRef<VaultSpark[]>([])
  const sparkSeedRef = useRef(1)
  const kickDrawRef = useRef<(() => void) | null>(null)

  const stateRef = useRef({
    ringLocked,
    spinning,
    guaranteedMode,
    reducedMotion,
  })
  stateRef.current = {
    ringLocked,
    spinning,
    guaranteedMode,
    reducedMotion,
  }

  // Animate each ring independently whenever target ringAngles update
  useEffect(() => {
    const now = performance.now()
    for (let i = 0; i < 3; i += 1) {
      const slot = animRingsRef.current[i]
      if (Math.abs(slot.to - ringAngles[i]) > 0.01) {
        slot.from = slot.cur
        slot.to = ringAngles[i]
        slot.start = now
        slot.dur = reducedMotion
          ? 0.01
          : spinning
            ? (turboMode ? 0.45 : 0.95) + i * (turboMode ? 0.1 : 0.24)
            : 0.42
      }
    }
  }, [ringAngles, spinning, reducedMotion, turboMode])

  // Emit metallic gold spark bursts when any ring locks into alignment
  useEffect(() => {
    const ringRadii = [140, 106, 72]
    const prev = prevLockedRef.current
    for (let i = 0; i < 3; i += 1) {
      if (ringLocked[i] && !prev[i] && !reducedMotion) {
        const originX = 180
        const originY = 180 - ringRadii[i]
        sparkSeedRef.current += 1
        const baseSeed = sparkSeedRef.current * 193 + i * 31
        for (let s = 0; s < 16; s += 1) {
          const a = detUnit(baseSeed + s * 7) * Math.PI * 2
          const spd = 34 + detUnit(baseSeed + s * 11 + 3) * 96
          sparksRef.current.push({
            x: originX,
            y: originY,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            size: 1.5 + detUnit(baseSeed + s * 13 + 5) * 2.2,
            life: 0,
            maxLife: 0.36 + detUnit(baseSeed + s * 17 + 7) * 0.35,
            color: s % 3 === 0 ? '#fef9c3' : s % 2 === 0 ? '#facc15' : '#f59e0b',
          })
        }
      }
    }
    prevLockedRef.current = [...ringLocked] as [boolean, boolean, boolean]
  }, [ringLocked, reducedMotion])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const LOGICAL = 360
    const CX = 180
    const CY = 180
    const RINGS = [
      { idx: 0, r: 140, strokeW: 24, teeth: 28 },
      { idx: 1, r: 106, strokeW: 22, teeth: 22 },
      { idx: 2, r: 72, strokeW: 20, teeth: 16 },
    ] as const

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const css = Math.max(180, Math.round(rect.width || 280))
      const px = Math.round(css * dpr)
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px
        canvas.height = px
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
        ringLocked: curLocked,
        spinning: curSpinning,
        guaranteedMode: curGuaranteed,
        reducedMotion: curReduced,
      } = stateRef.current

      // Advance ring spring/eased angles
      let anyMoving = false
      for (let i = 0; i < 3; i += 1) {
        const slot = animRingsRef.current[i]
        const elapsed = (now - slot.start) / 1000
        const p = slot.dur <= 0.01 ? 1 : Math.min(1, Math.max(0, elapsed / slot.dur))
        const eased = easeOutExpoVault(p)
        slot.cur = slot.from + (slot.to - slot.from) * eased
        if (p < 1) anyMoving = true
      }

      const scale = canvas.width / LOGICAL
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, LOGICAL, LOGICAL)

      // 1. Anisotropic brushed dark-titanium chassis
      const chassisGrad = ctx.createRadialGradient(CX - 34, CY - 38, 16, CX, CY, 172)
      chassisGrad.addColorStop(0, '#233146')
      chassisGrad.addColorStop(0.58, '#0c1322')
      chassisGrad.addColorStop(0.88, '#172235')
      chassisGrad.addColorStop(1, '#040812')
      ctx.beginPath()
      ctx.arc(CX, CY, 170, 0, Math.PI * 2)
      ctx.fillStyle = chassisGrad
      ctx.fill()

      // Anisotropic diagonal metallic sheen sweeps across chassis
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, 169, 0, Math.PI * 2)
      ctx.clip()
      const sheenGrad = ctx.createLinearGradient(25, 25, 335, 335)
      sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)')
      sheenGrad.addColorStop(0.32, 'rgba(255, 255, 255, 0)')
      sheenGrad.addColorStop(0.5, 'rgba(250, 204, 21, 0.055)')
      sheenGrad.addColorStop(0.68, 'rgba(255, 255, 255, 0)')
      sheenGrad.addColorStop(1, 'rgba(148, 163, 184, 0.09)')
      ctx.fillStyle = sheenGrad
      ctx.fillRect(0, 0, LOGICAL, LOGICAL)
      ctx.restore()

      // Machined outer steel ring + 12 vault chassis bolts
      ctx.beginPath()
      ctx.arc(CX, CY, 169, 0, Math.PI * 2)
      ctx.strokeStyle = '#334155'
      ctx.lineWidth = 3.5
      ctx.stroke()

      ctx.save()
      ctx.setLineDash([6, 6])
      ctx.beginPath()
      ctx.arc(CX, CY, 160, 0, Math.PI * 2)
      ctx.strokeStyle = curGuaranteed ? 'rgba(253, 224, 71, 0.45)' : 'rgba(250, 204, 21, 0.25)'
      ctx.lineWidth = 1.4
      ctx.stroke()
      ctx.restore()

      for (let b = 0; b < 12; b += 1) {
        const rad = (b / 12) * Math.PI * 2 + Math.PI / 12
        const bx = CX + Math.cos(rad) * 164
        const by = CY + Math.sin(rad) * 164
        ctx.beginPath()
        ctx.arc(bx, by, 2.3, 0, Math.PI * 2)
        ctx.fillStyle = '#64748b'
        ctx.fill()
      }

      // 2. Three independently rotating machined geared rings
      for (const ring of RINGS) {
        const locked = curLocked[ring.idx]
        const deg = animRingsRef.current[ring.idx].cur
        const radRot = (deg * Math.PI) / 180

        ctx.save()
        ctx.translate(CX, CY)
        ctx.rotate(radRot)

        // Recessed shadow groove behind ring
        ctx.beginPath()
        ctx.arc(0, 0, ring.r, 0, Math.PI * 2)
        ctx.strokeStyle = 'rgba(2, 6, 18, 0.82)'
        ctx.lineWidth = ring.strokeW + 4
        ctx.stroke()

        // Machined gear teeth around outer ring circumference
        const outerLip = ring.r + ring.strokeW * 0.5
        for (let t = 0; t < ring.teeth; t += 1) {
          const a = (t / ring.teeth) * Math.PI * 2
          ctx.beginPath()
          ctx.moveTo(Math.cos(a) * (outerLip - 2), Math.sin(a) * (outerLip - 2))
          ctx.lineTo(Math.cos(a) * (outerLip + 3.2), Math.sin(a) * (outerLip + 3.2))
          ctx.strokeStyle = locked ? '#eab308' : '#475569'
          ctx.lineWidth = 3
          ctx.stroke()
        }

        // Main titanium or heated-gold ring track
        const ringGrad = ctx.createLinearGradient(-ring.r, -ring.r, ring.r, ring.r)
        if (locked) {
          ringGrad.addColorStop(0, '#a16207')
          ringGrad.addColorStop(0.45, '#713f12')
          ringGrad.addColorStop(0.75, '#ca8a04')
          ringGrad.addColorStop(1, '#451a03')
        } else {
          ringGrad.addColorStop(0, '#334155')
          ringGrad.addColorStop(0.4, '#1e293b')
          ringGrad.addColorStop(0.75, '#3b4a62')
          ringGrad.addColorStop(1, '#0f172a')
        }
        ctx.beginPath()
        ctx.arc(0, 0, ring.r, 0, Math.PI * 2)
        ctx.strokeStyle = ringGrad
        ctx.lineWidth = ring.strokeW
        ctx.stroke()

        // Crisp inner & outer bevel rings
        ctx.beginPath()
        ctx.arc(0, 0, ring.r + ring.strokeW * 0.46, 0, Math.PI * 2)
        ctx.strokeStyle = locked ? 'rgba(253, 224, 71, 0.72)' : 'rgba(148, 163, 184, 0.35)'
        ctx.lineWidth = 1.2
        ctx.stroke()

        ctx.beginPath()
        ctx.arc(0, 0, ring.r - ring.strokeW * 0.46, 0, Math.PI * 2)
        ctx.strokeStyle = locked ? 'rgba(250, 204, 21, 0.55)' : 'rgba(15, 23, 42, 0.8)'
        ctx.lineWidth = 1.4
        ctx.stroke()

        // Radial lock tumbler ticks
        for (let ti = 0; ti < ring.teeth; ti += 1) {
          const a = (ti / ring.teeth) * Math.PI * 2
          const r0 = ring.r - ring.strokeW * 0.38
          const r1 = ring.r + ring.strokeW * 0.38
          ctx.beginPath()
          ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
          ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
          ctx.strokeStyle = locked ? 'rgba(254, 240, 138, 0.28)' : 'rgba(148, 163, 184, 0.26)'
          ctx.lineWidth = 1.2
          ctx.stroke()
        }

        // Illuminated molten-gold alignment notch segment at local 12-o'clock
        const notchHalf = 0.26
        const notchStart = -Math.PI / 2 - notchHalf
        const notchEnd = -Math.PI / 2 + notchHalf

        ctx.save()
        ctx.shadowColor = locked || curGuaranteed ? '#fde047' : '#f59e0b'
        ctx.shadowBlur = locked ? 16 : 9
        const notchGrad = ctx.createLinearGradient(-34, -ring.r, 34, -ring.r)
        notchGrad.addColorStop(0, '#b45309')
        notchGrad.addColorStop(0.32, '#facc15')
        notchGrad.addColorStop(0.5, '#fef9c3')
        notchGrad.addColorStop(0.68, '#facc15')
        notchGrad.addColorStop(1, '#b45309')
        ctx.beginPath()
        ctx.arc(0, 0, ring.r, notchStart, notchEnd)
        ctx.strokeStyle = notchGrad
        ctx.lineWidth = ring.strokeW - 4
        ctx.lineCap = 'round'
        ctx.stroke()
        ctx.restore()

        // Glowing center alignment pin stud
        ctx.beginPath()
        ctx.arc(0, -ring.r, 4.4, 0, Math.PI * 2)
        ctx.fillStyle = '#fef9c3'
        ctx.fill()
        ctx.strokeStyle = '#78350f'
        ctx.lineWidth = 1.4
        ctx.stroke()

        ctx.restore()
      }

      // 3. Glowing laser alignment reticle beam at 12 o'clock
      const allLocked = curLocked.every(Boolean)
      const pulse = curReduced ? 0.6 : 0.55 + 0.45 * Math.sin(now * 0.008)
      ctx.save()
      ctx.shadowColor = allLocked || curGuaranteed ? '#fde047' : '#f59e0b'
      ctx.shadowBlur = 12 + pulse * 6
      const laserGrad = ctx.createLinearGradient(CX, 10, CX, 134)
      laserGrad.addColorStop(0, '#fef9c3')
      laserGrad.addColorStop(0.6, allLocked || curGuaranteed ? 'rgba(253, 224, 71, 0.92)' : 'rgba(251, 191, 36, 0.68)')
      laserGrad.addColorStop(1, 'rgba(251, 191, 36, 0)')
      ctx.beginPath()
      ctx.moveTo(CX, 14)
      ctx.lineTo(CX, 134)
      ctx.strokeStyle = laserGrad
      ctx.lineWidth = allLocked ? 3.5 : 2.6
      ctx.setLineDash(allLocked ? [] : [5, 4])
      ctx.stroke()
      ctx.setLineDash([])

      // Top golden reticle pointer prism
      const ptrGrad = ctx.createLinearGradient(CX - 11, 5, CX + 11, 26)
      ptrGrad.addColorStop(0, '#fef9c3')
      ptrGrad.addColorStop(0.5, '#facc15')
      ptrGrad.addColorStop(1, '#b45309')
      ctx.beginPath()
      ctx.moveTo(CX - 11, 6)
      ctx.lineTo(CX + 11, 6)
      ctx.lineTo(CX, 27)
      ctx.closePath()
      ctx.fillStyle = ptrGrad
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.3
      ctx.stroke()
      ctx.restore()

      // 4. Recessed glossy central VAULT / OPEN / GOLD 2× hub
      const hubGrad = ctx.createRadialGradient(CX - 10, CY - 14, 4, CX, CY, 48)
      hubGrad.addColorStop(0, '#1e293b')
      hubGrad.addColorStop(0.62, '#090f1d')
      hubGrad.addColorStop(1, '#020612')
      ctx.save()
      ctx.shadowColor = allLocked ? 'rgba(253, 224, 71, 0.65)' : 'rgba(245, 158, 11, 0.35)'
      ctx.shadowBlur = allLocked ? 18 : 10
      ctx.beginPath()
      ctx.arc(CX, CY, 46, 0, Math.PI * 2)
      ctx.fillStyle = hubGrad
      ctx.fill()
      ctx.strokeStyle = allLocked ? '#fde047' : '#f59e0b'
      ctx.lineWidth = 3.5
      ctx.stroke()
      ctx.restore()

      // Glossy top glass specular crescent on hub
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, 42, 0, Math.PI * 2)
      ctx.clip()
      const glassGrad = ctx.createLinearGradient(CX, CY - 44, CX, CY + 6)
      glassGrad.addColorStop(0, 'rgba(255, 255, 255, 0.22)')
      glassGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.beginPath()
      ctx.ellipse(CX, CY - 22, 38, 22, 0, 0, Math.PI * 2)
      ctx.fillStyle = glassGrad
      ctx.fill()
      ctx.restore()

      // Hub typography
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '900 13.5px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillStyle = allLocked ? '#fef9c3' : '#fef08a'
      ctx.fillText(allLocked ? 'OPEN' : curGuaranteed ? 'GOLD 2×' : 'VAULT', CX, CY - 6)
      ctx.font = '800 8.5px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillStyle = '#94a3b8'
      ctx.fillText(curSpinning ? 'ALIGNING' : curGuaranteed ? 'GUARANTEED' : '3-RING LOCK', CX, CY + 11)

      // 5. Metallic spark bursts on ring locks
      const sparks = sparksRef.current
      if (sparks.length > 0) {
        let alive = 0
        ctx.save()
        for (let i = 0; i < sparks.length; i += 1) {
          const sp = sparks[i]
          sp.life += dt
          if (sp.life < sp.maxLife) {
            sp.vx *= Math.pow(0.18, dt)
            sp.vy *= Math.pow(0.18, dt)
            sp.x += sp.vx * dt
            sp.y += sp.vy * dt
            const alpha = Math.max(0, 1 - sp.life / sp.maxLife)
            ctx.globalAlpha = alpha
            ctx.fillStyle = sp.color
            ctx.shadowColor = sp.color
            ctx.shadowBlur = 7
            ctx.beginPath()
            ctx.arc(sp.x, sp.y, sp.size * (0.45 + 0.55 * alpha), 0, Math.PI * 2)
            ctx.fill()
            sparks[alive] = sp
            alive += 1
          }
        }
        sparks.length = alive
        ctx.restore()
      }

      if (!curReduced || anyMoving || curSpinning || sparks.length > 0) {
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
  }, [ringAngles, ringLocked, spinning, guaranteedMode, reducedMotion, turboMode])

  return (
    <div className="relative mx-auto flex w-full max-w-[224px] items-center justify-center sm:max-w-[260px] md:max-w-[310px]">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="3-ring concentric Titanium Vault Lock qualifier wheel"
        className="block aspect-square h-auto w-full select-none drop-shadow-[0_14px_34px_rgba(0,0,0,0.65)]"
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Phase 2 Visual: Briefcase Top-Up Multiplier Wheel Canvas (60fps)
// ---------------------------------------------------------------------------

function TopUpWheelCanvas({
  rotation,
  spinning,
  reducedMotion,
  turboMode,
}: {
  rotation: number
  spinning: boolean
  reducedMotion: boolean
  turboMode: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animRef = useRef({ start: 0, from: rotation, to: rotation, cur: rotation, dur: 1.35 })
  const stateRef = useRef({ spinning, reducedMotion })
  const kickDrawRef = useRef<(() => void) | null>(null)
  stateRef.current = { spinning, reducedMotion }

  useEffect(() => {
    const slot = animRef.current
    if (Math.abs(slot.to - rotation) > 0.01) {
      slot.from = slot.cur
      slot.to = rotation
      slot.start = performance.now()
      slot.dur = reducedMotion ? 0.01 : turboMode ? 0.5 : 1.38
    }
  }, [rotation, reducedMotion, turboMode])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const LOGICAL = 300
    const CX = 150
    const CY = 150
    const R = 124
    const sliceDeg = 360 / TOP_UP_SEGMENTS.length

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const css = Math.max(180, Math.round(rect.width || 270))
      const px = Math.round(css * dpr)
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px
        canvas.height = px
      }
    }

    syncSize()
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncSize)
      ro.observe(canvas)
    }

    let rafId = 0

    const render = (now: number) => {
      const { spinning: curSpinning, reducedMotion: curReduced } = stateRef.current
      const slot = animRef.current
      const elapsed = (now - slot.start) / 1000
      const p = slot.dur <= 0.01 ? 1 : Math.min(1, Math.max(0, elapsed / slot.dur))
      const eased = easeOutExpoVault(p)
      const prevCur = slot.cur
      slot.cur = slot.from + (slot.to - slot.from) * eased
      const speed = Math.abs(slot.cur - prevCur)

      const scale = canvas.width / LOGICAL
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, LOGICAL, LOGICAL)

      // 1. Dark-gold broadcast studio wheel outer bezel
      const rimGrad = ctx.createLinearGradient(12, 12, 288, 288)
      rimGrad.addColorStop(0, '#78350f')
      rimGrad.addColorStop(0.24, '#fde047')
      rimGrad.addColorStop(0.5, '#b45309')
      rimGrad.addColorStop(0.76, '#fef08a')
      rimGrad.addColorStop(1, '#451a03')
      ctx.beginPath()
      ctx.arc(CX, CY, R + 18, 0, Math.PI * 2)
      ctx.fillStyle = rimGrad
      ctx.fill()

      ctx.beginPath()
      ctx.arc(CX, CY, R + 13, 0, Math.PI * 2)
      ctx.fillStyle = '#090e1a'
      ctx.fill()
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.5)'
      ctx.lineWidth = 1.5
      ctx.stroke()

      // 24 metallic rim studs / studio bulbs
      const studCount = 24
      for (let i = 0; i < studCount; i += 1) {
        const a = (i / studCount) * Math.PI * 2 - Math.PI / 2
        const sx = CX + Math.cos(a) * (R + 10)
        const sy = CY + Math.sin(a) * (R + 10)
        const lit = !curReduced && (curSpinning ? Math.floor(now / 95 + i) % 2 === 0 : i % 2 === 0)
        ctx.save()
        if (lit) {
          ctx.shadowColor = '#fde047'
          ctx.shadowBlur = 6
        }
        ctx.beginPath()
        ctx.arc(sx, sy, 2.9, 0, Math.PI * 2)
        ctx.fillStyle = lit ? '#fef9c3' : '#92400e'
        ctx.fill()
        ctx.restore()
      }

      // 2. Rotating colored multiplier wedges
      const rotRad = (slot.cur * Math.PI) / 180
      ctx.save()
      ctx.translate(CX, CY)
      ctx.rotate(rotRad)

      for (let i = 0; i < TOP_UP_SEGMENTS.length; i += 1) {
        const seg = TOP_UP_SEGMENTS[i]
        const startRad = ((i * sliceDeg - 90 - sliceDeg / 2) * Math.PI) / 180
        const endRad = (((i + 1) * sliceDeg - 90 - sliceDeg / 2) * Math.PI) / 180
        const midRad = ((i * sliceDeg - 90) * Math.PI) / 180

        // Wedge fill with radial broadcast depth
        const wGrad = ctx.createRadialGradient(0, 0, 26, 0, 0, R)
        wGrad.addColorStop(0, '#0f172a')
        wGrad.addColorStop(0.28, seg.color)
        wGrad.addColorStop(0.92, seg.color)
        wGrad.addColorStop(1, 'rgba(0, 0, 0, 0.85)')

        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.arc(0, 0, R, startRad, endRad)
        ctx.closePath()
        ctx.fillStyle = wGrad
        ctx.fill()

        // Metallic gold-obsidian wedge divider
        ctx.strokeStyle = '#090f1d'
        ctx.lineWidth = 2.6
        ctx.stroke()

        // Subtle golden rim pin on each divider
        ctx.beginPath()
        ctx.arc(Math.cos(startRad) * (R - 5), Math.sin(startRad) * (R - 5), 2.5, 0, Math.PI * 2)
        ctx.fillStyle = '#fef08a'
        ctx.fill()

        // Crisp centered typography
        const tx = Math.cos(midRad) * (R * 0.67)
        const ty = Math.sin(midRad) * (R * 0.67)
        ctx.save()
        ctx.translate(tx, ty)
        ctx.rotate(midRad + Math.PI / 2)
        ctx.font = '900 17px Inter, system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
        ctx.shadowBlur = 4
        ctx.fillStyle = '#ffffff'
        ctx.fillText(seg.label, 0, 0)
        ctx.restore()
      }
      ctx.restore()

      // 3. Radial broadcast studio spotlight glare across wheel face
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, R, 0, Math.PI * 2)
      ctx.clip()
      const glareGrad = ctx.createRadialGradient(CX - 34, CY - 52, 8, CX, CY, R * 1.15)
      glareGrad.addColorStop(0, 'rgba(255, 255, 255, 0.28)')
      glareGrad.addColorStop(0.38, 'rgba(254, 249, 195, 0.08)')
      glareGrad.addColorStop(0.75, 'rgba(0, 0, 0, 0.06)')
      glareGrad.addColorStop(1, 'rgba(0, 0, 0, 0.36)')
      ctx.fillStyle = glareGrad
      ctx.fillRect(0, 0, LOGICAL, LOGICAL)
      ctx.restore()

      // 4. Glossy Center Medallion
      const medGrad = ctx.createRadialGradient(CX - 8, CY - 10, 4, CX, CY, 38)
      medGrad.addColorStop(0, '#1e293b')
      medGrad.addColorStop(0.65, '#090f1d')
      medGrad.addColorStop(1, '#020612')
      ctx.save()
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)'
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.arc(CX, CY, 37, 0, Math.PI * 2)
      ctx.fillStyle = medGrad
      ctx.fill()
      ctx.strokeStyle = '#fde047'
      ctx.lineWidth = 3.2
      ctx.stroke()
      ctx.restore()

      // Center glass specular highlight
      ctx.save()
      ctx.beginPath()
      ctx.arc(CX, CY, 33, 0, Math.PI * 2)
      ctx.clip()
      const hubSheen = ctx.createLinearGradient(CX, CY - 34, CX, CY)
      hubSheen.addColorStop(0, 'rgba(255, 255, 255, 0.24)')
      hubSheen.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.beginPath()
      ctx.ellipse(CX, CY - 17, 29, 16, 0, 0, Math.PI * 2)
      ctx.fillStyle = hubSheen
      ctx.fill()
      ctx.restore()

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '900 11px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillStyle = '#fde047'
      ctx.fillText('TOP-UP', CX, CY - 5)
      ctx.font = '800 8.5px Inter, system-ui, -apple-system, sans-serif'
      ctx.fillStyle = '#94a3b8'
      ctx.fillText('+5×..+50×', CX, CY + 10)

      // 5. Top 12-o'clock Gold Pointer Clapper (subtle tick deflection when spinning)
      const clapperDeflect =
        !curReduced && speed > 0.25
          ? -Math.min(0.32, (Math.sin(((slot.cur % sliceDeg) / sliceDeg) * Math.PI) * 0.24))
          : 0
      ctx.save()
      ctx.translate(CX, 12)
      ctx.rotate(clapperDeflect)
      ctx.shadowColor = 'rgba(0, 0, 0, 0.7)'
      ctx.shadowBlur = 6
      const clapGrad = ctx.createLinearGradient(-10, -4, 10, 22)
      clapGrad.addColorStop(0, '#fef9c3')
      clapGrad.addColorStop(0.5, '#facc15')
      clapGrad.addColorStop(1, '#b45309')
      ctx.beginPath()
      ctx.moveTo(-11, -5)
      ctx.lineTo(11, -5)
      ctx.lineTo(0, 22)
      ctx.closePath()
      ctx.fillStyle = clapGrad
      ctx.fill()
      ctx.strokeStyle = '#090f1d'
      ctx.lineWidth = 2
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(0, -1, 3.2, 0, Math.PI * 2)
      ctx.fillStyle = '#090f1d'
      ctx.fill()
      ctx.restore()

      if (!curReduced || p < 1 || curSpinning) {
        rafId = window.requestAnimationFrame(render)
      } else {
        rafId = 0
      }
    }

    const kickDraw = () => {
      if (!rafId) {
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
  }, [rotation, spinning, reducedMotion, turboMode])

  return (
    <div className="relative mx-auto flex w-full max-w-[270px] items-center justify-center">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Briefcase Top-Up Multiplier Wheel"
        className="block aspect-square h-auto w-full select-none drop-shadow-[0_12px_28px_rgba(0,0,0,0.6)]"
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main Component: BankersVaultGame
// ---------------------------------------------------------------------------

export function BankersVaultGame() {
  const balance = useWalletStore((s) => s.balance)
  const storeTurbo = useWalletStore((s) => s.turboMode)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const stakePresets = useMemo(() => getAdaptiveStakePresets(balance), [balance])
  const [stake, setStake] = useState<number>(() => stakePresets[0]?.amount ?? 10)
  const [turboVault, setTurboVault] = useState<boolean>(false)
  const [guaranteedBoost, setGuaranteedBoost] = useState<boolean>(true)
  const effectiveTurbo = turboVault || storeTurbo

  // Phase & Show State
  const [phase, setPhase] = useState<ShowPhase>('vault-lock')
  const [ringAngles, setRingAngles] = useState<[number, number, number]>([42, -78, 125])
  const [ringLocked, setRingLocked] = useState<[boolean, boolean, boolean]>([false, false, false])
  const [vaultSpinning, setVaultSpinning] = useState(false)

  // Active Vault Session Data
  const [vaultUnit, setVaultUnit] = useState<number>(0)
  const [totalRoundStake, setTotalRoundStake] = useState<number>(0)
  const [roundReceipt, setRoundReceipt] = useState<FairnessReceipt | null>(null)
  const [briefcases, setBriefcases] = useState<BriefcaseItem[]>([])

  // Phase 2 Top-Up State
  const [selectedTopUpCase, setSelectedTopUpCase] = useState<number>(1)
  const [topUpWheelRot, setTopUpWheelRot] = useState<number>(0)
  const [topUpSpinning, setTopUpSpinning] = useState<boolean>(false)
  const [topUpSpinsCount, setTopUpSpinsCount] = useState<number>(0)
  const [lastTopUpNote, setLastTopUpNote] = useState<string>(
    'Select any briefcase #01–#16 to boost (+5× to +50×) or jump straight into the Arena!',
  )

  // Phase 3 Studio Arena State
  const [arenaStage, setArenaStage] = useState<ArenaSubStage>('opening')
  const [currentRoundIdx, setCurrentRoundIdx] = useState<number>(0) // 0..3
  const [openedThisRound, setOpenedThisRound] = useState<number>(0)
  const [lastRevealedCase, setLastRevealedCase] = useState<BriefcaseItem | null>(null)
  const [bankerOffer, setBankerOffer] = useState<BankerOfferState | null>(null)
  const [lastBankerOfferGc, setLastBankerOfferGc] = useState<number | null>(null)
  const [settledSummary, setSettledSummary] = useState<SettledShowSummary | null>(null)

  // Host, History & Stats
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>('ALIGN THE 3 TITANIUM RINGS TO ENTER!')
  const [lastPayout, setLastPayout] = useState<number | null>(null)
  const [roundHistory, setRoundHistory] = useState<RoundHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const timerIdsRef = useRef<number[]>([])
  const mountedRef = useRef(true)

  const clearTimers = useCallback(() => {
    for (const id of timerIdsRef.current) {
      window.clearTimeout(id)
    }
    timerIdsRef.current = []
  }, [])

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timerIdsRef.current = timerIdsRef.current.filter((t) => t !== id)
      if (mountedRef.current) fn()
    }, ms)
    timerIdsRef.current.push(id)
    return id
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimers()
    }
  }, [clearTimers])

  // Clamp stake cleanly when balance changes
  const safeStake = useMemo(() => {
    const base = Number.isFinite(stake) && stake > 0 ? stake : 10
    if (balance <= 0) return base
    return round2(Math.min(Math.max(1, base), balance))
  }, [balance, stake])

  const entryCost = useMemo(
    () => round2(guaranteedBoost ? safeStake * 2 : safeStake),
    [guaranteedBoost, safeStake],
  )

  const topUpSpinCost = useMemo(() => round2(Math.max(0.1, vaultUnit * 1.52)), [vaultUnit])

  // ---------------------------------------------------------------------------
  // Initialize 16 Briefcases with Provably-Fair Fisher-Yates Shuffle (nextFloat)
  // ---------------------------------------------------------------------------

  const initializeBriefcaseRound = useCallback((nonceTag: number) => {
    const slotIndices = ALL_BASE_MULTIPLIERS.map((_, i) => i)
    const shuffledSlots = fairFisherYates(`bankers-vault:shuffle:${nonceTag}`, slotIndices)
    const playerCaseIdx = Math.min(
      15,
      Math.floor(nextFloat(`bankers-vault:player-case:${nonceTag}`) * 16),
    )

    const cases: BriefcaseItem[] = shuffledSlots.map((slotIndex, i) => ({
      caseNumber: i + 1,
      slotIndex,
      baseMult: ALL_BASE_MULTIPLIERS[slotIndex],
      topUpMult: 0,
      opened: false,
      isPlayerCase: i === playerCaseIdx,
      openedInRound: null,
    }))

    setBriefcases(cases)
    setSelectedTopUpCase(playerCaseIdx + 1)
    setCurrentRoundIdx(0)
    setOpenedThisRound(0)
    setLastRevealedCase(null)
    setBankerOffer(null)
    setLastBankerOfferGc(null)
    setSettledSummary(null)
    setTopUpSpinsCount(0)
    setLastTopUpNote(
      `Vault Case #${String(playerCaseIdx + 1).padStart(2, '0')} assigned! Boost any briefcase or enter the Arena!`,
    )
  }, [])

  // ---------------------------------------------------------------------------
  // Phase 1: Spin 3-Ring Titanium Vault Lock Qualifier
  // ---------------------------------------------------------------------------

  const handleSpinVaultLock = useCallback(() => {
    if (vaultSpinning || phase !== 'vault-lock') return
    if (entryCost <= 0 || entryCost > balance) {
      playSound('lose')
      setHostCallout('INSUFFICIENT GC FOR ENTRY!')
      return
    }
    if (!walletStore.getState().placeStake(entryCost, GAME_SLUG)) {
      playSound('lose')
      return
    }

    clearTimers()
    setBigWin(null)
    setVaultSpinning(true)
    setRingLocked([false, false, false])
    setHostMood('tension')
    setHostCallout(
      guaranteedBoost
        ? 'GOLDEN RING BOOST ENGAGED — UNLOCKING TITANIUM VAULT!'
        : 'SPINNING 3-RING TITANIUM VAULT LOCK...',
    )
    playSound('spin')
    triggerHaptic('spinKick')

    const receipt = nextRoll('bankers-vault:qualifier')
    // Standard 1× spin = 50% unlock chance into 2×-powered Vault (96.35% EV);
    // Guaranteed Golden Ring Boost (2× stake) = 100% unlock into exact same 2×-powered Vault (96.35% EV)!
    const unlocked = guaranteedBoost || receipt.roll < 0.5

    // Compute exact final angles: multiples of 360° align the 12-o'clock golden notch!
    const baseTurns = effectiveTurbo ? 2 : 4
    const nextAngles: [number, number, number] = unlocked
      ? [
          Math.ceil(ringAngles[0] / 360) * 360 + baseTurns * 360,
          Math.floor(ringAngles[1] / 360) * 360 - (baseTurns + 1) * 360,
          Math.ceil(ringAngles[2] / 360) * 360 + (baseTurns + 2) * 360,
        ]
      : [
          Math.ceil(ringAngles[0] / 360) * 360 + baseTurns * 360,
          Math.floor(ringAngles[1] / 360) * 360 - (baseTurns + 1) * 360,
          // Third ring misses alignment cleanly by 38°..165°
          Math.ceil(ringAngles[2] / 360) * 360 +
            (baseTurns + 1) * 360 +
            (40 + Math.floor(nextFloat('bankers-vault:miss-angle') * 125)),
        ]

    setRingAngles(nextAngles)

    const tickStep = effectiveTurbo ? 85 : 150
    for (let t = 0; t < 5; t += 1) {
      scheduleTimeout(() => {
        playSound('upgraderTick', { rate: 0.9 + t * 0.08, volumeScale: 0.5 })
      }, t * tickStep)
    }

    const resolveAt = effectiveTurbo ? 650 : 1450
    scheduleTimeout(() => {
      setVaultSpinning(false)
      if (unlocked) {
        setRingLocked([true, true, true])
        playSound('upgraderHit')
        playSound('slotBonusIntro')
        triggerHaptic('teasePulse')

        const vaultPoolValue = round2(safeStake * 2)
        const unit = vaultPoolValue / VAULT_EV_DIVISOR
        setVaultUnit(unit)
        setTotalRoundStake(entryCost)
        setRoundReceipt(receipt)
        initializeBriefcaseRound(receipt.nonce)

        setHostMood('win')
        setHostCallout('TITANIUM VAULT UNLOCKED! OPTIONAL TOP-UP WHEEL READY!')

        scheduleTimeout(() => {
          setPhase('top-up')
        }, effectiveTurbo ? 280 : 620)
      } else {
        setRingLocked([true, true, false])
        playSound('upgraderMiss')
        setHostMood('bust')
        setHostCallout('CORE RING MISSED NOTCH — SPIN AGAIN OR USE 2× GOLDEN RING!')
        // Record missed qualifier spin in wallet & results
        walletStore.getState().creditReturn(0, GAME_SLUG, {
          stage: 'qualifier-miss',
          multiplier: 0,
          nonce: receipt.nonce,
        })
        setResults((prev) =>
          [
            {
              id: `bv-q-${Date.now().toString(36)}-${receipt.nonce}`,
              game: GAME_SLUG,
              stake: entryCost,
              payout: 0,
              net: -entryCost,
              multiplier: 0,
              won: false,
              nonce: receipt.nonce,
              roll: receipt.roll,
              fairness: receipt,
              createdAt: Date.now(),
              meta: { stage: 'Vault Lock Miss' },
            },
            ...prev,
          ].slice(0, 18),
        )
      }
    }, resolveAt)
  }, [
    balance,
    clearTimers,
    effectiveTurbo,
    entryCost,
    guaranteedBoost,
    initializeBriefcaseRound,
    phase,
    ringAngles,
    safeStake,
    scheduleTimeout,
    vaultSpinning,
  ])

  // ---------------------------------------------------------------------------
  // Phase 2: Optional Briefcase Top-Up Multiplier Wheel
  // ---------------------------------------------------------------------------

  const handleSpinTopUpWheel = useCallback(() => {
    if (phase !== 'top-up' || topUpSpinning) return
    if (topUpSpinCost > balance) {
      playSound('lose')
      setHostCallout('NOT ENOUGH GC FOR TOP-UP SPIN!')
      return
    }
    if (!walletStore.getState().placeStake(topUpSpinCost, GAME_SLUG)) {
      playSound('lose')
      return
    }

    setTopUpSpinning(true)
    setTotalRoundStake((prev) => round2(prev + topUpSpinCost))
    playSound('spin')
    triggerHaptic('spinKick')
    setHostMood('deal')
    setHostCallout(
      `BOOSTING BRIEFCASE #${String(selectedTopUpCase).padStart(2, '0')} ON THE TOP-UP WHEEL...`,
    )

    const segIdx = Math.min(
      TOP_UP_SEGMENTS.length - 1,
      Math.floor(nextFloat(`bankers-vault:topup:${topUpSpinsCount}`) * TOP_UP_SEGMENTS.length),
    )
    const seg = TOP_UP_SEGMENTS[segIdx]
    const sliceDeg = 360 / TOP_UP_SEGMENTS.length
    const targetMod = ((-segIdx * sliceDeg) % 360 + 360) % 360
    const curMod = ((topUpWheelRot % 360) + 360) % 360
    let delta = targetMod - curMod
    if (delta <= 0) delta += 360
    const spins = effectiveTurbo ? 2 : 4
    setTopUpWheelRot((prev) => prev + spins * 360 + delta)

    scheduleTimeout(() => {
      setTopUpSpinning(false)
      setTopUpSpinsCount((prev) => prev + 1)
      playSound('slotCoinShower')
      setBriefcases((prev) =>
        prev.map((c) =>
          c.caseNumber === selectedTopUpCase
            ? { ...c, topUpMult: round2(c.topUpMult + seg.addMult) }
            : c,
        ),
      )
      setLastTopUpNote(
        `Briefcase #${String(selectedTopUpCase).padStart(2, '0')} charged with ${seg.label}! Spin again or enter the Arena!`,
      )
      setHostMood('win')
      setHostCallout(
        `${seg.label} ADDED TO CASE #${String(selectedTopUpCase).padStart(2, '0')}!`,
      )
    }, effectiveTurbo ? 520 : 1420)
  }, [
    balance,
    effectiveTurbo,
    phase,
    scheduleTimeout,
    selectedTopUpCase,
    topUpSpinCost,
    topUpSpinning,
    topUpSpinsCount,
    topUpWheelRot,
  ])

  const handleEnterBriefcaseArena = useCallback(() => {
    if (phase !== 'top-up' || topUpSpinning) return
    playSound('briefcaseOpen')
    triggerHaptic('spinKick')
    setPhase('arena')
    setArenaStage('opening')
    setCurrentRoundIdx(0)
    setOpenedThisRound(0)
    setHostMood('deal')
    setHostCallout('ROUND 1 LIVE — OPEN 4 BRIEFCASES TO SUMMON THE BANKER!')
  }, [phase, topUpSpinning])

  // ---------------------------------------------------------------------------
  // Phase 3: Open Briefcases, Mathematical EV AI Banker & Final 2 Showdown
  // ---------------------------------------------------------------------------

  const triggerBankerCall = useCallback(
    (updatedCases: BriefcaseItem[], roundIdx: number) => {
      const remaining = updatedCases.filter((c) => !c.opened)
      const sumMult = remaining.reduce((acc, c) => acc + c.baseMult + c.topUpMult, 0)
      const expectedMeanMult = remaining.length > 0 ? sumMult / remaining.length : 0
      const roundFactor = BANKER_ROUND_FACTORS[roundIdx] ?? 0.96
      const offerMult = round2(expectedMeanMult * roundFactor)
      const boostedOfferGc = round2(
        oddsPayoutMultiplier(offerMult, 0.9635, oddsMode) * vaultUnit,
      )
      const commentary = buildBankerCommentary(remaining, roundIdx)

      playSound('bankerRing')
      triggerHaptic('teasePulse')
      scheduleTimeout(() => playSound('bankerRing', { rate: 1.06, volumeScale: 0.9 }), 240)
      setBankerOffer({
        roundIndex: roundIdx,
        remainingCount: remaining.length,
        expectedMeanMult: round2(expectedMeanMult),
        roundFactor,
        offerMult,
        offerGc: boostedOfferGc,
        commentary,
      })
      setLastBankerOfferGc(boostedOfferGc)
      setArenaStage('banker-offer')
      setHostMood('tension')
      setHostCallout(commentary)
    },
    [oddsMode, scheduleTimeout, vaultUnit],
  )

  const handleOpenBriefcase = useCallback(
    (caseNumber: number) => {
      if (phase !== 'arena' || arenaStage !== 'opening') return
      const target = briefcases.find((c) => c.caseNumber === caseNumber)
      if (!target || target.opened || target.isPlayerCase) return

      const quota = ROUND_OPEN_QUOTAS[currentRoundIdx] ?? 2
      const updated = briefcases.map((c) =>
        c.caseNumber === caseNumber
          ? { ...c, opened: true, openedInRound: currentRoundIdx + 1 }
          : c,
      )
      const openedItem = updated.find((c) => c.caseNumber === caseNumber)!
      const totalVal = round2(openedItem.baseMult + openedItem.topUpMult)

      // Sound cue: always pop latches with studio briefcaseOpen, then layer emotional reaction
      playSound('briefcaseOpen')
      triggerHaptic('tap')
      if (openedItem.baseMult <= 2.5) {
        setHostMood('win')
        setHostCallout(`BLUE KNOCKOUT! CASE #${String(caseNumber).padStart(2, '0')} HAD ${formatMultBadge(totalVal)}!`)
      } else if (openedItem.baseMult >= 100) {
        scheduleTimeout(() => playSound('lose'), 110)
        setHostMood('bust')
        setHostCallout(`OUCH! ${formatMultBadge(totalVal)} ELIMINATED FROM THE VAULT!`)
      } else {
        scheduleTimeout(() => playSound('caseRare'), 110)
        setHostMood('tension')
        setHostCallout(`CASE #${String(caseNumber).padStart(2, '0')} REVEALED ${formatMultBadge(totalVal)}!`)
      }

      setBriefcases(updated)
      setLastRevealedCase(openedItem)

      const nextOpenedCount = openedThisRound + 1
      setOpenedThisRound(nextOpenedCount)

      if (nextOpenedCount >= quota) {
        scheduleTimeout(
          () => triggerBankerCall(updated, currentRoundIdx),
          effectiveTurbo ? 260 : 620,
        )
      }
    },
    [
      arenaStage,
      briefcases,
      currentRoundIdx,
      effectiveTurbo,
      openedThisRound,
      phase,
      scheduleTimeout,
      triggerBankerCall,
    ],
  )

  const handleAutoPickRemainingInRound = useCallback(() => {
    if (phase !== 'arena' || arenaStage !== 'opening') return
    const quota = ROUND_OPEN_QUOTAS[currentRoundIdx] ?? 2
    const need = Math.max(0, quota - openedThisRound)
    if (need <= 0) return

    const eligible = briefcases.filter((c) => !c.opened && !c.isPlayerCase)
    const shuffled = fairFisherYates(
      `bankers-vault:autopick:r${currentRoundIdx}:${openedThisRound}`,
      eligible,
    )
    const toOpen = new Set(shuffled.slice(0, need).map((c) => c.caseNumber))
    const updated = briefcases.map((c) =>
      toOpen.has(c.caseNumber) ? { ...c, opened: true, openedInRound: currentRoundIdx + 1 } : c,
    )
    const lastPicked = shuffled[need - 1] ?? null

    playSound('briefcaseOpen')
    setBriefcases(updated)
    setLastRevealedCase(lastPicked ? { ...lastPicked, opened: true } : null)
    setOpenedThisRound(quota)
    scheduleTimeout(
      () => triggerBankerCall(updated, currentRoundIdx),
      effectiveTurbo ? 220 : 520,
    )
  }, [
    arenaStage,
    briefcases,
    currentRoundIdx,
    effectiveTurbo,
    openedThisRound,
    phase,
    scheduleTimeout,
    triggerBankerCall,
  ])

  // Settle Show (either ACCEPT DEAL or KEEP/SWAP Final 2)
  const settleVaultShow = useCallback(
    (params: {
      decision: 'DEAL' | 'KEEP' | 'SWAP'
      payoutGc: number
      wonCaseMult: number
      allCases: BriefcaseItem[]
      otherCase: BriefcaseItem | null
      offerReferenceGc: number | null
    }) => {
      const { decision, payoutGc, wonCaseMult, allCases, otherCase, offerReferenceGc } = params
      const playerCase = allCases.find((c) => c.isPlayerCase)!
      const playerCaseMult = round2(playerCase.baseMult + playerCase.topUpMult)
      const playerCaseGc = round2(
        oddsPayoutMultiplier(playerCaseMult, 0.9635, oddsMode) * vaultUnit,
      )

      const effectiveMult = totalRoundStake > 0 ? round2(payoutGc / totalRoundStake) : 0
      const net = round2(payoutGc - totalRoundStake)

      // Did the player beat the Banker?
      // - If DEAL: beat Banker if deal payout >= what was inside your Vault Case!
      // - If KEEP / SWAP: beat Banker if final case payout >= last Banker offer!
      const beatBanker =
        decision === 'DEAL'
          ? payoutGc >= playerCaseGc
          : offerReferenceGc !== null
            ? payoutGc >= offerReferenceGc
            : payoutGc >= totalRoundStake

      walletStore.getState().creditReturn(payoutGc, GAME_SLUG, {
        decision,
        wonCaseMult,
        playerCaseMult,
        beatBanker,
        multiplier: effectiveMult,
        nonce: roundReceipt?.nonce,
      })

      // Reveal player's case & remaining case for dramatic transparency
      setBriefcases((prev) =>
        prev.map((c) => (c.isPlayerCase || (otherCase && c.caseNumber === otherCase.caseNumber) ? { ...c, opened: true } : c)),
      )

      const headline =
        decision === 'DEAL'
          ? beatBanker
            ? `MASTERFUL DEAL! You beat the Banker (Your Case held ${formatCompactGc(playerCaseGc)})!`
            : `DEAL LOCKED! Collected ${formatCompactGc(payoutGc)} (Your Case held ${formatCompactGc(playerCaseGc)}).`
          : decision === 'SWAP'
            ? `BRIEFCASE SWAPPED! Opened #${String(otherCase?.caseNumber ?? 0).padStart(2, '0')} for ${formatCompactGc(payoutGc)}!`
            : `KEPT VAULT CASE #${String(playerCase.caseNumber).padStart(2, '0')}! Revealed ${formatCompactGc(payoutGc)}!`

      setSettledSummary({
        decision,
        payoutGc,
        effectiveMult,
        wonCaseMult,
        playerOriginalCaseNumber: playerCase.caseNumber,
        playerOriginalCaseMult: playerCaseMult,
        playerOriginalCaseGc: playerCaseGc,
        otherFinalCaseNumber: otherCase?.caseNumber ?? null,
        otherFinalCaseMult: otherCase ? round2(otherCase.baseMult + otherCase.topUpMult) : null,
        lastBankerOfferGc: offerReferenceGc,
        beatBanker,
        headline,
      })
      setArenaStage('settled')
      setBankerOffer(null)
      setLastPayout(payoutGc)

      if (decision === 'KEEP' || decision === 'SWAP' || effectiveMult >= 10 || wonCaseMult >= 10) {
        setCutIn({
          id: `bv-win-${Date.now()}-${roundReceipt?.nonce ?? 0}`,
          badge: decision === 'DEAL' ? 'BIG BANKER DEAL' : 'FINAL VAULT REVEAL',
          title:
            decision === 'DEAL'
              ? `${effectiveMult.toFixed(1)}× DEAL!`
              : `${formatMultBadge(wonCaseMult)} REVEALED!`,
          subtitle: `+${formatCompactGc(payoutGc)} · ${beatBanker ? 'BEAT THE BANKER!' : 'VAULT SETTLED'}`,
          mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
          accentHex: '#facc15',
          secondaryHex: '#e11d48',
        })
      }

      if (effectiveMult >= 4 || wonCaseMult >= 100) {
        playSound('bigwin')
        triggerHaptic('bigWin')
        setBigWin({
          amount: payoutGc,
          multiplier: effectiveMult,
          hitContext:
            decision === 'DEAL'
              ? beatBanker
                ? `BANKER BEATEN · ${effectiveMult.toFixed(1)}× DEAL`
                : `VAULT DEAL LOCKED · ${effectiveMult.toFixed(1)}×`
              : decision === 'SWAP'
                ? `BRIEFCASE SWAP HIT · ${wonCaseMult}×`
                : `VAULT CASE #${String(playerCase.caseNumber).padStart(2, '0')} · ${wonCaseMult}×`,
          hitSubdetail: headline,
        })
        setHostMood('bigwin')
        setHostCallout(`VAULT LEGEND! COLLECTED ${formatCompactGc(payoutGc)}!`)
        confetti({ particleCount: 120, spread: 80, origin: { y: 0.54 } })
      } else if (payoutGc >= totalRoundStake) {
        playSound('cashout')
        triggerHaptic('win')
        setHostMood('win')
        setHostCallout(beatBanker ? 'YOU BEAT THE BANKER!' : `COLLECTED ${formatCompactGc(payoutGc)}!`)
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.58 } })
      } else {
        playSound('win')
        if (payoutGc > 0) triggerHaptic('win')
        setHostMood('idle')
        setHostCallout(`VAULT SETTLED · ${formatCompactGc(payoutGc)} CREDITED!`)
      }

      const histEntry: RoundHistoryItem = {
        id: `bv-${Date.now().toString(36)}-${roundReceipt?.nonce ?? 0}`,
        decision: decision === 'DEAL' ? 'DEAL' : 'CASE',
        payoutGc,
        stakeGc: totalRoundStake,
        wonMult: wonCaseMult,
        playerCaseMult,
        bankerOfferGc: offerReferenceGc,
        beatBanker,
      }
      setRoundHistory((prev) => [histEntry, ...prev].slice(0, 16))

      const betRes: BetResult = {
        id: histEntry.id,
        game: GAME_SLUG,
        stake: totalRoundStake,
        payout: payoutGc,
        net,
        multiplier: effectiveMult,
        won: payoutGc >= totalRoundStake,
        nonce: roundReceipt?.nonce,
        roll: roundReceipt?.roll,
        fairness: roundReceipt ?? undefined,
        createdAt: Date.now(),
        meta: { decision, wonCaseMult, playerCaseMult, beatBanker },
      }
      setResults((prev) => [betRes, ...prev].slice(0, 18))
    },
    [oddsMode, roundReceipt, totalRoundStake, vaultUnit],
  )

  const handleAcceptDeal = useCallback(() => {
    if (!bankerOffer || arenaStage !== 'banker-offer') return
    playSound('cashout')
    settleVaultShow({
      decision: 'DEAL',
      payoutGc: bankerOffer.offerGc,
      wonCaseMult: bankerOffer.offerMult,
      allCases: briefcases,
      otherCase: null,
      offerReferenceGc: bankerOffer.offerGc,
    })
  }, [arenaStage, bankerOffer, briefcases, settleVaultShow])

  const handleNoDeal = useCallback(() => {
    if (!bankerOffer || arenaStage !== 'banker-offer') return
    playSound('slotSlam')
    setBankerOffer(null)

    if (currentRoundIdx >= ROUND_OPEN_QUOTAS.length - 1) {
      // Entering Final 2 Showdown!
      setArenaStage('final-two')
      setHostMood('bigwin')
      setHostCallout('NO DEAL! FINAL 2 BRIEFCASES — KEEP YOUR CASE OR SWAP?')
      return
    }

    const nextRound = currentRoundIdx + 1
    setCurrentRoundIdx(nextRound)
    setOpenedThisRound(0)
    setArenaStage('opening')
    setHostMood('deal')
    setHostCallout(
      `NO DEAL! ROUND ${nextRound + 1} — OPEN ${ROUND_OPEN_QUOTAS[nextRound]} BRIEFCASES!`,
    )
  }, [arenaStage, bankerOffer, currentRoundIdx])

  const handleFinalTwoDecision = useCallback(
    (choice: 'KEEP' | 'SWAP') => {
      if (arenaStage !== 'final-two') return
      const playerCase = briefcases.find((c) => c.isPlayerCase)
      const otherCase = briefcases.find((c) => !c.isPlayerCase && !c.opened) ?? null
      if (!playerCase) return

      const chosen = choice === 'SWAP' && otherCase ? otherCase : playerCase
      const wonMult = round2(chosen.baseMult + chosen.topUpMult)
      const payoutGc = round2(
        oddsPayoutMultiplier(wonMult, 0.9635, oddsMode) * vaultUnit,
      )
      playSound('briefcaseOpen')
      playSound('caseKnife')
      settleVaultShow({
        decision: choice,
        payoutGc,
        wonCaseMult: wonMult,
        allCases: briefcases,
        otherCase,
        offerReferenceGc: lastBankerOfferGc,
      })
    },
    [arenaStage, briefcases, lastBankerOfferGc, oddsMode, settleVaultShow, vaultUnit],
  )

  const handleResetToVaultLock = useCallback(() => {
    playSound('click')
    setPhase('vault-lock')
    setRingLocked([false, false, false])
    setSettledSummary(null)
    setBankerOffer(null)
    setHostMood('idle')
    setHostCallout('NEW SHOW READY — SET STAKE & UNLOCK THE VAULT!')
  }, [])

  // Universal Spacebar = Unlock Vault / Enter Arena / Quick Open / Next Show (never scrolls page down)
  useGameSpacebar(() => {
    if (bigWin) return
    if (phase === 'vault-lock') {
      if (!vaultSpinning && entryCost > 0 && entryCost <= balance) {
        handleSpinVaultLock()
      }
      return
    }
    if (phase === 'top-up') {
      if (!topUpSpinning) {
        handleEnterBriefcaseArena()
      }
      return
    }
    if (phase === 'arena') {
      if (arenaStage === 'opening') {
        handleAutoPickRemainingInRound()
      } else if (arenaStage === 'settled') {
        handleResetToVaultLock()
      }
    }
  }, true)

  // Derived Arena Values
  const playerCase = useMemo(() => briefcases.find((c) => c.isPlayerCase) ?? null, [briefcases])
  const finalOtherCase = useMemo(
    () => briefcases.find((c) => !c.isPlayerCase && !c.opened) ?? null,
    [briefcases],
  )
  const quotaForRound = ROUND_OPEN_QUOTAS[currentRoundIdx] ?? 2
  const remainingToOpenInRound = Math.max(0, quotaForRound - openedThisRound)

  // Map each of the 16 ladder slots (0..15) to its briefcase's opened state & top-up boost
  const ladderStatus = useMemo(() => {
    return ALL_BASE_MULTIPLIERS.map((baseMult, slotIndex) => {
      const linked = briefcases.find((c) => c.slotIndex === slotIndex)
      const totalMult = linked ? round2(linked.baseMult + linked.topUpMult) : baseMult
      const opened = linked ? linked.openedInRound !== null : false
      const topUpAdded = linked?.topUpMult ?? 0
      const gcVal =
        vaultUnit > 0
          ? round2(oddsPayoutMultiplier(totalMult, 0.9635, oddsMode) * vaultUnit)
          : round2(totalMult * ((safeStake * 2) / VAULT_EV_DIVISOR))
      return { slotIndex, baseMult, totalMult, topUpAdded, opened, gcVal }
    })
  }, [briefcases, oddsMode, safeStake, vaultUnit])

  const lowLadder = ladderStatus.slice(0, 8)
  const highLadder = ladderStatus.slice(8, 16)

  // Banker Beat-Rate Stats
  const beatRateStats = useMemo(() => {
    const total = roundHistory.length
    const beaten = roundHistory.filter((r) => r.beatBanker).length
    const deals = roundHistory.filter((r) => r.decision === 'DEAL').length
    const cases = total - deals
    const pct = total > 0 ? Math.round((beaten / total) * 100) : null
    return { total, beaten, deals, cases, pct }
  }, [roundHistory])

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={vaultSpinning || topUpSpinning || phase === 'top-up' || (phase === 'arena' && arenaStage !== 'settled')}
      results={results}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1380px] flex-col gap-2.5 overflow-x-clip md:gap-3.5">
        {/* Top Broadcast Studio Header: Live2D Host + 3-Phase Stepper + Beat-Rate History */}
        <div className="flex min-w-0 flex-col gap-2 rounded-2xl border border-amber-400/25 bg-[radial-gradient(circle_at_top_left,rgba(244,63,94,0.18),transparent_48%),linear-gradient(180deg,#1a0c16_0%,#090d16_100%)] p-2 shadow-xl sm:p-3.5 md:gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <Live2DTableHost hostId="baccarat" mood={hostMood} callout={hostCallout} compact />
            </div>

            {/* 3-Phase TV Show Stepper */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'vault-lock', num: '1', label: 'Vault Lock' },
                  { id: 'top-up', num: '2', label: 'Top-Up' },
                  { id: 'arena', num: '3', label: '16 Cases' },
                ] as const
              ).map((step) => {
                const active = phase === step.id
                const done =
                  (phase === 'top-up' && step.id === 'vault-lock') ||
                  (phase === 'arena' && step.id !== 'arena')
                return (
                  <span
                    key={step.id}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                      active
                        ? 'border-amber-300 bg-amber-400/20 text-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.28)]'
                        : done
                          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/10 bg-black/40 text-slate-400'
                    }`}
                  >
                    <span className="grid h-4 w-4 place-items-center rounded-full bg-black/50 text-[9px]">
                      {done ? '✓' : step.num}
                    </span>
                    {step.label}
                  </span>
                )
              })}

              <span
                className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-black tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}55`,
                  backgroundColor: `${oddsCfg.accentHex}18`,
                  color: oddsCfg.accentHex,
                }}
              >
                <Sparkles className="h-3 w-3" />
                {effectiveRtpPct.toFixed(1)}% RTP
              </span>

              <div className="rounded-xl border border-white/10 bg-black/45 px-2.5 py-1 text-right">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-400">
                  Last Return
                </span>
                <strong className="text-xs font-black text-amber-300 tabular-nums">
                  {lastPayout === null ? '—' : formatCompactGc(lastPayout)}
                </strong>
              </div>
            </div>
          </div>

          {/* Round History Strip (DEAL vs CASE) & Banker Beat-Rate Stats */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-rose-300/85">
                Vault Log
              </span>
              <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                {roundHistory.length === 0 ? (
                  <span className="text-[11px] font-semibold text-slate-400">
                    Unlock the Titanium Vault to play the 16-Briefcase Live Studio Show
                  </span>
                ) : (
                  roundHistory.map((item) => (
                    <span
                      key={item.id}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black tabular-nums ${
                        item.decision === 'DEAL'
                          ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                          : 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                      }`}
                    >
                      <span>{item.decision}</span>
                      <span className="text-white">{formatCompactGc(item.payoutGc)}</span>
                      <span className={item.beatBanker ? 'text-emerald-300' : 'text-rose-300'}>
                        {item.beatBanker ? '★' : '·'}
                      </span>
                    </span>
                  ))
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 text-[10px] font-bold text-slate-300 tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/40 px-2 py-0.5">
                <BarChart3 className="h-3 w-3 text-amber-300" />
                Beat Banker:{' '}
                <strong className="text-emerald-300">
                  {beatRateStats.pct === null
                    ? '—'
                    : `${beatRateStats.beaten}/${beatRateStats.total} (${beatRateStats.pct}%)`}
                </strong>
              </span>
              <span className="hidden rounded-md border border-white/10 bg-black/40 px-2 py-0.5 sm:inline">
                DEAL {beatRateStats.deals} · CASE {beatRateStats.cases}
              </span>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* PHASE 1: VAULT LOCK QUALIFIER WHEEL                               */}
        {/* ================================================================= */}
        <AnimatePresence mode="wait">
          {phase === 'vault-lock' && (
            <motion.div
              key="phase-vault-lock"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="grid min-w-0 grid-cols-1 gap-3.5 lg:grid-cols-12"
            >
              {/* Left 5 Cols: Concentric 3-Ring Titanium Vault Lock */}
              <div className="flex min-w-0 flex-col items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-[radial-gradient(circle_at_50%_30%,rgba(250,204,21,0.12),transparent_60%),linear-gradient(180deg,#111827_0%,#060a13_100%)] p-4 shadow-2xl lg:col-span-5">
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-200">
                    <Lock className="h-3 w-3" />
                    Phase 1 · Vault Qualifier
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setTurboVault((prev) => !prev)
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase transition ${
                      turboVault
                        ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                        : 'border-white/15 bg-black/40 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Zap className="h-3 w-3" />
                    {turboVault ? 'Turbo Vault ON' : 'Normal Vault'}
                  </button>
                </div>

                <TitaniumVaultLockCanvas
                  ringAngles={ringAngles}
                  ringLocked={ringLocked}
                  spinning={vaultSpinning}
                  guaranteedMode={guaranteedBoost}
                  reducedMotion={reducedMotion}
                  turboMode={effectiveTurbo}
                />

                <p className="w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-center text-xs font-semibold text-slate-300">
                  {guaranteedBoost
                    ? 'Golden Ring Boost active: aligns all 3 rings immediately for guaranteed entry to the 16-Briefcase Studio Show!'
                    : 'Standard 1× Vault Lock: align all 3 titanium rings (50% hit rate) to enter the full 2×-powered Vault Pool!'}
                </p>
              </div>

              {/* Right 7 Cols: Stake Config, Mode Selector & Preview of 16 Vault Multipliers */}
              <div className="flex min-w-0 flex-col justify-between gap-3.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-xl lg:col-span-7">
                <div className="space-y-3.5">
                  <div>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                        Base Bet (GC)
                      </span>
                      <span className="text-xs font-bold text-slate-300 tabular-nums">
                        Bankroll:{' '}
                        <strong className="text-amber-300">{formatCompactGc(balance)}</strong>
                      </span>
                    </div>

                    {/* Stake Input + ½ / 2× */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex min-w-[150px] flex-1 items-center rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2">
                        <input
                          type="number"
                          min={1}
                          step="any"
                          disabled={vaultSpinning}
                          value={stake}
                          onChange={(e) => {
                            const val = Number(e.target.value)
                            if (Number.isFinite(val) && val >= 0) setStake(val)
                          }}
                          aria-label="Base bet in GC"
                          className="w-full min-w-0 bg-transparent text-sm font-black text-white outline-none tabular-nums"
                        />
                        <span className="ml-2 shrink-0 text-[10px] font-black text-amber-300">
                          GC
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={vaultSpinning}
                        onClick={() => {
                          playSound('click')
                          setStake(round2(Math.max(1, safeStake / 2)))
                        }}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-black text-slate-200 hover:border-amber-400/50"
                      >
                        ½
                      </button>
                      <button
                        type="button"
                        disabled={vaultSpinning}
                        onClick={() => {
                          playSound('click')
                          setStake(round2(Math.min(balance, safeStake * 2)))
                        }}
                        className="rounded-xl border border-[var(--border)] bg-[var(--bg-input)] px-3 py-2 text-xs font-black text-slate-200 hover:border-amber-400/50"
                      >
                        2×
                      </button>
                    </div>

                    {/* Adaptive High-Roller Quick Stake Pills */}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {stakePresets.map((preset) => {
                        const active = Math.abs(safeStake - preset.amount) < 0.01
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            disabled={vaultSpinning}
                            onClick={() => {
                              playSound('chip')
                              triggerHaptic('tap')
                              setStake(preset.amount)
                            }}
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-black transition tabular-nums ${
                              active
                                ? 'border-amber-300 bg-amber-400/20 text-amber-200 shadow'
                                : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:border-amber-400/45 hover:text-white'
                            }`}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Ring Unlock Mode Selector (Standard 1× vs Guaranteed Golden Ring 2×) */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={vaultSpinning}
                      onClick={() => {
                        playSound('click')
                        setGuaranteedBoost(false)
                      }}
                      className={`flex flex-col items-start rounded-xl border-2 p-3 text-left transition ${
                        !guaranteedBoost
                          ? 'border-sky-400 bg-sky-500/15 shadow-[0_0_16px_rgba(56,189,248,0.22)]'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-xs font-black text-white">Standard Qualifier</span>
                        <span className="rounded-full bg-sky-500/25 px-2 py-0.5 text-[10px] font-black text-sky-200 tabular-nums">
                          1× · {formatCompactGc(safeStake)}
                        </span>
                      </div>
                      <span className="mt-1 text-[10.5px] font-semibold text-slate-300">
                        50% chance to align all 3 rings &amp; enter the full 2× Vault Pool (higher variance).
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={vaultSpinning}
                      onClick={() => {
                        playSound('click')
                        setGuaranteedBoost(true)
                      }}
                      className={`flex flex-col items-start rounded-xl border-2 p-3 text-left transition ${
                        guaranteedBoost
                          ? 'border-amber-300 bg-amber-500/15 shadow-[0_0_18px_rgba(251,191,36,0.26)]'
                          : 'border-[var(--border)] bg-[var(--bg-canvas)]/70 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-black text-amber-200">
                          <Crown className="h-3.5 w-3.5" />
                          Golden Ring Boost
                        </span>
                        <span className="rounded-full bg-amber-400/25 px-2 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                          2× · {formatCompactGc(round2(safeStake * 2))}
                        </span>
                      </div>
                      <span className="mt-1 text-[10.5px] font-semibold text-slate-300">
                        100% guaranteed instant vault unlock straight into Top-Up &amp; 16-Briefcase Show!
                      </span>
                    </button>
                  </div>

                  {/* Preview of the 16 Briefcase Multipliers Inside the Vault */}
                  <div className="rounded-xl border border-white/10 bg-black/35 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-[10px] font-black uppercase tracking-wider">
                      <span className="text-sky-300">8 Low Cases (0.1× – 2.5×)</span>
                      <span className="text-amber-300">8 High Cases (4× – 500×)</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[10.5px] font-black tabular-nums">
                      <div className="grid grid-cols-4 gap-1">
                        {lowLadder.map((item) => (
                          <div
                            key={item.slotIndex}
                            className="rounded-md border border-sky-500/35 bg-sky-950/60 px-1 py-1 text-center text-sky-200"
                          >
                            {formatMultBadge(item.baseMult)}
                          </div>
                        ))}
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {highLadder.map((item) => (
                          <div
                            key={item.slotIndex}
                            className={`rounded-md border px-1 py-1 text-center ${
                              item.baseMult >= 100
                                ? 'border-amber-300/75 bg-gradient-to-b from-amber-500/30 to-rose-950/80 text-amber-200'
                                : 'border-rose-500/40 bg-rose-950/55 text-rose-200'
                            }`}
                          >
                            {formatMultBadge(item.baseMult)}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-semibold text-slate-400 tabular-nums">
                      <span>Top 500× Vault Briefcase Value:</span>
                      <strong className="text-amber-300">
                        {formatCompactGc(highLadder[7]?.gcVal ?? 0)}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Primary Unlock CTA */}
                <button
                  type="button"
                  disabled={vaultSpinning || entryCost <= 0 || entryCost > balance}
                  onClick={handleSpinVaultLock}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-rose-500 px-6 py-3.5 text-sm font-black text-slate-950 shadow-[0_0_28px_rgba(251,191,36,0.4)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {vaultSpinning ? (
                    <>
                      <KeyRound className="h-4 w-4 animate-spin" />
                      <span>Aligning 3-Ring Titanium Lock...</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="h-4 w-4" />
                      <span>Unlock &amp; Enter Vault ({formatCompactGc(entryCost)})</span>
                      <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                        Space
                      </kbd>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          )}

          {/* ================================================================= */}
          {/* PHASE 2: OPTIONAL BRIEFCASE TOP-UP WHEEL                          */}
          {/* ================================================================= */}
          {phase === 'top-up' && (
            <motion.div
              key="phase-top-up"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid min-w-0 grid-cols-1 gap-3.5 lg:grid-cols-12"
            >
              {/* Left 5 Cols: Top-Up Multiplier Wheel */}
              <div className="flex min-w-0 flex-col items-center justify-between gap-3 rounded-2xl border border-amber-400/35 bg-[radial-gradient(circle_at_50%_30%,rgba(245,158,11,0.16),transparent_60%),#090e1a] p-4 shadow-2xl lg:col-span-5">
                <div className="flex w-full items-center justify-between">
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-200">
                    <Sparkles className="h-3 w-3" />
                    Phase 2 · Optional Top-Up
                  </span>
                  <span className="text-[10.5px] font-bold text-slate-300 tabular-nums">
                    Spins: {topUpSpinsCount}
                  </span>
                </div>

                <TopUpWheelCanvas
                  rotation={topUpWheelRot}
                  spinning={topUpSpinning}
                  reducedMotion={reducedMotion}
                  turboMode={effectiveTurbo}
                />

                <p className="w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-center text-xs font-bold text-amber-100">
                  {lastTopUpNote}
                </p>
              </div>

              {/* Right 7 Cols: Choose Briefcase #01..#16 to Boost or Enter Arena Immediately */}
              <div className="flex min-w-0 flex-col justify-between gap-3.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-4 shadow-xl lg:col-span-7">
                <div>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-black text-white">
                        Charge Any Briefcase (#01–#16) with +5× to +50×
                      </h2>
                      <p className="text-[11px] font-semibold text-slate-400">
                        Your Vault Case is marked in gold — boost it or any floor briefcase before the show starts!
                      </p>
                    </div>
                    <span className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums">
                      Spin Cost: {formatCompactGc(topUpSpinCost)}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {briefcases.map((bc) => {
                      const isSelected = selectedTopUpCase === bc.caseNumber
                      return (
                        <button
                          key={bc.caseNumber}
                          type="button"
                          disabled={topUpSpinning}
                          onClick={() => {
                            playSound('click')
                            setSelectedTopUpCase(bc.caseNumber)
                          }}
                          className={`relative flex flex-col items-center justify-center rounded-xl border-2 px-1.5 py-2.5 text-center transition ${
                            isSelected
                              ? 'border-amber-300 bg-amber-400/20 shadow-[0_0_16px_rgba(251,191,36,0.38)]'
                              : bc.isPlayerCase
                                ? 'border-amber-400/55 bg-amber-950/35 hover:border-amber-300'
                                : 'border-slate-700/80 bg-slate-900/80 hover:border-slate-400'
                          }`}
                        >
                          {bc.isPlayerCase && (
                            <span className="absolute -top-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-amber-300 px-1.5 py-0.5 text-[7.5px] font-black uppercase text-slate-950">
                              YOUR CASE
                            </span>
                          )}
                          <Briefcase
                            className={`h-4 w-4 ${
                              isSelected || bc.isPlayerCase ? 'text-amber-300' : 'text-slate-400'
                            }`}
                          />
                          <span className="mt-1 text-xs font-black text-white tabular-nums">
                            #{String(bc.caseNumber).padStart(2, '0')}
                          </span>
                          {bc.topUpMult > 0 ? (
                            <span className="mt-0.5 rounded bg-emerald-500/25 px-1.5 py-0.5 text-[9px] font-black text-emerald-300 tabular-nums">
                              +{bc.topUpMult}×
                            </span>
                          ) : (
                            <span className="mt-0.5 text-[9px] font-semibold text-slate-500">
                              Ready
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Top-Up Spin + Immediate Enter Arena CTAs */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={topUpSpinning || topUpSpinCost > balance}
                    onClick={handleSpinTopUpWheel}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border-2 border-amber-300/80 bg-amber-500/20 px-4 py-3 text-xs font-black text-amber-200 shadow-lg transition hover:bg-amber-500/30 disabled:opacity-45"
                  >
                    <Flame className="h-4 w-4" />
                    {topUpSpinning
                      ? 'Spinning Top-Up...'
                      : `Boost #${String(selectedTopUpCase).padStart(2, '0')} (${formatCompactGc(topUpSpinCost)})`}
                  </button>

                  <button
                    type="button"
                    disabled={topUpSpinning}
                    onClick={handleEnterBriefcaseArena}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#10b981] px-5 py-3 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.34)] transition hover:brightness-110 disabled:opacity-45"
                  >
                    <span>Enter Briefcase Arena</span>
                    <ArrowRight className="h-4 w-4" />
                    <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                      Space
                    </kbd>
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {/* ================================================================= */}
          {/* PHASE 3: 16-BRIEFCASE LIVE STUDIO ARENA + EV AI BANKER            */}
          {/* ================================================================= */}
          {phase === 'arena' && (
            <motion.div
              key="phase-arena"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-12"
            >
              {/* Mobile Compact Side-by-Side Ladder (visible < lg) */}
              <div className="grid grid-cols-2 gap-2 lg:hidden">
                {/* Low 8 (Steel-Blue) */}
                <div className="space-y-1 rounded-xl border border-sky-500/35 bg-sky-950/35 p-2">
                  <span className="block text-center text-[9px] font-black uppercase tracking-wider text-sky-300">
                    Low Vault
                  </span>
                  {lowLadder.map((row) => (
                    <div
                      key={row.slotIndex}
                      className={`flex items-center justify-between rounded-md border px-2 py-1 text-[10.5px] font-black tabular-nums transition ${
                        row.opened
                          ? 'border-slate-800 bg-slate-950/60 text-slate-600 line-through opacity-45'
                          : 'border-sky-400/50 bg-gradient-to-r from-sky-900/80 to-slate-900/90 text-sky-100'
                      }`}
                    >
                      <span>{formatMultBadge(row.totalMult)}</span>
                      <span className="text-[9.5px] text-sky-300/90">
                        {formatCompactGc(row.gcVal, false)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* High 8 (Molten Gold/Crimson) */}
                <div className="space-y-1 rounded-xl border border-amber-400/40 bg-rose-950/30 p-2">
                  <span className="block text-center text-[9px] font-black uppercase tracking-wider text-amber-300">
                    High Vault
                  </span>
                  {highLadder.map((row) => (
                    <div
                      key={row.slotIndex}
                      className={`flex items-center justify-between rounded-md border px-2 py-1 text-[10.5px] font-black tabular-nums transition ${
                        row.opened
                          ? 'border-slate-800 bg-slate-950/60 text-slate-600 line-through opacity-45'
                          : row.baseMult >= 100
                            ? 'border-amber-300/80 bg-gradient-to-r from-amber-500/30 to-rose-800/80 text-amber-100'
                            : 'border-rose-400/50 bg-gradient-to-r from-rose-900/80 to-amber-950/80 text-rose-100'
                      }`}
                    >
                      <span>{formatMultBadge(row.totalMult)}</span>
                      <span className="text-[9.5px] text-amber-200">
                        {formatCompactGc(row.gcVal, false)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Desktop Left Column (3 Cols): 8 Low Multipliers (Cool Steel-Blue) */}
              <div className="hidden min-w-0 flex-col justify-between gap-1.5 rounded-2xl border border-sky-400/35 bg-[linear-gradient(180deg,#08192b_0%,#050b14_100%)] p-3 shadow-xl lg:col-span-3 lg:flex">
                <div className="flex items-center justify-between border-b border-sky-400/20 pb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-[0.16em] text-sky-300">
                    Low Steel Board
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">0.1× – 2.5×</span>
                </div>
                <div className="flex flex-1 flex-col justify-between gap-1.5">
                  {lowLadder.map((row) => (
                    <div
                      key={row.slotIndex}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-black tabular-nums transition-all ${
                        row.opened
                          ? 'scale-[0.98] border-slate-800 bg-slate-950/70 text-slate-600 line-through opacity-40'
                          : 'border-sky-400/55 bg-gradient-to-r from-sky-600/30 via-sky-900/60 to-slate-950/90 text-white shadow-[inset_0_1px_0_rgba(125,211,252,0.3)]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {formatMultBadge(row.totalMult)}
                        {row.topUpAdded > 0 && !row.opened && (
                          <span className="rounded bg-emerald-400/25 px-1 text-[8.5px] text-emerald-300">
                            +{row.topUpAdded}×
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-bold text-sky-200">
                        {formatCompactGc(row.gcVal)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Center Stage (6 Cols): 16 Briefcases + Your Golden Pedestal + Crimson Banker Phone */}
              <div
                className={`flex min-w-0 flex-col justify-between gap-3 rounded-2xl border p-3.5 transition-all duration-300 lg:col-span-6 ${
                  arenaStage === 'final-two'
                    ? 'border-amber-300/85 bg-[radial-gradient(circle_at_50%_18%,rgba(251,191,36,0.28),transparent_60%),#080c16] shadow-[0_0_60px_rgba(251,191,36,0.38)]'
                    : 'border-amber-400/30 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.12),transparent_55%),#080c16] shadow-2xl'
                }`}
              >
                {/* Round Status Banner */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/50 px-3 py-2">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                      {arenaStage === 'opening'
                        ? `Round ${currentRoundIdx + 1} of 4`
                        : arenaStage === 'banker-offer'
                          ? `Banker Call · After Round ${(bankerOffer?.roundIndex ?? 0) + 1}`
                          : arenaStage === 'final-two'
                            ? 'Final 2 Showdown'
                            : 'Show Settled'}
                    </span>
                    <p className="text-xs font-extrabold text-white">
                      {arenaStage === 'opening'
                        ? `Open ${remainingToOpenInRound} more briefcase${remainingToOpenInRound === 1 ? '' : 's'} to trigger the Banker Phone`
                        : arenaStage === 'banker-offer'
                          ? 'Crimson Banker Phone ringing — DEAL or NO DEAL?'
                          : arenaStage === 'final-two'
                            ? 'Keep your golden Vault Case or Swap for the final briefcase!'
                            : settledSummary?.headline ?? 'Round complete!'}
                    </p>
                  </div>

                  {arenaStage === 'opening' && (
                    <button
                      type="button"
                      onClick={handleAutoPickRemainingInRound}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-2.5 py-1.5 text-[10.5px] font-black text-amber-200 transition hover:bg-amber-500/25"
                    >
                      <span>Quick Open ({remainingToOpenInRound})</span>
                      <kbd className="hidden sm:inline-flex items-center rounded border border-amber-300/35 bg-amber-400/15 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase tracking-wide text-amber-200/90">
                        Space
                      </kbd>
                    </button>
                  )}
                </div>

                {/* Crimson Banker Phone / Final 2 / Settled Takeover OR 16 Metallic Briefcase Grid */}
                <AnimatePresence mode="wait">
                  {arenaStage === 'banker-offer' && bankerOffer ? (
                    <motion.div
                      key={`banker-round-${bankerOffer.roundIndex}`}
                      initial={{ opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className="flex flex-1 flex-col items-center justify-between gap-4 rounded-2xl border-2 border-rose-500/80 bg-[radial-gradient(circle_at_top,rgba(244,63,94,0.28),rgba(12,7,14,0.97))] p-4 text-center shadow-[0_0_40px_rgba(244,63,94,0.34)]"
                    >
                      <div className="flex flex-col items-center">
                        <motion.div
                          animate={{ rotate: [-10, 10, -10, 10, 0], scale: [1, 1.08, 1] }}
                          transition={{ duration: 0.75, repeat: Infinity, repeatDelay: 0.6 }}
                          className="grid h-16 w-16 place-items-center rounded-full border-2 border-rose-300 bg-gradient-to-br from-rose-500 to-red-900 shadow-[0_0_28px_rgba(244,63,94,0.7)]"
                        >
                          <PhoneIncoming className="h-8 w-8 text-white" />
                        </motion.div>

                        <span className="mt-2.5 inline-flex items-center gap-1 rounded-full border border-rose-400/60 bg-rose-500/20 px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-rose-200">
                          <PhoneCall className="h-3 w-3" />
                          Crimson Banker Phone · Live EV Offer
                        </span>

                        <div className="mt-2 text-3xl font-black tracking-tight text-amber-300 tabular-nums sm:text-4xl">
                          {formatCompactGc(bankerOffer.offerGc)}
                        </div>
                        <p className="mt-1 text-xs font-bold text-slate-300 tabular-nums">
                          {formatMultBadge(bankerOffer.offerMult)} Vault Offer ·{' '}
                          {Math.round(bankerOffer.roundFactor * 100)}% of{' '}
                          {formatMultBadge(bankerOffer.expectedMeanMult)} mean ({bankerOffer.remainingCount}{' '}
                          cases left)
                        </p>
                      </div>

                      <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={handleAcceptDeal}
                          className="inline-flex flex-col items-center justify-center rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-emerald-400 px-4 py-3.5 text-slate-950 shadow-[0_0_26px_rgba(251,191,36,0.45)] transition hover:brightness-110 active:scale-[0.98]"
                        >
                          <span className="text-sm font-black uppercase tracking-wider">
                            ACCEPT DEAL
                          </span>
                          <span className="text-[11px] font-extrabold tabular-nums">
                            Collect {formatCompactGc(bankerOffer.offerGc)}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleNoDeal}
                          className="inline-flex flex-col items-center justify-center rounded-xl border-2 border-rose-400/80 bg-rose-600/25 px-4 py-3.5 text-white shadow-lg transition hover:bg-rose-600/40 active:scale-[0.98]"
                        >
                          <span className="text-sm font-black uppercase tracking-wider text-rose-100">
                            NO DEAL
                          </span>
                          <span className="text-[11px] font-bold text-rose-200/90">
                            {currentRoundIdx >= ROUND_OPEN_QUOTAS.length - 1
                              ? 'Enter Final 2 Showdown'
                              : `Continue to Round ${currentRoundIdx + 2}`}
                          </span>
                        </button>
                      </div>
                    </motion.div>
                  ) : arenaStage === 'final-two' && playerCase && finalOtherCase ? (
                    <motion.div
                      key="final-two-showdown"
                      initial={{ opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className="relative flex flex-1 flex-col items-center justify-between gap-4 overflow-hidden rounded-2xl border-2 border-amber-300/90 bg-[radial-gradient(circle_at_50%_0%,rgba(253,224,71,0.34),rgba(217,119,6,0.14)_42%,rgba(10,12,22,0.97)_78%)] p-4 text-center shadow-[0_0_52px_rgba(251,191,36,0.45),inset_0_1px_0_rgba(254,249,195,0.65)]"
                    >
                      {/* Dramatic Golden Overhead Climax Spotlights */}
                      <motion.div
                        aria-hidden="true"
                        animate={{ opacity: [0.45, 0.85, 0.45], scale: [0.96, 1.06, 0.96] }}
                        transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                        className="pointer-events-none absolute -top-20 left-1/2 h-64 w-[135%] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_50%_30%,rgba(254,240,138,0.42),rgba(245,158,11,0.16)_46%,transparent_72%)] blur-xl"
                      />
                      <motion.div
                        aria-hidden="true"
                        animate={{ rotate: [-6, 6, -6], opacity: [0.22, 0.42, 0.22] }}
                        transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                        className="pointer-events-none absolute -top-10 left-1/4 h-64 w-36 origin-top -rotate-12 bg-gradient-to-b from-amber-200/45 via-amber-300/15 to-transparent blur-md"
                      />
                      <motion.div
                        aria-hidden="true"
                        animate={{ rotate: [6, -6, 6], opacity: [0.22, 0.42, 0.22] }}
                        transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                        className="pointer-events-none absolute -top-10 right-1/4 h-64 w-36 origin-top rotate-12 bg-gradient-to-b from-amber-200/45 via-amber-300/15 to-transparent blur-md"
                      />

                      <div className="relative z-10">
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-300 px-3 py-0.5 text-[10px] font-black uppercase tracking-widest text-slate-950 shadow-[0_0_18px_rgba(253,224,71,0.75)]">
                          <Crown className="h-3.5 w-3.5" />
                          Final 2 Vault Showdown
                        </span>
                        <h3 className="mt-2 text-lg font-black text-white drop-shadow-[0_2px_12px_rgba(251,191,36,0.4)]">
                          Will You Keep Your Vault Case or Swap?
                        </h3>
                        <p className="mt-0.5 text-xs font-semibold text-amber-100/85">
                          Only 2 unopened multipliers remain on the board!
                        </p>
                      </div>

                      <div className="relative z-10 grid w-full grid-cols-2 gap-3">
                        <div className="flex flex-col items-center rounded-2xl border-2 border-amber-300 bg-gradient-to-b from-amber-400/25 to-amber-950/55 p-3 shadow-[0_0_32px_rgba(251,191,36,0.42)]">
                          <Briefcase className="h-9 w-9 text-amber-200 drop-shadow-[0_0_12px_rgba(253,224,71,0.85)]" />
                          <span className="mt-1 text-[10px] font-black uppercase text-amber-200">
                            Your Vault Case
                          </span>
                          <strong className="text-2xl font-black text-white tabular-nums">
                            #{String(playerCase.caseNumber).padStart(2, '0')}
                          </strong>
                          {playerCase.topUpMult > 0 && (
                            <span className="mt-1 rounded bg-emerald-400/25 px-1.5 py-0.5 text-[9.5px] font-black text-emerald-300">
                              +{playerCase.topUpMult}× Boosted
                            </span>
                          )}
                        </div>

                        <div className="flex flex-col items-center rounded-2xl border-2 border-amber-200/85 bg-gradient-to-b from-sky-400/20 via-amber-500/15 to-slate-950/75 p-3 shadow-[0_0_30px_rgba(251,191,36,0.34)]">
                          <Briefcase className="h-9 w-9 text-sky-200 drop-shadow-[0_0_12px_rgba(253,224,71,0.7)]" />
                          <span className="mt-1 text-[10px] font-black uppercase text-amber-100">
                            Final Floor Case
                          </span>
                          <strong className="text-2xl font-black text-white tabular-nums">
                            #{String(finalOtherCase.caseNumber).padStart(2, '0')}
                          </strong>
                          {finalOtherCase.topUpMult > 0 && (
                            <span className="mt-1 rounded bg-emerald-400/25 px-1.5 py-0.5 text-[9.5px] font-black text-emerald-300">
                              +{finalOtherCase.topUpMult}× Boosted
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="relative z-10 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => handleFinalTwoDecision('KEEP')}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 px-4 py-3 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.5)] hover:brightness-110"
                        >
                          <ShieldCheck className="h-4 w-4" />
                          KEEP MY CASE (#{String(playerCase.caseNumber).padStart(2, '0')})
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFinalTwoDecision('SWAP')}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-400 to-indigo-500 px-4 py-3 text-sm font-black text-slate-950 shadow-lg hover:brightness-110"
                        >
                          <ArrowLeftRight className="h-4 w-4" />
                          SWAP BRIEFCASE (#{String(finalOtherCase.caseNumber).padStart(2, '0')})
                        </button>
                      </div>
                    </motion.div>
                  ) : arenaStage === 'settled' && settledSummary ? (
                    <motion.div
                      key="settled-vault-banner"
                      initial={{ opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="flex flex-1 flex-col items-center justify-between gap-4 rounded-2xl border-2 border-amber-300/80 bg-[radial-gradient(circle_at_top,rgba(251,191,36,0.22),rgba(8,14,26,0.96))] p-4 text-center shadow-[0_0_36px_rgba(251,191,36,0.28)]"
                    >
                      <div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-[10px] font-black uppercase tracking-widest ${
                            settledSummary.beatBanker
                              ? 'bg-emerald-400 text-slate-950'
                              : 'bg-amber-300 text-slate-950'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {settledSummary.beatBanker ? 'Beat The Banker!' : `${settledSummary.decision} Settled`}
                        </span>
                        <div className="mt-2 text-3xl font-black text-amber-300 tabular-nums">
                          {formatCompactGc(settledSummary.payoutGc)}
                        </div>
                        <p className="mt-1 text-xs font-bold text-slate-200">
                          {settledSummary.headline}
                        </p>
                      </div>

                      <div className="grid w-full grid-cols-2 gap-2 text-left text-xs">
                        <div className="rounded-xl border border-amber-400/40 bg-black/50 p-2.5">
                          <span className="block text-[9.5px] font-bold uppercase text-amber-200/80">
                            Your Vault Case #{String(settledSummary.playerOriginalCaseNumber).padStart(2, '0')}
                          </span>
                          <strong className="mt-0.5 block text-sm font-black text-white tabular-nums">
                            {formatMultBadge(settledSummary.playerOriginalCaseMult)} (
                            {formatCompactGc(settledSummary.playerOriginalCaseGc)})
                          </strong>
                        </div>
                        <div className="rounded-xl border border-white/15 bg-black/50 p-2.5">
                          <span className="block text-[9.5px] font-bold uppercase text-slate-400">
                            {settledSummary.otherFinalCaseNumber
                              ? `Final Case #${String(settledSummary.otherFinalCaseNumber).padStart(2, '0')}`
                              : 'Final Banker Offer'}
                          </span>
                          <strong className="mt-0.5 block text-sm font-black text-amber-300 tabular-nums">
                            {settledSummary.otherFinalCaseNumber && settledSummary.otherFinalCaseMult !== null
                              ? formatMultBadge(settledSummary.otherFinalCaseMult)
                              : settledSummary.lastBankerOfferGc !== null
                                ? formatCompactGc(settledSummary.lastBankerOfferGc)
                                : '—'}
                          </strong>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleResetToVaultLock}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#10b981] px-5 py-3 text-sm font-black text-slate-950 shadow-lg hover:brightness-110"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>Play Next Banker&apos;s Vault Show</span>
                        <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                          Space
                        </kbd>
                      </button>
                    </motion.div>
                  ) : (
                    /* 16 Numbered Metallic Briefcases Grid */
                    <motion.div
                      key="briefcase-grid"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="grid grid-cols-4 gap-2"
                    >
                      {briefcases.map((bc) => {
                        const totalVal = round2(bc.baseMult + bc.topUpMult)
                        const isHigh = bc.baseMult >= 4
                        const clickable = arenaStage === 'opening' && !bc.opened && !bc.isPlayerCase
                        return (
                          <motion.button
                            key={bc.caseNumber}
                            type="button"
                            disabled={!clickable}
                            whileHover={clickable ? { scale: 1.04, y: -2 } : undefined}
                            whileTap={clickable ? { scale: 0.96 } : undefined}
                            onClick={() => handleOpenBriefcase(bc.caseNumber)}
                            className={`relative flex aspect-[5/4] flex-col items-center justify-center rounded-xl border-2 px-1 py-1.5 text-center transition ${
                              bc.isPlayerCase
                                ? 'border-amber-300 bg-gradient-to-b from-amber-500/35 to-amber-950/90 shadow-[0_0_20px_rgba(251,191,36,0.4)]'
                                : bc.opened
                                  ? isHigh
                                    ? 'border-rose-500/35 bg-rose-950/45 opacity-70'
                                    : 'border-sky-500/35 bg-sky-950/45 opacity-70'
                                  : 'cursor-pointer border-slate-500/75 bg-gradient-to-b from-slate-700/80 via-slate-800 to-slate-950 shadow-md hover:border-amber-300'
                            }`}
                          >
                            {/* Metallic Handle Accent */}
                            {!bc.opened && (
                              <span
                                aria-hidden="true"
                                className={`mb-1 h-1.5 w-6 rounded-t-md border-x-2 border-t-2 ${
                                  bc.isPlayerCase ? 'border-amber-200' : 'border-slate-400/75'
                                }`}
                              />
                            )}

                            {bc.isPlayerCase ? (
                              <>
                                <span className="text-[8px] font-black uppercase tracking-wider text-amber-200">
                                  YOUR CASE
                                </span>
                                <strong className="text-base font-black text-white tabular-nums">
                                  #{String(bc.caseNumber).padStart(2, '0')}
                                </strong>
                              </>
                            ) : bc.opened ? (
                              <>
                                <span className="text-[8.5px] font-bold text-slate-400">
                                  #{String(bc.caseNumber).padStart(2, '0')}
                                </span>
                                <strong
                                  className={`text-xs font-black tabular-nums sm:text-sm ${
                                    isHigh ? 'text-amber-300' : 'text-sky-300'
                                  }`}
                                >
                                  {formatMultBadge(totalVal)}
                                </strong>
                              </>
                            ) : (
                              <>
                                <strong className="text-base font-black text-slate-100 tabular-nums sm:text-lg">
                                  {String(bc.caseNumber).padStart(2, '0')}
                                </strong>
                                {bc.topUpMult > 0 && (
                                  <span className="rounded bg-emerald-400/25 px-1 text-[8px] font-black text-emerald-300">
                                    +{bc.topUpMult}×
                                  </span>
                                )}
                              </>
                            )}
                          </motion.button>
                        )
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Golden Pedestal: YOUR VAULT CASE + Last Opened Readout */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/45 bg-gradient-to-r from-amber-950/55 via-slate-950/90 to-slate-950/90 px-3 py-2">
                  <div className="flex items-center gap-2.5">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border-2 border-amber-300 bg-amber-400/20 text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.35)]">
                      <Trophy className="h-5 w-5" />
                    </div>
                    <div>
                      <span className="block text-[9px] font-black uppercase tracking-[0.16em] text-amber-300">
                        Your Vault Case · Golden Pedestal
                      </span>
                      <strong className="text-sm font-black text-white tabular-nums">
                        Briefcase #{playerCase ? String(playerCase.caseNumber).padStart(2, '0') : '01'}
                        {playerCase && playerCase.topUpMult > 0
                          ? ` (+${playerCase.topUpMult}× Top-Up)`
                          : ''}
                      </strong>
                    </div>
                  </div>

                  <div className="text-right text-[11px] font-bold text-slate-300 tabular-nums">
                    {lastRevealedCase ? (
                      <>
                        <span className="block text-[9px] uppercase text-slate-400">
                          Last Opened (#{String(lastRevealedCase.caseNumber).padStart(2, '0')})
                        </span>
                        <strong
                          className={
                            lastRevealedCase.baseMult >= 4 ? 'text-rose-300' : 'text-sky-300'
                          }
                        >
                          {formatMultBadge(lastRevealedCase.baseMult + lastRevealedCase.topUpMult)}
                        </strong>
                      </>
                    ) : (
                      <>
                        <span className="block text-[9px] uppercase text-slate-400">
                          Total Show Stake
                        </span>
                        <strong className="text-white">{formatCompactGc(totalRoundStake)}</strong>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Desktop Right Column (3 Cols): 8 High Multipliers (Molten Gold/Crimson) */}
              <div className="hidden min-w-0 flex-col justify-between gap-1.5 rounded-2xl border border-amber-400/40 bg-[linear-gradient(180deg,#260d14_0%,#0b0810_100%)] p-3 shadow-xl lg:col-span-3 lg:flex">
                <div className="flex items-center justify-between border-b border-amber-400/20 pb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                    High Gold Board
                  </span>
                  <span className="text-[10px] font-bold text-rose-300">4× – 500×</span>
                </div>
                <div className="flex flex-1 flex-col justify-between gap-1.5">
                  {highLadder.map((row) => (
                    <div
                      key={row.slotIndex}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-black tabular-nums transition-all ${
                        row.opened
                          ? 'scale-[0.98] border-slate-800 bg-slate-950/70 text-slate-600 line-through opacity-40'
                          : row.baseMult >= 100
                            ? 'border-amber-300/85 bg-gradient-to-r from-amber-500/35 via-rose-700/65 to-slate-950/90 text-amber-100 shadow-[0_0_14px_rgba(251,191,36,0.22)]'
                            : 'border-rose-400/55 bg-gradient-to-r from-rose-600/30 via-amber-900/50 to-slate-950/90 text-white'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {formatMultBadge(row.totalMult)}
                        {row.topUpAdded > 0 && !row.opened && (
                          <span className="rounded bg-emerald-400/25 px-1 text-[8.5px] text-emerald-300">
                            +{row.topUpAdded}×
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-bold text-amber-200">
                        {formatCompactGc(row.gcVal)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Bottom Virtual Credit Footer Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-[11px] font-semibold text-slate-400">
          <span>
            Banker&apos;s Vault Live · Provably-Fair Fisher-Yates 16-Case Shuffle · Virtual GC
          </span>
          <span className="tabular-nums text-slate-300">
            Active Bankroll: <strong className="text-white">{formatCredits(balance)}</strong>
          </span>
        </div>

        {/* Sticky Mobile Thumb-First Dock (< md) */}
        <div
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-auto w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md md:hidden"
        >
          {phase === 'vault-lock' && (
            <>
              <div className="mb-2 flex items-center justify-between gap-1.5">
                <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {stakePresets.map((preset) => {
                    const active = Math.abs(safeStake - preset.amount) < 0.01
                    return (
                      <button
                        key={`mob-bv-${preset.label}`}
                        type="button"
                        disabled={vaultSpinning}
                        onClick={() => {
                          playSound('chip')
                          triggerHaptic('tap')
                          setStake(preset.amount)
                        }}
                        className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-40 ${
                          active
                            ? 'border-amber-300 bg-amber-400/25 text-amber-200'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
                <span className="shrink-0 rounded-lg border border-amber-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
                  {formatCompactGc(entryCost)}
                </span>
              </div>

              <button
                type="button"
                disabled={vaultSpinning || entryCost <= 0 || entryCost > balance}
                onClick={handleSpinVaultLock}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-rose-500 px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.38)] active:scale-[0.98] disabled:opacity-45"
              >
                <Unlock className="h-4 w-4" />
                <span>
                  {vaultSpinning
                    ? 'Unlocking Vault...'
                    : `Open Vault (${formatCompactGc(entryCost)})`}
                </span>
              </button>
            </>
          )}

          {phase === 'top-up' && (
            <>
              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-black">
                <span className="text-amber-200">
                  Case #{String(selectedTopUpCase).padStart(2, '0')} Selected
                </span>
                <button
                  type="button"
                  disabled={topUpSpinning || topUpSpinCost > balance}
                  onClick={handleSpinTopUpWheel}
                  className="rounded-lg border border-amber-300/70 bg-amber-500/20 px-2.5 py-1 text-[10.5px] font-black text-amber-200 disabled:opacity-40"
                >
                  {topUpSpinning ? 'Boosting...' : `Boost (${formatCompactGc(topUpSpinCost)})`}
                </button>
              </div>
              <button
                type="button"
                disabled={topUpSpinning}
                onClick={handleEnterBriefcaseArena}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#10b981] px-4 py-2.5 text-sm font-black text-slate-950 active:scale-[0.98] disabled:opacity-45"
              >
                <span>Open Vault Arena</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          )}

          {phase === 'arena' && (
            <>
              {arenaStage === 'opening' && (
                <button
                  type="button"
                  onClick={handleAutoPickRemainingInRound}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-rose-500 px-4 py-2.5 text-sm font-black text-slate-950 active:scale-[0.98]"
                >
                  <Briefcase className="h-4 w-4" />
                  <span>Quick Open ({remainingToOpenInRound} Left)</span>
                </button>
              )}
              {arenaStage === 'banker-offer' && bankerOffer && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleAcceptDeal}
                    className="flex min-h-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-amber-300 to-emerald-400 px-3 py-2 text-xs font-black text-slate-950 active:scale-[0.98]"
                  >
                    DEAL ({formatCompactGc(bankerOffer.offerGc)})
                  </button>
                  <button
                    type="button"
                    onClick={handleNoDeal}
                    className="flex min-h-[44px] items-center justify-center rounded-xl border-2 border-rose-400 bg-rose-600/30 px-3 py-2 text-xs font-black text-rose-100 active:scale-[0.98]"
                  >
                    NO DEAL
                  </button>
                </div>
              )}
              {arenaStage === 'final-two' && playerCase && finalOtherCase && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleFinalTwoDecision('KEEP')}
                    className="flex min-h-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 px-3 py-2 text-xs font-black text-slate-950 active:scale-[0.98]"
                  >
                    KEEP #{String(playerCase.caseNumber).padStart(2, '0')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFinalTwoDecision('SWAP')}
                    className="flex min-h-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-sky-400 to-indigo-500 px-3 py-2 text-xs font-black text-slate-950 active:scale-[0.98]"
                  >
                    SWAP #{String(finalOtherCase.caseNumber).padStart(2, '0')}
                  </button>
                </div>
              )}
              {arenaStage === 'settled' && (
                <button
                  type="button"
                  onClick={handleResetToVaultLock}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] to-[#10b981] px-4 py-2.5 text-sm font-black text-slate-950 active:scale-[0.98]"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Open Next Vault</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <AnimeCutInOverlay
        payload={cutIn}
        onComplete={() => setCutIn(null)}
        reducedMotion={reducedMotion}
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="bankers-vault"
        gameTitle="Banker's Vault Live"
        isMidGame={false}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default BankersVaultGame
