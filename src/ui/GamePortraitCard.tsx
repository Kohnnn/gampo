import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Play, Star } from 'lucide-react'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameCatalogEntry } from '../core/types'

export interface GamePortraitCardProps {
  game: GameCatalogEntry
  eager?: boolean
}

export function GamePortraitCard({ game, eager = false }: GamePortraitCardProps) {
  const pinned = walletStore((s) => s.pinnedGames.includes(game.slug))
  const togglePinnedGame = walletStore((s) => s.togglePinnedGame)
  const [imgFailed, setImgFailed] = useState(false)

  return (
    <article className="stake-card-lift group relative overflow-hidden rounded-xl border border-[#2f4553] bg-[#1a2c38]">
      <Link
        to={game.route}
        className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00e701]"
      >
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#213743]">
          {!imgFailed ? (
            <img
              src={game.cover}
              alt={`${game.title} cover`}
              loading={eager ? 'eager' : 'lazy'}
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition duration-500 ease-out group-hover:scale-108"
            />
          ) : (
            <div
              className="flex h-full w-full flex-col items-center justify-center p-4 text-center"
              style={{
                background: `radial-gradient(circle at 30% 20%, ${game.accent}44, transparent 62%), linear-gradient(160deg, #213743 0%, #0f212e 100%)`,
              }}
            >
              <span className="text-3xl font-black tracking-tight text-white/90">
                {game.title.slice(0, 2).toUpperCase()}
              </span>
            </div>
          )}

          {/* Crisp gradient vignette */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0f212e] via-[#0f212e]/25 to-black/25" />

          {/* Top bar: Category badge + Pin Star */}
          <div className="absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-1.5">
            <span className="rounded-md bg-[#0f212e]/85 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#b1bad3] uppercase backdrop-blur-xs">
              {game.category === 'originals' ? 'Original' : game.category}
            </span>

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
              className={`grid h-7 w-7 place-items-center rounded-lg border backdrop-blur-xs transition ${
                pinned
                  ? 'border-[#ffce00]/60 bg-[#0f212e]/90 text-[#ffce00]'
                  : 'border-white/15 bg-[#0f212e]/75 text-[#b1bad3] hover:border-[#ffce00]/50 hover:text-[#ffce00]'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${pinned ? 'fill-current' : ''}`} />
            </button>
          </div>

          {/* Center hover Play pill */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition duration-200 group-hover:opacity-100">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#00e701] px-3.5 py-1.5 text-xs font-extrabold text-[#013e01] shadow-[0_8px_24px_rgba(0,231,1,0.45)]">
              <Play className="h-3.5 w-3.5 fill-current" />
              Play
            </span>
          </div>

          {/* Bottom title + RTP badge */}
          <div className="absolute inset-x-2.5 bottom-2.5">
            <h3 className="truncate text-sm font-extrabold text-white drop-shadow">
              {game.title}
            </h3>
            <div className="mt-1 flex items-center justify-between gap-2">
              <p className="truncate text-[11px] text-[#b1bad3]">{game.subtitle}</p>
              <span className="shrink-0 rounded bg-[#00e701]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00e701] tabular-nums">
                {game.rtpPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </Link>
    </article>
  )
}
