import { round2 } from './format'

// ============================================================================
// Domain Types
// ============================================================================

export type SportCategory =
  | 'Soccer'
  | 'Basketball'
  | 'Esports'
  | 'Tennis'
  | 'Football'
  | 'Hockey'
  | 'Baseball'
  | 'Motorsport'
  | 'MMA'

export type FixtureStatus = 'live' | 'starting-soon' | 'upcoming'

export type FixtureSource = 'sportsGameOdds' | 'pandascore' | 'apiFootball' | 'sim-fallback'

export type MarketKind = 'moneyline' | 'spread' | 'total' | 'sgp-prop'

export interface MarketSelection {
  id: string
  fixtureId: string
  marketKind: MarketKind
  marketTitle: string
  side: string
  label: string
  shortLabel: string
  line?: number | string | null
  odds: number
  prevOdds: number
  trueProb: number
  isEstimated: boolean
  bookmaker?: string | null
  sgpCategory?: string
  sgpExclusiveGroup?: string
}

export interface FixtureMarkets {
  moneyline: MarketSelection[]
  spread: MarketSelection[]
  total: MarketSelection[]
  sgpProps: MarketSelection[]
}

export interface SportsFixture {
  id: string
  sport: SportCategory
  league: string
  region: string
  homeTeam: string
  awayTeam: string
  homeLogo: string | null
  awayLogo: string | null
  commenceTime: string
  status: FixtureStatus
  clock: string
  homeScore: number
  awayScore: number
  source: FixtureSource
  isRealEvent: boolean
  isEstimatedOdds: boolean
  bookmakerTitle: string
  marqueeScore: number
  markets: FixtureMarkets
}

export interface FeedSourceCounts {
  sportsGameOdds: number
  pandascore: number
  apiFootball: number
  simFallback: number
}

export interface SportsbookFeedResult {
  fixtures: SportsFixture[]
  isLiveFeed: boolean
  generatedAt: string
  cached: boolean
  sourceCounts: FeedSourceCounts
  realEventCount: number
  realOddsCount: number
  estimatedOddsCount: number
  marqueeCount: number
  fallbackReason: string | null
}

export interface FreeFeedPayload {
  generatedAt?: string | null
  cached?: boolean
  sources?: Record<string, unknown>
  marquee?: {
    candidateCount?: number
    shownCount?: number
    marqueeCount?: number
  } | null
  sportsGameOdds?: { events?: unknown[] }
  pandascore?: { matches?: unknown[] }
  oddsApiIo?: { events?: unknown[]; odds?: unknown[] }
  apiFootball?: { fixtures?: unknown[]; odds?: unknown[]; multiSport?: unknown[] }
  events?: unknown[]
  errors?: string[]
}

export interface NormalizeFeedOptions {
  nowMs?: number
  maxFixtures?: number
}

export interface FetchFeedOptions extends NormalizeFeedOptions {
  endpoint?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

// ============================================================================
// Constants & Painted Sport Crests
// ============================================================================

export const SPORT_CATEGORIES: readonly SportCategory[] = [
  'Soccer',
  'Basketball',
  'Esports',
  'Football',
  'Hockey',
  'Baseball',
  'Tennis',
  'Motorsport',
  'MMA',
] as const

export const SPORT_CREST_MAP: Readonly<Partial<Record<SportCategory, string>>> = {
  Soccer: '/assets/games/sports/crest-soccer.webp',
  Basketball: '/assets/games/sports/crest-basketball.webp',
  Esports: '/assets/games/sports/crest-esports.webp',
  Tennis: '/assets/games/sports/crest-tennis.webp',
  Football: '/assets/games/sports/crest-nfl.webp',
  Hockey: '/assets/games/sports/crest-hockey.webp',
  Baseball: '/assets/games/sports/crest-mlb.webp',
  Motorsport: '/assets/games/sports/crest-f1.webp',
}

export const STRICT_BOOK_RTP = 0.96
export const STRICT_OVERROUND = 1 / STRICT_BOOK_RTP // ~1.041667 (4.17% vig)
export const STARTING_SOON_WINDOW_MS = 6 * 60 * 60 * 1000
export const DEFAULT_FEED_TIMEOUT_MS = 5000
export const DEFAULT_FEED_ENDPOINT = '/api/sportsbook/free-feed'

const MARQUEE_COMPETITIONS: ReadonlyArray<{ score: number; keywords: readonly string[] }> = [
  { score: 100, keywords: ['fifa', 'world cup', 'copa mundial'] },
  { score: 94, keywords: ['champions league', 'uefa champions'] },
  { score: 92, keywords: ['nba', 'super bowl', 'nfl'] },
  { score: 88, keywords: ['premier league', 'epl', 'la liga', 'serie a', 'bundesliga', 'ligue 1'] },
  { score: 84, keywords: ['nhl', 'mlb', 'ncaab', 'ncaaf', 'march madness'] },
  { score: 86, keywords: ['cs2 major', 'pgl major', 'iem', 'blast', 'esl pro', 'lck', 'worlds', 'lec', 'lcs', 'vct', 'valorant', 'international'] },
  { score: 80, keywords: ['ufc', 'formula 1', 'f1', 'grand prix', 'wimbledon', 'us open', 'roland garros', 'australian open'] },
  { score: 74, keywords: ['europa league', 'copa libertadores', 'mls', 'euroleague', 'atp', 'wta'] },
]

const FAMOUS_TEAMS: readonly string[] = [
  'real madrid', 'barcelona', 'manchester city', 'arsenal', 'liverpool', 'chelsea', 'manchester united',
  'bayern', 'psg', 'paris saint', 'inter', 'ac milan', 'juventus', 'atletico', 'dortmund', 'tottenham',
  'argentina', 'brazil', 'france', 'england', 'spain', 'germany', 'portugal', 'netherlands', 'italy',
  'lakers', 'celtics', 'warriors', 'knicks', 'bucks', 'nuggets', 'thunder', 'cavaliers', 'mavericks', 'heat',
  'chiefs', 'eagles', '49ers', 'bills', 'ravens', 'cowboys', 'lions', 'packers',
  'yankees', 'dodgers', 'red sox', 'mets', 'astros', 'braves', 'phillies', 'cubs',
  'rangers', 'maple leafs', 'oilers', 'panthers', 'bruins', 'avalanche', 'stars', 'canadiens',
  'natus vincere', 'navi', 'faze', 'vitality', 'g2', 'spirit', 'mouz', 't1', 'gen.g', 'blg', 'fnatic', 'sentinels', 'paper rex', 'heretics', 'liquid', 'cloud9',
  'ferrari', 'mercedes', 'red bull', 'mclaren', 'verstappen', 'hamilton', 'leclerc', 'norris',
]

const BOOKMAKER_LABELS: Readonly<Record<string, string>> = {
  draftkings: 'DraftKings',
  fanduel: 'FanDuel',
  betmgm: 'BetMGM',
  caesars: 'Caesars',
  pinnacle: 'Pinnacle',
  bet365: 'Bet365',
  espnbet: 'ESPN Bet',
  betrivers: 'BetRivers',
  bovada: 'Bovada',
  unibet: 'Unibet',
  williamhill: 'William Hill',
  bwin: 'Bwin',
  '1xbet': '1xBet',
  marathonbet: 'Marathonbet',
  betfair: 'Betfair',
  nordicbet: 'NordicBet',
}

// ============================================================================
// Pure Deterministic Helpers (Zero Math.random)
// ============================================================================

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function hashFnv1a(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function unitHash(seed: string, salt = ''): number {
  return (hashFnv1a(`${seed}:${salt}`) % 10000) / 10000
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'item'
  )
}

function normalizeTeamKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|ac|bc|afc|esports|gaming|club)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function safeImageUrl(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
      return candidate.trim()
    }
  }
  return null
}

export function americanOrDecimalToDecimal(raw: unknown): number {
  if (raw == null || raw === '') return 0
  const str = String(raw).trim()
  const cleaned = str.replace(/[^0-9.+-]/g, '')
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num === 0) return 0

  const hasSign = str.startsWith('+') || str.startsWith('-')
  if (!hasSign && num > 1.01 && num < 100) {
    return clamp(round2(num), 1.02, 100)
  }
  if (num >= 100) {
    return clamp(round2(1 + num / 100), 1.02, 100)
  }
  if (num <= -100) {
    return clamp(round2(1 + 100 / Math.abs(num)), 1.02, 100)
  }
  if (num > 1.01 && num < 100) {
    return clamp(round2(num), 1.02, 100)
  }
  return 0
}

export function deVigProbabilities(decimalOdds: readonly number[]): number[] {
  const implied = decimalOdds.map((odds) => (Number.isFinite(odds) && odds > 1 ? 1 / odds : 0))
  const sum = implied.reduce((acc, p) => acc + p, 0)
  if (sum <= 0) return decimalOdds.map(() => (decimalOdds.length > 0 ? 1 / decimalOdds.length : 0))
  return implied.map((p) => p / sum)
}

function priceFromProb(prob: number, rtp = STRICT_BOOK_RTP): number {
  const safeProb = clamp(prob, 0.015, 0.94)
  return clamp(round2(rtp / safeProb), 1.04, 65)
}

function prevOddsFor(seed: string, decimalOdds: number): number {
  const delta = (unitHash(seed, 'prev-odds') - 0.5) * 0.06
  return clamp(round2(decimalOdds * (1 + delta)), 1.03, 100)
}

function formatBookmakerName(raw: string): string {
  const key = raw.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (BOOKMAKER_LABELS[key]) return BOOKMAKER_LABELS[key]
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim()
}

function mapSportCategory(rawText: string): SportCategory {
  const text = rawText.toLowerCase().trim()
  if (
    text.includes('cs2') ||
    text.includes('csgo') ||
    text.includes('cs-go') ||
    text.includes('counter-strike') ||
    text.includes('counter strike') ||
    text.includes('league of legends') ||
    text.includes('league-of-legends') ||
    /\blol\b/.test(text) ||
    text.includes('dota') ||
    text.includes('valorant') ||
    text.includes('esport') ||
    text.includes('overwatch') ||
    text.includes('rainbow')
  ) {
    return 'Esports'
  }
  if (
    text.includes('basket') ||
    /\b(nba|ncaab|wnba)\b/.test(text) ||
    text.includes('euroleague')
  ) {
    return 'Basketball'
  }
  if (
    text === 'football' ||
    /\b(nfl|ncaaf|cfl)\b/.test(text) ||
    text.includes('american football') ||
    text.includes('american-football') ||
    text.includes('rugby')
  ) {
    return 'Football'
  }
  if (text.includes('hockey') || /\b(nhl|khl)\b/.test(text)) {
    return 'Hockey'
  }
  if (text.includes('baseball') || /\b(mlb|npb)\b/.test(text)) {
    return 'Baseball'
  }
  if (text.includes('tennis') || /\b(atp|wta)\b/.test(text) || text.includes('wimbledon')) {
    return 'Tennis'
  }
  if (
    text.includes('formula') ||
    /\bf1\b/.test(text) ||
    text.includes('nascar') ||
    text.includes('motogp') ||
    text.includes('motorsport')
  ) {
    return 'Motorsport'
  }
  if (/\b(mma|ufc|bellator|boxing)\b/.test(text)) {
    return 'MMA'
  }
  if (text.includes('volleyball')) {
    return 'Basketball'
  }
  return 'Soccer'
}

function scoreMarquee(
  sport: SportCategory,
  league: string,
  homeTeam: string,
  awayTeam: string,
  providerMarqueeScore?: number | null,
): number {
  const blob = `${sport} ${league} ${homeTeam} ${awayTeam}`.toLowerCase()
  let best = Number.isFinite(providerMarqueeScore ?? NaN) ? Number(providerMarqueeScore) : 0

  for (const comp of MARQUEE_COMPETITIONS) {
    if (comp.keywords.some((kw) => blob.includes(kw))) {
      best = Math.max(best, comp.score)
    }
  }

  let teamHits = 0
  for (const team of FAMOUS_TEAMS) {
    if (blob.includes(team)) teamHits += 1
  }
  if (teamHits >= 2) best = Math.max(best, 86)
  else if (teamHits === 1) best = Math.max(best, 66)

  if (best === 0) {
    const sportBase: Record<SportCategory, number> = {
      Soccer: 44,
      Basketball: 48,
      Football: 48,
      Esports: 46,
      Tennis: 42,
      Hockey: 42,
      Baseball: 42,
      Motorsport: 45,
      MMA: 45,
    }
    best = sportBase[sport] + Math.round(unitHash(`${league}:${homeTeam}:${awayTeam}`, 'mq') * 12)
  }

  return clamp(Math.round(best), 10, 100)
}

function deriveStatusAndClock(
  rawState: 'live' | 'prematch' | 'finished',
  commenceIso: string,
  sport: SportCategory,
  rawClock: string | null,
  seed: string,
  nowMs: number,
): { status: FixtureStatus; clock: string } | null {
  if (rawState === 'finished') return null

  const startMs = Date.parse(commenceIso)
  const validStart = Number.isFinite(startMs)

  if (rawState === 'live') {
    if (rawClock) return { status: 'live', clock: rawClock }
    const elapsedMin = validStart ? Math.max(1, Math.floor((nowMs - startMs) / 60_000)) : 28 + Math.floor(unitHash(seed, 'min') * 45)
    if (sport === 'Soccer') return { status: 'live', clock: `${clamp(elapsedMin, 1, 88)}'` }
    if (sport === 'Basketball') {
      const q = clamp(Math.floor(elapsedMin / 15) + 1, 1, 4)
      const rem = 12 - (elapsedMin % 12)
      return { status: 'live', clock: `Q${q} ${String(rem).padStart(2, '0')}:24` }
    }
    if (sport === 'Football') {
      const q = clamp(Math.floor(elapsedMin / 22) + 1, 1, 4)
      return { status: 'live', clock: `Q${q} 08:15` }
    }
    if (sport === 'Hockey') {
      const p = clamp(Math.floor(elapsedMin / 25) + 1, 1, 3)
      return { status: 'live', clock: `P${p} 11:40` }
    }
    if (sport === 'Baseball') {
      const inn = clamp(Math.floor(elapsedMin / 18) + 1, 1, 9)
      return { status: 'live', clock: `Inn ${inn}` }
    }
    if (sport === 'Esports') return { status: 'live', clock: `Map ${1 + (hashFnv1a(seed) % 3)} · LIVE` }
    if (sport === 'Tennis') return { status: 'live', clock: `Set ${1 + (hashFnv1a(seed) % 3)} · LIVE` }
    return { status: 'live', clock: 'LIVE' }
  }

  if (validStart) {
    const diffMs = startMs - nowMs
    // If scheduled far in the past (> 5h ago) and provider still says prematch, skip stale fixture
    if (diffMs < -5 * 60 * 60 * 1000) return null
    if (diffMs <= 0) {
      // Recently kicked off within window — treat as starting-soon / live edge
      return { status: 'starting-soon', clock: 'Starting now' }
    }
    if (diffMs <= STARTING_SOON_WINDOW_MS) {
      const mins = Math.max(1, Math.round(diffMs / 60_000))
      const label = mins < 60 ? `In ${mins}m` : `In ${Math.floor(mins / 60)}h ${mins % 60}m`
      return { status: 'starting-soon', clock: label }
    }
    const d = new Date(startMs)
    const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
    const day = d.getUTCDate()
    const hh = String(d.getUTCHours()).padStart(2, '0')
    const mm = String(d.getUTCMinutes()).padStart(2, '0')
    return { status: 'upcoming', clock: `${month} ${day} · ${hh}:${mm} UTC` }
  }

  return { status: 'upcoming', clock: 'Scheduled' }
}

function teamStrength(name: string): number {
  const lower = name.toLowerCase()
  let boost = 0
  for (const famous of FAMOUS_TEAMS) {
    if (lower.includes(famous)) {
      boost += 0.08
      break
    }
  }
  return clamp(boost + unitHash(lower, 'str') * 0.18, 0, 0.28)
}

function estimateWinProbs(
  seed: string,
  sport: SportCategory,
  homeTeam: string,
  awayTeam: string,
  homeScore: number,
  awayScore: number,
): { home: number; draw?: number; away: number } {
  const homeAdvantage =
    sport === 'Soccer' || sport === 'Basketball' || sport === 'Football'
      ? 0.04
      : sport === 'Hockey'
        ? 0.035
        : 0.02
  const strengthDelta = teamStrength(homeTeam) - teamStrength(awayTeam)
  const seededLean = (unitHash(seed, 'lean') - 0.5) * 0.16
  const scoreScale = sport === 'Basketball' ? 0.018 : sport === 'Football' ? 0.025 : 0.11
  const scoreDelta = clamp((homeScore - awayScore) * scoreScale, -0.26, 0.26)

  const homeShare = clamp(0.5 + homeAdvantage + strengthDelta + seededLean + scoreDelta, 0.14, 0.84)

  if (sport === 'Soccer') {
    const draw = clamp(0.27 - Math.abs(homeShare - 0.5) * 0.24 + (unitHash(seed, 'draw') - 0.5) * 0.04, 0.17, 0.33)
    const rest = 1 - draw
    return {
      home: rest * homeShare,
      draw,
      away: rest * (1 - homeShare),
    }
  }

  return {
    home: homeShare,
    away: 1 - homeShare,
  }
}

// ============================================================================
// Market & SGP Prop Builders (Strict ~96.0% RTP)
// ============================================================================

interface RawMarketQuotes {
  moneyline?: { home?: number; draw?: number; away?: number; bookmaker?: string | null }
  spread?: { homeLine?: number; awayLine?: number; homeOdds?: number; awayOdds?: number; bookmaker?: string | null }
  total?: { line?: number; overOdds?: number; underOdds?: number; bookmaker?: string | null }
}

function defaultSpreadLine(sport: SportCategory, homeProb: number): number {
  const edge = homeProb - 0.5
  if (sport === 'Basketball') {
    const raw = -Math.round(edge * 28) - 0.5
    return clamp(raw, -14.5, 14.5)
  }
  if (sport === 'Football') {
    const raw = -Math.round(edge * 20) - 0.5
    return clamp(raw, -13.5, 13.5)
  }
  if (sport === 'Hockey' || sport === 'Baseball') return homeProb >= 0.5 ? -1.5 : 1.5
  if (sport === 'Esports') return homeProb >= 0.5 ? -1.5 : 1.5
  if (sport === 'Tennis') return homeProb >= 0.5 ? -2.5 : 2.5
  if (sport === 'Soccer') return homeProb >= 0.55 ? -0.5 : homeProb <= 0.45 ? 0.5 : -0.5
  return homeProb >= 0.5 ? -1.5 : 1.5
}

function defaultTotalLine(sport: SportCategory, seed: string): number {
  const jitter = unitHash(seed, 'tot')
  if (sport === 'Soccer') return jitter > 0.6 ? 2.5 : jitter > 0.25 ? 2.5 : 3.5
  if (sport === 'Basketball') return Math.round(212 + jitter * 24) + 0.5
  if (sport === 'Football') return Math.round(41 + jitter * 12) + 0.5
  if (sport === 'Hockey') return jitter > 0.45 ? 5.5 : 6.5
  if (sport === 'Baseball') return jitter > 0.5 ? 8.5 : 7.5
  if (sport === 'Esports') return 21.5
  if (sport === 'Tennis') return 22.5
  if (sport === 'MMA') return 2.5
  return 2.5
}

function formatSignedLine(line: number): string {
  return line > 0 ? `+${line}` : String(line)
}

function buildSgpProps(
  fixtureId: string,
  sport: SportCategory,
  homeTeam: string,
  awayTeam: string,
  homeProb: number,
  totalLine: number,
): MarketSelection[] {
  const shortHome = homeTeam.split(/\s+/).slice(-1)[0] || homeTeam
  const shortAway = awayTeam.split(/\s+/).slice(-1)[0] || awayTeam
  const makeProp = (
    key: string,
    label: string,
    shortLabel: string,
    prob: number,
    sgpCategory: string,
    sgpExclusiveGroup?: string,
  ): MarketSelection => {
    const safeProb = clamp(prob, 0.08, 0.85)
    const odds = priceFromProb(safeProb)
    return {
      id: `${fixtureId}:sgp-prop:${key}`,
      fixtureId,
      marketKind: 'sgp-prop',
      marketTitle: 'Same-Game Props',
      side: key,
      label,
      shortLabel,
      odds,
      prevOdds: prevOddsFor(`${fixtureId}:${key}`, odds),
      trueProb: safeProb,
      isEstimated: true,
      bookmaker: null,
      sgpCategory,
      sgpExclusiveGroup,
    }
  }

  const hBias = clamp(homeProb, 0.25, 0.78)
  const aBias = clamp(1 - homeProb, 0.22, 0.75)

  switch (sport) {
    case 'Soccer':
      return [
        makeProp('btts-yes', 'Both Teams to Score · Yes', 'BTTS Yes', 0.53, 'Goals', 'btts'),
        makeProp('btts-no', 'Both Teams to Score · No', 'BTTS No', 0.47, 'Goals', 'btts'),
        makeProp('first-goal-home', `${shortHome} Score First`, `${shortHome} 1st`, clamp(hBias * 0.92, 0.22, 0.72), 'First Event', 'first-goal'),
        makeProp('first-goal-away', `${shortAway} Score First`, `${shortAway} 1st`, clamp(aBias * 0.92, 0.2, 0.7), 'First Event', 'first-goal'),
        makeProp('corners-o95', 'Total Corners Over 9.5', 'Corners O9.5', 0.51, 'Match Pace', 'corners'),
        makeProp('ht-o15', '1st Half Over 1.5 Goals', '1H O1.5', 0.38, 'Half Markets', 'ht-goals'),
      ]
    case 'Basketball':
      return [
        makeProp('q1-home', `${shortHome} 1st Quarter Winner`, `${shortHome} Q1`, clamp(0.5 + (hBias - 0.5) * 0.7, 0.28, 0.74), 'Quarter', 'q1'),
        makeProp('q1-away', `${shortAway} 1st Quarter Winner`, `${shortAway} Q1`, clamp(0.5 + (aBias - 0.5) * 0.7, 0.26, 0.72), 'Quarter', 'q1'),
        makeProp('race-20-home', `${shortHome} First to 20 Pts`, `${shortHome} 20pt`, clamp(0.5 + (hBias - 0.5) * 0.55, 0.3, 0.7), 'Race', 'race20'),
        makeProp('threes-o25', 'Combined 3PM Over 25.5', '3PM O25.5', 0.49, 'Team Pace', 'threes'),
        makeProp('alt-tot-over', `Alt Total Over ${round2(totalLine + 6)}`, `O ${round2(totalLine + 6)}`, 0.34, 'Alt Totals', 'alt-tot'),
        makeProp('overtime-yes', 'Game Goes to Overtime', 'OT Yes', 0.085, 'Specials', 'ot'),
      ]
    case 'Esports':
      return [
        makeProp('pistol-home', `${shortHome} Pistol Round Winner`, `${shortHome} Pistol`, clamp(0.5 + (hBias - 0.5) * 0.45, 0.34, 0.66), 'Pistol Round Winner', 'pistol'),
        makeProp('pistol-away', `${shortAway} Pistol Round Winner`, `${shortAway} Pistol`, clamp(0.5 + (aBias - 0.5) * 0.45, 0.34, 0.66), 'Pistol Round Winner', 'pistol'),
        makeProp('first-blood-home', `${shortHome} First Blood`, `${shortHome} FB`, clamp(0.5 + (hBias - 0.5) * 0.5, 0.32, 0.68), 'First Blood', 'first-blood'),
        makeProp('first-blood-away', `${shortAway} First Blood`, `${shortAway} FB`, clamp(0.5 + (aBias - 0.5) * 0.5, 0.32, 0.68), 'First Blood', 'first-blood'),
        makeProp('map1-home', `${shortHome} Win Map 1`, `${shortHome} M1`, clamp(hBias * 0.96, 0.24, 0.78), 'Map Winner', 'map1'),
        makeProp('maps-o25', 'Series Goes 3 Maps (Over 2.5)', 'O 2.5 Maps', 0.44, 'Series Length', 'maps'),
      ]
    case 'Football':
      return [
        makeProp('1h-home', `${shortHome} 1st Half Leader`, `${shortHome} 1H`, clamp(0.5 + (hBias - 0.5) * 0.72, 0.26, 0.74), 'Half', '1h'),
        makeProp('1h-away', `${shortAway} 1st Half Leader`, `${shortAway} 1H`, clamp(0.5 + (aBias - 0.5) * 0.72, 0.26, 0.74), 'Half', '1h'),
        makeProp('tds-o55', 'Total Touchdowns Over 5.5', 'TDs O5.5', 0.48, 'Scoring', 'tds'),
        makeProp('both-20', 'Both Teams Score 20+ Pts', 'Both 20+', 0.45, 'Scoring', 'both20'),
        makeProp('first-td-home', `${shortHome} Score First TD`, `${shortHome} 1st TD`, clamp(hBias * 0.94, 0.25, 0.72), 'Opening', 'first-td'),
      ]
    case 'Hockey':
      return [
        makeProp('p1-home', `${shortHome} 1st Period Winner`, `${shortHome} P1`, clamp(hBias * 0.75, 0.22, 0.62), 'Period', 'p1'),
        makeProp('p1-away', `${shortAway} 1st Period Winner`, `${shortAway} P1`, clamp(aBias * 0.75, 0.2, 0.6), 'Period', 'p1'),
        makeProp('both-2g', 'Both Teams 2+ Goals', 'Both 2+G', 0.58, 'Goals', 'both2g'),
        makeProp('shots-o595', 'Total Shots on Goal Over 59.5', 'SOG O59.5', 0.5, 'Pace', 'sog'),
        makeProp('ot-yes', 'Game Goes to Overtime', 'OT Yes', 0.23, 'Specials', 'ot'),
      ]
    case 'Baseball':
      return [
        makeProp('f5-home', `${shortHome} First 5 Innings`, `${shortHome} F5`, clamp(0.5 + (hBias - 0.5) * 0.85, 0.28, 0.74), 'Innings', 'f5'),
        makeProp('f5-away', `${shortAway} First 5 Innings`, `${shortAway} F5`, clamp(0.5 + (aBias - 0.5) * 0.85, 0.26, 0.72), 'Innings', 'f5'),
        makeProp('yrfi', 'Run in 1st Inning (YRFI)', 'YRFI', 0.49, '1st Inning', 'rfi'),
        makeProp('nrfi', 'No Run 1st Inning (NRFI)', 'NRFI', 0.51, '1st Inning', 'rfi'),
        makeProp('ks-o155', 'Combined Strikeouts Over 15.5', 'Ks O15.5', 0.48, 'Pitching', 'ks'),
      ]
    case 'Tennis':
      return [
        makeProp('set1-home', `${shortHome} Win Set 1`, `${shortHome} S1`, clamp(hBias * 0.94, 0.22, 0.78), 'Set 1', 'set1'),
        makeProp('set1-away', `${shortAway} Win Set 1`, `${shortAway} S1`, clamp(aBias * 0.94, 0.22, 0.78), 'Set 1', 'set1'),
        makeProp('tiebreak-yes', 'Tiebreak Played in Match', 'Tiebreak', 0.36, 'Specials', 'tb'),
        makeProp('sets-o25', 'Match Goes to Deciding Set', 'Decider', 0.41, 'Sets', 'sets'),
      ]
    case 'Motorsport':
      return [
        makeProp('fastest-lap', `${shortHome} Fastest Lap`, 'Fastest Lap', clamp(hBias * 0.72, 0.18, 0.62), 'Pace', 'fl'),
        makeProp('safety-car', 'Safety Car Deployed · Yes', 'Safety Car', 0.58, 'Race Events', 'sc'),
        makeProp('margin-u5', 'Winning Margin Under 5.0s', 'Margin <5s', 0.44, 'Finish', 'margin'),
        makeProp('podium-both', 'Both Contenders Finish Podium', 'Both Podium', 0.48, 'Finish', 'podium'),
      ]
    case 'MMA':
      return [
        makeProp('inside-dist', 'Fight Ends Inside Distance', 'Finish', 0.58, 'Method', 'dist'),
        makeProp('goes-dist', 'Goes the Distance (Decision)', 'Decision', 0.42, 'Method', 'dist'),
        makeProp('r1-finish', 'Round 1 Finish', 'R1 Finish', 0.24, 'Round', 'r1'),
        makeProp('home-ko', `${shortHome} by KO/TKO or Sub`, `${shortHome} Finish`, clamp(hBias * 0.62, 0.16, 0.56), 'Fighter', 'fmethod'),
      ]
  }
}

function buildFixtureMarkets(
  fixtureId: string,
  sport: SportCategory,
  homeTeam: string,
  awayTeam: string,
  homeScore: number,
  awayScore: number,
  rawQuotes: RawMarketQuotes,
): { markets: FixtureMarkets; isEstimatedOdds: boolean; bookmakerTitle: string } {
  const est = estimateWinProbs(fixtureId, sport, homeTeam, awayTeam, homeScore, awayScore)
  const isSoccer = sport === 'Soccer'

  // 1. Moneyline / 1X2
  const realMlHome = rawQuotes.moneyline?.home && rawQuotes.moneyline.home > 1.01 ? rawQuotes.moneyline.home : 0
  const realMlAway = rawQuotes.moneyline?.away && rawQuotes.moneyline.away > 1.01 ? rawQuotes.moneyline.away : 0
  const realMlDraw = rawQuotes.moneyline?.draw && rawQuotes.moneyline.draw > 1.01 ? rawQuotes.moneyline.draw : 0
  const hasRealMl = realMlHome > 1 && realMlAway > 1 && (!isSoccer || realMlDraw > 1)

  const mlBook = hasRealMl ? rawQuotes.moneyline?.bookmaker || 'Live Book' : null
  let moneyline: MarketSelection[]

  if (hasRealMl) {
    const rawList = isSoccer ? [realMlHome, realMlDraw, realMlAway] : [realMlHome, realMlAway]
    const probs = deVigProbabilities(rawList)
    moneyline = isSoccer
      ? [
          {
            id: `${fixtureId}:moneyline:home`,
            fixtureId,
            marketKind: 'moneyline',
            marketTitle: '1X2',
            side: 'home',
            label: homeTeam,
            shortLabel: '1',
            odds: round2(realMlHome),
            prevOdds: prevOddsFor(`${fixtureId}:ml:h`, realMlHome),
            trueProb: probs[0],
            isEstimated: false,
            bookmaker: mlBook,
          },
          {
            id: `${fixtureId}:moneyline:draw`,
            fixtureId,
            marketKind: 'moneyline',
            marketTitle: '1X2',
            side: 'draw',
            label: 'Draw',
            shortLabel: 'X',
            odds: round2(realMlDraw),
            prevOdds: prevOddsFor(`${fixtureId}:ml:d`, realMlDraw),
            trueProb: probs[1],
            isEstimated: false,
            bookmaker: mlBook,
          },
          {
            id: `${fixtureId}:moneyline:away`,
            fixtureId,
            marketKind: 'moneyline',
            marketTitle: '1X2',
            side: 'away',
            label: awayTeam,
            shortLabel: '2',
            odds: round2(realMlAway),
            prevOdds: prevOddsFor(`${fixtureId}:ml:a`, realMlAway),
            trueProb: probs[2],
            isEstimated: false,
            bookmaker: mlBook,
          },
        ]
      : [
          {
            id: `${fixtureId}:moneyline:home`,
            fixtureId,
            marketKind: 'moneyline',
            marketTitle: sport === 'Esports' ? 'Match Winner' : 'Moneyline',
            side: 'home',
            label: homeTeam,
            shortLabel: '1',
            odds: round2(realMlHome),
            prevOdds: prevOddsFor(`${fixtureId}:ml:h`, realMlHome),
            trueProb: probs[0],
            isEstimated: false,
            bookmaker: mlBook,
          },
          {
            id: `${fixtureId}:moneyline:away`,
            fixtureId,
            marketKind: 'moneyline',
            marketTitle: sport === 'Esports' ? 'Match Winner' : 'Moneyline',
            side: 'away',
            label: awayTeam,
            shortLabel: '2',
            odds: round2(realMlAway),
            prevOdds: prevOddsFor(`${fixtureId}:ml:a`, realMlAway),
            trueProb: probs[1],
            isEstimated: false,
            bookmaker: mlBook,
          },
        ]
  } else {
    const hOdds = priceFromProb(est.home)
    const aOdds = priceFromProb(est.away)
    if (isSoccer && est.draw) {
      const dOdds = priceFromProb(est.draw)
      moneyline = [
        {
          id: `${fixtureId}:moneyline:home`,
          fixtureId,
          marketKind: 'moneyline',
          marketTitle: '1X2',
          side: 'home',
          label: homeTeam,
          shortLabel: '1',
          odds: hOdds,
          prevOdds: prevOddsFor(`${fixtureId}:ml:h`, hOdds),
          trueProb: est.home,
          isEstimated: true,
          bookmaker: null,
        },
        {
          id: `${fixtureId}:moneyline:draw`,
          fixtureId,
          marketKind: 'moneyline',
          marketTitle: '1X2',
          side: 'draw',
          label: 'Draw',
          shortLabel: 'X',
          odds: dOdds,
          prevOdds: prevOddsFor(`${fixtureId}:ml:d`, dOdds),
          trueProb: est.draw,
          isEstimated: true,
          bookmaker: null,
        },
        {
          id: `${fixtureId}:moneyline:away`,
          fixtureId,
          marketKind: 'moneyline',
          marketTitle: '1X2',
          side: 'away',
          label: awayTeam,
          shortLabel: '2',
          odds: aOdds,
          prevOdds: prevOddsFor(`${fixtureId}:ml:a`, aOdds),
          trueProb: est.away,
          isEstimated: true,
          bookmaker: null,
        },
      ]
    } else {
      moneyline = [
        {
          id: `${fixtureId}:moneyline:home`,
          fixtureId,
          marketKind: 'moneyline',
          marketTitle: sport === 'Esports' ? 'Match Winner' : 'Moneyline',
          side: 'home',
          label: homeTeam,
          shortLabel: '1',
          odds: hOdds,
          prevOdds: prevOddsFor(`${fixtureId}:ml:h`, hOdds),
          trueProb: est.home,
          isEstimated: true,
          bookmaker: null,
        },
        {
          id: `${fixtureId}:moneyline:away`,
          fixtureId,
          marketKind: 'moneyline',
          marketTitle: sport === 'Esports' ? 'Match Winner' : 'Moneyline',
          side: 'away',
          label: awayTeam,
          shortLabel: '2',
          odds: aOdds,
          prevOdds: prevOddsFor(`${fixtureId}:ml:a`, aOdds),
          trueProb: est.away,
          isEstimated: true,
          bookmaker: null,
        },
      ]
    }
  }

  const effectiveHomeProb = moneyline[0]?.trueProb ?? est.home

  // 2. Spread / Handicap
  const hasRealSpread =
    Boolean(rawQuotes.spread?.homeOdds && rawQuotes.spread.homeOdds > 1.01) &&
    Boolean(rawQuotes.spread?.awayOdds && rawQuotes.spread.awayOdds > 1.01)
  const spTitle =
    sport === 'Hockey'
      ? 'Puck Line'
      : sport === 'Baseball'
        ? 'Run Line'
        : sport === 'Esports'
          ? 'Map Handicap'
          : 'Spread'
  const spHomeLine = rawQuotes.spread?.homeLine ?? defaultSpreadLine(sport, effectiveHomeProb)
  const spAwayLine = rawQuotes.spread?.awayLine ?? (spHomeLine === 0 ? 0 : -spHomeLine)
  const spHomeOdds = hasRealSpread
    ? round2(rawQuotes.spread!.homeOdds!)
    : priceFromProb(clamp(0.5 + (unitHash(fixtureId, 'sp') - 0.5) * 0.08, 0.42, 0.58))
  const spAwayOdds = hasRealSpread
    ? round2(rawQuotes.spread!.awayOdds!)
    : priceFromProb(clamp(1 - STRICT_BOOK_RTP / spHomeOdds, 0.42, 0.58))
  const spProbs = deVigProbabilities([spHomeOdds, spAwayOdds])

  const spread: MarketSelection[] = [
    {
      id: `${fixtureId}:spread:home`,
      fixtureId,
      marketKind: 'spread',
      marketTitle: spTitle,
      side: 'home',
      label: `${homeTeam} ${formatSignedLine(spHomeLine)}`,
      shortLabel: formatSignedLine(spHomeLine),
      line: spHomeLine,
      odds: spHomeOdds,
      prevOdds: prevOddsFor(`${fixtureId}:sp:h`, spHomeOdds),
      trueProb: spProbs[0],
      isEstimated: !hasRealSpread,
      bookmaker: hasRealSpread ? rawQuotes.spread?.bookmaker || mlBook : null,
    },
    {
      id: `${fixtureId}:spread:away`,
      fixtureId,
      marketKind: 'spread',
      marketTitle: spTitle,
      side: 'away',
      label: `${awayTeam} ${formatSignedLine(spAwayLine)}`,
      shortLabel: formatSignedLine(spAwayLine),
      line: spAwayLine,
      odds: spAwayOdds,
      prevOdds: prevOddsFor(`${fixtureId}:sp:a`, spAwayOdds),
      trueProb: spProbs[1],
      isEstimated: !hasRealSpread,
      bookmaker: hasRealSpread ? rawQuotes.spread?.bookmaker || mlBook : null,
    },
  ]

  // 3. Over / Under Totals
  const hasRealTotal =
    Boolean(rawQuotes.total?.overOdds && rawQuotes.total.overOdds > 1.01) &&
    Boolean(rawQuotes.total?.underOdds && rawQuotes.total.underOdds > 1.01)
  const totTitle =
    sport === 'Soccer' || sport === 'Hockey'
      ? 'Total Goals'
      : sport === 'Baseball'
        ? 'Total Runs'
        : sport === 'Esports'
          ? 'Total Rounds'
          : 'Total Points'
  const totLine = rawQuotes.total?.line ?? defaultTotalLine(sport, fixtureId)
  const overOdds = hasRealTotal
    ? round2(rawQuotes.total!.overOdds!)
    : priceFromProb(clamp(0.5 + (unitHash(fixtureId, 'ou') - 0.5) * 0.08, 0.42, 0.58))
  const underOdds = hasRealTotal
    ? round2(rawQuotes.total!.underOdds!)
    : priceFromProb(clamp(1 - STRICT_BOOK_RTP / overOdds, 0.42, 0.58))
  const totProbs = deVigProbabilities([overOdds, underOdds])

  const total: MarketSelection[] = [
    {
      id: `${fixtureId}:total:over`,
      fixtureId,
      marketKind: 'total',
      marketTitle: totTitle,
      side: 'over',
      label: `Over ${totLine}`,
      shortLabel: `O ${totLine}`,
      line: totLine,
      odds: overOdds,
      prevOdds: prevOddsFor(`${fixtureId}:ou:o`, overOdds),
      trueProb: totProbs[0],
      isEstimated: !hasRealTotal,
      bookmaker: hasRealTotal ? rawQuotes.total?.bookmaker || mlBook : null,
    },
    {
      id: `${fixtureId}:total:under`,
      fixtureId,
      marketKind: 'total',
      marketTitle: totTitle,
      side: 'under',
      label: `Under ${totLine}`,
      shortLabel: `U ${totLine}`,
      line: totLine,
      odds: underOdds,
      prevOdds: prevOddsFor(`${fixtureId}:ou:u`, underOdds),
      trueProb: totProbs[1],
      isEstimated: !hasRealTotal,
      bookmaker: hasRealTotal ? rawQuotes.total?.bookmaker || mlBook : null,
    },
  ]

  // 4. Deterministic Same-Game Parlay Props
  const sgpProps = buildSgpProps(fixtureId, sport, homeTeam, awayTeam, effectiveHomeProb, totLine)

  const hasAnyRealOdds = hasRealMl || hasRealSpread || hasRealTotal
  const bookmakers = Array.from(
    new Set(
      [rawQuotes.moneyline?.bookmaker, rawQuotes.spread?.bookmaker, rawQuotes.total?.bookmaker]
        .filter((b): b is string => Boolean(b))
        .map(formatBookmakerName),
    ),
  )

  return {
    markets: { moneyline, spread, total, sgpProps },
    isEstimatedOdds: !hasAnyRealOdds,
    bookmakerTitle: hasAnyRealOdds ? bookmakers.slice(0, 2).join(' · ') || 'Live Book' : 'GamPo Est.',
  }
}

// ============================================================================
// Provider-Specific Adapters (Matching server/sportsbookProviderProxy.js)
// ============================================================================

function teamNameFromObject(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim() || fallback
  const rec = asRecord(value)
  if (!rec) return fallback
  const names = asRecord(rec.names)
  return (
    asString(names?.long) ||
    asString(names?.medium) ||
    asString(rec.displayName) ||
    asString(rec.name) ||
    asString(rec.teamName) ||
    asString(rec.long) ||
    asString(rec.medium) ||
    asString(rec.short) ||
    asString(rec.teamID) ||
    fallback
  )
}

function normalizeSportsGameOddsEvent(raw: unknown, nowMs: number): SportsFixture | null {
  const event = asRecord(raw)
  if (!event) return null

  const teams = asRecord(event.teams)
  const homeObj = teams?.home ?? event.homeTeam
  const awayObj = teams?.away ?? event.awayTeam
  const homeTeam = teamNameFromObject(homeObj)
  const awayTeam = teamNameFromObject(awayObj)
  if (!homeTeam || !awayTeam || homeTeam === awayTeam) return null

  const statusObj = asRecord(event.status)
  const rawState: 'live' | 'prematch' | 'finished' =
    statusObj?.ended || statusObj?.finalized
      ? 'finished'
      : statusObj?.started
        ? 'live'
        : 'prematch'

  const commenceTime =
    asString(statusObj?.startsAt) ||
    asString(event.startsAt) ||
    asString(event.startTime) ||
    new Date(nowMs + 2 * 3600_000).toISOString()

  const league = asString(event.leagueID) || 'US Pro League'
  const sport = mapSportCategory(`${asString(event.sportID)} ${league}`)
  const eventId = asString(event.eventID || event.id) || slugify(`${homeTeam}-${awayTeam}-${commenceTime}`)
  const fixtureId = `sgo-${slugify(eventId)}`

  const derived = deriveStatusAndClock(rawState, commenceTime, sport, null, fixtureId, nowMs)
  if (!derived) return null

  const scoreObj = asRecord(event.score)
  const homeScore = Math.max(0, Math.floor(asFiniteNumber(scoreObj?.home) ?? 0))
  const awayScore = Math.max(0, Math.floor(asFiniteNumber(scoreObj?.away) ?? 0))

  // Parse SportsGameOdds odds map: `points-home-game-ml-home`, `...sp-home`, `...ou-over`
  const mlHomeList: number[] = []
  const mlAwayList: number[] = []
  const mlDrawList: number[] = []
  const spHomeList: { odds: number; line?: number }[] = []
  const spAwayList: { odds: number; line?: number }[] = []
  const ouOverList: { odds: number; line?: number }[] = []
  const ouUnderList: { odds: number; line?: number }[] = []
  const books = new Set<string>()

  const oddsRec = asRecord(event.odds)
  if (oddsRec) {
    for (const [oddId, oddVal] of Object.entries(oddsRec)) {
      const parts = oddId.split('-')
      if (parts.length < 5) continue
      const sideID = parts[parts.length - 1]
      const betTypeID = parts[parts.length - 2]
      const periodID = parts[parts.length - 3]
      if (periodID !== 'game') continue

      const byBookmaker = asRecord(asRecord(oddVal)?.byBookmaker)
      if (!byBookmaker) continue

      for (const [bmId, entryVal] of Object.entries(byBookmaker)) {
        const entry = asRecord(entryVal)
        if (!entry || entry.available === false) continue
        const dec = americanOrDecimalToDecimal(entry.odds)
        if (dec <= 1.01) continue
        books.add(bmId)

        if (betTypeID === 'ml' || betTypeID === 'ml3way') {
          if (sideID === 'home') mlHomeList.push(dec)
          else if (sideID === 'away') mlAwayList.push(dec)
          else if (sideID === 'draw') mlDrawList.push(dec)
        } else if (betTypeID === 'sp') {
          const line = asFiniteNumber(entry.spread) ?? undefined
          if (sideID === 'home') spHomeList.push({ odds: dec, line })
          else if (sideID === 'away') spAwayList.push({ odds: dec, line })
        } else if (betTypeID === 'ou') {
          const line = asFiniteNumber(entry.overUnder) ?? undefined
          if (sideID === 'over') ouOverList.push({ odds: dec, line })
          else if (sideID === 'under') ouUnderList.push({ odds: dec, line })
        }
      }
    }
  }

  const avg = (nums: number[]): number | undefined =>
    nums.length ? round2(nums.reduce((a, b) => a + b, 0) / nums.length) : undefined

  const bookLabel = [...books].slice(0, 2).map(formatBookmakerName).join(' · ') || 'SportsGameOdds'
  const rawQuotes: RawMarketQuotes = {
    moneyline:
      mlHomeList.length && mlAwayList.length
        ? { home: avg(mlHomeList), away: avg(mlAwayList), draw: avg(mlDrawList), bookmaker: bookLabel }
        : undefined,
    spread:
      spHomeList.length && spAwayList.length
        ? {
            homeOdds: avg(spHomeList.map((s) => s.odds)),
            awayOdds: avg(spAwayList.map((s) => s.odds)),
            homeLine: spHomeList.find((s) => s.line !== undefined)?.line,
            awayLine: spAwayList.find((s) => s.line !== undefined)?.line,
            bookmaker: bookLabel,
          }
        : undefined,
    total:
      ouOverList.length && ouUnderList.length
        ? {
            overOdds: avg(ouOverList.map((t) => t.odds)),
            underOdds: avg(ouUnderList.map((t) => t.odds)),
            line: ouOverList.find((t) => t.line !== undefined)?.line ?? ouUnderList.find((t) => t.line !== undefined)?.line,
            bookmaker: bookLabel,
          }
        : undefined,
  }

  const built = buildFixtureMarkets(fixtureId, sport, homeTeam, awayTeam, homeScore, awayScore, rawQuotes)
  const providerMarquee = asFiniteNumber(asRecord(event.marquee)?.score)

  const homeRec = asRecord(homeObj)
  const awayRec = asRecord(awayObj)

  return {
    id: fixtureId,
    sport,
    league,
    region: asString(event.sportID) || 'US Pro',
    homeTeam,
    awayTeam,
    homeLogo: safeImageUrl(homeRec?.logo, homeRec?.image),
    awayLogo: safeImageUrl(awayRec?.logo, awayRec?.image),
    commenceTime,
    status: derived.status,
    clock: derived.clock,
    homeScore,
    awayScore,
    source: 'sportsGameOdds',
    isRealEvent: true,
    isEstimatedOdds: built.isEstimatedOdds,
    bookmakerTitle: built.bookmakerTitle,
    marqueeScore: scoreMarquee(sport, league, homeTeam, awayTeam, providerMarquee),
    markets: built.markets,
  }
}

function normalizePandaScoreMatch(raw: unknown, nowMs: number): SportsFixture | null {
  const match = asRecord(raw)
  if (!match) return null

  const opponents = Array.isArray(match.opponents) ? match.opponents : []
  const extracted = opponents
    .map((entry) => {
      const rec = asRecord(entry)
      const opp = asRecord(rec?.opponent)
      return {
        name: asString(opp?.name || rec?.name),
        logo: safeImageUrl(opp?.image_url, opp?.logo, rec?.image_url),
      }
    })
    .filter((o) => o.name.length > 0)

  let homeTeam = extracted[0]?.name || ''
  let awayTeam = extracted[1]?.name || ''
  if (!homeTeam || !awayTeam) {
    const split = asString(match.name)
      .split(/\s+(?:vs\.?|versus)\s+/i)
      .map((p) => p.trim())
      .filter(Boolean)
    if (split.length >= 2) {
      homeTeam = homeTeam || split[0]
      awayTeam = awayTeam || split[1]
    }
  }
  if (!homeTeam || !awayTeam || homeTeam === awayTeam) return null

  const rawStatus = asString(match.status).toLowerCase()
  const rawState: 'live' | 'prematch' | 'finished' =
    rawStatus === 'running'
      ? 'live'
      : rawStatus === 'finished' || rawStatus === 'canceled' || rawStatus === 'cancelled'
        ? 'finished'
        : 'prematch'

  const commenceTime =
    asString(match.begin_at) || asString(match.scheduled_at) || new Date(nowMs + 3 * 3600_000).toISOString()

  const videogame = asRecord(match.videogame)
  const gameName = asString(videogame?.name || videogame?.slug)
  const leagueRaw = asString(asRecord(match.league)?.name) || asString(asRecord(match.serie)?.full_name) || 'Esports Pro'
  const league = gameName && !leagueRaw.toLowerCase().includes(gameName.toLowerCase()) ? `${gameName} · ${leagueRaw}` : leagueRaw

  const idToken = asString(match.id) || slugify(`${homeTeam}-${awayTeam}-${commenceTime}`)
  const fixtureId = `ps-${slugify(idToken)}`

  const derived = deriveStatusAndClock(rawState, commenceTime, 'Esports', null, fixtureId, nowMs)
  if (!derived) return null

  const built = buildFixtureMarkets(fixtureId, 'Esports', homeTeam, awayTeam, 0, 0, {})
  const providerMarquee = asFiniteNumber(asRecord(match.marquee)?.score)

  return {
    id: fixtureId,
    sport: 'Esports',
    league,
    region: gameName || 'Esports',
    homeTeam,
    awayTeam,
    homeLogo: extracted[0]?.logo ?? null,
    awayLogo: extracted[1]?.logo ?? null,
    commenceTime,
    status: derived.status,
    clock: derived.clock,
    homeScore: 0,
    awayScore: 0,
    source: 'pandascore',
    isRealEvent: true,
    isEstimatedOdds: true,
    bookmakerTitle: 'GamPo Est.',
    marqueeScore: scoreMarquee('Esports', league, homeTeam, awayTeam, providerMarquee),
    markets: built.markets,
  }
}

function buildApiFootballOddsLookup(rawOdds: unknown[]): Map<string, { home?: number; draw?: number; away?: number; bookmaker: string }> {
  const map = new Map<string, { home?: number; draw?: number; away?: number; bookmaker: string }>()
  for (const item of rawOdds) {
    const entry = asRecord(item)
    const fixtureObj = asRecord(entry?.fixture)
    const nestedFixture = asRecord(fixtureObj?.fixture)
    const fixtureId = asString(fixtureObj?.id ?? nestedFixture?.id)
    if (!fixtureId) continue

    const homes: number[] = []
    const draws: number[] = []
    const aways: number[] = []
    const books: string[] = []

    const bookmakers = Array.isArray(entry?.bookmakers) ? entry.bookmakers : []
    for (const bmRaw of bookmakers) {
      const bm = asRecord(bmRaw)
      const bets = Array.isArray(bm?.bets) ? bm.bets : []
      const winnerBet = bets.find((bRaw) => {
        const b = asRecord(bRaw)
        return b?.id === 1 || /match winner|winner|1x2/i.test(asString(b?.name))
      })
      const betRec = asRecord(winnerBet)
      const values = Array.isArray(betRec?.values) ? betRec.values : []
      let foundInBook = false
      for (const valRaw of values) {
        const val = asRecord(valRaw)
        const label = asString(val?.value).toLowerCase()
        const odd = americanOrDecimalToDecimal(val?.odd)
        if (odd <= 1.01) continue
        if (label === 'home') {
          homes.push(odd)
          foundInBook = true
        } else if (label === 'draw') {
          draws.push(odd)
          foundInBook = true
        } else if (label === 'away') {
          aways.push(odd)
          foundInBook = true
        }
      }
      if (foundInBook) {
        const bmName = asString(bm?.name || bm?.title || bm?.key)
        if (bmName) books.push(formatBookmakerName(bmName))
      }
    }

    const avg = (list: number[]) => (list.length ? round2(list.reduce((a, b) => a + b, 0) / list.length) : undefined)
    if (homes.length && aways.length) {
      map.set(fixtureId, {
        home: avg(homes),
        draw: avg(draws),
        away: avg(aways),
        bookmaker: [...new Set(books)].slice(0, 2).join(' · ') || 'API-Football Book',
      })
    }
  }
  return map
}

function normalizeApiFootballFixture(
  raw: unknown,
  oddsLookup: Map<string, { home?: number; draw?: number; away?: number; bookmaker: string }>,
  nowMs: number,
): SportsFixture | null {
  const item = asRecord(raw)
  if (!item) return null

  const fixtureObj = asRecord(item.fixture)
  const teamsObj = asRecord(item.teams)
  const homeObj = asRecord(teamsObj?.home)
  const awayObj = asRecord(teamsObj?.away)

  const homeTeam = asString(homeObj?.name)
  const awayTeam = asString(awayObj?.name)
  if (!homeTeam || !awayTeam || homeTeam === awayTeam) return null

  const shortStatus = asString(asRecord(fixtureObj?.status)?.short).toUpperCase()
  const rawState: 'live' | 'prematch' | 'finished' =
    ['1H', '2H', 'HT', 'ET', 'BT', 'P', 'LIVE', 'INT'].includes(shortStatus)
      ? 'live'
      : ['FT', 'AET', 'PEN', 'CANC', 'ABD', 'PST', 'AWD', 'WO'].includes(shortStatus)
        ? 'finished'
        : 'prematch'

  const commenceTime = asString(fixtureObj?.date) || new Date(nowMs + 4 * 3600_000).toISOString()
  const rawId = asString(fixtureObj?.id) || slugify(`${homeTeam}-${awayTeam}-${commenceTime}`)
  const fixtureId = `af-${slugify(rawId)}`

  const rawClock = shortStatus === 'HT' ? 'HT' : shortStatus === 'ET' ? 'ET' : null
  const derived = deriveStatusAndClock(rawState, commenceTime, 'Soccer', rawClock, fixtureId, nowMs)
  if (!derived) return null

  const goalsObj = asRecord(item.goals)
  const homeScore = Math.max(0, Math.floor(asFiniteNumber(goalsObj?.home) ?? 0))
  const awayScore = Math.max(0, Math.floor(asFiniteNumber(goalsObj?.away) ?? 0))

  const oddsEntry = oddsLookup.get(rawId)
  const built = buildFixtureMarkets(fixtureId, 'Soccer', homeTeam, awayTeam, homeScore, awayScore, {
    moneyline: oddsEntry,
  })

  const leagueObj = asRecord(item.league)
  const league = asString(leagueObj?.name) || 'International Soccer'
  const region = asString(leagueObj?.country) || 'World'
  const providerMarquee = asFiniteNumber(asRecord(item.marquee)?.score)

  return {
    id: fixtureId,
    sport: 'Soccer',
    league,
    region,
    homeTeam,
    awayTeam,
    homeLogo: safeImageUrl(homeObj?.logo),
    awayLogo: safeImageUrl(awayObj?.logo),
    commenceTime,
    status: derived.status,
    clock: derived.clock,
    homeScore,
    awayScore,
    source: 'apiFootball',
    isRealEvent: true,
    isEstimatedOdds: built.isEstimatedOdds,
    bookmakerTitle: built.bookmakerTitle,
    marqueeScore: scoreMarquee('Soccer', `${region} ${league}`, homeTeam, awayTeam, providerMarquee),
    markets: built.markets,
  }
}

function normalizeApiSportsMultiSport(raw: unknown, nowMs: number): SportsFixture | null {
  const item = asRecord(raw)
  if (!item) return null

  const apiSport = asString(item._gampoApiSport) || 'sport'
  const sport = mapSportCategory(apiSport)
  const isF1 = apiSport === 'formula-1'
  const isMma = apiSport === 'mma'

  const teamsObj = asRecord(item.teams)
  const fightersObj = asRecord(item.fighters)
  const raceObj = asRecord(item.race)
  const gameObj = asRecord(item.game)
  const fightObj = asRecord(item.fight)

  const homeTeam = isF1
    ? teamNameFromObject(item.competition, asString(raceObj?.name || item.type) || 'Grand Prix')
    : isMma
      ? teamNameFromObject(fightersObj?.first ?? item.fighter_1 ?? item.home)
      : teamNameFromObject(teamsObj?.home ?? item.home ?? item.homeTeam)

  const awayTeam = isF1
    ? teamNameFromObject(item.circuit, asString(asRecord(item.country)?.name) || 'Field')
    : isMma
      ? teamNameFromObject(fightersObj?.second ?? item.fighter_2 ?? item.away)
      : teamNameFromObject(teamsObj?.away ?? item.away ?? item.awayTeam)

  if (!homeTeam || !awayTeam || homeTeam === awayTeam) return null

  const statusNode = item.status ?? gameObj?.status ?? raceObj?.status
  const statusText =
    typeof statusNode === 'string'
      ? statusNode.toUpperCase()
      : `${asString(asRecord(statusNode)?.short)} ${asString(asRecord(statusNode)?.long)} ${asString(asRecord(statusNode)?.status)}`.toUpperCase()

  const rawState: 'live' | 'prematch' | 'finished' =
    ['1H', '2H', 'Q1', 'Q2', 'Q3', 'Q4', 'HT', 'OT', 'LIVE', 'IN PLAY', 'IN_PLAY', 'P1', 'P2', 'P3'].some((tok) =>
      statusText.includes(tok),
    )
      ? 'live'
      : ['FT', 'AET', 'ENDED', 'FINISHED', 'FINAL', 'CLOSED', 'CANC', 'POST', 'COMPLETED'].some((tok) =>
            statusText.includes(tok),
          )
        ? 'finished'
        : 'prematch'

  const gameDate = asRecord(gameObj?.date)
  const commenceTime =
    asString(item.date) ||
    asString(gameDate?.date) ||
    asString(raceObj?.date) ||
    asString(fightObj?.date) ||
    new Date(nowMs + 5 * 3600_000).toISOString()

  const rawId = asString(item.id ?? gameObj?.id ?? raceObj?.id ?? fightObj?.id) || slugify(`${homeTeam}-${awayTeam}`)
  const fixtureId = `afms-${slugify(apiSport)}-${slugify(rawId)}`

  const derived = deriveStatusAndClock(rawState, commenceTime, sport, null, fixtureId, nowMs)
  if (!derived) return null

  const scoresObj = asRecord(item.scores)
  const scoreObj = asRecord(item.score)
  const homeScore = Math.max(
    0,
    Math.floor(
      asFiniteNumber(asRecord(scoresObj?.home)?.total ?? scoresObj?.home ?? scoreObj?.home) ?? 0,
    ),
  )
  const awayScore = Math.max(
    0,
    Math.floor(
      asFiniteNumber(asRecord(scoresObj?.away)?.total ?? scoresObj?.away ?? scoreObj?.away) ?? 0,
    ),
  )

  const league =
    asString(asRecord(item.league)?.name) ||
    asString(asRecord(item.competition)?.name) ||
    asString(asRecord(item.championship)?.name) ||
    `${sport} Pro`
  const region =
    asString(asRecord(item.country)?.name) ||
    asString(asRecord(item.league)?.country) ||
    asString(asRecord(asRecord(item.competition)?.location)?.country) ||
    'International'

  const built = buildFixtureMarkets(fixtureId, sport, homeTeam, awayTeam, homeScore, awayScore, {})
  const providerMarquee = asFiniteNumber(asRecord(item.marquee)?.score)

  const homeRec = asRecord(teamsObj?.home ?? item.home ?? item.homeTeam ?? fightersObj?.first)
  const awayRec = asRecord(teamsObj?.away ?? item.away ?? item.awayTeam ?? fightersObj?.second)

  return {
    id: fixtureId,
    sport,
    league,
    region,
    homeTeam,
    awayTeam,
    homeLogo: safeImageUrl(homeRec?.logo, homeRec?.image),
    awayLogo: safeImageUrl(awayRec?.logo, awayRec?.image),
    commenceTime,
    status: derived.status,
    clock: derived.clock,
    homeScore,
    awayScore,
    source: 'apiFootball',
    isRealEvent: true,
    isEstimatedOdds: true,
    bookmakerTitle: 'GamPo Est.',
    marqueeScore: scoreMarquee(sport, league, homeTeam, awayTeam, providerMarquee),
    markets: built.markets,
  }
}

// ============================================================================
// Deduplication, Ranking & Blending
// ============================================================================

function canonicalMergeKey(fixture: SportsFixture): string {
  const teams = [normalizeTeamKey(fixture.homeTeam), normalizeTeamKey(fixture.awayTeam)].sort()
  const ms = Date.parse(fixture.commenceTime)
  const bucket = Number.isFinite(ms) ? Math.floor(ms / (2 * 3600_000)) : 0
  return `${fixture.sport}:${teams.join('|')}:${bucket}`
}

function rankingTier(fixture: SportsFixture): number {
  if (!fixture.isRealEvent) return 0
  if (!fixture.isEstimatedOdds && fixture.status === 'live') return 4
  if (!fixture.isEstimatedOdds) return 3
  if (fixture.status === 'live') return 2
  return 1
}

function statusRank(status: FixtureStatus): number {
  if (status === 'live') return 3
  if (status === 'starting-soon') return 2
  return 1
}

export function rankFixtures(fixtures: readonly SportsFixture[]): SportsFixture[] {
  return [...fixtures].sort((a, b) => {
    const tierDiff = rankingTier(b) - rankingTier(a)
    if (tierDiff !== 0) return tierDiff

    const mqDiff = b.marqueeScore - a.marqueeScore
    if (mqDiff !== 0) return mqDiff

    const statusDiff = statusRank(b.status) - statusRank(a.status)
    if (statusDiff !== 0) return statusDiff

    const timeA = Date.parse(a.commenceTime) || Number.MAX_SAFE_INTEGER
    const timeB = Date.parse(b.commenceTime) || Number.MAX_SAFE_INTEGER
    if (timeA !== timeB) return timeA - timeB

    return a.id.localeCompare(b.id)
  })
}

function deduplicateFixtures(fixtures: readonly SportsFixture[]): SportsFixture[] {
  const byKey = new Map<string, SportsFixture>()
  for (const fixture of fixtures) {
    const key = canonicalMergeKey(fixture)
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, fixture)
      continue
    }

    // Prefer real bookmaker-priced fixture; enrich logos/scores from duplicate
    const preferIncoming =
      rankingTier(fixture) > rankingTier(existing) ||
      (rankingTier(fixture) === rankingTier(existing) && fixture.marqueeScore > existing.marqueeScore)

    const primary = preferIncoming ? fixture : existing
    const secondary = preferIncoming ? existing : fixture

    byKey.set(key, {
      ...primary,
      homeLogo: primary.homeLogo ?? secondary.homeLogo,
      awayLogo: primary.awayLogo ?? secondary.awayLogo,
      homeScore: primary.homeScore || secondary.homeScore,
      awayScore: primary.awayScore || secondary.awayScore,
      marqueeScore: Math.max(primary.marqueeScore, secondary.marqueeScore),
    })
  }
  return [...byKey.values()]
}

// ============================================================================
// Offline / Empty-Feed Synthetic Fallback Slate (ONLY used when feed = 0)
// ============================================================================

interface FallbackSeed {
  id: string
  sport: SportCategory
  league: string
  region: string
  homeTeam: string
  awayTeam: string
  status: FixtureStatus
  offsetMin: number
  clock: string
  homeScore: number
  awayScore: number
  marqueeScore: number
}

export const ESPORTS_SHOWCASE_SEEDS: readonly FallbackSeed[] = [
  { id: 'sim-esp-cs2-1', sport: 'Esports', league: 'CS2 Majors · PGL Major', region: 'CS2', homeTeam: 'NAVI', awayTeam: 'Vitality', status: 'live', offsetMin: -42, clock: 'Map 2 · R20', homeScore: 11, awayScore: 9, marqueeScore: 91 },
  { id: 'sim-esp-cs2-2', sport: 'Esports', league: 'CS2 Majors · IEM Katowice', region: 'CS2', homeTeam: 'FaZe', awayTeam: 'Spirit', status: 'live', offsetMin: -28, clock: 'Map 1 · R16', homeScore: 8, awayScore: 7, marqueeScore: 89 },
  { id: 'sim-esp-lol-1', sport: 'Esports', league: 'LoL LCK / Worlds', region: 'LoL', homeTeam: 'T1', awayTeam: 'Gen.G', status: 'live', offsetMin: -54, clock: 'Game 2 · 24:15', homeScore: 1, awayScore: 0, marqueeScore: 93 },
  { id: 'sim-esp-lol-2', sport: 'Esports', league: 'LoL LCK / Worlds', region: 'LoL', homeTeam: 'BLG', awayTeam: 'G2', status: 'starting-soon', offsetMin: 35, clock: 'In 35m', homeScore: 0, awayScore: 0, marqueeScore: 87 },
  { id: 'sim-esp-val-1', sport: 'Esports', league: 'Valorant VCT Masters', region: 'Valorant', homeTeam: 'Sentinels', awayTeam: 'Fnatic', status: 'live', offsetMin: -36, clock: 'Map 2 · R16', homeScore: 9, awayScore: 6, marqueeScore: 88 },
  { id: 'sim-esp-val-2', sport: 'Esports', league: 'Valorant VCT Champions', region: 'Valorant', homeTeam: 'Paper Rex', awayTeam: 'Heretics', status: 'starting-soon', offsetMin: 75, clock: 'In 1h 15m', homeScore: 0, awayScore: 0, marqueeScore: 85 },
]

const FALLBACK_SEEDS: readonly FallbackSeed[] = [
  { id: 'sim-soc-1', sport: 'Soccer', league: 'Champions Cup Sim', region: 'Europe', homeTeam: 'Madrid Blancos', awayTeam: 'London Gunners', status: 'live', offsetMin: -62, clock: "62'", homeScore: 2, awayScore: 1, marqueeScore: 92 },
  { id: 'sim-soc-2', sport: 'Soccer', league: 'Premier Arena Sim', region: 'England', homeTeam: 'Manchester Sky', awayTeam: 'Merseyside Reds', status: 'live', offsetMin: -38, clock: "38'", homeScore: 1, awayScore: 1, marqueeScore: 88 },
  { id: 'sim-soc-3', sport: 'Soccer', league: 'Continental Liga Sim', region: 'Europe', homeTeam: 'Bavaria Munich', awayTeam: 'Milano Nerazzurri', status: 'starting-soon', offsetMin: 45, clock: 'In 45m', homeScore: 0, awayScore: 0, marqueeScore: 84 },
  { id: 'sim-bball-1', sport: 'Basketball', league: 'Pro Hoops Sim', region: 'USA', homeTeam: 'Boston Shamrocks', awayTeam: 'LA Gold', status: 'live', offsetMin: -75, clock: 'Q3 05:18', homeScore: 84, awayScore: 81, marqueeScore: 90 },
  { id: 'sim-bball-2', sport: 'Basketball', league: 'Pro Hoops Sim', region: 'USA', homeTeam: 'Denver Peaks', awayTeam: 'Bay Splash', status: 'starting-soon', offsetMin: 75, clock: 'In 1h 15m', homeScore: 0, awayScore: 0, marqueeScore: 82 },
  ...ESPORTS_SHOWCASE_SEEDS,
  { id: 'sim-nfl-1', sport: 'Football', league: 'Gridiron Pro Sim', region: 'USA', homeTeam: 'Kansas Arrows', awayTeam: 'Philly Talons', status: 'upcoming', offsetMin: 480, clock: 'Tonight', homeScore: 0, awayScore: 0, marqueeScore: 85 },
  { id: 'sim-nhl-1', sport: 'Hockey', league: 'Ice Pro League Sim', region: 'North America', homeTeam: 'Edmonton Oilers Sim', awayTeam: 'Florida Cats Sim', status: 'live', offsetMin: -50, clock: 'P2 09:42', homeScore: 2, awayScore: 2, marqueeScore: 79 },
  { id: 'sim-mlb-1', sport: 'Baseball', league: 'Diamond Classic Sim', region: 'USA', homeTeam: 'New York Empire', awayTeam: 'LA Blue Sox', status: 'starting-soon', offsetMin: 120, clock: 'In 2h 0m', homeScore: 0, awayScore: 0, marqueeScore: 78 },
  { id: 'sim-ten-1', sport: 'Tennis', league: 'Grand Court Open Sim', region: 'ATP', homeTeam: 'C. Alcaraz Sim', awayTeam: 'J. Sinner Sim', status: 'live', offsetMin: -65, clock: 'Set 2 · 4-3', homeScore: 1, awayScore: 0, marqueeScore: 83 },
  { id: 'sim-f1-1', sport: 'Motorsport', league: 'Grand Prix Sim', region: 'Motorsport', homeTeam: 'Scuderia Red', awayTeam: 'Papaya Racing', status: 'upcoming', offsetMin: 720, clock: 'Tomorrow', homeScore: 0, awayScore: 0, marqueeScore: 77 },
  { id: 'sim-mma-1', sport: 'MMA', league: 'Octagon Main Card Sim', region: 'MMA', homeTeam: 'A. Pereira Sim', awayTeam: 'M. Ankalaev Sim', status: 'upcoming', offsetMin: 960, clock: 'Main Event', homeScore: 0, awayScore: 0, marqueeScore: 81 },
]

function materializeFallbackSeed(seed: FallbackSeed, nowMs: number): SportsFixture {
  const commenceTime = new Date(nowMs + seed.offsetMin * 60_000).toISOString()
  const built = buildFixtureMarkets(
    seed.id,
    seed.sport,
    seed.homeTeam,
    seed.awayTeam,
    seed.homeScore,
    seed.awayScore,
    {},
  )
  return {
    id: seed.id,
    sport: seed.sport,
    league: seed.league,
    region: seed.region,
    homeTeam: seed.homeTeam,
    awayTeam: seed.awayTeam,
    homeLogo: null,
    awayLogo: null,
    commenceTime,
    status: seed.status,
    clock: seed.clock,
    homeScore: seed.homeScore,
    awayScore: seed.awayScore,
    source: 'sim-fallback',
    isRealEvent: false,
    isEstimatedOdds: true,
    bookmakerTitle: 'Sim Fallback',
    marqueeScore: seed.marqueeScore,
    markets: built.markets,
  }
}

export function buildEsportsFixtures(nowMs = Date.now()): SportsFixture[] {
  return ESPORTS_SHOWCASE_SEEDS.map((seed) => materializeFallbackSeed(seed, nowMs))
}

export function buildFallbackFixtures(nowMs = Date.now()): SportsFixture[] {
  return FALLBACK_SEEDS.map((seed) => materializeFallbackSeed(seed, nowMs))
}

export function buildInstantSportsbookFeed(nowMs = Date.now()): SportsbookFeedResult {
  const fixtures = rankFixtures(buildFallbackFixtures(nowMs))
  return {
    fixtures,
    isLiveFeed: false,
    generatedAt: new Date(nowMs).toISOString(),
    cached: false,
    sourceCounts: {
      sportsGameOdds: 0,
      pandascore: 0,
      apiFootball: 0,
      simFallback: fixtures.length,
    },
    realEventCount: 0,
    realOddsCount: 0,
    estimatedOddsCount: fixtures.length,
    marqueeCount: fixtures.filter((f) => f.marqueeScore >= 80).length,
    fallbackReason: null,
  }
}

// ============================================================================
// Public Normalization & Live Fetch Entrypoints
// ============================================================================

export function normalizeFreeFeedPayload(
  payload: FreeFeedPayload | null | undefined,
  options: NormalizeFeedOptions = {},
): SportsbookFeedResult {
  const nowMs = options.nowMs ?? Date.now()
  const maxFixtures = options.maxFixtures ?? 300
  const safePayload = payload && typeof payload === 'object' ? payload : {}

  const sgoRaw = Array.isArray(safePayload.sportsGameOdds?.events) ? safePayload.sportsGameOdds.events : []
  const psRaw = Array.isArray(safePayload.pandascore?.matches) ? safePayload.pandascore.matches : []
  const afFixturesRaw = Array.isArray(safePayload.apiFootball?.fixtures) ? safePayload.apiFootball.fixtures : []
  const afOddsRaw = Array.isArray(safePayload.apiFootball?.odds) ? safePayload.apiFootball.odds : []
  const afMultiRaw = Array.isArray(safePayload.apiFootball?.multiSport) ? safePayload.apiFootball.multiSport : []

  const afOddsLookup = buildApiFootballOddsLookup(afOddsRaw)

  const normalized: SportsFixture[] = []

  for (const item of sgoRaw) {
    const f = normalizeSportsGameOddsEvent(item, nowMs)
    if (f) normalized.push(f)
  }
  for (const item of psRaw) {
    const f = normalizePandaScoreMatch(item, nowMs)
    if (f) normalized.push(f)
  }
  for (const item of afFixturesRaw) {
    const f = normalizeApiFootballFixture(item, afOddsLookup, nowMs)
    if (f) normalized.push(f)
  }
  for (const item of afMultiRaw) {
    const f = normalizeApiSportsMultiSport(item, nowMs)
    if (f) normalized.push(f)
  }

  const deduped = rankFixtures(deduplicateFixtures(normalized)).slice(0, maxFixtures)

  if (deduped.length === 0) {
    const fallback = rankFixtures(buildFallbackFixtures(nowMs))
    return {
      fixtures: fallback,
      isLiveFeed: false,
      generatedAt: safePayload.generatedAt || new Date(nowMs).toISOString(),
      cached: false,
      sourceCounts: {
        sportsGameOdds: 0,
        pandascore: 0,
        apiFootball: 0,
        simFallback: fallback.length,
      },
      realEventCount: 0,
      realOddsCount: 0,
      estimatedOddsCount: fallback.length,
      marqueeCount: fallback.filter((f) => f.marqueeScore >= 80).length,
      fallbackReason: 'No live fixtures returned from feed endpoint',
    }
  }

  const sourceCounts: FeedSourceCounts = {
    sportsGameOdds: deduped.filter((f) => f.source === 'sportsGameOdds').length,
    pandascore: deduped.filter((f) => f.source === 'pandascore').length,
    apiFootball: deduped.filter((f) => f.source === 'apiFootball').length,
    simFallback: 0,
  }

  return {
    fixtures: deduped,
    isLiveFeed: true,
    generatedAt: safePayload.generatedAt || new Date(nowMs).toISOString(),
    cached: Boolean(safePayload.cached),
    sourceCounts,
    realEventCount: deduped.length,
    realOddsCount: deduped.filter((f) => !f.isEstimatedOdds).length,
    estimatedOddsCount: deduped.filter((f) => f.isEstimatedOdds).length,
    marqueeCount: deduped.filter((f) => f.marqueeScore >= 70).length,
    fallbackReason: null,
  }
}

export async function fetchSportsbookFeed(options: FetchFeedOptions = {}): Promise<SportsbookFeedResult> {
  const endpoint = options.endpoint ?? DEFAULT_FEED_ENDPOINT
  const timeoutMs = options.timeoutMs ?? DEFAULT_FEED_TIMEOUT_MS
  const nowMs = options.nowMs ?? Date.now()
  const fetchFn = options.fetchImpl ?? globalThis.fetch

  if (typeof fetchFn !== 'function') {
    const fallback = rankFixtures(buildFallbackFixtures(nowMs))
    return {
      fixtures: fallback,
      isLiveFeed: false,
      generatedAt: new Date(nowMs).toISOString(),
      cached: false,
      sourceCounts: { sportsGameOdds: 0, pandascore: 0, apiFootball: 0, simFallback: fallback.length },
      realEventCount: 0,
      realOddsCount: 0,
      estimatedOddsCount: fallback.length,
      marqueeCount: fallback.filter((f) => f.marqueeScore >= 80).length,
      fallbackReason: 'Fetch API unavailable in runtime',
    }
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null

  try {
    const response = await fetchFn(endpoint, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller?.signal,
    })

    if (!response.ok) {
      throw new Error(`Feed returned HTTP ${response.status}`)
    }

    const contentType = response.headers?.get?.('content-type') || ''
    if (contentType && !contentType.toLowerCase().includes('json')) {
      throw new Error('Feed returned non-JSON response')
    }

    const payload = (await response.json()) as FreeFeedPayload
    return normalizeFreeFeedPayload(payload, { nowMs, maxFixtures: options.maxFixtures })
  } catch (err) {
    const reason =
      controller?.signal.aborted
        ? 'Live feed timed out'
        : err instanceof Error
          ? err.message
          : 'Live feed unreachable'
    const fallback = rankFixtures(buildFallbackFixtures(nowMs))
    return {
      fixtures: fallback,
      isLiveFeed: false,
      generatedAt: new Date(nowMs).toISOString(),
      cached: false,
      sourceCounts: {
        sportsGameOdds: 0,
        pandascore: 0,
        apiFootball: 0,
        simFallback: fallback.length,
      },
      realEventCount: 0,
      realOddsCount: 0,
      estimatedOddsCount: fallback.length,
      marqueeCount: fallback.filter((f) => f.marqueeScore >= 80).length,
      fallbackReason: reason,
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
