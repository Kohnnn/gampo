import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Flame,
  Gauge,
  Plane,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react'
import { playSound } from '../../core/audio'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsBoostedRtp, oddsModeStore } from '../../core/oddsModeStore'
import { formatCompactGc } from '../../core/progressionStore'
import { nextFloat, nextRoll } from '../../core/rng'
import type { BetResult, FairnessReceipt, GameSlug } from '../../core/types'
import { useWalletStore, walletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import { BigWinOverlay, GameWorkspace } from '../../ui'
import { AnimeCutInOverlay, type AnimeCutInPayload } from '../../ui/AnimeCutInOverlay'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'

type CockpitId = 'A' | 'B'
type CockpitStatus = 'idle' | 'armed' | 'flying' | 'ejected' | 'crashed'
type FlightPhase = 'idle' | 'flying' | 'crashed'

interface CockpitState {
  id: CockpitId
  stake: number
  autoEjectEnabled: boolean
  autoEjectAt: number
  status: CockpitStatus
  lockedStake: number
  ejectedAt: number | null
  returnGc: number | null
}

interface RivalPilot {
  id: string
  callsign: string
  stake: number
  targetMult: number
  ejected: boolean
  stalled: boolean
  returnGc: number
}

interface FlightHistoryItem {
  id: string
  crashPoint: number
  hashShort: string
  nonce: number
  rollU: number
}

interface ParachuteEntity {
  id: string
  callsign: string
  multText: string
  x: number
  y: number
  vx: number
  vy: number
  swayPhase: number
  age: number
  isPlayer: boolean
  accentHex: string
}

interface ShockwaveRing {
  id: string
  x: number
  y: number
  radius: number
  maxRadius: number
  alpha: number
  color: string
  label: string
}

interface CrashSpark {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  color: string
}

interface PlasmaTrailParticle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  age: number
  maxAge: number
  color: string
}

interface StarSpec {
  xNorm: number
  yNorm: number
  size: number
  speed: number
  twinkleOffset: number
}

interface QuickStakeOption {
  label: string
  value: number
  isPct?: boolean
}

const GAME_SLUG = 'aviator-jetx' as GameSlug
const BASE_RTP_PCT = 96.5
const MAX_CRASH_MULT = 10_000

const AUTO_EJECT_PRESETS = [1.5, 2, 5, 10] as const

const MACH_MILESTONES: ReadonlyArray<{ mult: number; label: string; color: string }> = [
  { mult: 2, label: 'MACH 2 · 2.00×', color: '#22d3ee' },
  { mult: 5, label: 'HYPERSONIC · 5.00×', color: '#38bdf8' },
  { mult: 10, label: 'ORBITAL · 10.00×', color: '#facc15' },
  { mult: 25, label: 'STRATOSPHERE · 25.00×', color: '#e879f9' },
  { mult: 50, label: 'EXOSPHERE · 50.00×', color: '#fb7185' },
  { mult: 100, label: 'DEEP SPACE · 100×', color: '#fef08a' },
]

const RIVAL_CALLSIGNS = [
  'VIPER-1',
  'GHOST-9',
  'APEX-7',
  'NOVA-3',
  'FALCON-4',
  'RAVEN-6',
  'COMET-2',
  'ORION-8',
  'BLITZ-5',
  'STRATOS-0',
  'KESTREL',
  'TITAN-X',
] as const

function drawInt(scope: string, max: number): number {
  const safeMax = Math.max(1, Math.floor(max))
  return Math.min(safeMax - 1, Math.floor(nextFloat(scope) * safeMax))
}

function getAdaptiveQuickStakes(balance: number): QuickStakeOption[] {
  if (balance >= 1_000_000) {
    return [
      { label: '1K', value: 1_000 },
      { label: '10K', value: 10_000 },
      { label: '50K', value: 50_000 },
      { label: '100K', value: 100_000 },
      { label: '1%', value: Math.max(1, Math.round(balance * 0.01)), isPct: true },
      { label: '5%', value: Math.max(1, Math.round(balance * 0.05)), isPct: true },
    ]
  }
  return [
    { label: '10', value: 10 },
    { label: '50', value: 50 },
    { label: '250', value: 250 },
    { label: '1K', value: 1_000 },
  ]
}

// Strict 96.5% RTP provably-fair crash distribution using nextFloat:
// 3.5% exact instant-stall (1.00×) when u < (1 - rtp), heavy Pareto right tail up to 10,000×.
function computeCrashPoint(rollU: number, effectiveRtpPct: number): number {
  const rtp = Math.min(0.995, Math.max(0.9, effectiveRtpPct / 100))
  const clampedU = Math.min(0.9999999, Math.max(0, rollU))
  const raw = rtp / Math.max(1e-7, 1 - clampedU)
  if (raw < 1.0) return 1.0
  const floored = Math.floor(raw * 100) / 100
  return Math.min(MAX_CRASH_MULT, Math.max(1.0, floored))
}

function buildStaticStarfield(): StarSpec[] {
  // Pure deterministic trigonometric parallax starfield (zero non-deterministic RNG)
  const stars: StarSpec[] = []
  for (let i = 0; i < 68; i += 1) {
    const h1 = Math.abs(Math.sin(i * 12.9898 + 4.1414) * 43758.5453) % 1
    const h2 = Math.abs(Math.sin(i * 78.233 + 1.618) * 28461.1234) % 1
    const h3 = Math.abs(Math.sin(i * 39.425 + 9.21) * 15923.881) % 1
    stars.push({
      xNorm: h1,
      yNorm: h2 * 0.78,
      size: 0.9 + h3 * 1.9,
      speed: 0.08 + h3 * 0.28,
      twinkleOffset: h1 * Math.PI * 2,
    })
  }
  return stars
}

const STARFIELD = buildStaticStarfield()

function pillToneForCrash(mult: number): string {
  if (mult >= 10) {
    return 'border-amber-300/80 bg-gradient-to-r from-amber-500/30 via-fuchsia-500/25 to-amber-400/30 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.3)]'
  }
  if (mult >= 2) {
    return 'border-cyan-400/65 bg-cyan-500/20 text-cyan-200 shadow-[0_0_10px_rgba(34,211,238,0.22)]'
  }
  return 'border-slate-500/50 bg-slate-800/80 text-slate-300'
}

function drawStealthJet(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  pitchRad: number,
  mult: number,
  timeSec: number,
  crashed: boolean,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(pitchRad)

  if (!crashed) {
    // Animated Twin Mach-Diamond Afterburner Plume
    const thrustPulse = 0.85 + Math.sin(timeSec * 42) * 0.18 + Math.cos(timeSec * 29) * 0.08
    const plumeLen = (34 + Math.min(44, Math.log2(Math.max(1, mult)) * 12)) * thrustPulse

    for (const engineY of [-5.5, 5.5]) {
      // Outer amber-magenta plasma envelope
      const outerGrad = ctx.createLinearGradient(-14, engineY, -14 - plumeLen, engineY)
      outerGrad.addColorStop(0, '#ffffff')
      outerGrad.addColorStop(0.25, '#38bdf8')
      outerGrad.addColorStop(0.65, mult >= 10 ? '#e879f9' : '#f59e0b')
      outerGrad.addColorStop(1, 'rgba(249, 115, 22, 0)')

      ctx.beginPath()
      ctx.moveTo(-14, engineY - 3.6)
      ctx.lineTo(-14 - plumeLen, engineY)
      ctx.lineTo(-14, engineY + 3.6)
      ctx.closePath()
      ctx.fillStyle = outerGrad
      ctx.fill()

      // Crisp Mach-diamond shock nodes along exhaust centerline
      for (let d = 1; d <= 3; d += 1) {
        const dx = -15 - (plumeLen * d) / 4.2
        const dw = Math.max(1.5, 3.8 - d * 0.75)
        ctx.beginPath()
        ctx.moveTo(dx + dw, engineY)
        ctx.lineTo(dx, engineY - dw * 0.55)
        ctx.lineTo(dx - dw, engineY)
        ctx.lineTo(dx, engineY + dw * 0.55)
        ctx.closePath()
        ctx.fillStyle = 'rgba(224, 242, 254, 0.92)'
        ctx.fill()
      }
    }
  }

  // Supersonic Delta-Wing Stealth Jet Fuselage
  const bodyGrad = ctx.createLinearGradient(-20, -14, 26, 14)
  bodyGrad.addColorStop(0, crashed ? '#7f1d1d' : '#1e293b')
  bodyGrad.addColorStop(0.5, crashed ? '#ef4444' : '#64748b')
  bodyGrad.addColorStop(1, crashed ? '#fca5a5' : '#e2e8f0')

  // Swept delta wings
  ctx.beginPath()
  ctx.moveTo(26, 0)
  ctx.lineTo(4, -5.5)
  ctx.lineTo(-12, -20)
  ctx.lineTo(-18, -17)
  ctx.lineTo(-11, -5.5)
  ctx.lineTo(-16, -3)
  ctx.lineTo(-16, 3)
  ctx.lineTo(-11, 5.5)
  ctx.lineTo(-18, 17)
  ctx.lineTo(-12, 20)
  ctx.lineTo(4, 5.5)
  ctx.closePath()
  ctx.fillStyle = bodyGrad
  ctx.fill()
  ctx.lineWidth = 1.2
  ctx.strokeStyle = crashed ? '#fecaca' : '#38bdf8'
  ctx.stroke()

  // Twin canted stealth tail stabilizers
  ctx.beginPath()
  ctx.moveTo(-10, -4)
  ctx.lineTo(-19, -11)
  ctx.lineTo(-16, -2.5)
  ctx.closePath()
  ctx.fillStyle = '#0f172a'
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(-10, 4)
  ctx.lineTo(-19, 11)
  ctx.lineTo(-16, 2.5)
  ctx.closePath()
  ctx.fillStyle = '#0f172a'
  ctx.fill()

  // Glowing Cyan Glass Cockpit Canopy
  ctx.beginPath()
  ctx.ellipse(7, 0, 7.5, 2.8, 0, 0, Math.PI * 2)
  ctx.fillStyle = crashed ? '#fbbf24' : '#22d3ee'
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()

  // Wingtip strobe LEDs
  if (!crashed) {
    const strobe = Math.sin(timeSec * 14) > 0 ? 1 : 0.35
    ctx.beginPath()
    ctx.arc(-15, -18.5, 2.1, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(34, 211, 238, ${strobe})`
    ctx.fill()
    ctx.beginPath()
    ctx.arc(-15, 18.5, 2.1, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(250, 204, 21, ${strobe})`
    ctx.fill()
  }

  ctx.restore()
}

function drawParachuteEntity(ctx: CanvasRenderingContext2D, p: ParachuteEntity) {
  const alpha = Math.max(0, Math.min(1, 1 - Math.max(0, p.age - 2.6) / 1.4))
  if (alpha <= 0.02) return

  const sway = Math.sin(p.age * 3.4 + p.swayPhase) * 0.14
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(p.x, p.y)
  ctx.rotate(sway)

  const canopyR = p.isPlayer ? 14 : 11
  // Shroud lines
  ctx.strokeStyle = p.isPlayer ? 'rgba(167, 243, 208, 0.8)' : 'rgba(254, 240, 138, 0.7)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(-canopyR + 1, 0)
  ctx.lineTo(0, 16)
  ctx.moveTo(0, -1)
  ctx.lineTo(0, 16)
  ctx.moveTo(canopyR - 1, 0)
  ctx.lineTo(0, 16)
  ctx.stroke()

  // Glowing Canopy Dome
  const domeGrad = ctx.createRadialGradient(0, -canopyR * 0.5, 2, 0, 0, canopyR)
  if (p.isPlayer) {
    domeGrad.addColorStop(0, '#ecfdf5')
    domeGrad.addColorStop(0.55, p.accentHex)
    domeGrad.addColorStop(1, '#047857')
  } else {
    domeGrad.addColorStop(0, '#fef9c3')
    domeGrad.addColorStop(0.55, '#facc15')
    domeGrad.addColorStop(1, '#b45309')
  }
  ctx.beginPath()
  ctx.arc(0, 0, canopyR, Math.PI, 0)
  ctx.closePath()
  ctx.fillStyle = domeGrad
  ctx.fill()
  ctx.lineWidth = 1.2
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()

  // Pilot Beacon Dot
  ctx.beginPath()
  ctx.arc(0, 17, 2.7, 0, Math.PI * 2)
  ctx.fillStyle = p.isPlayer ? '#00e701' : '#fde047'
  ctx.fill()

  // Floating +X.XX× Callout Pill
  ctx.rotate(-sway)
  const tagText = `${p.callsign} +${p.multText}`
  ctx.font = `900 ${p.isPlayer ? 10 : 9}px ui-sans-serif, system-ui, sans-serif`
  const tw = ctx.measureText(tagText).width + 10
  ctx.beginPath()
  ctx.roundRect(-tw / 2, 22, tw, 15, 6)
  ctx.fillStyle = p.isPlayer ? 'rgba(6, 40, 26, 0.92)' : 'rgba(15, 23, 42, 0.88)'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = p.isPlayer ? p.accentHex : 'rgba(250, 204, 21, 0.7)'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = p.isPlayer ? '#86efac' : '#fef08a'
  ctx.fillText(tagText, 0, 29.5)

  ctx.restore()
}

export function AviatorJetXGame() {
  const balance = useWalletStore((s) => s.balance)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const storeTurboMode = useWalletStore((s) => s.turboMode)
  const oddsMode = oddsModeStore((s) => s.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const effectiveRtpPct = oddsBoostedRtp(BASE_RTP_PCT, oddsMode)

  const quickStakes = useMemo(() => getAdaptiveQuickStakes(balance), [balance])

  const [flightPhase, setFlightPhase] = useState<FlightPhase>('idle')
  const [liveMultiplier, setLiveMultiplier] = useState(1.0)
  const [lastCrashPoint, setLastCrashPoint] = useState<number | null>(null)
  const [turboMach, setTurboMach] = useState<boolean>(() => storeTurboMode)
  const [autoFly, setAutoFly] = useState<boolean>(false)
  const [machBanner, setMachBanner] = useState<{ label: string; color: string } | null>(null)
  const [hostMood, setHostMood] = useState<TableHostMood>('idle')
  const [hostCallout, setHostCallout] = useState<string>('DUAL COCKPITS READY — ARM & LAUNCH!')

  const [cockpitA, setCockpitA] = useState<CockpitState>(() => ({
    id: 'A',
    stake: 50,
    autoEjectEnabled: true,
    autoEjectAt: 1.5,
    status: 'idle',
    lockedStake: 0,
    ejectedAt: null,
    returnGc: null,
  }))
  const [cockpitB, setCockpitB] = useState<CockpitState>(() => ({
    id: 'B',
    stake: 25,
    autoEjectEnabled: true,
    autoEjectAt: 10.0,
    status: 'idle',
    lockedStake: 0,
    ejectedAt: null,
    returnGc: null,
  }))

  const [rivals, setRivals] = useState<RivalPilot[]>([])
  const [history, setHistory] = useState<FlightHistoryItem[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [lastProof, setLastProof] = useState<{
    hash: string
    clientSeed: string
    nonce: number
    rollU: number
    crashPoint: number
  } | null>(null)
  const [bigWin, setBigWin] = useState<{
    amount: number
    multiplier: number
    hitContext?: string
    hitSubdetail?: string
    isMidGame?: boolean
  } | null>(null)
  const [cutIn, setCutIn] = useState<AnimeCutInPayload | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const autoFlyTimerRef = useRef<number | null>(null)
  const machTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  // Live synchronous refs so 60fps Canvas loop and rapid clicks stay race-free
  const cockpitARef = useRef(cockpitA)
  const cockpitBRef = useRef(cockpitB)
  const autoFlyRef = useRef(autoFly)
  const turboMachRef = useRef(turboMach)
  const lastFlownRef = useRef<{ a: boolean; b: boolean }>({ a: true, b: false })

  useEffect(() => {
    cockpitARef.current = cockpitA
  }, [cockpitA])

  useEffect(() => {
    cockpitBRef.current = cockpitB
  }, [cockpitB])

  useEffect(() => {
    autoFlyRef.current = autoFly
  }, [autoFly])

  useEffect(() => {
    turboMachRef.current = turboMach
  }, [turboMach])

  // Keep idle cockpit stakes within bankroll if balance drops below current preset
  useEffect(() => {
    if (flightPhase === 'flying' || balance < 1) return
    setCockpitA((prev) => {
      if (prev.status === 'idle' && prev.stake > balance) {
        const clamped = { ...prev, stake: round2(Math.max(1, Math.floor(balance))) }
        cockpitARef.current = clamped
        return clamped
      }
      return prev
    })
    setCockpitB((prev) => {
      if (prev.status === 'idle' && prev.stake > balance) {
        const clamped = { ...prev, stake: round2(Math.max(1, Math.floor(balance))) }
        cockpitBRef.current = clamped
        return clamped
      }
      return prev
    })
  }, [balance, flightPhase])

  const simRef = useRef<{
    phase: FlightPhase
    startMs: number
    crashTimeMs: number
    crashPoint: number
    rollU: number
    receipt: FairnessReceipt | null
    multiplier: number
    elapsedSec: number
    jetX: number
    jetY: number
    passedMachCount: number
    rivals: RivalPilot[]
    parachutes: ParachuteEntity[]
    shockwaves: ShockwaveRing[]
    sparks: CrashSpark[]
    plasmaTrail: PlasmaTrailParticle[]
    plasmaSeq: number
    lastHudSyncMs: number
  }>({
    phase: 'idle',
    startMs: 0,
    crashTimeMs: 0,
    crashPoint: 2.0,
    rollU: 0.5,
    receipt: null,
    multiplier: 1.0,
    elapsedSec: 0,
    jetX: 80,
    jetY: 240,
    passedMachCount: 0,
    rivals: [],
    parachutes: [],
    shockwaves: [],
    sparks: [],
    plasmaTrail: [],
    plasmaSeq: 0,
    lastHudSyncMs: 0,
  })

  const clearScheduled = useCallback(() => {
    if (autoFlyTimerRef.current !== null) {
      window.clearTimeout(autoFlyTimerRef.current)
      autoFlyTimerRef.current = null
    }
    if (machTimerRef.current !== null) {
      window.clearTimeout(machTimerRef.current)
      machTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearScheduled()
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [clearScheduled])

  const showMachBanner = useCallback((label: string, color: string) => {
    setMachBanner({ label, color })
    if (machTimerRef.current !== null) {
      window.clearTimeout(machTimerRef.current)
    }
    machTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setMachBanner(null)
      machTimerRef.current = null
    }, turboMachRef.current ? 750 : 1450)
  }, [])

  const spawnParachute = useCallback(
    (callsign: string, mult: number, isPlayer: boolean, accentHex: string) => {
      const sim = simRef.current
      sim.parachutes.push({
        id: `para-${callsign}-${Date.now()}-${sim.parachutes.length}`,
        callsign,
        multText: `${mult.toFixed(2)}×`,
        x: sim.jetX,
        y: sim.jetY,
        vx: -22 - nextFloat(`aviator-jetx:para-vx:${callsign}`) * 26,
        vy: 18 + nextFloat(`aviator-jetx:para-vy:${callsign}`) * 14,
        swayPhase: nextFloat(`aviator-jetx:para-sway:${callsign}`) * Math.PI * 2,
        age: 0,
        isPlayer,
        accentHex,
      })
      if (sim.parachutes.length > 18) {
        sim.parachutes.splice(0, sim.parachutes.length - 18)
      }
    },
    [],
  )

  const ejectCockpit = useCallback(
    (cockpitId: CockpitId, exactMultOverride?: number) => {
      const sim = simRef.current
      if (sim.phase !== 'flying') return
      const ref = cockpitId === 'A' ? cockpitARef : cockpitBRef
      const current = ref.current
      if (current.status !== 'flying' || current.lockedStake <= 0) return

      const exitMult = round2(
        Math.max(
          1.01,
          Math.min(sim.crashPoint, exactMultOverride ?? sim.multiplier),
        ),
      )
      const returnGc = round2(current.lockedStake * exitMult)
      const net = round2(returnGc - current.lockedStake)

      // Update ref synchronously to prevent double-ejection races
      const updated: CockpitState = {
        ...current,
        status: 'ejected',
        ejectedAt: exitMult,
        returnGc,
      }
      ref.current = updated
      if (cockpitId === 'A') setCockpitA(updated)
      else setCockpitB(updated)

      walletStore.getState().creditReturn(returnGc, GAME_SLUG, {
        cockpit: cockpitId,
        multiplier: exitMult,
        crashPoint: sim.crashPoint,
        nonce: sim.receipt?.nonce,
      })

      playSound(exitMult >= 5 ? 'bigwin' : 'crashCashout')
      triggerHaptic(exitMult >= 5 ? 'bigWin' : 'win')
      if (exitMult >= 10) {
        setCutIn({
          id: `ajx-eject-${Date.now()}-${cockpitId}`,
          badge: 'SKY-HIGH CASHOUT',
          title: `${exitMult.toFixed(2)}× ORBITAL!`,
          subtitle: `Cockpit ${cockpitId} · +${formatCompactGc(returnGc)}`,
          mascotSrc: '/assets/games/hosts/host-gameshow-win.webp',
          accentHex: '#facc15',
          secondaryHex: '#06b6d4',
        })
      }
      spawnParachute(
        `YOU-${cockpitId}`,
        exitMult,
        true,
        cockpitId === 'A' ? '#00e701' : '#38bdf8',
      )

      setHostMood(exitMult >= 5 ? 'bigwin' : 'win')
      setHostCallout(
        `COCKPIT ${cockpitId} EJECTED @ ${exitMult.toFixed(2)}× (+${formatCompactGc(returnGc)})!`,
      )

      const now = Date.now()
      const betResult: BetResult = {
        id: `ajx-${now}-${cockpitId}`,
        game: GAME_SLUG,
        stake: current.lockedStake,
        payout: returnGc,
        net,
        multiplier: exitMult,
        won: true,
        nonce: sim.receipt?.nonce,
        roll: sim.rollU,
        fairness: sim.receipt ?? undefined,
        createdAt: now,
        meta: { cockpit: cockpitId, crashPoint: sim.crashPoint },
      }
      setResults((prev) => [betResult, ...prev].slice(0, 16))

      if (exitMult >= getBigWinThreshold('crash')) {
        const otherCockpit = cockpitId === 'A' ? cockpitBRef.current : cockpitARef.current
        const otherFlying = otherCockpit.status === 'flying'
        setBigWin({
          amount: returnGc,
          multiplier: exitMult,
          hitContext: `COCKPIT ${cockpitId} EJECT · ${exitMult.toFixed(2)}×`,
          hitSubdetail: `Stake ${formatCompactGc(current.lockedStake)} → Returned ${formatCompactGc(returnGc)} (+${formatCompactGc(net)} Net)`,
          isMidGame: otherFlying || autoFlyRef.current,
        })
      }
    },
    [spawnParachute],
  )

  const launchFlightRef = useRef<((forceFromAutoFly?: boolean) => void) | null>(null)

  const triggerCrashClimax = useCallback(() => {
    const sim = simRef.current
    if (sim.phase !== 'flying') return
    sim.phase = 'crashed'
    sim.crashTimeMs = performance.now()
    sim.multiplier = sim.crashPoint

    playSound('explode')
    setFlightPhase('crashed')
    setLiveMultiplier(sim.crashPoint)
    setLastCrashPoint(sim.crashPoint)

    // Seed fiery red-gold blast sparks deterministically via nextFloat
    const sparks: CrashSpark[] = []
    const sparkPalette = ['#fef08a', '#f59e0b', '#ef4444', '#fb7185', '#ffffff']
    for (let i = 0; i < 38; i += 1) {
      const angle = nextFloat(`aviator-jetx:spark-a:${i}`) * Math.PI * 2
      const speed = 75 + nextFloat(`aviator-jetx:spark-s:${i}`) * 260
      sparks.push({
        x: sim.jetX,
        y: sim.jetY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2 + nextFloat(`aviator-jetx:spark-r:${i}`) * 4.2,
        life: 0,
        maxLife: 0.55 + nextFloat(`aviator-jetx:spark-l:${i}`) * 0.65,
        color: sparkPalette[i % sparkPalette.length],
      })
    }
    sim.sparks = sparks
    sim.shockwaves.push({
      id: `crash-wave-${Date.now()}`,
      x: sim.jetX,
      y: sim.jetY,
      radius: 10,
      maxRadius: 195,
      alpha: 0.95,
      color: '#ef4444',
      label: `STALL @ ${sim.crashPoint.toFixed(2)}×`,
    })

    // Mark remaining un-ejected rivals as stalled
    sim.rivals = sim.rivals.map((r) => (r.ejected ? r : { ...r, stalled: true }))
    setRivals([...sim.rivals])

    // Settle any still-flying cockpits as crashed losses
    const now = Date.now()
    const losses: BetResult[] = []
    let anyCrashed = false

    for (const cid of ['A', 'B'] as const) {
      const ref = cid === 'A' ? cockpitARef : cockpitBRef
      const cur = ref.current
      if (cur.status === 'flying') {
        anyCrashed = true
        const stalledState: CockpitState = {
          ...cur,
          status: 'crashed',
          ejectedAt: null,
          returnGc: 0,
        }
        ref.current = stalledState
        if (cid === 'A') setCockpitA(stalledState)
        else setCockpitB(stalledState)

        losses.push({
          id: `ajx-loss-${now}-${cid}`,
          game: GAME_SLUG,
          stake: cur.lockedStake,
          payout: 0,
          net: -cur.lockedStake,
          multiplier: sim.crashPoint,
          won: false,
          nonce: sim.receipt?.nonce,
          roll: sim.rollU,
          fairness: sim.receipt ?? undefined,
          createdAt: now,
          meta: { cockpit: cid, outcome: 'stall' },
        })
      }
    }

    if (losses.length > 0) {
      setResults((prev) => [...losses, ...prev].slice(0, 16))
    }

    if (anyCrashed) {
      setHostMood('bust')
      setHostCallout(`ENGINE STALL @ ${sim.crashPoint.toFixed(2)}× — RE-ARM FOR NEXT SORTIE!`)
    } else {
      setHostMood('win')
      setHostCallout(`JET STALLED @ ${sim.crashPoint.toFixed(2)}× — CLEAN EJECTION!`)
    }

    const hashShort = sim.receipt?.digest?.slice(0, 12) ?? 'verified'
    const nonce = sim.receipt?.nonce ?? 0
    setHistory((prev) =>
      [
        {
          id: `fh-${now}-${nonce}`,
          crashPoint: sim.crashPoint,
          hashShort,
          nonce,
          rollU: sim.rollU,
        },
        ...prev,
      ].slice(0, 24),
    )

    setLastProof({
      hash: sim.receipt?.digest ?? '',
      clientSeed: sim.receipt?.clientSeed ?? '',
      nonce,
      rollU: sim.rollU,
      crashPoint: sim.crashPoint,
    })

    // Schedule next automatic sortie when Auto-Fly is enabled
    if (autoFlyRef.current) {
      const delayMs = turboMachRef.current ? 750 : 1850
      autoFlyTimerRef.current = window.setTimeout(() => {
        autoFlyTimerRef.current = null
        if (mountedRef.current && autoFlyRef.current) {
          launchFlightRef.current?.(true)
        }
      }, delayMs)
    }
  }, [])

  const launchFlight = useCallback(
    (forceFromAutoFly = false) => {
      const sim = simRef.current
      if (sim.phase === 'flying') return
      clearScheduled()

      const liveBalance = walletStore.getState().balance
      let nextA: CockpitState = { ...cockpitARef.current }
      let nextB: CockpitState = { ...cockpitBRef.current }

      // Clear previous receipt states back to idle unless armed
      if (nextA.status === 'ejected' || nextA.status === 'crashed') {
        nextA = { ...nextA, status: 'idle', lockedStake: 0, ejectedAt: null, returnGc: null }
      }
      if (nextB.status === 'ejected' || nextB.status === 'crashed') {
        nextB = { ...nextB, status: 'idle', lockedStake: 0, ejectedAt: null, returnGc: null }
      }

      if (forceFromAutoFly) {
        // Re-arm whichever cockpits flew on the previous sortie
        if (lastFlownRef.current.a && nextA.status !== 'armed') {
          nextA = { ...nextA, status: 'armed', lockedStake: round2(Math.max(1, nextA.stake)) }
        }
        if (lastFlownRef.current.b && nextB.status !== 'armed') {
          nextB = { ...nextB, status: 'armed', lockedStake: round2(Math.max(1, nextB.stake)) }
        }
      } else if (nextA.status !== 'armed' && nextB.status !== 'armed') {
        // 1-Click Launch Flight auto-arms Cockpit A if neither cockpit is armed!
        nextA = { ...nextA, status: 'armed', lockedStake: round2(Math.max(1, nextA.stake)) }
      }

      const wantA = nextA.status === 'armed'
      const wantB = nextB.status === 'armed'
      const stakeA = wantA ? round2(Math.max(1, nextA.lockedStake || nextA.stake)) : 0
      const stakeB = wantB ? round2(Math.max(1, nextB.lockedStake || nextB.stake)) : 0
      const totalNeeded = round2(stakeA + stakeB)

      if (totalNeeded <= 0 || totalNeeded > liveBalance) {
        playSound('lose')
        setHostMood('bust')
        setHostCallout('INSUFFICIENT GC FOR ARMED COCKPIT(S)!')
        if (forceFromAutoFly) {
          setAutoFly(false)
          autoFlyRef.current = false
        }
        return
      }

      if (wantA && !walletStore.getState().placeStake(stakeA, GAME_SLUG)) {
        playSound('lose')
        return
      }
      if (wantB && !walletStore.getState().placeStake(stakeB, GAME_SLUG)) {
        // Refund Cockpit A cleanly if Cockpit B failed
        if (wantA) walletStore.getState().creditReturn(stakeA, GAME_SLUG, { rollback: true })
        playSound('lose')
        return
      }

      lastFlownRef.current = { a: wantA, b: wantB }

      if (wantA) {
        nextA = { ...nextA, status: 'flying', lockedStake: stakeA, ejectedAt: null, returnGc: null }
      }
      if (wantB) {
        nextB = { ...nextB, status: 'flying', lockedStake: stakeB, ejectedAt: null, returnGc: null }
      }

      cockpitARef.current = nextA
      cockpitBRef.current = nextB
      setCockpitA(nextA)
      setCockpitB(nextB)

      // Strict 96.5% RTP crash distribution via nextFloat + provably-fair commitment
      const rollU = nextFloat('aviator-jetx:crash')
      const proofMeta = nextRoll('aviator-jetx:proof')
      const receipt: FairnessReceipt = {
        ...proofMeta,
        nonce: Math.max(1, proofMeta.nonce - 1),
        roll: rollU,
        game: GAME_SLUG,
      }
      const crashPoint = computeCrashPoint(rollU, effectiveRtpPct)

      // Deterministic 6–10 rival pilot crew seeded via nextFloat
      const rivalCount = 6 + drawInt('aviator-jetx:rival-count', 5) // 6..10
      const rivalIndices: number[] = []
      let pickGuard = 0
      while (rivalIndices.length < rivalCount && pickGuard < 40) {
        pickGuard += 1
        const idx = drawInt(`aviator-jetx:rival-pick:${pickGuard}`, RIVAL_CALLSIGNS.length)
        if (!rivalIndices.includes(idx)) rivalIndices.push(idx)
      }

      const rivalStakeScale = liveBalance >= 1_000_000 ? 10_000 : 100
      const seededRivals: RivalPilot[] = rivalIndices.map((csIdx, i) => {
        const uTarget = nextFloat(`aviator-jetx:rival-target:${i}`)
        const rawTarget = 1.12 + Math.pow(1 - uTarget * 0.92, -0.78) * 0.55
        const targetMult = round2(Math.min(75, Math.max(1.12, rawTarget)))
        const stakeMult = 1 + drawInt(`aviator-jetx:rival-stake:${i}`, 12)
        return {
          id: `rv-${receipt.nonce}-${i}`,
          callsign: RIVAL_CALLSIGNS[csIdx],
          stake: round2(stakeMult * rivalStakeScale * 0.5),
          targetMult,
          ejected: false,
          stalled: false,
          returnGc: 0,
        }
      })

      sim.phase = 'flying'
      sim.startMs = performance.now()
      sim.crashPoint = crashPoint
      sim.rollU = rollU
      sim.receipt = receipt
      sim.multiplier = 1.0
      sim.elapsedSec = 0
      sim.passedMachCount = 0
      sim.rivals = seededRivals
      sim.parachutes = []
      sim.shockwaves = []
      sim.sparks = []
      sim.plasmaTrail = []
      sim.lastHudSyncMs = 0

      setRivals(seededRivals)
      setFlightPhase('flying')
      setLiveMultiplier(1.0)
      setMachBanner(null)
      setHostMood('deal')
      setHostCallout(
        wantA && wantB
          ? 'DUAL AFTERBURNERS LIT — BOTH COCKPITS AIRBORNE!'
          : `COCKPIT ${wantA ? 'A' : 'B'} AIRBORNE — WATCH THE MACH CURVE!`,
      )
      playSound('jetTakeoff')
      triggerHaptic('spinKick')
    },
    [clearScheduled, effectiveRtpPct],
  )

  useEffect(() => {
    launchFlightRef.current = launchFlight
  }, [launchFlight])

  // Continuous 60fps Canvas 2D Stratospheric Flight Renderer & Physics Loop
  useEffect(() => {
    let prevNow = performance.now()

    const renderFrame = (now: number) => {
      if (!mountedRef.current) return
      const dt = Math.min(0.05, Math.max(0.001, (now - prevNow) / 1000))
      prevNow = now

      const sim = simRef.current
      const canvas = canvasRef.current
      if (canvas) {
        const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
        const cssW = Math.max(280, canvas.clientWidth || 720)
        const cssH = Math.max(240, canvas.clientHeight || 360)
        const targetW = Math.round(cssW * dpr)
        const targetH = Math.round(cssH * dpr)
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }

        // Advance flight simulation when airborne
        if (sim.phase === 'flying') {
          const dtFlight = (now - sim.startMs) / 1000
          sim.elapsedSec = dtFlight
          const rate = turboMachRef.current ? 0.28 : 0.125

          if (sim.crashPoint <= 1.0) {
            // Instant-stall 1.00× tail after brief 240ms ignition rumble
            sim.multiplier = 1.0
            if (dtFlight >= (turboMachRef.current ? 0.14 : 0.24)) {
              triggerCrashClimax()
            }
          } else {
            const nextMult = Math.min(sim.crashPoint, Math.exp(rate * dtFlight))
            sim.multiplier = nextMult

            // Check Auto-Eject for Cockpit A and Cockpit B independently BEFORE crash trigger
            for (const cid of ['A', 'B'] as const) {
              const ref = cid === 'A' ? cockpitARef : cockpitBRef
              const cur = ref.current
              if (
                cur.status === 'flying' &&
                cur.autoEjectEnabled &&
                cur.autoEjectAt >= 1.01 &&
                cur.autoEjectAt <= sim.crashPoint &&
                nextMult >= cur.autoEjectAt
              ) {
                ejectCockpit(cid, cur.autoEjectAt)
              }
            }

            // Trigger Mach-Cone Shockwave rings at 2×, 5×, 10×, 25×, 50×, 100×
            while (
              sim.passedMachCount < MACH_MILESTONES.length &&
              nextMult >= MACH_MILESTONES[sim.passedMachCount].mult &&
              nextMult < sim.crashPoint
            ) {
              const m = MACH_MILESTONES[sim.passedMachCount]
              sim.passedMachCount += 1
              sim.shockwaves.push({
                id: `mach-${m.mult}-${now}`,
                x: sim.jetX,
                y: sim.jetY,
                radius: 14,
                maxRadius: 155,
                alpha: 0.9,
                color: m.color,
                label: m.label,
              })
              showMachBanner(m.label, m.color)
              playSound('slotSpotDouble', { step: sim.passedMachCount })
              if (m.mult >= 5) triggerHaptic('teasePulse')
              setHostMood('tension')
              setHostCallout(`${m.label} BREAKTHROUGH!`)
            }

            // Trigger Live Rival Parachute Ejections right off the stealth jet
            let rivalsUpdated = false
            for (let i = 0; i < sim.rivals.length; i += 1) {
              const rv = sim.rivals[i]
              if (!rv.ejected && nextMult >= rv.targetMult && rv.targetMult < sim.crashPoint) {
                rv.ejected = true
                rv.returnGc = round2(rv.stake * rv.targetMult)
                rivalsUpdated = true
                spawnParachute(rv.callsign, rv.targetMult, false, '#facc15')
              }
            }
            if (rivalsUpdated) {
              setRivals([...sim.rivals])
            }

            // Sync HUD multiplier text smoothly
            if (now - sim.lastHudSyncMs >= 33) {
              sim.lastHudSyncMs = now
              setLiveMultiplier(round2(nextMult))
            }

            if (nextMult >= sim.crashPoint) {
              triggerCrashClimax()
            }
          }
        }

        // Update Parachutes, Shockwaves, and Crash Sparks
        for (let i = sim.parachutes.length - 1; i >= 0; i -= 1) {
          const p = sim.parachutes[i]
          p.age += dt
          p.x += p.vx * dt
          p.y += p.vy * dt
          p.vx *= 0.985
          if (p.age > 4.2 || p.y > cssH + 40) {
            sim.parachutes.splice(i, 1)
          }
        }

        for (let i = sim.shockwaves.length - 1; i >= 0; i -= 1) {
          const sw = sim.shockwaves[i]
          sw.radius += dt * 210
          sw.alpha = Math.max(0, 1 - sw.radius / sw.maxRadius)
          if (sw.radius >= sw.maxRadius) {
            sim.shockwaves.splice(i, 1)
          }
        }

        for (let i = sim.sparks.length - 1; i >= 0; i -= 1) {
          const sp = sim.sparks[i]
          sp.life += dt
          sp.x += sp.vx * dt
          sp.y += sp.vy * dt
          sp.vy += 240 * dt
          if (sp.life >= sp.maxLife) {
            sim.sparks.splice(i, 1)
          }
        }

        for (let i = sim.plasmaTrail.length - 1; i >= 0; i -= 1) {
          const pt = sim.plasmaTrail[i]
          pt.age += dt
          pt.x += pt.vx * dt
          pt.y += pt.vy * dt
          if (pt.age >= pt.maxAge) {
            sim.plasmaTrail.splice(i, 1)
          }
        }

        // --- CANVAS 2D DRAWING ---
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.save()
          ctx.scale(dpr, dpr)

          // Cockpit micro-turbulence jitter at high altitude (respects reducedMotion)
          if (!reducedMotion && sim.phase === 'flying' && sim.multiplier >= 4) {
            const intensity = Math.min(2.6, (Math.log2(sim.multiplier) - 1.8) * 0.55)
            const jx = Math.sin(now * 0.048) * intensity
            const jy = Math.cos(now * 0.061) * intensity
            ctx.translate(jx, jy)
          }

          // 1. Deep Cobalt-to-Space Parallax Sky Gradient
          const altFactor = Math.min(1, Math.log10(Math.max(1, sim.multiplier)) / 1.5)
          const skyGrad = ctx.createLinearGradient(0, 0, 0, cssH)
          if (sim.phase === 'crashed') {
            skyGrad.addColorStop(0, '#16060f')
            skyGrad.addColorStop(0.55, '#2b0a14')
            skyGrad.addColorStop(1, '#090918')
          } else if (altFactor > 0.65) {
            skyGrad.addColorStop(0, '#020410')
            skyGrad.addColorStop(0.5, '#0d0a2c')
            skyGrad.addColorStop(1, '#1a1142')
          } else if (altFactor > 0.25) {
            skyGrad.addColorStop(0, '#040a1e')
            skyGrad.addColorStop(0.55, '#0a1c44')
            skyGrad.addColorStop(1, '#102e5e')
          } else {
            skyGrad.addColorStop(0, '#06112b')
            skyGrad.addColorStop(0.55, '#0c2454')
            skyGrad.addColorStop(1, '#123a75')
          }
          ctx.fillStyle = skyGrad
          ctx.fillRect(-6, -6, cssW + 12, cssH + 12)

          // 2. Parallax Starfield
          const timeSec = now / 1000
          const scrollRate = sim.phase === 'flying' ? 1 + Math.log2(Math.max(1, sim.multiplier)) * 0.55 : 0.15
          for (const star of STARFIELD) {
            const sx = ((star.xNorm * cssW - timeSec * star.speed * 58 * scrollRate) % cssW + cssW) % cssW
            const sy = ((star.yNorm * cssH + timeSec * star.speed * 20 * scrollRate) % (cssH * 0.82))
            const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(timeSec * 1.9 + star.twinkleOffset))
            ctx.beginPath()
            ctx.arc(sx, sy, star.size, 0, Math.PI * 2)
            ctx.fillStyle = `rgba(224, 242, 254, ${(0.35 + altFactor * 0.55) * twinkle})`
            ctx.fill()
          }

          // 3. Glowing Perspective Horizon Radar Grid
          const horizonY = cssH * 0.78
          ctx.save()
          ctx.strokeStyle =
            sim.phase === 'crashed'
              ? 'rgba(244, 63, 94, 0.22)'
              : 'rgba(56, 189, 248, 0.18)'
          ctx.lineWidth = 1

          // Horizontal altitude grid rows
          for (let row = 0; row <= 4; row += 1) {
            const gy = horizonY + (row / 4) * (cssH - horizonY)
            ctx.beginPath()
            ctx.moveTo(0, gy)
            ctx.lineTo(cssW, gy)
            ctx.stroke()
          }

          // Perspective radial ground grid lines scrolling left
          const gridOffset = ((timeSec * 65 * scrollRate) % 64)
          for (let gx = -64; gx <= cssW + 128; gx += 64) {
            const topX = gx - gridOffset
            const botX = cssW * 0.5 + (topX - cssW * 0.5) * 1.65
            ctx.beginPath()
            ctx.moveTo(topX, horizonY)
            ctx.lineTo(botX, cssH)
            ctx.stroke()
          }

          // Crisp Military HUD Vertical Altimeter Tape & Altitude Ticks on Right Edge
          const hudColor =
            sim.phase === 'crashed'
              ? '#fb7185'
              : sim.multiplier >= 10
                ? '#facc15'
                : '#22d3ee'
          const tapeTop = 22
          const tapeBottom = horizonY - 12
          const railX = cssW - 14
          const altFt =
            sim.phase === 'idle'
              ? 0
              : Math.min(999_000, Math.round(Math.log2(Math.max(1, sim.multiplier)) * 18_500 + sim.elapsedSec * 950))
          const scrollPx = ((altFt / 500) * 8) % 40

          // Translucent HUD Altimeter Rail Strip
          ctx.fillStyle = 'rgba(4, 12, 28, 0.45)'
          ctx.fillRect(cssW - 64, tapeTop - 4, 56, tapeBottom - tapeTop + 8)
          ctx.strokeStyle =
            sim.phase === 'crashed' ? 'rgba(244, 63, 94, 0.45)' : 'rgba(56, 189, 248, 0.38)'
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.moveTo(railX, tapeTop)
          ctx.lineTo(railX, tapeBottom)
          ctx.stroke()

          // Scrolling Minor & Major Altitude Graduation Ticks
          const baseFl = Math.floor(altFt / 2500) * 25
          ctx.font = '800 8.5px ui-monospace, SFMono-Regular, monospace'
          ctx.textAlign = 'right'
          ctx.textBaseline = 'middle'
          let majorStep = 0
          for (let ty = tapeBottom - scrollPx; ty >= tapeTop; ty -= 8) {
            const tickIndex = Math.round((tapeBottom - scrollPx - ty) / 8)
            const isMajor = tickIndex % 5 === 0
            const tickLen = isMajor ? 10 : 5
            ctx.beginPath()
            ctx.moveTo(railX - tickLen, ty)
            ctx.lineTo(railX, ty)
            ctx.strokeStyle = isMajor ? hudColor : 'rgba(148, 163, 184, 0.42)'
            ctx.lineWidth = isMajor ? 1.4 : 0.9
            ctx.stroke()

            if (isMajor) {
              const flVal = Math.max(0, baseFl + majorStep * 25)
              const flLabel = flVal >= 990 ? 'ORBIT' : `FL${String(flVal).padStart(3, '0')}`
              ctx.fillStyle = 'rgba(203, 213, 225, 0.72)'
              ctx.fillText(flLabel, railX - 13, ty)
              majorStep += 1
            }
          }

          // Live Current-Altitude Chevron Indicator Box
          const hudMidY = Math.max(
            tapeTop + 14,
            Math.min(tapeBottom - 14, tapeBottom - (tapeBottom - tapeTop) * Math.min(0.92, altFactor * 0.85 + 0.08)),
          )
          const altReadout =
            altFt >= 990_000
              ? 'LEO'
              : `${(altFt / 1000).toFixed(1)}k`
          ctx.beginPath()
          ctx.roundRect(cssW - 63, hudMidY - 9, 46, 18, 4)
          ctx.fillStyle = 'rgba(2, 6, 23, 0.92)'
          ctx.fill()
          ctx.lineWidth = 1.4
          ctx.strokeStyle = hudColor
          ctx.stroke()
          ctx.beginPath()
          ctx.moveTo(cssW - 17, hudMidY - 4)
          ctx.lineTo(cssW - 11, hudMidY)
          ctx.lineTo(cssW - 17, hudMidY + 4)
          ctx.closePath()
          ctx.fillStyle = hudColor
          ctx.fill()

          ctx.fillStyle = hudColor
          ctx.font = '900 9px ui-monospace, SFMono-Regular, monospace'
          ctx.textAlign = 'center'
          ctx.fillText(altReadout, cssW - 40, hudMidY + 0.5)
          ctx.restore()

          // 4. Exponential Flight Curve + Area Fill + Stealth Jet Position
          const padLeft = 36
          const padBottom = cssH - 42
          const maxPlotW = cssW - 96
          const maxPlotH = cssH - 96

          const progress =
            sim.phase === 'idle'
              ? 0.08
              : Math.min(1, Math.log10(Math.max(1, sim.multiplier)) / 1.35 + Math.min(0.28, sim.elapsedSec * 0.032))

          const endX = padLeft + maxPlotW * (0.12 + 0.84 * Math.min(1, progress))
          const endY = padBottom - maxPlotH * Math.pow(Math.min(1, progress), 0.86)
          sim.jetX = endX
          sim.jetY = endY

          // Build smooth exponential curve points
          const curveSteps = 34
          const pts: Array<{ x: number; y: number }> = []
          for (let s = 0; s <= curveSteps; s += 1) {
            const f = s / curveSteps
            const px = padLeft + (endX - padLeft) * f
            const py = padBottom - (padBottom - endY) * Math.pow(f, 1.85)
            pts.push({ x: px, y: py })
          }

          if (pts.length >= 2) {
            // Area fill beneath flight curve
            const areaGrad = ctx.createLinearGradient(0, endY, 0, padBottom)
            if (sim.phase === 'crashed') {
              areaGrad.addColorStop(0, 'rgba(239, 68, 68, 0.36)')
              areaGrad.addColorStop(1, 'rgba(239, 68, 68, 0.02)')
            } else if (sim.multiplier >= 10) {
              areaGrad.addColorStop(0, 'rgba(250, 204, 21, 0.34)')
              areaGrad.addColorStop(0.55, 'rgba(232, 121, 249, 0.16)')
              areaGrad.addColorStop(1, 'rgba(15, 23, 42, 0)')
            } else {
              areaGrad.addColorStop(0, 'rgba(34, 211, 238, 0.32)')
              areaGrad.addColorStop(0.6, 'rgba(0, 231, 1, 0.1)')
              areaGrad.addColorStop(1, 'rgba(15, 23, 42, 0)')
            }

            ctx.beginPath()
            ctx.moveTo(pts[0].x, padBottom)
            for (const pt of pts) ctx.lineTo(pt.x, pt.y)
            ctx.lineTo(pts[pts.length - 1].x, padBottom)
            ctx.closePath()
            ctx.fillStyle = areaGrad
            ctx.fill()

            // Glowing Flight Curve Line
            ctx.beginPath()
            ctx.moveTo(pts[0].x, pts[0].y)
            for (let s = 1; s < pts.length; s += 1) {
              ctx.lineTo(pts[s].x, pts[s].y)
            }
            ctx.lineWidth = 3.4
            ctx.lineCap = 'round'
            ctx.strokeStyle =
              sim.phase === 'crashed'
                ? '#ef4444'
                : sim.multiplier >= 10
                  ? '#facc15'
                  : sim.multiplier >= 2
                    ? '#22d3ee'
                    : '#00e701'
            ctx.stroke()
          }

          // 4b. Live Horizontal Dashed Auto-Cashout Target Lines for Cockpit A & Cockpit B
          const targetLineSpecs: Array<{
            label: string
            target: number
            color: string
            ejected: boolean
          }> = []
          const liveA = cockpitARef.current
          const liveB = cockpitBRef.current
          if (liveA.autoEjectEnabled && liveA.autoEjectAt >= 1.05) {
            targetLineSpecs.push({
              label: 'BET A',
              target: liveA.autoEjectAt,
              color: '#00e701',
              ejected: liveA.status === 'ejected',
            })
          }
          if (liveB.autoEjectEnabled && liveB.autoEjectAt >= 1.05) {
            targetLineSpecs.push({
              label: 'BET B',
              target: liveB.autoEjectAt,
              color: '#fbbf24',
              ejected: liveB.status === 'ejected',
            })
          }

          targetLineSpecs.forEach((spec, idx) => {
            const targetProgress = Math.log10(Math.max(1, spec.target)) / 1.35
            const aboveRange = targetProgress > 0.98
            const lineY = aboveRange
              ? 24 + idx * 20
              : Math.max(
                  24,
                  Math.min(padBottom - 16, padBottom - maxPlotH * Math.pow(Math.max(0.04, targetProgress), 0.86)),
                )
            const strokeCol = spec.ejected ? '#00e701' : spec.color

            ctx.save()
            ctx.strokeStyle = strokeCol
            ctx.globalAlpha = aboveRange ? 0.52 : spec.ejected ? 0.92 : 0.78
            ctx.lineWidth = spec.ejected ? 1.8 : 1.4
            ctx.setLineDash([7, 5])
            ctx.beginPath()
            ctx.moveTo(padLeft, lineY)
            ctx.lineTo(cssW - 70, lineY)
            ctx.stroke()
            ctx.setLineDash([])

            const pillText = `${aboveRange ? '↑ ' : ''}${spec.label} · ${spec.target.toFixed(2)}×${spec.ejected ? ' ✓' : ''}`
            ctx.font = '900 9.5px ui-monospace, SFMono-Regular, monospace'
            const tw = ctx.measureText(pillText).width + 12
            const px = cssW - 72 - tw
            const py = lineY - 9
            ctx.globalAlpha = 0.92
            ctx.fillStyle = 'rgba(4, 12, 28, 0.92)'
            ctx.beginPath()
            ctx.roundRect(px, py, tw, 17, 5)
            ctx.fill()
            ctx.strokeStyle = strokeCol
            ctx.lineWidth = 1.2
            ctx.stroke()
            ctx.fillStyle = spec.ejected ? '#86efac' : strokeCol
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(pillText, px + tw / 2, py + 8.8)
            ctx.restore()
          })

          // 5. Mach-Cone & Crash Shockwave Rings
          for (const sw of sim.shockwaves) {
            ctx.save()
            ctx.globalAlpha = sw.alpha
            ctx.beginPath()
            ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2)
            ctx.lineWidth = 3
            ctx.strokeStyle = sw.color
            ctx.stroke()

            ctx.beginPath()
            ctx.arc(sw.x, sw.y, sw.radius * 0.72, 0, Math.PI * 2)
            ctx.lineWidth = 1.4
            ctx.strokeStyle = '#ffffff'
            ctx.stroke()
            ctx.restore()
          }

          // 6. Live Rival & Player Parachute Ejections
          for (const p of sim.parachutes) {
            drawParachuteEntity(ctx, p)
          }

          // 7. Supersonic Stealth Jet pitching along curve tangent + Glowing Thruster Plasma Trails
          const pLast = pts[pts.length - 1]
          const pPrev = pts[Math.max(0, pts.length - 3)]
          const tangentRad = Math.atan2(pLast.y - pPrev.y, pLast.x - pPrev.x)
          const clampedPitch = Math.max(-0.72, Math.min(0.15, tangentRad))

          if (!reducedMotion && sim.phase === 'flying') {
            const cosP = Math.cos(clampedPitch)
            const sinP = Math.sin(clampedPitch)
            const plasmaColors =
              sim.multiplier >= 10
                ? ['#fef08a', '#e879f9', '#fb7185']
                : sim.multiplier >= 2
                  ? ['#e0f2fe', '#22d3ee', '#38bdf8']
                  : ['#ecfdf5', '#38bdf8', '#f59e0b']

            for (let e = 0; e < 3; e += 1) {
              sim.plasmaSeq += 1
              const h1 = Math.sin(sim.plasmaSeq * 12.9898 + 1.3) * 43758.5453
              const j1 = (h1 - Math.floor(h1)) * 2 - 1
              const h2 = Math.sin(sim.plasmaSeq * 78.233 + 4.7) * 28461.1234
              const j2 = (h2 - Math.floor(h2)) * 2 - 1
              const nozzleOffset = e % 2 === 0 ? -5.5 : 5.5
              const nx = endX - cosP * 18 - sinP * nozzleOffset
              const ny = endY - sinP * 18 + cosP * nozzleOffset
              const speed = 75 + Math.abs(j1) * 95
              sim.plasmaTrail.push({
                x: nx + j1 * 2.4,
                y: ny + j2 * 2.4,
                vx: -cosP * speed + j2 * 18,
                vy: -sinP * speed + j1 * 18,
                size: 2.2 + Math.abs(j1) * (sim.multiplier >= 5 ? 4.2 : 3.0),
                age: 0,
                maxAge: 0.34 + Math.abs(j2) * 0.28,
                color: plasmaColors[sim.plasmaSeq % plasmaColors.length],
              })
            }
            if (sim.plasmaTrail.length > 78) {
              sim.plasmaTrail.splice(0, sim.plasmaTrail.length - 78)
            }
          }

          if (sim.plasmaTrail.length > 0) {
            ctx.save()
            ctx.globalCompositeOperation = 'lighter'
            for (const pt of sim.plasmaTrail) {
              const frac = Math.max(0, 1 - pt.age / pt.maxAge)
              ctx.globalAlpha = frac * 0.78
              ctx.fillStyle = pt.color
              ctx.shadowColor = pt.color
              ctx.shadowBlur = 12
              ctx.beginPath()
              ctx.arc(pt.x, pt.y, Math.max(0.7, pt.size * frac), 0, Math.PI * 2)
              ctx.fill()
            }
            ctx.restore()
          }

          drawStealthJet(
            ctx,
            endX,
            endY,
            sim.phase === 'crashed' ? 0.35 : clampedPitch,
            sim.multiplier,
            timeSec,
            sim.phase === 'crashed',
          )

          // 8. Red-Gold Stall / Explosion Sparks
          for (const sp of sim.sparks) {
            const alpha = Math.max(0, 1 - sp.life / sp.maxLife)
            ctx.save()
            ctx.globalAlpha = alpha
            ctx.beginPath()
            ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2)
            ctx.fillStyle = sp.color
            ctx.fill()
            ctx.restore()
          }

          // 9. Red Stall Vignette Flash immediately on crash
          if (sim.phase === 'crashed') {
            const sinceCrash = (now - sim.crashTimeMs) / 1000
            if (sinceCrash < 0.75) {
              const flashAlpha = (1 - sinceCrash / 0.75) * 0.32
              ctx.fillStyle = `rgba(239, 68, 68, ${flashAlpha})`
              ctx.fillRect(0, 0, cssW, cssH)
            }
          }

          ctx.restore()
        }
      }

      rafRef.current = window.requestAnimationFrame(renderFrame)
    }

    rafRef.current = window.requestAnimationFrame(renderFrame)
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [ejectCockpit, reducedMotion, showMachBanner, spawnParachute, triggerCrashClimax])

  // --- COCKPIT CONTROLS HELPERS ---
  const updateCockpit = useCallback(
    (cid: CockpitId, updater: (prev: CockpitState) => CockpitState) => {
      if (cid === 'A') {
        setCockpitA((prev) => {
          const next = updater(prev)
          cockpitARef.current = next
          return next
        })
      } else {
        setCockpitB((prev) => {
          const next = updater(prev)
          cockpitBRef.current = next
          return next
        })
      }
    },
    [],
  )

  const toggleArmCockpit = useCallback(
    (cid: CockpitId) => {
      if (flightPhase === 'flying') return
      const cur = cid === 'A' ? cockpitARef.current : cockpitBRef.current
      const other = cid === 'A' ? cockpitBRef.current : cockpitARef.current

      if (cur.status === 'armed') {
        playSound('click')
        updateCockpit(cid, (p) => ({ ...p, status: 'idle', lockedStake: 0 }))
        return
      }

      const desiredStake = round2(Math.max(1, cur.stake))
      const otherArmedStake = other.status === 'armed' ? other.lockedStake : 0
      if (desiredStake + otherArmedStake > balance) {
        playSound('lose')
        setHostCallout('ARMED STAKES EXCEED BANKROLL!')
        return
      }

      playSound('chip')
      triggerHaptic('tap')
      updateCockpit(cid, (p) => ({
        ...p,
        status: 'armed',
        lockedStake: desiredStake,
        ejectedAt: null,
        returnGc: null,
      }))
      setHostCallout(`COCKPIT ${cid} ARMED (${formatCompactGc(desiredStake)})!`)
    },
    [balance, flightPhase, updateCockpit],
  )

  // Universal Spacebar: Space = Launch Flight / Eject Cockpit A; Shift+Space = Eject Cockpit B (never scrolls page down)
  useGameSpacebar(
    () => {
      if (bigWin && !bigWin.isMidGame) return
      if (simRef.current.phase === 'flying') {
        if (cockpitARef.current.status === 'flying') {
          ejectCockpit('A')
        }
      } else {
        launchFlight(false)
      }
    },
    true,
    {
      onShiftTrigger: () => {
        if (bigWin && !bigWin.isMidGame) return
        if (simRef.current.phase === 'flying' && cockpitBRef.current.status === 'flying') {
          ejectCockpit('B')
        }
      },
    },
  )

  const armedCount =
    (cockpitA.status === 'armed' ? 1 : 0) + (cockpitB.status === 'armed' ? 1 : 0)
  const flyingCount =
    (cockpitA.status === 'flying' ? 1 : 0) + (cockpitB.status === 'flying' ? 1 : 0)
  const totalArmedStake = round2(
    (cockpitA.status === 'armed' ? cockpitA.lockedStake : 0) +
      (cockpitB.status === 'armed' ? cockpitB.lockedStake : 0),
  )

  const renderCockpitCard = (cockpit: CockpitState) => {
    const isA = cockpit.id === 'A'
    const isFlying = cockpit.status === 'flying'
    const isArmed = cockpit.status === 'armed'
    const isEjected = cockpit.status === 'ejected'
    const isCrashed = cockpit.status === 'crashed'
    const inputsLocked = flightPhase === 'flying' || isArmed
    const liveReturnGc = isFlying ? round2(cockpit.lockedStake * liveMultiplier) : 0

    const accentBorder = isFlying
      ? 'border-emerald-400/75 shadow-[0_0_24px_rgba(0,231,1,0.2)]'
      : isArmed
        ? isA
          ? 'border-cyan-400/80 shadow-[0_0_20px_rgba(34,211,238,0.2)]'
          : 'border-amber-400/80 shadow-[0_0_20px_rgba(250,204,21,0.2)]'
        : isEjected
          ? 'border-emerald-400/55'
          : isCrashed
            ? 'border-rose-500/60'
            : 'border-[var(--border)]'

    return (
      <div
        key={cockpit.id}
        className={`flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border-2 bg-[var(--bg-panel)] p-3 transition ${accentBorder}`}
      >
        {/* Cockpit Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`grid h-6 w-6 place-items-center rounded-lg text-xs font-black ${
                isA
                  ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/50'
                  : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50'
              }`}
            >
              {cockpit.id}
            </span>
            <span className="text-xs font-black uppercase tracking-wider text-white">
              Cockpit {cockpit.id}
            </span>
          </div>

          <span
            className={`rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider ${
              isFlying
                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                : isArmed
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                  : isEjected
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                    : isCrashed
                      ? 'border-rose-400/60 bg-rose-500/20 text-rose-300'
                      : 'border-white/15 bg-slate-900/80 text-slate-400'
            }`}
          >
            {isFlying
              ? 'AIRBORNE'
              : isArmed
                ? 'ARMED'
                : isEjected
                  ? `EJECTED @ ${cockpit.ejectedAt?.toFixed(2)}×`
                  : isCrashed
                    ? 'STALLED'
                    : 'STANDBY'}
          </span>
        </div>

        {/* Stake Input + ½ / 2× */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[10px]">
            <label
              htmlFor={`aviator-stake-${cockpit.id}`}
              className="font-bold uppercase tracking-wider text-slate-400"
            >
              Bet Amount
            </label>
            <span className="font-bold text-slate-400 tabular-nums">
              {formatCompactGc(cockpit.stake)}
            </span>
          </div>

          <div className="flex items-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-input)] focus-within:border-cyan-400">
            <input
              id={`aviator-stake-${cockpit.id}`}
              type="number"
              min={1}
              max={Math.max(1, balance)}
              step="any"
              disabled={inputsLocked}
              value={cockpit.stake}
              onChange={(e) => {
                const v = Math.max(1, Number(e.target.value) || 1)
                updateCockpit(cockpit.id, (p) => ({
                  ...p,
                  stake: round2(Math.min(Math.max(1, balance), v)),
                }))
              }}
              className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-sm font-black text-white outline-none tabular-nums disabled:opacity-55"
            />
            <span className="pr-1.5 text-[10px] font-black text-amber-300">GC</span>
            <div className="flex border-l border-[var(--border)] bg-[var(--bg-panel)]">
              <button
                type="button"
                disabled={inputsLocked}
                onClick={() => {
                  playSound('chip')
                  updateCockpit(cockpit.id, (p) => ({
                    ...p,
                    stake: round2(Math.max(1, p.stake / 2)),
                  }))
                }}
                className="px-2 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-white/10 disabled:opacity-40"
              >
                ½
              </button>
              <button
                type="button"
                disabled={inputsLocked}
                onClick={() => {
                  playSound('chip')
                  updateCockpit(cockpit.id, (p) => ({
                    ...p,
                    stake: round2(Math.min(Math.max(1, balance), p.stake * 2)),
                  }))
                }}
                className="border-l border-[var(--border)] px-2 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-white/10 disabled:opacity-40"
              >
                2×
              </button>
            </div>
          </div>

          {/* Adaptive High-Roller Quick-Stake Pills */}
          <div
            role="group"
            aria-label={`Cockpit ${cockpit.id} quick stakes`}
            className={`mt-1.5 grid gap-1 ${
              quickStakes.length === 6 ? 'grid-cols-6' : 'grid-cols-4'
            }`}
          >
            {quickStakes.map((opt) => {
              const selected = Math.abs(cockpit.stake - opt.value) < 0.01
              const disabled = inputsLocked || opt.value > balance
              return (
                <button
                  key={opt.label}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    playSound('chip')
                    triggerHaptic('tap')
                    updateCockpit(cockpit.id, (p) => ({ ...p, stake: opt.value }))
                  }}
                  className={`min-w-0 truncate rounded-md border px-1 py-1 text-[10px] font-black tabular-nums transition disabled:opacity-35 ${
                    selected
                      ? 'border-amber-300 bg-amber-400/20 text-amber-200'
                      : opt.isPct
                        ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300 hover:border-emerald-300'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:border-cyan-400/60'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Optional Auto-Eject Toggle + Presets (1.5×, 2×, 5×, 10×) */}
        <div className="rounded-xl border border-white/10 bg-slate-950/65 p-2">
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] font-bold text-slate-200">
              <input
                type="checkbox"
                checked={cockpit.autoEjectEnabled}
                disabled={inputsLocked}
                onChange={(e) => {
                  playSound('click')
                  updateCockpit(cockpit.id, (p) => ({ ...p, autoEjectEnabled: e.target.checked }))
                }}
                className="accent-[#00e701]"
              />
              <span>Auto-Eject</span>
            </label>

            <div className="flex w-24 items-center rounded-md border border-[var(--border)] bg-[var(--bg-input)] px-2 py-0.5">
              <input
                type="number"
                min={1.01}
                max={MAX_CRASH_MULT}
                step={0.1}
                aria-label={`Cockpit ${cockpit.id} auto-eject multiplier`}
                disabled={inputsLocked || !cockpit.autoEjectEnabled}
                value={cockpit.autoEjectAt}
                onChange={(e) => {
                  const val = Math.min(MAX_CRASH_MULT, Math.max(1.01, Number(e.target.value) || 1.1))
                  updateCockpit(cockpit.id, (p) => ({ ...p, autoEjectAt: round2(val) }))
                }}
                className="w-full bg-transparent text-right text-xs font-black text-cyan-200 outline-none tabular-nums disabled:opacity-40"
              />
              <span className="ml-0.5 text-[10px] font-black text-slate-400">×</span>
            </div>
          </div>

          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {AUTO_EJECT_PRESETS.map((preset) => {
              const active = cockpit.autoEjectEnabled && Math.abs(cockpit.autoEjectAt - preset) < 0.01
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={inputsLocked}
                  onClick={() => {
                    playSound('click')
                    updateCockpit(cockpit.id, (p) => ({
                      ...p,
                      autoEjectEnabled: true,
                      autoEjectAt: preset,
                    }))
                  }}
                  className={`rounded-md border py-0.5 text-[10px] font-extrabold tabular-nums transition disabled:opacity-40 ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] text-slate-400 hover:text-white'
                  }`}
                >
                  {preset}×
                </button>
              )
            })}
          </div>
        </div>

        {/* Dedicated Cockpit Action Button (ARM / EJECT NOW / RECEIPT) */}
        {isFlying ? (
          <motion.button
            type="button"
            whileTap={reducedMotion ? undefined : { scale: 0.97 }}
            onClick={() => ejectCockpit(cockpit.id)}
            className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-amber-300 bg-gradient-to-r from-[#00e701] via-[#10b981] to-[#facc15] px-4 py-2.5 text-slate-950 shadow-[0_0_28px_rgba(0,231,1,0.45)] transition hover:brightness-110"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.14em]">
              <span>EJECT COCKPIT {cockpit.id} NOW</span>
              <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[9.5px] font-black uppercase tracking-wide text-slate-950/85">
                {cockpit.id === 'A' ? 'Space' : 'Shift+Space'}
              </kbd>
            </span>
            <span className="text-sm font-black tabular-nums">
              +{formatCompactGc(liveReturnGc)} ({liveMultiplier.toFixed(2)}×)
            </span>
          </motion.button>
        ) : isEjected ? (
          <div className="flex w-full flex-col items-center justify-center rounded-xl border border-emerald-400/60 bg-emerald-500/15 px-3 py-2 text-center">
            <span className="text-[10.5px] font-black uppercase tracking-wider text-emerald-300">
              EJECTED @ {cockpit.ejectedAt?.toFixed(2)}×
            </span>
            <strong className="text-xs font-black text-white tabular-nums">
              Return {formatCompactGc(cockpit.returnGc ?? 0)}
            </strong>
          </div>
        ) : (
          <button
            type="button"
            disabled={flightPhase === 'flying'}
            onClick={() => toggleArmCockpit(cockpit.id)}
            className={`flex w-full items-center justify-center gap-2 rounded-xl border-2 px-4 py-2.5 text-xs font-black uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isArmed
                ? 'border-rose-400/70 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                : isA
                  ? 'border-cyan-400/75 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30'
                  : 'border-amber-400/75 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30'
            }`}
          >
            <Plane className="h-3.5 w-3.5" />
            {isArmed
              ? `ARMED (${formatCompactGc(cockpit.lockedStake)}) · DISARM`
              : `ARM COCKPIT ${cockpit.id} (${formatCompactGc(cockpit.stake)})`}
          </button>
        )}
      </div>
    )
  }

  return (
    <GameWorkspace
      game={GAME_SLUG}
      hideBetDock
      activeRound={flightPhase === 'flying'}
      results={results}
    >
      <div className="mx-auto flex w-full min-w-0 max-w-[1360px] flex-col gap-2.5 overflow-x-clip md:gap-3.5">
        {/* Top Flight Control Header + 24-Round Color-Coded Multiplier Strip */}
        <div className="flex flex-col gap-2 rounded-2xl border border-cyan-400/25 bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.18),transparent_48%),linear-gradient(180deg,#0b1730_0%,#060c1a_100%)] p-2 shadow-2xl sm:p-3.5 md:gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <Live2DTableHost
                hostId="poker"
                mood={hostMood}
                callout={hostCallout}
                compact
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-black tabular-nums"
                style={{
                  borderColor: `${oddsCfg.accentHex}55`,
                  backgroundColor: `${oddsCfg.accentHex}18`,
                  color: oddsCfg.accentHex,
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {effectiveRtpPct.toFixed(1)}% RTP · {oddsCfg.shortLabel}
              </span>

              <div className="rounded-xl border border-cyan-400/25 bg-black/45 px-3 py-1.5 text-right">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Bankroll
                </span>
                <strong
                  title={formatCredits(balance)}
                  className="text-xs font-black text-emerald-300 tabular-nums"
                >
                  {formatCompactGc(balance)}
                </strong>
              </div>
            </div>
          </div>

          {/* 24-Round Color-Coded Flight Multiplier Strip (<2× steel, 2×–9.99× cyan, 10×+ gold/magenta) */}
          <div className="flex items-center gap-2 border-t border-white/10 pt-2">
            <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wider text-cyan-300">
              Last 24
            </span>
            <div
              aria-label="24-round flight multiplier strip"
              className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto"
            >
              {history.length === 0 ? (
                <span className="text-[11px] font-semibold text-slate-400">
                  Launch a supersonic flight to log the 24-round multiplier strip
                </span>
              ) : (
                history.map((item) => (
                  <span
                    key={item.id}
                    title={`Nonce #${item.nonce} · Hash ${item.hashShort} · u=${item.rollU.toFixed(4)}`}
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10.5px] font-black tabular-nums ${pillToneForCrash(
                      item.crashPoint,
                    )}`}
                  >
                    {item.crashPoint.toFixed(2)}×
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Main Tactical Grid: Left Flight Canvas + Dual-Cockpit Console | Right Pilot Ejection Leaderboard */}
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
          {/* Left 8 Columns: Stratospheric Stage + Command Bar + Dual Cockpits */}
          <div className="flex min-w-0 flex-col gap-3 lg:col-span-8">
            {/* 60fps Canvas 2D Stratospheric Flight Stage */}
            <div className="relative overflow-hidden rounded-2xl border border-cyan-400/35 bg-[#040a1a] shadow-[0_14px_40px_rgba(0,0,0,0.55)]">
              <canvas
                ref={canvasRef}
                aria-label="Aviator JetX supersonic flight curve canvas"
                className="block h-[210px] w-full select-none sm:h-[270px] md:h-[340px]"
              />

              {/* Central Multiplier HUD Overlay */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
                <span
                  className={`rounded-full border px-3 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] backdrop-blur-sm ${
                    flightPhase === 'crashed'
                      ? 'border-rose-400/75 bg-rose-950/80 text-rose-200'
                      : flightPhase === 'flying'
                        ? 'border-cyan-400/60 bg-slate-950/70 text-cyan-200'
                        : 'border-white/15 bg-slate-950/65 text-slate-300'
                  }`}
                >
                  {flightPhase === 'crashed'
                    ? 'STALL · EJECTED'
                    : flightPhase === 'flying'
                      ? turboMach
                        ? 'TURBO MACH ACTIVE'
                        : 'SUPERSONIC ASCENT'
                      : 'READY ON RUNWAY 01'}
                </span>

                <div
                  className={`mt-1.5 text-5xl font-black tracking-tight tabular-nums drop-shadow-[0_4px_20px_rgba(0,0,0,0.85)] sm:text-6xl ${
                    flightPhase === 'crashed'
                      ? 'text-rose-400'
                      : liveMultiplier >= 10
                        ? 'text-amber-300'
                        : liveMultiplier >= 2
                          ? 'text-cyan-300'
                          : 'text-white'
                  }`}
                >
                  {liveMultiplier.toFixed(2)}×
                </div>

                {flightPhase === 'crashed' && lastCrashPoint !== null && (
                  <span className="mt-1 text-xs font-extrabold uppercase tracking-[0.16em] text-rose-300">
                    Flew Away @ {formatMultiplier(lastCrashPoint)}
                  </span>
                )}
              </div>

              {/* Mach Shockwave Breakthrough Banner */}
              <AnimatePresence>
                {machBanner && flightPhase === 'flying' && (
                  <motion.div
                    key={machBanner.label}
                    initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -10, scale: 0.9 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border bg-slate-950/85 px-3.5 py-1 text-[10.5px] font-black uppercase tracking-[0.18em] backdrop-blur-md"
                    style={{
                      borderColor: `${machBanner.color}aa`,
                      color: machBanner.color,
                      boxShadow: `0 0 22px ${machBanner.color}44`,
                    }}
                  >
                    <Sparkles className="mr-1 inline h-3 w-3" />
                    {machBanner.label}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Live Provably-Fair Hash Telemetry Badge (Bottom Left) */}
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950/80 px-2.5 py-1 text-[9.5px] font-bold text-slate-300 backdrop-blur-sm">
                <Radio className="h-3 w-3 shrink-0 text-cyan-400" />
                <span className="truncate font-mono">
                  {lastProof
                    ? `SHA-256 ${lastProof.hash.slice(0, 12)}… · #${lastProof.nonce} · u=${lastProof.rollU.toFixed(4)} → ${lastProof.crashPoint.toFixed(2)}×`
                    : 'Provably Fair 96.5% RTP · 1.00×–10,000× Curve'}
                </span>
              </div>
            </div>

            {/* Flight Launch Command Bar (1-Click Launch + Auto-Fly + Turbo Mach) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setAutoFly((prev) => {
                      const next = !prev
                      autoFlyRef.current = next
                      if (!next && autoFlyTimerRef.current !== null) {
                        window.clearTimeout(autoFlyTimerRef.current)
                        autoFlyTimerRef.current = null
                      }
                      return next
                    })
                  }}
                  aria-pressed={autoFly}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition ${
                    autoFly
                      ? 'border-emerald-400/75 bg-emerald-500/20 text-emerald-200 shadow-[0_0_14px_rgba(0,231,1,0.2)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:border-cyan-400/50'
                  }`}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${autoFly ? 'animate-spin' : ''}`} />
                  Auto-Fly {autoFly ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    playSound('click')
                    setTurboMach((prev) => !prev)
                  }}
                  aria-pressed={turboMach}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition ${
                    turboMach
                      ? 'border-amber-400/75 bg-amber-500/20 text-amber-200 shadow-[0_0_14px_rgba(250,204,21,0.25)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300 hover:border-amber-400/50'
                  }`}
                >
                  <Gauge className="h-3.5 w-3.5" />
                  Turbo Mach {turboMach ? '2×' : '1×'}
                </button>

                <button
                  type="button"
                  disabled={flightPhase === 'flying'}
                  onClick={() => {
                    const desiredA = round2(Math.max(1, cockpitARef.current.stake))
                    const desiredB = round2(Math.max(1, cockpitBRef.current.stake))
                    if (desiredA + desiredB > balance) {
                      playSound('lose')
                      setHostCallout('ARMED STAKES EXCEED BANKROLL!')
                      return
                    }
                    playSound('chip')
                    triggerHaptic('tap')
                    updateCockpit('A', (p) => ({
                      ...p,
                      autoEjectEnabled: true,
                      autoEjectAt: 1.5,
                      status: 'armed',
                      lockedStake: desiredA,
                      ejectedAt: null,
                      returnGc: null,
                    }))
                    updateCockpit('B', (p) => ({
                      ...p,
                      autoEjectEnabled: true,
                      autoEjectAt: 10.0,
                      status: 'armed',
                      lockedStake: desiredB,
                      ejectedAt: null,
                      returnGc: null,
                    }))
                    setHostCallout('DUAL SPLIT ARMED: BET A 1.5× + BET B 10×!')
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/65 bg-amber-500/16 px-3 py-2 text-xs font-black text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Arm 1.5× + 10×
                </button>
              </div>

              <button
                type="button"
                disabled={flightPhase === 'flying'}
                onClick={() => launchFlight(false)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#38bdf8] px-6 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_26px_rgba(34,211,238,0.35)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
              >
                <Zap className="h-4 w-4 fill-current" />
                <span>
                  {flightPhase === 'flying'
                    ? `In Flight · ${flyingCount} Active`
                    : armedCount > 0
                      ? `Launch Flight (${armedCount} Cockpit${armedCount === 2 ? 's' : ''} · ${formatCompactGc(totalArmedStake)})`
                      : `1-Click Launch Flight (${formatCompactGc(cockpitA.stake)})`}
                </span>
                <kbd className="hidden sm:inline-flex items-center rounded border border-slate-950/25 bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wide text-slate-950/85">
                  Space
                </kbd>
              </button>
            </div>

            {/* Dual Independent Cockpits (Cockpit A Left | Cockpit B Right) */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {renderCockpitCard(cockpitA)}
              {renderCockpitCard(cockpitB)}
            </div>
          </div>

          {/* Right 4 Columns: Live Pilot Ejection Leaderboard & Verification Proof */}
          <div className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 shadow-xl lg:col-span-4">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-1.5">
                <Users className="h-4 w-4 text-cyan-400" />
                <h2 className="text-xs font-black uppercase tracking-wider text-white">
                  Live Pilot Ejections
                </h2>
              </div>
              <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-black text-cyan-200 tabular-nums">
                {rivals.filter((r) => r.ejected).length}/{rivals.length} Ejected
              </span>
            </div>

            <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5 max-h-[460px]">
              {/* Player Cockpit A & B Pinned Telemetry Rows */}
              {[cockpitA, cockpitB].map((cp) => {
                if (cp.status === 'idle') return null
                const isWin = cp.status === 'ejected'
                const isLoss = cp.status === 'crashed'
                return (
                  <div
                    key={`lb-player-${cp.id}`}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs ${
                      isWin
                        ? 'border-emerald-400/60 bg-emerald-500/15'
                        : isLoss
                          ? 'border-rose-500/50 bg-rose-950/35'
                          : 'border-cyan-400/50 bg-cyan-500/12'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block truncate font-black text-white">
                        YOU · COCKPIT {cp.id}
                      </span>
                      <span className="text-[10px] font-bold text-slate-300 tabular-nums">
                        Stake {formatCompactGc(cp.lockedStake)}
                      </span>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      {isWin ? (
                        <>
                          <span className="block text-[10.5px] font-black text-emerald-300">
                            @{cp.ejectedAt?.toFixed(2)}×
                          </span>
                          <strong className="text-[11px] font-black text-white">
                            +{formatCompactGc(cp.returnGc ?? 0)}
                          </strong>
                        </>
                      ) : isLoss ? (
                        <span className="font-black text-rose-400">STALLED</span>
                      ) : cp.status === 'armed' ? (
                        <span className="font-black text-cyan-200">ARMED</span>
                      ) : (
                        <span className="font-black text-amber-300">
                          {liveMultiplier.toFixed(2)}×
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}

              {/* 6–10 Simulated Rival Crew Rows */}
              {rivals.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-slate-950/40 p-6 text-center">
                  <Flame className="h-5 w-5 text-cyan-400/70" />
                  <p className="text-xs font-bold text-slate-300">Squadron on Standby</p>
                  <p className="text-[10.5px] text-slate-500">
                    6–10 deterministic rival pilots join every sortie and deploy glowing golden
                    parachutes live mid-flight.
                  </p>
                </div>
              ) : (
                rivals.map((rv) => (
                  <div
                    key={rv.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] transition ${
                      rv.ejected
                        ? 'border-amber-400/45 bg-amber-500/12'
                        : rv.stalled
                          ? 'border-rose-500/30 bg-rose-950/20 opacity-70'
                          : 'border-white/10 bg-slate-950/55'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block truncate font-extrabold text-slate-100">
                        {rv.callsign}
                      </span>
                      <span className="text-[9.5px] font-semibold text-slate-400 tabular-nums">
                        {formatCompactGc(rv.stake)}
                      </span>
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      {rv.ejected ? (
                        <>
                          <span className="block text-[10px] font-black text-amber-300">
                            @{rv.targetMult.toFixed(2)}×
                          </span>
                          <strong className="text-[10.5px] font-black text-emerald-300">
                            +{formatCompactGc(rv.returnGc)}
                          </strong>
                        </>
                      ) : rv.stalled ? (
                        <span className="text-[10px] font-black text-rose-400">STALLED</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-300">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
                          IN FLIGHT
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Strategy Tip & Fairness Proof Card */}
            <div className="rounded-xl border border-cyan-400/25 bg-slate-950/75 p-2.5 text-[10.5px] text-slate-300">
              <div className="flex items-center justify-between font-black uppercase tracking-wider text-cyan-300">
                <span>Dual-Cockpit Strategy</span>
                <span className="text-[9.5px] text-slate-400">Virtual GC</span>
              </div>
              <p className="mt-1 leading-4 text-slate-400">
                Set Cockpit A to Auto-Eject around <strong className="text-white">1.50×</strong> to
                secure steady GC returns while riding Cockpit B for{' '}
                <strong className="text-amber-300">10×+</strong> stratospheric runs!
              </p>
            </div>
          </div>
        </div>

        {/* Sticky Mobile Thumb-First Dock (< md) */}
        <div
          data-mobile-thumb-bar="aviator-jetx-actions"
          data-mobile-show-dock="true"
          className="sticky bottom-0 z-30 mt-auto w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.48)] backdrop-blur-md md:hidden"
        >
          <div className="mb-2 flex items-center justify-between gap-1.5">
            <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {quickStakes.map((opt) => {
                const selected = Math.abs(cockpitA.stake - opt.value) < 0.01
                const disabled = flightPhase === 'flying' || cockpitA.status === 'armed' || opt.value > balance
                return (
                  <button
                    key={`mob-ajx-${opt.label}`}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      playSound('chip')
                      triggerHaptic('tap')
                      updateCockpit('A', (p) => ({ ...p, stake: opt.value }))
                    }}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-black tabular-nums transition disabled:opacity-35 ${
                      selected
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
            <span className="shrink-0 rounded-lg border border-cyan-400/40 bg-black/50 px-2 py-1 text-[10.5px] font-black text-amber-300 tabular-nums">
              {flightPhase === 'flying'
                ? `${liveMultiplier.toFixed(2)}×`
                : formatCompactGc(armedCount > 0 ? totalArmedStake : cockpitA.stake)}
            </span>
          </div>

          {flightPhase === 'flying' && cockpitA.status === 'flying' && cockpitB.status === 'flying' ? (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => ejectCockpit('A')}
                className="flex min-h-[44px] flex-col items-center justify-center rounded-xl border-2 border-emerald-300 bg-gradient-to-r from-[#00e701] to-[#10b981] px-2 py-1.5 text-slate-950 shadow-[0_0_20px_rgba(0,231,1,0.4)] active:scale-[0.98]"
              >
                <span className="text-[10.5px] font-black uppercase leading-none">Cash Out A · {liveMultiplier.toFixed(2)}×</span>
                <span className="mt-0.5 text-[10px] font-extrabold tabular-nums">
                  +{formatCompactGc(round2(cockpitA.lockedStake * liveMultiplier))}
                </span>
              </button>
              <button
                type="button"
                onClick={() => ejectCockpit('B')}
                className="flex min-h-[44px] flex-col items-center justify-center rounded-xl border-2 border-amber-300 bg-gradient-to-r from-amber-400 to-yellow-300 px-2 py-1.5 text-slate-950 shadow-[0_0_20px_rgba(251,191,36,0.4)] active:scale-[0.98]"
              >
                <span className="text-[10.5px] font-black uppercase leading-none">Cash Out B · {liveMultiplier.toFixed(2)}×</span>
                <span className="mt-0.5 text-[10px] font-extrabold tabular-nums">
                  +{formatCompactGc(round2(cockpitB.lockedStake * liveMultiplier))}
                </span>
              </button>
            </div>
          ) : flightPhase === 'flying' && cockpitA.status === 'flying' ? (
            <button
              type="button"
              onClick={() => ejectCockpit('A')}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border-2 border-amber-300 bg-gradient-to-r from-[#00e701] via-[#10b981] to-[#facc15] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.45)] active:scale-[0.98]"
            >
              <span>
                Cash Out {liveMultiplier.toFixed(2)}× (+{formatCompactGc(round2(cockpitA.lockedStake * liveMultiplier))})
              </span>
            </button>
          ) : flightPhase === 'flying' && cockpitB.status === 'flying' ? (
            <button
              type="button"
              onClick={() => ejectCockpit('B')}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border-2 border-amber-300 bg-gradient-to-r from-[#00e701] via-[#10b981] to-[#facc15] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_24px_rgba(0,231,1,0.45)] active:scale-[0.98]"
            >
              <span>
                Cash Out B {liveMultiplier.toFixed(2)}× (+{formatCompactGc(round2(cockpitB.lockedStake * liveMultiplier))})
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={flightPhase === 'flying'}
              onClick={() => launchFlight(false)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00e701] via-[#22d3ee] to-[#38bdf8] px-4 py-2.5 text-sm font-black text-slate-950 shadow-[0_0_22px_rgba(34,211,238,0.35)] active:scale-[0.98] disabled:opacity-45"
            >
              <Zap className="h-4 w-4 fill-current" />
              <span>
                {flightPhase === 'flying'
                  ? `In Flight · ${liveMultiplier.toFixed(2)}×`
                  : `Launch (${formatCompactGc(armedCount > 0 ? totalArmedStake : cockpitA.stake)})`}
              </span>
            </button>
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
        gameSlug="aviator-jetx"
        gameTitle="Aviator JetX"
        isMidGame={Boolean(bigWin?.isMidGame)}
        hitContext={bigWin?.hitContext}
        hitSubdetail={bigWin?.hitSubdetail}
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}

export default AviatorJetXGame
