import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Award,
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  Crown,
  Flame,
  Gem,
  Gift,
  Layers,
  LayoutGrid,
  Lock,
  Medal,
  Play,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Trophy,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier, formatPct, round2 } from '../core/format'
import {
  MASTERY_BADGES,
  evaluateBadgeProgress,
  getEffectiveStreakDay,
  useProgressionStore,
  type MasteryBadgeDef,
  type MasteryBadgeTier,
} from '../core/progressionStore'
import { useWalletStore } from '../core/walletStore'
import type { GameSlug, LedgerEntry } from '../core/types'

const INSIGHTS_EMBLEM_STYLES: Record<MasteryBadgeTier, string> = {
  bronze: 'border-amber-600/60 from-amber-700/40 to-[#0d1c27]',
  silver: 'border-slate-300/60 from-slate-300/35 to-[#0d1c27]',
  gold: 'border-amber-300/70 from-amber-300/40 to-[#0d1c27]',
  platinum: 'border-sky-300/70 from-sky-300/35 to-[#0d1c27]',
  diamond: 'border-fuchsia-300/75 from-fuchsia-400/40 to-[#0d1c27]',
}

function InsightsMasteryIcon({ badge }: { badge: MasteryBadgeDef }) {
  const cls = 'h-4 w-4'
  switch (badge.id) {
    case 'first-big-win':
      return <Zap className={cls} style={{ color: badge.accentHex }} />
    case 'first-mega-win':
      return <Flame className={cls} style={{ color: badge.accentHex }} />
    case 'century-club':
      return <Crown className={cls} style={{ color: badge.accentHex }} />
    case 'bonus-hunter':
      return <Layers className={cls} style={{ color: badge.accentHex }} />
    case 'slot-explorer':
      return <Sparkles className={cls} style={{ color: badge.accentHex }} />
    case 'table-strategist':
      return <LayoutGrid className={cls} style={{ color: badge.accentHex }} />
    case 'streak-champion':
      return <CalendarCheck className={cls} style={{ color: badge.accentHex }} />
    case 'relic-collector':
      return <Gem className={cls} style={{ color: badge.accentHex }} />
    default:
      return <Medal className={cls} style={{ color: badge.accentHex }} />
  }
}

type AnalyticsBucket = 'slots' | 'originals' | 'tables' | 'cs2'

const CS2_ARENA_SLUGS = new Set<string>(['cases', 'upgrader', 'roll', 'diceduels', 'clucknboom'])

const BUCKET_META: Record<AnalyticsBucket, { label: string; color: string; route: string }> = {
  slots: { label: 'Slots Studio', color: '#f5c451', route: '/slots' },
  originals: { label: 'GamPo Originals', color: '#00e701', route: '/mines' },
  tables: { label: 'Table Games', color: '#38bdf8', route: '/blackjack' },
  cs2: { label: 'CS2 Arena', color: '#c084fc', route: '/cases' },
}

interface ParsedRound {
  id: string
  index: number
  game: GameSlug
  gameTitle: string
  route: string
  cover: string
  bucket: AnalyticsBucket
  stakeGc: number
  returnGc: number
  netGc: number
  multiplier: number
  cumulativePnl: number
  createdAt: number
}

function classifyBucket(slug?: string): AnalyticsBucket {
  if (!slug) return 'originals'
  if (CS2_ARENA_SLUGS.has(slug)) return 'cs2'
  const cat = catalogBySlug[slug]?.category
  if (cat === 'slots') return 'slots'
  if (cat === 'tables') return 'tables'
  return 'originals'
}

function parseRoundsFromHistory(history: readonly LedgerEntry[]): ParsedRound[] {
  const rounds: ParsedRound[] = []
  let pending: { id: string; game: GameSlug; stakeGc: number; createdAt: number } | null = null
  let cumulative = 0

  const flushLoss = () => {
    if (!pending) return
    cumulative = round2(cumulative - pending.stakeGc)
    const meta = catalogBySlug[pending.game]
    rounds.push({
      id: pending.id,
      index: rounds.length + 1,
      game: pending.game,
      gameTitle: meta?.title ?? pending.game,
      route: meta?.route ?? `/${pending.game}`,
      cover: meta?.cover ?? '',
      bucket: classifyBucket(pending.game),
      stakeGc: pending.stakeGc,
      returnGc: 0,
      netGc: round2(-pending.stakeGc),
      multiplier: 0,
      cumulativePnl: cumulative,
      createdAt: pending.createdAt,
    })
    pending = null
  }

  for (const entry of history) {
    if (entry.kind === 'stake') {
      flushLoss()
      pending = {
        id: entry.id,
        game: (entry.game ?? 'slots') as GameSlug,
        stakeGc: round2(Math.abs(entry.amount)),
        createdAt: entry.createdAt,
      }
    } else if (entry.kind === 'return') {
      const slug = (entry.game ?? pending?.game ?? 'slots') as GameSlug
      const stakeGc = pending?.stakeGc ?? 0
      const returnGc = round2(Math.max(0, entry.amount))
      const netGc = round2(returnGc - stakeGc)
      cumulative = round2(cumulative + netGc)
      const metaMult = Number(entry.meta?.multiplier)
      const mult =
        Number.isFinite(metaMult) && metaMult > 0
          ? round2(metaMult)
          : stakeGc > 0
            ? round2(returnGc / stakeGc)
            : 0
      const meta = catalogBySlug[slug]
      rounds.push({
        id: entry.id,
        index: rounds.length + 1,
        game: slug,
        gameTitle: meta?.title ?? slug,
        route: meta?.route ?? `/${slug}`,
        cover: meta?.cover ?? '',
        bucket: classifyBucket(slug),
        stakeGc,
        returnGc,
        netGc,
        multiplier: mult,
        cumulativePnl: cumulative,
        createdAt: entry.createdAt,
      })
      pending = null
    }
  }
  flushLoss()
  return rounds
}

export default function InsightsPage() {
  const history = useWalletStore((s) => s.history)
  const balance = useWalletStore((s) => s.balance)
  const totalWagered = useWalletStore((s) => s.totalWagered)

  const unlockedRelics = useProgressionStore((s) => s.unlockedRelics)
  const bonusVipXp = useProgressionStore((s) => s.bonusVipXp)
  const streakDays = useProgressionStore((s) => s.streakDays)
  const lastStreakClaimDay = useProgressionStore((s) => s.lastStreakClaimDay)
  const totalStreakClaims = useProgressionStore((s) => s.totalStreakClaims)
  const claimedLifetimeMissions = useProgressionStore((s) => s.claimedLifetimeMissions)
  const claimedBadges = useProgressionStore((s) => s.claimedBadges)
  const totalRewardsClaimedGc = useProgressionStore((s) => s.totalRewardsClaimedGc)
  const claimBadge = useProgressionStore((s) => s.claimBadge)

  const activeStreakDay = getEffectiveStreakDay(streakDays, lastStreakClaimDay)

  const masteryCards = useMemo(() => {
    const ctx = {
      rounds: history,
      totalStreakClaims,
      unlockedRelicsCount: unlockedRelics.length,
    }
    return MASTERY_BADGES.map((badge) => ({
      badge,
      progress: evaluateBadgeProgress(badge, ctx),
      claimed: claimedBadges.includes(badge.id),
    }))
  }, [history, totalStreakClaims, unlockedRelics.length, claimedBadges])

  const masteryClaimedCount = masteryCards.filter((c) => c.claimed).length
  const masteryUnlockedCount = masteryCards.filter((c) => c.progress.unlocked).length
  const masteryReadyCount = masteryCards.filter((c) => c.progress.unlocked && !c.claimed).length

  const handleClaimBadge = (badge: MasteryBadgeDef) => {
    const res = claimBadge(badge.id, badge.rewardGc, badge.vipXpReward)
    if (res.ok) {
      playSound('win')
    } else {
      playSound('click')
    }
  }

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  const analytics = useMemo(() => {
    const rounds = parseRoundsFromHistory(history)
    const totalRounds = rounds.length
    const wins = rounds.filter((r) => r.returnGc > r.stakeGc && r.returnGc > 0).length
    const winRatePct = totalRounds > 0 ? round2((wins / totalRounds) * 100) : 0
    const bestMultiplier = rounds.reduce((max, r) => Math.max(max, r.multiplier), 0)
    const totalStaked = round2(rounds.reduce((sum, r) => sum + r.stakeGc, 0))
    const totalReturned = round2(rounds.reduce((sum, r) => sum + r.returnGc, 0))
    const netPnl = round2(totalReturned - totalStaked)

    const buckets: Record<
      AnalyticsBucket,
      { rounds: number; wagered: number; returned: number; wins: number }
    > = {
      slots: { rounds: 0, wagered: 0, returned: 0, wins: 0 },
      originals: { rounds: 0, wagered: 0, returned: 0, wins: 0 },
      tables: { rounds: 0, wagered: 0, returned: 0, wins: 0 },
      cs2: { rounds: 0, wagered: 0, returned: 0, wins: 0 },
    }

    for (const r of rounds) {
      const b = buckets[r.bucket]
      b.rounds += 1
      b.wagered = round2(b.wagered + r.stakeGc)
      b.returned = round2(b.returned + r.returnGc)
      if (r.returnGc > r.stakeGc && r.returnGc > 0) b.wins += 1
    }

    const hallOfFame = [...rounds]
      .filter((r) => r.returnGc > 0)
      .sort((a, b) => {
        if (b.multiplier !== a.multiplier) return b.multiplier - a.multiplier
        return b.returnGc - a.returnGc
      })
      .slice(0, 8)

    return {
      rounds,
      totalRounds,
      wins,
      winRatePct,
      bestMultiplier,
      totalStaked: Math.max(totalStaked, totalWagered),
      totalReturned,
      netPnl,
      buckets,
      hallOfFame,
    }
  }, [history, totalWagered])

  // Interactive SVG Cumulative P&L Curve Geometry
  const chart = useMemo(() => {
    const width = 760
    const height = 220
    const padX = 20
    const padY = 22
    const innerW = width - padX * 2
    const innerH = height - padY * 2

    const pts = analytics.rounds.slice(-80)
    if (pts.length === 0) {
      return {
        width,
        height,
        zeroY: height / 2,
        coords: [] as Array<{ x: number; y: number; round: ParsedRound }>,
        linePath: '',
        areaPath: '',
        minPnl: 0,
        maxPnl: 0,
      }
    }

    const pnls = [0, ...pts.map((p) => p.cumulativePnl)]
    const minPnl = Math.min(...pnls)
    const maxPnl = Math.max(...pnls)
    const span = Math.max(10, maxPnl - minPnl)

    const toX = (i: number) =>
      pts.length === 1 ? padX + innerW : padX + (i / (pts.length - 1)) * innerW
    const toY = (v: number) => padY + ((maxPnl - v) / span) * innerH

    const zeroY = toY(0)
    const coords = pts.map((round, i) => ({
      x: toX(i),
      y: toY(round.cumulativePnl),
      round,
    }))

    const linePath = `M ${coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' L ')}`
    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)},${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)},${zeroY.toFixed(1)} Z`

    return { width, height, zeroY, coords, linePath, areaPath, minPnl, maxPnl }
  }, [analytics.rounds])

  const activePoint =
    hoveredIdx !== null && chart.coords[hoveredIdx]
      ? chart.coords[hoveredIdx]
      : chart.coords[chart.coords.length - 1] ?? null

  const totalBucketVolume = Math.max(
    1,
    Object.values(analytics.buckets).reduce((s, b) => s + b.wagered, 0),
  )

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-sky-400">
            Player Analytics Observatory
          </p>
          <h1 className="mt-1.5 text-3xl font-black tracking-tight text-white">
            Practice Insights & Telemetry
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Live cumulative P&L curve, genre breakdown, and your biggest virtual multipliers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Compact Mastery Progress Summary Badge */}
          <a
            href="#insights-mastery-wall"
            className="flex items-center gap-2.5 rounded-2xl border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 px-3.5 py-2.5 transition hover:border-[var(--accent-gold)]/70"
          >
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]">
              <Medal className="h-4 w-4" />
            </span>
            <div className="text-left">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--accent-gold)]">
                Mastery Badges
              </span>
              <strong className="font-mono text-xs font-black text-white tabular-nums">
                {masteryClaimedCount}/{MASTERY_BADGES.length} Claimed
                {masteryReadyCount > 0 && (
                  <span className="ml-1.5 text-[#00e701]">· {masteryReadyCount} Ready</span>
                )}
              </strong>
            </div>
          </a>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] px-4 py-3 text-right">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Practice Balance
            </span>
            <strong className="font-mono text-lg font-black text-[#00e701] tabular-nums">
              {formatCredits(balance)}
            </strong>
          </div>
          <Link
            to="/activity"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-3 text-xs font-bold text-white transition hover:border-sky-400/60"
          >
            Full Ledger →
          </Link>
        </div>
      </header>

      {/* KPI Strip */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-bold uppercase tracking-wider">Total Wagered</span>
            <Activity className="h-4 w-4 text-sky-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-white tabular-nums">
            {formatCredits(analytics.totalStaked)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">
            {analytics.totalRounds} settled rounds
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-bold uppercase tracking-wider">Win Rate</span>
            <BarChart3 className="h-4 w-4 text-[#00e701]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-[#00e701] tabular-nums">
            {analytics.totalRounds > 0 ? formatPct(analytics.winRatePct) : '—'}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">
            {analytics.wins} profitable rounds
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-bold uppercase tracking-wider">Best Multiplier</span>
            <Flame className="h-4 w-4 text-[var(--accent-gold)]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-[var(--accent-gold)] tabular-nums">
            {analytics.bestMultiplier > 0 ? formatMultiplier(analytics.bestMultiplier) : '—'}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">
            Peak single-round hit
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-bold uppercase tracking-wider">Cumulative P&L</span>
            {analytics.netPnl >= 0 ? (
              <TrendingUp className="h-4 w-4 text-[#00e701]" />
            ) : (
              <TrendingDown className="h-4 w-4 text-rose-400" />
            )}
          </div>
          <p
            className={`mt-2 font-mono text-2xl font-black tabular-nums ${
              analytics.netPnl >= 0 ? 'text-[#00e701]' : 'text-rose-400'
            }`}
          >
            {analytics.netPnl > 0 ? '+' : ''}
            {formatCredits(analytics.netPnl)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-muted)]">
            Returned {formatCredits(analytics.totalReturned)}
          </p>
        </div>
      </section>

      {/* Interactive SVG Cumulative Practice P&L Curve */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-white">Cumulative Practice P&L Curve</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Hover any round marker to inspect game, stake, return, and cumulative movement
            </p>
          </div>
          {activePoint && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
              <span className="font-mono font-bold text-[var(--text-muted)]">
                Round #{activePoint.round.index}
              </span>
              <span className="font-black text-white">{activePoint.round.gameTitle}</span>
              <span className="font-mono text-[var(--accent-gold)]">
                {formatMultiplier(activePoint.round.multiplier)}
              </span>
              <span
                className={`font-mono font-black tabular-nums ${
                  activePoint.round.cumulativePnl >= 0 ? 'text-[#00e701]' : 'text-rose-400'
                }`}
              >
                {activePoint.round.cumulativePnl > 0 ? '+' : ''}
                {formatCredits(activePoint.round.cumulativePnl)}
              </span>
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
          {chart.coords.length === 0 ? (
            <div className="flex h-52 flex-col items-center justify-center text-center">
              <TrendingUp className="h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-sm font-bold text-[var(--text-secondary)]">
                Play a few practice rounds to plot your P&L curve
              </p>
              <Link
                to="/crash"
                className="mt-3 rounded-lg bg-[#00e701] px-3.5 py-1.5 text-xs font-black text-[#04180b]"
              >
                Launch Crash
              </Link>
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              className="h-56 w-full overflow-visible"
              role="img"
              aria-label="Interactive cumulative practice P&L chart"
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <defs>
                <linearGradient id="pnlAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={analytics.netPnl >= 0 ? '#00e701' : '#f43f5e'}
                    stopOpacity="0.34"
                  />
                  <stop
                    offset="100%"
                    stopColor={analytics.netPnl >= 0 ? '#00e701' : '#f43f5e'}
                    stopOpacity="0.02"
                  />
                </linearGradient>
              </defs>

              {/* Zero baseline */}
              <line
                x1="20"
                y1={chart.zeroY}
                x2={chart.width - 20}
                y2={chart.zeroY}
                stroke="#475569"
                strokeWidth="1"
                strokeDasharray="4 4"
              />

              <path d={chart.areaPath} fill="url(#pnlAreaGrad)" />
              <path
                d={chart.linePath}
                fill="none"
                stroke={analytics.netPnl >= 0 ? '#00e701' : '#f43f5e'}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Hoverable points */}
              {chart.coords.map((pt, idx) => {
                const isHovered = hoveredIdx === idx
                return (
                  <g key={pt.round.id}>
                    {isHovered && (
                      <line
                        x1={pt.x}
                        y1={12}
                        x2={pt.x}
                        y2={chart.height - 12}
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="1"
                      />
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isHovered ? 6 : 3.2}
                      fill={pt.round.netGc >= 0 ? '#00e701' : '#f43f5e'}
                      stroke="#0a1219"
                      strokeWidth="1.5"
                      className="cursor-pointer transition-all"
                      onMouseEnter={() => setHoveredIdx(idx)}
                    />
                  </g>
                )
              })}
            </svg>
          )}
        </div>
      </section>

      {/* Game Category Breakdown */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-black text-white">Game Category Breakdown</h2>
          <span className="text-xs text-[var(--text-muted)]">Slots · Originals · Tables · CS2</span>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {(Object.keys(BUCKET_META) as AnalyticsBucket[]).map((key) => {
            const meta = BUCKET_META[key]
            const b = analytics.buckets[key]
            const sharePct = round2((b.wagered / totalBucketVolume) * 100)
            const winPct = b.rounds > 0 ? round2((b.wins / b.rounds) * 100) : 0
            const net = round2(b.returned - b.wagered)
            return (
              <div
                key={key}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    <Link
                      to={meta.route}
                      className="text-sm font-black text-white hover:underline"
                    >
                      {meta.label}
                    </Link>
                  </div>
                  <span
                    className={`font-mono text-xs font-black tabular-nums ${
                      net >= 0 ? 'text-[#00e701]' : 'text-rose-400'
                    }`}
                  >
                    {net > 0 ? '+' : ''}
                    {formatCredits(net)}
                  </span>
                </div>

                <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${b.wagered > 0 ? Math.max(4, sharePct) : 0}%`,
                      backgroundColor: meta.color,
                    }}
                  />
                </div>

                <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span>{b.rounds} rounds</span>
                  <span>WR {b.rounds > 0 ? formatPct(winPct) : '—'}</span>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Bottom Grid: Biggest Hits Hall of Fame + Trophy Relics & Milestones */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Biggest Hits Hall of Fame */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Crown className="h-5 w-5 text-[var(--accent-gold)]" />
              <h2 className="text-lg font-black text-white">Biggest Hits Hall of Fame</h2>
            </div>
            <span className="text-xs text-[var(--text-muted)]">Top multipliers</span>
          </div>

          {analytics.hallOfFame.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 py-14 text-center">
              <Trophy className="h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-xs font-bold text-[var(--text-secondary)]">
                No winning hits recorded yet
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Your highest-multiplier practice returns will be immortalized here.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {analytics.hallOfFame.map((hit, rankIdx) => (
                <div
                  key={hit.id}
                  className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5 transition hover:border-[var(--accent-gold)]/45"
                >
                  <span
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg font-mono text-xs font-black ${
                      rankIdx === 0
                        ? 'bg-[#f5c451]/20 text-[#f5c451]'
                        : 'bg-[var(--bg-panel)] text-[var(--text-muted)]'
                    }`}
                  >
                    #{rankIdx + 1}
                  </span>

                  {hit.cover && (
                    <img
                      src={hit.cover}
                      alt=""
                      className="h-9 w-7 shrink-0 rounded bg-[var(--bg-panel)] object-cover"
                    />
                  )}

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-black text-white">{hit.gameTitle}</p>
                    <p className="text-[10px] text-[var(--text-muted)] tabular-nums">
                      Stake {formatCredits(hit.stakeGc)}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="inline-block rounded bg-[var(--accent-gold)]/18 px-1.5 py-0.5 font-mono text-[11px] font-black text-[var(--accent-gold)] tabular-nums">
                      {formatMultiplier(hit.multiplier)}
                    </span>
                    <p className="mt-0.5 font-mono text-xs font-black text-[#00e701] tabular-nums">
                      +{formatCredits(hit.returnGc)}
                    </p>
                  </div>

                  <Link
                    to={hit.route}
                    aria-label={`Play ${hit.gameTitle}`}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#00e701]/40 bg-[#00e701]/10 text-[#00e701] transition hover:bg-[#00e701] hover:text-[#04180b]"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Trophy Relics & Milestones Showcase */}
        <section className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
          <div>
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="h-5 w-5 text-fuchsia-300" />
                <h2 className="text-lg font-black text-white">Trophy Relics & Milestones</h2>
              </div>
              <Link
                to="/vip"
                className="text-xs font-bold text-sky-400 transition hover:text-sky-300"
              >
                Open Vault →
              </Link>
            </div>

            <div className="mb-4 grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Relics
                </span>
                <strong className="mt-0.5 block font-mono text-lg font-black text-fuchsia-300 tabular-nums">
                  {unlockedRelics.length}
                </strong>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Bonus XP
                </span>
                <strong className="mt-0.5 block font-mono text-lg font-black text-sky-300 tabular-nums">
                  +{bonusVipXp.toLocaleString('en-US')}
                </strong>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Streak
                </span>
                <strong className="mt-0.5 block font-mono text-lg font-black text-[#00e701] tabular-nums">
                  Day {activeStreakDay}/7
                </strong>
              </div>
            </div>

            {unlockedRelics.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 py-10 text-center">
                <Sparkles className="h-7 w-7 text-fuchsia-300/70" />
                <p className="mt-2 text-xs font-bold text-[var(--text-secondary)]">
                  No Trophy Relics unlocked yet
                </p>
                <p className="mt-1 max-w-xs text-[11px] text-[var(--text-muted)]">
                  Land a 35×+ Mega Win, 75×+ Super Win, or 150×+ Epic Win to earn permanent Relics
                  and Bonus VIP XP.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {unlockedRelics.slice(0, 5).map((relic) => {
                  const accent =
                    relic.tier === 'epic'
                      ? '#99e9f2'
                      : relic.tier === 'super'
                        ? '#00e701'
                        : '#ff922b'
                  return (
                    <div
                      key={relic.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg"
                          style={{ backgroundColor: `${accent}20`, color: accent }}
                        >
                          <Award className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-white">
                            {relic.relicTitle}
                          </p>
                          <p className="truncate text-[10px] text-[var(--text-muted)]">
                            {relic.gameTitle} · {formatMultiplier(relic.multiplier)}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px] font-black tabular-nums">
                        <p className="text-[#00e701]">+{formatCredits(relic.bonusGc)}</p>
                        <p className="text-[10px] text-sky-300">+{relic.bonusVipXp} XP</p>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-muted)]">
            <span>
              Lifetime milestones claimed:{' '}
              <strong className="text-white">{claimedLifetimeMissions.length} / 6</strong>
            </span>
            <span>
              Total rewards:{' '}
              <strong className="font-mono text-[var(--accent-gold)]">
                {formatCredits(totalRewardsClaimedGc)}
              </strong>
            </span>
          </div>
        </section>
      </div>

      {/* Milestone Mastery Badges Wall */}
      <section
        id="insights-mastery-wall"
        className="space-y-4 rounded-2xl border border-[var(--accent-gold)]/30 bg-[var(--bg-panel)] p-5 shadow-lg"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--accent-gold)]/45 bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]">
              <Medal className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-black text-white">Milestone Mastery Badges Wall</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {masteryUnlockedCount} unlocked · {masteryClaimedCount} of {MASTERY_BADGES.length}{' '}
                permanent emblems claimed
              </p>
            </div>
          </div>
          <Link
            to="/vip#mastery-wall"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-gold)]/50 hover:text-white"
          >
            VIP Mastery Vault →
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {masteryCards.map(({ badge, progress: bp, claimed }) => (
            <article
              key={badge.id}
              className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${
                claimed
                  ? 'border-emerald-400/35 bg-emerald-500/8'
                  : bp.unlocked
                    ? 'border-[var(--accent-gold)]/60 bg-[var(--accent-gold)]/10'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`grid h-9 w-9 place-items-center rounded-xl border bg-gradient-to-br ${INSIGHTS_EMBLEM_STYLES[badge.tier]}`}
                  >
                    <InsightsMasteryIcon badge={badge} />
                  </span>
                  {claimed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Claimed
                    </span>
                  ) : bp.unlocked ? (
                    <span className="rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black uppercase text-[#00e701]">
                      Unlocked
                    </span>
                  ) : (
                    <span className="font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                      {Math.min(bp.current, bp.target)}/{bp.target}
                    </span>
                  )}
                </div>

                <h3 className="mt-2.5 text-xs font-black text-white">{badge.title}</h3>
                <p className="mt-0.5 text-[11px] leading-4 text-[var(--text-muted)]">
                  {badge.description}
                </p>

                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${bp.pct}%`,
                      backgroundColor: claimed ? '#10b981' : bp.unlocked ? '#00e701' : badge.accentHex,
                    }}
                  />
                </div>

                <div className="mt-2 flex items-center gap-1.5 font-mono text-[10px] font-black tabular-nums">
                  <span className="text-[#00e701]">+{formatCredits(badge.rewardGc)}</span>
                  <span className="text-sky-300">+{badge.vipXpReward} XP</span>
                </div>
              </div>

              <div className="mt-3">
                {claimed ? (
                  <button
                    type="button"
                    disabled
                    className="flex w-full cursor-not-allowed items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 py-1.5 text-[11px] font-black text-emerald-300"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Claimed
                  </button>
                ) : bp.unlocked ? (
                  <button
                    type="button"
                    onClick={() => handleClaimBadge(badge)}
                    className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#00e701] py-1.5 text-[11px] font-black uppercase tracking-wider text-[#04180b] transition hover:brightness-110"
                  >
                    <Gift className="h-3 w-3" />
                    Claim +{formatCredits(badge.rewardGc)}
                  </button>
                ) : (
                  <Link
                    to={badge.playRoute}
                    className="flex w-full items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] py-1.5 text-[11px] font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                  >
                    <Lock className="h-3 w-3" />
                    {badge.playLabel}
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  )
}
