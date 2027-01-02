import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  CalendarDays,
  Check,
  Crown,
  Gift,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react'
import { playSound } from '../core/audio'
import {
  DAILY_CALENDAR_REWARDS,
  DAILY_WHEEL_WEDGES,
  canClaimDailyCalendar,
  canSpinDailyWheel,
  getNextClaimableDay,
  useDailyVaultStore,
  type DailyCalendarClaimResult,
  type DailyWheelSpinResult,
} from '../core/dailyVaultStore'
import { formatCredits } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import { useWalletStore } from '../core/walletStore'

type VaultTab = 'calendar' | 'wheel'

const WEDGE_COUNT = DAILY_WHEEL_WEDGES.length
const WEDGE_ANGLE = 360 / WEDGE_COUNT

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

function shortWedgeLabel(gc: number): string {
  if (gc >= 1000) {
    const k = gc / 1000
    return Number.isInteger(k) ? `${k}K` : `${k.toFixed(1)}K`
  }
  return `${gc}`
}

export function DailyVaultModal() {
  const modalOpen = useDailyVaultStore((s) => s.modalOpen)
  const closeModal = useDailyVaultStore((s) => s.closeModal)
  const streakDay = useDailyVaultStore((s) => s.streakDay)
  const lastClaimDate = useDailyVaultStore((s) => s.lastClaimDate)
  const totalDaysClaimed = useDailyVaultStore((s) => s.totalDaysClaimed)
  const lastWheelDate = useDailyVaultStore((s) => s.lastWheelDate)
  const lastWheelResult = useDailyVaultStore((s) => s.lastWheelResult)
  const claimDailyCalendar = useDailyVaultStore((s) => s.claimDailyCalendar)
  const spinDailyWheel = useDailyVaultStore((s) => s.spinDailyWheel)

  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const [tab, setTab] = useState<VaultTab>('calendar')
  const [calendarBanner, setCalendarBanner] = useState<DailyCalendarClaimResult | null>(null)
  const [wheelBanner, setWheelBanner] = useState<DailyWheelSpinResult | null>(null)
  const [wheelRotation, setWheelRotation] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const spinTimerRef = useRef<number | null>(null)

  const calendarReady = canClaimDailyCalendar({ lastClaimDate })
  const wheelReady = canSpinDailyWheel({ lastWheelDate })
  const nextClaimDay = getNextClaimableDay({ lastClaimDate, streakDay })
  const nextClaimReward = DAILY_CALENDAR_REWARDS[nextClaimDay - 1] ?? DAILY_CALENDAR_REWARDS[0]

  useEffect(() => {
    if (!modalOpen) return undefined
    setCalendarBanner(null)
    setWheelBanner(null)
    setSpinning(false)
    if (!calendarReady && wheelReady) {
      setTab('wheel')
    } else {
      setTab('calendar')
    }
    if (!wheelReady && lastWheelResult) {
      const targetCenter = lastWheelResult.wedgeIndex * WEDGE_ANGLE + WEDGE_ANGLE / 2
      setWheelRotation((360 - targetCenter) % 360)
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
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [modalOpen, calendarReady, wheelReady, lastWheelResult, closeModal])

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current)
      }
    }
  }, [])

  const wheelPaths = useMemo(
    () =>
      DAILY_WHEEL_WEDGES.map((wedge, idx) => {
        const start = idx * WEDGE_ANGLE
        const end = start + WEDGE_ANGLE
        const mid = start + WEDGE_ANGLE / 2
        const labelPos = polarToCartesian(150, 150, 98, mid)
        return {
          wedge,
          path: buildWedgePath(150, 150, 142, start, end),
          labelPos,
          midAngle: mid,
        }
      }),
    [],
  )

  const handleClaimCalendar = () => {
    if (!calendarReady) return
    const result = claimDailyCalendar()
    if (!result.ok) {
      playSound('click')
      return
    }
    playSound('win')
    triggerHaptic('win')
    setCalendarBanner(result)
  }

  const handleSpinWheel = () => {
    if (!wheelReady || spinning) return
    const result = spinDailyWheel()
    if (!result.ok || result.wedgeIndex < 0) {
      playSound('click')
      return
    }

    playSound('spin')
    triggerHaptic('spinKick')
    setWheelBanner(null)
    setSpinning(true)

    const targetCenter = result.wedgeIndex * WEDGE_ANGLE + WEDGE_ANGLE / 2
    const desiredMod = (360 - targetCenter + 360) % 360
    const currentMod = ((wheelRotation % 360) + 360) % 360
    const delta = (desiredMod - currentMod + 360) % 360
    const extraTurns = reducedMotion ? 0 : 5 * 360
    const nextAngle = wheelRotation + extraTurns + delta

    setWheelRotation(nextAngle)

    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current)
    }

    const settleMs = reducedMotion ? 80 : 4250
    spinTimerRef.current = window.setTimeout(() => {
      spinTimerRef.current = null
      setSpinning(false)
      setWheelBanner(result)
      playSound(result.rewardGc >= 10_000 ? 'bigwin' : 'win')
      triggerHaptic('bigWin')
    }, settleMs)
  }

  return (
    <AnimatePresence>
      {modalOpen && (
        <motion.div
          key="daily-vault-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Daily Practice Vault"
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.05 : 0.16 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal()
          }}
          className="fixed inset-0 z-[72] flex items-center justify-center bg-black/78 p-3 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            key="daily-vault-card"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: reducedMotion ? 0.05 : 0.2 }}
            className="relative max-h-[90dvh] w-full max-w-lg overflow-x-hidden overflow-y-auto rounded-3xl border border-amber-400/40 bg-[radial-gradient(ellipse_at_top,rgba(245,196,81,0.16),transparent_55%),var(--bg-panel)] shadow-[0_28px_72px_rgba(0,0,0,0.72)]"
          >
            {/* Header */}
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/10 bg-[var(--bg-panel)]/95 px-4 py-3.5 backdrop-blur-md sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-400/45 bg-amber-400/15 text-amber-300 shadow-[0_0_16px_rgba(245,196,81,0.22)]">
                  <Gift className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-black tracking-tight text-white">
                    Daily Practice Vault
                  </h2>
                  <p className="truncate text-[11px] font-semibold text-[var(--text-muted)]">
                    Virtual Practice GC &amp; VIP XP · Free daily rewards
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  closeModal()
                }}
                aria-label="Close Daily Practice Vault"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tab Switcher */}
            <div className="px-4 pt-3.5 sm:px-5">
              <div
                role="tablist"
                aria-label="Daily Vault sections"
                className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'calendar'}
                  onClick={() => {
                    playSound('click')
                    setTab('calendar')
                  }}
                  className={`relative flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${
                    tab === 'calendar'
                      ? 'bg-gradient-to-r from-amber-400/20 to-emerald-400/15 text-white ring-1 ring-amber-400/50'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <CalendarDays className="h-3.5 w-3.5 text-amber-300" />
                  <span>7-Day Streak</span>
                  {calendarReady && (
                    <span className="h-2 w-2 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701]" />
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
                  className={`relative flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${
                    tab === 'wheel'
                      ? 'bg-gradient-to-r from-violet-500/22 to-amber-400/18 text-white ring-1 ring-violet-400/50'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                  <span>Lucky Wheel</span>
                  {wheelReady && (
                    <span className="h-2 w-2 rounded-full bg-amber-300 shadow-[0_0_8px_#f5c451]" />
                  )}
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5">
              {tab === 'calendar' ? (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[var(--text-secondary)]">
                      Check-in Streak:{' '}
                      <strong className="font-mono text-amber-300 tabular-nums">
                        {totalDaysClaimed} day{totalDaysClaimed === 1 ? '' : 's'} claimed
                      </strong>
                    </span>
                    <span className="rounded-full border border-white/10 bg-[var(--bg-canvas)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                      UTC Daily Reset
                    </span>
                  </div>

                  {/* 7-Day Reward Grid */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {DAILY_CALENDAR_REWARDS.map((reward) => {
                      const isDay7 = reward.day === 7
                      const isClaimedInCycle = calendarReady
                        ? reward.day < nextClaimDay
                        : reward.day <= streakDay
                      const isTodayTarget = calendarReady && reward.day === nextClaimDay

                      return (
                        <div
                          key={reward.day}
                          className={`relative flex flex-col justify-between rounded-2xl border p-2.5 transition ${
                            isDay7 ? 'col-span-2' : ''
                          } ${
                            isTodayTarget
                              ? 'border-[#00e701]/75 bg-[radial-gradient(circle_at_top,rgba(0,231,1,0.18),transparent_70%),var(--bg-canvas)] shadow-[0_0_20px_rgba(0,231,1,0.18)]'
                              : isClaimedInCycle
                                ? 'border-emerald-400/35 bg-emerald-500/10'
                                : isDay7
                                  ? 'border-amber-400/45 bg-[linear-gradient(135deg,rgba(245,196,81,0.14),rgba(15,23,42,0.8))]'
                                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/85'
                          }`}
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
                              Day {reward.day}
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
                        </div>
                      )
                    })}
                  </div>

                  {/* Celebration Banner */}
                  {calendarBanner && (
                    <div
                      role="status"
                      className="rounded-2xl border border-[#00e701]/50 bg-[#00e701]/12 px-3.5 py-2.5 text-xs text-emerald-100"
                    >
                      <p className="font-black text-[#00e701]">
                        Day {calendarBanner.day} Vault Claimed! +{formatCredits(calendarBanner.rewardGc)} &amp; +{calendarBanner.xp} VIP XP
                      </p>
                      {calendarBanner.badge && (
                        <p className="mt-0.5 text-[11px] font-bold text-amber-200">
                          Unlocked badge: {calendarBanner.badge}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Primary Claim CTA */}
                  {calendarReady ? (
                    <button
                      type="button"
                      data-testid="daily-calendar-claim-btn"
                      onClick={handleClaimCalendar}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#00e701] to-emerald-400 px-4 py-3 text-sm font-black text-[#04180b] shadow-[0_0_24px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98]"
                    >
                      <Gift className="h-4 w-4" />
                      Claim Day {nextClaimReward.day} (+{nextClaimReward.gc.toLocaleString('en-US')} GC)
                    </button>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-black text-emerald-200">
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
                          className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-amber-400 to-amber-300 px-4 py-2.5 text-xs font-black text-slate-950 transition hover:brightness-110"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Spin Lucky Wheel →
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                /* Free Daily Lucky Wheel */
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[var(--text-secondary)]">
                      Free Daily Lucky Wheel · 8 Practice Prizes
                    </span>
                    <span className="rounded-full border border-amber-400/35 bg-amber-400/12 px-2.5 py-0.5 text-[10px] font-black text-amber-200">
                      Top Wedge: 25,000 GC
                    </span>
                  </div>

                  {/* Animated 8-Wedge SVG Wheel */}
                  <div className="relative mx-auto flex w-full max-w-[268px] items-center justify-center py-1">
                    {/* Top Pointer Needle */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-1 left-1/2 z-20 -translate-x-1/2"
                    >
                      <div className="h-0 w-0 border-x-[11px] border-t-[18px] border-x-transparent border-t-[#f5c451] drop-shadow-[0_3px_8px_rgba(245,196,81,0.75)]" />
                    </div>

                    <div
                      className="relative aspect-square w-full overflow-hidden rounded-full border-4 border-amber-400/65 bg-slate-950 shadow-[0_0_34px_rgba(245,196,81,0.22)]"
                    >
                      <svg
                        viewBox="0 0 300 300"
                        className="h-full w-full"
                        style={{
                          transform: `rotate(${wheelRotation}deg)`,
                          transition: spinning
                            ? reducedMotion
                              ? 'transform 0.08s linear'
                              : 'transform 4.2s cubic-bezier(0.15, 0.85, 0.25, 1)'
                            : 'none',
                        }}
                        aria-label="Daily Lucky Wheel with 8 virtual practice credit wedges"
                      >
                        {wheelPaths.map(({ wedge, path, labelPos, midAngle }) => (
                          <g key={wedge.id}>
                            <path
                              d={path}
                              fill={wedge.color}
                              stroke="rgba(255,255,255,0.22)"
                              strokeWidth="1.5"
                            />
                            <text
                              x={labelPos.x}
                              y={labelPos.y}
                              fill={wedge.index === 7 ? '#090d16' : '#f8fafc'}
                              fontSize={wedge.index === 7 ? '12.5' : '11.5'}
                              fontWeight="900"
                              textAnchor="middle"
                              dominantBaseline="middle"
                              transform={`rotate(${midAngle}, ${labelPos.x}, ${labelPos.y})`}
                            >
                              {shortWedgeLabel(wedge.gc)} GC
                            </text>
                          </g>
                        ))}
                        {/* Center Hub */}
                        <circle
                          cx="150"
                          cy="150"
                          r="30"
                          fill="#0b1120"
                          stroke="#f5c451"
                          strokeWidth="3.5"
                        />
                        <text
                          x="150"
                          y="151"
                          fill="#f5c451"
                          fontSize="11"
                          fontWeight="900"
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
                          SPIN
                        </text>
                      </svg>
                    </div>
                  </div>

                  {/* Wheel Result Banner */}
                  {(wheelBanner || (!wheelReady && !spinning && lastWheelResult)) && (
                    <div
                      role="status"
                      className="rounded-2xl border border-amber-400/50 bg-amber-400/12 px-3.5 py-2.5 text-center text-xs"
                    >
                      {wheelBanner ? (
                        <>
                          <p className="font-black text-amber-200">
                            🎉 Landed on {wheelBanner.wedge?.label}!
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] font-bold text-[#00e701] tabular-nums">
                            +{formatCredits(wheelBanner.rewardGc)}
                            {wheelBanner.xp > 0 ? ` + ${wheelBanner.xp} VIP XP` : ''} credited to your Practice Balance
                          </p>
                        </>
                      ) : lastWheelResult ? (
                        <>
                          <p className="font-black text-amber-200">
                            Today&apos;s Wheel Prize: +{formatCredits(lastWheelResult.rewardGc)}
                            {lastWheelResult.xp > 0 ? ` + ${lastWheelResult.xp} VIP XP` : ''}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            Next free Daily Lucky Wheel spin unlocks at 00:00 UTC.
                          </p>
                        </>
                      ) : null}
                    </div>
                  )}

                  {/* Spin CTA */}
                  <button
                    type="button"
                    data-testid="daily-wheel-spin-btn"
                    disabled={!wheelReady || spinning}
                    onClick={handleSpinWheel}
                    className={`flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-black transition active:scale-[0.98] ${
                      wheelReady && !spinning
                        ? 'bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 text-slate-950 shadow-[0_0_24px_rgba(245,196,81,0.35)] hover:brightness-110'
                        : 'cursor-not-allowed border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    <Sparkles className="h-4 w-4" />
                    {spinning
                      ? 'Spinning Lucky Wheel…'
                      : wheelReady
                        ? 'Spin Free Daily Wheel'
                        : 'Already Spun Today · Return Tomorrow'}
                  </button>
                </div>
              )}

              <p className="mt-4 text-center text-[10px] font-medium text-[var(--text-muted)]">
                Virtual Practice GC only · Educational probability simulator with deterministic rolls.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default DailyVaultModal
