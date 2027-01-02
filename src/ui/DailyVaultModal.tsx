import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  CalendarDays,
  Check,
  Clock,
  Crown,
  Flame,
  Gift,
  Lock,
  Sparkles,
  Ticket,
  Vault,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import {
  DAILY_CALENDAR_REWARDS,
  DAILY_WHEEL_WEDGES,
  canClaimDailyCalendar,
  canSpinDailyWheel,
  dailyVaultStore,
  getCalendarDayKey,
  getNextClaimableDay,
  useDailyVaultStore,
  type DailyCalendarClaimResult,
} from '../core/dailyVaultStore'
import { formatCredits } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import {
  formatCompactGc,
  getDailyReloadRemainingMs,
  getVipTierForWagered,
  isDailyReloadReady,
  progressionStore,
  useProgressionStore,
} from '../core/progressionStore'
import { nextFloat } from '../core/rng'
import { useWalletStore, walletStore } from '../core/walletStore'

type VaultTab = 'calendar' | 'wheel' | 'reload'

interface MegaWheelSegment {
  index: number
  id: string
  label: string
  shortLabel: string
  gc: number
  xp: number
  weight: number
  fill: string
  neon: string
  isJackpot?: boolean
  isHigh?: boolean
}

const MEGA_WHEEL_SEGMENTS: readonly MegaWheelSegment[] = [
  { index: 0, id: 'mw-500-a', label: '500 GC', shortLabel: '500', gc: 500, xp: 10, weight: 18, fill: '#132238', neon: '#38bdf8' },
  { index: 1, id: 'mw-1500', label: '1,500 GC', shortLabel: '1.5K', gc: 1_500, xp: 25, weight: 12, fill: '#0b3b49', neon: '#22d3ee' },
  { index: 2, id: 'mw-750', label: '750 GC', shortLabel: '750', gc: 750, xp: 15, weight: 15, fill: '#1b2c4e', neon: '#60a5fa' },
  { index: 3, id: 'mw-5000', label: '5,000 GC + 100 XP', shortLabel: '5K', gc: 5_000, xp: 100, weight: 5, fill: '#4c1d95', neon: '#c084fc', isHigh: true },
  { index: 4, id: 'mw-1000', label: '1,000 GC', shortLabel: '1K', gc: 1_000, xp: 20, weight: 14, fill: '#0d4a3a', neon: '#34d399' },
  { index: 5, id: 'mw-2500', label: '2,500 GC', shortLabel: '2.5K', gc: 2_500, xp: 40, weight: 9, fill: '#065f46', neon: '#00e701' },
  { index: 6, id: 'mw-500-b', label: '500 GC', shortLabel: '500', gc: 500, xp: 10, weight: 12, fill: '#1e293b', neon: '#94a3b8' },
  { index: 7, id: 'mw-10000', label: '10,000 GC + 250 XP', shortLabel: '10K', gc: 10_000, xp: 250, weight: 2.5, fill: '#7e22ce', neon: '#e879f9', isHigh: true },
  { index: 8, id: 'mw-1250', label: '1,250 GC', shortLabel: '1.25K', gc: 1_250, xp: 20, weight: 11, fill: '#0c4a6e', neon: '#38bdf8' },
  { index: 9, id: 'mw-3000', label: '3,000 GC', shortLabel: '3K', gc: 3_000, xp: 60, weight: 7, fill: '#115e59', neon: '#2dd4bf' },
  { index: 10, id: 'mw-7500', label: '7,500 GC + 150 XP', shortLabel: '7.5K', gc: 7_500, xp: 150, weight: 3, fill: '#b45309', neon: '#fbbf24', isHigh: true },
  { index: 11, id: 'mw-25000', label: '25,000 GC + 500 VIP XP', shortLabel: '25K', gc: 25_000, xp: 500, weight: 1.5, fill: '#f59e0b', neon: '#fef08a', isJackpot: true },
] as const

const MEGA_WHEEL_TOTAL_WEIGHT = MEGA_WHEEL_SEGMENTS.reduce((sum, seg) => sum + seg.weight, 0)
const SEGMENT_COUNT = MEGA_WHEEL_SEGMENTS.length
const SEGMENT_ANGLE = 360 / SEGMENT_COUNT

const STREAK_MULTIPLIER_RAMP: readonly { day: number; mult: string; tier: string }[] = [
  { day: 1, mult: '1.0×', tier: 'Starter' },
  { day: 2, mult: '1.25×', tier: 'Warmup' },
  { day: 3, mult: '1.5×', tier: 'Momentum' },
  { day: 4, mult: '2.0×', tier: 'Voucher' },
  { day: 5, mult: '2.5×', tier: 'High Roller' },
  { day: 6, mult: '3.5×', tier: 'VIP Surge' },
  { day: 7, mult: '5.0×', tier: 'MEGA VAULT' },
] as const

// Deterministic confetti particles for celebration bursts (zero raw Math.random).
const CONFETTI_PARTICLES = [
  { id: 'c0', dx: -112, dy: -74, rot: -145, color: '#f5c451', delay: 0.0 },
  { id: 'c1', dx: -84, dy: -98, rot: 120, color: '#00e701', delay: 0.03 },
  { id: 'c2', dx: -52, dy: -112, rot: -90, color: '#38bdf8', delay: 0.05 },
  { id: 'c3', dx: -18, dy: -120, rot: 165, color: '#e879f9', delay: 0.02 },
  { id: 'c4', dx: 22, dy: -116, rot: -120, color: '#f5c451', delay: 0.04 },
  { id: 'c5', dx: 56, dy: -106, rot: 140, color: '#00e701', delay: 0.01 },
  { id: 'c6', dx: 88, dy: -90, rot: -160, color: '#fb7185', delay: 0.06 },
  { id: 'c7', dx: 114, dy: -68, rot: 110, color: '#38bdf8', delay: 0.03 },
  { id: 'c8', dx: -96, dy: -36, rot: 85, color: '#c084fc', delay: 0.07 },
  { id: 'c9', dx: 96, dy: -32, rot: -95, color: '#fef08a', delay: 0.05 },
  { id: 'c10', dx: -44, dy: -62, rot: 175, color: '#2dd4bf', delay: 0.08 },
  { id: 'c11', dx: 46, dy: -58, rot: -175, color: '#f59e0b', delay: 0.06 },
] as const

interface MegaSpinOutcome {
  segment: MegaWheelSegment
  roll: number
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

function buildWedgePath(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle)
  const end = polarToCartesian(cx, cy, r, startAngle)
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1'
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`
}

function pickMegaWheelSegment(roll: number): MegaWheelSegment {
  const safeRoll = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0
  const target = safeRoll * MEGA_WHEEL_TOTAL_WEIGHT
  let cursor = 0
  for (let i = 0; i < MEGA_WHEEL_SEGMENTS.length; i += 1) {
    cursor += MEGA_WHEEL_SEGMENTS[i].weight
    if (target < cursor) return MEGA_WHEEL_SEGMENTS[i]
  }
  return MEGA_WHEEL_SEGMENTS[MEGA_WHEEL_SEGMENTS.length - 1]
}

function mapGcToStoreWedgeIndex(gc: number): number {
  let bestIdx = 0
  let bestDiff = Number.POSITIVE_INFINITY
  for (let i = 0; i < DAILY_WHEEL_WEDGES.length; i += 1) {
    const diff = Math.abs(DAILY_WHEEL_WEDGES[i].gc - gc)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIdx = i
    }
  }
  return bestIdx
}

function findSegmentIndexForGc(gc: number): number {
  const exact = MEGA_WHEEL_SEGMENTS.findIndex((s) => s.gc === gc)
  if (exact >= 0) return exact
  let bestIdx = 0
  let bestDiff = Number.POSITIVE_INFINITY
  for (let i = 0; i < MEGA_WHEEL_SEGMENTS.length; i += 1) {
    const diff = Math.abs(MEGA_WHEEL_SEGMENTS[i].gc - gc)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIdx = i
    }
  }
  return bestIdx
}

function formatHoursMinutes(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
}

export function DailyVaultModal() {
  const modalOpen = useDailyVaultStore((s) => s.modalOpen)
  const closeModal = useDailyVaultStore((s) => s.closeModal)
  const streakDay = useDailyVaultStore((s) => s.streakDay)
  const lastClaimDate = useDailyVaultStore((s) => s.lastClaimDate)
  const totalDaysClaimed = useDailyVaultStore((s) => s.totalDaysClaimed)
  const lastWheelDate = useDailyVaultStore((s) => s.lastWheelDate)
  const lastWheelResult = useDailyVaultStore((s) => s.lastWheelResult)
  const wheelSpinCount = useDailyVaultStore((s) => s.wheelSpinCount)
  const claimDailyCalendar = useDailyVaultStore((s) => s.claimDailyCalendar)

  const reducedMotion = useWalletStore((s) => s.reducedMotion)
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const balance = useWalletStore((s) => s.balance)

  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const lastDailyReloadAt = useProgressionStore((s) => s.lastDailyReloadAt)
  const dailyReloadCount = useProgressionStore((s) => s.dailyReloadCount)
  const vaultBalanceGc = useProgressionStore((s) => s.vaultBalanceGc)
  const claimDailyReload = useProgressionStore((s) => s.claimDailyReload)
  const depositToVault = useProgressionStore((s) => s.depositToVault)
  const withdrawFromVault = useProgressionStore((s) => s.withdrawFromVault)

  const [tab, setTab] = useState<VaultTab>('calendar')
  const [selectedDay, setSelectedDay] = useState<number>(1)
  const [calendarBanner, setCalendarBanner] = useState<DailyCalendarClaimResult | null>(null)
  const [megaOutcome, setMegaOutcome] = useState<MegaSpinOutcome | null>(null)
  const [reloadBanner, setReloadBanner] = useState<string | null>(null)
  const [wheelRotation, setWheelRotation] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const [pointerKick, setPointerKick] = useState(false)
  const [celebrationBurstKey, setCelebrationBurstKey] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const rafRef = useRef<number | null>(null)
  const pointerKickTimerRef = useRef<number | null>(null)
  const rotationRef = useRef(0)

  const calendarReady = canClaimDailyCalendar({ lastClaimDate })
  const wheelReady = canSpinDailyWheel({ lastWheelDate })
  const nextClaimDay = getNextClaimableDay({ lastClaimDate, streakDay })
  const nextClaimReward = DAILY_CALENDAR_REWARDS[nextClaimDay - 1] ?? DAILY_CALENDAR_REWARDS[0]
  const nextClaimRamp = STREAK_MULTIPLIER_RAMP[nextClaimDay - 1] ?? STREAK_MULTIPLIER_RAMP[0]

  const vipTier = useMemo(
    () => getVipTierForWagered(totalWagered, bonusVipXp),
    [totalWagered, bonusVipXp],
  )
  const reloadReady = isDailyReloadReady(lastDailyReloadAt, nowMs)
  const reloadRemainingMs = getDailyReloadRemainingMs(lastDailyReloadAt, nowMs)

  const cancelWheelRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (pointerKickTimerRef.current !== null) {
      window.clearTimeout(pointerKickTimerRef.current)
      pointerKickTimerRef.current = null
    }
  }

  useEffect(() => {
    if (!modalOpen) return undefined
    setNowMs(Date.now())
    setCalendarBanner(null)
    setMegaOutcome(null)
    setReloadBanner(null)
    setSpinning(false)
    setPointerKick(false)
    setSelectedDay(calendarReady ? nextClaimDay : streakDay)
    cancelWheelRaf()

    if (!calendarReady && wheelReady) {
      setTab('wheel')
    } else {
      setTab('calendar')
    }

    if (!wheelReady && lastWheelResult) {
      const segIdx = findSegmentIndexForGc(lastWheelResult.rewardGc)
      const targetCenter = segIdx * SEGMENT_ANGLE + SEGMENT_ANGLE / 2
      const restAngle = (360 - targetCenter + 360) % 360
      rotationRef.current = restAngle
      setWheelRotation(restAngle)
    }

    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeModal()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    const tickInterval = window.setInterval(() => setNowMs(Date.now()), 1000)

    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKeyDown)
      window.clearInterval(tickInterval)
      cancelWheelRaf()
    }
  }, [modalOpen, calendarReady, wheelReady, lastWheelResult, nextClaimDay, streakDay, closeModal])

  const wheelPaths = useMemo(
    () =>
      MEGA_WHEEL_SEGMENTS.map((segment, idx) => {
        const start = idx * SEGMENT_ANGLE
        const end = start + SEGMENT_ANGLE
        const mid = start + SEGMENT_ANGLE / 2
        const labelPos = polarToCartesian(160, 160, 108, mid)
        const pegPos = polarToCartesian(160, 160, 146, start)
        const bulbPos = polarToCartesian(160, 160, 153, mid)
        return {
          segment,
          path: buildWedgePath(160, 160, 144, start, end),
          labelPos,
          pegPos,
          bulbPos,
          midAngle: mid,
        }
      }),
    [],
  )

  const selectedReward =
    DAILY_CALENDAR_REWARDS[Math.max(0, Math.min(6, selectedDay - 1))] ?? DAILY_CALENDAR_REWARDS[0]
  const selectedRamp =
    STREAK_MULTIPLIER_RAMP[Math.max(0, Math.min(6, selectedDay - 1))] ?? STREAK_MULTIPLIER_RAMP[0]

  const handleClaimCalendar = () => {
    if (!calendarReady) return
    const result = claimDailyCalendar()
    if (!result.ok) {
      playSound('click')
      return
    }
    playSound(result.day === 7 ? 'bigwin' : 'win')
    triggerHaptic(result.day === 7 ? 'bigWin' : 'win')
    setCalendarBanner(result)
    setSelectedDay(result.day)
    setCelebrationBurstKey((k) => k + 1)
  }

  const finalizeMegaWheelWin = (segment: MegaWheelSegment, roll: number) => {
    const todayKey = getCalendarDayKey()
    const credited = walletStore.getState().claimPracticeCredits(segment.gc)
    if (credited && segment.xp > 0) {
      walletStore.getState().addXp(segment.xp)
      progressionStore.setState((prev) => ({
        bonusVipXp: prev.bonusVipXp + segment.xp,
      }))
    }

    const mappedIdx = mapGcToStoreWedgeIndex(segment.gc)
    const storeWedge = DAILY_WHEEL_WEDGES[mappedIdx] ?? DAILY_WHEEL_WEDGES[0]
    dailyVaultStore.setState((prev) => ({
      lastWheelDate: todayKey,
      wheelSpinCount: prev.wheelSpinCount + 1,
      lastWheelResult: {
        wedgeIndex: mappedIdx,
        wedge: storeWedge,
        rewardGc: segment.gc,
        xp: segment.xp,
        roll,
        claimedAt: Date.now(),
        dayKey: todayKey,
      },
    }))

    setSpinning(false)
    setPointerKick(false)
    setMegaOutcome({ segment, roll })
    setCelebrationBurstKey((k) => k + 1)
    playSound(segment.gc >= 7_500 ? 'bigwin' : 'wheelLand')
    if (segment.gc < 7_500) playSound('win')
    triggerHaptic(segment.gc >= 7_500 ? 'bigWin' : 'win')
  }

  const handleSpinMegaWheel = () => {
    if (!wheelReady || spinning) return
    const todayKey = getCalendarDayKey()
    const roll = nextFloat(`daily-mega-wheel:${todayKey}:${wheelSpinCount + 1}`)
    const wonSegment = pickMegaWheelSegment(roll)

    playSound('spin')
    triggerHaptic('spinKick')
    setMegaOutcome(null)
    setSpinning(true)

    const targetCenter = wonSegment.index * SEGMENT_ANGLE + SEGMENT_ANGLE / 2
    const desiredMod = (360 - targetCenter + 360) % 360
    const startAngle = rotationRef.current
    const currentMod = ((startAngle % 360) + 360) % 360
    const deltaMod = (desiredMod - currentMod + 360) % 360
    const extraTurns = reducedMotion ? 0 : 6 * 360
    const totalDelta = extraTurns + deltaMod
    const targetAngle = startAngle + totalDelta

    if (reducedMotion) {
      rotationRef.current = targetAngle
      setWheelRotation(targetAngle)
      finalizeMegaWheelWin(wonSegment, roll)
      return
    }

    cancelWheelRaf()
    const durationMs = 4350
    const startTs = performance.now()
    let lastPegIndex = Math.floor(startAngle / SEGMENT_ANGLE)
    let tickStep = 0

    const stepFrame = (now: number) => {
      const elapsed = now - startTs
      const t = Math.min(1, Math.max(0, elapsed / durationMs))
      // Smooth quartic-ish ease-out deceleration for crisp peg clicks near the end
      const eased = 1 - Math.pow(1 - t, 3.6)
      const currentAngle = startAngle + totalDelta * eased

      rotationRef.current = currentAngle
      setWheelRotation(currentAngle)

      const pegIndex = Math.floor(currentAngle / SEGMENT_ANGLE)
      if (pegIndex > lastPegIndex) {
        lastPegIndex = pegIndex
        tickStep += 1
        playSound('tick', { step: tickStep % 10, volumeScale: 0.72 })
        if (t > 0.55) {
          triggerHaptic('tap')
        }
        setPointerKick(true)
        if (pointerKickTimerRef.current !== null) {
          window.clearTimeout(pointerKickTimerRef.current)
        }
        pointerKickTimerRef.current = window.setTimeout(() => {
          pointerKickTimerRef.current = null
          setPointerKick(false)
        }, 65)
      }

      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(stepFrame)
      } else {
        rafRef.current = null
        rotationRef.current = targetAngle
        setWheelRotation(targetAngle)
        finalizeMegaWheelWin(wonSegment, roll)
      }
    }

    rafRef.current = window.requestAnimationFrame(stepFrame)
  }

  const handleClaimDailyReload = () => {
    const res = claimDailyReload(Date.now())
    if (!res.ok) {
      playSound('click')
      setReloadBanner(res.reason ?? 'Daily Virtual Reload is cooling down.')
      return
    }
    playSound('win')
    triggerHaptic('win')
    setReloadBanner(`Claimed +${formatCredits(res.amountGc)} (${vipTier.name} Daily Virtual Reload)!`)
    setNowMs(Date.now())
  }

  const handleVaultQuickDeposit = () => {
    const amount = Math.min(balance, Math.max(100, Math.floor(balance * 0.25)))
    if (amount <= 0) {
      playSound('click')
      return
    }
    const res = depositToVault(amount)
    if (res.ok) {
      playSound('chip')
      triggerHaptic('tap')
      setReloadBanner(`Secured +${formatCredits(res.amountGc)} into your VIP Vault Chest.`)
    }
  }

  const handleVaultQuickWithdraw = () => {
    if (vaultBalanceGc <= 0) {
      playSound('click')
      return
    }
    const res = withdrawFromVault(vaultBalanceGc)
    if (res.ok) {
      playSound('cashout')
      triggerHaptic('cashout')
      setReloadBanner(`Released +${formatCredits(res.amountGc)} from your VIP Vault Chest.`)
    }
  }

  const completedCycleDays = calendarReady ? Math.max(0, nextClaimDay - 1) : streakDay

  return (
    <AnimatePresence>
      {modalOpen && (
        <motion.div
          key="daily-vault-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Daily Vault"
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.05 : 0.16 }}
          onClick={(event) => {
            if (event.target === event.currentTarget && !spinning) closeModal()
          }}
          className="fixed inset-0 z-[72] flex items-center justify-center bg-black/80 p-2.5 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            key="daily-vault-card"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: reducedMotion ? 0.05 : 0.2 }}
            className="relative max-h-[92dvh] w-full max-w-lg overflow-x-hidden overflow-y-auto rounded-3xl border border-amber-400/45 bg-[radial-gradient(ellipse_at_top,rgba(245,196,81,0.18),transparent_55%),var(--bg-panel)] shadow-[0_28px_72px_rgba(0,0,0,0.78)]"
          >
            {/* Header */}
            <div className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-white/10 bg-[var(--bg-panel)]/95 px-3.5 py-3 backdrop-blur-md sm:px-5 sm:py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-400/45 bg-amber-400/15 text-amber-300 shadow-[0_0_16px_rgba(245,196,81,0.24)]">
                  <Gift className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-black tracking-tight text-white">
                    Daily Vault &amp; Mega Wheel
                  </h2>
                  <p className="truncate text-[11px] font-semibold text-[var(--text-muted)]">
                    Virtual GC · 7-Day Escalating Streak &amp; 12-Segment Spin
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={spinning}
                onClick={() => {
                  playSound('click')
                  closeModal()
                }}
                aria-label="Close Daily Vault"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-white disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 3-Tab Switcher: 7-Day Streak | Mega Wheel | Reload & Vault */}
            <div className="px-3.5 pt-3 sm:px-5 sm:pt-3.5">
              <div
                role="tablist"
                aria-label="Daily Vault sections"
                className="grid grid-cols-3 gap-1 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'calendar'}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setTab('calendar')
                  }}
                  className={`relative flex min-w-0 items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-black transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                    tab === 'calendar'
                      ? 'bg-gradient-to-r from-amber-400/22 to-emerald-400/18 text-white ring-1 ring-amber-400/55'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="truncate">7-Day Streak</span>
                  {calendarReady && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701]" />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'wheel'}
                  onClick={() => {
                    playSound('click')
                    setTab('wheel')
                  }}
                  className={`relative flex min-w-0 items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-black transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                    tab === 'wheel'
                      ? 'bg-gradient-to-r from-fuchsia-500/26 via-violet-500/22 to-amber-400/22 text-white ring-1 ring-fuchsia-400/60'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" />
                  <span className="truncate">Mega Wheel</span>
                  {wheelReady && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300 shadow-[0_0_8px_#f5c451]" />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'reload'}
                  disabled={spinning}
                  onClick={() => {
                    playSound('click')
                    setTab('reload')
                  }}
                  className={`relative flex min-w-0 items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-black transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                    tab === 'reload'
                      ? 'bg-gradient-to-r from-sky-500/24 to-emerald-400/18 text-white ring-1 ring-sky-400/55'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <Vault className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                  <span className="truncate">Reload &amp; Vault</span>
                  {reloadReady && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />
                  )}
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="relative p-3.5 sm:p-5">
              {/* Deterministic Confetti Burst Overlay on Claim / Mega Spin Win */}
              <AnimatePresence>
                {celebrationBurstKey > 0 && !reducedMotion && (
                  <div
                    key={`confetti-${celebrationBurstKey}`}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-28 z-30 h-0 w-0"
                  >
                    {CONFETTI_PARTICLES.map((p) => (
                      <motion.span
                        key={p.id}
                        initial={{ x: 0, y: 0, scale: 0.4, opacity: 1, rotate: 0 }}
                        animate={{
                          x: p.dx,
                          y: p.dy,
                          scale: [0.6, 1.15, 0.8],
                          opacity: [1, 1, 0],
                          rotate: p.rot,
                        }}
                        transition={{ duration: 0.95, delay: p.delay, ease: 'easeOut' }}
                        style={{ backgroundColor: p.color }}
                        className="absolute h-2.5 w-2 rounded-[2px] shadow-[0_0_8px_rgba(255,255,255,0.45)]"
                      />
                    ))}
                  </div>
                )}
              </AnimatePresence>

              {/* TAB 1: INTERACTIVE 7-DAY ESCALATING STREAK TRACK */}
              {tab === 'calendar' && (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-secondary)]">
                      <Flame className="h-3.5 w-3.5 text-amber-400" />
                      <span>
                        Streak:{' '}
                        <strong className="font-mono text-amber-300 tabular-nums">
                          {totalDaysClaimed} day{totalDaysClaimed === 1 ? '' : 's'}
                        </strong>
                      </span>
                    </span>
                    <span className="rounded-full border border-amber-400/35 bg-amber-400/12 px-2.5 py-0.5 text-[10px] font-black text-amber-200 tabular-nums">
                      Ramp: 1.0× → 5.0× · UTC Reset
                    </span>
                  </div>

                  {/* Interactive Escalating Multiplier Ramp Track */}
                  <div className="rounded-2xl border border-white/10 bg-[var(--bg-canvas)]/90 p-2.5">
                    <div className="mb-2 flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider">
                      <span className="text-[var(--text-muted)]">
                        Escalation Progress ({completedCycleDays}/7)
                      </span>
                      <span className="text-[#00e701] tabular-nums">
                        Current Boost: {nextClaimRamp.mult}
                      </span>
                    </div>

                    <div className="relative flex items-center justify-between gap-1 px-0.5">
                      <div
                        aria-hidden="true"
                        className="absolute inset-x-3 top-3.5 h-1 rounded-full bg-white/10"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute left-3 top-3.5 h-1 rounded-full bg-gradient-to-r from-[#00e701] via-amber-400 to-fuchsia-400 transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.round((completedCycleDays / 7) * 92))}%`,
                        }}
                      />

                      {STREAK_MULTIPLIER_RAMP.map((step) => {
                        const isClaimed = calendarReady
                          ? step.day < nextClaimDay
                          : step.day <= streakDay
                        const isReady = calendarReady && step.day === nextClaimDay
                        const isSelected = selectedDay === step.day

                        return (
                          <button
                            key={`ramp-${step.day}`}
                            type="button"
                            onClick={() => {
                              playSound('click')
                              setSelectedDay(step.day)
                            }}
                            className="relative z-10 flex flex-col items-center gap-1 focus:outline-none"
                          >
                            <span
                              className={`grid h-7 w-7 place-items-center rounded-full border text-[10px] font-black transition tabular-nums ${
                                isReady
                                  ? 'border-[#00e701] bg-[#00e701] text-[#04180b] shadow-[0_0_14px_rgba(0,231,1,0.55)]'
                                  : isClaimed
                                    ? 'border-emerald-400 bg-emerald-500/30 text-emerald-200'
                                    : step.day === 7
                                      ? 'border-amber-400/80 bg-amber-400/20 text-amber-200'
                                      : 'border-white/20 bg-[#0b1623] text-slate-300'
                              } ${isSelected ? 'ring-2 ring-white/75 ring-offset-1 ring-offset-[#07111a]' : ''}`}
                            >
                              {isClaimed ? <Check className="h-3.5 w-3.5 stroke-[3]" /> : step.day}
                            </span>
                            <span
                              className={`text-[9px] font-black tabular-nums ${
                                isReady
                                  ? 'text-[#00e701]'
                                  : step.day === 7
                                    ? 'text-amber-300'
                                    : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {step.mult}
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    {/* Selected Day Inspector */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0a1622]/90 px-2.5 py-1.5 text-[11px] tabular-nums">
                      <span className="font-black text-white">
                        Day {selectedReward.day} ·{' '}
                        <span className="text-amber-300">{selectedRamp.mult} {selectedRamp.tier}</span>
                      </span>
                      <span className="font-mono font-black text-[#00e701]">
                        +{selectedReward.gc.toLocaleString('en-US')} GC{' '}
                        <span className="text-sky-300">+{selectedReward.xp} XP</span>
                      </span>
                    </div>
                  </div>

                  {/* 7-Day Reward Grid */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {DAILY_CALENDAR_REWARDS.map((reward) => {
                      const ramp = STREAK_MULTIPLIER_RAMP[reward.day - 1]
                      const isDay7 = reward.day === 7
                      const isClaimedInCycle = calendarReady
                        ? reward.day < nextClaimDay
                        : reward.day <= streakDay
                      const isTodayTarget = calendarReady && reward.day === nextClaimDay
                      const isSelected = selectedDay === reward.day

                      return (
                        <button
                          key={reward.day}
                          type="button"
                          onClick={() => {
                            playSound('click')
                            setSelectedDay(reward.day)
                          }}
                          className={`relative flex flex-col justify-between rounded-2xl border p-2.5 text-left transition ${
                            isDay7 ? 'col-span-2' : ''
                          } ${
                            isTodayTarget
                              ? 'border-[#00e701]/80 bg-[radial-gradient(circle_at_top,rgba(0,231,1,0.2),transparent_70%),var(--bg-canvas)] shadow-[0_0_20px_rgba(0,231,1,0.2)]'
                              : isClaimedInCycle
                                ? 'border-emerald-400/40 bg-emerald-500/12'
                                : isDay7
                                  ? 'border-amber-400/50 bg-[linear-gradient(135deg,rgba(245,196,81,0.16),rgba(15,23,42,0.85))]'
                                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/85 hover:border-white/25'
                          } ${isSelected ? 'ring-1 ring-white/50' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-[10px] font-black uppercase tracking-wider ${
                                isTodayTarget
                                  ? 'text-[#00e701]'
                                  : isDay7
                                    ? 'text-amber-300'
                                    : 'text-[var(--text-muted)]'
                              }`}
                            >
                              Day {reward.day} · {ramp?.mult}
                            </span>
                            {isClaimedInCycle ? (
                              <span className="grid h-4 w-4 place-items-center rounded-full bg-emerald-500/25 text-emerald-300">
                                <Check className="h-2.5 w-2.5 stroke-[3]" />
                              </span>
                            ) : isTodayTarget ? (
                              <span className="rounded-full bg-[#00e701] px-1.5 py-0.5 text-[8.5px] font-black uppercase text-[#04180b]">
                                Ready
                              </span>
                            ) : isDay7 ? (
                              <Crown className="h-3.5 w-3.5 text-amber-300" />
                            ) : null}
                          </div>

                          <div className="mt-2">
                            <p
                              className={`font-mono font-black tabular-nums ${
                                isDay7 ? 'text-base text-amber-200' : 'text-sm text-white'
                              }`}
                            >
                              +{reward.gc.toLocaleString('en-US')} GC
                            </p>
                            <p className="mt-0.5 font-mono text-[10px] font-bold text-sky-300 tabular-nums">
                              +{reward.xp.toLocaleString('en-US')} VIP XP
                            </p>
                          </div>

                          {reward.badge && (
                            <div className="mt-2 inline-flex max-w-full items-center gap-1 rounded-md border border-amber-400/40 bg-amber-400/12 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-200">
                              <Ticket className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{reward.badge}</span>
                            </div>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  {/* Celebration Banner */}
                  {calendarBanner && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      role="status"
                      className="rounded-2xl border border-[#00e701]/55 bg-[#00e701]/14 px-3.5 py-2.5 text-xs text-emerald-100"
                    >
                      <p className="font-black text-[#00e701]">
                        Day {calendarBanner.day} Vault Claimed! +{formatCredits(calendarBanner.rewardGc)} &amp; +{calendarBanner.xp} VIP XP
                      </p>
                      {calendarBanner.badge && (
                        <p className="mt-0.5 text-[11px] font-bold text-amber-200">
                          Unlocked badge: {calendarBanner.badge}
                        </p>
                      )}
                    </motion.div>
                  )}

                  {/* Primary Claim CTA */}
                  {calendarReady ? (
                    <button
                      type="button"
                      data-testid="daily-calendar-claim-btn"
                      onClick={handleClaimCalendar}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#00e701] to-emerald-400 px-4 py-3 text-sm font-black text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.34)] transition hover:brightness-110 active:scale-[0.98]"
                    >
                      <Gift className="h-4 w-4" />
                      Claim Day {nextClaimReward.day} ({nextClaimRamp.mult} · +{nextClaimReward.gc.toLocaleString('en-US')} GC)
                    </button>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl border border-emerald-400/35 bg-emerald-500/12 px-4 py-2.5 text-xs font-black text-emerald-200">
                        <Check className="h-4 w-4" />
                        Claimed Today · Return Tomorrow (UTC)
                      </div>
                      {wheelReady && (
                        <button
                          type="button"
                          onClick={() => {
                            playSound('click')
                            setTab('wheel')
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-amber-400 to-fuchsia-400 px-4 py-2.5 text-xs font-black text-slate-950 transition hover:brightness-110"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Open Mega Wheel →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: SVG 12-SEGMENT NEON MEGA SPIN WHEEL */}
              {tab === 'wheel' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[var(--text-secondary)]">
                      12-Segment Neon Mega Wheel · 500–25,000 GC
                    </span>
                    <span className="rounded-full border border-amber-400/45 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black text-amber-200 shadow-[0_0_12px_rgba(245,196,81,0.2)]">
                      TOP PRIZE: 25,000 GC
                    </span>
                  </div>

                  {/* Animated 12-Segment SVG Neon Wheel */}
                  <div className="relative mx-auto flex w-full max-w-[292px] items-center justify-center py-1">
                    {/* Ambient Neon Halo */}
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-3 rounded-full blur-2xl transition-opacity duration-500 ${
                        spinning
                          ? 'bg-gradient-to-tr from-fuchsia-500/35 via-amber-400/35 to-cyan-400/35 opacity-100'
                          : megaOutcome
                            ? 'bg-gradient-to-tr from-emerald-400/35 via-amber-400/40 to-fuchsia-500/30 opacity-100'
                            : 'bg-amber-400/15 opacity-75'
                      }`}
                    />

                    {/* Reactive Top Pointer Needle */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-1.5 left-1/2 z-20 -translate-x-1/2 transition-transform duration-75"
                      style={{
                        transform: `translateX(-50%) rotate(${pointerKick ? '-16deg' : '0deg'})`,
                        transformOrigin: '50% 4px',
                      }}
                    >
                      <div className="h-0 w-0 border-x-[12px] border-t-[22px] border-x-transparent border-t-[#f5c451] drop-shadow-[0_4px_10px_rgba(245,196,81,0.85)]" />
                    </div>

                    <div
                      className={`relative aspect-square w-full overflow-hidden rounded-full border-4 bg-[#070d18] transition-shadow duration-300 ${
                        megaOutcome
                          ? 'border-[#00e701] shadow-[0_0_40px_rgba(0,231,1,0.42)]'
                          : 'border-amber-400/75 shadow-[0_0_36px_rgba(245,196,81,0.28)]'
                      }`}
                    >
                      <svg
                        viewBox="0 0 320 320"
                        className="h-full w-full"
                        aria-label="12-Segment Neon Mega Spin Wheel with Virtual GC prizes from 500 GC to 25,000 GC"
                      >
                        <defs>
                          <radialGradient id="megaHubGrad" cx="50%" cy="40%" r="60%">
                            <stop offset="0%" stopColor="#1e293b" />
                            <stop offset="100%" stopColor="#050a14" />
                          </radialGradient>
                          <linearGradient id="megaJackpotGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#fde047" />
                            <stop offset="55%" stopColor="#f59e0b" />
                            <stop offset="100%" stopColor="#d97706" />
                          </linearGradient>
                        </defs>

                        {/* Outer Neon Rim Track */}
                        <circle
                          cx="160"
                          cy="160"
                          r="156"
                          fill="#091322"
                          stroke="#f5c451"
                          strokeOpacity="0.45"
                          strokeWidth="2"
                        />

                        {/* Rotating 12-Segment Rotor */}
                        <g transform={`rotate(${wheelRotation} 160 160)`}>
                          {wheelPaths.map(({ segment, path, labelPos, pegPos, bulbPos, midAngle }, idx) => (
                            <g key={segment.id}>
                              <path
                                d={path}
                                fill={segment.isJackpot ? 'url(#megaJackpotGrad)' : segment.fill}
                                stroke={segment.neon}
                                strokeOpacity={segment.isJackpot ? '0.95' : '0.45'}
                                strokeWidth={segment.isJackpot ? '2' : '1.25'}
                              />

                              {/* Outer LED Rim Bulb */}
                              <circle
                                cx={bulbPos.x}
                                cy={bulbPos.y}
                                r={segment.isJackpot ? '3.5' : '2.6'}
                                fill={
                                  idx % 3 === 0
                                    ? '#f5c451'
                                    : idx % 3 === 1
                                      ? '#38bdf8'
                                      : '#00e701'
                                }
                                opacity={spinning ? (idx % 2 === 0 ? 1 : 0.65) : 0.9}
                              />

                              {/* Segment Prize Label */}
                              <text
                                x={labelPos.x}
                                y={labelPos.y}
                                fill={segment.isJackpot ? '#090d16' : '#f8fafc'}
                                fontSize={segment.isJackpot ? '12.5' : segment.isHigh ? '11.5' : '10.5'}
                                fontWeight="900"
                                textAnchor="middle"
                                dominantBaseline="middle"
                                transform={`rotate(${midAngle}, ${labelPos.x}, ${labelPos.y})`}
                              >
                                {segment.shortLabel}
                              </text>

                              {/* Metallic Boundary Peg */}
                              <circle
                                cx={pegPos.x}
                                cy={pegPos.y}
                                r="2.8"
                                fill="#fef08a"
                                stroke="#0b1120"
                                strokeWidth="1"
                              />
                            </g>
                          ))}

                          {/* Inner Neon Ring */}
                          <circle
                            cx="160"
                            cy="160"
                            r="36"
                            fill="none"
                            stroke="#38bdf8"
                            strokeOpacity="0.4"
                            strokeWidth="1.5"
                          />
                        </g>

                        {/* Center Hub */}
                        <circle
                          cx="160"
                          cy="160"
                          r="31"
                          fill="url(#megaHubGrad)"
                          stroke="#f5c451"
                          strokeWidth="3.5"
                        />
                        <text
                          x="160"
                          y="156"
                          fill="#f5c451"
                          fontSize="10.5"
                          fontWeight="900"
                          letterSpacing="1"
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
                          MEGA
                        </text>
                        <text
                          x="160"
                          y="169"
                          fill="#38bdf8"
                          fontSize="7.5"
                          fontWeight="800"
                          letterSpacing="0.8"
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
                          12-SEG
                        </text>
                      </svg>
                    </div>
                  </div>

                  {/* Wheel Win / Today's Result Banner */}
                  {(megaOutcome || (!wheelReady && !spinning && lastWheelResult)) && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      role="status"
                      className={`rounded-2xl border px-3.5 py-2.5 text-center text-xs ${
                        megaOutcome?.segment.isJackpot
                          ? 'border-[#ffce00] bg-gradient-to-r from-amber-500/25 via-yellow-400/20 to-amber-500/25 shadow-[0_0_24px_rgba(255,206,0,0.3)]'
                          : 'border-amber-400/50 bg-amber-400/12'
                      }`}
                    >
                      {megaOutcome ? (
                        <>
                          <p className="font-black text-amber-200">
                            {megaOutcome.segment.isJackpot ? '👑 JACKPOT HIT! ' : '🎉 '}
                            Landed on {megaOutcome.segment.label}!
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] font-bold text-[#00e701] tabular-nums">
                            +{formatCredits(megaOutcome.segment.gc)}
                            {megaOutcome.segment.xp > 0 ? ` + ${megaOutcome.segment.xp} VIP XP` : ''} credited to your Balance
                          </p>
                        </>
                      ) : lastWheelResult ? (
                        <>
                          <p className="font-black text-amber-200">
                            Today&apos;s Mega Wheel Prize: +{formatCredits(lastWheelResult.rewardGc)}
                            {lastWheelResult.xp > 0 ? ` + ${lastWheelResult.xp} VIP XP` : ''}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            Next free Daily Mega Spin unlocks at 00:00 UTC.
                          </p>
                        </>
                      ) : null}
                    </motion.div>
                  )}

                  {/* Primary Spin CTA */}
                  <button
                    type="button"
                    data-testid="daily-wheel-spin-btn"
                    disabled={!wheelReady || spinning}
                    onClick={handleSpinMegaWheel}
                    className={`flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-black uppercase tracking-wider transition active:scale-[0.98] ${
                      wheelReady && !spinning
                        ? 'bg-gradient-to-r from-amber-400 via-yellow-300 to-fuchsia-400 text-slate-950 shadow-[0_0_28px_rgba(245,196,81,0.42)] hover:brightness-110'
                        : 'cursor-not-allowed border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    <Sparkles className="h-4 w-4" />
                    {spinning
                      ? 'Spinning Mega Wheel…'
                      : wheelReady
                        ? 'SPIN MEGA WHEEL'
                        : 'Spun Today · Return Tomorrow'}
                  </button>
                </div>
              )}

              {/* TAB 3: DAILY VIRTUAL RELOAD & VIP VAULT CHEST */}
              {tab === 'reload' && (
                <div className="space-y-3.5">
                  {/* Daily Virtual Reload Card */}
                  <div className="rounded-2xl border border-sky-400/40 bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.16),transparent_60%),var(--bg-canvas)] p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-sky-200">
                          <Zap className="h-3 w-3" />
                          {vipTier.name} Tier Reload
                        </span>
                        <h3 className="mt-1.5 text-sm font-black text-white">
                          Daily Virtual Reload
                        </h3>
                        <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                          VIP-scaled 24-hour virtual bankroll boost · Claimed {dailyReloadCount}×
                        </p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                          Next Payout
                        </p>
                        <p className="font-mono text-base font-black text-[#00e701]">
                          +{formatCompactGc(vipTier.dailyReloadGc)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3">
                      {reloadReady ? (
                        <button
                          type="button"
                          onClick={handleClaimDailyReload}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-400 to-emerald-400 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(56,189,248,0.3)] transition hover:brightness-110 active:scale-[0.98]"
                        >
                          <Zap className="h-4 w-4" />
                          Claim Daily Virtual Reload (+{formatCompactGc(vipTier.dailyReloadGc)})
                        </button>
                      ) : (
                        <div className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#07111a] px-3 py-2.5 text-xs font-bold text-[var(--text-secondary)] tabular-nums">
                          <Clock className="h-3.5 w-3.5 text-sky-300" />
                          Cooldown · Ready in {formatHoursMinutes(reloadRemainingMs)}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* VIP Vault Chest Card */}
                  <div className="rounded-2xl border border-amber-400/35 bg-[var(--bg-canvas)]/90 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="grid h-8 w-8 place-items-center rounded-xl border border-amber-400/40 bg-amber-400/12 text-amber-300">
                          <Lock className="h-4 w-4" />
                        </span>
                        <div>
                          <h3 className="text-sm font-black text-white">VIP Vault Chest</h3>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Lock Virtual GC aside without changing VIP volume
                          </p>
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                          Vaulted
                        </p>
                        <p className="font-mono text-sm font-black text-amber-200">
                          {formatCredits(vaultBalanceGc)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={balance < 100}
                        onClick={handleVaultQuickDeposit}
                        className="rounded-xl border border-amber-400/45 bg-amber-400/14 px-3 py-2 text-xs font-black text-amber-200 transition hover:bg-amber-400/24 disabled:opacity-40"
                      >
                        Lock 25% Balance
                      </button>
                      <button
                        type="button"
                        disabled={vaultBalanceGc <= 0}
                        onClick={handleVaultQuickWithdraw}
                        className="rounded-xl border border-emerald-400/45 bg-emerald-500/14 px-3 py-2 text-xs font-black text-emerald-200 transition hover:bg-emerald-500/24 disabled:opacity-40"
                      >
                        Release All Vault
                      </button>
                    </div>
                  </div>

                  {reloadBanner && (
                    <div
                      role="status"
                      className="rounded-2xl border border-emerald-400/45 bg-emerald-500/12 px-3.5 py-2 text-center text-xs font-bold text-emerald-200"
                    >
                      {reloadBanner}
                    </div>
                  )}
                </div>
              )}

              <p className="mt-4 text-center text-[10px] font-medium text-[var(--text-muted)]">
                Virtual GC only · Provably fair deterministic rolls.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default DailyVaultModal
