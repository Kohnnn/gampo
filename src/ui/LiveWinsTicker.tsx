import { useEffect, useMemo, useState, type MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Copy, Flame, Play, Sparkles, X } from 'lucide-react'
import { playSound } from '../core/audio'
import { triggerHaptic } from '../core/haptics'
import { nextFloat, nextInt } from '../core/rng'
import { formatCredits, round2 } from '../core/format'
import { catalog, getGame } from '../core/catalog'
import { walletStore } from '../core/walletStore'
import type { GameSlug } from '../core/types'

export interface LiveWin {
  id: string
  slug: GameSlug
  player: string
  game: string
  cover: string
  route: string
  bet: number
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

const STAKE_TIERS = [10, 25, 50, 100, 250, 500] as const
const STRIP_SIZE = 12

function makeWin(seedOffset = 0): LiveWin {
  const entry = catalog[nextInt(`ticker:game:${seedOffset}`, catalog.length)]
  const info = getGame(entry.slug)
  const bet = STAKE_TIERS[nextInt(`ticker:stake:${seedOffset}`, STAKE_TIERS.length)]
  const multiplier = round2(1.45 + nextFloat(`ticker:multiplier:${seedOffset}`) * 24.5)
  const amount = Math.round(bet * multiplier)
  const player = PLAYERS[nextInt(`ticker:player:${seedOffset}`, PLAYERS.length)]
  return {
    id: `${Date.now()}-${seedOffset}-${nextInt('ticker:id', 100000)}`,
    slug: info.slug,
    player,
    game: info.title,
    cover: info.cover,
    route: info.route,
    bet,
    amount,
    multiplier,
  }
}

export function LiveWinsTicker({ intervalMs = 4200 }: { intervalMs?: number } = {}) {
  const navigate = useNavigate()
  const pushToast = walletStore((s) => s.pushToast)
  const [wins, setWins] = useState<LiveWin[]>(() =>
    Array.from({ length: STRIP_SIZE }, (_, idx) => makeWin(idx)),
  )
  const [replayOpen, setReplayOpen] = useState(false)
  const [clonedId, setClonedId] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setWins((prev) => [makeWin(), ...prev.slice(0, STRIP_SIZE - 1)])
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])

  const highRollerReplays = useMemo(
    () => [...wins].sort((a, b) => b.amount - a.amount || b.multiplier - a.multiplier).slice(0, 6),
    [wins],
  )

  const handleCloneBet = (item: LiveWin, event?: MouseEvent<HTMLButtonElement>) => {
    if (event) {
      event.preventDefault()
      event.stopPropagation()
    }
    playSound('chip')
    triggerHaptic('tap')
    setClonedId(item.id)
    pushToast({
      id: `clone-bet-${item.slug}-${Date.now()}`,
      title: 'Bet Cloned!',
      message: `Launching ${item.game} with ${formatCredits(item.bet)} stake (${item.player}'s ${item.multiplier.toFixed(2)}× hit).`,
      tone: 'success',
      durationMs: 3600,
      createdAt: Date.now(),
    })
    navigate(`/${item.slug}?stake=${item.bet}`)
  }

  return (
    <section
      aria-label="Recent Virtual GC wins"
      className="space-y-2"
    >
      <div className="flex min-w-0 items-stretch gap-2.5">
        {/* Compact Live Wins badge pill + High-Roller Replay Drawer toggle */}
        <button
          type="button"
          onClick={() => {
            playSound('click')
            triggerHaptic('tap')
            setReplayOpen((prev) => !prev)
          }}
          aria-expanded={replayOpen}
          title="Open High-Roller Replay & 1-Click Clone Bet drawer"
          className={`gampo-glass hidden shrink-0 flex-col items-center justify-center rounded-xl border px-2.5 py-1.5 transition sm:flex ${
            replayOpen
              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/14 shadow-[0_0_16px_rgba(0,231,1,0.2)]'
              : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-primary)]/50'
          }`}
        >
          <span className="flex items-center gap-1.5 text-[10px] font-extrabold tracking-wider text-[var(--accent-primary)] uppercase">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent-primary)] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent-primary)]" />
            </span>
            Live
          </span>
          <span className="mt-0.5 text-[9px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
            {replayOpen ? 'Close' : 'Replays'}
          </span>
        </button>

        {/* Horizontal scrolling GamPo mini drop/win card strip with 1-Click Clone Bet */}
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
          {wins.map((win) => {
            const isHighRoller = win.multiplier >= 10 || win.amount >= 1500
            const isCloned = clonedId === win.id
            return (
              <Link
                key={win.id}
                to={win.route}
                className={`gampo-glass group flex w-[224px] shrink-0 items-center gap-2.5 rounded-xl border p-1.5 pr-2 transition ${
                  isCloned
                    ? 'border-[#00e701] bg-[#00e701]/14 shadow-[0_0_14px_rgba(0,231,1,0.28)]'
                    : isHighRoller
                      ? 'border-amber-400/40 bg-[var(--bg-panel)] hover:border-amber-300/75 hover:bg-[var(--bg-surface)]'
                      : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-surface)]'
                }`}
              >
                <div className="relative h-12 w-9 shrink-0 overflow-hidden rounded-md bg-[var(--bg-canvas)]">
                  <img
                    src={win.cover}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />
                  {isHighRoller && (
                    <span
                      aria-hidden="true"
                      className="absolute right-0.5 top-0.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-amber-400 text-[#12171f]"
                    >
                      <Flame className="h-2.5 w-2.5 fill-current" />
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-bold text-[var(--text-primary)]">
                      {win.player}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-extrabold tabular-nums ${
                        isHighRoller
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      }`}
                    >
                      {win.multiplier.toFixed(2)}×
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                    {win.game}
                  </p>
                  <div className="mt-1 flex items-center justify-between gap-1.5">
                    <span className="truncate text-[11px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                      +{formatCredits(win.amount)}
                    </span>
                    <button
                      type="button"
                      data-testid={`clone-bet-${win.slug}`}
                      onClick={(e) => handleCloneBet(win, e)}
                      title={`Clone ${formatCredits(win.bet)} stake on ${win.game}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-primary)]/45 bg-[var(--accent-primary)]/12 px-1.5 py-0.5 text-[9.5px] font-black text-[var(--accent-primary)] transition hover:bg-[var(--accent-primary)] hover:text-[#041d08] active:scale-95"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      <span>Clone Bet</span>
                    </button>
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      </div>

      {/* Expandable Interactive High-Roller Replay Drawer */}
      {replayOpen && (
        <div
          data-testid="high-roller-replay-drawer"
          className="overflow-hidden rounded-2xl border border-amber-400/35 bg-[radial-gradient(ellipse_at_12%_0%,rgba(245,158,11,0.14),transparent_48%),var(--bg-panel)] p-3 shadow-lg"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/15 px-2 py-0.5 text-[10px] font-black tracking-wider text-amber-200 uppercase">
                <Sparkles className="h-3 w-3" />
                High-Roller Replays
              </span>
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                1-click Clone Bet jumps straight to the stage with matching GC stake
              </span>
            </div>
            <button
              type="button"
              onClick={() => setReplayOpen(false)}
              aria-label="Close High-Roller Replay drawer"
              className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {highRollerReplays.map((item) => (
              <div
                key={`replay-${item.id}`}
                className="flex min-w-0 items-center justify-between gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)]/90 p-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <img
                    src={item.cover}
                    alt=""
                    loading="lazy"
                    className="h-11 w-8 shrink-0 rounded-md object-cover"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-black text-white">{item.game}</span>
                      <span className="shrink-0 rounded bg-amber-400/18 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-300 tabular-nums">
                        {item.multiplier.toFixed(2)}×
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)] tabular-nums">
                      {item.player} · Bet {formatCredits(item.bet)} →{' '}
                      <strong className="text-[var(--accent-primary)]">+{formatCredits(item.amount)}</strong>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCloneBet(item)}
                  className="gampo-cta-primary inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10.5px] font-black active:scale-95"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>Clone Bet</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
