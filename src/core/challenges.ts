import { round2 } from './format'
import type { LedgerEntry } from './types'

export type ChallengeCategory = 'slots' | 'markets' | 'originals' | 'shows' | 'tables'

export type ChallengeTier = 'gold' | 'platinum' | 'diamond' | 'mythic'

export interface LiveChallenge {
  id: string
  title: string
  description: string
  gameSlugs: readonly string[]
  primarySlug: string
  gameTitle: string
  targetMultiplier: number
  targetLabel: string
  rewardGc: number
  category: ChallengeCategory
  tier: ChallengeTier
  route: string
  cover: string
  accent: string
}

export interface ChallengeProgress {
  id: string
  challenge: LiveChallenge
  bestMultiplier: number
  unlocked: boolean
  claimed: boolean
  progressPct: number
}

const SLUG_ALIAS_MAP: Readonly<Record<string, string>> = {
  celestialprincess: 'celestial-princess',
  'starlight-princess': 'celestial-princess',
  'celestial-princess-1000': 'celestial-princess',
  moonlighttrinity: 'moonlight-trinity',
  'trinity-grid': 'moonlight-trinity',
  pulsemarkets: 'pulse-markets',
  'prediction-markets': 'pulse-markets',
  'pulse-5m': 'pulse-markets',
  leveragearena: 'leverage-arena',
  'perp-arena': 'leverage-arena',
  stockmarketlive: 'stock-market-live',
  'stock-market': 'stock-market-live',
  megaball: 'mega-ball',
  'mega-ball-100x': 'mega-ball',
  '21': 'blackjack',
}

export const LIVE_CHALLENGES: readonly LiveChallenge[] = [
  {
    id: 'starlight-ascent',
    title: 'Starlight Ascent',
    description: 'Land a 25× or higher starlight cascade win on Celestial Princess 1000.',
    gameSlugs: ['celestial-princess'],
    primarySlug: 'celestial-princess',
    gameTitle: 'Celestial Princess 1000',
    targetMultiplier: 25,
    targetLabel: '25×+',
    rewardGc: 15_000,
    category: 'slots',
    tier: 'diamond',
    route: '/celestial-princess',
    cover: '/assets/games/covers/celestial-princess.webp',
    accent: '#f472b6',
  },
  {
    id: 'trinity-eclipse',
    title: 'Trinity Eclipse',
    description: 'Hit a 20×+ cluster cascade payout on Moonlight Trinity.',
    gameSlugs: ['moonlight-trinity'],
    primarySlug: 'moonlight-trinity',
    gameTitle: 'Moonlight Trinity',
    targetMultiplier: 20,
    targetLabel: '20×+',
    rewardGc: 12_000,
    category: 'slots',
    tier: 'platinum',
    route: '/moonlight-trinity',
    cover: '/assets/games/covers/moonlight-trinity.webp',
    accent: '#a855f7',
  },
  {
    id: 'pulse-oracle',
    title: 'Pulse Oracle',
    description: 'Settle a 5×+ prediction payout on Pulse Markets 5M.',
    gameSlugs: ['pulse-markets'],
    primarySlug: 'pulse-markets',
    gameTitle: 'Pulse Markets 5M',
    targetMultiplier: 5,
    targetLabel: '5×+',
    rewardGc: 10_000,
    category: 'markets',
    tier: 'gold',
    route: '/pulse-markets',
    cover: '/assets/games/covers/pulse-markets.webp',
    accent: '#22d3ee',
  },
  {
    id: 'leverage-whale',
    title: 'Leverage Whale',
    description: 'Close a 4×+ (+300% ROI) position on 1000× Leverage Arena.',
    gameSlugs: ['leverage-arena'],
    primarySlug: 'leverage-arena',
    gameTitle: '1000× Leverage Arena',
    targetMultiplier: 4,
    targetLabel: '4×+ (+300% ROI)',
    rewardGc: 15_000,
    category: 'markets',
    tier: 'diamond',
    route: '/leverage-arena',
    cover: '/assets/games/covers/leverage-arena.webp',
    accent: '#00e701',
  },
  {
    id: 'wall-street-bull',
    title: 'Wall Street Bull',
    description: 'Compound and collect a 3×+ run on Stock Market Live.',
    gameSlugs: ['stock-market-live'],
    primarySlug: 'stock-market-live',
    gameTitle: 'Stock Market Live',
    targetMultiplier: 3,
    targetLabel: '3×+',
    rewardGc: 10_000,
    category: 'markets',
    tier: 'gold',
    route: '/stock-market-live',
    cover: '/assets/games/covers/stock-market-live.webp',
    accent: '#10b981',
  },
  {
    id: 'diamond-sweeper',
    title: 'Diamond Sweeper',
    description: 'Clear safe tiles to reach a 6×+ return on Mines.',
    gameSlugs: ['mines'],
    primarySlug: 'mines',
    gameTitle: 'Mines',
    targetMultiplier: 6,
    targetLabel: '6×+',
    rewardGc: 10_000,
    category: 'originals',
    tier: 'gold',
    route: '/mines',
    cover: '/assets/games/covers/mines.webp',
    accent: '#ef4444',
  },
  {
    id: 'gravity-master',
    title: 'Gravity Master',
    description: 'Drop a chip into a 25×+ outer bin on Plinko.',
    gameSlugs: ['plinko'],
    primarySlug: 'plinko',
    gameTitle: 'Plinko',
    targetMultiplier: 25,
    targetLabel: '25×+',
    rewardGc: 18_000,
    category: 'originals',
    tier: 'mythic',
    route: '/plinko',
    cover: '/assets/games/covers/plinko.webp',
    accent: '#10b981',
  },
  {
    id: 'rocket-rider',
    title: 'Rocket Rider',
    description: 'Ride the curve and eject at 10×+ on Crash.',
    gameSlugs: ['crash'],
    primarySlug: 'crash',
    gameTitle: 'Crash',
    targetMultiplier: 10,
    targetLabel: '10×+',
    rewardGc: 12_000,
    category: 'originals',
    tier: 'platinum',
    route: '/crash',
    cover: '/assets/games/covers/crash.webp',
    accent: '#f97316',
  },
  {
    id: 'outlaw-showdown',
    title: 'Outlaw Showdown',
    description: 'Trigger a 30×+ duel multiplier payout on Wanted Revelation.',
    gameSlugs: ['wanted-revelation'],
    primarySlug: 'wanted-revelation',
    gameTitle: 'Wanted Revelation',
    targetMultiplier: 30,
    targetLabel: '30×+',
    rewardGc: 20_000,
    category: 'slots',
    tier: 'mythic',
    route: '/wanted-revelation',
    cover: '/assets/games/covers/wanted-revelation.webp',
    accent: '#f6a141',
  },
  {
    id: 'shogun-split',
    title: 'Shogun Split',
    description: 'Slash a 25×+ expanding wild win on Blue Samurai.',
    gameSlugs: ['blue-samurai'],
    primarySlug: 'blue-samurai',
    gameTitle: 'Blue Samurai',
    targetMultiplier: 25,
    targetLabel: '25×+',
    rewardGc: 18_000,
    category: 'slots',
    tier: 'mythic',
    route: '/blue-samurai',
    cover: '/assets/games/covers/blue-samurai.webp',
    accent: '#4cc9f0',
  },
  {
    id: 'mega-ball-fever',
    title: 'Mega Ball Fever',
    description: 'Score a 20×+ Mega Multiplier draw on Mega Ball 100× Live.',
    gameSlugs: ['mega-ball'],
    primarySlug: 'mega-ball',
    gameTitle: 'Mega Ball 100× Live',
    targetMultiplier: 20,
    targetLabel: '20×+',
    rewardGc: 15_000,
    category: 'shows',
    tier: 'diamond',
    route: '/mega-ball',
    cover: '/assets/games/covers/mega-ball.webp',
    accent: '#38bdf8',
  },
  {
    id: 'high-roller-table',
    title: 'High Roller Table',
    description: 'Collect a 2.5×+ table return on Blackjack or Poker.',
    gameSlugs: ['blackjack', 'poker'],
    primarySlug: 'blackjack',
    gameTitle: 'Blackjack or Poker',
    targetMultiplier: 2.5,
    targetLabel: '2.5×+',
    rewardGc: 8_000,
    category: 'tables',
    tier: 'gold',
    route: '/blackjack',
    cover: '/assets/games/covers/blackjack.webp',
    accent: '#f5c451',
  },
] as const

export const TOTAL_CHALLENGE_POOL_GC = LIVE_CHALLENGES.reduce(
  (sum, item) => sum + item.rewardGc,
  0,
)

export function normalizeChallengeSlug(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return ''
  const cleaned = raw.trim().toLowerCase()
  if (!cleaned) return ''
  return SLUG_ALIAS_MAP[cleaned] ?? cleaned
}

function collectCandidateSlugs(
  game?: string | null,
  meta?: Record<string, unknown>,
): string[] {
  const candidates: string[] = []
  const push = (val: unknown) => {
    if (typeof val !== 'string') return
    const norm = normalizeChallengeSlug(val)
    if (norm && !candidates.includes(norm)) {
      candidates.push(norm)
    }
  }
  push(game)
  if (meta) {
    push(meta.templateId)
    push(meta.slotId)
    push(meta.gameSlug)
  }
  return candidates
}

export function getChallengeById(id: string): LiveChallenge | undefined {
  return LIVE_CHALLENGES.find((challenge) => challenge.id === id)
}

export function evaluateChallengeProgress(
  history: readonly LedgerEntry[],
  claimedIds: readonly string[] = [],
  bestMultiplierByGame?: Readonly<Record<string, number>>,
): ChallengeProgress[] {
  const claimedSet = new Set(claimedIds)
  const bestBySlug = new Map<string, number>()

  const recordBest = (slug: string, multiplier: number) => {
    if (!slug || !Number.isFinite(multiplier) || multiplier <= 0) return
    const prev = bestBySlug.get(slug) ?? 0
    if (multiplier > prev) {
      bestBySlug.set(slug, multiplier)
    }
  }

  if (bestMultiplierByGame) {
    for (const [rawSlug, rawMult] of Object.entries(bestMultiplierByGame)) {
      const slug = normalizeChallengeSlug(rawSlug)
      const mult = Number(rawMult)
      if (slug && Number.isFinite(mult) && mult > 0) {
        recordBest(slug, mult)
      }
    }
  }

  let pendingStake: { game: string; amount: number } | null = null
  const lastStakeBySlug = new Map<string, number>()

  for (const entry of history) {
    if (!entry) continue
    if (entry.kind === 'stake') {
      const stakeAbs = Math.abs(Number(entry.amount))
      const slug = normalizeChallengeSlug(entry.game)
      if (Number.isFinite(stakeAbs) && stakeAbs > 0) {
        pendingStake = { game: slug, amount: stakeAbs }
        if (slug) lastStakeBySlug.set(slug, stakeAbs)
      }
      continue
    }

    if (entry.kind === 'return') {
      if (entry.meta?.rollback === true) {
        pendingStake = null
        continue
      }
      const returnAmount = Number(entry.amount)
      if (!Number.isFinite(returnAmount) || returnAmount <= 0) {
        pendingStake = null
        continue
      }

      const slugs = collectCandidateSlugs(entry.game, entry.meta)
      const primarySlug = slugs[0] ?? ''
      const metaMult = Number(entry.meta?.multiplier)
      let multiplier = Number.NaN

      if (Number.isFinite(metaMult) && metaMult > 0) {
        multiplier = metaMult
      } else if (
        pendingStake &&
        pendingStake.amount > 0 &&
        (!primarySlug || !pendingStake.game || primarySlug === pendingStake.game)
      ) {
        multiplier = returnAmount / pendingStake.amount
      } else if (primarySlug) {
        const lastStake = lastStakeBySlug.get(primarySlug)
        if (lastStake && lastStake > 0) {
          multiplier = returnAmount / lastStake
        }
      }

      pendingStake = null

      if (Number.isFinite(multiplier) && multiplier > 0) {
        for (const slug of slugs) {
          recordBest(slug, multiplier)
        }
      }
      continue
    }

    pendingStake = null
  }

  return LIVE_CHALLENGES.map((challenge) => {
    let best = 0
    for (const slug of challenge.gameSlugs) {
      const candidate = bestBySlug.get(normalizeChallengeSlug(slug)) ?? 0
      if (candidate > best) best = candidate
    }
    const bestMultiplier = round2(best)
    const claimed = claimedSet.has(challenge.id)
    const unlocked = bestMultiplier >= challenge.targetMultiplier
    const rawPct =
      challenge.targetMultiplier > 0
        ? (bestMultiplier / challenge.targetMultiplier) * 100
        : 0
    const progressPct = Math.min(100, Math.max(0, Math.round(rawPct)))

    return {
      id: challenge.id,
      challenge,
      bestMultiplier,
      unlocked,
      claimed,
      progressPct,
    }
  })
}

export function matchNewlyUnlockedChallenge(
  game: string,
  multiplier: number,
  claimedIds: readonly string[] = [],
  meta?: Record<string, unknown>,
): LiveChallenge | null {
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null
  const slugs = collectCandidateSlugs(game, meta)
  if (slugs.length === 0) return null

  const claimedSet = new Set(claimedIds)
  for (const challenge of LIVE_CHALLENGES) {
    if (claimedSet.has(challenge.id)) continue
    if (multiplier < challenge.targetMultiplier) continue
    const matchesGame = challenge.gameSlugs.some((allowed) =>
      slugs.includes(normalizeChallengeSlug(allowed)),
    )
    if (matchesGame) {
      return challenge
    }
  }

  return null
}
