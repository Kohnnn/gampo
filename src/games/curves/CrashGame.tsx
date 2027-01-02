import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Flame, Rocket, Sparkles, Ticket, Users } from 'lucide-react'
import { BigWinOverlay, GameWorkspace, AutoStrategyPanel } from '../../ui'
import { Live2DTableHost, type TableHostMood } from '../../ui/Live2DTableHost'
import { getBigWinThreshold } from '../../core/bigWinThresholds'
import {
  CRASH_REGIMES,
  getCrashRegime,
  PixiCrashCanvas,
  type CrashPopBadge,
  type CrashRegimeId,
} from '../../engines/curve/PixiCrashCanvas'
import { formatMultiplier, round2 } from '../../core/format'
import { nextRange, nextRoll } from '../../core/rng'
import { bgmEngine, playSound } from '../../core/audio'
import { triggerHaptic } from '../../core/haptics'
import { getOddsModeConfig, oddsModeStore, type OddsMode } from '../../core/oddsModeStore'
import { pushStreamEvent } from '../../core/streamHypeStore'
import { useWalletStore } from '../../core/walletStore'
import { useGameSpacebar } from '../../core/useGameSpacebar'
import type { BetResult } from '../../core/types'

type FeedEntry = {
  id: string
  name: string
  stake: number
  targetMultiplier: number
  collected: boolean
}

type CrashPill = {
  id: string
  value: number
}

type CrashTicketId = 'A' | 'B'
type CrashTicketStatus = 'idle' | 'flying' | 'collected' | 'busted'

type CrashTicket = {
  id: CrashTicketId
  stake: number
  autoTarget: number | null
  status: CrashTicketStatus
  exitMultiplier: number | null
  payout: number
}

type CashoutCallout = {
  id: number
  ticketLabel: string | null
  multiplier: number
  payout: number
  profit: number
  regimeLabel: string
  isBig: boolean
}

const REGIME_PILL_STYLES: Record<CrashRegimeId, { active: string; dot: string }> = {
  emerald: {
    active: 'border-[#00e701]/65 bg-[#00e701]/16 text-[#86efac] shadow-[0_0_16px_rgba(0,231,1,0.28)]',
    dot: 'bg-[#00e701]',
  },
  cyan: {
    active: 'border-cyan-400/70 bg-cyan-500/18 text-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.34)]',
    dot: 'bg-cyan-400',
  },
  gold: {
    active: 'border-amber-400/75 bg-amber-500/20 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.38)]',
    dot: 'bg-amber-400',
  },
  plasma: {
    active: 'border-fuchsia-400/80 bg-fuchsia-500/22 text-fuchsia-100 shadow-[0_0_24px_rgba(232,121,249,0.45)]',
    dot: 'bg-fuchsia-400',
  },
}

const FLOOR_RIDER_NAMES = [
  '@Kuroha',
  '@Vega',
  '@Sable',
  '@Kaito',
  '@Nyx',
  '@Riven',
  '@Sora',
] as const

const TICKET_B_AUTO_PRESETS = [3, 5, 10, 25] as const
const MOBILE_AUTO_PRESETS = [1.5, 2, 5, 10] as const

interface CrashPlasmaParticle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  age: number
  maxAge: number
  color: string
}

function deterministicPlasmaJitter(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return (s - Math.floor(s)) * 2 - 1
}

function CrashFlightFxOverlay({
  multiplier,
  active,
  crashed,
  elapsedSeconds,
  targetA,
  targetB,
  ticketACollected,
  ticketBCollected,
  reducedMotion,
}: {
  multiplier: number
  active: boolean
  crashed: boolean
  elapsedSeconds: number
  targetA: number | null
  targetB: number | null
  ticketACollected: boolean
  ticketBCollected: boolean
  reducedMotion: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const propsRef = useRef({
    multiplier,
    active,
    crashed,
    elapsedSeconds,
    targetA,
    targetB,
    ticketACollected,
    ticketBCollected,
    reducedMotion,
  })
  propsRef.current = {
    multiplier,
    active,
    crashed,
    elapsedSeconds,
    targetA,
    targetB,
    ticketACollected,
    ticketBCollected,
    reducedMotion,
  }

  useEffect(() => {
    let rafId = 0
    let lastTs = performance.now()
    let smoothMaxY = 2.2
    let smoothMaxX = 8
    let emitSeq = 0
    const particles: CrashPlasmaParticle[] = []

    const drawDashedTargetLine = (
      ctx: CanvasRenderingContext2D,
      padLeft: number,
      chartW: number,
      padTop: number,
      baseline: number,
      chartH: number,
      maxY: number,
      targetVal: number,
      label: string,
      color: string,
      hit: boolean,
      stackOffsetIdx: number,
    ) => {
      const clampedRatio = (targetVal - 1) / Math.max(0.001, maxY - 1)
      const aboveViewport = clampedRatio > 0.96
      const y = aboveViewport
        ? padTop + 14 + stackOffsetIdx * 20
        : Math.max(padTop + 10, Math.min(baseline - 8, baseline - chartH * clampedRatio))

      ctx.save()
      ctx.strokeStyle = hit ? '#00e701' : color
      ctx.globalAlpha = aboveViewport ? 0.55 : hit ? 0.9 : 0.78
      ctx.lineWidth = hit ? 1.8 : 1.4
      ctx.setLineDash([6, 5])
      ctx.beginPath()
      ctx.moveTo(padLeft, y)
      ctx.lineTo(padLeft + chartW, y)
      ctx.stroke()
      ctx.setLineDash([])

      const text = `${aboveViewport ? '↑ ' : ''}${label} ${targetVal.toFixed(2)}×${hit ? ' ✓' : ''}`
      ctx.font = '900 10px ui-monospace, SFMono-Regular, monospace'
      const pillW = ctx.measureText(text).width + 14
      const pillX = padLeft + chartW - pillW - 4
      const pillY = y - 10

      ctx.globalAlpha = 0.92
      ctx.fillStyle = 'rgba(6, 14, 24, 0.9)'
      ctx.beginPath()
      ctx.roundRect(pillX, pillY, pillW, 18, 6)
      ctx.fill()
      ctx.strokeStyle = hit ? '#00e701' : color
      ctx.lineWidth = 1.2
      ctx.stroke()

      ctx.fillStyle = hit ? '#86efac' : color
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, pillX + pillW / 2, pillY + 9.5)
      ctx.restore()
    }

    const render = (now: number) => {
      const canvas = canvasRef.current
      if (canvas) {
        const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000))
        lastTs = now
        const st = propsRef.current
        const w = Math.max(240, canvas.clientWidth || 680)
        const h = Math.max(200, canvas.clientHeight || 390)
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const targetW = Math.round(w * dpr)
        const targetH = Math.round(h * dpr)
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }

        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)

          const padLeft = 58
          const padRight = 26
          const padTop = 26
          const padBottom = 38
          const chartW = Math.max(80, w - padLeft - padRight)
          const chartH = Math.max(80, h - padTop - padBottom)
          const baseline = h - padBottom

          const rawM = Math.max(1, Number.isFinite(st.multiplier) ? st.multiplier : 1)
          const isIdle = !st.active && !st.crashed && rawM <= 1.005
          const desiredMaxY = isIdle ? 2.2 : Math.max(2.2, 1 + (rawM - 1) * 1.24)
          const desiredMaxX = isIdle ? 8 : Math.max(8, st.elapsedSeconds * 1.18)
          const lerpRate = st.reducedMotion ? 1 : Math.min(1, Math.max(0.08, dt * 9))
          smoothMaxY += (desiredMaxY - smoothMaxY) * lerpRate
          smoothMaxX += (desiredMaxX - smoothMaxX) * lerpRate

          const maxY = Math.max(2.2, smoothMaxY)
          const maxX = Math.max(8, smoothMaxX)

          // 1. Live Horizontal Dashed Auto-Cashout Target Lines (Bet A & Bet B)
          if (st.targetA !== null && st.targetA > 1) {
            drawDashedTargetLine(
              ctx,
              padLeft,
              chartW,
              padTop,
              baseline,
              chartH,
              maxY,
              st.targetA,
              'BET A',
              '#00e701',
              st.ticketACollected,
              0,
            )
          }
          if (st.targetB !== null && st.targetB > 1) {
            drawDashedTargetLine(
              ctx,
              padLeft,
              chartW,
              padTop,
              baseline,
              chartH,
              maxY,
              st.targetB,
              'BET B',
              '#fbbf24',
              st.ticketBCollected,
              1,
            )
          }

          // 2. Glowing Thruster Plasma Particle Trails behind the live climbing rocket
          if (st.active && !st.crashed && !st.reducedMotion) {
            const tipProgressX = Math.min(0.92, Math.max(0.015, st.elapsedSeconds / maxX))
            const tipProgressY = Math.min(0.94, Math.max(0, (rawM - 1) / Math.max(0.001, maxY - 1)))
            const tipX = padLeft + chartW * tipProgressX
            const tipY = baseline - chartH * tipProgressY
            const plasmaPalette =
              rawM >= 15
                ? ['#fae8ff', '#e879f9', '#fb7185']
                : rawM >= 5
                  ? ['#fef9c3', '#fbbf24', '#f97316']
                  : rawM >= 2
                    ? ['#e0f2fe', '#22d3ee', '#38bdf8']
                    : ['#dcfce7', '#00e701', '#34d399']

            const emitCount = rawM >= 5 ? 3 : 2
            for (let e = 0; e < emitCount; e += 1) {
              emitSeq += 1
              const j1 = deterministicPlasmaJitter(emitSeq * 1.7)
              const j2 = deterministicPlasmaJitter(emitSeq * 3.1 + 7)
              particles.push({
                x: tipX - 6 + j1 * 3.5,
                y: tipY + 4 + j2 * 3.5,
                vx: -58 - Math.abs(j1) * 65,
                vy: 28 + Math.abs(j2) * 44,
                size: 2.2 + Math.abs(j1) * (rawM >= 5 ? 3.8 : 2.6),
                age: 0,
                maxAge: 0.36 + Math.abs(j2) * 0.28,
                color: plasmaPalette[emitSeq % plasmaPalette.length],
              })
            }
            if (particles.length > 72) {
              particles.splice(0, particles.length - 72)
            }
          }

          if (particles.length > 0) {
            ctx.save()
            ctx.globalCompositeOperation = 'lighter'
            for (let i = particles.length - 1; i >= 0; i -= 1) {
              const p = particles[i]
              p.age += dt
              if (p.age >= p.maxAge) {
                particles.splice(i, 1)
                continue
              }
              p.x += p.vx * dt
              p.y += p.vy * dt
              const frac = 1 - p.age / p.maxAge
              const rad = Math.max(0.6, p.size * frac)

              ctx.globalAlpha = frac * 0.72
              ctx.fillStyle = p.color
              ctx.shadowColor = p.color
              ctx.shadowBlur = 12
              ctx.beginPath()
              ctx.arc(p.x, p.y, rad, 0, Math.PI * 2)
              ctx.fill()
            }
            ctx.restore()
          }
        }
      }
      rafId = window.requestAnimationFrame(render)
    }

    rafId = window.requestAnimationFrame(render)
    return () => window.cancelAnimationFrame(rafId)
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-crash-plasma-fx="true"
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  )
}

type AltitudeTelemetry = {
  stageLabel: string
  altitudeKm: number
  mach: number
  badgeTone: string
  dotTone: string
}

function getAltitudeTelemetry(multiplier: number, active: boolean, crashed: boolean): AltitudeTelemetry {
  if (crashed) {
    const peakLog = Math.log(Math.max(1, multiplier))
    return {
      stageLabel: 'SIGNAL LOST',
      altitudeKm: round2(Math.max(0, peakLog * 42 + Math.pow(peakLog, 2) * 34)),
      mach: round2(0.8 + peakLog * 4.2),
      badgeTone: 'border-rose-500/65 bg-rose-950/82 text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.3)]',
      dotTone: 'bg-rose-400',
    }
  }
  if (!active) {
    return {
      stageLabel: 'SUBSONIC',
      altitudeKm: 0,
      mach: 0.0,
      badgeTone: 'border-white/15 bg-[#08121d]/82 text-slate-200',
      dotTone: 'bg-emerald-400',
    }
  }
  const safeMult = Math.max(1, multiplier)
  const logM = Math.log(safeMult)
  const altitudeKm = round2(logM * 42 + Math.pow(logM, 2) * 34)
  const mach = round2(0.8 + logM * 4.2)

  if (safeMult >= 10) {
    return {
      stageLabel: 'DEEP SPACE',
      altitudeKm,
      mach,
      badgeTone: 'border-fuchsia-400/75 bg-[#220a2e]/88 text-fuchsia-100 shadow-[0_0_20px_rgba(232,121,249,0.42)]',
      dotTone: 'bg-fuchsia-400',
    }
  }
  if (safeMult >= 3) {
    return {
      stageLabel: 'ORBITAL',
      altitudeKm,
      mach,
      badgeTone: 'border-amber-400/75 bg-[#211505]/88 text-amber-100 shadow-[0_0_18px_rgba(251,191,36,0.34)]',
      dotTone: 'bg-amber-400',
    }
  }
  if (safeMult >= 1.5) {
    return {
      stageLabel: `MACH ${mach.toFixed(1)}`,
      altitudeKm,
      mach,
      badgeTone: 'border-cyan-400/70 bg-[#061d28]/88 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.32)]',
      dotTone: 'bg-cyan-400',
    }
  }
  return {
    stageLabel: 'SUBSONIC',
    altitudeKm,
    mach,
    badgeTone: 'border-[#00e701]/55 bg-[#061d12]/86 text-[#bbf7d0] shadow-[0_0_14px_rgba(0,231,1,0.22)]',
    dotTone: 'bg-[#00e701]',
  }
}

export const CRASH_RTP_BY_MODE: Record<OddsMode, number> = {
  strict: 0.97,
  balanced: 0.985,
  lucky: 0.992,
}

/**
 * Provably-fair Pareto Crash stop-point distribution.
 * In Strict mode (rtp = 0.97), ~3% of flights burst instantly at 1.00× and
 * for every target multiplier M >= 1.02, P(crash >= M) * M === 0.97 exactly.
 */
export function computeCrashStopPoint(u: number, oddsMode: OddsMode = 'strict'): number {
  const rtp = CRASH_RTP_BY_MODE[oddsMode] ?? 0.97
  const safeU = Math.min(0.999999999999, Math.max(0, Number.isFinite(u) ? u : 0))
  if (safeU < 1 - rtp) return 1.0
  return Math.min(
    10000,
    Math.max(1.01, Math.floor((rtp / Math.max(0.000097, 1 - safeU)) * 100) / 100),
  )
}

function readDockStake(fallback: number): number {
  if (typeof document === 'undefined') return fallback
  const el = document.getElementById('stake-crash') as HTMLInputElement | null
  const val = Number(el?.value)
  return Number.isFinite(val) && val > 0 ? val : fallback
}

function classifyCrashTier(value: number): 'cold' | 'hot' | 'moon' {
  if (value >= 10) return 'moon'
  if (value >= 2) return 'hot'
  return 'cold'
}

export function CrashGame() {
  const balance = useWalletStore((state) => state.balance)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reducedMotion = useWalletStore((state) => state.reducedMotion)
  const turboMode = useWalletStore((state) => state.turboMode)
  const oddsMode = oddsModeStore((state) => state.mode)
  const oddsCfg = getOddsModeConfig(oddsMode)
  const crashRtp = CRASH_RTP_BY_MODE[oddsMode] ?? 0.97
  const effectiveRtpPct = round2(crashRtp * 100)

  const [active, setActive] = useState(false)
  const [crashed, setCrashed] = useState(false)
  const [cashoutFlash, setCashoutFlash] = useState(false)
  const [multiplier, setMultiplier] = useState(1)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [crashAt, setCrashAt] = useState(2.4)

  // Ticket A configuration (uses BetDock stake)
  const [autoTarget, setAutoTarget] = useState(2)
  // Ticket B independent dual-cockpit configuration
  const [dual, setDual] = useState(false)
  const [secondStake, setSecondStake] = useState(10)
  const [ticketBAutoEnabled, setTicketBAutoEnabled] = useState(false)
  const [ticketBAutoTarget, setTicketBAutoTarget] = useState(5)

  const [tickets, setTickets] = useState<CrashTicket[]>([])
  const [results, setResults] = useState<BetResult[]>([])
  const [bigWin, setBigWin] = useState<{ amount: number; multiplier: number } | null>(null)
  const [historyPills, setHistoryPills] = useState<CrashPill[]>([])
  const [feed, setFeed] = useState<FeedEntry[]>([])
  const [popBadges, setPopBadges] = useState<CrashPopBadge[]>([])
  const [cashoutCallout, setCashoutCallout] = useState<CashoutCallout | null>(null)
  const [strategyStake, setStrategyStake] = useState(10)
  const [lastOutcome, setLastOutcome] = useState<{ id: number; won: boolean; profit: number } | null>(null)

  const lastStakeRef = useRef(10)
  const strategyStakeRef = useRef(10)
  const outcomeSeqRef = useRef(0)
  const flightStartRef = useRef(0)
  const activeRef = useRef(false)
  const crashedRef = useRef(false)
  const crashAtRef = useRef(2.4)
  const multiplierRef = useRef(1)
  const ticketsRef = useRef<CrashTicket[]>([])
  const flightClosedRef = useRef(true)
  const triggeredBotsRef = useRef<Set<string>>(new Set())
  const badgeTimersRef = useRef<number[]>([])
  const cashoutCalloutTimerRef = useRef<number | null>(null)
  const cashoutFlashTimerRef = useRef<number | null>(null)
  const autoResolveRef = useRef<((res: { profit: number; won: boolean }) => void) | null>(null)
  const bonusBgmActiveRef = useRef(false)

  activeRef.current = active
  crashedRef.current = crashed
  crashAtRef.current = crashAt
  multiplierRef.current = multiplier

  const handleApplyStrategyStake = useCallback((nextStake: number) => {
    const safe = round2(Math.max(1, nextStake))
    strategyStakeRef.current = safe
    lastStakeRef.current = safe
    setStrategyStake(safe)
  }, [])

  const pushPopBadge = useCallback(
    (badge: CrashPopBadge) => {
      setPopBadges((current) => [...current.slice(-6), badge])
      const timer = window.setTimeout(() => {
        setPopBadges((current) => current.filter((item) => item.id !== badge.id))
      }, turboMode ? 520 : 1250)
      badgeTimersRef.current.push(timer)
    },
    [turboMode],
  )

  useEffect(() => () => {
    badgeTimersRef.current.forEach((id) => window.clearTimeout(id))
    badgeTimersRef.current = []
    if (cashoutCalloutTimerRef.current !== null) {
      window.clearTimeout(cashoutCalloutTimerRef.current)
      cashoutCalloutTimerRef.current = null
    }
    if (cashoutFlashTimerRef.current !== null) {
      window.clearTimeout(cashoutFlashTimerRef.current)
      cashoutFlashTimerRef.current = null
    }
  }, [])

  // Escalate Crash BGM into high-tension bonus layer past 3.00x and return to idle on crash/cashout
  useEffect(() => {
    const shouldBoost = active && !crashed && multiplier >= 3
    if (shouldBoost && !bonusBgmActiveRef.current) {
      bonusBgmActiveRef.current = true
      bgmEngine.setGameTheme('crash', 'bonus')
    } else if (!shouldBoost && bonusBgmActiveRef.current) {
      bonusBgmActiveRef.current = false
      bgmEngine.setGameTheme('crash', 'idle')
    }
  }, [active, crashed, multiplier])

  // Smooth exponential flight curve driven by elapsed time
  useEffect(() => {
    if (!active || crashed) return undefined
    flightStartRef.current = performance.now()
    const speedRate = turboMode ? 0.24 : reducedMotion ? 0.095 : 0.105
    const stepMs = turboMode ? 24 : reducedMotion ? 85 : 32

    const timer = window.setInterval(() => {
      const dtSec = Math.max(0, (performance.now() - flightStartRef.current) / 1000)
      const nextMult = Number(Math.min(crashAt, Math.exp(speedRate * dtSec)).toFixed(3))
      setElapsedSeconds(dtSec)
      setMultiplier(nextMult)
    }, stepMs)

    return () => window.clearInterval(timer)
  }, [active, crashed, crashAt, reducedMotion, turboMode])

  // Pop deterministic floor rider parachute eject badges off the curve
  useEffect(() => {
    if (!active || crashed || feed.length === 0) return
    const newlyCollected: FeedEntry[] = []
    for (const entry of feed) {
      if (!triggeredBotsRef.current.has(entry.id) && multiplier >= entry.targetMultiplier && multiplier < crashAt) {
        triggeredBotsRef.current.add(entry.id)
        newlyCollected.push(entry)
      }
    }
    if (newlyCollected.length === 0) return
    setFeed((current) =>
      current.map((entry) =>
        triggeredBotsRef.current.has(entry.id) ? { ...entry, collected: true } : entry,
      ),
    )
    for (const entry of newlyCollected) {
      pushPopBadge({
        id: `pop-${entry.id}`,
        name: entry.name,
        multiplier: entry.targetMultiplier,
      })
    }
  }, [active, crashed, crashAt, feed, multiplier, pushPopBadge])

  const finalizeFlight = useCallback((finalTickets: CrashTicket[], finalCrashPoint: number) => {
    if (flightClosedRef.current) return
    flightClosedRef.current = true
    activeRef.current = false
    setActive(false)
    const now = Date.now()
    setHistoryPills((current) => [{ id: `pill-${now}`, value: finalCrashPoint }, ...current].slice(0, 24))

    const totalStake = round2(finalTickets.reduce((sum, t) => sum + t.stake, 0))
    const totalPayout = round2(finalTickets.reduce((sum, t) => sum + t.payout, 0))
    const netProfit = round2(totalPayout - totalStake)
    const won = netProfit >= 0 && totalPayout > 0

    const resolve = autoResolveRef.current
    if (resolve) {
      autoResolveRef.current = null
      resolve({ profit: netProfit, won })
    }
    outcomeSeqRef.current += 1
    setLastOutcome({ id: outcomeSeqRef.current, won, profit: netProfit })
  }, [])

  const collectTicket = useCallback(
    (ticketId: CrashTicketId, exactMultiplier?: number) => {
      if (!activeRef.current || crashedRef.current) return false
      const idx = ticketsRef.current.findIndex((t) => t.id === ticketId && t.status === 'flying')
      if (idx < 0) return false

      const targetTicket = ticketsRef.current[idx]
      const exitMultiplier = Math.max(
        1,
        round2(
          typeof exactMultiplier === 'number' && Number.isFinite(exactMultiplier)
            ? Math.min(multiplierRef.current, exactMultiplier)
            : multiplierRef.current,
        ),
      )
      const payout = round2(targetTicket.stake * exitMultiplier)
      const profit = round2(payout - targetTicket.stake)

      const updatedTickets = ticketsRef.current.map((t, i) =>
        i === idx
          ? {
              ...t,
              status: 'collected' as const,
              exitMultiplier,
              payout,
            }
          : t,
      )
      ticketsRef.current = updatedTickets
      setTickets(updatedTickets)

      creditReturn(payout, 'crash', {
        multiplier: exitMultiplier,
        line: ticketId === 'A' ? 1 : 2,
        ticket: ticketId,
      })

      setCashoutFlash(true)
      if (cashoutFlashTimerRef.current !== null) {
        window.clearTimeout(cashoutFlashTimerRef.current)
      }
      cashoutFlashTimerRef.current = window.setTimeout(() => {
        setCashoutFlash(false)
        cashoutFlashTimerRef.current = null
      }, turboMode ? 280 : 620)
      playSound('cashout')
      triggerHaptic(exitMultiplier >= 10 ? 'bigWin' : 'cashout')
      if (exitMultiplier < 1.5 && payout < 50) {
        pushStreamEvent({
          kind: 'cashout',
          game: 'crash',
          mult: exitMultiplier,
          amount: payout,
          stake: targetTicket.stake,
        })
      }

      const isDualFlight = updatedTickets.length > 1
      const now = Date.now()
      pushPopBadge({
        id: `pop-you-${ticketId}-${now}`,
        name: isDualFlight ? `YOU · ${ticketId}` : 'YOU',
        multiplier: exitMultiplier,
        isPlayer: true,
      })

      const winResult: BetResult = {
        id: `crash-${now}-${ticketId}`,
        game: 'crash',
        stake: targetTicket.stake,
        payout,
        net: profit,
        multiplier: exitMultiplier,
        won: true,
        createdAt: now,
        meta: { ticket: ticketId },
      }
      setResults((current) => [winResult, ...current].slice(0, 12))

      const exitRegime = getCrashRegime(exitMultiplier)
      if (cashoutCalloutTimerRef.current !== null) {
        window.clearTimeout(cashoutCalloutTimerRef.current)
      }
      setCashoutCallout({
        id: now,
        ticketLabel: isDualFlight ? `TICKET ${ticketId}` : null,
        multiplier: exitMultiplier,
        payout,
        profit,
        regimeLabel: exitRegime.label,
        isBig: exitMultiplier >= 5,
      })
      cashoutCalloutTimerRef.current = window.setTimeout(() => {
        setCashoutCallout(null)
        cashoutCalloutTimerRef.current = null
      }, turboMode ? 1100 : 2400)

      if (exitMultiplier >= getBigWinThreshold('crash')) {
        setBigWin({ amount: payout, multiplier: exitMultiplier })
        playSound('bigwin')
      }

      const anyStillFlying = updatedTickets.some((t) => t.status === 'flying')
      if (!anyStillFlying) {
        finalizeFlight(updatedTickets, crashAtRef.current)
      }
      return true
    },
    [creditReturn, finalizeFlight, pushPopBadge, turboMode],
  )

  const collectAllFlying = useCallback(() => {
    if (!activeRef.current || crashedRef.current) return
    const flyingIds = ticketsRef.current.filter((t) => t.status === 'flying').map((t) => t.id)
    for (const id of flyingIds) {
      collectTicket(id)
    }
  }, [collectTicket])

  // Independent Auto-Target collect triggers for Ticket A & Ticket B
  useEffect(() => {
    if (!active || crashed) return
    const flying = ticketsRef.current.filter((t) => t.status === 'flying')
    for (const ticket of flying) {
      if (
        ticket.autoTarget !== null &&
        ticket.autoTarget <= crashAt &&
        multiplier >= ticket.autoTarget
      ) {
        collectTicket(ticket.id, ticket.autoTarget)
      }
    }
  }, [active, crashed, multiplier, crashAt, collectTicket])

  // Crash bust trigger — settles any still-flying tickets as losses
  useEffect(() => {
    if (!active || !activeRef.current || crashed || crashedRef.current || multiplier < crashAt) return
    crashedRef.current = true
    setCrashed(true)
    playSound('explode')
    triggerHaptic('mineBoom')
    const now = Date.now()

    const losses: BetResult[] = []
    const bustedTickets = ticketsRef.current.map((t) => {
      if (t.status !== 'flying') return t
      losses.push({
        id: `crash-${now}-${t.id}`,
        game: 'crash',
        stake: t.stake,
        payout: 0,
        net: -t.stake,
        multiplier: crashAt,
        won: false,
        createdAt: now,
        meta: { outcome: 'burst', ticket: t.id },
      })
      return {
        ...t,
        status: 'busted' as const,
        exitMultiplier: crashAt,
        payout: 0,
      }
    })
    ticketsRef.current = bustedTickets
    setTickets(bustedTickets)
    if (losses.length > 0) {
      setResults((current) => [...losses, ...current].slice(0, 12))
      const lostStake = round2(losses.reduce((sum, item) => sum + item.stake, 0))
      pushStreamEvent({ kind: 'tease', game: 'crash', stake: lostStake })
    }
    finalizeFlight(bustedTickets, crashAt)
  }, [active, crashed, multiplier, crashAt, finalizeFlight])

  const startRound = useCallback(
    (stake: number, dualOverride?: boolean) => {
      if (activeRef.current) return false
      const liveBal = useWalletStore.getState().balance
      const safeStakeA = round2(Math.max(1, stake))
      const useDual = typeof dualOverride === 'boolean' ? dualOverride : dual
      const armedSecond = useDual ? round2(Math.max(1, secondStake)) : 0
      const totalRequired = round2(safeStakeA + armedSecond)

      if (totalRequired > liveBal) {
        playSound('lose', { volumeScale: 0.35 })
        return false
      }
      if (!placeStake(safeStakeA, 'crash')) return false
      if (armedSecond > 0 && !placeStake(armedSecond, 'crash')) {
        creditReturn(safeStakeA, 'crash', { refund: true })
        return false
      }

      lastStakeRef.current = safeStakeA
      strategyStakeRef.current = safeStakeA
      setStrategyStake(safeStakeA)

      const stopRoll = nextRoll('crash:stop')
      const cappedStop = computeCrashStopPoint(stopRoll.roll, oddsMode)

      const initialTickets: CrashTicket[] = [
        {
          id: 'A',
          stake: safeStakeA,
          autoTarget,
          status: 'flying',
          exitMultiplier: null,
          payout: 0,
        },
      ]
      if (armedSecond > 0) {
        initialTickets.push({
          id: 'B',
          stake: armedSecond,
          autoTarget: ticketBAutoEnabled ? ticketBAutoTarget : null,
          status: 'flying',
          exitMultiplier: null,
          payout: 0,
        })
      }

      triggeredBotsRef.current = new Set()
      if (cashoutCalloutTimerRef.current !== null) {
        window.clearTimeout(cashoutCalloutTimerRef.current)
        cashoutCalloutTimerRef.current = null
      }
      setCashoutCallout(null)
      setPopBadges([])
      crashAtRef.current = cappedStop
      multiplierRef.current = 1
      crashedRef.current = false
      flightClosedRef.current = false
      ticketsRef.current = initialTickets

      setCrashAt(cappedStop)
      setMultiplier(1)
      setElapsedSeconds(0)
      setCrashed(false)
      setCashoutFlash(false)
      setTickets(initialTickets)

      const roundNow = Date.now()
      // Deterministic floor riders spanning safe exits (1.2x-2.8x) to moon riders (3x-16x)
      setFeed(
        FLOOR_RIDER_NAMES.map((name, index) => {
          const bandMax =
            index < 3
              ? Math.min(3.4, Math.max(1.35, cappedStop * 1.15))
              : index < 5
                ? Math.min(8.8, Math.max(2.2, cappedStop * 1.4))
                : Math.min(18.5, Math.max(4.5, cappedStop * 1.65))
          const bandMin = index < 3 ? 1.18 : index < 5 ? 1.9 : 3.6
          const targetMult = Number(
            nextRange(`crash:feed:${roundNow}:${index}`, bandMin, Math.max(bandMin + 0.15, bandMax)).toFixed(2),
          )
          const riderStake = Math.round(nextRange(`crash:feed-stake:${roundNow}:${index}`, 25, 450) / 5) * 5
          return {
            id: `feed-${roundNow}-${index}`,
            name,
            stake: riderStake,
            targetMultiplier: targetMult,
            collected: false,
          }
        }),
      )

      activeRef.current = true
      setActive(true)
      playSound('tick')
      triggerHaptic('spinKick')
      if (armedSecond > 0) {
        pushStreamEvent({ kind: 'spin', game: 'crash', stake: totalRequired })
      }
      return true
    },
    [
      autoTarget,
      creditReturn,
      dual,
      oddsMode,
      placeStake,
      secondStake,
      ticketBAutoEnabled,
      ticketBAutoTarget,
    ],
  )

  const handleAutoTick = useCallback(async () => {
    const stake = readDockStake(lastStakeRef.current)
    return new Promise<{ profit: number; won: boolean }>((resolve) => {
      if (!startRound(stake)) {
        resolve({ profit: 0, won: false })
        return
      }
      autoResolveRef.current = resolve
    })
  }, [startRound])

  const triggerStrategyRound = useCallback(() => {
    return startRound(strategyStakeRef.current)
  }, [startRound])

  // Spacebar: dismiss big win -> eject next active flying ticket (A then B) -> start flight
  useGameSpacebar(() => {
    if (bigWin) {
      setBigWin(null)
      return
    }
    if (activeRef.current && !crashedRef.current) {
      const nextFlying = ticketsRef.current.find((t) => t.status === 'flying')
      if (nextFlying) {
        collectTicket(nextFlying.id)
      }
      return
    }
    if (!activeRef.current) {
      startRound(readDockStake(lastStakeRef.current))
    }
  }, Boolean(bigWin) || !active || !crashed)

  // Crash Distribution counts over recent flights (<2x Cold, 2x-10x Hot, 10x+ Moon)
  const distribution = useMemo(() => {
    let cold = 0
    let hot = 0
    let moon = 0
    for (const pill of historyPills) {
      const tier = classifyCrashTier(pill.value)
      if (tier === 'moon') moon += 1
      else if (tier === 'hot') hot += 1
      else cold += 1
    }
    return { cold, hot, moon, total: historyPills.length }
  }, [historyPills])

  const flyingTickets = useMemo(
    () => tickets.filter((t) => t.status === 'flying'),
    [tickets],
  )
  const totalFlyingReturn = useMemo(
    () => round2(flyingTickets.reduce((sum, t) => sum + t.stake * multiplier, 0)),
    [flyingTickets, multiplier],
  )
  const ticketA = useMemo(() => tickets.find((t) => t.id === 'A') ?? null, [tickets])
  const ticketB = useMemo(() => tickets.find((t) => t.id === 'B') ?? null, [tickets])
  const altitudeHud = useMemo(
    () => getAltitudeTelemetry(multiplier, active, crashed),
    [multiplier, active, crashed],
  )

  const crashWinStreak = useMemo(() => {
    let streak = 0
    for (const item of results) {
      if (item.won && item.net > 0) streak += 1
      else break
    }
    return streak
  }, [results])

  const { hostMood, hostCallout } = useMemo<{ hostMood: TableHostMood; hostCallout: string }>(() => {
    if (active && !crashed) {
      if (multiplier >= 3.0) {
        return {
          hostMood: 'tension',
          hostCallout: `CLIMBING ${multiplier.toFixed(2)}× — HOLD OR CASH!`,
        }
      }
      return {
        hostMood: 'deal',
        hostCallout: `FLIGHT LIVE · ${multiplier.toFixed(2)}×`,
      }
    }

    const collectedTickets = tickets.filter((t) => t.status === 'collected')
    const bestExitMult = collectedTickets.reduce(
      (max, t) => Math.max(max, t.exitMultiplier ?? 0),
      0,
    )

    if (lastOutcome?.won && bestExitMult > 0) {
      const streakTag = crashWinStreak >= 2 ? ` · ${crashWinStreak} STREAK!` : ''
      if (bestExitMult >= 10) {
        return {
          hostMood: 'bigwin',
          hostCallout: `MOON EJECT ${bestExitMult.toFixed(2)}×${streakTag}`,
        }
      }
      return {
        hostMood: 'win',
        hostCallout: `CASHED ${bestExitMult.toFixed(2)}×${streakTag}`,
      }
    }

    if (crashed && collectedTickets.length === 0) {
      return {
        hostMood: 'bust',
        hostCallout: `BUSTED AT ${crashAt.toFixed(2)}× — NEXT FLIGHT!`,
      }
    }

    if (lastOutcome && !lastOutcome.won) {
      return {
        hostMood: 'bust',
        hostCallout: `BUSTED AT ${crashAt.toFixed(2)}× — NEXT FLIGHT!`,
      }
    }

    return {
      hostMood: 'idle',
      hostCallout: 'MULTIPLIER JET READY!',
    }
  }, [active, crashAt, crashWinStreak, crashed, lastOutcome, multiplier, tickets])

  // Subtle GPU-composited thruster camera shake above 5x
  const thrusterShakeAmp =
    active && !crashed && !reducedMotion && multiplier >= 5
      ? multiplier >= 15
        ? 2.2
        : multiplier >= 10
          ? 1.7
          : 1.15
      : 0

  return (
    <GameWorkspace
      game="crash"
      onPlay={(stake) => startRound(stake)}
      activeRound={active}
      onCashOut={active && flyingTickets.length > 0 ? collectAllFlying : undefined}
      supportsAuto
      onAutoTick={handleAutoTick}
      expectedMultiplier={active ? multiplier : autoTarget}
      results={results}
      stake={strategyStake}
      onStakeChange={handleApplyStrategyStake}
      betDockChildren={
        <div className="space-y-2.5">
          {/* Ticket A Auto Target */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/65 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <label
                htmlFor="crash-auto-target"
                className="inline-flex items-center gap-1.5 font-extrabold text-[var(--text-primary)]"
              >
                <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-[var(--accent-primary)]/20 text-[10px] font-black text-[var(--accent-primary)]">
                  A
                </span>
                <span>{dual ? 'Ticket A Auto' : 'Auto Target'}</span>
              </label>
              <span className="font-bold text-[var(--text-muted)] tabular-nums">
                {autoTarget.toFixed(2)}×
              </span>
            </div>
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-input)] px-3 py-1.5 focus-within:border-[var(--accent-secondary)]">
              <input
                id="crash-auto-target"
                type="number"
                min={1.1}
                max={10000}
                step={0.1}
                disabled={active}
                value={autoTarget}
                onChange={(event) =>
                  setAutoTarget(Math.min(10000, Math.max(1.1, Number(event.target.value) || 1.1)))
                }
                className="w-full bg-transparent text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-60"
              />
              <span className="text-xs font-bold text-[var(--text-muted)]">×</span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {[1.5, 2, 3, 5].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={active}
                  onClick={() => {
                    playSound('click')
                    setAutoTarget(preset)
                  }}
                  className={`rounded-md border py-1 text-[11px] font-bold tabular-nums transition ${
                    Math.abs(autoTarget - preset) < 0.01
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {preset}×
                </button>
              ))}
            </div>
          </div>

          {/* Dual-Bet Cockpit Arming Switch for Ticket B */}
          <div
            className={`rounded-xl border p-2.5 transition ${
              dual
                ? 'border-amber-400/55 bg-amber-500/[0.06]'
                : 'border-[var(--border)] bg-[var(--bg-input)]/75'
            }`}
          >
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--text-primary)]">
                <Ticket className={`h-3.5 w-3.5 ${dual ? 'text-amber-300' : 'text-[var(--text-muted)]'}`} />
                <span>Dual-Bet Cockpit (Ticket B)</span>
              </span>
              <input
                type="checkbox"
                checked={dual}
                disabled={active}
                onChange={(event) => {
                  playSound('click')
                  setDual(event.target.checked)
                }}
                className="accent-amber-400"
              />
            </label>

            {dual && (
              <div className="mt-2.5 space-y-2 border-t border-amber-400/20 pt-2.5">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-amber-200/90">Ticket B Stake (GC)</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={active}
                        onClick={() => {
                          playSound('click')
                          setSecondStake(Math.max(1, round2(secondStake / 2)))
                        }}
                        className="rounded border border-white/10 bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-slate-300 hover:text-white disabled:opacity-45"
                      >
                        ½
                      </button>
                      <button
                        type="button"
                        disabled={active}
                        onClick={() => {
                          playSound('click')
                          setSecondStake(Math.min(Math.max(1, balance), round2(secondStake * 2)))
                        }}
                        className="rounded border border-white/10 bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-slate-300 hover:text-white disabled:opacity-45"
                      >
                        2×
                      </button>
                      <button
                        type="button"
                        disabled={active}
                        onClick={() => {
                          playSound('click')
                          setSecondStake(Math.max(1, strategyStake))
                        }}
                        className="rounded border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 disabled:opacity-45"
                      >
                        =A
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, balance)}
                    disabled={active}
                    aria-label="Ticket B stake in GC"
                    value={secondStake}
                    onChange={(event) => setSecondStake(Math.max(1, Number(event.target.value) || 1))}
                    className="w-full rounded-lg border border-amber-400/35 bg-[var(--bg-input)] px-3 py-1.5 text-xs font-extrabold text-[var(--text-primary)] outline-none focus:border-amber-300 tabular-nums disabled:opacity-60"
                  />
                </div>

                {/* Ticket B Ride Mode: Manual Moon vs Auto Target */}
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-0.5">
                  <button
                    type="button"
                    disabled={active}
                    onClick={() => {
                      playSound('click')
                      setTicketBAutoEnabled(false)
                    }}
                    className={`rounded-md py-1 text-[10.5px] font-black transition ${
                      !ticketBAutoEnabled
                        ? 'bg-amber-400/20 text-amber-200'
                        : 'text-[var(--text-muted)] hover:text-white'
                    }`}
                  >
                    Manual Moon
                  </button>
                  <button
                    type="button"
                    disabled={active}
                    onClick={() => {
                      playSound('click')
                      setTicketBAutoEnabled(true)
                    }}
                    className={`rounded-md py-1 text-[10.5px] font-black transition ${
                      ticketBAutoEnabled
                        ? 'bg-cyan-400/20 text-cyan-200'
                        : 'text-[var(--text-muted)] hover:text-white'
                    }`}
                  >
                    Auto Target
                  </button>
                </div>

                {ticketBAutoEnabled ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center rounded-lg border border-cyan-400/35 bg-[var(--bg-input)] px-2.5 py-1">
                      <input
                        type="number"
                        min={1.1}
                        max={10000}
                        step={0.1}
                        disabled={active}
                        aria-label="Ticket B auto cashout multiplier"
                        value={ticketBAutoTarget}
                        onChange={(event) =>
                          setTicketBAutoTarget(Math.min(10000, Math.max(1.1, Number(event.target.value) || 1.1)))
                        }
                        className="w-full bg-transparent text-xs font-extrabold text-[var(--text-primary)] outline-none tabular-nums disabled:opacity-60"
                      />
                      <span className="text-xs font-bold text-cyan-300">×</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {TICKET_B_AUTO_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={active}
                          onClick={() => {
                            playSound('click')
                            setTicketBAutoTarget(preset)
                          }}
                          className={`rounded-md border py-0.5 text-[10.5px] font-bold tabular-nums transition ${
                            Math.abs(ticketBAutoTarget - preset) < 0.01
                              ? 'border-cyan-400/70 bg-cyan-400/15 text-cyan-200'
                              : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-white'
                          }`}
                        >
                          {preset}×
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[10px] leading-snug text-amber-200/80">
                    Ticket A auto-ejects @ {autoTarget.toFixed(2)}× while Ticket B rides until you click Collect!
                  </p>
                )}

                <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 tabular-nums">
                  <span>Combined Flight Stake</span>
                  <span className="text-amber-200">
                    {round2(strategyStake + secondStake).toFixed(2)} GC
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-2.5 py-1.5 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: oddsCfg.accentHex }} />
              {oddsCfg.shortLabel} Odds
            </span>
            <span className="tabular-nums" style={{ color: oddsCfg.accentHex }}>
              {effectiveRtpPct.toFixed(1)}% RTP
            </span>
          </div>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-3 overflow-x-clip">
        {/* Top Nova Show Host + Crash Distribution Pill Strip */}
        <div
          aria-label="Crash show host and distribution summary"
          className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-2 overflow-x-clip rounded-2xl border border-fuchsia-400/25 bg-gradient-to-r from-[#140c24]/95 via-[var(--bg-panel)]/95 to-[#0b1320]/95 px-2.5 py-2 shadow-[0_10px_26px_rgba(0,0,0,0.42)]"
        >
          <div className="min-w-0 flex-1">
            <Live2DTableHost hostId="gameshow" mood={hostMood} callout={hostCallout} compact />
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 text-[10px] font-extrabold text-rose-200 tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              <span>Cold &lt;2×</span>
              <strong className="ml-0.5 text-white">{distribution.cold}</strong>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#00e701]/40 bg-[#00e701]/12 px-2 py-0.5 text-[10px] font-extrabold text-[#86efac] tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-[#00e701]" />
              <span>Hot 2×–10×</span>
              <strong className="ml-0.5 text-white">{distribution.hot}</strong>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-200 tabular-nums">
              <Flame className="h-3 w-3 text-amber-300" />
              <span>Moon 10×+</span>
              <strong className="ml-0.5 text-white">{distribution.moon}</strong>
            </span>
          </div>
        </div>

        {/* Live Regime Tier Progression Pill + Recent Crash Multipliers Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {(() => {
            const liveRegime = getCrashRegime(multiplier)
            const activeStyle = REGIME_PILL_STYLES[liveRegime.id]
            return (
              <div
                aria-label={`Multiplier regime ${liveRegime.label}`}
                className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5"
              >
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-[0.14em] transition-all duration-200 ${
                    crashed
                      ? 'border-[var(--accent-danger)]/60 bg-[var(--accent-danger)]/18 text-[#fda4af]'
                      : active
                        ? activeStyle.active
                        : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Rocket className="h-3 w-3 shrink-0" />
                  <span>{crashed ? 'BURST' : liveRegime.label}</span>
                </span>

                <div
                  aria-hidden="true"
                  className="hidden items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-panel)]/85 px-2 py-1 text-[10px] font-extrabold tracking-wide sm:inline-flex"
                >
                  {CRASH_REGIMES.map((step, idx) => {
                    const reached = active && !crashed && liveRegime.tierIndex >= step.tierIndex
                    const isCurrent = active && !crashed && liveRegime.tierIndex === step.tierIndex
                    return (
                      <span key={step.id} className="inline-flex items-center gap-1">
                        {idx > 0 && <span className="text-[var(--text-muted)]/55">→</span>}
                        <span
                          className={`rounded-full px-1.5 py-0.5 transition-colors ${
                            isCurrent
                              ? REGIME_PILL_STYLES[step.id].active
                              : reached
                                ? 'text-[var(--text-primary)]'
                                : 'text-[var(--text-muted)]/75'
                          }`}
                        >
                          {step.label}
                        </span>
                      </span>
                    )
                  })}
                </div>
              </div>
            )
          })()}

          {/* Sleek Top Horizontal Pill Strip of Recent Crash Multipliers */}
          <div
            aria-label="Recent crash multipliers"
            className="no-scrollbar flex min-h-[34px] min-w-0 max-w-full flex-1 items-center justify-end gap-1.5 overflow-x-auto"
          >
            <AnimatePresence initial={false}>
              {historyPills.length === 0 ? (
                <span className="text-xs font-semibold text-[var(--text-muted)]">
                  Recent crash points appear here
                </span>
              ) : (
                historyPills.slice(0, 14).map((pill) => {
                  const tier = classifyCrashTier(pill.value)
                  return (
                    <motion.span
                      key={pill.id}
                      initial={turboMode ? { opacity: 1 } : { opacity: 0, x: 16, scale: 0.82 }}
                      animate={{ opacity: 1, x: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.75 }}
                      transition={{ duration: turboMode ? 0.05 : 0.18 }}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold tabular-nums ${
                        tier === 'moon'
                          ? 'border border-amber-300/80 bg-gradient-to-r from-amber-400 to-fuchsia-400 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.4)]'
                          : tier === 'hot'
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-[0_0_14px_rgba(0,231,1,0.28)]'
                            : 'border border-rose-500/35 bg-[var(--bg-surface)] text-rose-200/90'
                      }`}
                    >
                      {formatMultiplier(pill.value)}
                    </motion.span>
                  )
                })
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Live Parabolic Charting Canvas + Subtle Thruster Camera Shake > 5x + Crisp Cashout Callout */}
        <div className="relative overflow-hidden rounded-2xl">
          <motion.div
            animate={
              thrusterShakeAmp > 0
                ? {
                    x: [0, -thrusterShakeAmp, thrusterShakeAmp, -thrusterShakeAmp * 0.65, thrusterShakeAmp * 0.75, 0],
                    y: [0, thrusterShakeAmp * 0.7, -thrusterShakeAmp * 0.7, thrusterShakeAmp * 0.45, -thrusterShakeAmp * 0.45, 0],
                  }
                : { x: 0, y: 0 }
            }
            transition={
              thrusterShakeAmp > 0
                ? { duration: multiplier >= 15 ? 0.14 : 0.21, repeat: Infinity, ease: 'linear' }
                : { duration: 0.15 }
            }
          >
            <PixiCrashCanvas
              multiplier={multiplier}
              running={active}
              crashed={crashed}
              cashoutFlash={cashoutFlash}
              elapsedSeconds={elapsedSeconds}
              autoTarget={autoTarget}
              popBadges={popBadges}
              reducedMotion={reducedMotion}
              height={390}
              maxMultiplier={10000}
            />
          </motion.div>

          {/* Synchronized 60fps Auto-Cashout Target Lines (Bet A + Bet B) & Glowing Thruster Plasma Trails */}
          <CrashFlightFxOverlay
            multiplier={multiplier}
            active={active}
            crashed={crashed}
            elapsedSeconds={elapsedSeconds}
            targetA={autoTarget}
            targetB={dual && ticketBAutoEnabled ? ticketBAutoTarget : null}
            ticketACollected={ticketA?.status === 'collected'}
            ticketBCollected={ticketB?.status === 'collected'}
            reducedMotion={reducedMotion}
          />

          {/* Live Altitude Cockpit HUD Chip (pointer-events-none, top-left of canvas, 0px layout shift) */}
          <div
            data-crash-altitude-cockpit="true"
            aria-label={`Altitude cockpit ${altitudeHud.stageLabel}`}
            className={`pointer-events-none absolute left-2.5 top-2.5 z-20 flex max-w-[162px] flex-col gap-0.5 rounded-xl border px-2.5 py-1.5 backdrop-blur-md transition-colors duration-200 sm:left-3 sm:top-3 sm:max-w-[184px] ${altitudeHud.badgeTone}`}
          >
            <div className="flex items-center gap-1.5 text-[9.5px] font-black uppercase tracking-[0.14em]">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${altitudeHud.dotTone} ${
                  active && !crashed && !reducedMotion ? 'animate-pulse' : ''
                }`}
              />
              <span className="truncate">{altitudeHud.stageLabel}</span>
            </div>
            <div className="flex items-baseline justify-between gap-2 text-[10px] font-extrabold tabular-nums text-white/90">
              <span>ALT {altitudeHud.altitudeKm >= 100 ? Math.round(altitudeHud.altitudeKm) : altitudeHud.altitudeKm.toFixed(1)} km</span>
              <span className="text-[9.5px] text-white/70">M {altitudeHud.mach.toFixed(1)}</span>
            </div>
          </div>

          {/* High-G Thruster Telemetry Pill when climbing past 5x */}
          {active && !crashed && multiplier >= 5 && (
            <div className="pointer-events-none absolute bottom-3 left-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-400/55 bg-[#1a1305]/85 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 backdrop-blur-sm">
              <Flame className="h-3 w-3 text-amber-300" />
              <span>{multiplier >= 15 ? 'MAX THRUSTER OVERDRIVE' : 'HYPERDRIVE THRUSTERS'}</span>
            </div>
          )}

          <AnimatePresence>
            {cashoutCallout && (
              <motion.div
                key={`crash-cashout-callout-${cashoutCallout.id}`}
                role="status"
                aria-live="polite"
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -12, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.94 }}
                transition={{ duration: turboMode ? 0.1 : 0.24, ease: 'easeOut' }}
                className={`pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-2xl border px-4 py-2 text-center backdrop-blur-md ${
                  cashoutCallout.isBig
                    ? 'border-amber-300/80 bg-[#231804]/92 text-amber-100 shadow-[0_10px_34px_rgba(0,0,0,0.6),0_0_28px_rgba(251,191,36,0.42)]'
                    : 'border-[#00e701]/70 bg-[#072013]/92 text-emerald-100 shadow-[0_10px_30px_rgba(0,0,0,0.55),0_0_24px_rgba(0,231,1,0.32)]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.14em]">
                  <Sparkles
                    className={`h-3.5 w-3.5 shrink-0 ${
                      cashoutCallout.isBig ? 'text-amber-300' : 'text-[#00e701]'
                    }`}
                  />
                  <span>
                    {cashoutCallout.ticketLabel ? `${cashoutCallout.ticketLabel} ` : ''}
                    {cashoutCallout.isBig ? `${cashoutCallout.regimeLabel} COLLECT` : 'COLLECTED'} ·{' '}
                    {formatMultiplier(cashoutCallout.multiplier)}
                  </span>
                </span>
                <span className="text-xs font-black tabular-nums text-[#00e701]">
                  +{cashoutCallout.profit.toFixed(2)} GC
                </span>
                <span className="text-[11px] font-bold tabular-nums text-white/80">
                  Return {cashoutCallout.payout.toFixed(2)} GC
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Mobile (< md) Sticky Dual A/B Quick Ticket & Auto-Cashout Thumb Bar */}
        <div
          data-mobile-thumb-bar="crash-actions"
          data-crash-mobile-thumb-bar="true"
          className="sticky bottom-0 z-30 overflow-x-clip rounded-2xl border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(0,0,0,0.65)] backdrop-blur-md space-y-2 md:hidden"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1" role="group" aria-label="Quick auto cashout presets">
              <span className="shrink-0 text-[9.5px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                Auto
              </span>
              {MOBILE_AUTO_PRESETS.map((preset) => (
                <button
                  key={`mobile-auto-${preset}`}
                  type="button"
                  disabled={active}
                  onClick={() => {
                    playSound('click')
                    triggerHaptic('tap')
                    setAutoTarget(preset)
                  }}
                  className={`flex-1 rounded-md border py-1 text-[10.5px] font-black tabular-nums transition active:scale-95 disabled:opacity-50 ${
                    Math.abs(autoTarget - preset) < 0.01
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/18 text-[#86efac]'
                      : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                  }`}
                >
                  {preset}×
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={active}
              onClick={() => {
                playSound('click')
                triggerHaptic('tap')
                setDual((prev) => !prev)
              }}
              aria-pressed={dual}
              className={`shrink-0 rounded-md border px-2 py-1 text-[10px] font-black uppercase tracking-wider transition active:scale-95 disabled:opacity-50 ${
                dual
                  ? 'border-amber-400/75 bg-amber-400/18 text-amber-200'
                  : 'border-[var(--border)] bg-[var(--bg-input)] text-[var(--text-muted)]'
              }`}
            >
              B: {dual ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {/* 1-Tap Ticket A Launch / Cashout */}
            <button
              type="button"
              disabled={active && ticketA?.status !== 'flying'}
              onClick={() => {
                if (active && ticketA?.status === 'flying') {
                  collectTicket('A')
                } else if (!active) {
                  startRound(readDockStake(strategyStake))
                }
              }}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
                active && ticketA?.status === 'flying'
                  ? 'border-[#00e701] bg-[#00e701] text-[#051a0a] shadow-[0_0_18px_rgba(0,231,1,0.35)]'
                  : !active
                    ? 'border-[#00e701]/65 bg-[#00e701]/16 text-[#bbf7d0]'
                    : ticketA?.status === 'collected'
                      ? 'border-[#00e701]/40 bg-[#072013]/80 text-[#86efac]'
                      : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
              }`}
            >
              <span className="text-[10px] font-black uppercase tracking-wider">
                {active && ticketA?.status === 'flying'
                  ? `Cashout A · ${formatMultiplier(multiplier)}`
                  : !active
                    ? dual
                      ? 'Launch A+B'
                      : 'Launch A'
                    : ticketA?.status === 'collected'
                      ? `A Safe · ${formatMultiplier(ticketA.exitMultiplier ?? 1)}`
                      : 'A Busted'}
              </span>
              <span className="text-[10px] font-bold tabular-nums opacity-85">
                {active && ticketA?.status === 'flying'
                  ? `${round2(ticketA.stake * multiplier).toFixed(2)} GC`
                  : `${strategyStake.toFixed(0)} GC · Auto ${autoTarget}×`}
              </span>
            </button>

            {/* 1-Tap Ticket B Dual Launch / Cashout */}
            <button
              type="button"
              disabled={active && ticketB?.status !== 'flying'}
              onClick={() => {
                if (active && ticketB?.status === 'flying') {
                  collectTicket('B')
                } else if (!active) {
                  if (!dual) setDual(true)
                  startRound(readDockStake(strategyStake), true)
                }
              }}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
                active && ticketB?.status === 'flying'
                  ? 'border-amber-300 bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 shadow-[0_0_18px_rgba(251,191,36,0.38)]'
                  : !active
                    ? 'border-amber-400/60 bg-amber-400/14 text-amber-100'
                    : ticketB?.status === 'collected'
                      ? 'border-[#00e701]/40 bg-[#072013]/80 text-[#86efac]'
                      : ticketB?.status === 'busted'
                        ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                        : 'border-white/10 bg-[var(--bg-canvas)]/70 text-[var(--text-muted)]'
              }`}
            >
              <span className="text-[10px] font-black uppercase tracking-wider">
                {active && ticketB?.status === 'flying'
                  ? `Cashout B · ${formatMultiplier(multiplier)}`
                  : !active
                    ? 'Dual Fire A+B'
                    : ticketB?.status === 'collected'
                      ? `B Safe · ${formatMultiplier(ticketB.exitMultiplier ?? 1)}`
                      : ticketB?.status === 'busted'
                        ? 'B Busted'
                        : 'Ticket B Idle'}
              </span>
              <span className="text-[10px] font-bold tabular-nums opacity-85">
                {active && ticketB?.status === 'flying'
                  ? `${round2(ticketB.stake * multiplier).toFixed(2)} GC`
                  : `${secondStake.toFixed(0)} GC · ${ticketBAutoEnabled ? `Auto ${ticketBAutoTarget}×` : 'Manual'}`}
              </span>
            </button>
          </div>
        </div>

        {/* Dual-Bet Cockpit Strip (Bet A + Bet B simultaneous dual slots with 1-tap Safe 1.5× + Moon 10× arming) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-[#0c1622]/90 px-3 py-1.5 text-[11px]">
            <div className="flex items-center gap-2">
              <Ticket className="h-3.5 w-3.5 text-amber-300" />
              <span className="font-black uppercase tracking-wider text-white">
                Dual Bet Slots (Bet A + Bet B)
              </span>
              <span className="hidden rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-slate-300 sm:inline">
                A: {autoTarget.toFixed(2)}× · B: {dual ? (ticketBAutoEnabled ? `${ticketBAutoTarget.toFixed(2)}×` : 'Manual') : 'Off'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={active}
                onClick={() => {
                  playSound('chip')
                  triggerHaptic('tap')
                  setAutoTarget(1.5)
                  setDual(true)
                  setTicketBAutoEnabled(true)
                  setTicketBAutoTarget(10)
                }}
                className="rounded-lg border border-amber-300/60 bg-amber-400/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 transition hover:bg-amber-400/25 disabled:opacity-40"
              >
                Arm 1.5× + 10× Split
              </button>
              <button
                type="button"
                disabled={active}
                onClick={() => {
                  playSound('click')
                  setDual((prev) => !prev)
                }}
                className={`rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider transition disabled:opacity-40 ${
                  dual
                    ? 'border-emerald-400/65 bg-emerald-500/18 text-emerald-200'
                    : 'border-[var(--border)] bg-[var(--bg-input)] text-slate-300 hover:text-white'
                }`}
              >
                {dual ? 'Bet B: Armed' : '+ Enable Bet B'}
              </button>
            </div>
          </div>

          {tickets.length === 0 ? (
            <div
              className={`grid gap-2.5 ${dual ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}
            >
              <div className="flex min-h-[58px] items-center justify-between gap-2.5 rounded-xl border border-[var(--accent-primary)]/35 bg-[var(--bg-panel)]/75 px-3.5 py-2.5 text-xs">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded bg-[var(--accent-primary)]/18 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#86efac]">
                      Bet A
                    </span>
                    <span className="font-black text-white tabular-nums">
                      {strategyStake.toFixed(2)} GC
                    </span>
                    <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 tabular-nums">
                      Auto {autoTarget.toFixed(2)}×
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Ready · Place stake to launch
                  </span>
                </div>
                <span className="shrink-0 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                  ARMED
                </span>
              </div>

              {dual && (
                <div className="flex min-h-[58px] items-center justify-between gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-200">
                        Bet B
                      </span>
                      <span className="font-black text-white tabular-nums">
                        {secondStake.toFixed(2)} GC
                      </span>
                      <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 tabular-nums">
                        {ticketBAutoEnabled ? `Auto ${ticketBAutoTarget.toFixed(2)}×` : 'Manual Moon'}
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-amber-200/75">
                      Independent cashout slot ready
                    </span>
                  </div>
                  <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200">
                    ARMED
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div
              className={`grid gap-2.5 ${
                tickets.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {tickets.map((ticket) => {
                const isFlying = active && ticket.status === 'flying'
                const isCollected = ticket.status === 'collected'
                const isBusted = ticket.status === 'busted'
                const liveReturn = round2(ticket.stake * multiplier)
                const collectedProfit = round2(ticket.payout - ticket.stake)

                return (
                  <div
                    key={ticket.id}
                    className={`flex min-h-[58px] flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition ${
                      isCollected
                        ? 'border-[#00e701]/55 bg-[#072013]/75'
                        : isBusted
                          ? 'border-rose-500/45 bg-rose-950/35'
                          : ticket.id === 'B'
                            ? 'border-amber-400/50 bg-[var(--bg-panel)]'
                            : 'border-[var(--accent-primary)]/40 bg-[var(--bg-panel)]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                            ticket.id === 'B'
                              ? 'bg-amber-400/20 text-amber-200'
                              : 'bg-[var(--accent-primary)]/20 text-[#86efac]'
                          }`}
                        >
                          Ticket {ticket.id}
                        </span>
                        <span className="text-xs font-black text-white tabular-nums">
                          {ticket.stake.toFixed(2)} GC
                        </span>
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-bold text-slate-300 tabular-nums">
                          {ticket.autoTarget !== null ? `Auto ${ticket.autoTarget.toFixed(2)}×` : 'Manual Moon'}
                        </span>
                      </div>

                      <div className="text-[11px] font-bold tabular-nums">
                        {isFlying ? (
                          <span className="text-[var(--text-secondary)]">
                            Live return:{' '}
                            <strong className="text-[var(--accent-primary)]">
                              {liveReturn.toFixed(2)} GC
                            </strong>
                          </span>
                        ) : isCollected ? (
                          <span className="text-[#86efac]">
                            Ejected @ {formatMultiplier(ticket.exitMultiplier ?? 1)} · +{collectedProfit.toFixed(2)} GC
                          </span>
                        ) : (
                          <span className="text-rose-300">
                            Burst @ {formatMultiplier(ticket.exitMultiplier ?? crashAt)} · -{ticket.stake.toFixed(2)} GC
                          </span>
                        )}
                      </div>
                    </div>

                    {isFlying ? (
                      <button
                        type="button"
                        onClick={() => collectTicket(ticket.id)}
                        className={`shrink-0 rounded-lg px-4 py-2 text-xs font-black tracking-wide transition active:scale-[0.98] ${
                          ticket.id === 'B'
                            ? 'bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.3)] hover:brightness-110'
                            : 'stake-cta-primary'
                        }`}
                      >
                        Collect {tickets.length > 1 ? ticket.id : ''} {formatMultiplier(multiplier)}
                      </button>
                    ) : (
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                          isCollected
                            ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#86efac]'
                            : 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                        }`}
                      >
                        {isCollected ? 'SAFE EJECT' : 'BUSTED'}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {dual && (
            <div className="flex min-h-[38px] items-center justify-between rounded-xl border border-white/10 bg-[var(--bg-canvas)]/80 px-3.5 py-1.5 text-xs">
              <span className="text-[var(--text-secondary)] tabular-nums">
                {active && flyingTickets.length === 2 ? (
                  <>
                    Combined Active Return:{' '}
                    <strong className="text-[#00e701]">{totalFlyingReturn.toFixed(2)} GC</strong>
                  </>
                ) : (
                  'Dual-Ticket Cockpit Armed'
                )}
              </span>
              <button
                type="button"
                disabled={!(active && flyingTickets.length === 2)}
                onClick={collectAllFlying}
                className="rounded-lg border border-[#00e701]/55 bg-[#00e701]/15 px-3 py-1 text-[11px] font-black uppercase tracking-wide text-[#86efac] transition hover:bg-[#00e701]/25 disabled:cursor-not-allowed disabled:opacity-35"
              >
                {active && flyingTickets.length === 2
                  ? `Collect Both @ ${formatMultiplier(multiplier)}`
                  : 'Collect Both'}
              </button>
            </div>
          )}
        </div>

        {/* Live Floor Riders Ejection Parachute Strip (fixed height so round launch causes 0px shift) */}
        <div
          aria-label="Live floor riders ejection feed"
          className="no-scrollbar flex min-h-[38px] w-full min-w-0 max-w-full items-center gap-1.5 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/70 px-3 py-2"
        >
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
            <Users className="h-3 w-3 text-cyan-300" />
            <span>Floor Riders</span>
          </span>
          {feed.length === 0 ? (
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">
              Floor riders board on launch
            </span>
          ) : (
            feed.map((entry) => (
              <span
                key={entry.id}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold tabular-nums transition ${
                  entry.collected
                    ? 'border-[#00e701]/50 bg-[#00e701]/14 text-[#86efac]'
                    : crashed
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-300/75 line-through'
                      : 'border-white/10 bg-[var(--bg-canvas)]/75 text-slate-300'
                }`}
              >
                <span className="font-black">{entry.name}</span>
                {entry.collected ? (
                  <span className="text-[#00e701]">{entry.targetMultiplier.toFixed(2)}×</span>
                ) : crashed ? (
                  <span>BUST</span>
                ) : (
                  <span className="text-slate-400">{entry.stake} GC</span>
                )}
              </span>
            ))
          )}
        </div>
      </div>

      <AutoStrategyPanel
        game="crash"
        currentStake={strategyStake}
        onApplyStake={handleApplyStrategyStake}
        lastOutcome={lastOutcome}
        onTriggerRound={triggerStrategyRound}
        isBusy={active}
        autoRunHint={
          dual
            ? `Ticket A @ ${autoTarget.toFixed(2)}× · Ticket B ${ticketBAutoEnabled ? `@ ${ticketBAutoTarget.toFixed(2)}×` : 'Manual Moon'}`
            : `Auto-collects at ${autoTarget.toFixed(2)}×`
        }
      />

      <BigWinOverlay
        open={Boolean(bigWin)}
        amount={bigWin?.amount ?? 0}
        multiplier={bigWin?.multiplier}
        gameSlug="crash"
        gameTitle="Crash"
        onClose={() => setBigWin(null)}
      />
    </GameWorkspace>
  )
}
