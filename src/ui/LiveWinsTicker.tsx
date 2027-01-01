import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { nextFloat, nextInt } from '../core/rng'
import { formatCredits } from '../core/format'
import { catalog, getGame } from '../core/catalog'
import type { GameSlug } from '../core/types'

export interface LiveWin {
  id: string
  slug: GameSlug
  player: string
  game: string
  cover: string
  route: string
  amount: number
  multiplier: number
}

const PLAYERS = [
  'Nova',
  'Atlas',
  'Mira',
  'Sable',
  'Juno',
  'Orion',
  'Vesper',
  'Kairo',
  'Lyra',
  'Riven',
]

const STRIP_SIZE = 12

function makeWin(seedOffset = 0): LiveWin {
  const entry = catalog[nextInt(`ticker:game:${seedOffset}`, catalog.length)]
  const info = getGame(entry.slug)
  const amount = Math.round(nextFloat(`ticker:amount:${seedOffset}`) * 920 + 35)
  const multiplier = 1.35 + nextFloat(`ticker:multiplier:${seedOffset}`) * 14.5
  const player = PLAYERS[nextInt(`ticker:player:${seedOffset}`, PLAYERS.length)]
  return {
    id: `${Date.now()}-${seedOffset}-${nextInt('ticker:id', 100000)}`,
    slug: info.slug,
    player,
    game: info.title,
    cover: info.cover,
    route: info.route,
    amount,
    multiplier,
  }
}

export function LiveWinsTicker({ intervalMs = 4200 }: { intervalMs?: number } = {}) {
  const [wins, setWins] = useState<LiveWin[]>(() =>
    Array.from({ length: STRIP_SIZE }, (_, idx) => makeWin(idx)),
  )

  useEffect(() => {
    const timer = window.setInterval(() => {
      setWins((prev) => [makeWin(), ...prev.slice(0, STRIP_SIZE - 1)])
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])

  return (
    <section
      aria-label="Recent practice-credit wins"
      className="flex min-w-0 items-stretch gap-2.5"
    >
      {/* Compact Live Wins badge pill */}
      <div className="rainbet-glass hidden shrink-0 flex-col items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 sm:flex">
        <span className="flex items-center gap-1.5 text-[10px] font-extrabold tracking-wider text-[var(--accent-primary)] uppercase">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-primary)] opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
          </span>
          Live
        </span>
        <span className="mt-0.5 text-[9px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
          Wins
        </span>
      </div>

      {/* Horizontal scrolling Rainbet-style mini drop/win card strip */}
      <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
        {wins.map((win) => (
          <Link
            key={win.id}
            to={win.route}
            className="rainbet-glass group flex w-[186px] shrink-0 items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-1.5 pr-2.5 transition hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface)]"
          >
            <img
              src={win.cover}
              alt=""
              loading="lazy"
              className="h-11 w-9 shrink-0 rounded-md bg-[var(--bg-canvas)] object-cover transition-transform duration-200 group-hover:scale-105"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-[11px] font-bold text-[var(--text-primary)]">
                  {win.player}
                </span>
                <span className="shrink-0 rounded bg-[var(--accent-primary)]/15 px-1.5 py-0.5 text-[10px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                  {win.multiplier.toFixed(2)}×
                </span>
              </div>
              <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                {win.game}
              </p>
              <p className="text-[11px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                {formatCredits(win.amount)}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}
