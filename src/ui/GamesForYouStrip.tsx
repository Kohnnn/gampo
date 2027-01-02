import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react'
import { GAME_CATALOG, getGame, type CatalogEntry } from '../core/catalog'
import { playSound } from '../core/audio'
import type { GameSlug } from '../core/types'
import { GamePortraitCard } from './GamePortraitCard'

export interface GamesForYouStripProps {
  currentGame: GameSlug | string
  limit?: number
  className?: string
}

/** Deterministic FNV-1a tie-breaker so recommendation shelves never rely on Math.random(). */
function fnv1aHash(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const VOLATILITY_RANK: Record<string, number> = {
  Low: 1,
  Medium: 2,
  'Med-High': 3,
  High: 4,
  'Very High': 5,
}

export function getRelatedGames(currentGame: GameSlug | string, limit = 8): CatalogEntry[] {
  const current = getGame(currentGame)
  const excludedSlugs = new Set<string>([current.slug, String(currentGame).trim().toLowerCase()])
  const currentVolRank = current.volatility ? (VOLATILITY_RANK[current.volatility] ?? 3) : 3

  const scored = GAME_CATALOG.filter((entry) => !excludedSlugs.has(entry.slug)).map((entry) => {
    let score = 0
    if (current.mechanicFamily && entry.mechanicFamily === current.mechanicFamily) {
      score += 42
    }
    if (entry.category === current.category) {
      score += 30
    }
    if (entry.engine === current.engine) {
      score += 22
    }
    if (entry.isNew && current.isNew) {
      score += 10
    } else if (entry.isNew) {
      score += 4
    }
    const candidateVol = entry.volatility ? (VOLATILITY_RANK[entry.volatility] ?? 3) : 3
    if (Math.abs(candidateVol - currentVolRank) <= 1) {
      score += 6
    }

    const tie = fnv1aHash(`${current.slug}:${entry.slug}`)
    return { entry, score, tie }
  })

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.tie - b.tie
  })

  return scored.slice(0, Math.max(1, limit)).map((item) => item.entry)
}

export function GamesForYouStrip({
  currentGame,
  limit = 8,
  className = '',
}: GamesForYouStripProps) {
  const current = useMemo(() => getGame(currentGame), [currentGame])
  const recommendations = useMemo(
    () => getRelatedGames(currentGame, limit),
    [currentGame, limit],
  )

  const scrollerRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(true)

  const syncScrollButtons = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    setCanScrollLeft(el.scrollLeft > 8)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8)
  }, [])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    el.scrollTo({ left: 0, behavior: 'auto' })
    syncScrollButtons()
    window.addEventListener('resize', syncScrollButtons)
    return () => {
      window.removeEventListener('resize', syncScrollButtons)
    }
  }, [current.slug, recommendations.length, syncScrollButtons])

  const handleScroll = useCallback((direction: 'left' | 'right') => {
    const el = scrollerRef.current
    if (!el) return
    playSound('click')
    const delta = Math.max(280, Math.round(el.clientWidth * 0.72))
    el.scrollBy({
      left: direction === 'left' ? -delta : delta,
      behavior: 'smooth',
    })
  }, [])

  const categoryDescriptor =
    current.category === 'slots'
      ? 'studio slots & mechanics'
      : current.category === 'tables'
        ? 'VIP tables & live floors'
        : current.category === 'arcade'
          ? 'arcade & high-tempo picks'
          : 'GamPo originals & shows'

  return (
    <section
      aria-label="Games For You"
      className={`gampo-glass rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3.5 py-3.5 sm:px-4 ${className}`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/12 text-[var(--accent-primary)]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-black tracking-tight text-[var(--text-primary)]">
              Games For You
            </h2>
            <p className="truncate text-[11px] text-[var(--text-muted)]">
              Curated {categoryDescriptor} paired with {current.title}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => handleScroll('left')}
              disabled={!canScrollLeft}
              aria-label="Scroll recommended games left"
              className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => handleScroll('right')}
              disabled={!canScrollRight}
              aria-label="Scroll recommended games right"
              className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <Link
            to="/"
            onClick={() => playSound('click')}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent-primary)]"
          >
            <span>Explore All</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={syncScrollButtons}
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1"
      >
        {recommendations.map((item) => (
          <div
            key={item.slug}
            className="w-[138px] shrink-0 snap-start sm:w-[152px] md:w-[162px]"
          >
            <GamePortraitCard game={item} />
          </div>
        ))}
      </div>
    </section>
  )
}

export default GamesForYouStrip
