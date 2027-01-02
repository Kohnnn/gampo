export const GAME_SLUGS = [
  'blackjack', 'baccarat', 'poker', 'war', 'videopoker', 'hilo', 'sicbo', 'tarot',
  'roulette', 'wheel', 'color', 'slide', 'roll', 'slots', 'tomeoflife', 'crash', 'limbo',
  'dice', 'diceduels', 'pump', 'drill', 'dino', 'mines', 'tower', 'keno', 'diamonds', 'snakes',
  'chickencross', 'clucknboom', 'moles', 'lottery', 'plinko', 'cases', 'upgrader', 'packs', 'coinflip', 'flip',
  'rps', 'darts', 'guess',
  'bonus-battles', 'crazy-wheel', 'leverage-arena', 'lightning-roulette',
  'metropolis-tycoon', 'bankers-vault', 'funky-disco', 'aviator-jetx',
  'celestial-princess', 'moonlight-trinity', 'crazy-pachinko',
  'mega-ball', 'dragon-tiger', 'stock-market-live', 'pulse-markets',
  // Standalone Slots & Wave 10–14 Flagships
  'vault-rush', 'river-catcher', 'dust-rail', 'storm-banner', 'bassline-bonus',
  'scarab-spin', 'bars', 'blue-samurai', 'wanted-revelation', 'gates-ascent',
  'bass-bayou', 'mummy-cascade', 'phoenix-megaways', 'mansion-megaways', 'ghostblade-strike',
  'iron-fist', 'coop-cluck', 'miko-spirit', 'forge-anvil', 'gummy-drops',
  'dragons-fortune', 'bac-bo', 'zeus-vs-hades', 'sky-blimp',
  'cyber-kitsune', 'valkyrie-frost', 'craps-live', 'skin-roulette',
  'crimson-empress', 'neon-siren-2099', 'lightning-plinko', 'speed-blackjack',
  'astral-valkyrie', 'sakura-phantom', 'metro-roll', 'case-battles',
  // Wave 3E Flagship Releases (91 -> 97)
  'prism-pop', 'obsidian-shatter', 'skin-jackpot', 'skin-coinflip', 'lightning-dice', 'ultimate-holdem',
  // v2.16.0 Milestone 100+ Releases (97 -> 102)
  'jade-qipao-ways', 'mahjong-vip', 'baccarat-squeeze', 'three-card-poker', 'derby-live',
] as const

export type GameSlug = (typeof GAME_SLUGS)[number]
export type GameId = GameSlug
export type GameSlugs = GameSlug
export const GameSlugs = GAME_SLUGS

export const ENGINE_FAMILIES = ['table', 'wheel', 'slot', 'curve', 'grid', 'showcase'] as const
export type EngineFamily = (typeof ENGINE_FAMILIES)[number]
export type EngineFamilies = EngineFamily
export const EngineFamilies = ENGINE_FAMILIES

export type GameCategory = 'originals' | 'slots' | 'tables' | 'arcade'
export type VipRank = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'obsidian'

export interface BetResult {
  id: string
  game: GameSlug
  stake: number
  payout: number
  net: number
  multiplier: number
  won: boolean
  nonce?: number
  roll?: number
  fairness?: FairnessReceipt
  createdAt: number
  meta?: Record<string, unknown>
}

export type LedgerEntryKind = 'stake' | 'return' | 'practice-credit' | 'reset' | 'adjustment'

export interface LedgerEntry {
  id: string
  kind: LedgerEntryKind
  amount: number
  balanceAfter: number
  game?: GameSlug
  createdAt: number
  label?: string
  meta?: Record<string, unknown>
}

export interface FairnessReceipt {
  serverSeedHash: string
  clientSeed: string
  nonce: number
  roll: number
  game?: GameSlug | string
  digest?: string
  verifiedAt?: number
}

export interface MissionDef {
  id: string
  title: string
  description: string
  target: number
  progress?: number
  rewardCredits?: number
  rewardXp?: number
  completed?: boolean
  game?: GameSlug
}

export interface AchievementDef {
  id: string
  title: string
  description: string
  unlocked?: boolean
  unlockedAt?: number
  icon?: string
}

export interface ToastItem {
  id: string
  title?: string
  message: string
  tone?: 'info' | 'success' | 'warning' | 'error'
  durationMs?: number
  createdAt?: number
}

export interface AppliedSticker {
  id: string
  name: string
  image: string
  valueGc: number
  appliedAt?: number
}

export interface CaseDrop {
  id: string
  caseId: string
  rarity?: string
  label?: string
  value?: number
  opened?: boolean
  createdAt: number
  meta?: Record<string, unknown>
}

export interface GameCatalogEntry {
  slug: GameSlug
  title: string
  subtitle: string
  category: GameCategory
  engine: EngineFamily
  route: string
  aliases: string[]
  accent: string
  rtpPct: number
  houseEdgePct: number
  cover: string
  probabilitySummary: string
  badge?: string
  isNew?: boolean
  maxMult?: number
}
