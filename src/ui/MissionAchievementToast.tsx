import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Award, CheckCircle2, Gift, Sparkles, Target, X } from 'lucide-react'
import { playSound } from '../core/audio'
import { formatCredits } from '../core/format'
import {
  ALL_MISSIONS,
  evaluateMissionProgress,
  isMissionClaimed,
  progressionStore,
  type ProgressionToast,
} from '../core/progressionStore'
import { walletStore } from '../core/walletStore'

const AUTO_DISMISS_MS = 6500

function AchievementToastItem({
  toast,
  reducedMotion,
  onDismiss,
  onClaimMission,
}: {
  toast: ProgressionToast
  reducedMotion: boolean
  onDismiss: (id: string) => void
  onClaimMission: (toast: ProgressionToast) => void
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), AUTO_DISMISS_MS)
    return () => window.clearTimeout(timer)
  }, [toast.id, onDismiss])

  const isRelic = toast.kind === 'relic'
  const accent = toast.accentHex || (isRelic ? '#f5c451' : '#00e701')

  return (
    <motion.div
      layout
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 36, scale: 0.94 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 42, scale: 0.94 }}
      transition={{ duration: reducedMotion ? 0.08 : 0.24, ease: [0.22, 1, 0.36, 1] }}
      role="status"
      aria-live="polite"
      className="pointer-events-auto relative overflow-hidden rounded-2xl border bg-[#0f212e]/96 p-3.5 shadow-[0_18px_44px_rgba(0,0,0,0.58)] backdrop-blur-md"
      style={{ borderColor: `${accent}66` }}
    >
      <div className="flex items-start gap-3 pr-6">
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border"
          style={{
            borderColor: `${accent}55`,
            backgroundColor: `${accent}1c`,
            color: accent,
          }}
        >
          {isRelic ? <Award className="h-4 w-4" /> : <Target className="h-4 w-4" />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider"
              style={{ backgroundColor: `${accent}24`, color: accent }}
            >
              {isRelic
                ? 'Relic Unlocked'
                : `${toast.missionTrack ?? 'daily'} mission`}
            </span>
            {toast.multiplier && toast.multiplier > 0 && (
              <span className="font-mono text-[10px] font-black text-[#f5c451] tabular-nums">
                {toast.multiplier.toFixed(2)}×
              </span>
            )}
          </div>

          <p className="mt-1 truncate text-xs font-black text-white">{toast.title}</p>
          <p className="mt-0.5 text-[11px] leading-4 text-[#b1bad3]">{toast.subtitle}</p>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {!isRelic && toast.missionTrack && toast.missionId && toast.rewardGc ? (
              <button
                type="button"
                onClick={() => onClaimMission(toast)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-2.5 py-1.5 text-[11px] font-black text-[#04180b] shadow-[0_0_14px_rgba(0,231,1,0.28)] transition hover:brightness-110"
              >
                <Gift className="h-3.5 w-3.5" />
                Claim +{formatCredits(toast.rewardGc)}
              </button>
            ) : (
              <>
                {toast.rewardGc && toast.rewardGc > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[#00e701]/15 px-2 py-1 font-mono text-[10px] font-black text-[#00e701] tabular-nums">
                    <CheckCircle2 className="h-3 w-3" />
                    +{formatCredits(toast.rewardGc)}
                  </span>
                )}
                {toast.vipXp && toast.vipXp > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-sky-400/15 px-2 py-1 font-mono text-[10px] font-black text-sky-300 tabular-nums">
                    <Sparkles className="h-3 w-3" />
                    +{toast.vipXp.toLocaleString('en-US')} XP
                  </span>
                )}
                <Link
                  to="/vip"
                  onClick={() => onDismiss(toast.id)}
                  className="rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[10px] font-bold text-white transition hover:bg-white/10"
                >
                  View Vault →
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss achievement notification"
        className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-md text-[#8b9bb4] transition hover:bg-[#213743] hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {/* Auto-dismiss countdown bar */}
      <motion.span
        aria-hidden="true"
        initial={{ scaleX: 1 }}
        animate={{ scaleX: 0 }}
        transition={{ duration: AUTO_DISMISS_MS / 1000, ease: 'linear' }}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] origin-left"
        style={{ backgroundColor: accent }}
      />
    </motion.div>
  )
}

export function MissionAchievementToast() {
  const history = walletStore((s) => s.history)
  const casesOpenedCount = walletStore((s) => s.casesOpenedCount)
  const totalWagered = walletStore((s) => s.totalWagered)
  const reducedMotion = walletStore((s) => s.reducedMotion)

  const claimedMissions = progressionStore((s) => s.claimedMissions)
  const claimedWeeklyMissions = progressionStore((s) => s.claimedWeeklyMissions)
  const claimedLifetimeMissions = progressionStore((s) => s.claimedLifetimeMissions)
  const totalStreakClaims = progressionStore((s) => s.totalStreakClaims)
  const unlockedRelicsCount = progressionStore((s) => s.unlockedRelics.length)
  const pendingToasts = progressionStore((s) => s.pendingToasts)

  const claimTrackedMission = progressionStore((s) => s.claimTrackedMission)
  const pushProgressionToast = progressionStore((s) => s.pushProgressionToast)
  const dismissProgressionToast = progressionStore((s) => s.dismissProgressionToast)
  const openChestModal = progressionStore((s) => s.openChestModal)

  const initializedRef = useRef(false)
  const seenReadyRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const now = Date.now()
    const claimSnapshot = {
      claimedMissions,
      claimedWeeklyMissions,
      claimedLifetimeMissions,
    }
    const evalCtx = {
      casesOpenedCount,
      totalWagered,
      totalStreakClaims,
      unlockedRelicsCount,
    }

    if (!initializedRef.current) {
      // Seed already-ready missions on mount so we never spam notifications on page load.
      for (const mission of ALL_MISSIONS) {
        const key = `${mission.track}:${mission.id}`
        const prog = evaluateMissionProgress(mission, history, now, evalCtx)
        if (prog.ready || isMissionClaimed(mission.track, mission.id, claimSnapshot, now)) {
          seenReadyRef.current.add(key)
        }
      }
      initializedRef.current = true
      return
    }

    let newlyCompleted = false
    for (const mission of ALL_MISSIONS) {
      const key = `${mission.track}:${mission.id}`
      if (seenReadyRef.current.has(key)) continue
      if (isMissionClaimed(mission.track, mission.id, claimSnapshot, now)) {
        seenReadyRef.current.add(key)
        continue
      }
      const prog = evaluateMissionProgress(mission, history, now, evalCtx)
      if (prog.ready) {
        seenReadyRef.current.add(key)
        newlyCompleted = true
        pushProgressionToast({
          kind: 'mission',
          title: mission.title,
          subtitle: 'Goal reached! Claim your virtual practice GC reward now.',
          accentHex: mission.accent,
          rewardGc: mission.rewardGc,
          missionTrack: mission.track,
          missionId: mission.id,
          createdAt: now,
        })
      }
    }

    if (newlyCompleted) {
      playSound('win')
    }
  }, [
    history,
    casesOpenedCount,
    totalWagered,
    totalStreakClaims,
    unlockedRelicsCount,
    claimedMissions,
    claimedWeeklyMissions,
    claimedLifetimeMissions,
    pushProgressionToast,
  ])

  const handleClaimMission = (toast: ProgressionToast) => {
    if (!toast.missionTrack || !toast.missionId || !toast.rewardGc) return
    const now = Date.now()
    const res = claimTrackedMission(toast.missionTrack, toast.missionId, toast.rewardGc, now)
    if (res.ok) {
      playSound('chip')
      if (toast.rewardGc >= 400) {
        const mission = ALL_MISSIONS.find(
          (m) => m.track === toast.missionTrack && m.id === toast.missionId,
        )
        const tierLabel =
          toast.missionTrack === 'lifetime'
            ? 'LIFETIME QUEST CHEST'
            : toast.missionTrack === 'weekly'
              ? 'WEEKLY QUEST CHEST'
              : 'DAILY QUEST CHEST'
        openChestModal({
          id: `toast-mission-${toast.missionTrack}-${toast.missionId}-${now}`,
          title: toast.title,
          subtitle:
            mission?.description ?? 'Mid-game quest completed! Virtual practice GC reward unlocked.',
          tierLabel,
          accentHex: toast.accentHex || '#f5c451',
          gcReward: res.amountGc,
        })
      }
    }
    dismissProgressionToast(toast.id)
  }

  return (
    <aside
      className="pointer-events-none fixed bottom-20 right-4 z-[65] flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2.5 md:bottom-5"
      aria-label="Mission and relic notifications"
    >
      <AnimatePresence initial={false}>
        {pendingToasts.map((toast) => (
          <AchievementToastItem
            key={toast.id}
            toast={toast}
            reducedMotion={reducedMotion}
            onDismiss={dismissProgressionToast}
            onClaimMission={handleClaimMission}
          />
        ))}
      </AnimatePresence>
    </aside>
  )
}
