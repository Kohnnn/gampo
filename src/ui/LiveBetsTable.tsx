import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Flame, Sparkles, Trophy, User } from 'lucide-react'
import { GAME_CATALOG, catalogBySlug } from '../core/catalog'
import { formatCredits, round2 } from '../core/format'
import { nextFloat, nextInt } from '../core/rng'
import { walletStore } from '../core/walletStore'
import type { GameSlug, LedgerEntry } from '../core/types'

export type LiveFeedTab = 'all' | 'high' | 'lucky' | 'my'

export interface LiveBetsTableProps {
  currentGame?: GameSlug
  maxRows?: number
}

interface FeedRow {
  id: string
  gameSlug: GameSlug
  gameTitle: string
  gameRoute: string
  gameAccent: string
  player: string
  isUser: boolean
  createdAt: number
  stake: number
  multiplier: number
  payout: number
}

const SIM_PLAYERS = [
  'Atlas',
  'Mira',
  'Nova',
  'Sable',
  'Orion',
  'Juno',
  'Kestrel',
  'Lyra',
  'Vega',
  'Solis',
  'Rowan',
  'Cyrus',
]

const STAKE_PRESETS = [5, 10, 15, 25, 50, 75, 100, 150, 250, 500]

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function deriveUserRounds(history: LedgerEntry[]): FeedRow[] {
  const rows: FeedRow[] = []
  let pending: { id: string; amount: number; game?: GameSlug; createdAt: number } | null = null

  for (const entry of history) {
    if (entry.kind === 'stake') {
      if (pending) {
        const gameInfo = (pending.game && catalogBySlug[pending.game]) || catalogBySlug.crash
        rows.push({
          id: `user-${pending.id}`,
          gameSlug: gameInfo.slug,
          gameTitle: gameInfo.title,
          gameRoute: gameInfo.route,
          gameAccent: gameInfo.accent,
          player: 'You',
          isUser: true,
          createdAt: pending.createdAt,
          stake: pending.amount,
          multiplier: 0,
          payout: 0,
        })
      }
      pending = {
        id: entry.id,
        amount: Math.abs(entry.amount),
        game: entry.game,
        createdAt: entry.createdAt,
      }
    } else if (entry.kind === 'return') {
      const slug = entry.game ?? pending?.game ?? 'crash'
      const gameInfo = catalogBySlug[slug] ?? catalogBySlug.crash
      const stake = pending?.amount ?? Math.max(1, round2(entry.amount))
      const payout = round2(entry.amount)
      const metaMult = Number(entry.meta?.multiplier)
      const multiplier =
        Number.isFinite(metaMult) && metaMult > 0
          ? round2(metaMult)
          : stake > 0
            ? round2(payout / stake)
            : 0

      rows.push({
        id: `user-${entry.id}`,
        gameSlug: gameInfo.slug,
        gameTitle: gameInfo.title,
        gameRoute: gameInfo.route,
        gameAccent: gameInfo.accent,
        player: 'You',
        isUser: true,
        createdAt: entry.createdAt,
        stake,
        multiplier,
        payout,
      })
      pending = null
    }
  }

  if (pending) {
    const gameInfo = (pending.game && catalogBySlug[pending.game]) || catalogBySlug.crash
    rows.push({
      id: `user-${pending.id}`,
      gameSlug: gameInfo.slug,
      gameTitle: gameInfo.title,
      gameRoute: gameInfo.route,
      gameAccent: gameInfo.accent,
      player: 'You',
      isUser: true,
      createdAt: pending.createdAt,
      stake: pending.amount,
      multiplier: 0,
      payout: 0,
    })
  }

  return rows.reverse()
}

function makeSimulatedRow(currentGame?: GameSlug, offsetMs = 0, forceHigh = false): FeedRow {
  const useCurrent = currentGame && nextFloat('livefeed:current') < 0.35
  const game =
    (useCurrent && catalogBySlug[currentGame]) ||
    GAME_CATALOG[nextInt('livefeed:game', GAME_CATALOG.length)]

  const player = SIM_PLAYERS[nextInt('livefeed:player', SIM_PLAYERS.length)]
  const stake = STAKE_PRESETS[nextInt('livefeed:stake', STAKE_PRESETS.length)]
  const roll = nextFloat('livefeed:outcome')

  let multiplier = 0
  if (forceHigh) {
    multiplier = round2(3.2 + nextFloat('livefeed:highmult') * 24.5)
  } else if (roll < 0.36) {
    multiplier = 0
  } else if (roll < 0.72) {
    multiplier = round2(1.15 + nextFloat('livefeed:lowmult') * 1.65)
  } else if (roll < 0.91) {
    multiplier = round2(2.8 + nextFloat('livefeed:midmult') * 4.5)
  } else {
    multiplier = round2(7.5 + nextFloat('livefeed:bigmult') * 32)
  }

  const payout = round2(stake * multiplier)

  return {
    id: `sim-${Date.now()}-${offsetMs}-${nextInt('livefeed:id', 100000)}`,
    gameSlug: game.slug,
    gameTitle: game.title,
    gameRoute: game.route,
    gameAccent: game.accent,
    player,
    isUser: false,
    createdAt: Date.now() - offsetMs,
    stake,
    multiplier,
    payout,
  }
}

function seedSimulatedRows(currentGame?: GameSlug): FeedRow[] {
  const rows: FeedRow[] = []
  for (let i = 0; i < 16; i += 1) {
    // Seed a few high-multiplier rounds so High Multipliers & Lucky Hits tabs are immediately populated
    const forceHigh = i === 2 || i === 5 || i === 9 || i === 13
    rows.push(makeSimulatedRow(currentGame, i * 4200, forceHigh))
  }
  return rows
}

const TABS: ReadonlyArray<{ id: LiveFeedTab; label: string }> = [
  { id: 'all', label: 'All Rounds' },
  { id: 'high', label: 'High Multipliers' },
  { id: 'lucky', label: 'Lucky Hits' },
  { id: 'my', label: 'My Rounds' },
]

export function LiveBetsTable({ currentGame, maxRows = 12 }: LiveBetsTableProps = {}) {
  const history = walletStore((s) => s.history)
  const [tab, setTab] = useState<LiveFeedTab>('all')
  const [simRows, setSimRows] = useState<FeedRow[]>(() => seedSimulatedRows(currentGame))

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSimRows((prev) => [makeSimulatedRow(currentGame, 0, false), ...prev].slice(0, 28))
    }, 3400)
    return () => window.clearInterval(timer)
  }, [currentGame])

  const userRows = useMemo(() => deriveUserRounds(history), [history])

  const visibleRows = useMemo(() => {
    if (tab === 'my') {
      return userRows.slice(0, maxRows)
    }
    const blended = [...userRows.slice(0, 8), ...simRows].sort((a, b) => b.createdAt - a.createdAt)
    if (tab === 'high') {
      return blended.filter((row) => row.multiplier >= 3).slice(0, maxRows)
    }
    if (tab === 'lucky') {
      return blended
        .filter((row) => row.multiplier >= 5 || row.payout >= 250)
        .slice(0, maxRows)
    }
    return blended.slice(0, maxRows)
  }, [maxRows, simRows, tab, userRows])

  return (
    <section
      aria-label="Live practice rounds feed"
      className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-[var(--shadow-sm)]"
    >
      {/* Header Tabs Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2.5 sm:px-4">
        <div
          role="tablist"
          aria-label="Practice rounds filter"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-canvas)] p-1"
        >
          {TABS.map((item) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.id === 'high' && <Flame className="h-3.5 w-3.5 text-[var(--accent-gold)]" />}
                {item.id === 'lucky' && <Trophy className="h-3.5 w-3.5 text-[var(--accent-primary)]" />}
                {item.id === 'my' && <User className="h-3.5 w-3.5 text-[var(--accent-secondary)]" />}
                <span>{item.label}</span>
                {item.id === 'my' && userRows.length > 0 && (
                  <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-primary)] tabular-nums">
                    {userRows.length}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="hidden items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)] md:flex">
          <span className="h-2 w-2 rounded-full bg-[var(--accent-primary)]" aria-hidden="true" />
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" />
          <span>Live Practice Feed · Virtual GC</span>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--bg-canvas)]/60 text-[11px] font-bold tracking-wide text-[var(--text-muted)] uppercase">
              <th className="px-4 py-2.5">Game</th>
              <th className="px-3 py-2.5">Player</th>
              <th className="px-3 py-2.5">Time</th>
              <th className="px-3 py-2.5 text-right">Practice Stake</th>
              <th className="px-3 py-2.5 text-right">Multiplier</th>
              <th className="px-4 py-2.5 text-right">Practice Payout</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]/45">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-xs text-[var(--text-muted)]">
                  {tab === 'my'
                    ? 'Complete a practice round to see your personal round history here.'
                    : 'Waiting for practice rounds…'}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const isWin = row.payout > 0 && row.multiplier >= 1
                const isBig = row.multiplier >= 5
                return (
                  <tr
                    key={row.id}
                    className={`transition-colors hover:bg-[var(--bg-surface)]/70 ${
                      row.isUser
                        ? 'bg-[var(--accent-primary)]/[0.06]'
                        : idx % 2 === 1
                          ? 'bg-[var(--bg-canvas)]/35'
                          : 'bg-transparent'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-bold text-[var(--text-primary)]">
                      <Link
                        to={row.gameRoute}
                        className="inline-flex items-center gap-2 transition hover:text-[var(--accent-primary)]"
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: row.gameAccent }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{row.gameTitle}</span>
                      </Link>
                    </td>

                    <td className="px-3 py-2.5">
                      {row.isUser ? (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-primary)]/15 px-2 py-0.5 text-[11px] font-extrabold text-[var(--accent-primary)]">
                          You
                        </span>
                      ) : (
                        <span className="font-semibold text-[var(--text-secondary)]">{row.player}</span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {formatTime(row.createdAt)}
                    </td>

                    <td className="px-3 py-2.5 text-right font-semibold text-[var(--text-secondary)] tabular-nums">
                      {formatCredits(row.stake)}
                    </td>

                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-extrabold ${
                          isBig
                            ? 'bg-[var(--accent-gold)]/15 text-[var(--accent-gold)]'
                            : isWin
                              ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                              : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                        }`}
                      >
                        {row.multiplier.toFixed(2)}×
                      </span>
                    </td>

                    <td
                      className={`px-4 py-2.5 text-right font-extrabold tabular-nums ${
                        isWin ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isWin ? formatCredits(row.payout) : '0.00 GC'}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default LiveBetsTable
