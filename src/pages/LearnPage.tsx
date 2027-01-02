import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Crown,
  Info,
  Play,
  Search,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { playSound } from '../core/audio'
import { catalog } from '../core/catalog'
import { formatPct } from '../core/format'

const concepts = [
  [
    'House Edge',
    'The long-run mathematical percentage retained by the game paytable. A smaller edge means higher average Virtual GC return per round.',
  ],
  [
    'Expected Value',
    'Multiply each outcome by its probability and sum the results. Expected value describes a long-run mathematical average, not a guarantee for any single round.',
  ],
  [
    'Variance & Volatility',
    'Variance measures how widely round outcomes spread around the average. High-volatility cabinets deliver rarer, much larger peak multiplier spikes.',
  ],
  [
    'Kelly Sizing',
    'Kelly staking links edge and payout odds to a conservative fraction of your Virtual GC balance to manage bankroll swings across long sessions.',
  ],
  [
    'RTP (Return to Player)',
    'The theoretical percentage returned over millions of rounds. RTP and house edge sum to 100%, so 99% RTP corresponds to a 1% house edge.',
  ],
] as const

export default function LearnPage() {
  const [selectedSlug, setSelectedSlug] = useState(catalog[0].slug)
  const [search, setSearch] = useState('')

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return catalog
    return catalog.filter((game) =>
      `${game.title} ${game.category} ${game.engine} ${game.subtitle}`.toLowerCase().includes(q),
    )
  }, [search])

  const selected = useMemo(
    () => catalog.find((game) => game.slug === selectedSlug) ?? catalog[0],
    [selectedSlug],
  )

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 overflow-x-clip px-3 py-6 text-[var(--text-primary)] sm:px-6 sm:py-8 lg:px-8">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0d1421] px-3 py-1.5 text-xs font-bold text-white/70 transition hover:border-[#f5c451]/45 hover:text-[#f5c451]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Lobby
        </Link>
      </div>

      {/* Luxury Dark-Gold Header */}
      <header className="rounded-3xl border border-[#f5c451]/25 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.09),transparent_55%),#0d1421] p-5 shadow-[0_20px_50px_rgba(0,0,0,0.42)] sm:p-8">
        <p className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.24em] text-[#f5c451]">
          <Crown className="h-3.5 w-3.5" />
          Casino Math &amp; Odds Academy
        </p>
        <h1 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-4xl">
          Learn the Mechanics
        </h1>
        <p className="mt-2.5 max-w-3xl text-xs leading-5 text-white/65 sm:text-sm sm:leading-6">
          Inspect the exact RTP, house edge, and probability mechanics behind all {catalog.length}{' '}
          GamPo Virtual GC games. Pick any title to review its paytable model.
        </p>
      </header>

      <section className="grid gap-5 lg:grid-cols-[1.05fr_1.5fr]">
        {/* Game Catalog Selector */}
        <div className="rounded-2xl border border-white/10 bg-[#0d1421]/90 p-3.5 sm:p-4">
          <div className="mb-3 flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-white">
              <BookOpen size={16} className="text-[#f5c451]" />
              Game Catalog
            </div>
            <span className="rounded-md bg-[#070b12] px-2 py-0.5 font-mono text-[10px] font-bold text-[#f5c451] tabular-nums">
              {filteredCatalog.length} / {catalog.length}
            </span>
          </div>

          <label className="mb-3 flex items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3 py-2 focus-within:border-[#f5c451]/60">
            <Search className="h-3.5 w-3.5 shrink-0 text-white/40" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter games…"
              className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/35"
            />
          </label>

          <div className="grid max-h-[30rem] gap-1 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-1">
            {filteredCatalog.map((game) => {
              const active = selected.slug === game.slug
              return (
                <button
                  type="button"
                  key={game.slug}
                  onClick={() => {
                    playSound('click')
                    setSelectedSlug(game.slug)
                  }}
                  className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition ${
                    active
                      ? 'border border-[#f5c451]/45 bg-[#f5c451]/14 text-white'
                      : 'border border-transparent text-white/65 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-extrabold">{game.title}</span>
                    <span className="mt-0.5 block truncate text-[10px] capitalize text-white/45">
                      {game.category} · {game.engine}
                    </span>
                  </span>
                  <ChevronRight
                    size={15}
                    className={`shrink-0 ${active ? 'text-[#f5c451]' : 'text-white/25'}`}
                  />
                </button>
              )
            })}
          </div>
        </div>

        {/* Selected Game Math Breakdown + Core Concepts */}
        <div className="min-w-0 space-y-4">
          <article className="rounded-2xl border border-[#f5c451]/30 bg-[linear-gradient(135deg,rgba(245,196,81,0.08),rgba(0,231,1,0.04)),#0d1421] p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#f5c451]">
                  Selected Paytable Model
                </p>
                <h2 className="mt-1.5 text-xl font-black text-white sm:text-2xl">
                  {selected.title}
                </h2>
                <p className="mt-1 text-xs leading-5 text-white/60 sm:text-sm">
                  {selected.subtitle}
                </p>
              </div>
              <Link
                to={selected.route}
                onClick={() => playSound('click')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#f5c451] to-amber-500 px-3.5 py-2 text-xs font-black text-[#090d14] shadow-[0_0_16px_rgba(245,196,81,0.28)] transition hover:brightness-110"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Play Game
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <p className="mt-4 text-xs leading-6 text-white/75 sm:text-sm">
              {selected.probabilitySummary}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-white/10 bg-[#070b12]/80 p-3.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-white/45">
                  Model RTP
                </p>
                <p className="mt-1 font-mono text-xl font-black text-[#00e701] tabular-nums sm:text-2xl">
                  {formatPct(selected.rtpPct)}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#070b12]/80 p-3.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-white/45">
                  House Edge
                </p>
                <p className="mt-1 font-mono text-xl font-black text-[#f5c451] tabular-nums sm:text-2xl">
                  {formatPct(selected.houseEdgePct)}
                </p>
              </div>
              <div className="col-span-2 rounded-xl border border-white/10 bg-[#070b12]/80 p-3.5 sm:col-span-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-white/45">
                  Category
                </p>
                <p className="mt-1 text-base font-black capitalize text-white sm:text-lg">
                  {selected.category}
                </p>
              </div>
            </div>
          </article>

          <div className="grid gap-3 sm:grid-cols-2">
            {concepts.map(([title, body], index) => (
              <article
                key={title}
                className="rounded-2xl border border-white/10 bg-[#0d1421]/85 p-4"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#f5c451]/35 bg-[#f5c451]/15 font-mono text-xs font-black text-[#f5c451]">
                    {index + 1}
                  </span>
                  <h3 className="text-sm font-black text-white">{title}</h3>
                </div>
                <p className="mt-2.5 text-xs leading-5 text-white/60">{body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-[#0d1421]/80 p-4 text-xs leading-5 text-white/60 sm:items-center sm:text-sm">
        <Info size={18} className="mt-0.5 shrink-0 text-[#f5c451] sm:mt-0" />
        <span>
          All figures reflect theoretical Virtual GC paytable models. Short-run sessions naturally vary widely from long-run averages.
        </span>
      </div>
    </main>
  )
}
