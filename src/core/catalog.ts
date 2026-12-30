import type { EngineFamily, GameCatalogEntry, GameCategory, GameSlug } from './types'
import { GAME_SLUGS } from './types'

const cover = (name: string) => `/images/covers/generated/${name}.webp`

type Definition = Omit<GameCatalogEntry, 'slug' | 'route'> & { slug: GameSlug; route?: string }

const definitions: Definition[] = [
  { slug: 'blackjack', title: 'Blackjack', subtitle: 'Decision table practice', category: 'tables', engine: 'table', aliases: ['21'], accent: '#f5c451', rtpPct: 99.5, houseEdgePct: 0.5, cover: cover('blackjack'), probabilitySummary: 'A 52-card deck is sampled without replacement. Basic decisions change the chance of finishing nearest to 21.' },
  { slug: 'baccarat', title: 'Baccarat', subtitle: 'Three-card comparison lab', category: 'tables', engine: 'table', aliases: [], accent: '#10b981', rtpPct: 98.9, houseEdgePct: 1.1, cover: cover('baccarat'), probabilitySummary: 'Two hands receive up to three cards. Outcomes follow fixed third-card rules and a 0–9 total.' },
  { slug: 'poker', title: 'Poker', subtitle: 'Hand ranking studio', category: 'tables', engine: 'table', aliases: [], accent: '#d49b27', rtpPct: 99, houseEdgePct: 1, cover: cover('video-poker'), probabilitySummary: 'Five-card combinations are ranked by rarity. Drawing decisions alter the distribution of final hands.' },
  { slug: 'war', title: 'Casino War', subtitle: 'High-card showdown', category: 'tables', engine: 'table', aliases: ['casinowar'], accent: '#ef4444', rtpPct: 97.2, houseEdgePct: 2.8, cover: cover('casino-war'), probabilitySummary: 'One card per side is revealed from a shuffled deck. Equal ranks create a tie branch with extra cards.' },
  { slug: 'videopoker', title: 'Video Poker', subtitle: 'Hold and draw practice', category: 'tables', engine: 'table', aliases: ['video-poker'], accent: '#f5c451', rtpPct: 98, houseEdgePct: 2, cover: cover('video-poker'), probabilitySummary: 'Five cards are dealt, then selected cards are replaced once. Pay tables map hand frequencies to returns.' },
  { slug: 'hilo', title: 'Hi-Lo', subtitle: 'Next-card probability', category: 'originals', engine: 'table', aliases: ['hilocards'], accent: '#10b981', rtpPct: 97.8, houseEdgePct: 2.2, cover: cover('hilo'), probabilitySummary: 'A visible rank conditions the next-card distribution. Ties and edge ranks have distinct branches.' },
  { slug: 'sicbo', title: 'Sic Bo', subtitle: 'Three-dice distribution', category: 'tables', engine: 'table', aliases: [], accent: '#d49b27', rtpPct: 97, houseEdgePct: 3, cover: cover('sicbo'), probabilitySummary: 'Three independent six-sided dice create 216 equally likely ordered rolls. Sum and pattern frequencies differ.' },
  { slug: 'tarot', title: 'Tarot', subtitle: 'Symbol draw exercise', category: 'originals', engine: 'showcase', aliases: [], accent: '#d49b27', rtpPct: 96.5, houseEdgePct: 3.5, cover: cover('miko-spirit'), probabilitySummary: 'Cards are drawn from a finite deck. Each symbol has a measurable frequency and replacement rule.' },
  { slug: 'roulette', title: 'Roulette', subtitle: 'Wheel outcomes lab', category: 'tables', engine: 'wheel', aliases: [], accent: '#ef4444', rtpPct: 97.3, houseEdgePct: 2.7, cover: cover('roulette'), probabilitySummary: 'A wheel selects one pocket uniformly. Single-number, color, and range groups have different hit rates.' },
  { slug: 'wheel', title: 'Prize Wheel', subtitle: 'Weighted segment spinner', category: 'originals', engine: 'wheel', aliases: [], accent: '#f5c451', rtpPct: 97, houseEdgePct: 3, cover: cover('wheel'), probabilitySummary: 'The pointer lands on one of the visible segments. Segment width and weight determine each chance.' },
  { slug: 'color', title: 'Color Pick', subtitle: 'Three-color draw', category: 'originals', engine: 'wheel', aliases: ['colorpick'], accent: '#10b981', rtpPct: 96, houseEdgePct: 4, cover: cover('color'), probabilitySummary: 'One color is selected from a finite palette. Equal segments give equal chances unless weights are shown.' },
  { slug: 'slide', title: 'Slide', subtitle: 'Target range curve', category: 'originals', engine: 'curve', aliases: [], accent: '#10b981', rtpPct: 97, houseEdgePct: 3, cover: cover('limbo'), probabilitySummary: 'A continuous draw is compared with a chosen target. Wider target intervals are more likely to contain the draw.' },
  { slug: 'slots', title: 'Slots', subtitle: 'Reel pattern simulator', category: 'slots', engine: 'slot', aliases: ['slots-lobby'], accent: '#d49b27', rtpPct: 96, houseEdgePct: 4, cover: cover('slots'), probabilitySummary: 'Independent reel stops form symbol patterns. Payline frequency and symbol weights shape expected returns.' },
  { slug: 'tomeoflife', title: 'Tome of Life', subtitle: 'Chapter reveal', category: 'originals', engine: 'showcase', aliases: ['tome-of-life'], accent: '#f5c451', rtpPct: 96.5, houseEdgePct: 3.5, cover: cover('mummy-cascade'), probabilitySummary: 'A chapter is selected from weighted pages. Rare pages occupy smaller portions of the distribution.' },
  { slug: 'crash', title: 'Crash', subtitle: 'Multiplier curve study', category: 'originals', engine: 'curve', aliases: [], accent: '#ef4444', rtpPct: 98, houseEdgePct: 2, cover: cover('crash'), probabilitySummary: 'A multiplier rises until a sampled stop point. Stopping earlier trades a smaller multiplier for a higher survival chance.' },
  { slug: 'limbo', title: 'Limbo', subtitle: 'Target multiplier draw', category: 'originals', engine: 'curve', aliases: [], accent: '#10b981', rtpPct: 97, houseEdgePct: 3, cover: cover('limbo'), probabilitySummary: 'A random multiplier is compared with a target. Higher targets occur less often under the displayed curve.' },
  { slug: 'dice', title: 'Dice', subtitle: 'Threshold roll', category: 'originals', engine: 'curve', aliases: [], accent: '#f5c451', rtpPct: 97, houseEdgePct: 3, cover: cover('dice'), probabilitySummary: 'A uniform draw from a configured interval is compared with a threshold. The interval sets the base chance.' },
  { slug: 'pump', title: 'Pump', subtitle: 'Pressure curve exercise', category: 'originals', engine: 'curve', aliases: [], accent: '#ef4444', rtpPct: 97, houseEdgePct: 3, cover: cover('vault-rush'), probabilitySummary: 'A rising pressure process ends at a sampled burst point. Earlier exits avoid more burst scenarios.' },
  { slug: 'drill', title: 'Drill', subtitle: 'Depth and risk map', category: 'originals', engine: 'grid', aliases: [], accent: '#d49b27', rtpPct: 96.5, houseEdgePct: 3.5, cover: cover('forge-anvil'), probabilitySummary: 'Each depth has a reveal chance. The remaining safe cells shrink as the drill moves deeper.' },
  { slug: 'dino', title: 'Dino', subtitle: 'Obstacle timing lab', category: 'arcade', engine: 'curve', aliases: [], accent: '#10b981', rtpPct: 97, houseEdgePct: 3, cover: cover('dino'), probabilitySummary: 'Distance advances through sampled obstacle gaps. A longer run requires more consecutive safe intervals.' },
  { slug: 'mines', title: 'Mines', subtitle: 'Safe-cell combinatorics', category: 'originals', engine: 'grid', aliases: [], accent: '#ef4444', rtpPct: 97, houseEdgePct: 3, cover: cover('mines'), probabilitySummary: 'Mines occupy a hidden grid without replacement. Every safe reveal updates the conditional chance of the next cell.' },
  { slug: 'tower', title: 'Tower', subtitle: 'Floor-by-floor choices', category: 'originals', engine: 'grid', aliases: [], accent: '#f5c451', rtpPct: 97, houseEdgePct: 3, cover: cover('tower'), probabilitySummary: 'Each floor contains safe and unsafe choices. Reaching more floors compounds the chance of a safe sequence.' },
  { slug: 'keno', title: 'Keno', subtitle: 'Number draw simulator', category: 'originals', engine: 'grid', aliases: [], accent: '#10b981', rtpPct: 95, houseEdgePct: 5, cover: cover('keno'), probabilitySummary: 'Numbers are drawn without replacement. Matching more chosen numbers is less frequent and follows combinations.' },
  { slug: 'diamonds', title: 'Diamonds', subtitle: 'Gem grid reveal', category: 'originals', engine: 'grid', aliases: [], accent: '#10b981', rtpPct: 97, houseEdgePct: 3, cover: cover('gates-ascent'), probabilitySummary: 'Cells reveal gems or blanks from a hidden grid. Each reveal changes the remaining composition.' },
  { slug: 'snakes', title: 'Snakes', subtitle: 'Path and hazard study', category: 'arcade', engine: 'grid', aliases: [], accent: '#10b981', rtpPct: 96.5, houseEdgePct: 3.5, cover: cover('scarab-spin'), probabilitySummary: 'A path is selected across hazard cells. Longer paths require more safe transitions.' },
  { slug: 'chickencross', title: 'Chicken Cross', subtitle: 'Lane crossing practice', category: 'arcade', engine: 'grid', aliases: [], accent: '#f5c451', rtpPct: 97, houseEdgePct: 3, cover: cover('chickencross'), probabilitySummary: 'Each lane has a sampled obstacle state. A full crossing succeeds only when every chosen lane is clear.' },
  { slug: 'moles', title: 'Moles', subtitle: 'Whack timing grid', category: 'arcade', engine: 'grid', aliases: [], accent: '#d49b27', rtpPct: 96, houseEdgePct: 4, cover: cover('mummy-cascade'), probabilitySummary: 'Targets appear across a grid according to weighted positions. Hit frequency is measured over repeated rounds.' },
  { slug: 'lottery', title: 'Lottery', subtitle: 'Number combination draw', category: 'originals', engine: 'showcase', aliases: [], accent: '#f5c451', rtpPct: 95, houseEdgePct: 5, cover: cover('lottery'), probabilitySummary: 'A combination is sampled without replacement. Exact matches are rare because order-independent combinations grow quickly.' },
  { slug: 'plinko', title: 'Plinko', subtitle: 'Peg path distribution', category: 'arcade', engine: 'grid', aliases: [], accent: '#10b981', rtpPct: 97, houseEdgePct: 3, cover: cover('plinko'), probabilitySummary: 'Each peg sends the chip left or right. Bin frequencies approximate a binomial distribution across rows.' },
  { slug: 'cases', title: 'Cases', subtitle: 'Drop rarity explorer', category: 'originals', engine: 'showcase', aliases: [], accent: '#d49b27', rtpPct: 96, houseEdgePct: 4, cover: cover('vault-rush'), probabilitySummary: 'A drop table selects one item by weight. Rare tiers occupy smaller probability mass than common tiers.' },
  { slug: 'packs', title: 'Packs', subtitle: 'Collection reveal', category: 'originals', engine: 'showcase', aliases: [], accent: '#f5c451', rtpPct: 96, houseEdgePct: 4, cover: cover('gates-ascent'), probabilitySummary: 'Each pack contains weighted slots. The displayed rarity bands summarize the selection distribution.' },
  { slug: 'coinflip', title: 'Coinflip', subtitle: 'Binary outcome lab', category: 'originals', engine: 'wheel', aliases: [], accent: '#f5c451', rtpPct: 98, houseEdgePct: 2, cover: cover('coinflip'), probabilitySummary: 'A fair two-sided draw gives each face a one-half chance before any displayed adjustment.' },
  { slug: 'flip', title: 'Flip', subtitle: 'Fast binary draw', category: 'originals', engine: 'wheel', aliases: [], accent: '#10b981', rtpPct: 98, houseEdgePct: 2, cover: cover('coinflip'), probabilitySummary: 'One of two outcomes is sampled per round. Repeated rounds remain independent in the simulator.' },
  { slug: 'rps', title: 'Rock Paper Scissors', subtitle: 'Three-choice match', category: 'arcade', engine: 'table', aliases: [], accent: '#10b981', rtpPct: 98, houseEdgePct: 2, cover: cover('rps'), probabilitySummary: 'Three choices cycle in a balanced relation. A uniform opponent makes each choice equally frequent.' },
  { slug: 'darts', title: 'Darts', subtitle: 'Target accuracy drill', category: 'arcade', engine: 'showcase', aliases: [], accent: '#ef4444', rtpPct: 96, houseEdgePct: 4, cover: cover('iron-fist'), probabilitySummary: 'A landing zone is sampled across the board. Smaller target zones have lower hit probability.' },
  { slug: 'guess', title: 'Guess', subtitle: 'Hidden number challenge', category: 'originals', engine: 'curve', aliases: [], accent: '#f5c451', rtpPct: 97, houseEdgePct: 3, cover: cover('guess'), probabilitySummary: 'A hidden value is sampled from a finite interval. Narrow guesses are harder to hit than broad ranges.' },
]

export const GAME_CATALOG: GameCatalogEntry[] = definitions.map((item) => ({
  ...item,
  route: item.route ?? `/${item.slug}`,
}))

export const catalog = GAME_CATALOG
export const catalogBySlug: Record<GameSlug, GameCatalogEntry> = Object.fromEntries(
  GAME_CATALOG.map((item) => [item.slug, item]),
) as Record<GameSlug, GameCatalogEntry>

export function getGame(slug: GameSlug): GameCatalogEntry {
  return catalogBySlug[slug]
}

export function findGameByRoute(pathname: string): GameCatalogEntry | undefined {
  const normalized = pathname.replace(/\/$/, '') || '/'
  return GAME_CATALOG.find((game) => game.route === normalized || game.aliases.some((alias) => `/${alias}` === normalized))
}

export const allGameSlugs: readonly GameSlug[] = GAME_SLUGS
