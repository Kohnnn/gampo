import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import confetti from 'canvas-confetti'
import {
  CloudRain,
  Flame,
  Play,
  Radio,
  Sparkles,
  Timer,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react'
import { GAME_CATALOG, catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { playSound } from '../core/audio'
import { walletStore } from '../core/walletStore'
import {
  PRACTICE_RAIN_GC,
  getPracticeRainRemainingMs,
  progressionStore,
} from '../core/progressionStore'
import type { GameSlug, LedgerEntry } from '../core/types'

export interface LiveFloorDrawerProps {
  open: boolean
  onClose: () => void
}

type FeedFilter = 'all' | 'you' | 'high'

interface LiveFeedHit {
  id: string
  player: string
  isYou: boolean
  slug: GameSlug
  gameTitle: string
  route: string
  cover: string
  stakeGc: number
  multiplier: number
  returnGc: number
  timeLabel: string
  createdAt: number
}

const VIRTUAL_PLAYERS = [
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
] as const

const SHOWCASE_STAKES = [10, 20, 25, 40, 50, 75, 100, 150, 250] as const
const SHOWCASE_MULTS = [3.2, 4.5, 6.4, 7.0, 9.8, 12.5, 14.0, 18.6, 24.4, 36.0, 52.5, 88.0] as const

function deterministicHash(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0
  return (x ^ (x >>> 16)) >>> 0
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function computeHotStreak(history: readonly LedgerEntry[]): number {
  let streak = 0
  let pendingReturn: number | null = null
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i]
    if (entry.kind === 'return') {
      pendingReturn = (pendingReturn ?? 0) + entry.amount
    } else if (entry.kind === 'stake') {
      const stake = Math.abs(entry.amount)
      const returned = pendingReturn ?? 0
      pendingReturn = null
      if (returned > stake && stake > 0) {
        streak += 1
      } else {
        break
      }
    }
  }
  return streak
}

function derivePlayerHits(history: readonly LedgerEntry[]): LiveFeedHit[] {
  const hits: LiveFeedHit[] = []
  let pendingStake: { amount: number; game?: GameSlug } | null = null

  for (const entry of history) {
    if (entry.kind === 'stake') {
      pendingStake = { amount: Math.abs(entry.amount), game: entry.game }
    } else if (entry.kind === 'return') {
      const slug = (entry.game ?? pendingStake?.game ?? 'slots') as GameSlug
      const stake = pendingStake?.amount ?? 0
      pendingStake = null
      const metaMult = Number(entry.meta?.multiplier)
      const mult = Number.isFinite(metaMult) && metaMult > 0
        ? round2(metaMult)
        : stake > 0
          ? round2(entry.amount / stake)
          : 0
      if (entry.amount > 0 && mult >= 1.5) {
        const game = catalogBySlug[slug] ?? GAME_CATALOG[0]
        hits.push({
          id: `you-${entry.id}`,
          player: 'You',
          isYou: true,
          slug: game.slug,
          gameTitle: game.title,
          route: game.route,
          cover: game.cover,
          stakeGc: round2(stake > 0 ? stake : entry.amount / Math.max(1, mult)),
          multiplier: mult,
          returnGc: round2(entry.amount),
          timeLabel: new Date(entry.createdAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          createdAt: entry.createdAt,
        })
      }
    }
  }
  return hits.reverse().slice(0, 12)
}

function buildShowcaseFeed(tick: number): LiveFeedHit[] {
  const count = 18
  const items: LiveFeedHit[] = []
  const now = Date.now()
  for (let i = 0; i < count; i += 1) {
    const slotId = tick - i
    const h1 = deterministicHash(slotId * 131 + 17)
    const h2 = deterministicHash(slotId * 257 + 53)
    const h3 = deterministicHash(slotId * 521 + 97)
    const game = GAME_CATALOG[h1 % GAME_CATALOG.length]
    const player = VIRTUAL_PLAYERS[h2 % VIRTUAL_PLAYERS.length]
    const stakeGc = SHOWCASE_STAKES[h3 % SHOWCASE_STAKES.length]
    const multiplier = SHOWCASE_MULTS[(h1 >>> 8) % SHOWCASE_MULTS.length]
    const returnGc = round2(stakeGc * multiplier)
    const secsAgo = i * 9 + (h2 % 7)
    const timeLabel = secsAgo < 60 ? `${secsAgo}s ago` : `${Math.floor(secsAgo / 60)}m ago`
    items.push({
      id: `floor-${slotId}-${game.slug}`,
      player,
      isYou: false,
      slug: game.slug,
      gameTitle: game.title,
      route: game.route,
      cover: game.cover,
      stakeGc,
      multiplier,
      returnGc,
      timeLabel,
      createdAt: now - secsAgo * 1000,
    })
  }
  return items
}

export function LiveFloorDrawer({ open, onClose }: LiveFloorDrawerProps) {
  const navigate = useNavigate()
  const history = walletStore((s) => s.history)
  const sessionProfit = walletStore((s) => s.sessionProfit)
  const sessionWins = walletStore((s) => s.sessionWins)
  const sessionLosses = walletStore((s) => s.sessionLosses)
  const reducedMotion = walletStore((s) => s.reducedMotion)

  const lastPracticeRainAt = progressionStore((s) => s.lastPracticeRainAt)
  const practiceRainCount = progressionStore((s) => s.practiceRainCount)
  const claimPracticeRain = progressionStore((s) => s.claimPracticeRain)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [feedTick, setFeedTick] = useState(() => Math.floor(Date.now() / 4500))
  const [filter, setFilter] = useState<FeedFilter>('all')
  const [rainFlash, setRainFlash] = useState(false)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const feedTimer = window.setInterval(() => {
      setFeedTick((prev) => prev + 1)
    }, 4500)
    return () => window.clearInterval(feedTimer)
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const rainRemainingMs = getPracticeRainRemainingMs(lastPracticeRainAt, nowMs)
  const rainReady = rainRemainingMs <= 0

  const hotStreak = useMemo(() => computeHotStreak(history), [history])
  const playerHits = useMemo(() => derivePlayerHits(history), [history])
  const showcaseHits = useMemo(() => buildShowcaseFeed(feedTick), [feedTick])

  const combinedFeed = useMemo(() => {
    const merged: LiveFeedHit[] = []
    if (filter === 'you') {
      return playerHits
    }
    // Interleave player's live hits near the top so they feel celebrated immediately
    const maxLen = Math.max(playerHits.length, showcaseHits.length)
    for (let i = 0; i < maxLen; i += 1) {
      if (i < playerHits.length && i < 6) merged.push(playerHits[i])
      if (i < showcaseHits.length) merged.push(showcaseHits[i])
    }
    const base = merged.slice(0, 22)
    if (filter === 'high') {
      return base.filter((hit) => hit.multiplier >= 10)
    }
    return base
  }, [filter, playerHits, showcaseHits])

  const handleClaimRain = () => {
    const res = claimPracticeRain(Date.now())
    if (!res.ok) return
    playSound('win')
    setNowMs(Date.now())
    setRainFlash(true)
    if (!reducedMotion) {
      confetti({
        particleCount: 55,
        spread: 65,
        origin: { x: 0.88, y: 0.25 },
        colors: ['#00e701', '#f5c451', '#38bdf8'],
      })
    }
    window.setTimeout(() => setRainFlash(false), 3200)
  }

  const handlePlayGame = (route: string) => {
    playSound('click')
    navigate(route)
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      onClose()
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Click-outside backdrop on smaller viewports */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[2px] xl:hidden"
          />

          <motion.aside
            role="complementary"
            aria-label="Live Casino Floor and Practice Rain"
            initial={reducedMotion ? { opacity: 1 } : { x: 380, opacity: 0.9 }}
            animate={reducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { x: 380, opacity: 0.8 }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[360px] flex-col border-l border-[var(--border)] bg-[var(--bg-panel)] shadow-[-14px_0_42px_rgba(0,0,0,0.65)] xl:sticky xl:top-0 xl:z-20 xl:h-screen xl:w-[348px] xl:shrink-0"
          >
            {/* Top Drawer Header */}
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--bg-canvas)]/90 px-4">
              <div className="flex items-center gap-2.5">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#00e701] opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#00e701]" />
                </span>
                <div>
                  <h2 className="text-sm font-black tracking-tight text-[var(--text-primary)]">
                    Live Casino Floor
                  </h2>
                  <p className="text-[10px] font-semibold text-[var(--text-muted)]">
                    60 Games · Virtual Practice Stream
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  playSound('click')
                  onClose()
                }}
                aria-label="Close Live Floor Drawer"
                className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:border-white/20 hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Session Net P&L + Hot Streak Pill */}
            <div className="shrink-0 space-y-3 border-b border-[var(--border)] bg-[var(--bg-canvas)]/55 p-3.5">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2">
                  <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    {sessionProfit >= 0 ? (
                      <TrendingUp className="h-3 w-3 text-[#00e701]" />
                    ) : (
                      <TrendingDown className="h-3 w-3 text-rose-400" />
                    )}
                    Session Net
                  </span>
                  <p
                    className={`mt-0.5 text-sm font-black tabular-nums ${
                      sessionProfit > 0
                        ? 'text-[#00e701]'
                        : sessionProfit < 0
                          ? 'text-rose-400'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {sessionProfit > 0 ? '+' : ''}
                    {formatCredits(sessionProfit)}
                  </p>
                </div>

                <div
                  className={`rounded-xl border px-3 py-2 ${
                    hotStreak >= 2
                      ? 'border-amber-400/50 bg-amber-500/10'
                      : 'border-[var(--border)] bg-[var(--bg-panel)]'
                  }`}
                >
                  <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    <Flame
                      className={`h-3 w-3 ${
                        hotStreak >= 2 ? 'text-amber-400' : 'text-[var(--text-muted)]'
                      }`}
                    />
                    Hot Streak
                  </span>
                  <div className="mt-0.5 flex items-baseline justify-between gap-1">
                    <strong className="text-sm font-black text-[var(--text-primary)] tabular-nums">
                      {hotStreak} {hotStreak === 1 ? 'Win' : 'Wins'}
                    </strong>
                    <span className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                      {sessionWins}W·{sessionLosses}L
                    </span>
                  </div>
                </div>
              </div>

              {/* Interactive Practice GC Rain Card */}
              <div
                className={`relative overflow-hidden rounded-xl border p-3 transition ${
                  rainReady
                    ? 'border-[#00e701]/65 bg-gradient-to-br from-[#00e701]/16 via-emerald-950/35 to-[var(--bg-panel)] shadow-[0_0_24px_rgba(0,231,1,0.16)]'
                    : 'border-[var(--border)] bg-[var(--bg-panel)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                        rainReady
                          ? 'bg-[#00e701]/20 text-[#00e701]'
                          : 'bg-[var(--bg-canvas)] text-sky-400'
                      }`}
                    >
                      <CloudRain className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-xs font-black text-[var(--text-primary)]">
                          Practice GC Rain
                        </h3>
                        {rainReady && (
                          <span className="rounded-full bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black uppercase text-[#04180b]">
                            Ready
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        Free +{PRACTICE_RAIN_GC} GC virtual drop every 10 min
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs font-black text-[var(--accent-gold)] tabular-nums">
                    +{PRACTICE_RAIN_GC} GC
                  </span>
                </div>

                <div className="mt-2.5 flex items-center gap-2">
                  {rainReady ? (
                    <button
                      type="button"
                      onClick={handleClaimRain}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#00e701] px-3 py-2 text-xs font-black text-[#04180b] shadow-[0_0_16px_rgba(0,231,1,0.3)] transition hover:brightness-110 active:scale-[0.98]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Claim +{PRACTICE_RAIN_GC} GC Rain
                    </button>
                  ) : (
                    <div className="flex flex-1 items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-muted)]">
                        <Timer className="h-3.5 w-3.5 text-sky-400" />
                        Next Rain Drop
                      </span>
                      <span className="font-mono font-black text-[var(--text-primary)] tabular-nums">
                        {formatCountdown(rainRemainingMs)}
                      </span>
                    </div>
                  )}
                </div>

                {rainFlash && (
                  <p className="mt-2 rounded-md border border-[#00e701]/40 bg-[#00e701]/15 px-2.5 py-1 text-center text-[11px] font-extrabold text-[#00e701]">
                    +{PRACTICE_RAIN_GC} GC credited to your virtual balance!
                  </p>
                )}

                {practiceRainCount > 0 && !rainFlash && (
                  <p className="mt-1.5 text-right text-[10px] font-semibold text-[var(--text-muted)]">
                    Claimed {practiceRainCount}× this profile
                  </p>
                )}
              </div>
            </div>

            {/* Big-Hit Feed Controls */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-black text-[var(--text-primary)]">
                <Radio className="h-3.5 w-3.5 text-[#00e701]" />
                <span>Big-Hit Feed</span>
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'high', label: '10×+' },
                    { id: 'you', label: `Yours (${playerHits.length})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setFilter(item.id)
                    }}
                    className={`rounded-md px-2 py-1 text-[10px] font-extrabold transition ${
                      filter === item.id
                        ? 'bg-[#00e701]/20 text-[#00e701]'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Streaming Live Floor Big-Hit List */}
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {combinedFeed.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-canvas)]/60 px-4 py-10 text-center">
                  <Trophy className="mx-auto h-6 w-6 text-[var(--text-muted)]" />
                  <p className="mt-2 text-xs font-bold text-[var(--text-secondary)]">
                    No matching hits yet
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Land a 1.5×+ practice win in any game to appear here!
                  </p>
                </div>
              ) : (
                combinedFeed.map((hit) => {
                  const isMega = hit.multiplier >= 20
                  return (
                    <div
                      key={hit.id}
                      className={`group rounded-xl border p-2.5 transition ${
                        hit.isYou
                          ? 'border-[#00e701]/60 bg-[#00e701]/10'
                          : isMega
                            ? 'border-amber-400/45 bg-gradient-to-r from-amber-500/10 to-[var(--bg-canvas)]'
                            : 'border-[var(--border)] bg-[var(--bg-canvas)]/85 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <img
                          src={hit.cover}
                          alt=""
                          loading="lazy"
                          className="h-11 w-9 shrink-0 rounded-lg border border-white/10 bg-[var(--bg-panel)] object-cover"
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`truncate text-xs font-black ${
                                  hit.isYou ? 'text-[#00e701]' : 'text-[var(--text-primary)]'
                                }`}
                              >
                                {hit.player}
                              </span>
                              {hit.isYou && (
                                <span className="rounded bg-[#00e701] px-1 py-0.5 text-[8px] font-black uppercase text-[#04180b]">
                                  YOU
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                              {hit.timeLabel}
                            </span>
                          </div>

                          <p className="truncate text-[11px] font-semibold text-[var(--text-secondary)]">
                            {hit.gameTitle}
                          </p>

                          <div className="mt-1 flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums ${
                                  isMega
                                    ? 'bg-amber-400/20 text-amber-300'
                                    : 'bg-[#00e701]/15 text-[#00e701]'
                                }`}
                              >
                                {formatMultiplier(hit.multiplier)}
                              </span>
                              <span className="font-mono text-[11px] font-black text-[var(--text-primary)] tabular-nums">
                                +{formatCredits(hit.returnGc)}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handlePlayGame(hit.route)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#00e701]/45 bg-[#00e701]/12 px-2 py-1 text-[10px] font-black text-[#00e701] transition hover:bg-[#00e701] hover:text-[#04180b]"
                            >
                              <Play className="h-2.5 w-2.5 fill-current" />
                              Play Now
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}
