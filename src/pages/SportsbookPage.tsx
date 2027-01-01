import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import {
  CheckCircle2,
  Clock,
  Flame,
  Radio,
  RefreshCw,
  Ticket,
  Trash2,
  Trophy,
  X,
} from 'lucide-react'
import { nextFloat } from '../core/rng'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { useWalletStore } from '../core/walletStore'
import { playSound } from '../core/audio'

type Market = { label: string; odds: number }
type Fixture = {
  id: string
  sport: string
  league: string
  home: string
  away: string
  start: string
  live: boolean
  score?: string
  markets: Market[]
}

type SlipPick = {
  fixture: Fixture
  market: Market
}

type SlipMode = 'singles' | 'parlay'

interface SettledSlip {
  id: string
  mode: SlipMode
  legs: number
  stake: number
  odds: number
  payout: number
  won: boolean
  summary: string
  time: string
}

const FALLBACK_FIXTURES: Fixture[] = [
  {
    id: 'neon-fc',
    sport: 'Soccer',
    league: 'Champions Practice Cup',
    home: 'Aurora Foxes',
    away: 'Cobalt Owls',
    start: "Live · 64'",
    live: true,
    score: '1 - 1',
    markets: [
      { label: 'Aurora Foxes', odds: 1.85 },
      { label: 'Draw', odds: 3.35 },
      { label: 'Cobalt Owls', odds: 2.15 },
    ],
  },
  {
    id: 'emerald-derby',
    sport: 'Soccer',
    league: 'Premier Practice League',
    home: 'Emerald Rovers',
    away: 'Harbor City',
    start: "Live · 38'",
    live: true,
    score: '2 - 0',
    markets: [
      { label: 'Emerald Rovers', odds: 1.42 },
      { label: 'Draw', odds: 4.5 },
      { label: 'Harbor City', odds: 6.2 },
    ],
  },
  {
    id: 'pixel-hoops',
    sport: 'Basketball',
    league: 'Metro Hoops Arena',
    home: 'Mint Meteors',
    away: 'Solar Kites',
    start: 'Live · Q3',
    live: true,
    score: '78 - 74',
    markets: [
      { label: 'Mint Meteors', odds: 1.72 },
      { label: 'Solar Kites', odds: 2.18 },
    ],
  },
  {
    id: 'grand-court',
    sport: 'Tennis',
    league: 'Grass Court Open',
    home: 'L. Vance',
    away: 'K. Mercer',
    start: 'In 15 min',
    live: false,
    markets: [
      { label: 'L. Vance', odds: 1.95 },
      { label: 'K. Mercer', odds: 1.91 },
    ],
  },
  {
    id: 'circuit-esports',
    sport: 'Esports',
    league: 'Circuit Masters CS2',
    home: 'Ruby Rooks',
    away: 'Violet Vectors',
    start: 'In 35 min',
    live: false,
    markets: [
      { label: 'Ruby Rooks', odds: 2.25 },
      { label: 'Violet Vectors', odds: 1.64 },
    ],
  },
  {
    id: 'arctic-rink',
    sport: 'Ice Hockey',
    league: 'Northern Rink Series',
    home: 'Glacier Wolves',
    away: 'Timber Bears',
    start: 'In 50 min',
    live: false,
    markets: [
      { label: 'Glacier Wolves', odds: 2.1 },
      { label: 'Draw', odds: 3.9 },
      { label: 'Timber Bears', odds: 2.55 },
    ],
  },
]

function parseFeed(value: unknown): Fixture[] {
  const source: unknown[] = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>).events)
      ? ((value as Record<string, unknown>).events as unknown[])
      : []

  return source.flatMap((raw, index) => {
    if (!raw || typeof raw !== 'object') return []
    const row = raw as Record<string, unknown>
    const markets = Array.isArray(row.markets)
      ? row.markets.flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return []
          const item = entry as Record<string, unknown>
          const odds = Number(item.odds)
          return typeof item.label === 'string' && Number.isFinite(odds) && odds > 1
            ? [{ label: item.label, odds }]
            : []
        })
      : []

    if (typeof row.home !== 'string' || typeof row.away !== 'string' || markets.length === 0) {
      return []
    }
    const startStr = String(row.start ?? 'Scheduled')
    const live = Boolean(row.live) || /live|in-play|q[1-4]|'/i.test(startStr)
    return [
      {
        id: String(row.id ?? `feed-${index}`),
        sport: String(row.sport ?? 'Featured'),
        league: String(row.league ?? 'Practice Feed'),
        home: row.home,
        away: row.away,
        start: startStr,
        live,
        score: typeof row.score === 'string' ? row.score : undefined,
        markets,
      },
    ]
  })
}

export default function SportsbookPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const slipsRef = useRef<HTMLElement | null>(null)

  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  const [fixtures, setFixtures] = useState<Fixture[]>(FALLBACK_FIXTURES)
  const [loading, setLoading] = useState(true)
  const [feedLive, setFeedLive] = useState(false)
  const [heroFailed, setHeroFailed] = useState(false)
  const [slipsHighlighted, setSlipsHighlighted] = useState(false)

  const querySport = searchParams.get('sport')
  const queryView = searchParams.get('view')
  const sportFilter = querySport && querySport.trim() ? querySport : 'All'
  const statusFilter: 'all' | 'live' | 'upcoming' =
    queryView === 'live' || queryView === 'upcoming' ? queryView : 'all'

  const setSportFilter = (nextSport: string) => {
    const next = new URLSearchParams(searchParams)
    if (nextSport === 'All') next.delete('sport')
    else next.set('sport', nextSport)
    setSearchParams(next, { replace: true })
  }

  const setStatusFilter = (nextStatus: 'all' | 'live' | 'upcoming') => {
    const next = new URLSearchParams(searchParams)
    if (nextStatus === 'all') next.delete('view')
    else next.set('view', nextStatus)
    setSearchParams(next, { replace: true })
  }

  useEffect(() => {
    if (location.hash === '#slips' && slipsRef.current) {
      slipsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setSlipsHighlighted(true)
      const timer = window.setTimeout(() => setSlipsHighlighted(false), 1400)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [location.hash])

  const [picks, setPicks] = useState<SlipPick[]>([])
  const [slipMode, setSlipMode] = useState<SlipMode>('parlay')
  const [parlayStake, setParlayStake] = useState('25')
  const [singleStakes, setSingleStakes] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{ text: string; tone: 'win' | 'neutral' | 'error' } | null>(null)
  const [settledSlips, setSettledSlips] = useState<SettledSlip[]>([])

  const loadFeed = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/sportsbook/free-feed')
      if (!res.ok) throw new Error('Feed unavailable')
      const data = parseFeed(await res.json())
      if (data.length > 0) {
        setFixtures(data)
        setFeedLive(true)
      } else {
        setFixtures(FALLBACK_FIXTURES)
        setFeedLive(false)
      }
    } catch {
      setFixtures(FALLBACK_FIXTURES)
      setFeedLive(false)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadFeed()
  }, [])

  const sports = useMemo(
    () => ['All', ...Array.from(new Set(fixtures.map((f) => f.sport)))],
    [fixtures],
  )

  const visibleFixtures = useMemo(() => {
    return fixtures.filter((f) => {
      if (sportFilter !== 'All' && f.sport !== sportFilter) return false
      if (statusFilter === 'live' && !f.live) return false
      if (statusFilter === 'upcoming' && f.live) return false
      return true
    })
  }, [fixtures, sportFilter, statusFilter])

  const togglePick = (fixture: Fixture, market: Market) => {
    playSound('chip')
    setNotice(null)
    setPicks((current) => {
      const existing = current.find((item) => item.fixture.id === fixture.id)
      if (existing && existing.market.label === market.label) {
        return current.filter((item) => item.fixture.id !== fixture.id)
      }
      if (existing) {
        return current.map((item) =>
          item.fixture.id === fixture.id ? { fixture, market } : item,
        )
      }
      return [...current, { fixture, market }]
    })
    setSingleStakes((prev) =>
      prev[fixture.id] ? prev : { ...prev, [fixture.id]: '25' },
    )
  }

  const effectiveMode: SlipMode = picks.length <= 1 ? 'singles' : slipMode

  const parlayOdds = useMemo(
    () => round2(picks.reduce((acc, item) => acc * item.market.odds, 1)),
    [picks],
  )

  const parlayStakeNum = Math.max(0, round2(Number(parlayStake) || 0))

  const singlesTotals = useMemo(() => {
    let totalStake = 0
    let totalReturn = 0
    for (const item of picks) {
      const amt = Math.max(0, round2(Number(singleStakes[item.fixture.id] ?? parlayStake) || 0))
      totalStake += amt
      totalReturn += amt * item.market.odds
    }
    return { totalStake: round2(totalStake), totalReturn: round2(totalReturn) }
  }, [picks, singleStakes, parlayStake])

  const totalSlipStake = effectiveMode === 'parlay' ? parlayStakeNum : singlesTotals.totalStake
  const potentialReturn = effectiveMode === 'parlay'
    ? round2(parlayStakeNum * parlayOdds)
    : singlesTotals.totalReturn

  const impliedProbPct = effectiveMode === 'parlay' && picks.length > 0
    ? Math.min(99, Math.max(0.5, round2(100 / parlayOdds)))
    : null

  const settleSlip = () => {
    if (picks.length === 0) {
      setNotice({ text: 'Select at least one market outcome to build a practice slip.', tone: 'error' })
      return
    }
    if (totalSlipStake <= 0) {
      setNotice({ text: 'Enter a positive GC practice stake.', tone: 'error' })
      return
    }
    if (totalSlipStake > balance) {
      setNotice({ text: 'Insufficient GC practice balance for this slip.', tone: 'error' })
      return
    }

    if (effectiveMode === 'parlay') {
      if (!placeStake(parlayStakeNum, 'guess')) {
        setNotice({ text: 'Unable to place practice stake.', tone: 'error' })
        return
      }
      // Realistic implied probability with ~4% educational overround
      const winThreshold = Math.min(0.92, Math.max(0.02, 0.96 / parlayOdds))
      const won = nextFloat('sportsbook:parlay') < winThreshold
      const payout = won ? round2(parlayStakeNum * parlayOdds) : 0

      if (won) {
        creditReturn(payout, 'guess', { sportsbook: true, mode: 'parlay', multiplier: parlayOdds })
        playSound('win')
        setNotice({
          text: `${picks.length}-leg Parlay landed! Returned ${formatCredits(payout)} (${formatMultiplier(parlayOdds)}).`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        setNotice({
          text: `${picks.length}-leg Parlay settled without return. Implied chance was ${impliedProbPct}%.`,
          tone: 'neutral',
        })
      }

      setSettledSlips((prev) => [
        {
          id: `slip-${Date.now()}`,
          mode: 'parlay' as const,
          legs: picks.length,
          stake: parlayStakeNum,
          odds: parlayOdds,
          payout,
          won,
          summary: picks.map((p) => p.market.label).join(' + '),
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        } satisfies SettledSlip,
        ...prev,
      ].slice(0, 8))
    } else {
      // Singles: settle each leg independently
      let wonLegs = 0
      let totalPayout = 0
      const newRecords: SettledSlip[] = []

      for (const item of picks) {
        const legStake = Math.max(0, round2(Number(singleStakes[item.fixture.id] ?? parlayStake) || 0))
        if (legStake <= 0) continue
        if (!placeStake(legStake, 'guess')) continue
        const winThreshold = Math.min(0.92, Math.max(0.04, 0.96 / item.market.odds))
        const won = nextFloat('sportsbook:single') < winThreshold
        const payout = won ? round2(legStake * item.market.odds) : 0
        if (won) {
          wonLegs += 1
          totalPayout = round2(totalPayout + payout)
          creditReturn(payout, 'guess', { sportsbook: true, mode: 'single', multiplier: item.market.odds })
        }
        newRecords.push({
          id: `slip-${Date.now()}-${item.fixture.id}`,
          mode: 'singles',
          legs: 1,
          stake: legStake,
          odds: item.market.odds,
          payout,
          won,
          summary: `${item.market.label} (${item.fixture.home} vs ${item.fixture.away})`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        })
      }

      if (wonLegs > 0) {
        playSound('win')
        setNotice({
          text: `${wonLegs} of ${newRecords.length} single(s) landed for ${formatCredits(totalPayout)} total return.`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        setNotice({
          text: `Settled ${newRecords.length} single(s) with 0 returns. Review the decimal odds and try another board.`,
          tone: 'neutral',
        })
      }

      setSettledSlips((prev) => [...newRecords, ...prev].slice(0, 8))
    }

    setPicks([])
  }

  return (
    <main className="min-h-screen bg-[#0f231b] text-white">
      {/* Bet365-Style Emerald Masthead */}
      <div className="border-b border-black/35 bg-gradient-to-b from-[#14805e] to-[#0a6b4c] px-4 py-3 shadow-md sm:px-6">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#0f231b]/35 text-[#ffdf1a]">
              <Trophy className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[10px] font-extrabold tracking-[0.2em] text-[#ffdf1a] uppercase">
                GamPo Sportsbook · Practice Mode
              </p>
              <h1 className="text-base font-black tracking-tight text-white sm:text-lg">
                In-Play &amp; Pre-Match Odds Board
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-black/20 px-2.5 py-1.5 text-[11px] font-bold text-white/90">
              <Radio className={`h-3.5 w-3.5 ${feedLive ? 'text-[#00e701]' : 'text-[#ffdf1a]'}`} />
              {loading ? 'Connecting feed…' : feedLive ? 'Live API Feed' : 'Simulated Feed'}
            </span>
            <button
              type="button"
              onClick={() => void loadFeed()}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/20 bg-black/25 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-black/40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <div className="rounded-md border border-[#ffdf1a]/40 bg-[#0f231b]/60 px-3 py-1 text-right">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-[#9fb6ab]">
                Practice Balance
              </span>
              <span className="text-xs font-extrabold text-[#ffdf1a] tabular-nums">
                {formatCredits(balance)}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
        {/* Hero Banner with /assets/games/covers/sportsbook-hero.png + Gradient Fallback */}
        <section className="relative overflow-hidden rounded-2xl border border-[#ace0c7]/20 bg-[radial-gradient(circle_at_85%_20%,rgba(255,223,26,0.22),transparent_45%),linear-gradient(120deg,#14805e_0%,#133126_55%,#0f231b_100%)] p-5 shadow-xl sm:p-6">
          {!heroFailed && (
            <img
              src="/assets/games/covers/sportsbook-hero.png"
              alt="Sportsbook arena banner"
              onError={() => setHeroFailed(true)}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-30"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0f231b]/90 via-[#133126]/75 to-transparent" />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ffdf1a]/15 px-3 py-1 text-[11px] font-extrabold text-[#ffdf1a]">
                <Flame className="h-3.5 w-3.5" />
                Multi-Leg Singles &amp; Parlay Practice
              </span>
              <h2 className="mt-2.5 text-2xl font-black tracking-tight text-white">
                Compare Decimal Odds &amp; Implied Probability
              </h2>
              <p className="mt-1.5 text-xs leading-5 text-[#c7dfd4] sm:text-sm">
                Tap golden odds pills to add legs to your practice slip. Virtual GC credits only — no real money, accounts, or payouts.
              </p>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-[#ace0c7]/20 bg-[#0f231b]/75 px-4 py-3 text-xs backdrop-blur-xs">
              <div>
                <p className="text-[#9fb6ab]">Markets</p>
                <p className="text-lg font-black text-white tabular-nums">{fixtures.length}</p>
              </div>
              <span className="h-8 w-px bg-[#ace0c7]/20" />
              <div>
                <p className="text-[#9fb6ab]">In-Play</p>
                <p className="text-lg font-black text-[#ffdf1a] tabular-nums">
                  {fixtures.filter((f) => f.live).length}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Sport & Status Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ace0c7]/15 bg-[#133126] p-2.5">
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {sports.map((sport) => (
              <button
                key={sport}
                type="button"
                onClick={() => setSportFilter(sport)}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  sportFilter === sport
                    ? 'bg-[#14805e] text-white shadow-sm'
                    : 'bg-[#0f231b]/70 text-[#9fb6ab] hover:bg-[#1a4334] hover:text-white'
                }`}
              >
                {sport}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0f231b] p-1 text-xs">
            {(
              [
                ['all', 'All Events'],
                ['live', 'In-Play'],
                ['upcoming', 'Starting Soon'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStatusFilter(id)}
                className={`rounded-md px-2.5 py-1 font-bold transition ${
                  statusFilter === id
                    ? 'bg-[#ffdf1a] text-[#0f231b]'
                    : 'text-[#9fb6ab] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Main Grid: Fixtures Board + Bet365 Practice Slip */}
        <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
          {/* Left: Fixtures */}
          <section className="space-y-3" aria-label="Sports fixtures">
            {visibleFixtures.map((fixture) => (
              <article
                key={fixture.id}
                className="overflow-hidden rounded-xl border border-[#ace0c7]/16 bg-[#133126] shadow-md transition hover:border-[#14805e]"
              >
                {/* Card Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ace0c7]/12 bg-[#14805e]/28 px-4 py-2 text-[11px]">
                  <div className="flex items-center gap-2 font-bold">
                    <span className="rounded bg-[#14805e] px-2 py-0.5 text-[10px] font-extrabold text-white uppercase">
                      {fixture.sport}
                    </span>
                    <span className="text-[#c7dfd4]">{fixture.league}</span>
                  </div>
                  <div className="flex items-center gap-2 font-bold">
                    {fixture.live ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[#00e701]/15 px-2 py-0.5 text-[#00e701]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#00e701]" />
                        {fixture.start}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#9fb6ab]">
                        <Clock className="h-3 w-3" />
                        {fixture.start}
                      </span>
                    )}
                    {fixture.score && (
                      <span className="rounded bg-[#0f231b] px-2 py-0.5 font-extrabold text-[#ffdf1a] tabular-nums">
                        {fixture.score}
                      </span>
                    )}
                  </div>
                </div>

                {/* Matchup & Odds Pills */}
                <div className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-extrabold text-white">
                      {fixture.home}{' '}
                      <span className="mx-1 text-xs font-semibold text-[#9fb6ab]">vs</span>{' '}
                      {fixture.away}
                    </h3>
                  </div>

                  <div
                    className={`mt-3 grid gap-2 ${
                      fixture.markets.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
                    }`}
                  >
                    {fixture.markets.map((market) => {
                      const active = picks.some(
                        (item) =>
                          item.fixture.id === fixture.id
                          && item.market.label === market.label,
                      )
                      return (
                        <button
                          key={market.label}
                          type="button"
                          onClick={() => togglePick(fixture, market)}
                          aria-pressed={active}
                          className={`group flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition ${
                            active
                              ? 'border-[#ffdf1a] bg-[#ffdf1a] text-[#0f231b] shadow-[0_4px_14px_rgba(255,223,26,0.3)]'
                              : 'border-[#ace0c7]/16 bg-[#0f231b] text-white hover:border-[#ffdf1a]/60 hover:bg-[#16382b]'
                          }`}
                        >
                          <span
                            className={`truncate text-xs font-bold ${
                              active ? 'text-[#0f231b]' : 'text-[#c7dfd4]'
                            }`}
                          >
                            {market.label}
                          </span>
                          <span
                            className={`shrink-0 text-sm font-black tabular-nums ${
                              active ? 'text-[#0f231b]' : 'text-[#ffdf1a]'
                            }`}
                          >
                            {market.odds.toFixed(2)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </article>
            ))}

            {visibleFixtures.length === 0 && (
              <div className="rounded-xl border border-dashed border-[#ace0c7]/20 bg-[#133126] py-12 text-center text-sm text-[#9fb6ab]">
                No fixtures match that filter.
              </div>
            )}
          </section>

          {/* Right: Interactive Multi-Leg Practice Slip */}
          <aside id="slips" ref={slipsRef} className="scroll-mt-20 space-y-4">
            <div
              className={`sticky top-20 overflow-hidden rounded-xl border bg-[#133126] shadow-xl transition ${
                slipsHighlighted
                  ? 'border-[#ffdf1a] ring-2 ring-[#ffdf1a]/50'
                  : 'border-[#ace0c7]/20'
              }`}
            >
              {/* Slip Header */}
              <div className="flex items-center justify-between bg-gradient-to-r from-[#14805e] to-[#0a6b4c] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-[#ffdf1a]" />
                  <h2 className="text-sm font-black text-white">Practice Slip</h2>
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ffdf1a] px-1.5 text-[11px] font-black text-[#0f231b] tabular-nums">
                    {picks.length}
                  </span>
                </div>
                {picks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPicks([])}
                    className="inline-flex items-center gap-1 rounded bg-black/20 px-2 py-1 text-[11px] font-bold text-white/85 hover:bg-black/35"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>

              <div className="p-4">
                {/* Singles vs Parlay toggle */}
                <div className="mb-3 grid grid-cols-2 rounded-lg bg-[#0f231b] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setSlipMode('singles')}
                    className={`rounded-md py-1.5 font-extrabold transition ${
                      effectiveMode === 'singles'
                        ? 'bg-[#14805e] text-white'
                        : 'text-[#9fb6ab] hover:text-white'
                    }`}
                  >
                    Singles ({picks.length})
                  </button>
                  <button
                    type="button"
                    disabled={picks.length < 2}
                    onClick={() => setSlipMode('parlay')}
                    className={`rounded-md py-1.5 font-extrabold transition disabled:opacity-40 ${
                      effectiveMode === 'parlay'
                        ? 'bg-[#ffdf1a] text-[#0f231b]'
                        : 'text-[#9fb6ab] hover:text-white'
                    }`}
                  >
                    Parlay {picks.length >= 2 ? `(${parlayOdds.toFixed(2)}×)` : ''}
                  </button>
                </div>

                {/* Selected Legs */}
                {picks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#ace0c7]/20 bg-[#0f231b]/70 px-4 py-8 text-center text-xs text-[#9fb6ab]">
                    Tap any golden odds button to add a leg to your practice slip.
                  </div>
                ) : (
                  <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                    {picks.map((item) => (
                      <div
                        key={item.fixture.id}
                        className="rounded-lg border border-[#ace0c7]/15 bg-[#0f231b] p-3 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[10px] font-semibold text-[#9fb6ab]">
                              {item.fixture.home} vs {item.fixture.away}
                            </p>
                            <p className="mt-0.5 font-extrabold text-white">
                              {item.market.label}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="rounded bg-[#14805e]/40 px-2 py-0.5 font-black text-[#ffdf1a] tabular-nums">
                              {item.market.odds.toFixed(2)}
                            </span>
                            <button
                              type="button"
                              aria-label={`Remove ${item.market.label}`}
                              onClick={() =>
                                setPicks((curr) =>
                                  curr.filter((row) => row.fixture.id !== item.fixture.id),
                                )
                              }
                              className="text-[#9fb6ab] hover:text-white"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {effectiveMode === 'singles' && (
                          <div className="mt-2 flex items-center gap-2">
                            <span className="text-[10px] text-[#9fb6ab]">Stake</span>
                            <input
                              type="number"
                              min={1}
                              value={singleStakes[item.fixture.id] ?? parlayStake}
                              onChange={(event) =>
                                setSingleStakes((prev) => ({
                                  ...prev,
                                  [item.fixture.id]: event.target.value,
                                }))
                              }
                              className="w-24 rounded border border-[#ace0c7]/20 bg-[#133126] px-2 py-1 text-xs font-bold text-white outline-none focus:border-[#ffdf1a] tabular-nums"
                            />
                            <span className="ml-auto text-[11px] font-bold text-[#ffdf1a] tabular-nums">
                              →{' '}
                              {formatCredits(
                                (Number(singleStakes[item.fixture.id] ?? parlayStake) || 0)
                                  * item.market.odds,
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Parlay Stake Input */}
                {effectiveMode === 'parlay' && picks.length >= 2 && (
                  <div className="mt-3">
                    <label htmlFor="parlay-stake" className="mb-1 block text-xs font-bold text-[#c7dfd4]">
                      Parlay Practice Stake (GC)
                    </label>
                    <input
                      id="parlay-stake"
                      type="number"
                      min={1}
                      value={parlayStake}
                      onChange={(event) => setParlayStake(event.target.value)}
                      className="w-full rounded-lg border border-[#ace0c7]/20 bg-[#0f231b] px-3 py-2 text-sm font-extrabold text-white outline-none focus:border-[#ffdf1a] tabular-nums"
                    />
                  </div>
                )}

                {/* Quick Stake Presets */}
                {picks.length > 0 && (
                  <div className="mt-2.5 grid grid-cols-5 gap-1.5">
                    {[10, 25, 50, 100].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setParlayStake(String(preset))
                          setSingleStakes((prev) => {
                            const updated = { ...prev }
                            for (const p of picks) updated[p.fixture.id] = String(preset)
                            return updated
                          })
                        }}
                        className="rounded border border-[#ace0c7]/15 bg-[#0f231b] py-1 text-[11px] font-bold text-[#c7dfd4] transition hover:border-[#ffdf1a] hover:text-[#ffdf1a] tabular-nums"
                      >
                        {preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const maxVal = String(Math.max(1, Math.floor(balance)))
                        setParlayStake(maxVal)
                        if (picks.length === 1) {
                          setSingleStakes({ [picks[0].fixture.id]: maxVal })
                        }
                      }}
                      className="rounded border border-[#ace0c7]/15 bg-[#0f231b] py-1 text-[11px] font-bold text-[#ffdf1a] transition hover:border-[#ffdf1a]"
                    >
                      Max
                    </button>
                  </div>
                )}

                {/* Summary & Settle CTA */}
                <div className="mt-4 space-y-2 border-t border-[#ace0c7]/15 pt-3 text-xs">
                  <div className="flex justify-between text-[#c7dfd4]">
                    <span>Total Practice Stake</span>
                    <strong className="text-white tabular-nums">{formatCredits(totalSlipStake)}</strong>
                  </div>
                  {effectiveMode === 'parlay' && picks.length >= 2 && (
                    <>
                      <div className="flex justify-between text-[#c7dfd4]">
                        <span>Combined Parlay Odds</span>
                        <strong className="text-[#ffdf1a] tabular-nums">
                          {formatMultiplier(parlayOdds)}
                        </strong>
                      </div>
                      <div className="flex justify-between text-[#9fb6ab]">
                        <span>Implied Probability</span>
                        <span className="tabular-nums">{impliedProbPct}%</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between text-sm">
                    <span className="font-bold text-[#c7dfd4]">Potential Return</span>
                    <strong className="font-black text-[#ffdf1a] tabular-nums">
                      {picks.length > 0 ? formatCredits(potentialReturn) : '—'}
                    </strong>
                  </div>

                  <button
                    type="button"
                    onClick={settleSlip}
                    className="mt-2 w-full rounded-lg bg-[#ffdf1a] px-4 py-3 text-sm font-black text-[#0f231b] shadow-[0_6px_20px_rgba(255,223,26,0.28)] transition hover:bg-[#ffe855] active:scale-[0.99]"
                  >
                    Settle Practice Slip
                  </button>

                  {notice && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                        notice.tone === 'win'
                          ? 'border-[#00e701]/40 bg-[#00e701]/12 text-[#00e701]'
                          : notice.tone === 'error'
                            ? 'border-[#ed4163]/40 bg-[#ed4163]/12 text-[#ff9bb0]'
                            : 'border-[#ace0c7]/20 bg-[#0f231b] text-[#c7dfd4]'
                      }`}
                    >
                      {notice.text}
                    </div>
                  )}
                </div>

                {/* Recent Settled Slips */}
                {settledSlips.length > 0 && (
                  <div className="mt-4 border-t border-[#ace0c7]/15 pt-3">
                    <h3 className="mb-2 text-[11px] font-extrabold tracking-wider text-[#9fb6ab] uppercase">
                      Recent Settled Practice Slips
                    </h3>
                    <div className="max-h-44 space-y-1.5 overflow-y-auto">
                      {settledSlips.map((slip) => (
                        <div
                          key={slip.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[#0f231b] px-2.5 py-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-bold text-white">{slip.summary}</p>
                            <p className="text-[10px] text-[#9fb6ab] tabular-nums">
                              {slip.mode === 'parlay' ? `${slip.legs}-leg Parlay` : 'Single'} · {slip.odds.toFixed(2)}× · {slip.time}
                            </p>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 font-extrabold tabular-nums ${
                              slip.won ? 'text-[#00e701]' : 'text-[#9fb6ab]'
                            }`}
                          >
                            {slip.won && <CheckCircle2 className="h-3 w-3" />}
                            {slip.won ? `+${formatCredits(slip.payout)}` : `-${formatCredits(slip.stake)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  )
}
