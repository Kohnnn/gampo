import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Coins,
  Dices,
  Flame,
  Gift,
  Package,
  Sparkles,
  Spade,
  Target,
  Trophy,
  Zap,
} from 'lucide-react'
import { catalogBySlug } from '../core/catalog'
import { formatCredits, round2 } from '../core/format'
import { playSound } from '../core/audio'
import { useWalletStore } from '../core/walletStore'
import { getUtcDayKey, useProgressionStore } from '../core/progressionStore'
import type { GameSlug, LedgerEntry } from '../core/types'

interface DailyMissionItem {
  id: string
  title: string
  description: string
  target: number
  progress: number
  rewardGc: number
  playRoute: string
  playLabel: string
  accent: string
  icon: 'slots' | 'tables' | 'mult' | 'cases' | 'originals' | 'wager'
}

interface SessionAchievement {
  id: string
  title: string
  description: string
  unlocked: boolean
  progressLabel: string
}

function computeMissionStats(
  history: readonly LedgerEntry[],
  casesOpenedCount: number,
  totalWagered: number,
) {
  let slotSpins = 0
  let tableWins = 0
  let hit5xCount = 0
  let caseOpensFromHistory = 0
  let originalsPlayed = 0
  let historyWagered = 0
  const distinctGames = new Set<string>()

  let pendingStake: { amount: number; game?: GameSlug } | null = null

  for (const entry of history) {
    if (entry.game) distinctGames.add(entry.game)
    const catalogEntry = entry.game ? catalogBySlug[entry.game] : undefined

    if (entry.kind === 'stake') {
      const stakeAmt = Math.abs(entry.amount)
      historyWagered += stakeAmt
      pendingStake = { amount: stakeAmt, game: entry.game }

      if (catalogEntry?.category === 'slots') slotSpins += 1
      if (catalogEntry?.category === 'originals') originalsPlayed += 1
      if (entry.game === 'cases') caseOpensFromHistory += 1
    } else if (entry.kind === 'return') {
      const returnAmt = entry.amount
      const gameSlug = entry.game ?? pendingStake?.game
      const returnCat = gameSlug ? catalogBySlug[gameSlug]?.category : undefined
      const stakeAmt = pendingStake?.amount ?? 0
      pendingStake = null

      if (returnCat === 'tables' && returnAmt > 0) {
        tableWins += 1
      }

      const metaMult = Number(entry.meta?.multiplier)
      const derivedMult = stakeAmt > 0 ? returnAmt / stakeAmt : 0
      const effectiveMult = Number.isFinite(metaMult) && metaMult > 0 ? metaMult : derivedMult
      if (effectiveMult >= 5) {
        hit5xCount += 1
      }
    }
  }

  return {
    slotSpins,
    tableWins,
    hit5xCount,
    caseOpens: Math.max(casesOpenedCount, caseOpensFromHistory),
    originalsPlayed,
    wagered: round2(Math.max(totalWagered, historyWagered)),
    distinctGamesCount: distinctGames.size,
  }
}

function MissionIcon({ kind }: { kind: DailyMissionItem['icon'] }) {
  if (kind === 'slots') return <Sparkles className="h-5 w-5" />
  if (kind === 'tables') return <Spade className="h-5 w-5" />
  if (kind === 'mult') return <Flame className="h-5 w-5" />
  if (kind === 'cases') return <Package className="h-5 w-5" />
  if (kind === 'originals') return <Dices className="h-5 w-5" />
  return <Coins className="h-5 w-5" />
}

export default function MissionsPage() {
  const history = useWalletStore((s) => s.history)
  const casesOpenedCount = useWalletStore((s) => s.casesOpenedCount)
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const caseInventory = useWalletStore((s) => s.caseInventory)
  const reducedMotion = useWalletStore((s) => s.reducedMotion)

  const claimedMissions = useProgressionStore((s) => s.claimedMissions)
  const claimMission = useProgressionStore((s) => s.claimMission)

  const [banner, setBanner] = useState<string>('')

  const todayKey = getUtcDayKey()

  const stats = useMemo(
    () => computeMissionStats(history, casesOpenedCount, totalWagered),
    [history, casesOpenedCount, totalWagered],
  )

  const missions: DailyMissionItem[] = useMemo(
    () => [
      {
        id: 'spin-10-slots',
        title: 'Spin 10 Slots',
        description: 'Spin any of GamPo’s 20+ themed slot titles ten times in practice mode.',
        target: 10,
        progress: stats.slotSpins,
        rewardGc: 300,
        playRoute: '/slots',
        playLabel: 'Play Slots',
        accent: '#f5c451',
        icon: 'slots',
      },
      {
        id: 'win-3-table-hands',
        title: 'Win 3 Table Hands',
        description: 'Record three winning hands across Blackjack, Baccarat, Poker, or Roulette.',
        target: 3,
        progress: stats.tableWins,
        rewardGc: 400,
        playRoute: '/blackjack',
        playLabel: 'Play Blackjack',
        accent: '#38bdf8',
        icon: 'tables',
      },
      {
        id: 'hit-5x-multiplier',
        title: 'Hit a 5× Multiplier',
        description: 'Land a single practice return of 5.00× or higher on any game.',
        target: 1,
        progress: stats.hit5xCount,
        rewardGc: 500,
        playRoute: '/crash',
        playLabel: 'Play Crash',
        accent: '#ff6b6b',
        icon: 'mult',
      },
      {
        id: 'open-2-cs2-cases',
        title: 'Open 2 CS2 Cases',
        description: 'Unbox two CS2 weapon cases, souvenirs, capsules, or custom EV crates.',
        target: 2,
        progress: stats.caseOpens,
        rewardGc: 450,
        playRoute: '/cases',
        playLabel: 'Open Cases',
        accent: '#c084fc',
        icon: 'cases',
      },
      {
        id: 'play-5-originals',
        title: 'Play 5 Originals',
        description: 'Complete five practice rounds across Mines, Plinko, Dice, Roll, or Upgrader.',
        target: 5,
        progress: stats.originalsPlayed,
        rewardGc: 350,
        playRoute: '/mines',
        playLabel: 'Play Mines',
        accent: '#00e701',
        icon: 'originals',
      },
      {
        id: 'wager-1000-gc',
        title: 'Wager 1,000 Practice GC',
        description: 'Accumulate 1,000 GC in total practice stakes across the casino floor.',
        target: 1000,
        progress: stats.wagered,
        rewardGc: 600,
        playRoute: '/roll',
        playLabel: 'Play Roll',
        accent: '#f59e0b',
        icon: 'wager',
      },
    ],
    [stats],
  )

  const achievements: SessionAchievement[] = useMemo(
    () => [
      {
        id: 'ach-first-spin',
        title: 'Floor Debut',
        description: 'Complete your first practice round on GamPo.',
        unlocked: history.some((e) => e.kind === 'stake'),
        progressLabel: history.some((e) => e.kind === 'stake') ? 'Unlocked' : '0 / 1 round',
      },
      {
        id: 'ach-explorer',
        title: 'Multi-Genre Explorer',
        description: 'Try 4 different games across the catalog.',
        unlocked: stats.distinctGamesCount >= 4,
        progressLabel: `${Math.min(4, stats.distinctGamesCount)} / 4 games`,
      },
      {
        id: 'ach-armory',
        title: 'CS2 Armory Collector',
        description: 'Hold 5 or more CS2 skins in your local Armory.',
        unlocked: caseInventory.length >= 5,
        progressLabel: `${Math.min(5, caseInventory.length)} / 5 skins`,
      },
      {
        id: 'ach-volume',
        title: 'High-Volume Tactician',
        description: 'Reach 5,000 GC in cumulative virtual practice wagers.',
        unlocked: stats.wagered >= 5000,
        progressLabel: `${formatCredits(Math.min(5000, stats.wagered))} / 5,000 GC`,
      },
    ],
    [caseInventory.length, history, stats.distinctGamesCount, stats.wagered],
  )

  const totalMissionPool = missions.reduce((sum, m) => sum + m.rewardGc, 0)
  const completedCount = missions.filter((m) => m.progress >= m.target).length
  const claimedCount = missions.filter((m) => claimedMissions[m.id] === todayKey).length

  const handleClaim = (mission: DailyMissionItem) => {
    if (mission.progress < mission.target) return
    const res = claimMission(mission.id, mission.rewardGc, Date.now())
    if (!res.ok) return
    playSound('win')
    setBanner(`Mission complete! Claimed +${formatCredits(res.amountGc)} for "${mission.title}".`)
    if (!reducedMotion) {
      confetti({
        particleCount: 60,
        spread: 68,
        origin: { y: 0.55 },
        colors: ['#00e701', '#f5c451', '#38bdf8'],
      })
    }
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* Missions Header */}
      <header className="relative overflow-hidden rounded-3xl border border-amber-400/30 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),var(--bg-panel)] p-6 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/12 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-amber-300">
              <Target className="h-3.5 w-3.5" />
              Daily Practice Missions
            </div>
            <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
              Missions & Achievements
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
              Every round you play updates your daily mission progress live from your local ledger.
              Claim virtual practice GC instantly once a goal hits 100%.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:min-w-[270px]">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Daily GC Pool
              </p>
              <p className="mt-1 font-mono text-xl font-black text-[var(--accent-gold)] tabular-nums">
                +{formatCredits(totalMissionPool)}
              </p>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/80 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Completed
              </p>
              <p className="mt-1 font-mono text-xl font-black text-[#00e701] tabular-nums">
                {completedCount} / {missions.length}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">{claimedCount} claimed today</p>
            </div>
          </div>
        </div>

        {banner && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#00e701]/45 bg-[#00e701]/12 px-4 py-2.5 text-xs font-bold text-[#00e701]">
            <Zap className="h-4 w-4 shrink-0" />
            <span>{banner}</span>
          </div>
        )}
      </header>

      {/* 6 Daily Practice Mission Cards */}
      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {missions.map((mission) => {
          const clamped = Math.min(mission.target, mission.progress)
          const pct = Math.min(100, Math.round((clamped / mission.target) * 100))
          const ready = clamped >= mission.target
          const isClaimed = claimedMissions[mission.id] === todayKey

          return (
            <article
              key={mission.id}
              className={`flex flex-col justify-between rounded-2xl border p-5 transition ${
                isClaimed
                  ? 'border-emerald-500/35 bg-[var(--bg-panel)]/70'
                  : ready
                    ? 'border-[#00e701]/70 bg-gradient-to-b from-[#00e701]/12 to-[var(--bg-panel)] shadow-[0_0_24px_rgba(0,231,1,0.14)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-white/20'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ring-white/10"
                    style={{ backgroundColor: `${mission.accent}20`, color: mission.accent }}
                  >
                    <MissionIcon kind={mission.icon} />
                  </span>
                  {isClaimed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-black text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Claimed
                    </span>
                  ) : ready ? (
                    <span className="rounded-full bg-[#00e701] px-2.5 py-1 text-[10px] font-black uppercase text-[#04180b]">
                      Ready to Claim
                    </span>
                  ) : (
                    <span className="rounded-full bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                      {pct}%
                    </span>
                  )}
                </div>

                <h2 className="mt-4 text-base font-black text-white">{mission.title}</h2>
                <p className="mt-1.5 min-h-[40px] text-xs leading-5 text-[var(--text-secondary)]">
                  {mission.description}
                </p>

                {/* Animated Progress Bar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-xs font-bold tabular-nums">
                    <span className="text-[var(--text-secondary)]">
                      {mission.target >= 100
                        ? `${Math.floor(clamped).toLocaleString('en-US')} / ${mission.target.toLocaleString('en-US')} GC`
                        : `${Math.floor(clamped)} / ${mission.target}`}
                    </span>
                    <span style={{ color: ready ? '#00e701' : mission.accent }}>{pct}%</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-[var(--bg-canvas)] ring-1 ring-white/10">
                    <motion.div
                      initial={reducedMotion ? false : { width: 0 }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                      className="h-full rounded-full"
                      style={{
                        background: ready
                          ? 'linear-gradient(90deg, #00e701, #34d399)'
                          : `linear-gradient(90deg, ${mission.accent}, #f5c451)`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Reward
                  </span>
                  <strong className="font-mono text-sm font-black text-[var(--accent-gold)] tabular-nums">
                    +{formatCredits(mission.rewardGc)}
                  </strong>
                </div>

                {ready && !isClaimed ? (
                  <button
                    type="button"
                    onClick={() => handleClaim(mission)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#00e701] px-3.5 py-2 text-xs font-black text-[#04180b] shadow-[0_0_16px_rgba(0,231,1,0.28)] transition hover:brightness-110"
                  >
                    <Gift className="h-3.5 w-3.5" />
                    Claim GC
                  </button>
                ) : isClaimed ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Claimed
                  </span>
                ) : (
                  <Link
                    to={mission.playRoute}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[#00e701]/60 hover:text-[#00e701]"
                  >
                    {mission.playLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </article>
          )
        })}
      </section>

      {/* Session Achievements Strip */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Award className="h-5 w-5 text-[var(--accent-gold)]" />
          <h2 className="text-lg font-black text-white">Practice Achievements</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {achievements.map((ach) => (
            <div
              key={ach.id}
              className={`rounded-2xl border p-4 ${
                ach.unlocked
                  ? 'border-[var(--accent-gold)]/50 bg-gradient-to-br from-[var(--accent-gold)]/12 to-[var(--bg-panel)]'
                  : 'border-[var(--border)] bg-[var(--bg-panel)]/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Trophy
                  className={`h-4 w-4 ${
                    ach.unlocked ? 'text-[var(--accent-gold)]' : 'text-[var(--text-muted)]'
                  }`}
                />
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                    ach.unlocked
                      ? 'bg-[#00e701]/20 text-[#00e701]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                  }`}
                >
                  {ach.progressLabel}
                </span>
              </div>
              <h3 className="mt-2.5 text-sm font-black text-white">{ach.title}</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">{ach.description}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
