import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CheckCircle2,
  Download,
  Flame,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { getFairnessState } from '../core/rng'
import { useWalletStore } from '../core/walletStore'
import type { GameSlug, LedgerEntry } from '../core/types'

type RoundFilter = 'all' | 'wins' | 'high-mult' | 'grants'

interface LedgerRoundRow {
  id: string
  kind: 'round' | 'grant' | 'other'
  createdAt: number
  gameSlug?: GameSlug
  gameTitle: string
  gameRoute?: string
  stakeGc: number
  returnGc: number
  netGc: number
  multiplier: number
  balanceAfter: number
  nonce: number | null
  meta?: Record<string, unknown>
}

function buildRoundLedger(history: readonly LedgerEntry[]): LedgerRoundRow[] {
  const rows: LedgerRoundRow[] = []
  let pending: {
    id: string
    createdAt: number
    game?: GameSlug
    stakeGc: number
    balanceAfter: number
    meta?: Record<string, unknown>
  } | null = null
  let roundCounter = 0

  const flushPendingLoss = () => {
    if (!pending) return
    roundCounter += 1
    const meta = pending.game ? catalogBySlug[pending.game] : undefined
    const rawNonce = Number(pending.meta?.nonce)
    rows.push({
      id: pending.id,
      kind: 'round',
      createdAt: pending.createdAt,
      gameSlug: pending.game,
      gameTitle: meta?.title ?? pending.game ?? 'Practice Round',
      gameRoute: meta?.route,
      stakeGc: pending.stakeGc,
      returnGc: 0,
      netGc: round2(-pending.stakeGc),
      multiplier: 0,
      balanceAfter: pending.balanceAfter,
      nonce: Number.isFinite(rawNonce) && rawNonce > 0 ? Math.floor(rawNonce) : roundCounter,
      meta: pending.meta,
    })
    pending = null
  }

  for (const entry of history) {
    if (entry.kind === 'stake') {
      flushPendingLoss()
      pending = {
        id: entry.id,
        createdAt: entry.createdAt,
        game: entry.game,
        stakeGc: round2(Math.abs(entry.amount)),
        balanceAfter: entry.balanceAfter,
        meta: entry.meta,
      }
    } else if (entry.kind === 'return') {
      roundCounter += 1
      const slug = entry.game ?? pending?.game
      const stakeGc = pending?.stakeGc ?? 0
      const returnGc = round2(Math.max(0, entry.amount))
      const netGc = round2(returnGc - stakeGc)
      const metaMult = Number(entry.meta?.multiplier)
      const multiplier =
        Number.isFinite(metaMult) && metaMult > 0
          ? round2(metaMult)
          : stakeGc > 0
            ? round2(returnGc / stakeGc)
            : 0
      const rawNonce = Number(entry.meta?.nonce ?? pending?.meta?.nonce)
      const meta = slug ? catalogBySlug[slug] : undefined
      rows.push({
        id: entry.id,
        kind: 'round',
        createdAt: entry.createdAt,
        gameSlug: slug,
        gameTitle: meta?.title ?? slug ?? 'Practice Return',
        gameRoute: meta?.route,
        stakeGc,
        returnGc,
        netGc,
        multiplier,
        balanceAfter: entry.balanceAfter,
        nonce: Number.isFinite(rawNonce) && rawNonce > 0 ? Math.floor(rawNonce) : roundCounter,
        meta: entry.meta,
      })
      pending = null
    } else {
      flushPendingLoss()
      rows.push({
        id: entry.id,
        kind: entry.kind === 'practice-credit' ? 'grant' : 'other',
        createdAt: entry.createdAt,
        gameSlug: entry.game,
        gameTitle:
          entry.kind === 'practice-credit'
            ? entry.meta?.milestoneId
              ? 'Milestone Practice Grant'
              : 'Virtual Practice Grant'
            : entry.kind === 'reset'
              ? 'Balance Reset'
              : 'Ledger Adjustment',
        stakeGc: 0,
        returnGc: round2(Math.max(0, entry.amount)),
        netGc: round2(entry.amount),
        multiplier: 0,
        balanceAfter: entry.balanceAfter,
        nonce: null,
        meta: entry.meta,
      })
    }
  }
  flushPendingLoss()
  return rows.reverse()
}

export default function ActivityPage() {
  const history = useWalletStore((s) => s.history)
  const [filter, setFilter] = useState<RoundFilter>('all')
  const [gameFilter, setGameFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [inspectedRow, setInspectedRow] = useState<LedgerRoundRow | null>(null)

  const fairness = useMemo(() => getFairnessState(), [])
  const allRows = useMemo(() => buildRoundLedger(history), [history])

  const playedGames = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of allRows) {
      if (row.gameSlug) map.set(row.gameSlug, row.gameTitle)
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]))
  }, [allRows])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allRows.filter((row) => {
      if (filter === 'wins' && !(row.kind === 'round' && row.returnGc > row.stakeGc && row.returnGc > 0)) {
        return false
      }
      if (filter === 'high-mult' && !(row.kind === 'round' && row.multiplier >= 3)) {
        return false
      }
      if (filter === 'grants' && row.kind !== 'grant') {
        return false
      }
      if (gameFilter !== 'all' && row.gameSlug !== gameFilter) {
        return false
      }
      if (q) {
        const hay = `${row.gameTitle} ${row.gameSlug ?? ''} ${row.nonce ?? ''} ${row.kind}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allRows, filter, gameFilter, query])

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(filteredRows, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'gampo-provably-fair-ledger.json'
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.22em] text-violet-300">
            <ShieldCheck className="h-4 w-4" />
            Provably-Fair Round Ledger
          </div>
          <h1 className="mt-1.5 text-3xl font-black tracking-tight text-white">
            Activity & Nonce Verifier
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Filter every round by wins, high multipliers, or game slug and inspect nonce & return GC.
          </p>
        </div>

        <button
          type="button"
          onClick={exportJson}
          className="inline-flex items-center gap-2 rounded-xl border border-violet-300/40 bg-violet-500/15 px-4 py-2.5 text-xs font-black text-violet-100 transition hover:bg-violet-500/25"
        >
          <Download className="h-4 w-4" />
          Export Ledger JSON
        </button>
      </header>

      {/* Filter Toolbar */}
      <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Quick Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'wins', label: 'Wins' },
                { id: 'high-mult', label: 'High Multipliers (3×+)' },
                { id: 'grants', label: 'Practice Grants' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-extrabold transition ${
                  filter === pill.id
                    ? 'border-[#00e701] bg-[#00e701]/15 text-[#00e701]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                {pill.id === 'high-mult' && <Flame className="h-3.5 w-3.5 text-[var(--accent-gold)]" />}
                {pill.label}
              </button>
            ))}
          </div>

          {/* Search + Game Select */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search game slug or nonce…"
                className="w-52 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] py-1.5 pl-8 pr-3 text-xs text-white outline-none placeholder:text-[var(--text-muted)] focus:border-[#00e701]"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <select
                aria-label="Filter by game"
                value={gameFilter}
                onChange={(e) => setGameFilter(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-[#00e701]"
              >
                <option value="all">All Games ({playedGames.length})</option>
                {playedGames.map(([slug, title]) => (
                  <option key={slug} value={slug}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Inline Provably-Fair Nonce Verification Card */}
        {inspectedRow && (
          <div className="rounded-xl border border-[#00e701]/45 bg-[#00e701]/10 p-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 font-black text-[#00e701]">
                <CheckCircle2 className="h-4 w-4" />
                <span>Round Verification Receipt · {inspectedRow.gameTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setInspectedRow(null)}
                aria-label="Close verification receipt"
                className="text-[var(--text-secondary)] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Nonce</span>
                <strong className="font-mono text-white">#{inspectedRow.nonce ?? '—'}</strong>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Client Seed</span>
                <strong className="block truncate font-mono text-white">
                  {fairness.clientSeed || 'local-session'}
                </strong>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Multiplier</span>
                <strong className="font-mono text-[var(--accent-gold)]">
                  {inspectedRow.multiplier > 0 ? formatMultiplier(inspectedRow.multiplier) : '0.00x'}
                </strong>
              </div>
              <div className="rounded-lg bg-[var(--bg-canvas)]/80 p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Return GC</span>
                <strong className="font-mono text-[#00e701]">
                  {formatCredits(inspectedRow.returnGc)}
                </strong>
              </div>
            </div>
          </div>
        )}

        {/* Ledger Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead className="border-b border-[var(--border)] text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-3 py-3">Time</th>
                <th className="px-3 py-3">Game / Event</th>
                <th className="px-3 py-3 text-right">Stake</th>
                <th className="px-3 py-3 text-right">Multiplier</th>
                <th className="px-3 py-3 text-right">Return GC</th>
                <th className="px-3 py-3 text-right">Balance After</th>
                <th className="px-3 py-3 text-right">Fairness</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]/50">
              {filteredRows.map((row) => {
                const isWin = row.kind === 'round' && row.returnGc > row.stakeGc && row.returnGc > 0
                return (
                  <tr
                    key={row.id}
                    className="text-[var(--text-secondary)] transition hover:bg-[var(--bg-canvas)]/60"
                  >
                    <td className="px-3 py-3 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(row.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="px-3 py-3">
                      {row.gameRoute ? (
                        <Link
                          to={row.gameRoute}
                          className="font-bold text-white transition hover:text-[#00e701]"
                        >
                          {row.gameTitle}
                        </Link>
                      ) : (
                        <span className="font-bold text-violet-200">{row.gameTitle}</span>
                      )}
                      {row.gameSlug && (
                        <span className="ml-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                          /{row.gameSlug}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {row.stakeGc > 0 ? formatCredits(row.stakeGc) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {row.kind === 'round' ? (
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 font-black ${
                            row.multiplier >= 3
                              ? 'bg-[var(--accent-gold)]/20 text-[var(--accent-gold)]'
                              : isWin
                                ? 'bg-[#00e701]/15 text-[#00e701]'
                                : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                          }`}
                        >
                          {formatMultiplier(row.multiplier)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono font-black tabular-nums ${
                        row.returnGc > 0 ? 'text-[#00e701]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {row.returnGc > 0 ? `+${formatCredits(row.returnGc)}` : '0 GC'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-white tabular-nums">
                      {formatCredits(row.balanceAfter)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {row.nonce !== null ? (
                        <button
                          type="button"
                          onClick={() => setInspectedRow(row)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[10px] font-bold text-slate-200 transition hover:border-[#00e701] hover:text-[#00e701]"
                        >
                          <ShieldCheck className="h-3 w-3" />#{row.nonce}
                        </button>
                      ) : (
                        <span className="text-[10px] text-[var(--text-muted)]">Grant</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {filteredRows.length === 0 && (
            <div className="py-12 text-center text-xs text-[var(--text-muted)]">
              No ledger entries match your current filters.
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-muted)]">
          <span>
            Showing {filteredRows.length} of {allRows.length} ledger rows
          </span>
          <span>Local provably-fair virtual ledger</span>
        </div>
      </section>
    </main>
  )
}
