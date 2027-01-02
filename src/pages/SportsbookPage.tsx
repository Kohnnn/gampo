import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FastForward,
  Flame,
  History,
  Layers,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Swords,
  Ticket,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { bountyStore } from '../core/bountyStore'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import { formatCompactGc } from '../core/progressionStore'
import {
  applyPartialCashoutToTicket,
  buildEsportsTheaterTelemetry,
  buildOpenTicketsFromSlip,
  calculateEarlyCashout,
  composeSgpSelection,
  computeLiveSimCashoutOffer,
  computeParlayBoost,
  computePartialCashoutOffer,
  createInitialLiveSim,
  evaluateOddsPolicy,
  MAX_SGP_MULTIPLIER,
  quoteSlip,
  settleTicket,
  simulateMatchHighlights,
  stepLiveSim,
  system2ComboCount,
  useSportsbookStore,
  type LiveFixtureSimState,
  type MatchHighlightSimulation,
  type OddsPolicyEvaluation,
  type SgpSubLeg,
  type SlipPick,
  type SportsbookTicket,
  type TicketMode,
} from '../core/sportsbookEngine'
import {
  buildInstantSportsbookFeed,
  fetchSportsbookFeed,
  hashFnv1a,
  SPORT_CATEGORIES,
  SPORT_CREST_MAP,
  type FixtureStatus,
  type MarketSelection,
  type SportCategory,
  type SportsbookFeedResult,
  type SportsFixture,
} from '../core/sportsbookFeed'
import { useWalletStore } from '../core/walletStore'

type ViewFilter = 'all' | FixtureStatus
type SlipTab = 'slip' | 'open' | 'history'

const QUICK_STAKES: ReadonlyArray<{ label: string; value: number; isPct?: boolean }> = [
  { label: '10', value: 10 },
  { label: '50', value: 50 },
  { label: '250', value: 250 },
  { label: '1K', value: 1000 },
  { label: '1%', value: 0.01, isPct: true },
  { label: '5%', value: 0.05, isPct: true },
]

const INITIAL_VISIBLE_MATCHES = 36

function teamMonogram(name: string): string {
  const parts = name
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (parts[0] || 'TM').slice(0, 2).toUpperCase()
}

function formatClockStamp(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return 'Now'
  }
}

function sourceLabel(source: SportsFixture['source']): string {
  if (source === 'sportsGameOdds') return 'SportsGameOdds'
  if (source === 'pandascore') return 'PandaScore'
  if (source === 'apiFootball') return 'API-Football'
  return 'Sim Fallback'
}

// ============================================================================
// Reusable Micro Components
// ============================================================================

function SportCrestBadge({ sport, size = 'md' }: { sport: SportCategory; size?: 'sm' | 'md' }) {
  const crestUrl = SPORT_CREST_MAP[sport]
  const dim = size === 'sm' ? 'h-5 w-5' : 'h-6 w-6'
  if (crestUrl) {
    return (
      <img
        src={crestUrl}
        alt=""
        loading="lazy"
        className={`${dim} shrink-0 rounded-full border border-white/15 bg-[#0d1117] object-cover`}
      />
    )
  }
  return (
    <span
      className={`${dim} inline-flex shrink-0 items-center justify-center rounded-full border border-amber-400/30 bg-amber-500/15 text-amber-300`}
      aria-hidden="true"
    >
      <Swords className="h-3.5 w-3.5" />
    </span>
  )
}

function TeamAvatar({ name, logo }: { name: string; logo: string | null }) {
  const [failed, setFailed] = useState(false)
  if (logo && !failed) {
    return (
      <img
        src={logo}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-5 w-5 shrink-0 rounded-full bg-white/5 object-contain p-0.5"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[#0d1117] text-[9px] font-black text-[var(--text-secondary)]"
    >
      {teamMonogram(name)}
    </span>
  )
}

function OddsPill({
  selection,
  liveOdds,
  drift,
  selected,
  onSelect,
}: {
  selection: MarketSelection
  liveOdds: number
  drift: 'up' | 'down' | 'flat'
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`group relative flex min-h-[42px] min-w-0 flex-col items-center justify-center rounded-lg border px-1.5 py-1 text-center transition-all active:scale-[0.98] ${
        selected
          ? 'border-[#00e701] bg-[#00e701]/15 text-[#f4f7fb] shadow-[0_0_12px_rgba(0,231,1,0.2)]'
          : 'border-[var(--border)] bg-[#0d1117]/90 text-[var(--text-primary)] hover:border-[#00e701]/55 hover:bg-[#1c2430]'
      }`}
    >
      <span className="max-w-full truncate text-[10px] font-bold leading-tight text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]">
        {selection.shortLabel}
      </span>
      <span className="mt-0.5 inline-flex items-center gap-0.5 font-mono text-xs font-black tabular-nums">
        <span className={selected ? 'text-[#00e701]' : 'text-[#f4f7fb]'}>{liveOdds.toFixed(2)}</span>
        {drift === 'up' && (
          <TrendingUp className="h-3 w-3 shrink-0 text-[#00e701]" aria-label="Odds rose" />
        )}
        {drift === 'down' && (
          <TrendingDown className="h-3 w-3 shrink-0 text-[#de4c41]" aria-label="Odds dropped" />
        )}
      </span>
    </button>
  )
}

// ============================================================================
// Same-Game Bet Builder Helpers (2–4 Legs + Correlated Combo Boost +10%..+25%)
// ============================================================================

interface BuilderLegOption {
  selection: MarketSelection
  group: 'winner' | 'total' | 'prop'
  groupLabel: string
  exclusiveKey: string
}

interface SameGameComboQuote {
  pick: SlipPick
  baseOdds: number
  boostedOdds: number
  boostPct: number
  legCount: number
}

function computeSgbComboBoostPct(legCount: number): number {
  if (legCount >= 4) return 25
  if (legCount === 3) return 18
  if (legCount === 2) return 10
  return 0
}

function getBuilderLegOptions(fixture: SportsFixture): BuilderLegOption[] {
  const winnerOpts: BuilderLegOption[] = fixture.markets.moneyline.map((sel) => ({
    selection: sel,
    group: 'winner',
    groupLabel: sel.marketTitle || 'Match Winner',
    exclusiveKey: 'sgb-winner',
  }))

  const totalOpts: BuilderLegOption[] = fixture.markets.total.map((sel) => ({
    selection: sel,
    group: 'total',
    groupLabel:
      fixture.sport === 'Esports'
        ? 'Total Rounds O/U'
        : fixture.sport === 'Basketball'
          ? 'Over / Under Points'
          : 'Over / Under Goals',
    exclusiveKey: 'sgb-total',
  }))

  const propOpts: BuilderLegOption[] = fixture.markets.sgpProps.map((sel) => ({
    selection: sel,
    group: 'prop',
    groupLabel: sel.sgpCategory || 'Team / Player Prop',
    exclusiveKey: sel.sgpExclusiveGroup ? `prop:${sel.sgpExclusiveGroup}` : `prop:${sel.id}`,
  }))

  return [...winnerOpts, ...totalOpts, ...propOpts]
}

function composeSameGameBuilderQuote(
  fixture: SportsFixture,
  selectedOptions: readonly BuilderLegOption[],
  quotes: LiveFixtureSimState['quotes'],
): SameGameComboQuote | null {
  if (selectedOptions.length < 2) return null
  const unique = selectedOptions.slice(0, 4)

  const seenGroups = new Set<string>()
  for (const opt of unique) {
    if (seenGroups.has(opt.exclusiveKey)) return null
    seenGroups.add(opt.exclusiveKey)
  }

  // If all selected legs are pure sgpProps, still leverage composeSgpSelection for baseline parity
  const pureProps = unique.every((opt) => opt.group === 'prop')
  const baseFromEngine = pureProps
    ? composeSgpSelection(
        fixture,
        unique.map((opt) => opt.selection),
      )
    : null

  const liveLegs = unique.map((opt) => ({
    opt,
    odds: Math.max(1.04, quotes[opt.selection.id]?.odds ?? opt.selection.odds),
  }))

  const rawProduct = liveLegs.reduce((acc, item) => acc * item.odds, 1)
  const correlationFactor = Math.pow(0.94, liveLegs.length - 1)
  const baseOdds = baseFromEngine
    ? baseFromEngine.lockedOdds
    : Math.min(MAX_SGP_MULTIPLIER, Math.max(1.2, round2(rawProduct * correlationFactor)))

  const boostPct = computeSgbComboBoostPct(liveLegs.length)
  const boostedOdds = Math.min(
    MAX_SGP_MULTIPLIER,
    Math.max(1.25, round2(baseOdds * (1 + boostPct / 100))),
  )

  const sgpLegs: SgpSubLeg[] = liveLegs.map(({ opt, odds }) => ({
    id: opt.selection.id,
    category: opt.groupLabel,
    label: opt.selection.label,
    odds,
  }))

  const sideSignature = liveLegs
    .map(({ opt }) => `${opt.group}-${opt.selection.side}`)
    .sort()
    .join('+')

  const pick: SlipPick = {
    selectionId: `${fixture.id}:sgb:${sideSignature}`,
    fixtureId: fixture.id,
    sport: fixture.sport,
    league: fixture.league,
    fixtureLabel: `${fixture.homeTeam} vs ${fixture.awayTeam}`,
    marketKind: 'sgp-prop',
    marketTitle: `Bet Builder (${liveLegs.length}L · +${boostPct}% Boost)`,
    side: 'sgp',
    label: liveLegs.map(({ opt }) => opt.selection.shortLabel || opt.selection.label).join(' + '),
    shortLabel: `SGB ${liveLegs.length}L +${boostPct}%`,
    lockedOdds: boostedOdds,
    isEstimated: true,
    bookmaker: 'GamPo Bet Builder',
    isSgp: true,
    sgpLegs,
  }

  return {
    pick,
    baseOdds,
    boostedOdds,
    boostPct,
    legCount: liveLegs.length,
  }
}

interface LiveEventPulse {
  id: string
  minute: string
  tag: 'GOAL' | 'CORNER' | 'SHOT ON TARGET' | '3PT RUN' | 'FAST BREAK' | 'KEY PLAY'
  team: string
  side: 'home' | 'away'
  highlight?: boolean
}

function deriveLiveEventTimeline(
  fixture: SportsFixture,
  sim: LiveFixtureSimState,
  kickoffSim?: MatchHighlightSimulation | null,
  kickoffBeatIdx?: number,
): LiveEventPulse[] {
  const isBasketball = fixture.sport === 'Basketball'
  const shortHome = fixture.homeTeam.split(/\s+/).slice(-1)[0] || fixture.homeTeam
  const shortAway = fixture.awayTeam.split(/\s+/).slice(-1)[0] || fixture.awayTeam

  if (kickoffSim && typeof kickoffBeatIdx === 'number' && kickoffBeatIdx >= 0) {
    return kickoffSim.beats
      .slice(0, kickoffBeatIdx + 1)
      .slice(-5)
      .reverse()
      .map((beat) => {
        const side: 'home' | 'away' = beat.attackerSide === 'away' ? 'away' : 'home'
        const tag: LiveEventPulse['tag'] = beat.scored
          ? isBasketball
            ? '3PT RUN'
            : 'GOAL'
          : beat.highlightTone === 'chance'
            ? isBasketball
              ? 'FAST BREAK'
              : 'SHOT ON TARGET'
            : isBasketball
              ? 'KEY PLAY'
              : 'CORNER'
        return {
          id: `beat-${beat.beatIndex}`,
          minute: beat.minute,
          tag,
          team: side === 'home' ? shortHome : shortAway,
          side,
          highlight: beat.scored,
        }
      })
  }

  const seed = hashFnv1a(`${fixture.id}:${Math.floor(sim.progress * 12)}`)
  const minuteBase = Math.max(12, Math.min(86, Math.round(14 + sim.progress * 70)))

  if (isBasketball) {
    const q = Math.max(1, Math.min(4, Math.ceil(sim.progress * 4) || 2))
    const events: LiveEventPulse[] = [
      {
        id: 'bb-1',
        minute: `Q${q} 02:14`,
        tag: '3PT RUN',
        team: sim.attackingSide === 'away' ? shortAway : shortHome,
        side: sim.attackingSide === 'away' ? 'away' : 'home',
        highlight: true,
      },
      {
        id: 'bb-2',
        minute: `Q${q} 04:08`,
        tag: 'FAST BREAK',
        team: seed % 2 === 0 ? shortHome : shortAway,
        side: seed % 2 === 0 ? 'home' : 'away',
      },
      {
        id: 'bb-3',
        minute: `Q${q} 06:45`,
        tag: 'SHOT ON TARGET',
        team: seed % 3 === 0 ? shortAway : shortHome,
        side: seed % 3 === 0 ? 'away' : 'home',
      },
      {
        id: 'bb-4',
        minute: `Q${Math.max(1, q - 1)} 09:12`,
        tag: '3PT RUN',
        team: shortAway,
        side: 'away',
      },
    ]
    return events
  }

  const events: LiveEventPulse[] = [
    {
      id: 'ev-1',
      minute: `${minuteBase}'`,
      tag: sim.homeScore + sim.awayScore > 0 ? 'GOAL' : 'SHOT ON TARGET',
      team: sim.attackingSide === 'away' ? shortAway : shortHome,
      side: sim.attackingSide === 'away' ? 'away' : 'home',
      highlight: sim.homeScore + sim.awayScore > 0,
    },
    {
      id: 'ev-2',
      minute: `${Math.max(5, minuteBase - 6)}'`,
      tag: 'SHOT ON TARGET',
      team: seed % 2 === 0 ? shortHome : shortAway,
      side: seed % 2 === 0 ? 'home' : 'away',
    },
    {
      id: 'ev-3',
      minute: `${Math.max(3, minuteBase - 13)}'`,
      tag: 'CORNER',
      team: seed % 3 === 0 ? shortAway : shortHome,
      side: seed % 3 === 0 ? 'away' : 'home',
    },
    {
      id: 'ev-4',
      minute: `${Math.max(1, minuteBase - 21)}'`,
      tag: 'CORNER',
      team: shortHome,
      side: 'home',
    },
  ]
  return events
}

// ============================================================================
// Live Pitch / Court Radar Visual (Featured Match Center & Drawer)
// ============================================================================

function LiveArenaRadar({
  fixture,
  sim,
  kickoffSim,
  kickoffBeatIdx,
}: {
  fixture: SportsFixture
  sim: LiveFixtureSimState
  kickoffSim?: MatchHighlightSimulation | null
  kickoffBeatIdx?: number
}) {
  const isBasketball = fixture.sport === 'Basketball'
  const isTennis = fixture.sport === 'Tennis'
  const isCourt = isBasketball || isTennis
  const isEsports = fixture.sport === 'Esports'

  // Deterministic live xG, total shots & Shots on Target derived from scoreline, beat progression & possession
  const stats = useMemo(() => {
    const prog = Math.max(0.1, Math.min(1, sim.progress))
    const possHome = Math.max(25, Math.min(75, Math.round(sim.possessionHome)))
    const possAway = 100 - possHome

    let homeChances = 0
    let awayChances = 0
    if (kickoffSim && typeof kickoffBeatIdx === 'number' && kickoffBeatIdx >= 0) {
      const seen = kickoffSim.beats.slice(0, kickoffBeatIdx + 1)
      for (const b of seen) {
        if (b.attackerSide === 'home') {
          homeChances += b.scored ? 1.5 : b.highlightTone === 'chance' ? 1 : 0.35
        } else if (b.attackerSide === 'away') {
          awayChances += b.scored ? 1.5 : b.highlightTone === 'chance' ? 1 : 0.35
        }
      }
    }

    const scoreScale = isCourt ? 0.04 : 0.42
    const homeXg = round2(
      Math.max(
        0.12,
        sim.homeScore * scoreScale + (possHome / 100) * prog * 1.15 + homeChances * 0.24,
      ),
    )
    const awayXg = round2(
      Math.max(
        0.12,
        sim.awayScore * scoreScale + (possAway / 100) * prog * 1.15 + awayChances * 0.24,
      ),
    )

    const homeSot = Math.max(
      sim.homeScore,
      Math.round(sim.homeScore * (isCourt ? 0.35 : 1.4) + (possHome / 100) * prog * 5 + homeChances),
    )
    const awaySot = Math.max(
      sim.awayScore,
      Math.round(sim.awayScore * (isCourt ? 0.35 : 1.4) + (possAway / 100) * prog * 5 + awayChances),
    )
    const homeShots = Math.max(homeSot + 2, Math.round(homeSot * 2.1 + prog * 3))
    const awayShots = Math.max(awaySot + 2, Math.round(awaySot * 2.1 + prog * 3))

    return { homeXg, awayXg, homeSot, awaySot, homeShots, awayShots, possHome, possAway }
  }, [isCourt, kickoffBeatIdx, kickoffSim, sim.awayScore, sim.homeScore, sim.possessionHome, sim.progress])

  const eventTimeline = useMemo(
    () => deriveLiveEventTimeline(fixture, sim, kickoffSim, kickoffBeatIdx),
    [fixture, kickoffBeatIdx, kickoffSim, sim],
  )

  const esportsTelemetry = useMemo(
    () =>
      isEsports
        ? buildEsportsTheaterTelemetry(fixture, sim, kickoffSim, kickoffBeatIdx)
        : null,
    [fixture, isEsports, kickoffBeatIdx, kickoffSim, sim],
  )

  // Map 0..100 ball coordinates cleanly into the 400×150 SVG tactical pitch/court
  const ballSvgX = Math.max(24, Math.min(376, 16 + (sim.ballX / 100) * 368))
  const ballSvgY = Math.max(18, Math.min(132, 12 + (sim.ballY / 100) * 126))
  const pressureBias =
    sim.attackingSide === 'home'
      ? Math.min(82, stats.possHome + 14)
      : sim.attackingSide === 'away'
        ? Math.max(18, stats.possHome - 14)
        : stats.possHome

  // Build smooth SVG Live Attack Momentum Wave path across the pitch/court
  const momentumWavePath = useMemo(() => {
    const bars = sim.momentumBars.length > 0 ? sim.momentumBars : [12, -8, 22, 15, -14, 28, 10, 18]
    const pts = bars.map((val, idx) => {
      const x = 22 + (idx / Math.max(1, bars.length - 1)) * 356
      const y = Math.max(20, Math.min(130, 75 - (val / 100) * 44))
      return { x: round2(x), y: round2(y) }
    })
    if (pts.length < 2) return 'M 22 75 L 378 75'
    let d = `M ${pts[0].x} ${pts[0].y}`
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1]
      const cur = pts[i]
      const midX = round2((prev.x + cur.x) / 2)
      d += ` Q ${prev.x} ${prev.y}, ${midX} ${round2((prev.y + cur.y) / 2)}`
    }
    const last = pts[pts.length - 1]
    d += ` T ${last.x} ${last.y}`
    return d
  }, [sim.momentumBars])

  return (
    <div
      data-testid="sportsbook-xg-pitch"
      className="min-w-0 rounded-xl border border-[#00e701]/25 bg-[#0a1410] p-3 shadow-inner"
    >
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-extrabold uppercase tracking-wider text-[#00e701]">
          <Radio className="h-3.5 w-3.5 shrink-0 animate-pulse" />
          <span className="truncate">
            {isEsports
              ? `Live ${esportsTelemetry?.title ?? 'Esports'} Arena & Map Radar`
              : isBasketball
                ? 'Live 2D Court Momentum Tracker'
                : isTennis
                  ? 'Live 2D Court Momentum Tracker'
                  : 'Live 2D Pitch Momentum & xG'}
          </span>
        </span>
        <span className="shrink-0 rounded bg-black/50 px-2 py-0.5 font-mono text-[11px] font-bold text-[var(--text-secondary)]">
          {sim.clockDisplay}
        </span>
      </div>

      {/* Responsive Tactical 2D Pitch / Basketball Court SVG (400×150) */}
      <div
        className={`relative w-full overflow-hidden rounded-lg border ${
          isBasketball
            ? 'border-amber-400/30 bg-[#1f130a]'
            : isTennis
              ? 'border-sky-400/30 bg-[#0c2338]'
              : 'border-emerald-400/25 bg-[#092415]'
        }`}
      >
        <svg
          viewBox="0 0 400 150"
          className="h-auto w-full"
          role="img"
          aria-label={`Live ${isBasketball ? 'court' : 'pitch'} momentum visualizer: ${fixture.homeTeam} vs ${fixture.awayTeam}`}
        >
          <defs>
            <linearGradient id="sb-pitch-turf" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f3d23" />
              <stop offset="50%" stopColor="#0c321c" />
              <stop offset="100%" stopColor="#092615" />
            </linearGradient>
            <linearGradient id="sb-court-wood" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#2e1c0f" />
              <stop offset="50%" stopColor="#3c2514" />
              <stop offset="100%" stopColor="#2a190d" />
            </linearGradient>
            <radialGradient id="sb-ball-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={isBasketball ? '#fb923c' : '#00e701'} stopOpacity="0.9" />
              <stop offset="60%" stopColor={isBasketball ? '#f59e0b' : '#00e701'} stopOpacity="0.26" />
              <stop offset="100%" stopColor="#00e701" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="sb-attack-home" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#00e701" stopOpacity="0.02" />
              <stop offset="100%" stopColor="#00e701" stopOpacity="0.24" />
            </linearGradient>
            <linearGradient id="sb-attack-away" x1="1" y1="0" x2="0" y2="0">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.02" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.24" />
            </linearGradient>
          </defs>

          {/* Arena Surface */}
          {isBasketball ? (
            <>
              <rect x="0" y="0" width="400" height="150" fill="url(#sb-court-wood)" />
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
                <rect key={i} x="0" y={i * 15} width="400" height="7" fill="rgba(255,215,140,0.035)" />
              ))}
            </>
          ) : (
            <>
              <rect x="0" y="0" width="400" height="150" fill="url(#sb-pitch-turf)" />
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <rect
                  key={i}
                  x={i * 50}
                  y="0"
                  width="25"
                  height="150"
                  fill="rgba(255,255,255,0.028)"
                />
              ))}
            </>
          )}

          {/* Attacking zone heat wash */}
          {sim.attackingSide === 'home' && (
            <rect x="200" y="10" width="186" height="130" fill="url(#sb-attack-home)" />
          )}
          {sim.attackingSide === 'away' && (
            <rect x="14" y="10" width="186" height="130" fill="url(#sb-attack-away)" />
          )}

          {/* Tactical Pitch / Basketball Court Lines */}
          {isBasketball ? (
            <g fill="none" stroke="rgba(253, 224, 154, 0.55)" strokeWidth="1.5">
              <rect x="14" y="10" width="372" height="130" rx="4" />
              <line x1="200" y1="10" x2="200" y2="140" />
              <circle cx="200" cy="75" r="22" fill="rgba(245, 158, 11, 0.1)" />
              <circle cx="200" cy="75" r="6" />
              {/* Left Key + Free Throw Circle + 3-Point Arc */}
              <rect x="14" y="47" width="66" height="56" fill="rgba(0, 231, 1, 0.08)" />
              <circle cx="80" cy="75" r="18" />
              <path d="M 14 22 L 52 22 A 64 64 0 0 1 52 128 L 14 128" />
              <circle cx="28" cy="75" r="3.5" stroke="#fb923c" />
              {/* Right Key + Free Throw Circle + 3-Point Arc */}
              <rect x="320" y="47" width="66" height="56" fill="rgba(251, 191, 36, 0.1)" />
              <circle cx="320" cy="75" r="18" />
              <path d="M 386 22 L 348 22 A 64 64 0 0 0 348 128 L 386 128" />
              <circle cx="372" cy="75" r="3.5" stroke="#fb923c" />
            </g>
          ) : (
            <g fill="none" stroke="rgba(167, 243, 208, 0.45)" strokeWidth="1.4">
              <rect x="14" y="10" width="372" height="130" rx="4" />
              <line x1="200" y1="10" x2="200" y2="140" />
              <circle cx="200" cy="75" r="24" />
              <circle cx="200" cy="75" r="2.2" fill="rgba(167, 243, 208, 0.65)" />
              {!isEsports ? (
                <>
                  {/* Left 18-yard & 6-yard boxes */}
                  <rect x="14" y="34" width="52" height="82" />
                  <rect x="14" y="54" width="18" height="42" />
                  <path d="M 66 56 A 18 18 0 0 1 66 94" />
                  <circle cx="48" cy="75" r="1.6" fill="rgba(167, 243, 208, 0.6)" />
                  {/* Right 18-yard & 6-yard boxes */}
                  <rect x="334" y="34" width="52" height="82" />
                  <rect x="368" y="54" width="18" height="42" />
                  <path d="M 334 56 A 18 18 0 0 0 334 94" />
                  <circle cx="352" cy="75" r="1.6" fill="rgba(167, 243, 208, 0.6)" />
                </>
              ) : (
                <>
                  <rect x="34" y="26" width="52" height="34" rx="4" fill="rgba(56,189,248,0.08)" />
                  <rect x="314" y="90" width="52" height="34" rx="4" fill="rgba(245,166,35,0.08)" />
                  <line x1="34" y1="126" x2="366" y2="24" strokeDasharray="4 4" />
                </>
              )}
            </g>
          )}

          {/* Live Attack Momentum Wave Curve */}
          <path
            d={momentumWavePath}
            fill="none"
            stroke={sim.attackingSide === 'away' ? '#fbbf24' : '#00e701'}
            strokeOpacity="0.48"
            strokeWidth="2.2"
            strokeLinecap="round"
          />

          {/* Animated momentum pass vector & live ball possession pulse */}
          <line
            x1="200"
            y1="75"
            x2={ballSvgX}
            y2={ballSvgY}
            stroke={sim.attackingSide === 'away' ? '#fbbf24' : '#00e701'}
            strokeOpacity="0.5"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
          <motion.g
            animate={{ x: ballSvgX, y: ballSvgY }}
            transition={{ type: 'spring', stiffness: 120, damping: 18 }}
          >
            <motion.circle
              cx="0"
              cy="0"
              r="14"
              fill="none"
              stroke={sim.attackingSide === 'away' ? '#fbbf24' : '#00e701'}
              strokeWidth="1.5"
              animate={{ scale: [0.85, 1.55, 0.85], opacity: [0.75, 0.08, 0.75] }}
              transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
            />
            <circle cx="0" cy="0" r="16" fill="url(#sb-ball-glow)" />
            <circle
              cx="0"
              cy="0"
              r="5.5"
              fill={isBasketball ? '#fb923c' : sim.attackingSide === 'away' ? '#fbbf24' : '#00e701'}
              stroke="#ffffff"
              strokeWidth="1.8"
            />
          </motion.g>
        </svg>

        {/* Side Labels */}
        <div className="pointer-events-none absolute inset-x-2 bottom-1.5 flex items-center justify-between text-[10px] font-bold text-white/90">
          <span className="max-w-[44%] truncate rounded bg-black/65 px-1.5 py-0.5 backdrop-blur-xs">
            {fixture.homeTeam}
          </span>
          <span className="max-w-[44%] truncate rounded bg-black/65 px-1.5 py-0.5 backdrop-blur-xs">
            {fixture.awayTeam}
          </span>
        </div>
      </div>

      {/* Home vs Away xG + Shots Counter Telemetry Grid */}
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-emerald-400/20 bg-[#0d1814] px-2.5 py-1.5">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="truncate">{isBasketball ? 'Off. Rating (xG)' : 'Expected Goals (xG)'}</span>
            <span className="shrink-0 text-[#00e701]">LIVE</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-sm font-black tabular-nums">
            <span className="text-[#00e701]">{stats.homeXg.toFixed(2)}</span>
            <span className="text-[10px] font-bold text-[var(--text-muted)]">vs</span>
            <span className="text-amber-300">{stats.awayXg.toFixed(2)}</span>
          </div>
        </div>

        <div className="rounded-lg border border-emerald-400/20 bg-[#0d1814] px-2.5 py-1.5">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="truncate">Shots (On Target)</span>
            <span className="shrink-0 text-amber-300">SOT</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between font-mono text-sm font-black tabular-nums">
            <span className="text-[#00e701]">
              {stats.homeShots}
              <span className="ml-0.5 text-[10px] opacity-80">({stats.homeSot})</span>
            </span>
            <span className="text-[10px] font-bold text-[var(--text-muted)]">vs</span>
            <span className="text-amber-300">
              {stats.awayShots}
              <span className="ml-0.5 text-[10px] opacity-80">({stats.awaySot})</span>
            </span>
          </div>
        </div>
      </div>

      {/* Esports Live Kill-Feed & Map/Round Scoreboard Strip (Kickoff Theater & Match Center) */}
      {isEsports && esportsTelemetry && (
        <div
          data-testid="esports-scoreboard-strip"
          className="mt-2.5 space-y-2 rounded-lg border border-cyan-400/35 bg-gradient-to-b from-[#0b1826] to-[#0a1019] p-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <div className="flex items-center gap-1.5 font-black uppercase tracking-wider text-cyan-300">
              <Swords className="h-3.5 w-3.5 shrink-0" />
              <span>
                {esportsTelemetry.title} · Map {esportsTelemetry.mapNumber}: {esportsTelemetry.mapName}
              </span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-black tabular-nums">
              <span className="rounded bg-black/45 px-1.5 py-0.5 text-slate-300">
                Series {esportsTelemetry.seriesScoreHome}–{esportsTelemetry.seriesScoreAway}
              </span>
              <span className="rounded border border-[#00e701]/40 bg-[#00e701]/12 px-1.5 py-0.5 text-[#86efac]">
                {esportsTelemetry.title === 'LoL'
                  ? `Kills ${esportsTelemetry.roundScoreHome}–${esportsTelemetry.roundScoreAway}`
                  : `R${esportsTelemetry.roundNumber} · ${esportsTelemetry.roundScoreHome}–${esportsTelemetry.roundScoreAway}`}
              </span>
            </div>
          </div>

          <div
            data-testid="esports-kill-feed"
            className="space-y-1"
            aria-label="Live Esports Kill-Feed"
          >
            {esportsTelemetry.killFeed.map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center justify-between gap-2 rounded-md border px-2 py-1 font-mono text-[10px] ${
                  entry.side === 'home'
                    ? 'border-[#00e701]/30 bg-[#00e701]/8 text-[#d8ffe0]'
                    : 'border-amber-400/30 bg-amber-500/8 text-amber-100'
                }`}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 rounded bg-black/45 px-1 py-0.5 text-[9px] font-bold text-slate-300">
                    {entry.clock}
                  </span>
                  <span
                    className={`truncate font-black ${
                      entry.side === 'home' ? 'text-[#00e701]' : 'text-amber-300'
                    }`}
                  >
                    {entry.killer}
                  </span>
                  <span className="shrink-0 rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-[9px] font-extrabold text-cyan-200">
                    [{entry.weapon}
                    {entry.headshot ? ' ⌖' : ''}]
                  </span>
                  <span className="truncate text-slate-300">{entry.victim}</span>
                </div>
                <span className="shrink-0 text-[9px] font-black uppercase tracking-wider opacity-75">
                  {entry.objective ? 'OBJ' : entry.headshot ? 'HS' : 'ELIM'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Event Pulse Timeline (GOAL, CORNER, SHOT ON TARGET, 3PT RUN) */}
      <div
        data-testid="sportsbook-event-pulse-timeline"
        className="mt-2.5 rounded-lg border border-[var(--border)] bg-[#101820] p-2"
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1 text-[#00e701]">
            <Activity className="h-3 w-3" />
            Live Event Pulse Timeline
          </span>
          <span className="truncate text-[var(--text-secondary)]">{sim.playByPlay}</span>
        </div>
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {eventTimeline.map((ev) => (
            <span
              key={ev.id}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-extrabold ${
                ev.highlight
                  ? 'border-[#00e701]/60 bg-[#00e701]/16 text-[#c8ffca]'
                  : ev.side === 'away'
                    ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              <span className="font-mono text-[9.5px] opacity-80">{ev.minute}</span>
              <span className="rounded bg-black/40 px-1 py-0.5 text-[8.5px] font-black tracking-wide">
                {ev.tag}
              </span>
              <span className="max-w-[78px] truncate">{ev.team}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Possession Split Bar (e.g. 56% / 44%) + Momentum Wave */}
      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex justify-between text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
            <span className="text-[#00e701]">Possession {stats.possHome}%</span>
            <span className="text-amber-300">{stats.possAway}%</span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-[#1c2430]">
            <div
              className="bg-gradient-to-r from-[#00e701] to-emerald-400 transition-all duration-500"
              style={{ width: `${pressureBias}%` }}
            />
            <div
              className="bg-gradient-to-r from-amber-400 to-orange-400 transition-all duration-500"
              style={{ width: `${100 - pressureBias}%` }}
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[10px] font-bold text-[var(--text-muted)]">
            <span>Momentum Wave</span>
            <span className="uppercase">{sim.attackingSide}</span>
          </div>
          <div className="flex h-5 items-center gap-1">
            {sim.momentumBars.map((val, idx) => {
              const positive = val >= 0
              const heightPct = Math.max(20, Math.min(100, Math.abs(val)))
              return (
                <span
                  key={idx}
                  className="flex h-full flex-1 items-end rounded-sm bg-[#1c2430]/70 p-[1px]"
                >
                  <span
                    className={`w-full rounded-sm transition-all duration-300 ${
                      positive ? 'bg-[#00e701]/80' : 'bg-amber-400/80'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </span>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

// ============================================================================
// Reusable Same-Game Bet Builder Panel (Match Winner + O/U + Props + Boost)
// ============================================================================

function SameGameBetBuilderPanel({
  fixture,
  sim,
  onAddBuilderCombo,
}: {
  fixture: SportsFixture
  sim: LiveFixtureSimState
  onAddBuilderCombo: (pick: SlipPick) => void
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  useEffect(() => {
    setSelectedIds([])
  }, [fixture.id])

  const allOptions = useMemo(() => getBuilderLegOptions(fixture), [fixture])
  const winnerOptions = useMemo(() => allOptions.filter((o) => o.group === 'winner'), [allOptions])
  const totalOptions = useMemo(() => allOptions.filter((o) => o.group === 'total'), [allOptions])
  const propOptions = useMemo(() => allOptions.filter((o) => o.group === 'prop'), [allOptions])

  const selectedOptions = useMemo(
    () => allOptions.filter((o) => selectedIds.includes(o.selection.id)),
    [allOptions, selectedIds],
  )

  const comboQuote = useMemo(
    () => composeSameGameBuilderQuote(fixture, selectedOptions, sim.quotes),
    [fixture, selectedOptions, sim.quotes],
  )

  const toggleOption = (opt: BuilderLegOption) => {
    playSound('click')
    triggerHaptic('tap')
    setSelectedIds((prev) => {
      if (prev.includes(opt.selection.id)) {
        return prev.filter((id) => id !== opt.selection.id)
      }
      const compatible = prev.filter((id) => {
        const existing = allOptions.find((o) => o.selection.id === id)
        return existing?.exclusiveKey !== opt.exclusiveKey
      })
      if (compatible.length >= 4) return compatible
      return [...compatible, opt.selection.id]
    })
  }

  return (
    <div
      data-testid="same-game-bet-builder"
      className="min-w-0 rounded-xl border border-[#00e701]/30 bg-gradient-to-b from-[#11221b] to-[#10161e] p-3"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-[#00e701]" />
          <h3 className="truncate text-xs font-black text-white sm:text-sm">
            Same-Game Bet Builder
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-black text-amber-200">
            +10% → +25% Boost
          </span>
          <span className="rounded-full border border-[#00e701]/35 bg-[#00e701]/10 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#00e701]">
            {selectedOptions.length}/4 Legs
          </span>
        </div>
      </div>

      {/* Group 1: Match Winner + Group 2: Over/Under Goals or Points */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[#0d1117]/85 p-2.5">
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
            1. Match Winner
          </p>
          <div className={`grid gap-1.5 ${winnerOptions.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {winnerOptions.map((opt) => {
              const picked = selectedIds.includes(opt.selection.id)
              const liveOdds = sim.quotes[opt.selection.id]?.odds ?? opt.selection.odds
              return (
                <button
                  key={opt.selection.id}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => toggleOption(opt)}
                  className={`flex min-h-[42px] min-w-0 flex-col items-center justify-center rounded-lg border px-1.5 py-1 text-center transition ${
                    picked
                      ? 'border-[#00e701] bg-[#00e701]/18 text-white shadow-[0_0_10px_rgba(0,231,1,0.22)]'
                      : 'border-[var(--border)] bg-[#151b23] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                  }`}
                >
                  <span className="max-w-full truncate text-[10px] font-bold">
                    {opt.selection.label}
                  </span>
                  <span className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                    {liveOdds.toFixed(2)}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[#0d1117]/85 p-2.5">
          <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
            2.{' '}
            {fixture.sport === 'Esports'
              ? 'Total Rounds O/U'
              : fixture.sport === 'Basketball'
                ? 'Over / Under Points'
                : 'Over / Under Goals'}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {totalOptions.map((opt) => {
              const picked = selectedIds.includes(opt.selection.id)
              const liveOdds = sim.quotes[opt.selection.id]?.odds ?? opt.selection.odds
              return (
                <button
                  key={opt.selection.id}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => toggleOption(opt)}
                  className={`flex min-h-[42px] min-w-0 flex-col items-center justify-center rounded-lg border px-1.5 py-1 text-center transition ${
                    picked
                      ? 'border-[#00e701] bg-[#00e701]/18 text-white shadow-[0_0_10px_rgba(0,231,1,0.22)]'
                      : 'border-[var(--border)] bg-[#151b23] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                  }`}
                >
                  <span className="max-w-full truncate text-[10px] font-bold">
                    {opt.selection.label}
                  </span>
                  <span className="font-mono text-xs font-black text-[#00e701] tabular-nums">
                    {liveOdds.toFixed(2)}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Group 3: Player / Team Props */}
      <div className="mt-2.5 rounded-lg border border-[var(--border)] bg-[#0d1117]/85 p-2.5">
        <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
          3. Player &amp; Team Props
        </p>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {propOptions.map((opt) => {
            const picked = selectedIds.includes(opt.selection.id)
            const liveOdds = sim.quotes[opt.selection.id]?.odds ?? opt.selection.odds
            return (
              <button
                key={opt.selection.id}
                type="button"
                aria-pressed={picked}
                onClick={() => toggleOption(opt)}
                className={`flex min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                  picked
                    ? 'border-[#00e701] bg-[#00e701]/16 text-white'
                    : 'border-[var(--border)] bg-[#151b23] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                }`}
              >
                <div className="min-w-0">
                  <span className="block truncate text-[9.5px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                    {opt.groupLabel}
                  </span>
                  <span className="block truncate text-xs font-bold text-white">
                    {opt.selection.label}
                  </span>
                </div>
                <span className="shrink-0 rounded-md bg-[#1c2430] px-2 py-0.5 font-mono text-xs font-black text-[#00e701] tabular-nums">
                  {liveOdds.toFixed(2)}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Combo Boost Tiers + Live Multiplier & Add to Betslip CTA */}
      <div className="mt-3 flex flex-col gap-2.5 border-t border-white/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-black">
            {[
              { legs: 2, pct: 10 },
              { legs: 3, pct: 18 },
              { legs: 4, pct: 25 },
            ].map((tier) => {
              const active = selectedOptions.length === tier.legs
              return (
                <span
                  key={tier.legs}
                  className={`rounded-full px-2 py-0.5 font-mono tabular-nums ${
                    active
                      ? 'bg-[#00e701] text-[#041d08] shadow-[0_0_12px_rgba(0,231,1,0.4)]'
                      : 'bg-[#1c2430] text-[var(--text-muted)]'
                  }`}
                >
                  {tier.legs}L +{tier.pct}%
                </span>
              )
            })}
          </div>
          <div className="text-xs text-[var(--text-secondary)]">
            {comboQuote ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>Correlated Combo:</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)] line-through tabular-nums">
                  {formatMultiplier(comboQuote.baseOdds)}
                </span>
                <strong className="font-mono text-sm font-black text-[#00e701] tabular-nums">
                  {formatMultiplier(comboQuote.boostedOdds)}
                </strong>
                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-200">
                  +{comboQuote.boostPct}% BOOST
                </span>
              </span>
            ) : (
              <span>Combine 2–4 legs from this match to unlock +10% to +25% Combo Boost.</span>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={!comboQuote}
          onClick={() => {
            if (!comboQuote) return
            onAddBuilderCombo(comboQuote.pick)
            setSelectedIds([])
          }}
          className="gampo-gradient-btn inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-black disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Zap className="h-3.5 w-3.5" />
          <span>
            {comboQuote
              ? `Add ${comboQuote.legCount}L Combo (${formatMultiplier(comboQuote.boostedOdds)})`
              : 'Add Combo to Slip'}
          </span>
        </button>
      </div>
    </div>
  )
}

// ============================================================================
// Match Center & Same-Game Parlay (SGP) Drawer
// ============================================================================

function MatchCenterDrawer({
  fixture,
  sim,
  selectedIds,
  openFixtureTickets,
  onClose,
  onToggleSelection,
  onAddSgp,
  onSettleFixtureTickets,
  onCashoutFixtureTickets,
  onPartialCashoutFixtureTickets,
}: {
  fixture: SportsFixture
  sim: LiveFixtureSimState
  selectedIds: ReadonlySet<string>
  openFixtureTickets: readonly SportsbookTicket[]
  onClose: () => void
  onToggleSelection: (fixture: SportsFixture, sel: MarketSelection) => void
  onAddSgp: (pick: SlipPick) => void
  onSettleFixtureTickets: (fixtureId: string) => { settledCount: number; totalPayout: number }
  onCashoutFixtureTickets: (
    fixtureId: string,
    offersByTicketId: Readonly<Record<string, number>>,
  ) => { cashedCount: number; totalCredited: number }
  onPartialCashoutFixtureTickets: (
    fixtureId: string,
    offersByTicketId: Readonly<Record<string, number>>,
  ) => { cashedCount: number; totalCredited: number }
}) {
  const [kickoffSim, setKickoffSim] = useState<MatchHighlightSimulation | null>(null)
  const [kickoffBeatIdx, setKickoffBeatIdx] = useState<number>(-1)
  const [kickoffRunning, setKickoffRunning] = useState(false)
  const [scoreFlash, setScoreFlash] = useState<'home' | 'away' | null>(null)
  const [matchSettleResult, setMatchSettleResult] = useState<{
    settledCount: number
    totalPayout: number
  } | null>(null)
  const [simCashoutResult, setSimCashoutResult] = useState<{
    cashedCount: number
    totalCredited: number
    isPartial?: boolean
  } | null>(null)
  const kickoffTimersRef = useRef<number[]>([])

  const clearKickoffTimers = useCallback(() => {
    for (const id of kickoffTimersRef.current) {
      window.clearTimeout(id)
    }
    kickoffTimersRef.current = []
  }, [])

  useEffect(() => {
    clearKickoffTimers()
    setKickoffSim(null)
    setKickoffBeatIdx(-1)
    setKickoffRunning(false)
    setScoreFlash(null)
    setMatchSettleResult(null)
    setSimCashoutResult(null)
    return () => clearKickoffTimers()
  }, [fixture.id, clearKickoffTimers])

  const startKickoffSimulation = () => {
    clearKickoffTimers()
    const simulation = simulateMatchHighlights(fixture)
    setKickoffSim(simulation)
    setKickoffBeatIdx(0)
    setKickoffRunning(true)
    setMatchSettleResult(null)
    setSimCashoutResult(null)
    playSound('click')
    playSound('derbyBell')
    triggerHaptic('spinKick')

    const beatIntervalMs = 1000 // 8 beats × ~1s = crisp ~8-second live theater simulation
    simulation.beats.forEach((beat, idx) => {
      const timerId = window.setTimeout(() => {
        setKickoffBeatIdx(idx)
        if (beat.scored && (beat.attackerSide === 'home' || beat.attackerSide === 'away')) {
          setScoreFlash(beat.attackerSide)
          playSound('win')
          playSound('crowdCheer', { volumeScale: 0.65 })
          triggerHaptic('win')
          const flashOffId = window.setTimeout(() => setScoreFlash(null), 650)
          kickoffTimersRef.current.push(flashOffId)
        } else if (beat.highlightTone === 'whistle') {
          setKickoffRunning(false)
          playSound('cashout')
          triggerHaptic('cashout')
        } else if (beat.highlightTone === 'chance') {
          playSound('tick')
        }
      }, idx * beatIntervalMs)
      kickoffTimersRef.current.push(timerId)
    })
  }

  const activeKickoffBeat =
    kickoffSim && kickoffBeatIdx >= 0
      ? kickoffSim.beats[Math.min(kickoffBeatIdx, kickoffSim.beats.length - 1)]
      : null

  const theaterSim: LiveFixtureSimState = activeKickoffBeat
    ? {
        ...sim,
        homeScore: activeKickoffBeat.homeScore,
        awayScore: activeKickoffBeat.awayScore,
        clockDisplay: activeKickoffBeat.minute,
        ballX: activeKickoffBeat.ballX,
        ballY: activeKickoffBeat.ballY,
        attackingSide: activeKickoffBeat.attackerSide,
        playByPlay: activeKickoffBeat.eventLabel,
        progress: (activeKickoffBeat.beatIndex + 1) / 8,
      }
    : sim

  const kickoffFinished = Boolean(kickoffSim && kickoffBeatIdx >= 7 && !kickoffRunning)

  const liveSimCashout = useMemo(() => {
    if (
      !kickoffRunning ||
      !kickoffSim ||
      !activeKickoffBeat ||
      kickoffBeatIdx < 0 ||
      kickoffBeatIdx >= 7 ||
      openFixtureTickets.length === 0
    ) {
      return { totalOffer: 0, partialEligibleTotal: 0, offersByTicketId: {} as Record<string, number> }
    }

    const diff = activeKickoffBeat.homeScore - activeKickoffBeat.awayScore
    const totalScore = activeKickoffBeat.homeScore + activeKickoffBeat.awayScore
    const offersByTicketId: Record<string, number> = {}
    let totalOffer = 0
    let partialEligibleTotal = 0

    for (const ticket of openFixtureTickets) {
      const leg = ticket.legs.find((l) => l.fixtureId === fixture.id) ?? ticket.legs[0]
      let isCurrentlyWinning = diff > 0
      let isTied = diff === 0

      if (leg?.side === 'away') {
        isCurrentlyWinning = diff < 0
        isTied = diff === 0
      } else if (leg?.side === 'draw') {
        isCurrentlyWinning = diff === 0
        isTied = false
      } else if (leg?.side === 'over') {
        isCurrentlyWinning = totalScore >= 3
        isTied = totalScore === 2
      } else if (leg?.side === 'under') {
        isCurrentlyWinning = totalScore <= 1
        isTied = totalScore === 2
      }

      const offer = computeLiveSimCashoutOffer(
        ticket.stake,
        ticket.potentialPayout,
        kickoffBeatIdx,
        kickoffSim.beats.length,
        isCurrentlyWinning,
        isTied,
      )
      if (offer > 0) {
        offersByTicketId[ticket.id] = offer
        totalOffer = round2(totalOffer + offer)
        if (!ticket.partialCashedOut) {
          partialEligibleTotal = round2(
            partialEligibleTotal + computePartialCashoutOffer(offer, 0.5),
          )
        }
      }
    }

    return { totalOffer, partialEligibleTotal, offersByTicketId }
  }, [activeKickoffBeat, fixture.id, kickoffBeatIdx, kickoffRunning, kickoffSim, openFixtureTickets])

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`Match Center: ${fixture.homeTeam} vs ${fixture.awayTeam}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <motion.div
        initial={{ y: 36, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 24, opacity: 0 }}
        transition={{ duration: 0.18 }}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[#151b23] shadow-2xl sm:rounded-2xl"
      >
        {/* Sticky Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[#10161e] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <SportCrestBadge sport={fixture.sport} size="md" />
            <div className="min-w-0">
              <p className="truncate text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {fixture.league} · {sourceLabel(fixture.source)}
              </p>
              <h2 className="truncate text-sm font-black text-[var(--text-primary)] sm:text-base">
                {fixture.homeTeam} vs {fixture.awayTeam}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Match Center"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[#1c2430] text-[var(--text-secondary)] transition hover:border-white/30 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Scoreboard strip */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[#1c2430]/70 px-3.5 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <TeamAvatar name={fixture.homeTeam} logo={fixture.homeLogo} />
              <span
                className={`truncate text-sm font-bold transition-colors ${
                  scoreFlash === 'home' ? 'text-[#00e701]' : 'text-white'
                }`}
              >
                {fixture.homeTeam}
              </span>
            </div>
            <div className="shrink-0 text-center">
              {fixture.status === 'live' || activeKickoffBeat ? (
                <motion.div
                  key={`${theaterSim.homeScore}-${theaterSim.awayScore}`}
                  initial={activeKickoffBeat?.scored ? { scale: 1.24 } : false}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 18 }}
                  className={`rounded-lg px-2 py-0.5 font-mono text-lg font-black tabular-nums ${
                    scoreFlash
                      ? 'bg-[#00e701]/20 text-[#00e701] shadow-[0_0_16px_rgba(0,231,1,0.35)]'
                      : 'text-[#00e701]'
                  }`}
                >
                  {theaterSim.homeScore} – {theaterSim.awayScore}
                </motion.div>
              ) : (
                <div className="rounded-md bg-[#0d1117] px-2 py-0.5 text-xs font-extrabold text-[var(--text-secondary)]">
                  VS
                </div>
              )}
              <div className="mt-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                {activeKickoffBeat
                  ? kickoffFinished
                    ? 'FINAL WHISTLE · SIM'
                    : `SIM BEAT ${activeKickoffBeat.beatIndex + 1}/8 · ${activeKickoffBeat.minute}`
                  : fixture.isEstimatedOdds
                    ? 'GamPo Est.'
                    : fixture.bookmakerTitle}
              </div>
            </div>
            <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
              <span
                className={`truncate text-right text-sm font-bold transition-colors ${
                  scoreFlash === 'away' ? 'text-[#00e701]' : 'text-white'
                }`}
              >
                {fixture.awayTeam}
              </span>
              <TeamAvatar name={fixture.awayTeam} logo={fixture.awayLogo} />
            </div>
          </div>

          {/* Animated Live Pitch Momentum & xG Visualizer */}
          <LiveArenaRadar
            fixture={fixture}
            sim={theaterSim}
            kickoffSim={kickoffSim}
            kickoffBeatIdx={kickoffBeatIdx}
          />

          {/* Instant Virtual Kickoff Theater Controls + 8-Beat Reel + Match Ticket Settlement */}
          <div className="space-y-2.5 rounded-xl border border-[#00e701]/30 bg-gradient-to-b from-[#0f1f18] to-[#0d1117] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                  Instant Virtual Kickoff Theater · Strict ~96% Odds
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Watch an 8-beat sport-aware play-by-play simulation to the final whistle.
                </p>
              </div>
              <button
                type="button"
                onClick={startKickoffSimulation}
                className="gampo-gradient-btn inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-black uppercase tracking-wide"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{kickoffRunning ? 'Restart Sim' : kickoffSim ? '▶ Replay Match Finish' : '▶ Simulate Match Finish'}</span>
              </button>
            </div>

            {kickoffSim && kickoffBeatIdx >= 0 && (
              <div className="space-y-2 border-t border-white/10 pt-2.5">
                {/* 8-Beat Progress Strip */}
                <div className="grid grid-cols-8 gap-1">
                  {kickoffSim.beats.map((beat, idx) => {
                    const reached = idx <= kickoffBeatIdx
                    const isCurrent = idx === kickoffBeatIdx
                    return (
                      <div
                        key={beat.beatIndex}
                        className={`h-1.5 rounded-full transition-all duration-300 ${
                          isCurrent
                            ? 'bg-[#00e701] shadow-[0_0_8px_#00e701]'
                            : reached
                              ? beat.scored
                                ? 'bg-amber-400'
                                : 'bg-[#00e701]/65'
                              : 'bg-[#1c2430]'
                        }`}
                      />
                    )
                  })}
                </div>

                {/* Live Highlight Reel Feed */}
                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
                  {kickoffSim.beats
                    .slice(0, kickoffBeatIdx + 1)
                    .reverse()
                    .map((beat) => (
                      <div
                        key={beat.beatIndex}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                          beat.highlightTone === 'whistle'
                            ? 'border-amber-400/60 bg-amber-500/15 font-black text-amber-100'
                            : beat.scored
                              ? 'border-[#00e701]/55 bg-[#00e701]/14 font-bold text-[#d8ffe0]'
                              : 'border-[var(--border)] bg-[#151b23]/90 text-[var(--text-secondary)]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 rounded bg-black/40 px-1.5 py-0.5 font-mono text-[10px] font-black text-white">
                            {beat.minute}
                          </span>
                          <span className="truncate">{beat.eventLabel}</span>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] font-black tabular-nums text-white">
                          {beat.homeScore}–{beat.awayScore}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Live Mid-Sim Cash Out + Instant Settle Open Tickets on This Match CTA */}
            {openFixtureTickets.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                <span className="text-[11px] font-bold text-amber-200">
                  You hold {openFixtureTickets.length} open{' '}
                  {openFixtureTickets.length === 1 ? 'ticket' : 'tickets'} on this match
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {kickoffRunning &&
                    kickoffBeatIdx >= 0 &&
                    kickoffBeatIdx < 7 &&
                    liveSimCashout.totalOffer > 0 && (
                      <>
                        {liveSimCashout.partialEligibleTotal > 0 && (
                          <button
                            type="button"
                            data-testid="sim-partial-cashout-btn"
                            onClick={() => {
                              const res = onPartialCashoutFixtureTickets(
                                fixture.id,
                                liveSimCashout.offersByTicketId,
                              )
                              setSimCashoutResult({ ...res, isPartial: true })
                            }}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-cyan-300/80 bg-cyan-500/20 px-3 py-1.5 text-xs font-black text-cyan-100 shadow-[0_0_14px_rgba(34,211,238,0.28)] transition hover:bg-cyan-500/30"
                          >
                            <Layers className="h-3.5 w-3.5" />
                            <span>
                              50% Partial +{formatCredits(liveSimCashout.partialEligibleTotal)}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="sim-cashout-btn"
                          onClick={() => {
                            const res = onCashoutFixtureTickets(
                              fixture.id,
                              liveSimCashout.offersByTicketId,
                            )
                            setSimCashoutResult({ ...res, isPartial: false })
                          }}
                          className="inline-flex min-h-[38px] animate-pulse items-center gap-1.5 rounded-lg border-2 border-amber-300 bg-gradient-to-r from-[#00e701] via-emerald-400 to-amber-300 px-3.5 py-1.5 text-xs font-black text-[#041d08] shadow-[0_0_20px_rgba(0,231,1,0.45)] transition hover:brightness-110"
                        >
                          <Zap className="h-3.5 w-3.5 fill-current" />
                          <span>Cash Out +{formatCredits(liveSimCashout.totalOffer)}</span>
                        </button>
                      </>
                    )}
                  <button
                    type="button"
                    onClick={() => {
                      const summary = onSettleFixtureTickets(fixture.id)
                      setMatchSettleResult(summary)
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#00e701]/65 bg-[#00e701]/18 px-3 py-1.5 text-xs font-black text-[#86efac] transition hover:bg-[#00e701]/28"
                  >
                    <FastForward className="h-3.5 w-3.5 text-[#00e701]" />
                    <span>Settle Open Tickets on This Match ({openFixtureTickets.length})</span>
                  </button>
                </div>
              </div>
            )}

            {simCashoutResult && (
              <div className="rounded-lg border border-amber-300/60 bg-gradient-to-r from-[#00e701]/15 to-amber-500/15 px-3 py-2 text-xs font-black text-amber-100">
                {simCashoutResult.isPartial
                  ? `50% Partial Cash-Out locked +${formatCredits(simCashoutResult.totalCredited)} across ${simCashoutResult.cashedCount} ${simCashoutResult.cashedCount === 1 ? 'ticket' : 'tickets'} · 50% stake still riding to full time!`
                  : `Cashed out ${simCashoutResult.cashedCount} ${simCashoutResult.cashedCount === 1 ? 'ticket' : 'tickets'} mid-sim · Credited +${formatCredits(simCashoutResult.totalCredited)}!`}
              </div>
            )}

            {matchSettleResult && (
              <div className="rounded-lg border border-[#00e701]/45 bg-[#00e701]/12 px-3 py-2 text-xs font-bold text-[#9effa0]">
                Settled {matchSettleResult.settledCount}{' '}
                {matchSettleResult.settledCount === 1 ? 'ticket' : 'tickets'} on this match ·{' '}
                {matchSettleResult.totalPayout > 0
                  ? `Credited ${formatCredits(matchSettleResult.totalPayout)} payout!`
                  : 'No winning return on this draw.'}
              </div>
            )}
          </div>

          {/* Main Markets Quick Grid */}
          <div className="space-y-3">
            {[
              { title: fixture.markets.moneyline[0]?.marketTitle || 'Moneyline', items: fixture.markets.moneyline },
              { title: fixture.markets.spread[0]?.marketTitle || 'Spread', items: fixture.markets.spread },
              { title: fixture.markets.total[0]?.marketTitle || 'Totals', items: fixture.markets.total },
            ].map((group) => (
              <div key={group.title} className="rounded-xl border border-[var(--border)] bg-[#0d1117]/75 p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-extrabold text-[var(--text-secondary)]">
                  <span>{group.title}</span>
                  {group.items[0]?.isEstimated ? (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      Est.
                    </span>
                  ) : (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                      {group.items[0]?.bookmaker || fixture.bookmakerTitle}
                    </span>
                  )}
                </div>
                <div
                  className={`grid gap-2 ${
                    group.items.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
                  }`}
                >
                  {group.items.map((sel) => {
                    const q = sim.quotes[sel.id]
                    return (
                      <OddsPill
                        key={sel.id}
                        selection={{ ...sel, shortLabel: sel.label }}
                        liveOdds={q?.odds ?? sel.odds}
                        drift={q?.drift ?? 'flat'}
                        selected={selectedIds.has(sel.id)}
                        onSelect={() => onToggleSelection(fixture, sel)}
                      />
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Same-Game Bet Builder (Match Winner + O/U + Props + Combo Boost) */}
          <SameGameBetBuilderPanel
            fixture={fixture}
            sim={theaterSim}
            onAddBuilderCombo={(pick) => {
              onAddSgp(pick)
              onClose()
            }}
          />
        </div>
      </motion.div>
    </motion.div>
  )
}

// ============================================================================
// Main Sportsbook Page
// ============================================================================

export default function SportsbookPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const slipPanelRef = useRef<HTMLDivElement | null>(null)

  // Wallet store (GC balance)
  const balance = useWalletStore((s) => s.balance)
  const placeStake = useWalletStore((s) => s.placeStake)
  const creditReturn = useWalletStore((s) => s.creditReturn)

  // Persisted Sportsbook Store (readStorage/writeStorage backed)
  const picks = useSportsbookStore((s) => s.picks)
  const slipMode = useSportsbookStore((s) => s.slipMode)
  const acceptHigherOdds = useSportsbookStore((s) => s.acceptHigherOdds)
  const stake = useSportsbookStore((s) => s.stake)
  const singleStakes = useSportsbookStore((s) => s.singleStakes)
  const openTickets = useSportsbookStore((s) => s.openTickets)
  const settledTickets = useSportsbookStore((s) => s.settledTickets)

  const togglePick = useSportsbookStore((s) => s.togglePick)
  const addSgpPick = useSportsbookStore((s) => s.addSgpPick)
  const removePick = useSportsbookStore((s) => s.removePick)
  const clearPicks = useSportsbookStore((s) => s.clearPicks)
  const setSlipMode = useSportsbookStore((s) => s.setSlipMode)
  const setAcceptHigherOdds = useSportsbookStore((s) => s.setAcceptHigherOdds)
  const setStake = useSportsbookStore((s) => s.setStake)
  const setSingleStake = useSportsbookStore((s) => s.setSingleStake)
  const replacePicks = useSportsbookStore((s) => s.replacePicks)
  const addOpenTickets = useSportsbookStore((s) => s.addOpenTickets)
  const updateOpenTicket = useSportsbookStore((s) => s.updateOpenTicket)
  const markTicketSettled = useSportsbookStore((s) => s.markTicketSettled)
  const recordSettledTickets = useSportsbookStore((s) => s.recordSettledTickets)
  const clearHistory = useSportsbookStore((s) => s.clearHistory)

  // Instant 0ms Sportsbook Hydration (synchronous Sports + Esports board, zero blank skeletons)
  const [feed, setFeed] = useState<SportsbookFeedResult>(() => buildInstantSportsbookFeed())
  const [loadingFeed] = useState(false)
  const [syncingLiveFeed, setSyncingLiveFeed] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [simTick, setSimTick] = useState(0)
  const [liveSims, setLiveSims] = useState<Record<string, LiveFixtureSimState>>(() => {
    const initial: Record<string, LiveFixtureSimState> = {}
    for (const fix of feed.fixtures) {
      initial[fix.id] = createInitialLiveSim(fix)
    }
    return initial
  })

  // UI Local State
  const [searchQuery, setSearchQuery] = useState('')
  const [slipTab, setSlipTab] = useState<SlipTab>('slip')
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [matchCenterId, setMatchCenterId] = useState<string | null>(null)
  const [featuredMatchId, setFeaturedMatchId] = useState<string | null>(null)
  const [featuredTab, setFeaturedTab] = useState<'tracker' | 'builder'>('tracker')
  const [collapsedLeagues, setCollapsedLeagues] = useState<Record<string, boolean>>({})
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MATCHES)
  const [pendingOddsConfirm, setPendingOddsConfirm] = useState<OddsPolicyEvaluation | null>(null)
  const [notice, setNotice] = useState<{ text: string; tone: 'win' | 'neutral' | 'error' } | null>(null)

  // URL Sync (?view=live|starting-soon|upcoming, ?sport=..., /sports/:sport)
  const rawView = searchParams.get('view')
  const activeView: ViewFilter =
    rawView === 'live' || rawView === 'starting-soon' || rawView === 'upcoming' ? rawView : 'all'

  const rawSportParam = searchParams.get('sport')
  const matchedQuerySport = rawSportParam
    ? SPORT_CATEGORIES.find((s) => s.toLowerCase() === rawSportParam.toLowerCase())
    : undefined
  const pathSegment = location.pathname.split('/')[2]?.toLowerCase() || ''
  const matchedPathSport = SPORT_CATEGORIES.find((s) => s.toLowerCase() === pathSegment)
  const activeSport: SportCategory | 'All' = matchedQuerySport ?? matchedPathSport ?? 'All'

  const setActiveView = (next: ViewFilter) => {
    playSound('click')
    triggerHaptic('tap')
    const params = new URLSearchParams(searchParams)
    if (next === 'all') params.delete('view')
    else params.set('view', next)
    setSearchParams(params, { replace: true })
    setVisibleLimit(INITIAL_VISIBLE_MATCHES)
  }

  const setActiveSport = (next: SportCategory | 'All') => {
    playSound('click')
    triggerHaptic('tap')
    const params = new URLSearchParams(searchParams)
    if (next === 'All') params.delete('sport')
    else params.set('sport', next)
    setSearchParams(params, { replace: true })
    setVisibleLimit(INITIAL_VISIBLE_MATCHES)
  }

  // Background live feed sync (/api/sportsbook/free-feed) — smoothly merges live fixtures without blank skeletons
  const loadFeed = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true)
    else setSyncingLiveFeed(true)

    try {
      const result = await fetchSportsbookFeed()
      if (result.isLiveFeed && result.fixtures.length > 0) {
        setFeed(result)
        setLiveSims((prev) => {
          const next: Record<string, LiveFixtureSimState> = {}
          for (const fix of result.fixtures) {
            next[fix.id] = prev[fix.id] ?? createInitialLiveSim(fix)
          }
          return next
        })
      } else {
        setFeed((prev) =>
          prev.fixtures.length > 0
            ? {
                ...prev,
                generatedAt: result.generatedAt,
                fallbackReason: result.fallbackReason,
              }
            : result,
        )
      }
    } finally {
      setSyncingLiveFeed(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadFeed(false)
  }, [loadFeed])

  // Deterministic live simulation heartbeat (2.8s) for odds drift, radar & early cashout
  useEffect(() => {
    const id = window.setInterval(() => {
      setSimTick((t) => t + 1)
    }, 2800)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (simTick === 0 || !feed) return
    setLiveSims((prev) => {
      const next: Record<string, LiveFixtureSimState> = {}
      for (const fix of feed.fixtures) {
        const cur = prev[fix.id] ?? createInitialLiveSim(fix)
        next[fix.id] = stepLiveSim(fix, cur, simTick)
      }
      return next
    })
  }, [simTick, feed])

  // Support #slips anchor from Sidebar
  useEffect(() => {
    if (location.hash !== '#slips') return
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileDrawerOpen(true)
    } else {
      slipPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])

  // Escape closes Match Center or Mobile Slip Drawer cleanly (ZERO modal pointer traps)
  useEffect(() => {
    if (!matchCenterId && !mobileDrawerOpen) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (matchCenterId) setMatchCenterId(null)
      else if (mobileDrawerOpen) setMobileDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [matchCenterId, mobileDrawerOpen])

  const fixtures = feed?.fixtures ?? []

  // Flat live odds map for policy checks
  const liveOddsBySelectionId = useMemo(() => {
    const map: Record<string, number> = {}
    for (const sim of Object.values(liveSims)) {
      for (const [selId, q] of Object.entries(sim.quotes)) {
        map[selId] = q.odds
      }
    }
    return map
  }, [liveSims])

  // Counts for view & sport tabs
  const viewCounts = useMemo(() => {
    const scoped = activeSport === 'All' ? fixtures : fixtures.filter((f) => f.sport === activeSport)
    return {
      all: scoped.length,
      live: scoped.filter((f) => f.status === 'live').length,
      'starting-soon': scoped.filter((f) => f.status === 'starting-soon').length,
      upcoming: scoped.filter((f) => f.status === 'upcoming').length,
    }
  }, [fixtures, activeSport])

  const sportCounts = useMemo(() => {
    const map: Record<SportCategory, { total: number; live: number }> = {
      Soccer: { total: 0, live: 0 },
      Basketball: { total: 0, live: 0 },
      Esports: { total: 0, live: 0 },
      Football: { total: 0, live: 0 },
      Hockey: { total: 0, live: 0 },
      Baseball: { total: 0, live: 0 },
      Tennis: { total: 0, live: 0 },
      Motorsport: { total: 0, live: 0 },
      MMA: { total: 0, live: 0 },
    }
    for (const f of fixtures) {
      map[f.sport].total += 1
      if (f.status === 'live') map[f.sport].live += 1
    }
    return map
  }, [fixtures])

  // Filtered matches
  const filteredFixtures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return fixtures.filter((f) => {
      if (activeSport !== 'All' && f.sport !== activeSport) return false
      if (activeView !== 'all' && f.status !== activeView) return false
      if (q) {
        const hay = `${f.homeTeam} ${f.awayTeam} ${f.league} ${f.sport} ${f.region}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [fixtures, activeSport, activeView, searchQuery])

  const visibleFixtures = useMemo(
    () => filteredFixtures.slice(0, visibleLimit),
    [filteredFixtures, visibleLimit],
  )

  // Group visible fixtures by League while preserving rank order
  const leagueGroups = useMemo(() => {
    const groups: Array<{
      key: string
      sport: SportCategory
      league: string
      region: string
      fixtures: SportsFixture[]
      liveCount: number
    }> = []
    const indexMap = new Map<string, number>()

    for (const fix of visibleFixtures) {
      const key = `${fix.sport}::${fix.league}`
      const existingIdx = indexMap.get(key)
      if (existingIdx !== undefined) {
        groups[existingIdx].fixtures.push(fix)
        if (fix.status === 'live') groups[existingIdx].liveCount += 1
      } else {
        indexMap.set(key, groups.length)
        groups.push({
          key,
          sport: fix.sport,
          league: fix.league,
          region: fix.region,
          fixtures: [fix],
          liveCount: fix.status === 'live' ? 1 : 0,
        })
      }
    }
    return groups
  }, [visibleFixtures])

  const selectedSelectionIds = useMemo(() => new Set(picks.map((p) => p.selectionId)), [picks])

  const effectiveSlipMode: TicketMode =
    picks.length <= 1 ? 'singles' : slipMode === 'system-2' && picks.length < 3 ? 'parlay' : slipMode

  const parlayBoost = useMemo(
    () =>
      effectiveSlipMode === 'parlay'
        ? computeParlayBoost(picks.length)
        : { multiplier: 1, boostPct: 0, label: null },
    [effectiveSlipMode, picks.length],
  )

  const activeQuote = useMemo(
    () =>
      quoteSlip(
        picks,
        effectiveSlipMode,
        stake,
        singleStakes,
        effectiveSlipMode === 'parlay' ? parlayBoost.boostPct : undefined,
      ),
    [picks, effectiveSlipMode, stake, singleStakes, parlayBoost.boostPct],
  )

  const matchCenterFixture = useMemo(
    () => (matchCenterId ? fixtures.find((f) => f.id === matchCenterId) ?? null : null),
    [matchCenterId, fixtures],
  )

  // Featured Live Match Center spotlight list (prefer live Soccer / Basketball matches, up to 4)
  const featuredLiveMatches = useMemo(() => {
    const pool = filteredFixtures.length > 0 ? filteredFixtures : fixtures
    const livePool = pool.filter((f) => f.status === 'live')
    const prioritized = livePool.length > 0 ? livePool : pool
    const pitchCourtFirst = [
      ...prioritized.filter((f) => f.sport === 'Soccer' || f.sport === 'Basketball'),
      ...prioritized.filter((f) => f.sport !== 'Soccer' && f.sport !== 'Basketball'),
    ]
    return pitchCourtFirst.slice(0, 4)
  }, [filteredFixtures, fixtures])

  const activeFeaturedFixture = useMemo(() => {
    if (featuredLiveMatches.length === 0) return null
    if (featuredMatchId) {
      const exact = featuredLiveMatches.find((f) => f.id === featuredMatchId)
      if (exact) return exact
    }
    return featuredLiveMatches[0]
  }, [featuredLiveMatches, featuredMatchId])

  // ============================================================================
  // Ticket Interactions
  // ============================================================================

  const recordSportsbookParlayBounty = useCallback((ticket: SportsbookTicket) => {
    if (ticket.mode === 'parlay' && ticket.outcome === 'won' && ticket.legs.length >= 3) {
      bountyStore.getState().recordBountyProgress('sportsbook', {
        parlayLegsWon: ticket.legs.length,
      })
    }
  }, [])

  const applyParlayPreset = useCallback(
    (preset: 'favorites' | 'underdogs' | 'over25') => {
      const pool = filteredFixtures.length >= 3 ? filteredFixtures : fixtures
      if (pool.length === 0) return

      const toSlipPick = (fixture: SportsFixture, selection: MarketSelection): SlipPick => ({
        selectionId: selection.id,
        fixtureId: fixture.id,
        sport: fixture.sport,
        league: fixture.league,
        fixtureLabel: `${fixture.homeTeam} vs ${fixture.awayTeam}`,
        marketKind: selection.marketKind,
        marketTitle: selection.marketTitle,
        side: selection.side,
        label: selection.label,
        shortLabel: selection.shortLabel,
        lockedOdds: liveSims[fixture.id]?.quotes[selection.id]?.odds ?? selection.odds,
        isEstimated: selection.isEstimated,
        bookmaker: selection.bookmaker,
      })

      let chosen: SlipPick[] = []
      let presetLabel = ''

      if (preset === 'favorites') {
        presetLabel = '3-Leg Favorites'
        const candidates = pool
          .map((fix) => {
            const best = [...fix.markets.moneyline]
              .filter((m) => m.side === 'home' || m.side === 'away')
              .map((m) => ({
                sel: m,
                odds: liveSims[fix.id]?.quotes[m.id]?.odds ?? m.odds,
              }))
              .sort((a, b) => a.odds - b.odds)[0]
            return best ? { fix, sel: best.sel, odds: best.odds } : null
          })
          .filter((x): x is { fix: SportsFixture; sel: MarketSelection; odds: number } => Boolean(x))
          .sort((a, b) => a.odds - b.odds)
          .slice(0, 3)
        chosen = candidates.map((c) => toSlipPick(c.fix, c.sel))
      } else if (preset === 'underdogs') {
        presetLabel = 'Underdog Lotto'
        const candidates = pool
          .map((fix) => {
            const best = [...fix.markets.moneyline]
              .filter((m) => m.side === 'home' || m.side === 'away')
              .map((m) => ({
                sel: m,
                odds: liveSims[fix.id]?.quotes[m.id]?.odds ?? m.odds,
              }))
              .sort((a, b) => b.odds - a.odds)[0]
            return best ? { fix, sel: best.sel, odds: best.odds } : null
          })
          .filter((x): x is { fix: SportsFixture; sel: MarketSelection; odds: number } => Boolean(x))
          .sort((a, b) => b.odds - a.odds)
          .slice(0, 3)
        chosen = candidates.map((c) => toSlipPick(c.fix, c.sel))
      } else {
        presetLabel = 'Over 2.5 Goals'
        const soccerFirst = [
          ...pool.filter((f) => f.sport === 'Soccer'),
          ...pool.filter((f) => f.sport !== 'Soccer'),
        ]
        const seenFixtures = new Set<string>()
        for (const fix of soccerFirst) {
          if (chosen.length >= 3) break
          if (seenFixtures.has(fix.id)) continue
          const overSel = fix.markets.total.find((t) => t.side === 'over') ?? fix.markets.total[0]
          if (!overSel) continue
          seenFixtures.add(fix.id)
          chosen.push(toSlipPick(fix, overSel))
        }
      }

      if (chosen.length === 0) return
      replacePicks(chosen)
      if (chosen.length >= 2) {
        setSlipMode('parlay')
      }
      setSlipTab('slip')
      setPendingOddsConfirm(null)
      playSound('chip')
      triggerHaptic('win')
      setNotice({
        text: `Loaded ${presetLabel} (${chosen.length} legs · ${computeParlayBoost(chosen.length).label ?? 'Parlay Ready'})`,
        tone: 'win',
      })
    },
    [filteredFixtures, fixtures, liveSims, replacePicks, setSlipMode],
  )

  const handleToggleSelection = useCallback(
    (fixture: SportsFixture, selection: MarketSelection) => {
      const liveOdds = liveSims[fixture.id]?.quotes[selection.id]?.odds ?? selection.odds
      const pick: SlipPick = {
        selectionId: selection.id,
        fixtureId: fixture.id,
        sport: fixture.sport,
        league: fixture.league,
        fixtureLabel: `${fixture.homeTeam} vs ${fixture.awayTeam}`,
        marketKind: selection.marketKind,
        marketTitle: selection.marketTitle,
        side: selection.side,
        label: selection.label,
        shortLabel: selection.shortLabel,
        lockedOdds: liveOdds,
        isEstimated: selection.isEstimated,
        bookmaker: selection.bookmaker,
      }
      const action = togglePick(pick)
      setPendingOddsConfirm(null)
      playSound(action === 'removed' ? 'click' : 'chip')
      triggerHaptic('tap')
    },
    [liveSims, togglePick],
  )

  const handleAddSgp = useCallback(
    (pick: SlipPick) => {
      addSgpPick(pick)
      setPendingOddsConfirm(null)
      setSlipTab('slip')
      playSound('chip')
      triggerHaptic('win')
      setNotice({ text: `Added SGP (${formatMultiplier(pick.lockedOdds)}) to ticket slip.`, tone: 'win' })
    },
    [addSgpPick],
  )

  const applyQuickStake = (preset: { value: number; isPct?: boolean }) => {
    playSound('click')
    triggerHaptic('tap')
    const nextAmount = preset.isPct
      ? Math.max(1, round2(balance * preset.value))
      : preset.value
    setStake(nextAmount)
    if (effectiveSlipMode === 'singles') {
      for (const p of picks) {
        setSingleStake(p.selectionId, nextAmount)
      }
    }
  }

  const executeTicketSubmission = (
    resolvedPicks: SlipPick[],
    instantSettle: boolean,
  ) => {
    const resolvedBoostPct =
      effectiveSlipMode === 'parlay' ? computeParlayBoost(resolvedPicks.length).boostPct : undefined
    const quote = quoteSlip(
      resolvedPicks,
      effectiveSlipMode,
      stake,
      singleStakes,
      resolvedBoostPct,
    )
    if (!quote.valid) {
      setNotice({ text: quote.reason || 'Complete your ticket selections first.', tone: 'error' })
      return
    }
    if (quote.stake > balance) {
      setNotice({ text: 'Insufficient GC balance for this ticket.', tone: 'error' })
      playSound('lose')
      return
    }

    const tickets = buildOpenTicketsFromSlip(
      resolvedPicks,
      effectiveSlipMode,
      stake,
      singleStakes,
      Date.now(),
      resolvedBoostPct,
    )
    if (tickets.length === 0) return

    const debitedTickets: SportsbookTicket[] = []
    for (const t of tickets) {
      if (placeStake(t.stake, 'guess')) {
        debitedTickets.push(t)
      }
    }
    if (debitedTickets.length === 0) {
      setNotice({ text: 'Could not place GC stake.', tone: 'error' })
      return
    }

    clearPicks()
    setPendingOddsConfirm(null)

    if (!instantSettle) {
      addOpenTickets(debitedTickets)
      setSlipTab('open')
      playSound('chip')
      playSound('derbyBell', { volumeScale: 0.78 })
      triggerHaptic('tap')
      setNotice({
        text: `Placed ${debitedTickets.length} ${debitedTickets.length === 1 ? 'ticket' : 'tickets'} (${formatCompactGc(quote.stake)}). Live Early Cashout active!`,
        tone: 'win',
      })
      return
    }

    // Instant deterministic settle simulation via nextFloat (Strict ~96% RTP)
    const settledBatch: SportsbookTicket[] = []
    let totalReturned = 0
    let maxMult = 0
    for (const open of debitedTickets) {
      const outcome = settleTicket(open)
      settledBatch.push(outcome.ticket)
      recordSportsbookParlayBounty(outcome.ticket)
      if (outcome.ticket.payout > 0) {
        totalReturned = round2(totalReturned + outcome.ticket.payout)
        const mult = round2(outcome.ticket.payout / Math.max(1, open.stake))
        maxMult = Math.max(maxMult, mult)
        creditReturn(outcome.ticket.payout, 'guess', {
          sportsbook: true,
          mode: open.mode,
          legs: open.legs.length,
          multiplier: mult,
        })
      }
    }

    recordSettledTickets(settledBatch)
    setSlipTab('history')
    if (totalReturned > 0) {
      playSound(maxMult >= 5 ? 'bigwin' : 'win')
      playSound('crowdCheer', { volumeScale: maxMult >= 5 ? 0.9 : 0.75 })
      triggerHaptic(maxMult >= 5 ? 'bigWin' : 'win')
      setNotice({
        text: `Sim settled! Returned ${formatCredits(totalReturned)} (${formatMultiplier(totalReturned / Math.max(1, quote.stake))}).`,
        tone: 'win',
      })
    } else {
      playSound('lose')
      triggerHaptic('tap')
      setNotice({ text: `Sim settled — ${debitedTickets.length} ticket(s) missed this draw.`, tone: 'neutral' })
    }
  }

  const handleSubmitSlip = (instantSettle: boolean, forceAcceptChanges = false) => {
    if (!forceAcceptChanges) {
      const policy = evaluateOddsPolicy(picks, liveOddsBySelectionId, acceptHigherOdds)
      if (policy.status === 'needs-confirmation') {
        setPendingOddsConfirm(policy)
        playSound('click')
        return
      }
      if (policy.status === 'auto-upgraded') {
        replacePicks(policy.updatedPicks)
        executeTicketSubmission(policy.updatedPicks, instantSettle)
        return
      }
      executeTicketSubmission(picks, instantSettle)
      return
    }

    const updated = pendingOddsConfirm?.updatedPicks ?? picks
    replacePicks(updated)
    executeTicketSubmission(updated, instantSettle)
  }

  const handleCashout = (ticket: SportsbookTicket) => {
    const quote = calculateEarlyCashout(ticket, liveSims)
    if (!quote.available) return
    creditReturn(quote.cashoutValue, 'guess', {
      sportsbook: true,
      mode: 'cashout',
      legs: ticket.legs.length,
      multiplier: round2(quote.cashoutValue / Math.max(1, ticket.stake)),
    })
    markTicketSettled(ticket.id, {
      ...ticket,
      payout: round2((ticket.partialCashoutAmount ?? 0) + quote.cashoutValue),
      outcome: 'cashed-out',
      settledAt: Date.now(),
    })
    playSound('cashout')
    triggerHaptic('cashout')
    setNotice({
      text: `Cashed out early for ${formatCredits(quote.cashoutValue)} (${quote.profitDelta >= 0 ? '+' : ''}${formatCompactGc(quote.profitDelta)}).`,
      tone: quote.profitDelta >= 0 ? 'win' : 'neutral',
    })
  }

  const handlePartialCashout = (ticket: SportsbookTicket) => {
    if (ticket.partialCashedOut) return
    const quote = calculateEarlyCashout(ticket, liveSims)
    if (!quote.available) return
    const res = applyPartialCashoutToTicket(ticket, quote.cashoutValue, 0.5)
    if (!res.valid || res.lockedAmount <= 0) return

    creditReturn(res.lockedAmount, 'guess', {
      sportsbook: true,
      mode: 'partial-cashout',
      legs: ticket.legs.length,
      ratio: res.ratio,
      multiplier: round2(res.lockedAmount / Math.max(1, round2(ticket.stake * res.ratio))),
    })
    updateOpenTicket(ticket.id, res.updatedTicket)
    playSound('cashout')
    triggerHaptic('cashout')
    setNotice({
      text: `50% Partial Cash-Out locked +${formatCredits(res.lockedAmount)} · ${formatCompactGc(res.updatedTicket.remainingStake ?? res.updatedTicket.stake)} active through full time!`,
      tone: 'win',
    })
  }

  const handleSettleOpen = (ticket: SportsbookTicket) => {
    const res = settleTicket(ticket)
    recordSportsbookParlayBounty(res.ticket)
    if (res.ticket.payout > 0) {
      const mult = round2(res.ticket.payout / Math.max(1, ticket.stake))
      creditReturn(res.ticket.payout, 'guess', {
        sportsbook: true,
        mode: ticket.mode,
        legs: ticket.legs.length,
        multiplier: mult,
      })
      playSound(mult >= 5 ? 'bigwin' : 'win')
      playSound('crowdCheer', { volumeScale: mult >= 5 ? 0.9 : 0.75 })
      triggerHaptic(mult >= 5 ? 'bigWin' : 'win')
      setNotice({
        text: `${res.ticket.outcome === 'partial' ? 'Partial System Win' : 'Ticket Won'} · +${formatCredits(res.ticket.payout)} (${res.wonCount}/${res.totalLegs} legs)!`,
        tone: 'win',
      })
    } else {
      playSound('lose')
      triggerHaptic('tap')
      setNotice({
        text: `Settled · ${res.wonCount}/${res.totalLegs} legs hit.`,
        tone: 'neutral',
      })
    }
    markTicketSettled(ticket.id, res.ticket)
  }

  const handleSettleOpenForFixture = useCallback(
    (fixtureId: string): { settledCount: number; totalPayout: number } => {
      const matching = openTickets.filter((t) => t.legs.some((l) => l.fixtureId === fixtureId))
      if (matching.length === 0) return { settledCount: 0, totalPayout: 0 }

      let totalPayout = 0
      for (const ticket of matching) {
        const res = settleTicket(ticket)
        recordSportsbookParlayBounty(res.ticket)
        if (res.ticket.payout > 0) {
          totalPayout = round2(totalPayout + res.ticket.payout)
          creditReturn(res.ticket.payout, 'guess', {
            sportsbook: true,
            mode: ticket.mode,
            legs: ticket.legs.length,
            multiplier: round2(res.ticket.payout / Math.max(1, ticket.stake)),
          })
        }
        markTicketSettled(ticket.id, res.ticket)
      }

      if (totalPayout > 0) {
        playSound('win')
        playSound('crowdCheer', { volumeScale: 0.78 })
        triggerHaptic('win')
        setNotice({
          text: `Settled ${matching.length} ticket(s) on match · Credited ${formatCredits(totalPayout)}!`,
          tone: 'win',
        })
      } else {
        playSound('lose')
        triggerHaptic('tap')
        setNotice({
          text: `Settled ${matching.length} ticket(s) on match · No winning return this draw.`,
          tone: 'neutral',
        })
      }
      return { settledCount: matching.length, totalPayout }
    },
    [creditReturn, markTicketSettled, openTickets, recordSportsbookParlayBounty],
  )

  const handleCashoutOpenForFixture = useCallback(
    (
      fixtureId: string,
      offersByTicketId: Readonly<Record<string, number>>,
    ): { cashedCount: number; totalCredited: number } => {
      const matching = openTickets.filter((t) => t.legs.some((l) => l.fixtureId === fixtureId))
      if (matching.length === 0) return { cashedCount: 0, totalCredited: 0 }

      let cashedCount = 0
      let totalCredited = 0
      const now = Date.now()

      for (const ticket of matching) {
        const offer = round2(Number(offersByTicketId[ticket.id] ?? 0))
        if (offer <= 0) continue
        cashedCount += 1
        totalCredited = round2(totalCredited + offer)
        creditReturn(offer, 'guess', {
          sportsbook: true,
          mode: 'sim-cashout',
          legs: ticket.legs.length,
          multiplier: round2(offer / Math.max(1, ticket.stake)),
        })
        markTicketSettled(ticket.id, {
          ...ticket,
          payout: offer,
          outcome: 'cashed-out',
          settledAt: now,
        })
      }

      if (cashedCount > 0) {
        playSound('cashout')
        triggerHaptic('cashout')
        setNotice({
          text: `Live Sim Cash Out! Credited +${formatCredits(totalCredited)} across ${cashedCount} ${cashedCount === 1 ? 'ticket' : 'tickets'}.`,
          tone: 'win',
        })
      }
      return { cashedCount, totalCredited }
    },
    [creditReturn, markTicketSettled, openTickets],
  )

  const handlePartialCashoutOpenForFixture = useCallback(
    (
      fixtureId: string,
      offersByTicketId: Readonly<Record<string, number>>,
    ): { cashedCount: number; totalCredited: number } => {
      const matching = openTickets.filter(
        (t) => !t.partialCashedOut && t.legs.some((l) => l.fixtureId === fixtureId),
      )
      if (matching.length === 0) return { cashedCount: 0, totalCredited: 0 }

      let cashedCount = 0
      let totalCredited = 0

      for (const ticket of matching) {
        const fullOffer = round2(Number(offersByTicketId[ticket.id] ?? 0))
        if (fullOffer <= 0) continue
        const res = applyPartialCashoutToTicket(ticket, fullOffer, 0.5)
        if (!res.valid || res.lockedAmount <= 0) continue
        cashedCount += 1
        totalCredited = round2(totalCredited + res.lockedAmount)
        creditReturn(res.lockedAmount, 'guess', {
          sportsbook: true,
          mode: 'sim-partial-cashout',
          legs: ticket.legs.length,
          ratio: 0.5,
          multiplier: round2(res.lockedAmount / Math.max(1, round2(ticket.stake * 0.5))),
        })
        updateOpenTicket(ticket.id, res.updatedTicket)
      }

      if (cashedCount > 0) {
        playSound('cashout')
        triggerHaptic('cashout')
        setNotice({
          text: `50% Partial Cash-Out locked +${formatCredits(totalCredited)} across ${cashedCount} ${cashedCount === 1 ? 'ticket' : 'tickets'} · 50% still riding!`,
          tone: 'win',
        })
      }
      return { cashedCount, totalCredited }
    },
    [creditReturn, openTickets, updateOpenTicket],
  )

  const handleSettleAllOpen = () => {
    if (openTickets.length === 0) return
    let totalWon = 0
    for (const t of openTickets) {
      const res = settleTicket(t)
      recordSportsbookParlayBounty(res.ticket)
      if (res.ticket.payout > 0) {
        totalWon = round2(totalWon + res.ticket.payout)
        creditReturn(res.ticket.payout, 'guess', {
          sportsbook: true,
          mode: t.mode,
          legs: t.legs.length,
          multiplier: round2(res.ticket.payout / Math.max(1, t.stake)),
        })
      }
      markTicketSettled(t.id, res.ticket)
    }
    if (totalWon > 0) {
      playSound('win')
      playSound('crowdCheer', { volumeScale: 0.8 })
      triggerHaptic('win')
      setNotice({ text: `Settled all open tickets · Returned ${formatCredits(totalWon)}.`, tone: 'win' })
    } else {
      playSound('lose')
      setNotice({ text: 'Settled all open tickets · No winning returns this draw.', tone: 'neutral' })
    }
    setSlipTab('history')
  }

  // ============================================================================
  // Shared Bet Slip Body (Rendered in Desktop Sticky Rail & Mobile Drawer)
  // ============================================================================

  const renderBetSlipContent = () => {
    const nextBoostLeg = picks.length < 3 ? 3 : picks.length < 8 ? picks.length + 1 : 8
    const nextBoostPct = computeParlayBoost(nextBoostLeg).boostPct
    const sys2Combos = system2ComboCount(picks.length)

    return (
      <div className="relative flex flex-col">
        {/* Slip Tabs */}
        <div className="grid grid-cols-3 gap-1 border-b border-[var(--border)] bg-[#10161e] p-1.5">
          {(
            [
              { id: 'slip', label: 'Slip', count: picks.length, icon: Ticket },
              { id: 'open', label: 'Open', count: openTickets.length, icon: Zap },
              { id: 'history', label: 'History', count: settledTickets.length, icon: History },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon
            const active = slipTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  playSound('click')
                  setSlipTab(tab.id)
                }}
                className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-extrabold transition ${
                  active
                    ? 'bg-[#00e701] text-[#041d08] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[#1c2430] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 text-[10px] font-black tabular-nums ${
                      active ? 'bg-black/20 text-[#041d08]' : 'bg-[#1c2430] text-white'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Floating Non-Blocking Notice Toast (0px shift to slip controls) */}
        {notice && (
          <div
            role="status"
            aria-live="polite"
            className={`pointer-events-auto absolute inset-x-3 top-12 z-30 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold shadow-xl backdrop-blur-md ${
              notice.tone === 'win'
                ? 'border-[#00e701]/55 bg-[#071f11]/95 text-[#9effa0]'
                : notice.tone === 'error'
                  ? 'border-[#de4c41]/60 bg-[#2a0c12]/95 text-red-200'
                  : 'border-[var(--border)] bg-[#1c2430]/95 text-[var(--text-secondary)]'
            }`}
          >
            <span className="min-w-0 flex-1">{notice.text}</span>
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setNotice(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* TAB 1: SLIP BUILDER */}
        {slipTab === 'slip' && (
          <div className="space-y-3 p-3">
            {/* Mode Switcher: Singles | Parlay | System 2-of-N */}
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--border)] bg-[#0d1117] p-1">
              {(
                [
                  { id: 'singles', label: 'Singles' },
                  { id: 'parlay', label: 'Parlay' },
                  { id: 'system-2', label: picks.length >= 3 ? `Sys 2/${picks.length}` : 'Sys 2/N' },
                ] as const
              ).map((m) => {
                const active = effectiveSlipMode === m.id
                const disabled =
                  (m.id === 'parlay' && picks.length < 2) ||
                  (m.id === 'system-2' && picks.length < 3)
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      playSound('click')
                      setSlipMode(m.id)
                    }}
                    className={`rounded-md px-2 py-1.5 text-[11px] font-extrabold transition ${
                      active
                        ? 'bg-[#1c2430] text-[#00e701] ring-1 ring-[#00e701]/40'
                        : 'text-[var(--text-muted)] hover:text-white disabled:opacity-35'
                    }`}
                  >
                    {m.label}
                  </button>
                )
              })}
            </div>

            {/* Parlay Boost Bar */}
            {picks.length >= 1 && effectiveSlipMode !== 'system-2' && (
              <div className="rounded-lg border border-[#00e701]/25 bg-[#0d1117]/90 px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-extrabold text-[#00e701]">
                    <Sparkles className="h-3.5 w-3.5" />
                    Parlay Boost
                  </span>
                  {parlayBoost.label ? (
                    <span className="rounded-full border border-amber-300/70 bg-gradient-to-r from-[#00e701]/25 via-emerald-400/25 to-amber-400/30 px-2 py-0.5 font-mono text-[10px] font-black text-amber-200 shadow-[0_0_14px_rgba(0,231,1,0.32)]">
                      {parlayBoost.label}
                    </span>
                  ) : (
                    <span className="font-mono text-[10px] font-black text-[var(--text-secondary)]">
                      Add {Math.max(1, nextBoostLeg - picks.length)} {nextBoostLeg - picks.length === 1 ? 'leg' : 'legs'} for +{nextBoostPct}%
                    </span>
                  )}
                </div>
                <div className="mt-1.5 grid grid-cols-6 gap-1 text-center text-[9px] font-bold">
                  {[
                    { legs: 3, pct: '+5%' },
                    { legs: 4, pct: '+10%' },
                    { legs: 5, pct: '+15%' },
                    { legs: 6, pct: '+20%' },
                    { legs: 7, pct: '+25%' },
                    { legs: 8, pct: '+30%' },
                  ].map((tier) => {
                    const hit = effectiveSlipMode === 'parlay' && picks.length >= tier.legs
                    return (
                      <span
                        key={tier.legs}
                        className={`rounded py-0.5 ${
                          hit
                            ? 'bg-[#00e701]/20 text-[#00e701] ring-1 ring-[#00e701]/40'
                            : 'bg-[#151b23] text-[var(--text-muted)]'
                        }`}
                      >
                        {tier.legs === 8 ? '8L+' : `${tier.legs}L`} {tier.pct}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}

            {/* System 2-of-N Explainer */}
            {effectiveSlipMode === 'system-2' && picks.length >= 3 && (
              <div className="rounded-lg border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200">
                <div className="flex items-center justify-between font-bold">
                  <span>System 2-of-{picks.length} Coverage</span>
                  <span className="font-mono">{sys2Combos} doubles</span>
                </div>
                <p className="mt-0.5 text-[10px] text-sky-200/80">
                  Stake splits across all {sys2Combos} two-leg pairs ({formatCompactGc(activeQuote.stakePerCombo)} each). Hit any 2+ legs to return GC!
                </p>
              </div>
            )}

            {/* 1-Tap Parlay Combo Presets */}
            <div
              data-testid="sportsbook-parlay-presets"
              className="rounded-lg border border-amber-400/25 bg-[#0d1117]/90 p-2"
            >
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-black uppercase tracking-wider">
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <Zap className="h-3 w-3" />
                  1-Tap Parlay Combos
                </span>
                <span className="text-[#00e701]">+5% Boost</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  disabled={fixtures.length < 2}
                  onClick={() => applyParlayPreset('favorites')}
                  className="rounded-md border border-[#00e701]/35 bg-[#00e701]/10 px-1.5 py-1.5 text-[10px] font-extrabold text-[#9effa0] transition hover:bg-[#00e701]/20 disabled:opacity-40"
                >
                  3-Leg Favorites
                </button>
                <button
                  type="button"
                  disabled={fixtures.length < 2}
                  onClick={() => applyParlayPreset('underdogs')}
                  className="rounded-md border border-amber-400/35 bg-amber-500/10 px-1.5 py-1.5 text-[10px] font-extrabold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-40"
                >
                  Underdog Lotto
                </button>
                <button
                  type="button"
                  disabled={fixtures.length < 2}
                  onClick={() => applyParlayPreset('over25')}
                  className="rounded-md border border-sky-400/35 bg-sky-500/10 px-1.5 py-1.5 text-[10px] font-extrabold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-40"
                >
                  Over 2.5 Goals
                </button>
              </div>
            </div>

            {/* Selections List */}
            {picks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] bg-[#0d1117]/60 px-4 py-8 text-center">
                <Ticket className="mx-auto mb-2 h-7 w-7 text-[var(--text-muted)] opacity-60" />
                <p className="text-xs font-bold text-[var(--text-secondary)]">Your ticket slip is empty</p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Tap any odds pill on the board or open Match Center for Same-Game Parlay props.
                </p>
              </div>
            ) : (
              <div className="max-h-[280px] space-y-2 overflow-y-auto pr-0.5">
                {picks.map((pick) => {
                  const live = liveOddsBySelectionId[pick.selectionId] ?? pick.lockedOdds
                  const changed = Math.abs(live - pick.lockedOdds) >= 0.01
                  return (
                    <div
                      key={pick.selectionId}
                      className="rounded-lg border border-[var(--border)] bg-[#0d1117] p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {pick.isSgp && (
                              <span className="rounded bg-[#00e701]/20 px-1 py-0.5 text-[9px] font-black text-[#00e701]">
                                SGP
                              </span>
                            )}
                            <span className="truncate text-xs font-extrabold text-white">{pick.label}</span>
                          </div>
                          <p className="truncate text-[10px] text-[var(--text-muted)]">
                            {pick.marketTitle} · {pick.fixtureLabel}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded bg-[#1c2430] px-1.5 py-0.5 font-mono text-xs font-black tabular-nums text-[#00e701]">
                            {live.toFixed(2)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${pick.label}`}
                            onClick={() => {
                              playSound('click')
                              removePick(pick.selectionId)
                            }}
                            className="rounded p-1 text-[var(--text-muted)] hover:bg-white/5 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {changed && (
                        <div className="mt-1 text-[10px] font-bold text-amber-300">
                          Odds moved: {pick.lockedOdds.toFixed(2)} → {live.toFixed(2)}
                        </div>
                      )}

                      {pick.sgpLegs && pick.sgpLegs.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {pick.sgpLegs.map((sub) => (
                            <span
                              key={sub.id}
                              className="rounded bg-[#151b23] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--text-secondary)]"
                            >
                              {sub.label}
                            </span>
                          ))}
                        </div>
                      )}

                      {effectiveSlipMode === 'singles' && (
                        <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/5 pt-2">
                          <span className="text-[10px] font-bold text-[var(--text-muted)]">Leg Stake (GC)</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            aria-label={`Stake for ${pick.label}`}
                            value={singleStakes[pick.selectionId] ?? stake}
                            onChange={(e) => setSingleStake(pick.selectionId, Number(e.target.value))}
                            className="w-24 rounded-md border border-[var(--border)] bg-[#151b23] px-2 py-1 text-right font-mono text-xs font-bold text-white focus:border-[#00e701] focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Odds Change Confirmation Banner */}
            {pendingOddsConfirm && (
              <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                <p className="font-bold">Live odds updated before placement:</p>
                <ul className="mt-1 space-y-0.5 text-[11px]">
                  {pendingOddsConfirm.changes.map((c) => (
                    <li key={c.selectionId} className="font-mono">
                      {c.label}: {c.oldOdds.toFixed(2)} → {c.newOdds.toFixed(2)}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => handleSubmitSlip(false, true)}
                  className="mt-2 w-full rounded-md bg-amber-400 px-3 py-1.5 text-xs font-black text-[#12171f]"
                >
                  Accept Updated Odds & Place
                </button>
              </div>
            )}

            {/* Stake Input + Quick Stake Chips */}
            {picks.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[#0d1117]/90 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="sb-main-stake" className="text-[11px] font-bold text-[var(--text-secondary)]">
                    {effectiveSlipMode === 'singles' ? 'Default Stake (GC)' : 'Total Stake (GC)'}
                  </label>
                  <input
                    id="sb-main-stake"
                    type="number"
                    min={1}
                    step={5}
                    value={stake}
                    onChange={(e) => {
                      const v = Math.max(0, round2(Number(e.target.value) || 0))
                      setStake(v)
                      if (effectiveSlipMode === 'singles') {
                        for (const p of picks) setSingleStake(p.selectionId, v)
                      }
                    }}
                    className="w-28 rounded-md border border-[var(--border)] bg-[#151b23] px-2.5 py-1 text-right font-mono text-xs font-black text-white focus:border-[#00e701] focus:outline-none"
                  />
                </div>

                {/* Quick Stake Chips: 10 | 50 | 250 | 1K | 1% | 5% */}
                <div className="grid grid-cols-6 gap-1">
                  {QUICK_STAKES.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyQuickStake(preset)}
                      className="rounded-md border border-[var(--border)] bg-[#151b23] py-1 font-mono text-[10px] font-extrabold text-[var(--text-secondary)] transition hover:border-[#00e701]/60 hover:text-[#00e701]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Accept Higher Odds Toggle */}
                <div className="flex items-center justify-between border-t border-white/5 pt-2">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Accept Higher Odds
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={acceptHigherOdds}
                    onClick={() => {
                      playSound('click')
                      setAcceptHigherOdds(!acceptHigherOdds)
                    }}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                      acceptHigherOdds ? 'bg-[#00e701]' : 'bg-[#26303d]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#0d1117] transition ${
                        acceptHigherOdds ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {/* Totals & Action CTAs */}
            {picks.length > 0 && (
              <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
                {effectiveSlipMode === 'parlay' && parlayBoost.label && (
                  <div className="flex items-center justify-between rounded-lg border border-amber-300/50 bg-gradient-to-r from-[#00e701]/18 via-emerald-500/18 to-amber-400/20 px-2.5 py-1.5 shadow-[0_0_16px_rgba(0,231,1,0.22)]">
                    <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-200">
                      <Sparkles className="h-3.5 w-3.5 text-[#00e701]" />
                      {parlayBoost.label}
                    </span>
                    <span className="font-mono text-[10px] font-black text-[#00e701] tabular-nums">
                      {formatMultiplier(activeQuote.baseOdds)} → {formatMultiplier(activeQuote.effectiveOdds)}
                    </span>
                  </div>
                )}

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>
                      {effectiveSlipMode === 'system-2'
                        ? `Total Stake (${activeQuote.comboCount}×)`
                        : 'Stake'}
                    </span>
                    <span className="font-mono font-bold text-white">{formatCredits(activeQuote.stake)}</span>
                  </div>
                  {effectiveSlipMode === 'parlay' && parlayBoost.boostPct > 0 ? (
                    <>
                      <div className="flex justify-between text-[var(--text-secondary)]">
                        <span>Base Odds</span>
                        <span className="font-mono font-semibold text-[var(--text-muted)] line-through">
                          {formatMultiplier(activeQuote.baseOdds)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[var(--text-secondary)]">
                        <span>Boosted Odds ({parlayBoost.multiplier.toFixed(2)}×)</span>
                        <span className="font-mono font-black text-[#00e701]">
                          {formatMultiplier(activeQuote.effectiveOdds)}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>{effectiveSlipMode === 'system-2' ? 'Max Effective Odds' : 'Effective Odds'}</span>
                      <span className="font-mono font-black text-[#00e701]">
                        {formatMultiplier(activeQuote.effectiveOdds)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-black">
                    <span className="text-white">
                      {effectiveSlipMode === 'parlay' && parlayBoost.boostPct > 0 ? 'Boosted Payout' : 'Payout'}
                    </span>
                    <span className="font-mono text-[#00e701]">{formatCredits(activeQuote.potentialPayout)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    disabled={!activeQuote.valid || activeQuote.stake > balance}
                    onClick={() => handleSubmitSlip(false)}
                    className="gampo-gradient-btn flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-black uppercase tracking-wide disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Ticket className="h-4 w-4" />
                    Place Ticket
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={!activeQuote.valid || activeQuote.stake > balance}
                      onClick={() => handleSubmitSlip(true)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[#1c2430] py-2 text-[11px] font-extrabold text-white transition hover:border-[#00e701]/60 disabled:opacity-40"
                    >
                      <FastForward className="h-3.5 w-3.5 text-[#00e701]" />
                      Instant Sim
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playSound('click')
                        clearPicks()
                        setPendingOddsConfirm(null)
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[#151b23] py-2 text-[11px] font-bold text-[var(--text-muted)] transition hover:text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: MY OPEN TICKETS (EARLY CASHOUT + SETTLE SIM) */}
        {slipTab === 'open' && (
          <div className="space-y-2.5 p-3">
            {openTickets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] bg-[#0d1117]/60 px-4 py-8 text-center">
                <Zap className="mx-auto mb-2 h-7 w-7 text-[var(--text-muted)] opacity-60" />
                <p className="text-xs font-bold text-[var(--text-secondary)]">No open live tickets</p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Place a ticket to track live Early Cashout offers or run Settle Sim.
                </p>
              </div>
            ) : (
              <>
                {openTickets.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSettleAllOpen}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#00e701]/35 bg-[#00e701]/10 py-1.5 text-[11px] font-black text-[#00e701] transition hover:bg-[#00e701]/20"
                  >
                    <FastForward className="h-3.5 w-3.5" />
                    Settle All Open ({openTickets.length})
                  </button>
                )}

                <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-0.5">
                  {openTickets.map((ticket) => {
                    const cashout = calculateEarlyCashout(ticket, liveSims)
                    const partialOffer = computePartialCashoutOffer(cashout.cashoutValue, 0.5)
                    return (
                      <div
                        key={ticket.id}
                        className="rounded-xl border border-[var(--border)] bg-[#0d1117] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="rounded bg-[#1c2430] px-1.5 py-0.5 text-[#00e701]">
                              {ticket.mode === 'system-2'
                                ? `System 2/${ticket.legs.length}`
                                : ticket.mode === 'parlay'
                                  ? `Parlay ${ticket.legs.length}L${ticket.boostPct ? ` +${ticket.boostPct}%` : ''}`
                                  : 'Single'}
                            </span>
                            {ticket.partialCashedOut && (
                              <span className="rounded border border-cyan-400/45 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-black text-cyan-200">
                                50% LOCKED +{formatCompactGc(ticket.partialCashoutAmount ?? 0)}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[var(--text-muted)]">
                            {formatClockStamp(ticket.placedAt)}
                          </span>
                        </div>

                        <div className="mt-2 space-y-1">
                          {ticket.legs.map((leg) => (
                            <div
                              key={leg.selectionId}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="min-w-0 truncate font-semibold text-white">{leg.label}</span>
                              <span className="shrink-0 font-mono font-bold text-[var(--text-secondary)]">
                                {leg.lockedOdds.toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="mt-2 flex items-center justify-between border-t border-white/5 pt-2 text-[11px]">
                          <span className="text-[var(--text-muted)]">
                            {ticket.partialCashedOut ? 'Active Stake ' : 'Stake '}
                            <strong className="font-mono text-white">{formatCompactGc(ticket.stake)}</strong>
                          </span>
                          <span className="text-[var(--text-muted)]">
                            To Win{' '}
                            <strong className="font-mono text-[#00e701]">
                              {formatCompactGc(ticket.potentialPayout)}
                            </strong>
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1.5">
                          <div className={`grid gap-1.5 ${ticket.partialCashedOut ? 'grid-cols-1' : 'grid-cols-2'}`}>
                            <button
                              type="button"
                              disabled={!cashout.available}
                              onClick={() => handleCashout(ticket)}
                              className={`flex flex-col items-center justify-center rounded-lg border px-2 py-1.5 text-[11px] font-black transition ${
                                cashout.profitDelta >= 0
                                  ? 'border-[#00e701]/50 bg-[#00e701]/15 text-[#00e701] hover:bg-[#00e701]/25'
                                  : 'border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                              }`}
                            >
                              <span>Cash-Out {formatCompactGc(cashout.cashoutValue)}</span>
                              <span className="font-mono text-[9px] opacity-85">
                                {cashout.profitDelta >= 0 ? '+' : ''}
                                {formatCompactGc(cashout.profitDelta)}
                              </span>
                            </button>

                            {!ticket.partialCashedOut && (
                              <button
                                type="button"
                                data-testid={`partial-cashout-${ticket.id}`}
                                disabled={!cashout.available || partialOffer <= 0}
                                onClick={() => handlePartialCashout(ticket)}
                                className="flex flex-col items-center justify-center rounded-lg border border-cyan-400/50 bg-cyan-500/12 px-2 py-1.5 text-[11px] font-black text-cyan-200 transition hover:bg-cyan-500/22 disabled:opacity-40"
                              >
                                <span>50% Partial Cash-Out</span>
                                <span className="font-mono text-[9px] text-cyan-100">
                                  Lock +{formatCompactGc(partialOffer)}
                                </span>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleSettleOpen(ticket)}
                            className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[#1c2430] px-2 py-1.5 text-[11px] font-extrabold text-white transition hover:border-[#00e701]/60"
                          >
                            <FastForward className="h-3.5 w-3.5 text-[#00e701]" />
                            Settle Sim
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: SETTLED HISTORY */}
        {slipTab === 'history' && (
          <div className="space-y-2.5 p-3">
            {settledTickets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] bg-[#0d1117]/60 px-4 py-8 text-center">
                <History className="mx-auto mb-2 h-7 w-7 text-[var(--text-muted)] opacity-60" />
                <p className="text-xs font-bold text-[var(--text-secondary)]">No settled tickets yet</p>
              </div>
            ) : (
              <>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      clearHistory()
                    }}
                    className="text-[11px] font-bold text-[var(--text-muted)] hover:text-white"
                  >
                    Clear History
                  </button>
                </div>
                <div className="max-h-[460px] space-y-2 overflow-y-auto pr-0.5">
                  {settledTickets.map((ticket) => {
                    const badgeStyle =
                      ticket.outcome === 'won'
                        ? 'bg-[#00e701]/20 text-[#00e701]'
                        : ticket.outcome === 'partial'
                          ? 'bg-sky-500/20 text-sky-300'
                          : ticket.outcome === 'cashed-out'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-red-500/15 text-red-300'
                    return (
                      <div
                        key={ticket.id}
                        className="rounded-xl border border-[var(--border)] bg-[#0d1117] p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-black uppercase ${badgeStyle}`}>
                            {ticket.outcome}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--text-muted)]">
                            {formatClockStamp(ticket.settledAt ?? ticket.placedAt)}
                          </span>
                        </div>

                        <p className="mt-1.5 line-clamp-2 text-[11px] font-semibold text-white">
                          {ticket.summary}
                        </p>

                        {ticket.legs.length > 1 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {ticket.legs.map((l) => (
                              <span
                                key={l.selectionId}
                                className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                  l.result === 'won'
                                    ? 'bg-[#00e701]/15 text-[#00e701]'
                                    : l.result === 'lost'
                                      ? 'bg-red-500/15 text-red-300'
                                      : 'bg-[#1c2430] text-[var(--text-muted)]'
                                }`}
                              >
                                {l.result === 'won' ? <Check className="h-2.5 w-2.5" /> : null}
                                {l.label}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="mt-2 flex items-center justify-between border-t border-white/5 pt-1.5 font-mono text-[11px]">
                          <span className="text-[var(--text-muted)]">
                            {formatCompactGc(ticket.stake)} @ {ticket.effectiveOdds.toFixed(2)}×
                          </span>
                          <span
                            className={`font-black ${
                              ticket.payout > 0 ? 'text-[#00e701]' : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {ticket.payout > 0 ? `+${formatCompactGc(ticket.payout)}` : '0 GC'}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  // ============================================================================
  // Main Page Render
  // ============================================================================

  return (
    <div className="mx-auto w-full max-w-[1440px] overflow-x-clip px-3 py-3 pb-28 sm:px-5 sm:py-4 lg:pb-8">
      {/* 1. TOP LIVE FEED STATUS STRIP */}
      <section className="rounded-2xl border border-[var(--border)] bg-[#151b23]/95 p-3 shadow-lg sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Live Status Pill + Source Breakdown */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-black uppercase tracking-wide ${
                feed.isLiveFeed
                  ? 'border-[#00e701]/45 bg-[#00e701]/12 text-[#00e701]'
                  : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  feed.isLiveFeed ? 'animate-pulse bg-[#00e701]' : 'bg-emerald-400'
                }`}
              />
              {feed.isLiveFeed
                ? `LIVE FEED · ${feed.realEventCount} REAL MATCHES`
                : `LIVE BOARD · ${fixtures.length} MATCHES`}
            </span>

            {(syncingLiveFeed || refreshing) && (
              <span
                data-testid="sportsbook-live-sync-dot"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#00e701]/35 bg-[#00e701]/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00e701]"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
                LIVE SYNC
              </span>
            )}

            {feed?.isLiveFeed && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                <span className="rounded-md bg-[#0d1117] px-2 py-0.5">
                  SportsGameOdds <strong className="font-mono text-white">{feed.sourceCounts.sportsGameOdds}</strong>
                </span>
                <span className="rounded-md bg-[#0d1117] px-2 py-0.5">
                  PandaScore <strong className="font-mono text-white">{feed.sourceCounts.pandascore}</strong>
                </span>
                <span className="rounded-md bg-[#0d1117] px-2 py-0.5">
                  API-Football <strong className="font-mono text-white">{feed.sourceCounts.apiFootball}</strong>
                </span>
              </div>
            )}
          </div>

          {/* Right Controls: Strict RTP Pill + Refresh */}
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 rounded-full border border-[var(--border)] bg-[#0d1117] px-2.5 py-1 text-[10px] font-bold text-[var(--text-muted)] md:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5 text-[#00e701]" />
              Virtual GC Book · ~96.0% Strict RTP
            </span>

            <button
              type="button"
              onClick={() => {
                playSound('click')
                void loadFeed(true)
              }}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[#1c2430] px-2.5 py-1.5 text-xs font-extrabold text-white transition hover:border-[#00e701]/50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#00e701] ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Search + Status Filter Tabs */}
        <div className="mt-3 flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'all', label: 'All', count: viewCounts.all, icon: Trophy },
                { id: 'live', label: 'Live Now', count: viewCounts.live, icon: Flame },
                { id: 'starting-soon', label: 'Starting Soon', count: viewCounts['starting-soon'], icon: Clock },
                { id: 'upcoming', label: 'Upcoming', count: viewCounts.upcoming, icon: Layers },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon
              const active = activeView === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveView(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-extrabold transition ${
                    active
                      ? 'border-[#00e701]/60 bg-[#00e701]/15 text-[#00e701]'
                      : 'border-[var(--border)] bg-[#0d1117] text-[var(--text-secondary)] hover:border-white/20 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                  <span className="rounded-full bg-black/35 px-1.5 font-mono text-[10px] tabular-nums">
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setVisibleLimit(INITIAL_VISIBLE_MATCHES)
              }}
              placeholder="Search teams, leagues, sports..."
              aria-label="Search sportsbook matches"
              className="w-full rounded-lg border border-[var(--border)] bg-[#0d1117] py-2 pl-9 pr-8 text-xs font-semibold text-white placeholder:text-[var(--text-muted)] focus:border-[#00e701] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {/* Quick 1-Tap Parlay Combo Strip in Fixtures Bar */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/60 pt-2.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
            <Sparkles className="h-3 w-3" />
            Quick 3-Leg Parlays:
          </span>
          <button
            type="button"
            disabled={fixtures.length < 2}
            onClick={() => applyParlayPreset('favorites')}
            className="rounded-full border border-[#00e701]/40 bg-[#00e701]/10 px-2.5 py-1 text-[11px] font-extrabold text-[#9effa0] transition hover:bg-[#00e701]/20 disabled:opacity-40"
          >
            3-Leg Favorites
          </button>
          <button
            type="button"
            disabled={fixtures.length < 2}
            onClick={() => applyParlayPreset('underdogs')}
            className="rounded-full border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-extrabold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-40"
          >
            Underdog Lotto
          </button>
          <button
            type="button"
            disabled={fixtures.length < 2}
            onClick={() => applyParlayPreset('over25')}
            className="rounded-full border border-sky-400/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-extrabold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-40"
          >
            Over 2.5 Goals
          </button>
        </div>
      </section>

      {/* 2. HORIZONTAL SPORT FILTER RAIL WITH PAINTED CRESTS */}
      <nav
        aria-label="Sport filter rail"
        className="mt-3 flex items-center gap-2 overflow-x-auto pb-1.5"
      >
        <button
          type="button"
          onClick={() => setActiveSport('All')}
          className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
            activeSport === 'All'
              ? 'border-[#00e701] bg-[#00e701]/15 text-white shadow-[0_0_12px_rgba(0,231,1,0.16)]'
              : 'border-[var(--border)] bg-[#151b23] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
          }`}
        >
          <Trophy className="h-4 w-4 text-[#00e701]" />
          <span>All Sports</span>
          <span className="rounded-full bg-[#0d1117] px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums text-[var(--text-secondary)]">
            {fixtures.length}
          </span>
        </button>

        {SPORT_CATEGORIES.map((sport) => {
          const stats = sportCounts[sport]
          const active = activeSport === sport
          return (
            <button
              key={sport}
              type="button"
              onClick={() => setActiveSport(sport)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                active
                  ? 'border-[#00e701] bg-[#00e701]/15 text-white shadow-[0_0_12px_rgba(0,231,1,0.16)]'
                  : 'border-[var(--border)] bg-[#151b23] text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
              } ${stats.total === 0 ? 'opacity-50' : ''}`}
            >
              <SportCrestBadge sport={sport} size="sm" />
              <span>{sport}</span>
              <span className="rounded-full bg-[#0d1117] px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums text-[var(--text-secondary)]">
                {stats.total}
              </span>
              {stats.live > 0 && (
                <span
                  title={`${stats.live} live`}
                  className="inline-flex h-2 w-2 rounded-full bg-[#00e701]"
                />
              )}
            </button>
          )
        })}
      </nav>

      {/* 3. MAIN TWO-COLUMN LAYOUT: ODDS BOARD + STICKY RIGHT BET SLIP (lg+) */}
      <div className="mt-3 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* LEFT: FEATURED LIVE MATCH CENTER + DENSE MODERN LEAGUE-GROUPED ODDS BOARD */}
        <main className="min-w-0 space-y-3">
          {/* FEATURED LIVE MATCH CENTER + SAME-GAME BET BUILDER SPOTLIGHT */}
          {!loadingFeed && activeFeaturedFixture && (
            <section
              data-testid="featured-live-match-center"
              aria-label="Live Match Center and Same-Game Bet Builder"
              className="overflow-hidden rounded-2xl border border-[#00e701]/30 bg-[radial-gradient(ellipse_at_12%_0%,rgba(0,231,1,0.12),transparent_48%),#151b23] p-3 shadow-lg sm:p-4"
            >
              {/* Top Header: Live Match Switcher + Mode Tabs */}
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#00e701]/45 bg-[#00e701]/14 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                    <Radio className="h-3 w-3 animate-pulse" />
                    Live Match Center
                  </span>
                  <span className="truncate text-xs font-extrabold text-white">
                    {activeFeaturedFixture.homeTeam} vs {activeFeaturedFixture.awayTeam}
                  </span>
                </div>

                {/* Tab Switcher: Live Tracker | Same-Game Bet Builder */}
                <div className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-[var(--border)] bg-[#0d1117] p-1">
                  <button
                    type="button"
                    aria-pressed={featuredTab === 'tracker'}
                    onClick={() => {
                      playSound('click')
                      setFeaturedTab('tracker')
                    }}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                      featuredTab === 'tracker'
                        ? 'bg-[#00e701] text-[#041d08] shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-white'
                    }`}
                  >
                    Live Tracker
                  </button>
                  <button
                    type="button"
                    aria-pressed={featuredTab === 'builder'}
                    onClick={() => {
                      playSound('click')
                      setFeaturedTab('builder')
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                      featuredTab === 'builder'
                        ? 'bg-[#00e701] text-[#041d08] shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-white'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Bet Builder</span>
                  </button>
                </div>
              </div>

              {/* Featured Match Quick Selector Pills */}
              {featuredLiveMatches.length > 1 && (
                <div className="no-scrollbar mb-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {featuredLiveMatches.map((m) => {
                    const mSim = liveSims[m.id] ?? createInitialLiveSim(m)
                    const active = m.id === activeFeaturedFixture.id
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setFeaturedMatchId(m.id)
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-extrabold transition ${
                          active
                            ? 'border-[#00e701] bg-[#00e701]/14 text-white'
                            : 'border-[var(--border)] bg-[#0d1117]/90 text-[var(--text-secondary)] hover:border-white/25 hover:text-white'
                        }`}
                      >
                        <SportCrestBadge sport={m.sport} size="sm" />
                        <span className="max-w-[130px] truncate">
                          {m.homeTeam.split(/\s+/).slice(-1)[0]} vs {m.awayTeam.split(/\s+/).slice(-1)[0]}
                        </span>
                        {m.status === 'live' && (
                          <span className="rounded bg-black/50 px-1 py-0.5 font-mono text-[9.5px] font-black text-[#00e701] tabular-nums">
                            {mSim.homeScore}-{mSim.awayScore}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Active Panel: Live 2D Pitch/Court Tracker OR Same-Game Bet Builder */}
              {featuredTab === 'tracker' ? (
                <div className="space-y-2.5">
                  <LiveArenaRadar
                    fixture={activeFeaturedFixture}
                    sim={liveSims[activeFeaturedFixture.id] ?? createInitialLiveSim(activeFeaturedFixture)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                      {activeFeaturedFixture.league} · Tap Bet Builder to combine 2–4 legs with +10%–+25% boost
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setFeaturedTab('builder')
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-black text-amber-200 transition hover:bg-amber-500/20"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Build Combo (+25%)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playSound('click')
                          setMatchCenterId(activeFeaturedFixture.id)
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#00e701]/45 bg-[#00e701]/14 px-2.5 py-1.5 text-[11px] font-black text-[#00e701] transition hover:bg-[#00e701]/24"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>Full Theater</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <SameGameBetBuilderPanel
                  fixture={activeFeaturedFixture}
                  sim={liveSims[activeFeaturedFixture.id] ?? createInitialLiveSim(activeFeaturedFixture)}
                  onAddBuilderCombo={handleAddSgp}
                />
              )}
            </section>
          )}
          {loadingFeed ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-32 animate-pulse rounded-2xl border border-[var(--border)] bg-[#151b23]/80"
                />
              ))}
            </div>
          ) : leagueGroups.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[#151b23] px-6 py-12 text-center">
              <Trophy className="mx-auto mb-2.5 h-8 w-8 text-[var(--text-muted)]" />
              <h2 className="text-sm font-black text-white">No matches match your filter</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Try clearing your search or switching back to All Sports / All views.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setActiveSport('All')
                  setActiveView('all')
                }}
                className="gampo-gradient-btn mt-4 rounded-lg px-4 py-2 text-xs font-black"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <>
              {leagueGroups.map((group) => {
                const isCollapsed = Boolean(collapsedLeagues[group.key])
                return (
                  <section
                    key={group.key}
                    className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[#151b23]/95 shadow-sm"
                  >
                    {/* League Header */}
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedLeagues((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                      }
                      className="flex w-full items-center justify-between gap-2 border-b border-[var(--border)]/80 bg-[#10161e] px-3.5 py-2.5 text-left transition hover:bg-[#161e29]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <SportCrestBadge sport={group.sport} size="sm" />
                        <span className="truncate text-xs font-black text-white sm:text-sm">
                          {group.league}
                        </span>
                        <span className="hidden text-[11px] font-semibold text-[var(--text-muted)] sm:inline">
                          · {group.region}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {group.liveCount > 0 && (
                          <span className="rounded-full bg-[#00e701]/15 px-2 py-0.5 text-[10px] font-black text-[#00e701]">
                            {group.liveCount} LIVE
                          </span>
                        )}
                        <span className="rounded-md bg-[#1c2430] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--text-secondary)]">
                          {group.fixtures.length}
                        </span>
                        {isCollapsed ? (
                          <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronUp className="h-4 w-4 text-[var(--text-muted)]" />
                        )}
                      </div>
                    </button>

                    {/* Match Cards */}
                    {!isCollapsed && (
                      <div className="divide-y divide-[var(--border)]/60">
                        {group.fixtures.map((fixture) => {
                          const sim = liveSims[fixture.id] ?? createInitialLiveSim(fixture)
                          const isThreeWay = fixture.markets.moneyline.length === 3
                          return (
                            <article
                              key={fixture.id}
                              className="p-3 transition hover:bg-[#1c2430]/35 sm:px-3.5"
                            >
                              {/* Top Meta Strip */}
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <div className="flex min-w-0 items-center gap-2">
                                  {fixture.status === 'live' ? (
                                    <span className="inline-flex items-center gap-1 font-mono font-black text-[#00e701]">
                                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00e701]" />
                                      {sim.clockDisplay}
                                    </span>
                                  ) : (
                                    <span className="font-mono font-semibold text-[var(--text-muted)]">
                                      {fixture.clock}
                                    </span>
                                  )}

                                  {fixture.isEstimatedOdds ? (
                                    <span
                                      title="Deterministic GamPo simulated estimate (~96% RTP)"
                                      className="rounded border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300"
                                    >
                                      Est.
                                    </span>
                                  ) : (
                                    <span
                                      title={`Live bookmaker prices via ${fixture.bookmakerTitle}`}
                                      className="inline-flex items-center gap-1 rounded border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-300"
                                    >
                                      <CheckCircle2 className="h-2.5 w-2.5" />
                                      {fixture.bookmakerTitle}
                                    </span>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    playSound('click')
                                    triggerHaptic('tap')
                                    setMatchCenterId(fixture.id)
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[#0d1117] px-2 py-0.5 text-[10px] font-extrabold text-[var(--text-secondary)] transition hover:border-[#00e701]/60 hover:text-[#00e701]"
                                >
                                  <Sparkles className="h-3 w-3 text-[#00e701]" />
                                  Match Center · SGP
                                </button>
                              </div>

                              {/* Matchup + 3-Market Odds Grid */}
                              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1.45fr)] md:items-center">
                                {/* Teams & Scores */}
                                <button
                                  type="button"
                                  onClick={() => {
                                    playSound('click')
                                    setMatchCenterId(fixture.id)
                                  }}
                                  className="flex min-w-0 flex-col gap-1.5 text-left"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <TeamAvatar name={fixture.homeTeam} logo={fixture.homeLogo} />
                                      <span className="truncate text-sm font-extrabold text-white">
                                        {fixture.homeTeam}
                                      </span>
                                    </div>
                                    {fixture.status === 'live' && (
                                      <span className="shrink-0 rounded bg-[#0d1117] px-2 py-0.5 font-mono text-sm font-black tabular-nums text-[#00e701]">
                                        {sim.homeScore}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <TeamAvatar name={fixture.awayTeam} logo={fixture.awayLogo} />
                                      <span className="truncate text-sm font-extrabold text-[var(--text-secondary)]">
                                        {fixture.awayTeam}
                                      </span>
                                    </div>
                                    {fixture.status === 'live' && (
                                      <span className="shrink-0 rounded bg-[#0d1117] px-2 py-0.5 font-mono text-sm font-black tabular-nums text-white">
                                        {sim.awayScore}
                                      </span>
                                    )}
                                  </div>
                                </button>

                                {/* Odds Pills: Moneyline/1X2 + Spread + O/U */}
                                <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
                                  {/* Moneyline / 1X2 */}
                                  <div className="min-w-0">
                                    <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                      {fixture.markets.moneyline[0]?.marketTitle || 'Winner'}
                                    </div>
                                    <div
                                      className={`grid gap-1 ${isThreeWay ? 'grid-cols-3' : 'grid-cols-2'}`}
                                    >
                                      {fixture.markets.moneyline.map((sel) => {
                                        const q = sim.quotes[sel.id]
                                        return (
                                          <OddsPill
                                            key={sel.id}
                                            selection={sel}
                                            liveOdds={q?.odds ?? sel.odds}
                                            drift={q?.drift ?? 'flat'}
                                            selected={selectedSelectionIds.has(sel.id)}
                                            onSelect={() => handleToggleSelection(fixture, sel)}
                                          />
                                        )
                                      })}
                                    </div>
                                  </div>

                                  {/* Spread & O/U pair cleanly side-by-side on mobile & desktop */}
                                  <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                                    {/* Spread / Handicap */}
                                    <div className="min-w-0">
                                      <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        {fixture.markets.spread[0]?.marketTitle || 'Spread'}
                                      </div>
                                      <div className="grid grid-cols-2 gap-1">
                                        {fixture.markets.spread.map((sel) => {
                                          const q = sim.quotes[sel.id]
                                          return (
                                            <OddsPill
                                              key={sel.id}
                                              selection={sel}
                                              liveOdds={q?.odds ?? sel.odds}
                                              drift={q?.drift ?? 'flat'}
                                              selected={selectedSelectionIds.has(sel.id)}
                                              onSelect={() => handleToggleSelection(fixture, sel)}
                                            />
                                          )
                                        })}
                                      </div>
                                    </div>

                                    {/* Over / Under */}
                                    <div className="min-w-0">
                                      <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        {fixture.markets.total[0]?.marketTitle || 'O/U Totals'}
                                      </div>
                                      <div className="grid grid-cols-2 gap-1">
                                        {fixture.markets.total.map((sel) => {
                                          const q = sim.quotes[sel.id]
                                          return (
                                            <OddsPill
                                              key={sel.id}
                                              selection={sel}
                                              liveOdds={q?.odds ?? sel.odds}
                                              drift={q?.drift ?? 'flat'}
                                              selected={selectedSelectionIds.has(sel.id)}
                                              onSelect={() => handleToggleSelection(fixture, sel)}
                                            />
                                          )
                                        })}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </article>
                          )
                        })}
                      </div>
                    )}
                  </section>
                )
              })}

              {/* Load More Matches Pagination */}
              {filteredFixtures.length > visibleLimit && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setVisibleLimit((n) => n + 40)
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[#151b23] px-4 py-2.5 text-xs font-extrabold text-white transition hover:border-[#00e701]/60 hover:text-[#00e701]"
                  >
                    Show More ({filteredFixtures.length - visibleLimit} remaining)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click')
                      setVisibleLimit(filteredFixtures.length)
                    }}
                    className="rounded-xl border border-[var(--border)] bg-[#0d1117] px-3.5 py-2.5 text-xs font-bold text-[var(--text-secondary)] transition hover:text-white"
                  >
                    Show All {filteredFixtures.length}
                  </button>
                </div>
              )}
            </>
          )}
        </main>

        {/* RIGHT: STICKY DESKTOP BET SLIP (lg+) */}
        <aside
          ref={slipPanelRef}
          aria-label="Ticket Slip"
          className="hidden overflow-hidden rounded-2xl border border-[var(--border)] bg-[#151b23] shadow-xl lg:sticky lg:top-[76px] lg:block"
        >
          {renderBetSlipContent()}
        </aside>
      </div>

      {/* 4. MOBILE & TABLET FLOATING BOTTOM BET SLIP BAR (< lg) */}
      <div className="fixed inset-x-3 bottom-[68px] z-30 md:bottom-3 lg:hidden">
        <button
          type="button"
          onClick={() => {
            playSound('click')
            triggerHaptic('tap')
            setMobileDrawerOpen(true)
          }}
          className="flex w-full items-center justify-between gap-2 rounded-2xl border border-[#00e701]/50 bg-[#10161e]/95 px-4 py-3 text-left shadow-[0_10px_30px_rgba(0,0,0,0.65)] backdrop-blur-xl"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#00e701] font-mono text-xs font-black text-[#041d08]">
              {picks.length > 0 ? picks.length : openTickets.length}
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-black text-white">
                {picks.length > 0
                  ? `Ticket Slip (${picks.length}) · ${formatMultiplier(activeQuote.effectiveOdds)}`
                  : openTickets.length > 0
                    ? `My Open Tickets (${openTickets.length})`
                    : 'Ticket Slip (0) · Tap odds to build'}
              </div>
              <div className="truncate text-[10px] font-semibold text-[var(--text-muted)]">
                {picks.length > 0
                  ? `Payout ${formatCompactGc(activeQuote.potentialPayout)}`
                  : `Balance ${formatCompactGc(balance)}`}
              </div>
            </div>
          </div>

          <span className="shrink-0 rounded-lg bg-[#00e701]/15 px-2.5 py-1.5 text-[11px] font-black text-[#00e701]">
            Open Slip
          </span>
        </button>
      </div>

      {/* 5. MOBILE & TABLET BET SLIP DRAWER (< lg) */}
      <AnimatePresence>
        {mobileDrawerOpen && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Ticket Slip Drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm lg:hidden"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[86dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border-t border-[var(--border)] bg-[#151b23] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] bg-[#10161e] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-[#00e701]" />
                  <h2 className="text-sm font-black text-white">Ticket Slip</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  aria-label="Close Ticket Slip"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[#1c2430] text-[var(--text-secondary)] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto pb-4">{renderBetSlipContent()}</div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 6. MATCH CENTER & SGP BET BUILDER DRAWER */}
      <AnimatePresence>
        {matchCenterFixture && (
          <MatchCenterDrawer
            fixture={matchCenterFixture}
            sim={liveSims[matchCenterFixture.id] ?? createInitialLiveSim(matchCenterFixture)}
            selectedIds={selectedSelectionIds}
            openFixtureTickets={openTickets.filter((t) =>
              t.legs.some((l) => l.fixtureId === matchCenterFixture.id),
            )}
            onClose={() => setMatchCenterId(null)}
            onToggleSelection={handleToggleSelection}
            onAddSgp={handleAddSgp}
            onSettleFixtureTickets={handleSettleOpenForFixture}
            onCashoutFixtureTickets={handleCashoutOpenForFixture}
            onPartialCashoutFixtureTickets={handlePartialCashoutOpenForFixture}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
