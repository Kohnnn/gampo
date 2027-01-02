import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Award,
  BarChart3,
  CheckCircle2,
  CloudRain,
  Coins,
  ExternalLink,
  MessageSquare,
  Play,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react'
import { catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { nextInt, verifyRoll } from '../core/rng'
import { spinReplayStore, type SpinReplayRecord } from '../core/spinReplayStore'
import { walletStore } from '../core/walletStore'
import { playSound } from '../core/audio'
import type { GameSlug, LedgerEntry } from '../core/types'
import { readStorage, writeStorage } from '../utils/storage.js'

export type ChatDockTab = 'chat' | 'stats' | 'milestones'

export type ChatRoomId = 'global-vip' | 'slots-hunts' | 'cs2-arena' | 'sports'

export interface ChatRoomDef {
  id: ChatRoomId
  label: string
  shortLabel: string
  subtitle: string
}

export const CHAT_ROOMS: readonly ChatRoomDef[] = [
  {
    id: 'global-vip',
    label: 'Global VIP',
    shortLabel: 'Global VIP',
    subtitle: 'VIP floor lounge · Virtual GC only',
  },
  {
    id: 'slots-hunts',
    label: 'Slots & Hunts',
    shortLabel: 'Slots & Hunts',
    subtitle: 'Spin replays & bonus hunts · Virtual GC',
  },
  {
    id: 'cs2-arena',
    label: 'CS2 Arena',
    shortLabel: 'CS2 Arena',
    subtitle: 'Case openings, Battles & Skins · Virtual GC',
  },
  {
    id: 'sports',
    label: 'Sports',
    shortLabel: 'Sports',
    subtitle: 'Live odds, Esports & parlays · Virtual GC',
  },
] as const

export const RAIN_MIN_GC = 25
export const RAIN_MAX_GC = 150
export const RAIN_COOLDOWN_MS = 90_000
export const RAIN_STORAGE_KEY = 'gampo_v2_chat_rain_state'

export interface ChatDockProps {
  open: boolean
  tab: ChatDockTab
  onTabChange: (tab: ChatDockTab) => void
  onClose: () => void
  onUnreadDelta?: (count: number) => void
}

export interface ReplayCardPayload {
  replayId?: string
  slotId?: string
  gameSlug?: GameSlug
  gameTitle: string
  multiplier: number
  payoutGc: number
  stakeGc: number
  route: string
  isSlotReplay: boolean
}

export interface RainDropPayload {
  id: string
  room: ChatRoomId
  amountGc: number
  bucket: number
  createdAt: number
}

interface ChatMessage {
  id: string
  room: ChatRoomId
  user: string
  badge?: string
  text: string
  tone: 'community' | 'user' | 'bigwin' | 'replay'
  time: string
  replayCard?: ReplayCardPayload
}

interface PersistedRainState {
  lastClaimedAt: number
  claimCount: number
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

const CS2_GAMES = new Set<GameSlug>([
  'cases',
  'upgrader',
  'case-battles',
  'skin-roulette',
  'skin-jackpot',
  'skin-coinflip',
])

export function buildReplayCardPath(slotId: string, replayId: string): string {
  const cleanSlot = slotId.trim().replace(/^\/+/, '')
  const cleanReplay = replayId.trim()
  return `/${cleanSlot}?replay=${encodeURIComponent(cleanReplay)}`
}

export function computeDeterministicRainDrop(
  room: ChatRoomId,
  bucketIndex: number,
  seedSalt = 'gampo-rain-v216',
): RainDropPayload {
  const safeBucket = Math.max(0, Math.floor(Number.isFinite(bucketIndex) ? bucketIndex : 0))
  const roll = verifyRoll(seedSalt, room, safeBucket, `chat-rain:${room}`)
  const span = RAIN_MAX_GC - RAIN_MIN_GC + 1
  const rawAmount = RAIN_MIN_GC + Math.floor(roll * span)
  const amountGc = Math.min(RAIN_MAX_GC, Math.max(RAIN_MIN_GC, rawAmount))
  return {
    id: `rain-${room}-${safeBucket}`,
    room,
    amountGc,
    bucket: safeBucket,
    createdAt: safeBucket * RAIN_COOLDOWN_MS,
  }
}

export function rollRainDropAmountGc(scope = 'chatdock:rain'): number {
  const span = RAIN_MAX_GC - RAIN_MIN_GC + 1
  const amount = RAIN_MIN_GC + nextInt(scope, span)
  return Math.min(RAIN_MAX_GC, Math.max(RAIN_MIN_GC, amount))
}

export function getRainCooldownRemainingMs(lastClaimedAt: number, nowMs = Date.now()): number {
  if (!Number.isFinite(lastClaimedAt) || lastClaimedAt <= 0) return 0
  return Math.max(0, RAIN_COOLDOWN_MS - Math.max(0, nowMs - lastClaimedAt))
}

function formatCooldownCompact(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000))
  const mins = Math.floor(secs / 60)
  const rem = secs % 60
  if (mins > 0) return `${mins}m ${String(rem).padStart(2, '0')}s`
  return `${rem}s`
}

function loadRainState(): PersistedRainState {
  const stored = readStorage<Partial<PersistedRainState> | null>(RAIN_STORAGE_KEY, null)
  const lastClaimedAt =
    stored && typeof stored.lastClaimedAt === 'number' && Number.isFinite(stored.lastClaimedAt)
      ? stored.lastClaimedAt
      : 0
  const claimCount =
    stored && typeof stored.claimCount === 'number' && Number.isFinite(stored.claimCount)
      ? Math.max(0, Math.floor(stored.claimCount))
      : 0
  return { lastClaimedAt, claimCount }
}

const SEED_MESSAGES: ChatMessage[] = [
  // Global VIP
  {
    id: 'seed-vip-1',
    room: 'global-vip',
    user: 'Atlas',
    badge: 'Silver',
    text: 'Running 16-row Plinko variance sessions with 10 GC stakes today.',
    tone: 'community',
    time: 'now',
  },
  {
    id: 'seed-vip-2',
    room: 'global-vip',
    user: 'Mira',
    badge: 'Gold',
    text: 'Pop out the Live Stats HUD to watch your green/red PnL curve update in real time.',
    tone: 'community',
    time: 'now',
  },
  {
    id: 'seed-vip-3',
    room: 'global-vip',
    user: 'Orion',
    badge: 'Diamond',
    text: 'Landed a 6.40× hit on Mines after 4 clean gems!',
    tone: 'bigwin',
    time: 'now',
  },
  // Slots & Hunts
  {
    id: 'seed-slots-1',
    room: 'slots-hunts',
    user: 'Sora',
    badge: 'Platinum',
    text: 'Opening a 6-bonus hunt across Gates Ascent, Wanted Revelation, and Prism Pop.',
    tone: 'community',
    time: 'now',
  },
  {
    id: 'seed-slots-2',
    room: 'slots-hunts',
    user: 'Vega',
    badge: 'Gold',
    text: 'Share any 10×+ spin replay right here — teammates can watch the exact seed replay!',
    tone: 'community',
    time: 'now',
  },
  // CS2 Arena
  {
    id: 'seed-cs2-1',
    room: 'cs2-arena',
    user: 'Kestrel',
    badge: 'Diamond',
    text: '4-way Crazy Case Battle just dropped a Covert knife on the final round!',
    tone: 'bigwin',
    time: 'now',
  },
  {
    id: 'seed-cs2-2',
    room: 'cs2-arena',
    user: 'Riven',
    badge: 'Silver',
    text: 'Sniped a 5× Upgrader ticket on the AWP Dragon Lore track.',
    tone: 'community',
    time: 'now',
  },
  // Sports
  {
    id: 'seed-sports-1',
    room: 'sports',
    user: 'Juno',
    badge: 'Platinum',
    text: 'NAVI vs Vitality Map 2 is heating up — locking a 3-leg Esports + NBA parlay boost.',
    tone: 'community',
    time: 'now',
  },
  {
    id: 'seed-sports-2',
    room: 'sports',
    user: 'Lyra',
    badge: 'Gold',
    text: '50% Partial Cash-Out on the Sportsbook saved my soccer parlay in the 78th minute.',
    tone: 'community',
    time: 'now',
  },
]

const AMBIENT_CHAT_BY_ROOM: Record<ChatRoomId, Array<{ user: string; badge: string; text: string }>> = {
  'global-vip': [
    { user: 'Nova', badge: 'Gold', text: 'Auto-betting 10 rounds on Dice at 2.00× target to track session curve stability.' },
    { user: 'Sable', badge: 'Silver', text: 'Blackjack basic strategy keeps the variance band super crisp over 25 hands.' },
    { user: 'Juno', badge: 'Platinum', text: 'Verified my last Crash nonce in the Fairness modal — exact SHA-256 match.' },
    { user: 'Lyra', badge: 'Gold', text: 'Pinned Plinko, Crash, and Mines to the quick rail for instant switching.' },
  ],
  'slots-hunts': [
    { user: 'Kaede', badge: 'Diamond', text: 'Celestial Princess dropped a 50× multiplier orb on free spin #9!' },
    { user: 'Taro', badge: 'Gold', text: 'Obsidian Shatter cascades are popping off on Boost mode tonight.' },
    { user: 'Mina', badge: 'Platinum', text: 'Bonus Hunt break-even is 184× — two super bonuses left to open.' },
    { user: 'Cyrus', badge: 'Silver', text: 'Ghostblade Strike sticky wilds lined up across reels 2, 3, and 4.' },
  ],
  'cs2-arena': [
    { user: 'Zed', badge: 'Platinum', text: 'Skin Roulette hit Emerald 14× back-to-back in the CS2 lounge!' },
    { user: 'Nyx', badge: 'Gold', text: 'Locked my Doppler Karambit in Vault Inventory so bulk-sell never touches it.' },
    { user: 'Hawk', badge: 'Diamond', text: 'Spinning up a 2v2 Team Case Battle — high-tier covert crates only.' },
    { user: 'Echo', badge: 'Silver', text: 'Skin Coinflip 50/50 streak hit 4 wins in a row.' },
  ],
  sports: [
    { user: 'Vale', badge: 'Gold', text: 'T1 vs Gen.G Game 2 First Blood + Match Winner Bet Builder boosted +18%.' },
    { user: 'Dax', badge: 'Platinum', text: 'Live 2D pitch xG tracker is showing heavy home pressure — riding the live total.' },
    { user: 'Kira', badge: 'Silver', text: 'FaZe vs Spirit CS2 Map Handicap -1.5 priced clean at 2.35.' },
    { user: 'Rex', badge: 'Diamond', text: '4-leg NBA + Champions Cup parlay locked with +20% boost.' },
  ],
}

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

function roomForGame(game?: GameSlug): ChatRoomId {
  if (!game) return 'global-vip'
  if (CS2_GAMES.has(game)) return 'cs2-arena'
  const meta = catalogBySlug[game]
  if (meta?.category === 'slots') return 'slots-hunts'
  return 'global-vip'
}

function resolveLatestBigHitCard(
  replays: readonly SpinReplayRecord[],
  history: readonly LedgerEntry[],
): ReplayCardPayload | null {
  const latestReplay = replays[0]
  if (latestReplay) {
    const meta = catalogBySlug[latestReplay.slotId as GameSlug]
    return {
      replayId: latestReplay.id,
      slotId: latestReplay.slotId,
      gameSlug: latestReplay.slotId as GameSlug,
      gameTitle: meta?.title ?? latestReplay.slotId,
      multiplier: round2(latestReplay.winMultiplier),
      payoutGc: round2(latestReplay.totalPayout),
      stakeGc: round2(latestReplay.stake),
      route: buildReplayCardPath(latestReplay.slotId, latestReplay.id),
      isSlotReplay: true,
    }
  }

  // Fallback: pull most recent winning return from walletStore ledger
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i]
    if (entry.kind !== 'return' || entry.amount <= 0) continue
    let stakeAmt = 0
    for (let j = i - 1; j >= Math.max(0, i - 3); j -= 1) {
      if (history[j].kind === 'stake' && (!entry.game || history[j].game === entry.game)) {
        stakeAmt = Math.abs(history[j].amount)
        break
      }
    }
    const metaMult = Number(entry.meta?.multiplier)
    const mult = Number.isFinite(metaMult) && metaMult > 0
      ? round2(metaMult)
      : stakeAmt > 0
        ? round2(entry.amount / stakeAmt)
        : 1
    const slug = entry.game
    const catalogItem = slug ? catalogBySlug[slug] : undefined
    const matchedReplay = slug ? replays.find((r) => r.slotId === slug) : undefined
    if (matchedReplay) {
      return {
        replayId: matchedReplay.id,
        slotId: matchedReplay.slotId,
        gameSlug: slug,
        gameTitle: catalogItem?.title ?? matchedReplay.slotId,
        multiplier: round2(matchedReplay.winMultiplier),
        payoutGc: round2(matchedReplay.totalPayout),
        stakeGc: round2(matchedReplay.stake),
        route: buildReplayCardPath(matchedReplay.slotId, matchedReplay.id),
        isSlotReplay: true,
      }
    }
    return {
      gameSlug: slug,
      gameTitle: catalogItem?.title ?? slug ?? 'GamPo Studio',
      multiplier: mult,
      payoutGc: round2(entry.amount),
      stakeGc: round2(stakeAmt),
      route: catalogItem?.route ?? (slug ? `/${slug}` : '/'),
      isSlotReplay: false,
    }
  }

  return null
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
        aria-label="Session profit and loss chart"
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
          Play a round to plot your live equity curve.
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
  const navigate = useNavigate()
  const history = walletStore((s) => s.history)
  const vipRank = walletStore((s) => s.vipRank)
  const claimedMilestones = walletStore((s) => s.claimedMilestones)
  const claimMilestone = walletStore((s) => s.claimMilestone)
  const claimCredits = walletStore((s) => s.claimPracticeCredits)
  const pushToast = walletStore((s) => s.pushToast)
  const sessionStatsStartedAt = walletStore((s) => s.sessionStatsStartedAt)
  const resetSessionStats = walletStore((s) => s.resetSessionStats)
  const replays = spinReplayStore((s) => s.replays)
  const setActiveReplayId = spinReplayStore((s) => s.setActiveReplayId)

  const [activeRoom, setActiveRoom] = useState<ChatRoomId>('global-vip')
  const [messages, setMessages] = useState<ChatMessage[]>(SEED_MESSAGES)
  const [composer, setComposer] = useState('')
  const [rainState, setRainState] = useState<PersistedRainState>(() => loadRainState())
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [rainFeedback, setRainFeedback] = useState<string | null>(null)
  const [shareFeedback, setShareFeedback] = useState<string | null>(null)
  const seenReturnIdsRef = useRef<Set<string>>(new Set(history.map((h) => h.id)))
  const listRef = useRef<HTMLDivElement>(null)

  // Tick cooldown timer once per second while chat tab is open
  useEffect(() => {
    if (!open || tab !== 'chat') return undefined
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open, tab])

  // Sync big wins from walletStore history into the relevant chat room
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
          const gameTitle = entry.game ? catalogBySlug[entry.game]?.title ?? entry.game : 'GamPo Studio'
          newCallouts.push({
            id: `win-${entry.id}`,
            room: roomForGame(entry.game),
            user: 'Big Floor Hit',
            badge: mult >= 2 ? formatMultiplier(mult) : undefined,
            text: `You landed ${formatCredits(entry.amount)} on ${gameTitle}!`,
            tone: 'bigwin',
            time: new Date(entry.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          })
        }
      }
    }

    if (newCallouts.length > 0) {
      setMessages((prev) => [...prev, ...newCallouts].slice(-120))
      if (!open || tab !== 'chat') onUnreadDelta?.(newCallouts.length)
    }
  }, [history, open, tab, onUnreadDelta])

  // Room-relevant ambient community activity every 32s (deterministic rng.ts stream)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const targetRoom = CHAT_ROOMS[nextInt('chatdock:room', CHAT_ROOMS.length)].id
      const pool = AMBIENT_CHAT_BY_ROOM[targetRoom]
      const sample = pool[nextInt(`chatdock:ambient:${targetRoom}`, pool.length)]
      setMessages((prev) => [
        ...prev,
        {
          id: `amb-${Date.now()}-${nextInt('chatdock:id', 9999)}`,
          room: targetRoom,
          user: sample.user,
          badge: sample.badge,
          text: sample.text,
          tone: 'community' as const,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        } satisfies ChatMessage,
      ].slice(-120))
      if (!open || tab !== 'chat') onUnreadDelta?.(1)
    }, 32_000)
    return () => window.clearInterval(timer)
  }, [open, tab, onUnreadDelta])

  const roomMessages = useMemo(
    () => messages.filter((msg) => msg.room === activeRoom),
    [messages, activeRoom],
  )

  useEffect(() => {
    if (open && tab === 'chat' && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [roomMessages, open, tab, activeRoom])

  // Active deterministic Virtual GC Rain Drop for current room & bucket
  const cooldownRemainingMs = getRainCooldownRemainingMs(rainState.lastClaimedAt, nowTick)
  const rainReady = cooldownRemainingMs === 0
  const rainBucket = Math.floor(nowTick / RAIN_COOLDOWN_MS) + rainState.claimCount
  const activeRainDrop = useMemo(
    () => computeDeterministicRainDrop(activeRoom, rainBucket),
    [activeRoom, rainBucket],
  )

  const latestBigHit = useMemo(
    () => resolveLatestBigHitCard(replays, history),
    [replays, history],
  )

  const handleClaimRainDrop = () => {
    const now = Date.now()
    const remaining = getRainCooldownRemainingMs(rainState.lastClaimedAt, now)
    if (remaining > 0) {
      playSound('click')
      setRainFeedback(`Next drop ready in ${formatCooldownCompact(remaining)}`)
      return
    }

    const amountGc = activeRainDrop.amountGc
    claimCredits(amountGc)
    playSound('slotCoinShower')

    const nextState: PersistedRainState = {
      lastClaimedAt: now,
      claimCount: rainState.claimCount + 1,
    }
    setRainState(nextState)
    setNowTick(now)
    writeStorage(RAIN_STORAGE_KEY, nextState)

    const roomLabel = CHAT_ROOMS.find((r) => r.id === activeRoom)?.label ?? 'Community'
    const toastMsg = `+${amountGc} GC Virtual Rain credited in ${roomLabel}!`
    setRainFeedback(`Claimed +${amountGc} GC!`)
    pushToast({
      id: `rain-toast-${now}-${nextInt('chatdock:rain-toast', 9999)}`,
      title: 'Virtual GC Rain Claimed!',
      message: toastMsg,
      tone: 'success',
      durationMs: 3800,
      createdAt: now,
    })

    setMessages((prev) => [
      ...prev,
      {
        id: `rain-claim-${now}`,
        room: activeRoom,
        user: 'GC Rain Bot',
        badge: `+${amountGc} GC`,
        text: `You caught a +${amountGc} GC Virtual Rain Drop in ${roomLabel}!`,
        tone: 'bigwin' as const,
        time: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      } satisfies ChatMessage,
    ].slice(-120))
  }

  const handleShareLastBigHit = () => {
    playSound('click')
    if (!latestBigHit) {
      setShareFeedback('Land a winning round or 10×+ slot spin to share a Replay Card!')
      window.setTimeout(() => setShareFeedback(null), 3200)
      return
    }

    const now = Date.now()
    setShareFeedback(null)
    setMessages((prev) => [
      ...prev,
      {
        id: `replay-share-${now}-${nextInt('chatdock:share', 9999)}`,
        room: activeRoom,
        user: 'You',
        badge: vipRank,
        text: latestBigHit.isSlotReplay
          ? `Shared a verified ${formatMultiplier(latestBigHit.multiplier)} replay on ${latestBigHit.gameTitle}!`
          : `Shared a ${formatMultiplier(latestBigHit.multiplier)} hit on ${latestBigHit.gameTitle}!`,
        tone: 'replay' as const,
        time: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        replayCard: latestBigHit,
      } satisfies ChatMessage,
    ].slice(-120))
  }

  const handleOpenReplayCard = (card: ReplayCardPayload) => {
    playSound('click')
    if (card.isSlotReplay && card.replayId) {
      setActiveReplayId(card.replayId)
    }
    navigate(card.route)
  }

  const sendMessage = () => {
    const trimmed = composer.trim()
    if (!trimmed) return
    playSound('click')
    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}-${nextInt('chatdock:msg', 9999)}`,
        room: activeRoom,
        user: 'You',
        badge: vipRank,
        text: trimmed,
        tone: 'user' as const,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      } satisfies ChatMessage,
    ].slice(-120))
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
        description: 'Complete your first round',
        reward: 100,
        current: Math.min(1, totalRounds),
        target: 1,
      },
      {
        id: 'ten-rounds',
        title: '10 Rounds',
        description: 'Complete 10 rounds',
        reward: 250,
        current: Math.min(10, totalRounds),
        target: 10,
      },
      {
        id: 'hit-5x',
        title: '5× Hit',
        description: 'Land a 5.00× or higher multiplier',
        reward: 300,
        current: Math.min(5, Number(maxMult.toFixed(2))),
        target: 5,
      },
      {
        id: 'hit-25x',
        title: '25× Hit',
        description: 'Land a 25.00× or higher multiplier',
        reward: 750,
        current: Math.min(25, Number(maxMult.toFixed(2))),
        target: 25,
      },
      {
        id: 'explorer',
        title: 'Explorer',
        description: 'Try 3 different studio games',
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

  const activeRoomDef = CHAT_ROOMS.find((r) => r.id === activeRoom) ?? CHAT_ROOMS[0]

  return (
    <aside
      aria-label="Community Chat, Live Stats, and Milestones"
      className="fixed inset-y-0 right-0 z-40 flex w-[min(340px,100vw)] flex-col border-l border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl xl:sticky xl:top-0 xl:z-20 xl:h-screen xl:w-[340px] xl:shrink-0 xl:shadow-none"
    >
      {/* Header & Top Tabs */}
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

      {/* Tab 1: Interactive Chat Rooms + Rain Drop + Replay Cards */}
      {tab === 'chat' && (
        <>
          {/* 4 Sleek Room Tabs */}
          <div
            role="tablist"
            aria-label="Chat rooms"
            className="grid grid-cols-2 gap-1 border-b border-[var(--border)]/80 bg-[var(--bg-canvas)]/75 p-2"
          >
            {CHAT_ROOMS.map((room) => {
              const active = room.id === activeRoom
              return (
                <button
                  key={room.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    playSound('click')
                    setActiveRoom(room.id)
                  }}
                  className={`truncate rounded-lg border px-2 py-1.5 text-[10.5px] font-extrabold transition ${
                    active
                      ? 'border-[#00e701]/55 bg-[#00e701]/14 text-[#00e701]'
                      : 'border-transparent bg-[var(--bg-surface)]/65 text-[var(--text-muted)] hover:border-[var(--border)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {room.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)]/60 bg-[var(--bg-canvas)]/45 px-3 py-1.5 text-[10.5px] text-[var(--text-muted)]">
            <span className="truncate">{activeRoomDef.subtitle}</span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono font-bold text-[#00e701]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
              LIVE
            </span>
          </div>

          {/* Interactive Virtual GC Rain Drop Card */}
          <div className="border-b border-[var(--border)]/70 px-3 py-2.5">
            <div
              data-testid="chat-rain-drop-card"
              className={`rounded-xl border p-2.5 transition ${
                rainReady
                  ? 'border-amber-400/45 bg-[linear-gradient(135deg,rgba(245,196,81,0.16),rgba(0,231,1,0.08))] shadow-[0_0_20px_rgba(245,196,81,0.12)]'
                  : 'border-[var(--border)] bg-[var(--bg-canvas)]/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                      rainReady
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    <CloudRain className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-black text-[var(--text-primary)]">
                      Virtual GC Rain Drop
                    </p>
                    <p className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                      {rainReady
                        ? `Drop ready in ${activeRoomDef.label} · 25–150 GC`
                        : `Cooldown · Next drop in ${formatCooldownCompact(cooldownRemainingMs)}`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleClaimRainDrop}
                  disabled={!rainReady}
                  data-testid="chat-rain-claim-btn"
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10.5px] font-black transition ${
                    rainReady
                      ? 'bg-[#00e701] text-[#041d08] shadow-sm hover:brightness-110 active:scale-[0.98]'
                      : 'cursor-not-allowed border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  <Coins className="h-3.5 w-3.5" />
                  <span>{rainReady ? `Claim +${activeRainDrop.amountGc}` : formatCooldownCompact(cooldownRemainingMs)}</span>
                </button>
              </div>
              {rainFeedback && (
                <p className="mt-1.5 text-[10px] font-bold text-[#00e701]">{rainFeedback}</p>
              )}
            </div>
          </div>

          {/* Room Messages Feed */}
          <div
            ref={listRef}
            className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3"
            aria-live="polite"
          >
            {roomMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl border p-2.5 text-xs leading-5 ${
                  msg.tone === 'replay'
                    ? 'border-amber-400/45 bg-[linear-gradient(135deg,rgba(245,196,81,0.12),rgba(13,17,23,0.92))]'
                    : msg.tone === 'bigwin'
                      ? 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10'
                      : msg.tone === 'user'
                        ? 'border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary)]/12'
                        : 'border-[var(--border)]/80 bg-[var(--bg-surface)]/70'
                }`}
              >
                <div className="mb-1 flex items-center gap-1.5">
                  {(msg.tone === 'bigwin' || msg.tone === 'replay') && (
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
                  )}
                  <span
                    className={`truncate font-bold ${
                      msg.tone === 'bigwin' || msg.tone === 'replay'
                        ? 'text-[var(--accent-primary)]'
                        : msg.tone === 'user'
                          ? 'text-[var(--accent-secondary-hover)]'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {msg.user}
                  </span>
                  {msg.badge && (
                    <span className="shrink-0 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[9px] font-bold capitalize text-[var(--accent-gold)]">
                      {msg.badge}
                    </span>
                  )}
                  <span className="ml-auto shrink-0 text-[10px] text-[var(--text-muted)] tabular-nums">{msg.time}</span>
                </div>

                <p className="text-[var(--text-secondary)]">{msg.text}</p>

                {/* Rich Clickable Spin Replay / Big Hit Card */}
                {msg.replayCard && (
                  <button
                    type="button"
                    data-testid="chat-replay-card"
                    onClick={() => handleOpenReplayCard(msg.replayCard!)}
                    className="mt-2 flex w-full items-center justify-between gap-2 rounded-lg border border-[#00e701]/40 bg-[#0b131c]/95 px-2.5 py-2 text-left transition hover:border-[#00e701] hover:bg-[#101c28]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[11px] font-black text-white">
                          {msg.replayCard.gameTitle}
                        </span>
                        <span className="shrink-0 rounded bg-[#00e701]/15 px-1.5 py-0.5 font-mono text-[10px] font-black text-[#00e701]">
                          {formatMultiplier(msg.replayCard.multiplier)}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[10.5px] font-bold text-amber-300 tabular-nums">
                        +{formatCredits(msg.replayCard.payoutGc)}
                        {msg.replayCard.stakeGc > 0 && (
                          <span className="ml-1.5 font-normal text-[var(--text-muted)]">
                            on {formatCredits(msg.replayCard.stakeGc)}
                          </span>
                        )}
                      </p>
                    </div>

                    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#00e701] px-2 py-1 text-[10px] font-black text-[#041d08]">
                      {msg.replayCard.isSlotReplay ? (
                        <>
                          <Play className="h-3 w-3 fill-current" />
                          <span>Replay</span>
                        </>
                      ) : (
                        <>
                          <ExternalLink className="h-3 w-3" />
                          <span>Open</span>
                        </>
                      )}
                    </span>
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Footer: 1-Tap Share Last Big Hit + Composer */}
          <div className="space-y-2 border-t border-[var(--border)] bg-[var(--bg-panel)] p-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="chat-share-last-hit-btn"
                onClick={handleShareLastBigHit}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-extrabold text-amber-200 transition hover:border-amber-300 hover:bg-amber-500/20"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {latestBigHit
                    ? `Share Last Big Hit (${formatMultiplier(latestBigHit.multiplier)})`
                    : 'Share Last Big Hit'}
                </span>
              </button>
            </div>

            {shareFeedback && (
              <p className="text-[10px] font-semibold text-amber-300">{shareFeedback}</p>
            )}

            <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-canvas)] p-1.5 focus-within:border-[var(--accent-secondary)]">
              <input
                type="text"
                value={composer}
                onChange={(event) => setComposer(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') sendMessage()
                }}
                placeholder={`Post in ${activeRoomDef.label}…`}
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
              <p className="text-[11px] text-[var(--text-muted)]">Real-time session PnL tracker</p>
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
            Session stats track your rounds in virtual <strong className="text-[var(--text-primary)]">GC</strong> credits. Resetting clears only this session curve.
          </div>
        </div>
      )}

      {/* Tab 3: Milestones */}
      {tab === 'milestones' && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Community Milestones</h3>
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
