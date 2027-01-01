import { useMemo, useState } from 'react'
import { ArrowLeft, Flame, Search, Sparkles, Star, X, Zap } from 'lucide-react'
import { Link } from 'react-router-dom'
import { catalog, type CatalogEntry } from '../core/catalog'
import { playSound } from '../core/audio'
import { walletStore } from '../core/walletStore'
import {
  SLOT_TEMPLATES,
  type SlotSignatureMechanic,
  type SlotTemplate,
  type SlotVolatility,
} from '../engines/slot/slotTemplates'
import { PracticeJackpotBar } from '../ui/PracticeJackpotBar'

type SignatureFilterId =
  | 'all'
  | 'hold-and-win'
  | 'duel-vs'
  | 'multiplier-orbs'
  | 'xsplit-xnudge'
  | 'fisherman-trail'
  | 'book-expanding'
  | 'megaways'
  | 'sticky-spots'
  | 'charge-meter'

type VolatilityFilterId = 'all' | 'medium' | 'high' | 'extreme'

const SIGNATURE_FILTERS: ReadonlyArray<{
  id: SignatureFilterId
  label: string
  mechanics?: readonly SlotSignatureMechanic[]
}> = [
  { id: 'all', label: 'All' },
  { id: 'hold-and-win', label: 'Hold & Win', mechanics: ['hold-and-win'] },
  { id: 'duel-vs', label: 'Duel/VS', mechanics: ['duel-vs', 'thunder-sync'] },
  { id: 'multiplier-orbs', label: 'Multiplier Orbs', mechanics: ['orb-accumulator'] },
  { id: 'xsplit-xnudge', label: 'xSplit/xNudge', mechanics: ['katana-xsplit', 'xnudge-express'] },
  { id: 'fisherman-trail', label: 'Fisherman Trail', mechanics: ['collector-trail'] },
  { id: 'book-expanding', label: 'Book Expanding', mechanics: ['book-expand'] },
  { id: 'megaways', label: 'Megaways', mechanics: ['megaways-tracker'] },
  { id: 'sticky-spots', label: 'Sticky Spots', mechanics: ['multiplier-spots', 'roaming-lanterns'] },
  { id: 'charge-meter', label: 'Charge Meter', mechanics: ['charge-meter', 'sandstorm-chain'] },
]

const VOLATILITY_FILTERS: ReadonlyArray<{
  id: VolatilityFilterId
  label: string
  bolts: number
}> = [
  { id: 'all', label: 'All Volatility', bolts: 0 },
  { id: 'medium', label: 'Medium', bolts: 2 },
  { id: 'high', label: 'High', bolts: 4 },
  { id: 'extreme', label: 'Extreme', bolts: 5 },
]

function resolveVolatilityBucket(volatility?: SlotVolatility): Exclude<VolatilityFilterId, 'all'> {
  if (volatility === 'Very High') return 'extreme'
  if (volatility === 'High') return 'high'
  return 'medium'
}

function volatilityBolts(volatility?: SlotVolatility): {
  bolts: number
  label: string
  activeClass: string
  textClass: string
} {
  if (volatility === 'Very High') {
    return {
      bolts: 5,
      label: 'Extreme',
      activeClass: 'fill-rose-400 text-rose-400 drop-shadow-[0_0_6px_rgba(251,113,133,0.85)]',
      textClass: 'text-rose-300',
    }
  }
  if (volatility === 'High') {
    return {
      bolts: 4,
      label: 'High',
      activeClass: 'fill-amber-400 text-amber-400 drop-shadow-[0_0_5px_rgba(251,191,36,0.75)]',
      textClass: 'text-amber-300',
    }
  }
  if (volatility === 'Med-High') {
    return {
      bolts: 3,
      label: 'Med-High',
      activeClass: 'fill-yellow-300 text-yellow-300 drop-shadow-[0_0_5px_rgba(253,224,71,0.6)]',
      textClass: 'text-yellow-200',
    }
  }
  if (volatility === 'Low') {
    return {
      bolts: 1,
      label: 'Low',
      activeClass: 'fill-emerald-400 text-emerald-400 drop-shadow-[0_0_4px_rgba(52,211,153,0.7)]',
      textClass: 'text-emerald-300',
    }
  }
  return {
    bolts: 2,
    label: 'Medium',
    activeClass: 'fill-sky-400 text-sky-400 drop-shadow-[0_0_5px_rgba(56,189,248,0.65)]',
    textClass: 'text-sky-300',
  }
}

function VolatilityLightningMeter({ volatility }: { volatility?: SlotVolatility }) {
  const meta = volatilityBolts(volatility)
  return (
    <div
      className="flex items-center gap-1"
      title={`Volatility: ${meta.label} (${meta.bolts}/5)`}
      aria-label={`Volatility ${meta.label}, ${meta.bolts} of 5 lightning bolts`}
    >
      <div className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((idx) => (
          <Zap
            key={idx}
            className={`h-3 w-3 transition-transform ${
              idx <= meta.bolts ? meta.activeClass : 'text-white/15'
            }`}
          />
        ))}
      </div>
      <span className={`ml-0.5 text-[10px] font-extrabold uppercase tracking-wide ${meta.textClass}`}>
        {meta.label}
      </span>
    </div>
  )
}

interface SlotCardRecord {
  game: CatalogEntry
  template?: SlotTemplate
}

function SlotCabinetCard({
  record,
  eager = false,
}: {
  record: SlotCardRecord
  eager?: boolean
}) {
  const { game, template } = record
  const pinned = walletStore((s) => s.pinnedGames.includes(game.slug))
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const [imgFailed, setImgFailed] = useState(false)

  const badgeText = template?.mechanicBadge ?? game.mechanicLabel ?? 'MULTI-SLOT STUDIO'
  const volatility = template?.volatility ?? game.volatility ?? 'Medium'
  const maxWin = template?.maxWin ?? game.maxWin ?? '5,000×'
  const accentHex = template?.atmosphere.accentHex ?? game.accent

  return (
    <article className="group flex flex-col">
      <Link
        to={game.route}
        className="flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] transition duration-200 hover:-translate-y-0.5 hover:border-[var(--card-hover-ring)] hover:shadow-[0_14px_28px_rgba(0,0,0,0.42)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
      >
        {/* 3:4 Artwork Frame with Mechanic Badge & Max Win Pill */}
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--bg-surface)]">
          {!imgFailed ? (
            <img
              src={game.cover}
              alt={`${game.title} cover`}
              loading={eager ? 'eager' : 'lazy'}
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
            />
          ) : (
            <div
              className="flex h-full w-full flex-col items-center justify-center p-4 text-center"
              style={{
                background: `radial-gradient(circle at 30% 20%, ${accentHex}44, transparent 62%), linear-gradient(160deg, var(--bg-surface) 0%, var(--bg-canvas) 100%)`,
              }}
            >
              <span className="text-3xl font-black tracking-tight text-white/90">
                {game.title.slice(0, 2).toUpperCase()}
              </span>
            </div>
          )}

          {/* Top-left Signature Mechanic Badge */}
          <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-1.5 pr-7">
            <span
              className="max-w-full truncate rounded-md border px-1.5 py-0.5 text-[9px] font-black tracking-wider uppercase backdrop-blur-md shadow-sm"
              style={{
                borderColor: `${accentHex}75`,
                backgroundColor: 'rgba(10, 17, 26, 0.82)',
                color: accentHex,
              }}
            >
              {badgeText}
            </span>
          </div>

          {/* Pin Star */}
          <button
            type="button"
            aria-label={pinned ? `Unpin ${game.title}` : `Pin ${game.title}`}
            title={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              playSound('click')
              togglePinnedGame(game.slug)
            }}
            className={`absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-lg border backdrop-blur-sm transition duration-200 ${
              pinned
                ? 'border-[var(--accent-gold)]/70 bg-black/75 text-[var(--accent-gold)] opacity-100'
                : 'border-white/20 bg-black/60 text-white/80 opacity-0 hover:border-[var(--accent-gold)]/60 hover:text-[var(--accent-gold)] group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
          </button>

          {/* Bottom subtle gradient with Max Win + RTP pills */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pb-2 pt-8">
            <div className="flex items-center justify-between gap-1.5">
              <span className="rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-black text-amber-300 tabular-nums backdrop-blur-xs">
                Max {maxWin}
              </span>
              <span className="rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 tabular-nums backdrop-blur-xs">
                {game.rtpPct.toFixed(1)}% RTP
              </span>
            </div>
          </div>
        </div>

        {/* Rich Cabinet Metadata Footer */}
        <div className="flex flex-1 flex-col justify-between gap-1.5 px-2.5 py-2.5">
          <div className="min-w-0">
            <h3 className="truncate text-[13px] font-extrabold leading-tight text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-primary)]">
              {game.title}
            </h3>
            <p className="mt-0.5 truncate text-[10px] font-medium text-[var(--text-muted)]">
              {template?.mechanicLabel ?? game.mechanicLabel ?? game.subtitle}
            </p>
          </div>
          <div className="border-t border-[var(--border)]/60 pt-1.5">
            <VolatilityLightningMeter volatility={volatility} />
          </div>
        </div>
      </Link>
    </article>
  )
}

export function SlotsLobbyPage() {
  const [query, setQuery] = useState('')
  const [signatureFilter, setSignatureFilter] = useState<SignatureFilterId>('all')
  const [volatilityFilter, setVolatilityFilter] = useState<VolatilityFilterId>('all')

  const allSlots = useMemo<SlotCardRecord[]>(() => {
    const slotEntries = catalog.filter((g) => g.category === 'slots')
    const standalones = slotEntries.filter((g) => g.slug !== 'slots')
    const studio = slotEntries.filter((g) => g.slug === 'slots')
    return [...standalones, ...studio].map((game) => ({
      game,
      template: SLOT_TEMPLATES[game.slug as keyof typeof SLOT_TEMPLATES],
    }))
  }, [])

  const signatureCounts = useMemo(() => {
    const map: Record<SignatureFilterId, number> = {
      all: allSlots.length,
      'hold-and-win': 0,
      'duel-vs': 0,
      'multiplier-orbs': 0,
      'xsplit-xnudge': 0,
      'fisherman-trail': 0,
      'book-expanding': 0,
      megaways: 0,
      'sticky-spots': 0,
      'charge-meter': 0,
    }
    for (const item of allSlots) {
      const sig = item.template?.signatureMechanic
      if (!sig) continue
      for (const f of SIGNATURE_FILTERS) {
        if (f.mechanics && f.mechanics.includes(sig)) {
          map[f.id] += 1
        }
      }
    }
    return map
  }, [allSlots])

  const volatilityCounts = useMemo(() => {
    const map: Record<VolatilityFilterId, number> = {
      all: allSlots.length,
      medium: 0,
      high: 0,
      extreme: 0,
    }
    for (const item of allSlots) {
      const vol = item.template?.volatility ?? item.game.volatility
      map[resolveVolatilityBucket(vol)] += 1
    }
    return map
  }, [allSlots])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const activeSigDef = SIGNATURE_FILTERS.find((f) => f.id === signatureFilter)

    return allSlots.filter(({ game, template }) => {
      if (activeSigDef?.mechanics) {
        if (!template || !activeSigDef.mechanics.includes(template.signatureMechanic)) {
          return false
        }
      }

      if (volatilityFilter !== 'all') {
        const vol = template?.volatility ?? game.volatility
        if (resolveVolatilityBucket(vol) !== volatilityFilter) return false
      }

      if (!q) return true
      return `${game.title} ${game.subtitle} ${template?.mechanicBadge ?? ''} ${template?.mechanicLabel ?? ''} ${template?.signatureMechanic ?? ''} ${game.mechanicLabel ?? ''} ${template?.volatility ?? game.volatility ?? ''} ${game.aliases.join(' ')}`
        .toLowerCase()
        .includes(q)
    })
  }, [allSlots, query, signatureFilter, volatilityFilter])

  const hasActiveFilter = signatureFilter !== 'all' || volatilityFilter !== 'all' || query.trim() !== ''

  return (
    <main className="min-h-screen bg-[var(--bg-canvas)] px-4 py-6 text-[var(--text-primary)] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1440px]">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Lobby
        </Link>

        {/* Progressive Practice Jackpot Bar at top of Slots Lobby */}
        <PracticeJackpotBar className="mt-4" />

        <header className="mt-4 flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[radial-gradient(circle_at_88%_18%,var(--card-hover-glow),transparent_44%),var(--bg-panel)] p-6">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-[0.2em] text-[var(--accent-gold)] uppercase">
              <Sparkles className="h-3.5 w-3.5" />
              Next-Gen PixiJS Slot Cabinets
            </p>
            <h1 className="mt-1.5 text-3xl font-black tracking-tight text-[var(--text-primary)] sm:text-4xl">
              Slots Lobby
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[var(--text-secondary)]">
              Launch any of our {allSlots.length} virtual practice-credit slot cabinets — filter by signature mechanic or volatility lightning tier.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/slots"
              className="rounded-lg border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 px-4 py-2 text-xs font-bold text-[var(--accent-gold)] transition hover:bg-[var(--accent-gold)]/20"
            >
              Open Multi-Slot Studio
            </Link>
            <span className="rounded-lg border border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/10 px-3.5 py-2 text-xs font-bold text-[var(--accent-primary)] tabular-nums">
              {allSlots.length} titles · Virtual GC
            </span>
          </div>
        </header>

        {/* Signature Mechanic & Volatility Filter Deck */}
        <div className="mt-5 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3.5">
          {/* Row 1: Signature Mechanic Pills */}
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter slots by signature mechanic">
              <span className="mr-1 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                Mechanic
              </span>
              {SIGNATURE_FILTERS.map((filter) => {
                const active = signatureFilter === filter.id
                return (
                  <button
                    key={filter.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      playSound('click')
                      setSignatureFilter(filter.id)
                    }}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-ink)] shadow-sm'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {filter.label}{' '}
                    <span className={active ? 'opacity-80' : 'text-[var(--text-muted)]'}>
                      ({signatureCounts[filter.id]})
                    </span>
                  </button>
                )
              })}
            </div>

            <label className="flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 focus-within:border-[var(--accent-secondary)] lg:w-72 lg:shrink-0">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search slots or mechanics…"
                aria-label="Search slots or mechanics"
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear slot search"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>
          </div>

          {/* Row 2: Volatility Lightning Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/60 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter slots by volatility">
              <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                <Flame className="h-3 w-3 text-amber-400" />
                Volatility
              </span>
              {VOLATILITY_FILTERS.map((vol) => {
                const active = volatilityFilter === vol.id
                return (
                  <button
                    key={vol.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      playSound('click')
                      setVolatilityFilter(vol.id)
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                      active
                        ? vol.id === 'extreme'
                          ? 'border-rose-400/70 bg-rose-500/20 text-rose-200'
                          : vol.id === 'high'
                            ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                            : 'border-[var(--accent-secondary)]/70 bg-[var(--accent-secondary)]/20 text-[var(--text-primary)]'
                        : 'border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {vol.bolts > 0 && (
                      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                        {Array.from({ length: vol.bolts }, (_, i) => (
                          <Zap
                            key={i}
                            className={`h-2.5 w-2.5 fill-current ${
                              vol.id === 'extreme'
                                ? 'text-rose-400'
                                : vol.id === 'high'
                                  ? 'text-amber-400'
                                  : 'text-sky-400'
                            }`}
                          />
                        ))}
                      </span>
                    )}
                    <span>{vol.label}</span>
                    <span className="text-[10px] opacity-75 tabular-nums">
                      ({volatilityCounts[vol.id]})
                    </span>
                  </button>
                )
              })}
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSignatureFilter('all')
                  setVolatilityFilter('all')
                  setQuery('')
                }}
                className="text-xs font-bold text-[var(--accent-secondary)] hover:text-[var(--text-primary)]"
              >
                Reset filters ({filtered.length}/{allSlots.length})
              </button>
            )}
          </div>
        </div>

        {/* Rich Slot Cabinet Portrait Grid */}
        <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filtered.map((record, index) => (
            <SlotCabinetCard key={record.game.slug} record={record} eager={index < 6} />
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="mt-12 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/50 py-16 text-center text-sm text-[var(--text-muted)]">
            No slot cabinet matches your filter or search.
          </div>
        )}
      </div>
    </main>
  )
}

export default SlotsLobbyPage
