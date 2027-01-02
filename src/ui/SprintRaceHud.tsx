import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Flag, Gift, Timer, Trophy } from 'lucide-react'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
import {
  bindWalletToSprintRace,
  getLeaderboard,
  useSprintRaceStore,
} from '../core/sprintRaceStore'
import { useWalletStore } from '../core/walletStore'

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function SprintRaceHud() {
  const lastOvertakeEvent = useSprintRaceStore((s) => s.lastOvertakeEvent)
  const dismissOvertakeEvent = useSprintRaceStore((s) => s.dismissOvertakeEvent)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  useEffect(() => {
    bindWalletToSprintRace()
  }, [])

  useEffect(() => {
    if (!lastOvertakeEvent) return undefined
    const timer = window.setTimeout(() => {
      dismissOvertakeEvent()
    }, 3200)
    return () => window.clearTimeout(timer)
  }, [lastOvertakeEvent, dismissOvertakeEvent])

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-3 top-[72px] z-40 max-w-[calc(100vw-1.5rem)]"
    >
      <AnimatePresence mode="wait">
        {lastOvertakeEvent && (
          <motion.div
            key={lastOvertakeEvent.id}
            data-testid="sprint-overtake-toast"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 18, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 18, scale: 0.96 }}
            transition={{ duration: reducedMotion ? 0.05 : 0.22 }}
            className="flex items-center gap-2 rounded-xl border border-amber-400/55 bg-[var(--bg-panel)]/95 px-3 py-2 text-xs font-extrabold text-white shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-md"
          >
            <span aria-hidden="true" className="text-sm leading-none">
              🏁
            </span>
            <span className="truncate">
              Sprint Race: Passed <strong className="text-amber-300">{lastOvertakeEvent.rivalName}</strong> →{' '}
              <strong className="text-[#00e701]">#{lastOvertakeEvent.newRank}</strong>!
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export interface SprintRaceCompactCardProps {
  onNavigate?: () => void
}

export function SprintRaceCompactCard({ onNavigate }: SprintRaceCompactCardProps) {
  const navigate = useNavigate()
  const raceId = useSprintRaceStore((s) => s.raceId)
  const startedAt = useSprintRaceStore((s) => s.startedAt)
  const endsAt = useSprintRaceStore((s) => s.endsAt)
  const playerScore = useSprintRaceStore((s) => s.playerScore)
  const recentFinishedPodium = useSprintRaceStore((s) => s.recentFinishedPodium)
  const claimPodiumReward = useSprintRaceStore((s) => s.claimPodiumReward)

  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const board = useMemo(
    () => getLeaderboard({ raceId, startedAt, endsAt, playerScore }, nowMs),
    [raceId, startedAt, endsAt, playerScore, nowMs],
  )
  const playerRow = board.find((entry) => entry.isPlayer)
  const rank = playerRow?.rank ?? board.length
  const remainingMs = Math.max(0, endsAt - nowMs)
  const hasClaimablePodium = Boolean(recentFinishedPodium && !recentFinishedPodium.claimed)

  const handleOpenRace = () => {
    playSound('click')
    triggerHaptic('tap')
    onNavigate?.()
    navigate('/race')
  }

  const handleClaimPodium = () => {
    const res = claimPodiumReward()
    if (!res.ok) return
    playSound('bigwin')
    triggerHaptic('bigWin')
  }

  return (
    <div className="rounded-xl border border-amber-400/35 bg-[linear-gradient(135deg,rgba(245,196,81,0.12),rgba(0,231,1,0.06)),var(--bg-surface)] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Flag className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span className="truncate text-xs font-black text-white">10m AI Sprint Race</span>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-200 tabular-nums">
          <Timer className="h-2.5 w-2.5" />
          {formatCountdown(remainingMs)}
        </span>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] tabular-nums">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md bg-[#00e701]/15 px-1.5 py-0.5 font-mono font-black text-[#00e701]">
            <Trophy className="h-3 w-3" />#{rank} / {board.length}
          </span>
          <span className="font-mono font-bold text-[var(--text-secondary)]">
            {playerScore.toLocaleString('en-US')} pts
          </span>
        </div>

        {hasClaimablePodium && recentFinishedPodium ? (
          <button
            type="button"
            onClick={handleClaimPodium}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#00e701] px-2.5 py-1 text-[10px] font-black text-[#04180b] shadow-[0_0_12px_rgba(0,231,1,0.3)] transition hover:brightness-110"
          >
            <Gift className="h-3 w-3" />
            Claim Podium
          </button>
        ) : (
          <button
            type="button"
            onClick={handleOpenRace}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-[10px] font-black text-amber-200 transition hover:bg-amber-400/25"
          >
            Live Race
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  )
}

export default SprintRaceHud
