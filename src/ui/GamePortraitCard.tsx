import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Star } from 'lucide-react'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameCatalogEntry } from '../core/types'

export interface GamePortraitCardProps {
  game: GameCatalogEntry
  eager?: boolean
}

const FLAGSHIP_BOOST: Record<string, number> = {
  crash: 640,
  mines: 590,
  plinko: 520,
  dice: 470,
  limbo: 410,
  blackjack: 495,
  roulette: 360,
  slots: 430,
  baccarat: 310,
  keno: 290,
  tower: 260,
  wheel: 245,
}

/** Deterministic simulated player count per slug so card footers stay stable across renders. */
function getSimulatedPlayers(slug: string): number {
  let hash = 2166136261
  for (let i = 0; i < slug.length; i += 1) {
    hash ^= slug.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const base = 64 + (Math.abs(hash) % 340)
  return base + (FLAGSHIP_BOOST[slug] ?? 0)
}

const STUDIO_LOCKUP_SLUGS = new Set([
  'plinko',
  'crash',
  'mines',
  'dice',
  'blackjack',
  'roulette',
  'limbo',
  'cases',
  'keno',
  'slots',
  'tower',
  'chickencross',
  'pump',
  'slide',
  'wheel',
  'diamonds',
  'packs',
  'hilo',
  'baccarat',
  'poker',
  'coinflip',
  'flip',
  'darts',
  'dino',
  'drill',
  'snakes',
  'moles',
  'lottery',
  'sicbo',
  'videopoker',
  'war',
])

export function GamePortraitCard({ game, eager = false }: GamePortraitCardProps) {
  const pinned = walletStore((s) => s.pinnedGames.includes(game.slug))
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const [imgFailed, setImgFailed] = useState(false)

  const playingCount = getSimulatedPlayers(game.slug)
  const isOriginal =
    game.category === 'originals' ||
    game.engine === 'showcase' ||
    STUDIO_LOCKUP_SLUGS.has(game.slug)
  const stampLabel =
    game.category === 'tables'
      ? 'GAMPO TABLES'
      : game.category === 'slots'
        ? 'GAMPO STUDIO'
        : 'GAMPO ORIGINALS'

  return (
    <article className="group flex flex-col">
      <Link
        to={game.route}
        className="block focus:outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
      >
        {/* Pure edge-to-edge full-bleed 3:4 artwork frame */}
        <div className="stake-card-lift relative aspect-[3/4] w-full overflow-hidden border border-[var(--border)] bg-[var(--bg-surface)]">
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
                background: `radial-gradient(circle at 30% 20%, ${game.accent}44, transparent 62%), linear-gradient(160deg, var(--bg-surface) 0%, var(--bg-canvas) 100%)`,
              }}
            >
              <span className="text-3xl font-black tracking-tight text-white/90">
                {game.title.slice(0, 2).toUpperCase()}
              </span>
            </div>
          )}

          {/* Cohesive Stake/Rainbet bottom title lockup for Originals & Showcases */}
          {isOriginal && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/55 to-transparent px-3 pb-3 pt-10">
              <span className="block text-[9px] font-extrabold tracking-[0.18em] text-white/75 uppercase">
                {stampLabel}
              </span>
              <h3 className="mt-0.5 truncate text-[17px] font-black tracking-tight text-white uppercase leading-tight drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
                {game.title}
              </h3>
            </div>
          )}

          {/* Subtle corner pin-star ONLY on hover (or when pinned) */}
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
                ? 'border-[var(--accent-gold)]/70 bg-black/70 text-[var(--accent-gold)] opacity-100'
                : 'border-white/20 bg-black/60 text-white/80 opacity-0 hover:border-[var(--accent-gold)]/60 hover:text-[var(--accent-gold)] group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Sleek minimal footer BELOW the artwork */}
        <div className="mt-1.5 px-0.5">
          {!isOriginal && (
            <h3 className="truncate text-[13px] font-bold leading-tight text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-primary)]">
              {game.title}
            </h3>
          )}
          <div
            className={`${isOriginal ? '' : 'mt-0.5 '}flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)] tabular-nums`}
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-primary)]"
              aria-hidden="true"
            />
            <span className="font-semibold text-[var(--text-secondary)]">
              {playingCount.toLocaleString('en-US')}
            </span>
            <span>playing</span>
          </div>
        </div>
      </Link>
    </article>
  )
}
