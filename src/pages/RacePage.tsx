import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Crown, Flame, Medal, Sparkles, Timer, Trophy } from 'lucide-react'
import { GAME_CATALOG } from '../core/catalog'
import { formatCredits, round2 } from '../core/format'
import { useWalletStore } from '../core/walletStore'
import { getUtcDayKey } from '../core/progressionStore'

interface RaceCompetitor {
  id: string
  name: string
  wageredGc: number
  favGameTitle: string
  favGameRoute: string
  streak: number
  isYou: boolean
}

const COMPETITOR_NAMES = [
  'Kestrel',
  'Vipera',
  'Atlas',
  'Solstice',
  'Miko',
  'Orion',
  'Sable',
  'Juno',
  'Nyx',
  'Lumen',
  'Cipher',
  'Nova',
  'Zephyr',
  'Cobalt',
  'Helios',
  'Valkyrie',
  'Echo',
  'Rune',
  'Aegis',
] as const

const RACE_PRIZES_GC: readonly number[] = [
  15_000, // #1
  10_000, // #2
  6_000, // #3
  3_500, // #4
  2_500, // #5
  2_000, // #6
  1_600, // #7
  1_300, // #8
  1_100, // #9
  1_000, // #10
  800, // #11
  750, // #12
  700, // #13
  650, // #14
  600, // #15
  550, // #16
  500, // #17
  500, // #18
  475, // #19
  475, // #20
]

const TOTAL_RACE_POOL_GC = RACE_PRIZES_GC.reduce((sum, p) => sum + p, 0)

function deterministicHashStr(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

function getMsUntilNextUtcMidnight(nowMs: number): number {
  const now = new Date(nowMs)
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0,
  )
  return Math.max(0, nextMidnight - nowMs)
}

function formatHms(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export default function RacePage() {
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const dayKey = getUtcDayKey(nowMs)
  const countdownText = formatHms(getMsUntilNextUtcMidnight(nowMs))

  const leaderboard = useMemo(() => {
    // Deterministically seeded tiered volumes from ~450 GC up to ~28,000 GC so the player can climb right away
    const baseLadder = [
      24_500, 19_200, 15_400, 12_100, 9_800, 8_200, 6_900, 5_750, 4_800, 3_950,
      3_200, 2_650, 2_100, 1_650, 1_250, 920, 680, 450, 240,
    ]

    const bots: RaceCompetitor[] = COMPETITOR_NAMES.map((name, idx) => {
      const h = deterministicHashStr(`gampo-race:${dayKey}:${name}:${idx}`)
      const jitterPct = ((h % 19) - 9) / 100 // -9% to +9% deterministic daily variation
      const wageredGc = round2(Math.max(100, baseLadder[idx] * (1 + jitterPct)))
      const favGame = GAME_CATALOG[h % GAME_CATALOG.length]
      const streak = (h % 9) + 1
      return {
        id: `bot-${name.toLowerCase()}`,
        name,
        wageredGc,
        favGameTitle: favGame.title,
        favGameRoute: favGame.route,
        streak,
        isYou: false,
      }
    })

    const playerRow: RaceCompetitor = {
      id: 'you',
      name: 'You',
      wageredGc: round2(Math.max(0, totalWagered)),
      favGameTitle: 'Active Practice',
      favGameRoute: '/slots',
      streak: Math.max(1, Math.min(12, Math.floor(totalWagered / 250) + 1)),
      isYou: true,
    }

    return [...bots, playerRow].sort((a, b) => b.wageredGc - a.wageredGc)
  }, [dayKey, totalWagered])

  const podium = leaderboard.slice(0, 3)
  const restRows = leaderboard.slice(3, 20)
  const yourRankIndex = leaderboard.findIndex((row) => row.isYou)
  const yourRank = yourRankIndex + 1
  const yourPrizeGc = yourRankIndex >= 0 && yourRankIndex < RACE_PRIZES_GC.length
    ? RACE_PRIZES_GC[yourRankIndex]
    : 0
  const nextAbove = yourRankIndex > 0 ? leaderboard[yourRankIndex - 1] : null
  const gcToOvertake = nextAbove
    ? round2(Math.max(0, nextAbove.wageredGc - totalWagered + 1))
    : 0
  const leaderWagered = Math.max(1, leaderboard[0]?.wageredGc ?? 1)

  const podiumVisualOrder = [
    { rank: 2, entry: podium[1], ring: 'border-slate-300/60', glow: 'shadow-[0_0_28px_rgba(203,213,225,0.15)]', color: '#cbd5e1', badge: '#2 SILVER' },
    { rank: 1, entry: podium[0], ring: 'border-[#f5c451]/80', glow: 'shadow-[0_0_36px_rgba(245,196,81,0.28)]', color: '#f5c451', badge: '#1 GOLD' },
    { rank: 3, entry: podium[2], ring: 'border-amber-600/65', glow: 'shadow-[0_0_26px_rgba(217,119,6,0.18)]', color: '#d98a4e', badge: '#3 BRONZE' },
  ]

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      {/* 24h Race Hero Banner */}
      <header className="relative overflow-hidden rounded-3xl border border-[#f5c451]/35 bg-[radial-gradient(ellipse_at_top,rgba(245,196,81,0.18),transparent_58%),var(--bg-panel)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#f5c451]/45 bg-[#f5c451]/12 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-[#f5c451]">
              <Trophy className="h-3.5 w-3.5" />
              24h Practice Wager Race
            </div>
            <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
              {formatCredits(TOTAL_RACE_POOL_GC)} Virtual Race Pool
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
              Every virtual practice wager moves you up the live Top-20 standings. Outpace 19
              deterministic simulator competitors before the daily UTC reset clock hits zero!
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-2xl border border-[#f5c451]/35 bg-[var(--bg-canvas)]/85 px-5 py-4 text-center">
              <div className="flex items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-[#f5c451]">
                <Timer className="h-3.5 w-3.5" />
                Race Resets In
              </div>
              <p className="mt-1.5 font-mono text-2xl font-black text-white tabular-nums">
                {countdownText}
              </p>
              <p className="text-[10px] text-[var(--text-muted)]">UTC Daily Cycle · {dayKey}</p>
            </div>

            <div className="rounded-2xl border border-[#00e701]/40 bg-[#00e701]/10 px-5 py-4 text-center">
              <div className="text-[10px] font-black uppercase tracking-widest text-[#00e701]">
                Your Position
              </div>
              <p className="mt-1.5 font-mono text-2xl font-black text-white tabular-nums">
                #{yourRank}
              </p>
              <p className="text-[10px] font-bold text-[#00e701] tabular-nums">
                Est. {formatCredits(yourPrizeGc)}
              </p>
            </div>
          </div>
        </div>

        {/* Player Climb Telemetry Strip */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Your Volume:{' '}
              <strong className="font-mono text-white tabular-nums">
                {formatCredits(totalWagered)}
              </strong>
            </span>
            {nextAbove ? (
              <span className="text-[var(--text-secondary)]">
                Need{' '}
                <strong className="font-mono text-[#00e701] tabular-nums">
                  +{formatCredits(gcToOvertake)}
                </strong>{' '}
                to pass <strong className="text-white">{nextAbove.name}</strong> (#{yourRank - 1})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-black text-[#f5c451]">
                <Crown className="h-3.5 w-3.5" />
                You hold #1 overall!
              </span>
            )}
          </div>
          <Link
            to="/slots"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-3 py-1.5 text-xs font-black text-[#04180b] transition hover:brightness-110"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Climb Leaderboard
          </Link>
        </div>
      </header>

      {/* Glowing #1 / #2 / #3 Podium Cards */}
      <section className="grid gap-4 md:grid-cols-3 md:items-end">
        {podiumVisualOrder.map(({ rank, entry, ring, glow, color, badge }) => {
          if (!entry) return null
          const prizeGc = RACE_PRIZES_GC[rank - 1] ?? 0
          const isFirst = rank === 1
          return (
            <article
              key={entry.id}
              className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-panel)] p-5 transition ${ring} ${glow} ${
                isFirst ? 'md:-translate-y-2 md:py-7' : ''
              } ${entry.isYou ? 'ring-2 ring-[#00e701]' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wider"
                  style={{ backgroundColor: `${color}22`, color }}
                >
                  {isFirst ? <Crown className="h-3.5 w-3.5" /> : <Medal className="h-3.5 w-3.5" />}
                  {badge}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                  <Flame className="h-3.5 w-3.5" />
                  {entry.streak}× streak
                </span>
              </div>

              <div className="mt-4">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-xl font-black text-white">{entry.name}</h2>
                  {entry.isYou && (
                    <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[10px] font-black uppercase text-[#04180b]">
                      YOU
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Top game:{' '}
                  <Link
                    to={entry.favGameRoute}
                    className="font-semibold text-[var(--text-secondary)] hover:text-[#00e701]"
                  >
                    {entry.favGameTitle}
                  </Link>
                </p>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Wagered
                  </span>
                  <strong className="font-mono text-sm font-black text-white tabular-nums">
                    {formatCredits(entry.wageredGc)}
                  </strong>
                </div>
                <div className="text-right">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Virtual Prize
                  </span>
                  <strong className="font-mono text-sm font-black tabular-nums" style={{ color }}>
                    +{formatCredits(prizeGc)}
                  </strong>
                </div>
              </div>
            </article>
          )
        })}
      </section>

      {/* #4–#20 Live Standings Table */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-[#f5c451]" />
            <h2 className="text-base font-black text-white">Live Standings (#4 – #20)</h2>
          </div>
          <span className="text-xs font-semibold text-[var(--text-muted)]">
            Top 20 earn virtual GC practice awards
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3">Rank</th>
                <th className="px-4 py-3">Player</th>
                <th className="px-4 py-3">Favorite Game</th>
                <th className="px-4 py-3">Practice Volume</th>
                <th className="px-5 py-3 text-right">Virtual Prize</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]/60">
              {restRows.map((row, idx) => {
                const rank = idx + 4
                const prizeGc = RACE_PRIZES_GC[rank - 1] ?? 0
                const barPct = Math.min(100, Math.max(4, (row.wageredGc / leaderWagered) * 100))
                return (
                  <tr
                    key={row.id}
                    className={`transition ${
                      row.isYou
                        ? 'bg-[#00e701]/12 font-bold text-white'
                        : 'hover:bg-[var(--bg-surface)]/50'
                    }`}
                  >
                    <td className="px-5 py-3.5 font-mono text-sm font-black text-[var(--text-secondary)] tabular-nums">
                      #{rank}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className={row.isYou ? 'font-black text-[#00e701]' : 'font-bold text-white'}>
                          {row.name}
                        </span>
                        {row.isYou && (
                          <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black uppercase text-[#04180b]">
                            YOU
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <Link
                        to={row.favGameRoute}
                        className="text-[var(--text-secondary)] transition hover:text-[#00e701]"
                      >
                        {row.favGameTitle}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="w-28 font-mono font-bold text-white tabular-nums">
                          {formatCredits(row.wageredGc)}
                        </span>
                        <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-[var(--bg-canvas)] sm:block">
                          <div
                            className={`h-full rounded-full ${
                              row.isYou ? 'bg-[#00e701]' : 'bg-gradient-to-r from-[#f5c451] to-amber-500'
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-black text-[var(--accent-gold)] tabular-nums">
                      +{formatCredits(prizeGc)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
