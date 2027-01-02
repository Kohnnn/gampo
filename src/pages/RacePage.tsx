import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Award,
  CheckCircle2,
  Crown,
  Dices,
  Flag,
  Flame,
  Gift,
  Layers3,
  Medal,
  Minus,
  Package,
  RotateCcw,
  Sparkles,
  Target,
  Timer,
  Trophy,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { playSound } from '../core/audio'
import { GAME_CATALOG, catalogBySlug } from '../core/catalog'
import { formatCredits, formatMultiplier, round2 } from '../core/format'
import { triggerHaptic } from '../core/haptics'
import {
  formatCompactGc,
  getUtcDayKey,
  progressionStore,
  useProgressionStore,
} from '../core/progressionStore'
import {
  RACE_DURATION_MS,
  SPRINT_PODIUM_REWARDS,
  getLeaderboard as getSprintLeaderboard,
  useSprintRaceStore,
} from '../core/sprintRaceStore'
import type { GameSlug, LedgerEntry } from '../core/types'
import { useWalletStore, walletStore } from '../core/walletStore'

type RaceWindowMode = 'turbo' | 'hourly' | 'daily'

type LiveCupBracketId =
  | 'slots-championship'
  | 'originals-sprint'
  | 'tables-cup'
  | 'cs2-wars'

interface LiveCupBracketDef {
  id: LiveCupBracketId
  title: string
  shortTitle: string
  badge: string
  subtitle: string
  prizePoolGc: number
  accent: string
  icon: LucideIcon
  playRoute: string
  playLabel: string
  top10BonusGc: number
  top10Xp: number
  top3BonusGc: number
  top3Xp: number
  rivals: readonly string[]
}

interface LiveCupStandingRow {
  id: string
  rank: number
  name: string
  roundsCount: number
  wageredGc: number
  peakMultiplier: number
  score: number
  rankDelta: number
  prizeShareGc: number
  isYou: boolean
}

const SLOTS_CUP_SLUGS: ReadonlySet<string> = new Set([
  'cyber-kitsune',
  'valkyrie-frost',
  'zeus-vs-hades',
  'dragons-fortune',
  'celestial-princess',
  'moonlight-trinity',
  'bonus-battles',
  'slots',
  'tomeoflife',
  'vault-rush',
  'river-catcher',
  'dust-rail',
  'storm-banner',
  'bassline-bonus',
  'scarab-spin',
  'bars',
  'blue-samurai',
  'wanted-revelation',
  'gates-ascent',
  'bass-bayou',
  'mummy-cascade',
  'phoenix-megaways',
  'mansion-megaways',
  'ghostblade-strike',
  'iron-fist',
  'coop-cluck',
  'miko-spirit',
  'forge-anvil',
  'gummy-drops',
])

const TABLES_CUP_SLUGS: ReadonlySet<string> = new Set([
  'blackjack',
  'baccarat',
  'bac-bo',
  'craps-live',
  'poker',
  'videopoker',
  'roulette',
  'lightning-roulette',
  'dragon-tiger',
  'sicbo',
  'war',
])

const CS2_WARS_SLUGS: ReadonlySet<string> = new Set([
  'cases',
  'upgrader',
  'skin-roulette',
  'roll',
  'packs',
  'clucknboom',
  'diceduels',
])

const LIVE_CUP_BRACKETS: readonly LiveCupBracketDef[] = [
  {
    id: 'slots-championship',
    title: 'Slots Championship',
    shortTitle: 'Slots Cup',
    badge: 'ALL 25+ SLOTS',
    subtitle:
      'Tracks wagered volume & peak multipliers across all 25+ slot cabinets — Cyber Kitsune, Valkyrie Frost, Zeus vs Hades, Anime Flagships & more.',
    prizePoolGc: 250_000,
    accent: '#f5c451',
    icon: Layers3,
    playRoute: '/slots-lobby',
    playLabel: 'Spin Slots',
    top10BonusGc: 2_500,
    top10Xp: 150,
    top3BonusGc: 10_000,
    top3Xp: 500,
    rivals: [
      'Aurelia',
      'KitsuneX',
      'Valhalla',
      'MidasSpin',
      'Solaris',
      'Riku',
      'Nyxia',
      'Kronos',
      'Vesper',
      'Kairo',
      'Lyra',
    ],
  },
  {
    id: 'originals-sprint',
    title: 'Originals Speed Sprint',
    shortTitle: 'Originals Sprint',
    badge: 'ORIGINALS & ARCADE',
    subtitle:
      'High-cadence sprint tracking every Originals & Arcade round — Crash, Mines, Plinko, Sky Blimp, Pulse Markets, Limbo & Aviator JetX.',
    prizePoolGc: 150_000,
    accent: '#00e701',
    icon: Zap,
    playRoute: '/originals',
    playLabel: 'Play Originals',
    top10BonusGc: 1_500,
    top10Xp: 120,
    top3BonusGc: 6_500,
    top3Xp: 400,
    rivals: [
      'AeroJet',
      'Pulse99',
      'Veloce',
      'Cipher',
      'ApexRun',
      'Stratos',
      'NovaBit',
      'Flux',
      'Zephyr',
      'Cobalt',
      'Echo',
    ],
  },
  {
    id: 'tables-cup',
    title: 'High-Roller Tables Cup',
    shortTitle: 'Tables Cup',
    badge: 'VIP FLOOR TABLES',
    subtitle:
      'Salon tournament tracking Blackjack, Baccarat, Bac Bo, Craps Live, Poker, Lightning Roulette & Dragon Tiger table volume and peak hits.',
    prizePoolGc: 200_000,
    accent: '#38bdf8',
    icon: Dices,
    playRoute: '/live',
    playLabel: 'Join Live Tables',
    top10BonusGc: 2_000,
    top10Xp: 140,
    top3BonusGc: 8_500,
    top3Xp: 450,
    rivals: [
      'MonteCarlo',
      'Sovereign',
      'Vance',
      'Renzo',
      'Duchess',
      'CroupierX',
      'Sable',
      'Orion',
      'Velvet',
      'Aegis',
      'Juno',
    ],
  },
  {
    id: 'cs2-wars',
    title: 'CS2 Unboxing Wars',
    shortTitle: 'CS2 Wars',
    badge: 'CASES · UPGRADER · SKIN ROULETTE',
    subtitle:
      'Armory clash tracking Cases, Skin Upgrader, Skin Roulette, CS2 Roll & Packs — surge up the ladder with golden unboxing multipliers.',
    prizePoolGc: 180_000,
    accent: '#c084fc',
    icon: Package,
    playRoute: '/cases',
    playLabel: 'Open CS2 Arena',
    top10BonusGc: 1_800,
    top10Xp: 130,
    top3BonusGc: 7_500,
    top3Xp: 425,
    rivals: [
      'DragonLore',
      'FadeKnife',
      'S1mpleX',
      'Doppler',
      'CrimsonWeb',
      'Asiimov',
      'Howl',
      'Karambit',
      'CobaltCS',
      'MikoCS',
      'Rune',
    ],
  },
] as const

const CUP_PODIUM_SHARES = [0.35, 0.2, 0.12, 0.08, 0.06, 0.05, 0.04, 0.035, 0.035, 0.03] as const

function matchesCupBracket(bracketId: LiveCupBracketId, slug: string): boolean {
  const meta = catalogBySlug[slug]
  if (bracketId === 'slots-championship') {
    return meta?.category === 'slots' || SLOTS_CUP_SLUGS.has(slug)
  }
  if (bracketId === 'tables-cup') {
    return meta?.category === 'tables' || TABLES_CUP_SLUGS.has(slug)
  }
  if (bracketId === 'cs2-wars') {
    return CS2_WARS_SLUGS.has(slug)
  }
  // originals-sprint: all Originals & Arcade rounds
  return meta?.category === 'originals' || meta?.category === 'arcade' || (!SLOTS_CUP_SLUGS.has(slug) && !TABLES_CUP_SLUGS.has(slug))
}

interface RaceCompetitor {
  id: string
  name: string
  wageredGc: number
  peakMultiplier: number
  score: number
  favGameTitle: string
  favGameRoute: string
  streak: number
  isYou: boolean
}

interface ParsedRaceRound {
  id: string
  game: GameSlug
  gameTitle: string
  route: string
  stakeGc: number
  returnGc: number
  multiplier: number
  createdAt: number
}

interface TargetBountyDef {
  id: 'spark-10x' | 'surge-25x' | 'century-100x' | 'apex-250x'
  title: string
  tierLabel: string
  targetMult: number
  accent: string
  vipXp: number
  rewardsGc: Record<RaceWindowMode, number>
  playRoute: string
  playLabel: string
}

const COMPETITOR_NAMES = [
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
  'Echo',
  'Rune',
  'Aegis',
] as const

const RACE_PRIZES_GC: readonly number[] = [
  15_000, // #1
  10_000, // #2
  6_000, // #3
  3_500, // #4
  2_500, // #5
  2_000, // #6
  1_600, // #7
  1_300, // #8
  1_100, // #9
  1_000, // #10
  800, // #11
  750, // #12
  700, // #13
  650, // #14
  600, // #15
  550, // #16
  500, // #17
  500, // #18
  475, // #19
  475, // #20
]

const TURBO_PRIZES_GC: readonly number[] = [
  5_000, // #1
  3_000, // #2
  1_800, // #3
  1_200, // #4
  1_000, // #5
  850, // #6
  750, // #7
  650, // #8
  600, // #9
  550, // #10
  500, // #11
  475, // #12
  450, // #13
  425, // #14
  400, // #15
  375, // #16
  350, // #17
  325, // #18
  300, // #19
  300, // #20
]

const HOURLY_PRIZES_GC: readonly number[] = [
  30_000, // #1
  18_000, // #2
  11_000, // #3
  7_500, // #4
  5_500, // #5
  4_200, // #6
  3_400, // #7
  2_800, // #8
  2_400, // #9
  2_100, // #10
  1_800, // #11
  1_600, // #12
  1_450, // #13
  1_300, // #14
  1_200, // #15
  1_100, // #16
  1_000, // #17
  950, // #18
  900, // #19
  800, // #20
]

const TOTAL_RACE_POOL_GC = RACE_PRIZES_GC.reduce((sum, p) => sum + p, 0)
const TOTAL_TURBO_POOL_GC = TURBO_PRIZES_GC.reduce((sum, p) => sum + p, 0)
const TOTAL_HOURLY_POOL_GC = HOURLY_PRIZES_GC.reduce((sum, p) => sum + p, 0)

const RACE_MODE_CONFIG: Record<
  RaceWindowMode,
  {
    id: RaceWindowMode
    title: string
    shortTitle: string
    badge: string
    subtitle: string
    accent: string
    prizes: readonly number[]
    totalPoolGc: number
    volumeScoreWeight: number
    isMultiplierMode: boolean
  }
> = {
  turbo: {
    id: 'turbo',
    title: '10-Min Turbo Sprint',
    shortTitle: '10-Min Turbo',
    badge: 'LIVE MULTIPLIER SPRINT',
    subtitle:
      'Fast 10-minute clock-aligned multiplier arena. Your peak hit multiplier + sprint volume determine live podium rank.',
    accent: '#00e701',
    prizes: TURBO_PRIZES_GC,
    totalPoolGc: TOTAL_TURBO_POOL_GC,
    volumeScoreWeight: 5,
    isMultiplierMode: true,
  },
  hourly: {
    id: 'hourly',
    title: 'Hourly High-Roller Race',
    shortTitle: 'Hourly High-Roller',
    badge: 'HIGH-ROLLER ARENA',
    subtitle:
      '60-minute clock-aligned tournament with heavyweight multiplier ladders, deeper volume scoring, and boosted virtual GC prize tiers.',
    accent: '#c084fc',
    prizes: HOURLY_PRIZES_GC,
    totalPoolGc: TOTAL_HOURLY_POOL_GC,
    volumeScoreWeight: 8,
    isMultiplierMode: true,
  },
  daily: {
    id: 'daily',
    title: '24h Daily Wager Race',
    shortTitle: '24h Daily Race',
    badge: '24H DAILY WAGER RACE',
    subtitle:
      'Every Virtual GC wager moves you up the live Top-20 standings. Outpace 19 rival players before the daily UTC reset clock hits zero!',
    accent: '#f5c451',
    prizes: RACE_PRIZES_GC,
    totalPoolGc: TOTAL_RACE_POOL_GC,
    volumeScoreWeight: 1,
    isMultiplierMode: false,
  },
}

const TARGET_BOUNTIES: readonly TargetBountyDef[] = [
  {
    id: 'spark-10x',
    title: '10× Spark',
    tierLabel: 'SPARK TIER',
    targetMult: 10,
    accent: '#38bdf8',
    vipXp: 50,
    rewardsGc: { turbo: 500, hourly: 1_500, daily: 750 },
    playRoute: '/crash',
    playLabel: 'Hunt on Crash',
  },
  {
    id: 'surge-25x',
    title: '25× Surge',
    tierLabel: 'SURGE TIER',
    targetMult: 25,
    accent: '#00e701',
    vipXp: 120,
    rewardsGc: { turbo: 1_500, hourly: 4_000, daily: 2_000 },
    playRoute: '/mines',
    playLabel: 'Hunt on Mines',
  },
  {
    id: 'century-100x',
    title: '100× Century',
    tierLabel: 'CENTURY TIER',
    targetMult: 100,
    accent: '#c084fc',
    vipXp: 300,
    rewardsGc: { turbo: 6_000, hourly: 15_000, daily: 8_000 },
    playRoute: '/limbo',
    playLabel: 'Hunt on Limbo',
  },
  {
    id: 'apex-250x',
    title: '250× Apex',
    tierLabel: 'APEX TIER',
    targetMult: 250,
    accent: '#f5c451',
    vipXp: 650,
    rewardsGc: { turbo: 15_000, hourly: 35_000, daily: 20_000 },
    playRoute: '/slots',
    playLabel: 'Hunt on Slots',
  },
] as const

const TEN_MIN_MS = 10 * 60 * 1000
const ONE_HOUR_MS = 60 * 60 * 1000

function deterministicHashStr(input: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

function getMsUntilNextUtcMidnight(nowMs: number): number {
  const now = new Date(nowMs)
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
    0,
  )
  return Math.max(0, nextMidnight - nowMs)
}

function getUtcDayStartMs(nowMs: number): number {
  const now = new Date(nowMs)
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
}

function formatHms(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatUtcClockHm(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

function getRaceWindowInfo(mode: RaceWindowMode, nowMs: number) {
  if (mode === 'turbo') {
    const windowIdx = Math.floor(nowMs / TEN_MIN_MS)
    const windowStartMs = windowIdx * TEN_MIN_MS
    const windowEndMs = windowStartMs + TEN_MIN_MS
    const remainingMs = Math.max(0, windowEndMs - nowMs)
    const elapsedRatio = Math.min(1, Math.max(0, (nowMs - windowStartMs) / TEN_MIN_MS))
    const sprintSlot = (windowIdx % 144) + 1
    return {
      windowKey: `turbo-${windowIdx}`,
      windowStartMs,
      windowEndMs,
      remainingMs,
      elapsedRatio,
      countdownText: formatMmSs(remainingMs),
      cycleMeta: `Sprint #${sprintSlot} · ${formatUtcClockHm(windowStartMs)}–${formatUtcClockHm(windowEndMs)} UTC`,
    }
  }

  if (mode === 'hourly') {
    const windowIdx = Math.floor(nowMs / ONE_HOUR_MS)
    const windowStartMs = windowIdx * ONE_HOUR_MS
    const windowEndMs = windowStartMs + ONE_HOUR_MS
    const remainingMs = Math.max(0, windowEndMs - nowMs)
    const elapsedRatio = Math.min(1, Math.max(0, (nowMs - windowStartMs) / ONE_HOUR_MS))
    return {
      windowKey: `hourly-${windowIdx}`,
      windowStartMs,
      windowEndMs,
      remainingMs,
      elapsedRatio,
      countdownText: formatHms(remainingMs),
      cycleMeta: `UTC Hour · ${formatUtcClockHm(windowStartMs)}–${formatUtcClockHm(windowEndMs)} UTC`,
    }
  }

  const dayKey = getUtcDayKey(nowMs)
  const windowStartMs = getUtcDayStartMs(nowMs)
  const windowEndMs = windowStartMs + 24 * ONE_HOUR_MS
  const remainingMs = getMsUntilNextUtcMidnight(nowMs)
  const elapsedRatio = Math.min(1, Math.max(0, (nowMs - windowStartMs) / (24 * ONE_HOUR_MS)))
  return {
    windowKey: `daily-${dayKey}`,
    windowStartMs,
    windowEndMs,
    remainingMs,
    elapsedRatio,
    countdownText: formatHms(remainingMs),
    cycleMeta: `UTC Daily Cycle · ${dayKey}`,
  }
}

function parseRoundsForRace(history: readonly LedgerEntry[]): ParsedRaceRound[] {
  const rounds: ParsedRaceRound[] = []
  let pending: { id: string; game: GameSlug; stakeGc: number; createdAt: number } | null = null

  const flushPending = () => {
    if (!pending) return
    const meta = catalogBySlug[pending.game]
    rounds.push({
      id: pending.id,
      game: pending.game,
      gameTitle: meta?.title ?? pending.game,
      route: meta?.route ?? `/${pending.game}`,
      stakeGc: pending.stakeGc,
      returnGc: 0,
      multiplier: 0,
      createdAt: pending.createdAt,
    })
    pending = null
  }

  for (const entry of history) {
    if (entry.kind === 'stake') {
      flushPending()
      pending = {
        id: entry.id,
        game: (entry.game ?? 'slots') as GameSlug,
        stakeGc: round2(Math.abs(entry.amount)),
        createdAt: entry.createdAt,
      }
    } else if (entry.kind === 'return') {
      const slug = (entry.game ?? pending?.game ?? 'slots') as GameSlug
      const stakeGc = pending?.stakeGc ?? 0
      const returnGc = round2(Math.max(0, entry.amount))
      const metaMult = Number(entry.meta?.multiplier)
      const multiplier =
        Number.isFinite(metaMult) && metaMult > 0
          ? round2(metaMult)
          : stakeGc > 0
            ? round2(returnGc / stakeGc)
            : 0
      const meta = catalogBySlug[slug]
      rounds.push({
        id: entry.id,
        game: slug,
        gameTitle: meta?.title ?? slug,
        route: meta?.route ?? `/${slug}`,
        stakeGc,
        returnGc,
        multiplier,
        createdAt: entry.createdAt,
      })
      pending = null
    }
  }
  flushPending()
  return rounds
}

function computeArenaScore(peakMultiplier: number, wageredGc: number, volumeWeight: number): number {
  const safeMult = Number.isFinite(peakMultiplier) && peakMultiplier > 0 ? peakMultiplier : 0
  const safeVol = Number.isFinite(wageredGc) && wageredGc > 0 ? wageredGc : 0
  return round2(safeMult * 100 + Math.sqrt(safeVol) * volumeWeight)
}

export default function RacePage() {
  const totalWagered = useWalletStore((s) => s.totalWagered)
  const history = useWalletStore((s) => s.history)
  const claimedMilestones = useWalletStore((s) => s.claimedMilestones)
  const unlockedRelics = useProgressionStore((s) => s.unlockedRelics)

  const [mode, setMode] = useState<RaceWindowMode>('turbo')
  const [activeCupId, setActiveCupId] = useState<LiveCupBracketId>('slots-championship')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [lastClaimBanner, setLastClaimBanner] = useState<string | null>(null)
  const [sprintClaimNotice, setSprintClaimNotice] = useState<string | null>(null)
  const [cupClaimNotice, setCupClaimNotice] = useState<string | null>(null)

  const sprintRaceId = useSprintRaceStore((s) => s.raceId)
  const sprintStartedAt = useSprintRaceStore((s) => s.startedAt)
  const sprintEndsAt = useSprintRaceStore((s) => s.endsAt)
  const sprintPlayerScore = useSprintRaceStore((s) => s.playerScore)
  const sprintPlayerWagered = useSprintRaceStore((s) => s.playerWagered)
  const sprintPlayerWins = useSprintRaceStore((s) => s.playerWins)
  const sprintFinishedPodium = useSprintRaceStore((s) => s.recentFinishedPodium)
  const claimSprintPodium = useSprintRaceStore((s) => s.claimPodiumReward)
  const startNextSprintRace = useSprintRaceStore((s) => s.startNextRace)

  const sprintLeaderboard = useMemo(
    () =>
      getSprintLeaderboard(
        {
          raceId: sprintRaceId,
          startedAt: sprintStartedAt,
          endsAt: sprintEndsAt,
          playerScore: sprintPlayerScore,
        },
        nowMs,
      ),
    [sprintRaceId, sprintStartedAt, sprintEndsAt, sprintPlayerScore, nowMs],
  )

  const sprintPlayerRow = sprintLeaderboard.find((entry) => entry.isPlayer)
  const sprintRemainingMs = Math.max(0, sprintEndsAt - nowMs)
  const sprintEnded = sprintRemainingMs <= 0
  const sprintElapsedPct = Math.min(
    100,
    Math.max(2, Math.round(((nowMs - sprintStartedAt) / Math.max(1, RACE_DURATION_MS)) * 100)),
  )
  const hasClaimableSprintPodium = Boolean(sprintFinishedPodium && !sprintFinishedPodium.claimed)

  const handleClaimSprintPodium = () => {
    const res = claimSprintPodium()
    if (!res.ok) {
      playSound('click')
      return
    }
    playSound('bigwin')
    triggerHaptic('bigWin')
    setSprintClaimNotice(
      `Sprint Race #${res.rank} Podium Claimed! +${formatCredits(res.prizeGc)} & +${res.xp} VIP XP credited.`,
    )
  }

  const handleStartNewSprintRace = () => {
    playSound('click')
    triggerHaptic('tap')
    startNextSprintRace(Date.now())
    setSprintClaimNotice(null)
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const modeCfg = RACE_MODE_CONFIG[mode]
  const windowInfo = useMemo(() => getRaceWindowInfo(mode, nowMs), [mode, nowMs])
  const dayKey = getUtcDayKey(nowMs)

  // Compact live countdown previews for the mode switcher buttons
  const turboPreviewCountdown = useMemo(
    () => getRaceWindowInfo('turbo', nowMs).countdownText,
    [nowMs],
  )
  const hourlyPreviewCountdown = useMemo(
    () => getRaceWindowInfo('hourly', nowMs).countdownText,
    [nowMs],
  )
  const dailyPreviewCountdown = useMemo(
    () => getRaceWindowInfo('daily', nowMs).countdownText,
    [nowMs],
  )

  const allRounds = useMemo(() => parseRoundsForRace(history), [history])

  const utcDayStartMs = useMemo(() => getUtcDayStartMs(nowMs), [nowMs])
  const dailyElapsedRatio = useMemo(
    () => Math.min(1, Math.max(0.05, (nowMs - utcDayStartMs) / (24 * ONE_HOUR_MS))),
    [nowMs, utcDayStartMs],
  )
  const cupTickBucket = Math.floor(nowMs / 30_000)

  const liveCupStandingsByBracket = useMemo(() => {
    const scoreLadder = [18_500, 14_200, 10_800, 7_900, 5_600, 3_900, 2_600, 1_650, 950, 480, 180]
    const multLadder = [245, 168, 118, 84, 58, 42, 29, 21, 14.5, 9.2, 4.8]
    const paceCurve = 0.52 + 0.48 * Math.sqrt(dailyElapsedRatio)

    const result: Record<
      LiveCupBracketId,
      {
        standings: LiveCupStandingRow[]
        playerRow: LiveCupStandingRow
        nextAbove: LiveCupStandingRow | null
        top10ThresholdScore: number
        top3ThresholdScore: number
      }
    > = {} as Record<
      LiveCupBracketId,
      {
        standings: LiveCupStandingRow[]
        playerRow: LiveCupStandingRow
        nextAbove: LiveCupStandingRow | null
        top10ThresholdScore: number
        top3ThresholdScore: number
      }
    >

    for (const bracket of LIVE_CUP_BRACKETS) {
      let roundsCount = 0
      let wageredGc = 0
      let peakMultiplier = 0

      for (const round of allRounds) {
        if (round.createdAt < utcDayStartMs) continue
        if (!matchesCupBracket(bracket.id, String(round.game))) continue
        roundsCount += 1
        wageredGc = round2(wageredGc + round.stakeGc)
        if (round.multiplier > peakMultiplier) {
          peakMultiplier = round.multiplier
        }
      }

      const playerScore = round2(wageredGc + peakMultiplier * 85 + roundsCount * 20)

      const rivalRows: Omit<LiveCupStandingRow, 'rank' | 'prizeShareGc'>[] = bracket.rivals.map(
        (name, idx) => {
          const h = deterministicHashStr(`gampo-cup:${bracket.id}:${dayKey}:${name}:${idx}`)
          const jitter = ((h % 21) - 10) / 100
          const phase = ((h >>> 7) % 20) / 100
          const rivalPace = Math.min(1, Math.max(0.45, paceCurve * (0.9 + phase)))
          const score = round2(Math.max(120, scoreLadder[idx] * (1 + jitter) * rivalPace))
          const peakMult = round2(Math.max(1.5, multLadder[idx] * (1 + jitter * 0.8)))
          const rivalWagered = round2(Math.max(80, score * 0.72))
          const rivalRounds = Math.max(8, Math.round(rivalWagered / 24) + (h % 14))
          const tickHash = deterministicHashStr(
            `gampo-cup-delta:${bracket.id}:${name}:${cupTickBucket}`,
          )
          const deltaCycle = tickHash % 7
          const rankDelta = deltaCycle === 0 ? 2 : deltaCycle <= 2 ? 1 : deltaCycle === 6 ? -1 : 0

          return {
            id: `cup-${bracket.id}-${name.toLowerCase()}`,
            name,
            roundsCount: rivalRounds,
            wageredGc: rivalWagered,
            peakMultiplier: peakMult,
            score,
            rankDelta,
            isYou: false,
          }
        },
      )

      const sortedRaw = [
        ...rivalRows,
        {
          id: `cup-${bracket.id}-you`,
          name: 'You',
          roundsCount,
          wageredGc,
          peakMultiplier,
          score: playerScore,
          rankDelta: 0,
          isYou: true,
        },
      ].sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return b.peakMultiplier - a.peakMultiplier
      })

      const standings: LiveCupStandingRow[] = sortedRaw.map((row, index) => {
        const rank = index + 1
        const share = index < CUP_PODIUM_SHARES.length ? CUP_PODIUM_SHARES[index] : 0
        const prizeShareGc = Math.round(bracket.prizePoolGc * share)
        return {
          ...row,
          rank,
          rankDelta: row.isYou ? Math.max(0, 12 - rank) : row.rankDelta,
          prizeShareGc,
        }
      })

      const playerIdx = standings.findIndex((row) => row.isYou)
      const playerRow = standings[playerIdx] ?? standings[standings.length - 1]
      const nextAbove = playerIdx > 0 ? standings[playerIdx - 1] : null
      const top10ThresholdScore = standings[9]?.score ?? 0
      const top3ThresholdScore = standings[2]?.score ?? 0

      result[bracket.id] = {
        standings,
        playerRow,
        nextAbove,
        top10ThresholdScore,
        top3ThresholdScore,
      }
    }

    return result
  }, [allRounds, utcDayStartMs, dailyElapsedRatio, dayKey, cupTickBucket])

  const activeCupBracket =
    LIVE_CUP_BRACKETS.find((b) => b.id === activeCupId) ?? LIVE_CUP_BRACKETS[0]
  const activeCupData = liveCupStandingsByBracket[activeCupBracket.id]

  const handleClaimCupMilestone = (bracket: LiveCupBracketDef, tier: 'top10' | 'top3') => {
    const standing = liveCupStandingsByBracket[bracket.id]
    const requiredRank = tier === 'top3' ? 3 : 10
    if (!standing || standing.playerRow.rank > requiredRank) {
      playSound('click')
      return
    }
    const rewardGc = tier === 'top3' ? bracket.top3BonusGc : bracket.top10BonusGc
    const vipXp = tier === 'top3' ? bracket.top3Xp : bracket.top10Xp
    const claimKey = `live-cup:${bracket.id}:${dayKey}:${tier}`
    const label = `${bracket.title} ${tier === 'top3' ? 'Top 3 Podium' : 'Top 10 Breaker'} Bonus`

    const claimed = walletStore.getState().claimMilestone(claimKey, rewardGc, label)
    if (!claimed) {
      playSound('click')
      return
    }

    progressionStore.setState((state) => ({
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + rewardGc),
      bonusVipXp: state.bonusVipXp + vipXp,
    }))
    playSound('bigwin')
    triggerHaptic('bigWin')
    setCupClaimNotice(
      `${label} claimed! +${formatCredits(rewardGc)} & +${vipXp} VIP XP credited.`,
    )
  }

  const allTimePeakMultiplier = useMemo(
    () => allRounds.reduce((max, r) => Math.max(max, r.multiplier), 0),
    [allRounds],
  )

  // Extract player's actual performance strictly within the active window
  const playerWindowStats = useMemo(() => {
    let roundsCount = 0
    let wageredGc = 0
    let peakMultiplier = 0
    let bestGameTitle = 'Active Floor'
    let bestGameRoute = '/slots'
    let winsCount = 0
    let hits10x = 0
    let hits25x = 0
    let hits100x = 0
    let hits250x = 0

    for (const r of allRounds) {
      if (r.createdAt < windowInfo.windowStartMs || r.createdAt >= windowInfo.windowEndMs) {
        continue
      }
      roundsCount += 1
      wageredGc = round2(wageredGc + r.stakeGc)
      if (r.returnGc > r.stakeGc && r.returnGc > 0) winsCount += 1
      if (r.multiplier >= 10) hits10x += 1
      if (r.multiplier >= 25) hits25x += 1
      if (r.multiplier >= 100) hits100x += 1
      if (r.multiplier >= 250) hits250x += 1

      if (r.multiplier > peakMultiplier) {
        peakMultiplier = r.multiplier
        bestGameTitle = r.gameTitle
        bestGameRoute = r.route
      } else if (peakMultiplier === 0 && roundsCount === 1) {
        bestGameTitle = r.gameTitle
        bestGameRoute = r.route
      }
    }

    const score = modeCfg.isMultiplierMode
      ? computeArenaScore(peakMultiplier, wageredGc, modeCfg.volumeScoreWeight)
      : round2(Math.max(0, totalWagered))

    return {
      roundsCount,
      wageredGc,
      peakMultiplier,
      bestGameTitle,
      bestGameRoute,
      winsCount,
      score,
      hitsByBounty: {
        'spark-10x': hits10x,
        'surge-25x': hits25x,
        'century-100x': hits100x,
        'apex-250x': hits250x,
      } as Record<TargetBountyDef['id'], number>,
    }
  }, [
    allRounds,
    windowInfo.windowStartMs,
    windowInfo.windowEndMs,
    modeCfg.isMultiplierMode,
    modeCfg.volumeScoreWeight,
    totalWagered,
  ])

  const leaderboard = useMemo(() => {
    if (mode === 'daily') {
      // Preserve exact original 24h Daily Wager Race standings & deterministic ladder
      const baseLadder = [
        24_500, 19_200, 15_400, 12_100, 9_800, 8_200, 6_900, 5_750, 4_800, 3_950,
        3_200, 2_650, 2_100, 1_650, 1_250, 920, 680, 450, 240,
      ]

      const bots: RaceCompetitor[] = COMPETITOR_NAMES.map((name, idx) => {
        const h = deterministicHashStr(`gampo-race:${dayKey}:${name}:${idx}`)
        const jitterPct = ((h % 19) - 9) / 100 // -9% to +9% deterministic daily variation
        const wageredGc = round2(Math.max(100, baseLadder[idx] * (1 + jitterPct)))
        const favGame = GAME_CATALOG[h % GAME_CATALOG.length]
        const streak = (h % 9) + 1
        const peakMultiplier = round2(Math.max(1.8, (22 - idx) * 2.4 + ((h >>> 5) % 140) / 10))
        return {
          id: `bot-${name.toLowerCase()}`,
          name,
          wageredGc,
          peakMultiplier,
          score: wageredGc,
          favGameTitle: favGame.title,
          favGameRoute: favGame.route,
          streak,
          isYou: false,
        }
      })

      const playerRow: RaceCompetitor = {
        id: 'you',
        name: 'You',
        wageredGc: round2(Math.max(0, totalWagered)),
        peakMultiplier: playerWindowStats.peakMultiplier,
        score: round2(Math.max(0, totalWagered)),
        favGameTitle: playerWindowStats.bestGameTitle,
        favGameRoute: playerWindowStats.bestGameRoute,
        streak: Math.max(1, Math.min(12, Math.floor(totalWagered / 250) + 1)),
        isYou: true,
      }

      return [...bots, playerRow].sort((a, b) => b.wageredGc - a.wageredGc)
    }

    // Live Multiplier Arena modes: 10-Min Turbo Sprint & Hourly High-Roller Race
    const multLadder =
      mode === 'hourly'
        ? [185, 138, 102, 78, 61, 48, 39, 31, 25, 20, 16, 13, 10.5, 8.4, 6.8, 5.4, 4.2, 3.1, 2.2]
        : [92, 68, 51, 38, 30, 24, 19, 15.5, 12.5, 10, 8.2, 6.6, 5.3, 4.3, 3.5, 2.8, 2.3, 1.85, 1.45]

    const volLadder =
      mode === 'hourly'
        ? [
            58_000, 44_000, 35_000, 28_000, 22_000, 17_500, 14_000, 11_200, 9_000, 7_200,
            5_800, 4_600, 3_600, 2_800, 2_100, 1_550, 1_100, 750, 420,
          ]
        : [
            6_400, 5_100, 4_200, 3_400, 2_750, 2_250, 1_850, 1_500, 1_220, 980,
            800, 640, 510, 400, 310, 235, 175, 125, 80,
          ]

    // Deterministic progression curve across the active window (ZERO randomness!)
    const paceCurve = 0.42 + 0.58 * Math.sqrt(windowInfo.elapsedRatio)

    const bots: RaceCompetitor[] = COMPETITOR_NAMES.map((name, idx) => {
      const h = deterministicHashStr(`gampo-arena:${mode}:${windowInfo.windowKey}:${name}:${idx}`)
      const multJitter = ((h % 25) - 12) / 100 // -12% to +12%
      const volJitter = (((h >>> 6) % 21) - 10) / 100 // -10% to +10%
      // Stagger each rival's deterministic burst phase within the window
      const phaseOffset = ((h >>> 12) % 25) / 100
      const rivalPace = Math.min(1, Math.max(0.32, paceCurve * (0.88 + phaseOffset)))

      const peakMultiplier = round2(Math.max(1.2, multLadder[idx] * (1 + multJitter) * rivalPace))
      const wageredGc = round2(Math.max(40, volLadder[idx] * (1 + volJitter) * rivalPace))
      const score = computeArenaScore(peakMultiplier, wageredGc, modeCfg.volumeScoreWeight)
      const favGame = GAME_CATALOG[h % GAME_CATALOG.length]
      const streak = ((h >>> 3) % 9) + 1

      return {
        id: `bot-${mode}-${name.toLowerCase()}`,
        name,
        wageredGc,
        peakMultiplier,
        score,
        favGameTitle: favGame.title,
        favGameRoute: favGame.route,
        streak,
        isYou: false,
      }
    })

    const playerRow: RaceCompetitor = {
      id: 'you',
      name: 'You',
      wageredGc: playerWindowStats.wageredGc,
      peakMultiplier: playerWindowStats.peakMultiplier,
      score: playerWindowStats.score,
      favGameTitle: playerWindowStats.bestGameTitle,
      favGameRoute: playerWindowStats.bestGameRoute,
      streak: Math.max(1, Math.min(15, playerWindowStats.winsCount + 1)),
      isYou: true,
    }

    return [...bots, playerRow].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return b.peakMultiplier - a.peakMultiplier
    })
  }, [
    mode,
    dayKey,
    totalWagered,
    windowInfo.windowKey,
    windowInfo.elapsedRatio,
    modeCfg.volumeScoreWeight,
    playerWindowStats,
  ])

  const podium = leaderboard.slice(0, 3)
  const restRows = leaderboard.slice(3, 20)
  const yourRankIndex = leaderboard.findIndex((row) => row.isYou)
  const yourRank = yourRankIndex + 1
  const yourPrizeGc =
    yourRankIndex >= 0 && yourRankIndex < modeCfg.prizes.length
      ? modeCfg.prizes[yourRankIndex]
      : 0
  const nextAbove = yourRankIndex > 0 ? leaderboard[yourRankIndex - 1] : null
  const scoreToOvertake = nextAbove
    ? round2(Math.max(0, nextAbove.score - (mode === 'daily' ? totalWagered : playerWindowStats.score) + 1))
    : 0
  const neededMultToOvertake =
    nextAbove && modeCfg.isMultiplierMode
      ? round2(
          Math.max(
            1.1,
            (nextAbove.score - Math.sqrt(Math.max(0, playerWindowStats.wageredGc)) * modeCfg.volumeScoreWeight + 1) /
              100,
          ),
        )
      : 0
  const leaderMetric = Math.max(
    1,
    mode === 'daily' ? (leaderboard[0]?.wageredGc ?? 1) : (leaderboard[0]?.score ?? 1),
  )

  // Historical Tournament Trophy Vault aggregation from persisted walletStore.claimedMilestones
  const trophyVault = useMemo(() => {
    const counts: Record<TargetBountyDef['id'], number> = {
      'spark-10x': 0,
      'surge-25x': 0,
      'century-100x': 0,
      'apex-250x': 0,
    }
    let totalClaimed = 0
    for (const id of claimedMilestones) {
      if (!id.startsWith('race-bounty:')) continue
      totalClaimed += 1
      for (const def of TARGET_BOUNTIES) {
        if (id.endsWith(`:${def.id}`)) {
          counts[def.id] += 1
        }
      }
    }
    return { counts, totalClaimed }
  }, [claimedMilestones])

  const handleClaimBounty = (bounty: TargetBountyDef) => {
    const claimKey = `race-bounty:${mode}:${windowInfo.windowKey}:${bounty.id}`
    const rewardGc = bounty.rewardsGc[mode]
    const unlocked = playerWindowStats.peakMultiplier >= bounty.targetMult
    if (!unlocked) return

    const claimed = walletStore
      .getState()
      .claimMilestone(claimKey, rewardGc, `${bounty.title} Bounty (${modeCfg.shortTitle})`)

    if (!claimed) {
      playSound('click')
      return
    }

    progressionStore.setState((state) => ({
      totalRewardsClaimedGc: round2(state.totalRewardsClaimedGc + rewardGc),
      bonusVipXp: state.bonusVipXp + bounty.vipXp,
    }))
    playSound('win')
    setLastClaimBanner(
      `${bounty.title} Bounty claimed! +${formatCredits(rewardGc)} & +${bounty.vipXp} VIP XP credited.`,
    )
  }

  const podiumVisualOrder = [
    {
      rank: 2,
      entry: podium[1],
      ring: 'border-slate-300/60',
      glow: 'shadow-[0_0_28px_rgba(203,213,225,0.15)]',
      color: '#cbd5e1',
      badge: '#2 SILVER',
    },
    {
      rank: 1,
      entry: podium[0],
      ring: 'border-[#f5c451]/80',
      glow: 'shadow-[0_0_36px_rgba(245,196,81,0.28)]',
      color: '#f5c451',
      badge: '#1 GOLD',
    },
    {
      rank: 3,
      entry: podium[2],
      ring: 'border-amber-600/65',
      glow: 'shadow-[0_0_26px_rgba(217,119,6,0.18)]',
      color: '#d98a4e',
      badge: '#3 BRONZE',
    },
  ]

  const readyBountiesCount = TARGET_BOUNTIES.filter((b) => {
    const claimKey = `race-bounty:${mode}:${windowInfo.windowKey}:${b.id}`
    return (
      playerWindowStats.peakMultiplier >= b.targetMult &&
      !claimedMilestones.includes(claimKey)
    )
  }).length

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 overflow-x-clip px-3 py-5 text-[var(--text-primary)] sm:px-6 sm:py-6 lg:px-8">
      {/* 4-Bracket Multi-Category Live Casino Cups */}
      <section
        aria-label="4-Bracket Live Casino Cups"
        className="relative overflow-hidden rounded-3xl border border-[#f5c451]/40 bg-[radial-gradient(ellipse_at_top_right,rgba(245,196,81,0.16),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(0,231,1,0.1),transparent_52%),var(--bg-panel)] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.48)] sm:p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#f5c451]/50 bg-[#f5c451]/15 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-[#f5c451]">
              <Trophy className="h-3.5 w-3.5" />
              Live Casino Cups · 4 Brackets
            </div>
            <h1 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-3xl">
              780,000 GC Daily Multi-Bracket Cups
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[var(--text-secondary)] sm:text-sm">
              Compete simultaneously across 4 specialized floor cups powered by your live Virtual GC ledger. Break Top 10 or Top 3 in any bracket to claim instant milestone drops!
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="rounded-xl border border-white/10 bg-[var(--bg-canvas)]/90 px-3 py-2 text-right">
              <span className="block text-[9px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                Daily Reset
              </span>
              <span className="font-mono text-sm font-black text-[#f5c451] tabular-nums">
                {dailyPreviewCountdown}
              </span>
            </div>
          </div>
        </div>

        {/* 4-Bracket Selector Bar */}
        <div
          data-testid="live-cups-tabs"
          role="tablist"
          aria-label="Live Casino Cup Brackets"
          className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
        >
          {LIVE_CUP_BRACKETS.map((bracket) => {
            const Icon = bracket.icon
            const active = activeCupBracket.id === bracket.id
            const data = liveCupStandingsByBracket[bracket.id]
            const top10ClaimKey = `live-cup:${bracket.id}:${dayKey}:top10`
            const top3ClaimKey = `live-cup:${bracket.id}:${dayKey}:top3`
            const hasReadyBonus =
              (data.playerRow.rank <= 10 && !claimedMilestones.includes(top10ClaimKey)) ||
              (data.playerRow.rank <= 3 && !claimedMilestones.includes(top3ClaimKey))

            return (
              <button
                key={bracket.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`live-cup-tab-${bracket.id}`}
                onClick={() => {
                  playSound('click')
                  setActiveCupId(bracket.id)
                  setCupClaimNotice(null)
                }}
                className={`relative flex flex-col justify-between gap-2 rounded-2xl border p-3 text-left transition ${
                  active
                    ? 'bg-[var(--bg-canvas)] shadow-[0_0_24px_rgba(0,0,0,0.4)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/60 hover:border-white/25 hover:bg-[var(--bg-canvas)]/90'
                }`}
                style={
                  active
                    ? {
                        borderColor: bracket.accent,
                        boxShadow: `0 0 22px ${bracket.accent}28`,
                      }
                    : undefined
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border"
                      style={{
                        borderColor: `${bracket.accent}55`,
                        backgroundColor: `${bracket.accent}18`,
                        color: bracket.accent,
                      }}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <span className="block truncate text-xs font-black text-white">
                        {bracket.title}
                      </span>
                      <span
                        className="block truncate font-mono text-[11px] font-black tabular-nums"
                        style={{ color: bracket.accent }}
                      >
                        {bracket.prizePoolGc.toLocaleString('en-US')} GC Pool
                      </span>
                    </div>
                  </div>
                  {hasReadyBonus && (
                    <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701]" />
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-white/5 pt-2 text-[10px] tabular-nums">
                  <span className="truncate font-bold text-[var(--text-muted)]">
                    {data.playerRow.roundsCount} rounds today
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 font-mono font-black ${
                      data.playerRow.rank <= 3
                        ? 'bg-[#f5c451]/20 text-[#f5c451]'
                        : data.playerRow.rank <= 10
                          ? 'bg-[#00e701]/20 text-[#00e701]'
                          : 'bg-white/10 text-white/75'
                    }`}
                  >
                    #{data.playerRow.rank}
                    {data.playerRow.rankDelta > 0 && (
                      <ArrowUp className="h-2.5 w-2.5 animate-bounce text-[#00e701]" />
                    )}
                  </span>
                </div>
              </button>
            )
          })}
        </div>

        {/* Active Bracket Banner + Milestone Bonus CTAs */}
        <div className="mt-4 rounded-2xl border border-white/10 bg-[var(--bg-canvas)]/85 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider"
                  style={{
                    backgroundColor: `${activeCupBracket.accent}22`,
                    color: activeCupBracket.accent,
                  }}
                >
                  {activeCupBracket.badge}
                </span>
                <span className="font-mono text-xs font-black text-white tabular-nums">
                  Pool: {formatCredits(activeCupBracket.prizePoolGc)}
                </span>
              </div>
              <h2 className="mt-1.5 text-lg font-black text-white sm:text-xl">
                {activeCupBracket.title}
              </h2>
              <p className="mt-0.5 text-xs leading-5 text-[var(--text-secondary)]">
                {activeCupBracket.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-xl border border-white/10 bg-[var(--bg-panel)] px-3 py-2 text-center">
                <span className="block text-[9px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                  Your Rank
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-base font-black text-white tabular-nums">
                  #{activeCupData.playerRow.rank}
                  {activeCupData.playerRow.rankDelta > 0 && (
                    <span className="inline-flex items-center text-[11px] text-[#00e701]">
                      <ArrowUp className="h-3.5 w-3.5 animate-bounce" />
                      +{activeCupData.playerRow.rankDelta}
                    </span>
                  )}
                </span>
              </div>
              <div className="rounded-xl border border-white/10 bg-[var(--bg-panel)] px-3 py-2 text-center">
                <span className="block text-[9px] font-black uppercase tracking-wider text-[var(--text-muted)]">
                  Cup Score
                </span>
                <span className="font-mono text-base font-black text-[#00e701] tabular-nums">
                  {activeCupData.playerRow.score.toLocaleString('en-US')}
                </span>
              </div>
              <Link
                to={activeCupBracket.playRoute}
                onClick={() => playSound('click')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#f5c451] to-amber-500 px-3.5 py-2.5 text-xs font-black text-[#090d14] shadow-[0_0_16px_rgba(245,196,81,0.28)] transition hover:brightness-110"
              >
                <span>{activeCupBracket.playLabel}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {cupClaimNotice && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#00e701]/45 bg-[#00e701]/12 px-3.5 py-2 text-xs font-bold text-[#00e701]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{cupClaimNotice}</span>
            </div>
          )}

          {/* 1-Tap Claim Cup Milestone Bonus Cards (Top 10 & Top 3) */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                {
                  tier: 'top10' as const,
                  title: 'Top 10 Breaker Bonus',
                  requiredRank: 10,
                  rewardGc: activeCupBracket.top10BonusGc,
                  xp: activeCupBracket.top10Xp,
                  thresholdScore: activeCupData.top10ThresholdScore,
                  accent: '#00e701',
                },
                {
                  tier: 'top3' as const,
                  title: 'Top 3 Podium Bonus',
                  requiredRank: 3,
                  rewardGc: activeCupBracket.top3BonusGc,
                  xp: activeCupBracket.top3Xp,
                  thresholdScore: activeCupData.top3ThresholdScore,
                  accent: '#f5c451',
                },
              ] as const
            ).map((milestone) => {
              const claimKey = `live-cup:${activeCupBracket.id}:${dayKey}:${milestone.tier}`
              const claimed = claimedMilestones.includes(claimKey)
              const unlocked = activeCupData.playerRow.rank <= milestone.requiredRank
              const scoreGap = Math.max(
                0,
                round2(milestone.thresholdScore - activeCupData.playerRow.score + 1),
              )

              return (
                <div
                  key={milestone.tier}
                  className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 sm:flex-row sm:items-center ${
                    claimed
                      ? 'border-emerald-500/35 bg-emerald-500/8'
                      : unlocked
                        ? 'border-[#00e701]/65 bg-[#00e701]/12 shadow-[0_0_20px_rgba(0,231,1,0.14)]'
                        : 'border-white/10 bg-[var(--bg-panel)]/90'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider"
                        style={{
                          backgroundColor: `${milestone.accent}22`,
                          color: milestone.accent,
                        }}
                      >
                        RANK ≤ #{milestone.requiredRank}
                      </span>
                      <span className="font-mono text-[11px] font-black text-white tabular-nums">
                        +{formatCredits(milestone.rewardGc)}
                      </span>
                      <span className="font-mono text-[10px] font-bold text-sky-300 tabular-nums">
                        +{milestone.xp} XP
                      </span>
                    </div>
                    <h3 className="mt-1 text-sm font-black text-white">{milestone.title}</h3>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {claimed
                        ? 'Claimed for today — resets at 00:00 UTC.'
                        : unlocked
                          ? `Unlocked at #${activeCupData.playerRow.rank}! Tap to claim instantly.`
                          : `Need ~${scoreGap.toLocaleString('en-US')} more pts in ${activeCupBracket.shortTitle} to unlock.`}
                    </p>
                  </div>

                  <div className="shrink-0">
                    {claimed ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-black text-emerald-300 sm:w-auto"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Claimed Today
                      </button>
                    ) : unlocked ? (
                      <button
                        type="button"
                        data-testid={`claim-cup-bonus-${milestone.tier}`}
                        onClick={() => handleClaimCupMilestone(activeCupBracket, milestone.tier)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00e701] px-3.5 py-2 text-xs font-black uppercase tracking-wide text-[#04180b] shadow-[0_0_18px_rgba(0,231,1,0.3)] transition hover:brightness-110 sm:w-auto"
                      >
                        <Gift className="h-3.5 w-3.5" />
                        Claim Cup Milestone Bonus
                      </button>
                    ) : (
                      <Link
                        to={activeCupBracket.playRoute}
                        className="inline-flex w-full items-center justify-center gap-1 rounded-xl border border-white/15 bg-[var(--bg-canvas)] px-3 py-2 text-xs font-bold text-white/75 transition hover:border-[#f5c451]/50 hover:text-[#f5c451] sm:w-auto"
                      >
                        <span>Climb to #{milestone.requiredRank}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Podium Trophy Medals (Gold / Silver / Bronze) */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {activeCupData.standings.slice(0, 3).map((row) => {
              const medalStyle =
                row.rank === 1
                  ? {
                      label: '#1 GOLD TROPHY',
                      color: '#f5c451',
                      border: 'border-[#f5c451]/60',
                      bg: 'bg-[radial-gradient(ellipse_at_top,rgba(245,196,81,0.16),transparent_65%),var(--bg-panel)]',
                    }
                  : row.rank === 2
                    ? {
                        label: '#2 SILVER MEDAL',
                        color: '#cbd5e1',
                        border: 'border-slate-300/45',
                        bg: 'bg-[radial-gradient(ellipse_at_top,rgba(203,213,225,0.12),transparent_65%),var(--bg-panel)]',
                      }
                    : {
                        label: '#3 BRONZE MEDAL',
                        color: '#d98a4e',
                        border: 'border-amber-600/50',
                        bg: 'bg-[radial-gradient(ellipse_at_top,rgba(217,138,78,0.14),transparent_65%),var(--bg-panel)]',
                      }

              return (
                <article
                  key={row.id}
                  className={`rounded-2xl border p-3.5 ${medalStyle.border} ${medalStyle.bg} ${
                    row.isYou ? 'ring-2 ring-[#00e701]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase"
                      style={{
                        backgroundColor: `${medalStyle.color}22`,
                        color: medalStyle.color,
                      }}
                    >
                      {row.rank === 1 ? (
                        <Trophy className="h-3 w-3" />
                      ) : (
                        <Medal className="h-3 w-3" />
                      )}
                      {medalStyle.label}
                    </span>
                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-black tabular-nums">
                      {row.rankDelta > 0 ? (
                        <span className="inline-flex items-center text-[#00e701]">
                          <ArrowUp className="h-3 w-3 animate-bounce" />+{row.rankDelta}
                        </span>
                      ) : row.rankDelta < 0 ? (
                        <span className="inline-flex items-center text-rose-400">
                          <ArrowDown className="h-3 w-3" />
                          {row.rankDelta}
                        </span>
                      ) : (
                        <Minus className="h-3 w-3 text-white/35" />
                      )}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`truncate text-base font-black ${
                          row.isYou ? 'text-[#00e701]' : 'text-white'
                        }`}
                      >
                        {row.name}
                      </span>
                      {row.isYou && (
                        <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black uppercase text-[#04180b]">
                          YOU
                        </span>
                      )}
                    </div>
                    <span
                      className="shrink-0 font-mono text-xs font-black tabular-nums"
                      style={{ color: medalStyle.color }}
                    >
                      +{formatCompactGc(row.prizeShareGc)}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/5 pt-2 font-mono text-[11px] tabular-nums">
                    <span className="font-bold text-white">
                      {row.score.toLocaleString('en-US')} pts
                    </span>
                    <span className="text-[#f5c451]">
                      Peak {row.peakMultiplier > 0 ? formatMultiplier(row.peakMultiplier) : '—'}
                    </span>
                  </div>
                </article>
              )
            })}
          </div>

          {/* Compact Responsive Bracket Standings (#4–#12) */}
          <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/85">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
              <span>{activeCupBracket.title} Standings (#4 – #12)</span>
              <span>Top 10 Share Pool · Animated Rank Climbs</span>
            </div>
            <div className="divide-y divide-[var(--border)]/50">
              {activeCupData.standings.slice(3).map((row) => (
                <div
                  key={row.id}
                  className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs transition ${
                    row.isYou
                      ? 'bg-[#00e701]/14 font-black text-white'
                      : 'text-[var(--text-secondary)] hover:bg-white/5'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="w-7 shrink-0 font-mono text-xs font-black text-[var(--text-muted)] tabular-nums">
                      #{row.rank}
                    </span>
                    <span className="inline-flex w-8 shrink-0 items-center justify-center font-mono text-[10px] font-black tabular-nums">
                      {row.rankDelta > 0 ? (
                        <span className="inline-flex items-center text-[#00e701]">
                          <ArrowUp className="h-3 w-3 animate-bounce" />
                          {row.rankDelta}
                        </span>
                      ) : row.rankDelta < 0 ? (
                        <span className="inline-flex items-center text-rose-400">
                          <ArrowDown className="h-3 w-3" />
                          {Math.abs(row.rankDelta)}
                        </span>
                      ) : (
                        <Minus className="h-3 w-3 text-white/30" />
                      )}
                    </span>
                    <span
                      className={`truncate ${
                        row.isYou ? 'text-[#00e701]' : 'font-bold text-white'
                      }`}
                    >
                      {row.name}
                    </span>
                    {row.isYou && (
                      <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black uppercase text-[#04180b]">
                        YOU
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums sm:gap-4">
                    <span className="hidden text-[var(--text-muted)] sm:inline">
                      Peak {row.peakMultiplier > 0 ? formatMultiplier(row.peakMultiplier) : '—'}
                    </span>
                    <span className="font-black text-white">
                      {row.score.toLocaleString('en-US')} pts
                    </span>
                    <span className="w-16 text-right font-bold text-[#f5c451] sm:w-20">
                      {row.prizeShareGc > 0 ? `+${formatCompactGc(row.prizeShareGc)}` : '—'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Live 10-Minute AI Sprint Race (Synced with useSprintRaceStore) */}
      <section
        aria-label="Live 10-Minute AI Sprint Race"
        className="relative overflow-hidden rounded-3xl border border-[#00e701]/40 bg-[radial-gradient(ellipse_at_top_right,rgba(0,231,1,0.14),transparent_55%),radial-gradient(ellipse_at_top_left,rgba(245,196,81,0.15),transparent_52%),var(--bg-panel)] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.48)] sm:p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#00e701]/50 bg-[#00e701]/15 px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em] text-[#00e701]">
              <Flag className="h-3.5 w-3.5" />
              Live 10-Minute AI Sprint Race
            </div>
            <h2 className="mt-2.5 text-2xl font-black tracking-tight text-white sm:text-3xl">
              13-Player Live AI Sprint Leaderboard
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[var(--text-secondary)] sm:text-sm">
              Every Virtual GC wager and net win across GamPo scores live points against 12
              AI rivals. Finish in the Top 3 before the 10-minute clock expires to claim podium
              Virtual GC &amp; VIP XP!
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="rounded-2xl border border-amber-400/40 bg-[var(--bg-canvas)]/90 px-4 py-2.5 text-center">
              <span className="flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
                <Timer className="h-3 w-3" />
                {sprintEnded ? 'Sprint Complete' : 'Sprint Clock'}
              </span>
              <p className="mt-0.5 font-mono text-2xl font-black text-white tabular-nums">
                {formatMmSs(sprintRemainingMs)}
              </p>
            </div>

            <div className="rounded-2xl border border-[#00e701]/40 bg-[#00e701]/10 px-4 py-2.5 text-center">
              <span className="block text-[10px] font-black uppercase tracking-wider text-[#00e701]">
                Your Sprint Rank
              </span>
              <p className="mt-0.5 font-mono text-2xl font-black text-white tabular-nums">
                #{sprintPlayerRow?.rank ?? 13}{' '}
                <span className="text-xs font-bold text-[var(--text-muted)]">/ 13</span>
              </p>
            </div>

            <button
              type="button"
              onClick={handleStartNewSprintRace}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs font-black text-white transition hover:border-[#00e701]/60 hover:text-[#00e701]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Start New 10m Race
            </button>
          </div>
        </div>

        {/* Sprint Clock Progress */}
        <div className="mt-4">
          <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
            <span>
              Your Sprint Score: <strong className="text-[#00e701]">{sprintPlayerScore.toLocaleString('en-US')} pts</strong> ·{' '}
              Wagered {formatCredits(sprintPlayerWagered)} · {sprintPlayerWins} wins
            </span>
            <span className="font-mono">{sprintElapsedPct}% elapsed</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#00e701] to-amber-400 transition-all duration-500"
              style={{ width: `${sprintElapsedPct}%` }}
            />
          </div>
        </div>

        {/* Claimable Finished Podium Banner */}
        {hasClaimableSprintPodium && sprintFinishedPodium && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#00e701]/60 bg-[#00e701]/14 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-wider text-[#00e701]">
                🏆 Top 3 Podium Finish Unlocked! (#{sprintFinishedPodium.rank} Place)
              </p>
              <p className="mt-0.5 text-xs text-white">
                Claim +{formatCredits(sprintFinishedPodium.prizeGc)} &amp; +{sprintFinishedPodium.xp} VIP XP from your finished sprint.
              </p>
            </div>
            <button
              type="button"
              onClick={handleClaimSprintPodium}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#00e701] px-4 py-2 text-xs font-black text-[#04180b] shadow-[0_0_20px_rgba(0,231,1,0.3)] transition hover:brightness-110"
            >
              <Gift className="h-4 w-4" />
              Claim Podium Reward
            </button>
          </div>
        )}

        {sprintClaimNotice && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#00e701]/45 bg-[#00e701]/12 px-3.5 py-2 text-xs font-bold text-[#00e701]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{sprintClaimNotice}</span>
          </div>
        )}

        {/* Top-3 Podium Prize Cards */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {SPRINT_PODIUM_REWARDS.map((reward) => {
            const holder = sprintLeaderboard[reward.rank - 1]
            const medalColor =
              reward.rank === 1 ? '#f5c451' : reward.rank === 2 ? '#cbd5e1' : '#d98a4e'
            return (
              <div
                key={reward.rank}
                className={`rounded-2xl border bg-[var(--bg-canvas)]/90 p-3.5 ${
                  holder?.isPlayer ? 'border-[#00e701] ring-1 ring-[#00e701]/50' : 'border-white/12'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase"
                    style={{ backgroundColor: `${medalColor}22`, color: medalColor }}
                  >
                    {reward.rank === 1 ? <Crown className="h-3 w-3" /> : <Medal className="h-3 w-3" />}
                    #{reward.rank} Podium
                  </span>
                  <span className="font-mono text-[10px] font-bold text-sky-300 tabular-nums">
                    +{reward.xp} VIP XP
                  </span>
                </div>
                <p
                  className="mt-2 font-mono text-lg font-black tabular-nums"
                  style={{ color: medalColor }}
                >
                  {formatCredits(reward.prizeGc)}
                </p>
                {holder && (
                  <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                    Leader:{' '}
                    <strong className={holder.isPlayer ? 'text-[#00e701]' : 'text-white'}>
                      {holder.name}
                    </strong>{' '}
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      ({holder.score.toLocaleString('en-US')} pts)
                    </span>
                  </p>
                )}
              </div>
            )
          })}
        </div>

        {/* Full 13-Player Live AI Sprint Leaderboard */}
        <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/85">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
            <span>Full 13-Player Live Standings</span>
            <span>Top 3 Win Podium Virtual GC</span>
          </div>
          <div className="divide-y divide-[var(--border)]/50">
            {sprintLeaderboard.map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center justify-between gap-3 px-4 py-2 text-xs transition ${
                  entry.isPlayer
                    ? 'bg-[#00e701]/14 font-black text-white'
                    : 'text-[var(--text-secondary)] hover:bg-white/5'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`w-7 shrink-0 font-mono text-xs font-black tabular-nums ${
                      entry.rank === 1
                        ? 'text-amber-300'
                        : entry.rank === 2
                          ? 'text-slate-200'
                          : entry.rank === 3
                            ? 'text-amber-500'
                            : 'text-[var(--text-muted)]'
                    }`}
                  >
                    #{entry.rank}
                  </span>
                  <span className={`truncate ${entry.isPlayer ? 'text-[#00e701]' : 'text-white font-bold'}`}>
                    {entry.name}
                  </span>
                  {entry.isPlayer && (
                    <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black uppercase text-[#04180b]">
                      YOU
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-4 tabular-nums">
                  <span className="font-mono font-black text-white">
                    {entry.score.toLocaleString('en-US')} pts
                  </span>
                  <span className="w-24 text-right font-mono text-[11px] font-bold text-amber-300">
                    {entry.prizeGc > 0 ? `+${formatCredits(entry.prizeGc)}` : '—'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Live Arena Window Selector & Hero Banner */}
      <header className="relative overflow-hidden rounded-3xl border border-[#f5c451]/35 bg-[radial-gradient(ellipse_at_top,rgba(245,196,81,0.16),transparent_58%),var(--bg-panel)] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8">
        {/* Selectable Countdown Windows */}
        <div
          role="tablist"
          aria-label="Race tournament window selector"
          className="mb-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3"
        >
          {(
            [
              {
                id: 'turbo' as RaceWindowMode,
                title: '10-Min Turbo Sprint',
                countdown: turboPreviewCountdown,
                pool: formatCompactGc(TOTAL_TURBO_POOL_GC),
                accent: '#00e701',
                icon: Zap,
              },
              {
                id: 'hourly' as RaceWindowMode,
                title: 'Hourly High-Roller Race',
                countdown: hourlyPreviewCountdown,
                pool: formatCompactGc(TOTAL_HOURLY_POOL_GC),
                accent: '#c084fc',
                icon: Crown,
              },
              {
                id: 'daily' as RaceWindowMode,
                title: '24h Wager Race',
                countdown: dailyPreviewCountdown,
                pool: formatCompactGc(TOTAL_RACE_POOL_GC),
                accent: '#f5c451',
                icon: Trophy,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon
            const active = mode === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  playSound('click')
                  setMode(tab.id)
                  setLastClaimBanner(null)
                }}
                className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-3 text-left transition ${
                  active
                    ? 'bg-[var(--bg-canvas)] shadow-[0_0_24px_rgba(0,0,0,0.35)]'
                    : 'border-[var(--border)] bg-[var(--bg-canvas)]/55 hover:border-white/25 hover:bg-[var(--bg-canvas)]/85'
                }`}
                style={
                  active
                    ? {
                        borderColor: tab.accent,
                        boxShadow: `0 0 20px ${tab.accent}24`,
                      }
                    : undefined
                }
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: tab.accent }} />
                    <span className="truncate text-xs font-black text-white">{tab.title}</span>
                  </div>
                  <p className="mt-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                    Pool {tab.pool}
                  </p>
                </div>
                <span
                  className="shrink-0 rounded-lg border border-white/10 bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px] font-black tabular-nums"
                  style={{ color: active ? tab.accent : 'var(--text-secondary)' }}
                >
                  {tab.countdown}
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div
              className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em]"
              style={{
                borderColor: `${modeCfg.accent}70`,
                backgroundColor: `${modeCfg.accent}18`,
                color: modeCfg.accent,
              }}
            >
              <Trophy className="h-3.5 w-3.5" />
              {modeCfg.badge}
            </div>
            <h2 className="mt-3 text-2xl font-black tracking-tight sm:text-4xl">
              {formatCredits(modeCfg.totalPoolGc)} Virtual Race Pool
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
              {modeCfg.subtitle}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-center">
            <div className="rounded-2xl border border-[#f5c451]/35 bg-[var(--bg-canvas)]/85 px-4 py-3.5 text-center sm:px-5 sm:py-4">
              <div
                className="flex items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-widest"
                style={{ color: modeCfg.accent }}
              >
                <Timer className="h-3.5 w-3.5" />
                Window Resets In
              </div>
              <p className="mt-1.5 font-mono text-2xl font-black text-white tabular-nums">
                {windowInfo.countdownText}
              </p>
              <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">{windowInfo.cycleMeta}</p>
            </div>

            <div className="rounded-2xl border border-[#00e701]/40 bg-[#00e701]/10 px-4 py-3.5 text-center sm:px-5 sm:py-4">
              <div className="text-[10px] font-black uppercase tracking-widest text-[#00e701]">
                Your Position
              </div>
              <p className="mt-1.5 font-mono text-2xl font-black text-white tabular-nums">
                #{yourRank}
              </p>
              <p className="mt-0.5 text-[10px] font-bold text-[#00e701] tabular-nums">
                Est. +{formatCredits(yourPrizeGc)}
              </p>
            </div>
          </div>
        </div>

        {/* Live Window Progress Bar */}
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            <span>{modeCfg.title} Live Clock</span>
            <span className="font-mono tabular-nums">
              {Math.round(windowInfo.elapsedRatio * 100)}% elapsed
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.max(2, Math.round(windowInfo.elapsedRatio * 100))}%`,
                backgroundColor: modeCfg.accent,
              }}
            />
          </div>
        </div>

        {/* Player Climb Telemetry Strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-canvas)]/75 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {modeCfg.isMultiplierMode ? (
              <>
                <span>
                  Window Peak:{' '}
                  <strong className="font-mono text-[var(--accent-gold)] tabular-nums">
                    {playerWindowStats.peakMultiplier > 0
                      ? formatMultiplier(playerWindowStats.peakMultiplier)
                      : '0.00x'}
                  </strong>
                </span>
                <span>
                  Window Volume:{' '}
                  <strong className="font-mono text-white tabular-nums">
                    {formatCredits(playerWindowStats.wageredGc)}
                  </strong>
                </span>
                <span>
                  Arena Score:{' '}
                  <strong className="font-mono text-[#00e701] tabular-nums">
                    {playerWindowStats.score.toLocaleString('en-US')} pts
                  </strong>
                </span>
                {nextAbove ? (
                  <span className="text-[var(--text-secondary)]">
                    Need{' '}
                    <strong className="font-mono text-[#00e701] tabular-nums">
                      +{scoreToOvertake.toLocaleString('en-US')} pts
                    </strong>{' '}
                    (~{formatMultiplier(neededMultToOvertake)} hit) to pass{' '}
                    <strong className="text-white">{nextAbove.name}</strong> (#{yourRank - 1})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-black text-[#f5c451]">
                    <Crown className="h-3.5 w-3.5" />
                    You hold #1 in {modeCfg.shortTitle}!
                  </span>
                )}
              </>
            ) : (
              <>
                <span>
                  Your Volume:{' '}
                  <strong className="font-mono text-white tabular-nums">
                    {formatCredits(totalWagered)}
                  </strong>
                </span>
                {nextAbove ? (
                  <span className="text-[var(--text-secondary)]">
                    Need{' '}
                    <strong className="font-mono text-[#00e701] tabular-nums">
                      +{formatCredits(scoreToOvertake)}
                    </strong>{' '}
                    to pass <strong className="text-white">{nextAbove.name}</strong> (#{yourRank - 1})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-black text-[#f5c451]">
                    <Crown className="h-3.5 w-3.5" />
                    You hold #1 overall!
                  </span>
                )}
              </>
            )}
          </div>
          <Link
            to="/slots"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e701] px-3 py-1.5 text-xs font-black text-[#04180b] transition hover:brightness-110"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Climb Leaderboard
          </Link>
        </div>
      </header>

      {/* Target Multiplier Bounties (10× Spark, 25× Surge, 100× Century, 250× Apex) */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] p-5 shadow-lg">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#00e701]/40 bg-[#00e701]/12 text-[#00e701]">
              <Target className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-black text-white sm:text-lg">
                Target Multiplier Bounties
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Land qualifying multipliers during this {modeCfg.shortTitle} window to claim instant
                virtual GC bounty drops (1 claim per tier per window).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
              Window Peak:{' '}
              <strong className="text-[var(--accent-gold)]">
                {playerWindowStats.peakMultiplier > 0
                  ? formatMultiplier(playerWindowStats.peakMultiplier)
                  : '0.00x'}
              </strong>
            </span>
            {readyBountiesCount > 0 && (
              <span className="rounded-full border border-[#00e701]/45 bg-[#00e701]/15 px-2.5 py-1 text-[11px] font-black text-[#00e701]">
                {readyBountiesCount} Ready to Claim
              </span>
            )}
          </div>
        </div>

        {lastClaimBanner && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#00e701]/45 bg-[#00e701]/12 px-3.5 py-2.5 text-xs font-bold text-[#00e701]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{lastClaimBanner}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TARGET_BOUNTIES.map((bounty) => {
            const claimKey = `race-bounty:${mode}:${windowInfo.windowKey}:${bounty.id}`
            const claimed = claimedMilestones.includes(claimKey)
            const hits = playerWindowStats.hitsByBounty[bounty.id]
            const unlocked = playerWindowStats.peakMultiplier >= bounty.targetMult
            const pct = Math.min(
              100,
              Math.round((playerWindowStats.peakMultiplier / bounty.targetMult) * 100),
            )
            const rewardGc = bounty.rewardsGc[mode]

            return (
              <article
                key={bounty.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                  claimed
                    ? 'border-emerald-400/35 bg-emerald-500/8'
                    : unlocked
                      ? 'border-[#00e701]/65 bg-[#00e701]/10 shadow-[0_0_22px_rgba(0,231,1,0.12)]'
                      : 'border-[var(--border)] bg-[var(--bg-canvas)]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
                      style={{ backgroundColor: `${bounty.accent}22`, color: bounty.accent }}
                    >
                      {bounty.tierLabel}
                    </span>
                    {claimed ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Claimed
                      </span>
                    ) : unlocked ? (
                      <span className="rounded-full bg-[#00e701]/20 px-2 py-0.5 text-[10px] font-black uppercase text-[#00e701]">
                        Hit ({hits}×)
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                        {pct}%
                      </span>
                    )}
                  </div>

                  <h3 className="mt-2.5 text-base font-black text-white">{bounty.title}</h3>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    Hit {bounty.targetMult}×+ in current {modeCfg.shortTitle}
                  </p>

                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--bg-panel)]">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${claimed || unlocked ? 100 : Math.max(0, pct)}%`,
                        backgroundColor: claimed ? '#10b981' : bounty.accent,
                      }}
                    />
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px] tabular-nums">
                    <span className="font-mono font-black text-[#00e701]">
                      +{formatCredits(rewardGc)}
                    </span>
                    <span className="font-mono font-bold text-sky-300">+{bounty.vipXp} XP</span>
                  </div>
                </div>

                <div className="mt-3.5">
                  {claimed ? (
                    <button
                      type="button"
                      disabled
                      className="flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 py-2 text-xs font-black text-emerald-300"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Claimed This Window
                    </button>
                  ) : unlocked ? (
                    <button
                      type="button"
                      onClick={() => handleClaimBounty(bounty)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#00e701] py-2 text-xs font-black uppercase tracking-wider text-[#04180b] transition hover:brightness-110"
                    >
                      <Gift className="h-3.5 w-3.5" />
                      Claim +{formatCompactGc(rewardGc)}
                    </button>
                  ) : (
                    <Link
                      to={bounty.playRoute}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] py-2 text-xs font-bold text-[var(--text-secondary)] transition hover:border-white/25 hover:text-white"
                    >
                      <Flame className="h-3.5 w-3.5" style={{ color: bounty.accent }} />
                      {bounty.playLabel}
                    </Link>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      </section>

      {/* Tournament Trophy Vault Display Strip */}
      <section className="rounded-2xl border border-[#f5c451]/30 bg-[linear-gradient(120deg,rgba(245,196,81,0.08),rgba(192,132,252,0.06),transparent),var(--bg-panel)] p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#f5c451]" />
            <h2 className="text-sm font-black uppercase tracking-wider text-white">
              Tournament Trophy Vault
            </h2>
          </div>
          <span className="text-[11px] font-semibold text-[var(--text-muted)]">
            {trophyVault.totalClaimed} arena bounty {trophyVault.totalClaimed === 1 ? 'trophy' : 'trophies'} ·{' '}
            {unlockedRelics.length} vault relics
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {TARGET_BOUNTIES.map((bounty) => {
            const count = trophyVault.counts[bounty.id]
            return (
              <div
                key={bounty.id}
                className={`rounded-xl border px-3 py-2.5 ${
                  count > 0
                    ? 'border-white/15 bg-[var(--bg-canvas)]'
                    : 'border-[var(--border)]/70 bg-[var(--bg-canvas)]/55 opacity-80'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="text-[10px] font-black uppercase tracking-wider"
                    style={{ color: bounty.accent }}
                  >
                    {bounty.title}
                  </span>
                  <Trophy
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: count > 0 ? bounty.accent : '#64748b' }}
                  />
                </div>
                <p className="mt-1 font-mono text-lg font-black text-white tabular-nums">
                  {count}
                </p>
                <p className="text-[10px] text-[var(--text-muted)]">
                  {count > 0 ? 'Claimed drops' : 'Locked trophy'}
                </p>
              </div>
            )
          })}

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                All-Time Peak
              </span>
              <Flame className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            </div>
            <p className="mt-1 font-mono text-lg font-black text-white tabular-nums">
              {allTimePeakMultiplier > 0 ? formatMultiplier(allTimePeakMultiplier) : '—'}
            </p>
            <p className="text-[10px] text-[var(--text-muted)]">Best ledger hit</p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] px-3 py-2.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-fuchsia-300">
                Live Standing
              </span>
              <Crown className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" />
            </div>
            <p className="mt-1 font-mono text-lg font-black text-[#00e701] tabular-nums">
              #{yourRank}
            </p>
            <p className="text-[10px] text-[var(--text-muted)]">
              {yourRank <= 3 ? 'On the Podium!' : `Top 20 · ${modeCfg.shortTitle}`}
            </p>
          </div>
        </div>
      </section>

      {/* Glowing #1 / #2 / #3 Podium Cards */}
      <section className="grid gap-4 md:grid-cols-3 md:items-end">
        {podiumVisualOrder.map(({ rank, entry, ring, glow, color, badge }) => {
          if (!entry) return null
          const prizeGc = modeCfg.prizes[rank - 1] ?? 0
          const isFirst = rank === 1
          return (
            <article
              key={entry.id}
              className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-panel)] p-5 transition ${ring} ${glow} ${
                isFirst ? 'md:-translate-y-2 md:py-7' : ''
              } ${entry.isYou ? 'ring-2 ring-[#00e701]' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wider"
                  style={{ backgroundColor: `${color}22`, color }}
                >
                  {isFirst ? <Crown className="h-3.5 w-3.5" /> : <Medal className="h-3.5 w-3.5" />}
                  {badge}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                  <Flame className="h-3.5 w-3.5" />
                  {entry.streak}× streak
                </span>
              </div>

              <div className="mt-4">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-xl font-black text-white">{entry.name}</h2>
                  {entry.isYou && (
                    <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[10px] font-black uppercase text-[#04180b]">
                      YOU
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Top game:{' '}
                  <Link
                    to={entry.favGameRoute}
                    className="font-semibold text-[var(--text-secondary)] hover:text-[#00e701]"
                  >
                    {entry.favGameTitle}
                  </Link>
                </p>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-canvas)] p-3">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    {modeCfg.isMultiplierMode ? 'Peak Mult / Score' : 'Wagered'}
                  </span>
                  {modeCfg.isMultiplierMode ? (
                    <>
                      <strong className="block font-mono text-sm font-black text-[var(--accent-gold)] tabular-nums">
                        {formatMultiplier(entry.peakMultiplier)}
                      </strong>
                      <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                        {entry.score.toLocaleString('en-US')} pts · {formatCompactGc(entry.wageredGc)}
                      </span>
                    </>
                  ) : (
                    <strong className="font-mono text-sm font-black text-white tabular-nums">
                      {formatCredits(entry.wageredGc)}
                    </strong>
                  )}
                </div>
                <div className="text-right">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Virtual Prize
                  </span>
                  <strong className="font-mono text-sm font-black tabular-nums" style={{ color }}>
                    +{formatCredits(prizeGc)}
                  </strong>
                </div>
              </div>
            </article>
          )
        })}
      </section>

      {/* #4–#20 Live Standings Table */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-[#f5c451]" />
            <h2 className="text-base font-black text-white">
              {modeCfg.isMultiplierMode
                ? `Live Multiplier Leaderboard (#4 – #20)`
                : `Live Standings (#4 – #20)`}
            </h2>
          </div>
          <span className="text-xs font-semibold text-[var(--text-muted)]">
            {modeCfg.isMultiplierMode
              ? 'Ranked by Peak Multiplier × 100 + Volume Bonus · Top 20 earn virtual GC'
              : 'Top 20 earn Virtual GC podium payouts'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[660px] text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--bg-canvas)]/70 text-[10px] font-black uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3">Rank</th>
                <th className="px-4 py-3">Player</th>
                <th className="px-4 py-3">Favorite Game</th>
                <th className="px-4 py-3">Peak Hit</th>
                <th className="px-4 py-3">
                  {modeCfg.isMultiplierMode ? 'Score & Volume' : 'Wager Volume'}
                </th>
                <th className="px-5 py-3 text-right">Virtual Prize</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]/60">
              {restRows.map((row, idx) => {
                const rank = idx + 4
                const prizeGc = modeCfg.prizes[rank - 1] ?? 0
                const rowMetric = mode === 'daily' ? row.wageredGc : row.score
                const barPct = Math.min(100, Math.max(4, (rowMetric / leaderMetric) * 100))
                return (
                  <tr
                    key={row.id}
                    className={`transition ${
                      row.isYou
                        ? 'bg-[#00e701]/12 font-bold text-white'
                        : 'hover:bg-[var(--bg-surface)]/50'
                    }`}
                  >
                    <td className="px-5 py-3.5 font-mono text-sm font-black text-[var(--text-secondary)] tabular-nums">
                      #{rank}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={row.isYou ? 'font-black text-[#00e701]' : 'font-bold text-white'}
                        >
                          {row.name}
                        </span>
                        {row.isYou && (
                          <span className="rounded bg-[#00e701] px-1.5 py-0.5 text-[9px] font-black uppercase text-[#04180b]">
                            YOU
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <Link
                        to={row.favGameRoute}
                        className="text-[var(--text-secondary)] transition hover:text-[#00e701]"
                      >
                        {row.favGameTitle}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-block rounded bg-[var(--accent-gold)]/15 px-2 py-0.5 font-mono text-[11px] font-black text-[var(--accent-gold)] tabular-nums">
                        {row.peakMultiplier > 0 ? formatMultiplier(row.peakMultiplier) : '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-32">
                          {modeCfg.isMultiplierMode ? (
                            <>
                              <span className="block font-mono font-black text-white tabular-nums">
                                {row.score.toLocaleString('en-US')} pts
                              </span>
                              <span className="block font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                                {formatCompactGc(row.wageredGc)}
                              </span>
                            </>
                          ) : (
                            <span className="font-mono font-bold text-white tabular-nums">
                              {formatCredits(row.wageredGc)}
                            </span>
                          )}
                        </div>
                        <div className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-[var(--bg-canvas)] sm:block">
                          <div
                            className={`h-full rounded-full ${
                              row.isYou
                                ? 'bg-[#00e701]'
                                : 'bg-gradient-to-r from-[#f5c451] to-amber-500'
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-black text-[var(--accent-gold)] tabular-nums">
                      +{formatCredits(prizeGc)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
