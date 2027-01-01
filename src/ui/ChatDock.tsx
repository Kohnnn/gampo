import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  BarChart3,
  CheckCircle2,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react'
import { catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier } from '../core/format'
import { nextInt } from '../core/rng'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameSlug, LedgerEntry } from '../core/types'

export type ChatDockTab = 'chat' | 'stats' | 'milestones'

export interface ChatDockProps {
  open: boolean
  tab: ChatDockTab
  onTabChange: (tab: ChatDockTab) => void
  onClose: () => void
  onUnreadDelta?: (count: number) => void
}

interface ChatMessage {
  id: string
  user: string
  badge?: string
  text: string
  tone: 'community' | 'user' | 'bigwin'
  time: string
}

const TABLE_GAMES = new Set<GameSlug>([
  'blackjack',
  'baccarat',
  'poker',
  'war',
  'videopoker',
  'roulette',
  'sicbo',
])

const SEED_MESSAGES: ChatMessage[] = [
  {
    id: 'seed-1',
    user: 'Atlas',
    badge: 'Silver',
    text: 'Testing 16-row Plinko variance with 10 GC practice stakes today.',
    tone: 'community',
    time: 'now',
  },
  {
    id: 'seed-2',
    user: 'Mira',
    badge: 'Gold',
    text: 'Tip: check the Live Stats PnL tab to watch your session curve update every round.',
    tone: 'community',
    time: 'now',
  },
  {
    id: 'seed-3',
    user: 'Orion',
    badge: 'Bronze',
    text: 'Landed a 6.40x practice hit on Mines after 4 safe gems!',
    tone: 'bigwin',
    time: 'now',
  },
]

const AMBIENT_CHAT: Array<{ user: string; badge: string; text: string }> = [
  { user: 'Nova', badge: 'Gold', text: 'Auto-betting 10 rounds on Dice at 2.00x target to compare variance.' },
  { user: 'Sable', badge: 'Silver', text: 'Blackjack basic strategy really tightens the practice curve over 25 hands.' },
  { user: 'Juno', badge: 'Platinum', text: 'Just verified my last Crash nonce in the Fairness modal — exact match.' },
  { user: 'Kestrel', badge: 'Bronze', text: 'Parlay practice slip on the Sportsbook looks clean in Bet365 green.' },
  { user: 'Lyra', badge: 'Gold', text: 'Pinned Plinko, Crash, and Mines to the sidebar for fast switching.' },
]

interface RoundSummary {
  index: number
  game?: GameSlug
  stake: number
  payout: number
  net: number
  multiplier: number
  cumulativePnl: number
}

function deriveRounds(history: LedgerEntry[], startedAt: number): RoundSummary[] {
  const filtered = startedAt > 0
    ? history.filter((entry) => entry.createdAt >= startedAt)
    : history

  const rounds: RoundSummary[] = []
  let pendingStake: { amount: number; game?: GameSlug } | null = null
  let cumulative = 0

  for (const entry of filtered) {
    if (entry.kind === 'stake') {
      if (pendingStake) {
        cumulative -= pendingStake.amount
        rounds.push({
          index: rounds.length + 1,
          game: pendingStake.game,
          stake: pendingStake.amount,
          payout: 0,
          net: -pendingStake.amount,
          multiplier: 0,
          cumulativePnl: cumulative,
        })
      }
      pendingStake = { amount: Math.abs(entry.amount), game: entry.game }
    } else if (entry.kind === 'return') {
      const stakeAmt = pendingStake?.amount ?? 0
      const payout = entry.amount
      const net = payout - stakeAmt
      const metaMult = Number(entry.meta?.multiplier)
      const multiplier = Number.isFinite(metaMult) && metaMult > 0
        ? metaMult
        : stakeAmt > 0
          ? payout / stakeAmt
          : 0
      cumulative += net
      rounds.push({
        index: rounds.length + 1,
        game: entry.game ?? pendingStake?.game,
        stake: stakeAmt,
        payout,
        net,
        multiplier,
        cumulativePnl: cumulative,
      })
      pendingStake = null
    }
  }

  if (pendingStake) {
    cumulative -= pendingStake.amount
    rounds.push({
      index: rounds.length + 1,
      game: pendingStake.game,
      stake: pendingStake.amount,
      payout: 0,
      net: -pendingStake.amount,
      multiplier: 0,
      cumulativePnl: cumulative,
    })
  }

  return rounds
}

function EquityCurveChart({ rounds }: { rounds: RoundSummary[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const points = useMemo(() => {
    const raw = [0, ...rounds.map((r) => r.cumulativePnl)]
    return raw
  }, [rounds])

  const width = 296
  const height = 148
  const padX = 12
  const padY = 16

  const minVal = Math.min(0, ...points)
  const maxVal = Math.max(0, ...points)
  const span = Math.max(10, maxVal - minVal)

  const coords = points.map((value, idx) => {
    const x = points.length === 1
      ? padX
      : padX + (idx / (points.length - 1)) * (width - padX * 2)
    const y = padY + ((maxVal - value) / span) * (height - padY * 2)
    return { x, y, value, idx }
  })

  const zeroY = padY + ((maxVal - 0) / span) * (height - padY * 2)
  const lastVal = points[points.length - 1] ?? 0
  const isPositive = lastVal >= 0
  const strokeColor = isPositive ? 'var(--accent-primary)' : 'var(--accent-danger)'

  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ')

  const areaPath = coords.length > 1
    ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
    : ''

  const activePoint = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1]

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
      <div className="mb-2 flex items-center justify-between text-[11px]">
        <span className="font-semibold text-[var(--text-muted)]">Session Equity Curve</span>
        <span className={`font-bold tabular-nums ${activePoint && activePoint.value >= 0 ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'}`}>
          {activePoint ? `${activePoint.value >= 0 ? '+' : ''}${formatCredits(activePoint.value)}` : '0 GC'}
          {activePoint && activePoint.idx > 0 ? ` · R${activePoint.idx}` : ''}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-36 w-full overflow-visible select-none"
        onMouseLeave={() => setHoverIdx(null)}
        aria-label="Session practice profit and loss chart"
      >
        <defs>
          <linearGradient id="pnl-fill-pos" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="pnl-fill-neg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-danger)" stopOpacity="0.04" />
            <stop offset="100%" stopColor="var(--accent-danger)" stopOpacity="0.32" />
          </linearGradient>
        </defs>

        {/* Zero baseline */}
        <line
          x1={padX}
          y1={zeroY}
          x2={width - padX}
          y2={zeroY}
          stroke="var(--border)"
          strokeDasharray="4 4"
          strokeWidth="1"
        />

        {areaPath && (
          <path
            d={areaPath}
            fill={isPositive ? 'url(#pnl-fill-pos)' : 'url(#pnl-fill-neg)'}
          />
        )}

        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {activePoint && (
          <>
            <line
              x1={activePoint.x}
              y1={padY}
              x2={activePoint.x}
              y2={height - padY}
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="1"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="4"
              fill={strokeColor}
              stroke="#0f212e"
              strokeWidth="2"
            />
          </>
        )}

        {/* Interactive hover hit zones */}
        {coords.map((pt) => {
          const sliceW = Math.max(8, (width - padX * 2) / Math.max(1, coords.length))
          return (
            <rect
              key={pt.idx}
              x={pt.x - sliceW / 2}
              y={0}
              width={sliceW}
              height={height}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(pt.idx)}
            />
          )
        })}
      </svg>

      {rounds.length === 0 && (
        <p className="mt-1 text-center text-[11px] text-[#7f94a8]">
          Play a practice round to plot your live equity curve.
        </p>
      )}
    </div>
  )
}

export function ChatDock({
  open,
  tab,
  onTabChange,
  onClose,
  onUnreadDelta,
}: ChatDockProps) {
  const history = walletStore((s) => s.history)
  const vipRank = walletStore((s) => s.vipRank)
  const claimedMilestones = walletStore((s) => s.claimedMilestones)
  const claimMilestone = walletStore((s) => s.claimMilestone)
  const sessionStatsStartedAt = walletStore((s) => s.sessionStatsStartedAt)
  const resetSessionStats = walletStore((s) => s.resetSessionStats)

  const [messages, setMessages] = useState<ChatMessage[]>(SEED_MESSAGES)
  const [composer, setComposer] = useState('')
  const seenReturnIdsRef = useRef<Set<string>>(new Set(history.map((h) => h.id)))
  const listRef = useRef<HTMLDivElement>(null)

  // Sync big practice wins from walletStore history into the chat feed
  useEffect(() => {
    const newCallouts: ChatMessage[] = []
    for (let i = 0; i < history.length; i += 1) {
      const entry = history[i]
      if (seenReturnIdsRef.current.has(entry.id)) continue
      seenReturnIdsRef.current.add(entry.id)

      if (entry.kind === 'return' && entry.amount > 0) {
        const prev = history[i - 1]
        const stake = prev && prev.kind === 'stake' ? Math.abs(prev.amount) : 0
        const mult = Number(entry.meta?.multiplier) || (stake > 0 ? entry.amount / stake : 0)
        if (mult >= 2 || entry.amount >= 100) {
          const gameTitle = entry.game ? catalogBySlug[entry.game]?.title ?? entry.game : 'Practice Studio'
          newCallouts.push({
            id: `win-${entry.id}`,
            user: 'Big Practice Hit',
            badge: mult >= 2 ? formatMultiplier(mult) : undefined,
            text: `You landed ${formatCredits(entry.amount)} on ${gameTitle}!`,
            tone: 'bigwin',
            time: new Date(entry.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          })
        }
      }
    }

    if (newCallouts.length > 0) {
      setMessages((prev) => [...prev, ...newCallouts].slice(-80))
      if (!open || tab !== 'chat') onUnreadDelta?.(newCallouts.length)
    }
  }, [history, open, tab, onUnreadDelta])

  // Gentle simulated community banter every 35s
  useEffect(() => {
    const timer = window.setInterval(() => {
      const sample = AMBIENT_CHAT[nextInt('chatdock:ambient', AMBIENT_CHAT.length)]
      setMessages((prev) => [
        ...prev,
        {
          id: `sim-${Date.now()}-${nextInt('chatdock:id', 9999)}`,
          user: sample.user,
          badge: sample.badge,
          text: sample.text,
          tone: 'community' as const,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        } satisfies ChatMessage,
      ].slice(-80))
      if (!open || tab !== 'chat') onUnreadDelta?.(1)
    }, 35_000)
    return () => window.clearInterval(timer)
  }, [open, tab, onUnreadDelta])

  useEffect(() => {
    if (open && tab === 'chat' && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages, open, tab])

  const sendMessage = () => {
    const trimmed = composer.trim()
    if (!trimmed) return
    playSound('click')
    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        user: 'You',
        badge: vipRank,
        text: trimmed,
        tone: 'user' as const,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      } satisfies ChatMessage,
    ].slice(-80))
    setComposer('')
  }

  // Session Stats
  const sessionRounds = useMemo(
    () => deriveRounds(history, sessionStatsStartedAt),
    [history, sessionStatsStartedAt],
  )
  const stats = useMemo(() => {
    let wins = 0
    let losses = 0
    let bestMult = 0
    for (const r of sessionRounds) {
      if (r.net > 0) wins += 1
      else losses += 1
      if (r.multiplier > bestMult) bestMult = r.multiplier
    }
    const netPnl = sessionRounds.length > 0
      ? sessionRounds[sessionRounds.length - 1].cumulativePnl
      : 0
    return {
      rounds: sessionRounds.length,
      wins,
      losses,
      netPnl,
      bestMult,
    }
  }, [sessionRounds])

  // All-time progress for claimable milestones
  const allRounds = useMemo(() => deriveRounds(history, 0), [history])
  const milestoneDefs = useMemo(() => {
    const totalRounds = allRounds.length
    const maxMult = allRounds.reduce((m, r) => Math.max(m, r.multiplier), 0)
    const uniqueGames = new Set(allRounds.map((r) => r.game).filter(Boolean)).size
    const tableRounds = allRounds.filter((r) => r.game && TABLE_GAMES.has(r.game)).length

    return [
      {
        id: 'first-round',
        title: 'First Round',
        description: 'Complete your first practice round',
        reward: 100,
        current: Math.min(1, totalRounds),
        target: 1,
      },
      {
        id: 'ten-rounds',
        title: '10 Rounds',
        description: 'Complete 10 practice rounds',
        reward: 250,
        current: Math.min(10, totalRounds),
        target: 10,
      },
      {
        id: 'hit-5x',
        title: '5× Hit',
        description: 'Land a 5.00× or higher practice multiplier',
        reward: 300,
        current: Math.min(5, Number(maxMult.toFixed(2))),
        target: 5,
      },
      {
        id: 'hit-25x',
        title: '25× Hit',
        description: 'Land a 25.00× or higher practice multiplier',
        reward: 750,
        current: Math.min(25, Number(maxMult.toFixed(2))),
        target: 25,
      },
      {
        id: 'explorer',
        title: 'Explorer',
        description: 'Try 3 different simulator games',
        reward: 200,
        current: Math.min(3, uniqueGames),
        target: 3,
      },
      {
        id: 'table-master',
        title: 'Table Master',
        description: 'Play 5 rounds across table games',
        reward: 300,
        current: Math.min(5, tableRounds),
        target: 5,
      },
    ]
  }, [allRounds])

  const claimableCount = milestoneDefs.filter(
    (m) => m.current >= m.target && !claimedMilestones.includes(m.id),
  ).length

  if (!open) return null

  return (
    <aside
      aria-label="Community Chat, Live Stats, and Milestones"
      className="fixed inset-y-0 right-0 z-40 flex w-[min(340px,100vw)] flex-col border-l border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl xl:sticky xl:top-0 xl:z-20 xl:h-screen xl:w-[340px] xl:shrink-0 xl:shadow-none"
    >
      {/* Header & Tabs */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-3">
        <div className="grid flex-1 grid-cols-3 rounded-lg bg-[var(--bg-canvas)] p-1">
          <button
            type="button"
            onClick={() => onTabChange('chat')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-bold transition ${
              tab === 'chat'
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Chat
          </button>
          <button
            type="button"
            onClick={() => onTabChange('stats')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-bold transition ${
              tab === 'stats'
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Live Stats
          </button>
          <button
            type="button"
            onClick={() => onTabChange('milestones')}
            className={`relative flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-bold transition ${
              tab === 'milestones'
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Award className="h-3.5 w-3.5" />
            Goals
            {claimableCount > 0 && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" />
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close dock"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tab 1: Chat */}
      {tab === 'chat' && (
        <>
          <div className="border-b border-[var(--border)]/70 bg-[var(--bg-canvas)]/60 px-3.5 py-2 text-[11px] text-[var(--text-muted)]">
            Simulated community room · Practice credits only
          </div>
          <div
            ref={listRef}
            className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3"
            aria-live="polite"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl border p-2.5 text-xs leading-5 ${
                  msg.tone === 'bigwin'
                    ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10'
                    : msg.tone === 'user'
                      ? 'border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary)]/12'
                      : 'border-[var(--border)]/80 bg-[var(--bg-surface)]/70'
                }`}
              >
                <div className="mb-1 flex items-center gap-1.5">
                  {msg.tone === 'bigwin' && <Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" />}
                  <span
                    className={`font-bold ${
                      msg.tone === 'bigwin'
                        ? 'text-[var(--accent-primary)]'
                        : msg.tone === 'user'
                          ? 'text-[var(--accent-secondary-hover)]'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {msg.user}
                  </span>
                  {msg.badge && (
                    <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[9px] font-bold capitalize text-[var(--accent-gold)]">
                      {msg.badge}
                    </span>
                  )}
                  <span className="ml-auto text-[10px] text-[var(--text-muted)] tabular-nums">{msg.time}</span>
                </div>
                <p className="text-[var(--text-secondary)]">{msg.text}</p>
              </div>
            ))}
          </div>
          <div className="border-t border-[var(--border)] bg-[var(--bg-panel)] p-3">
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5 focus-within:border-[var(--accent-secondary)]">
              <input
                type="text"
                value={composer}
                onChange={(event) => setComposer(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') sendMessage()
                }}
                placeholder="Post to practice room…"
                aria-label="Chat message"
                className="min-w-0 flex-1 bg-transparent px-2 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              <button
                type="button"
                onClick={sendMessage}
                aria-label="Send message"
                className="stake-cta-primary grid h-8 w-8 shrink-0 place-items-center rounded-md"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Tab 2: Live Stats (PnL Chart) */}
      {tab === 'stats' && (
        <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Live Session Stats</h3>
              <p className="text-[11px] text-[var(--text-muted)]">Real-time practice PnL tracker</p>
            </div>
            <button
              type="button"
              onClick={() => {
                playSound('click')
                resetSessionStats()
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Net PnL</p>
              <p
                className={`mt-1 text-base font-extrabold tabular-nums ${
                  stats.netPnl >= 0 ? 'text-[var(--accent-primary)]' : 'text-[var(--accent-danger)]'
                }`}
              >
                {stats.netPnl >= 0 ? '+' : ''}
                {formatCredits(stats.netPnl)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Best Multiplier</p>
              <p className="mt-1 text-base font-extrabold text-[var(--accent-gold)] tabular-nums">
                {stats.bestMult > 0 ? formatMultiplier(stats.bestMult) : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Rounds</p>
              <p className="mt-1 text-base font-extrabold text-[var(--text-primary)] tabular-nums">{stats.rounds}</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Wins / Losses</p>
              <p className="mt-1 text-base font-extrabold tabular-nums">
                <span className="text-[var(--accent-primary)]">{stats.wins}</span>
                <span className="mx-1 text-[var(--text-muted)]">/</span>
                <span className="text-[var(--accent-danger)]">{stats.losses}</span>
              </p>
            </div>
          </div>

          <EquityCurveChart rounds={sessionRounds} />

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/60 p-3 text-[11px] leading-5 text-[var(--text-secondary)]">
            Session stats track your simulated rounds in virtual <strong className="text-[var(--text-primary)]">GC</strong> practice credits. Resetting clears only this session curve.
          </div>
        </div>
      )}

      {/* Tab 3: Milestones */}
      {tab === 'milestones' && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Practice Milestones</h3>
              <p className="text-[11px] text-[var(--text-muted)]">Unlock bonus virtual GC credits</p>
            </div>
            <Trophy className="h-4 w-4 text-[var(--accent-gold)]" />
          </div>

          <div className="space-y-2.5">
            {milestoneDefs.map((item) => {
              const claimed = claimedMilestones.includes(item.id)
              const ready = item.current >= item.target && !claimed
              const pct = Math.min(100, Math.round((item.current / item.target) * 100))

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3 transition ${
                    ready
                      ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/8'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-[var(--text-primary)]">{item.title}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{item.description}</p>
                    </div>
                    <span className="shrink-0 rounded-md bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--accent-gold)] tabular-nums">
                      +{item.reward} GC
                    </span>
                  </div>

                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        claimed || ready ? 'bg-[var(--accent-primary)]' : 'bg-[var(--accent-secondary)]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px]">
                    <span className="text-[var(--text-muted)] tabular-nums">
                      {item.current} / {item.target}
                    </span>
                    {claimed ? (
                      <span className="inline-flex items-center gap-1 font-bold text-[var(--accent-primary)]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Claimed
                      </span>
                    ) : ready ? (
                      <button
                        type="button"
                        onClick={() => {
                          playSound('win')
                          claimMilestone(item.id, item.reward, item.title)
                        }}
                        className="stake-cta-primary rounded-md px-3 py-1 text-[11px] font-extrabold"
                      >
                        Claim +{item.reward} GC
                      </button>
                    ) : (
                      <span className="font-semibold text-[var(--text-muted)]">{pct}%</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </aside>
  )
}
