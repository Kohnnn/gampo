import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'

type LazyPage = LazyExoticComponent<ComponentType>
type RouteDefinition = { path: string; label: string; page: LazyPage }

function PageStub({ label }: { label: string }) {
  const location = useLocation()
  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col px-6 py-10">
      <div className="mb-8 flex items-center justify-between gap-4 border-b border-white/10 pb-5">
        <Link className="text-sm font-semibold tracking-[0.24em] text-gold-400 uppercase" to="/">
          GamPo V2
        </Link>
        <span className="tabular-nums rounded-full border border-gold-500/30 bg-obsidian-900 px-3 py-1 text-xs text-gray-300">
          1,000 GC practice credits
        </span>
      </div>
      <section className="rounded-3xl border border-white/10 bg-obsidian-900/80 p-8 shadow-2xl shadow-black/20">
        <p className="mb-2 text-xs font-semibold tracking-[0.24em] text-emerald-500 uppercase">Wave 0 runtime</p>
        <h1 className="text-3xl font-semibold text-white">{label}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-gray-400">
          This typed route is ready for the next gameplay wave. It keeps the probability model visible while the interactive engine is loading.
        </p>
        <p className="mt-6 font-mono text-xs text-gray-500">{location.pathname}</p>
      </section>
    </main>
  )
}

function createLazyPage(label: string): LazyPage {
  return lazy(async () => ({ default: () => <PageStub label={label} /> }))
}

const pages = new Map<string, LazyPage>()
const pageFor = (label: string) => {
  const existing = pages.get(label)
  if (existing) return existing
  const page = createLazyPage(label)
  pages.set(label, page)
  return page
}

const gameRoutes = [
  ['blackjack', 'Blackjack'], ['baccarat', 'Baccarat'], ['poker', 'Poker'], ['war', 'War'],
  ['videopoker', 'Video Poker'], ['hilo', 'Hi-Lo'], ['sicbo', 'Sic Bo'], ['tarot', 'Tarot'],
  ['roulette', 'Roulette'], ['wheel', 'Wheel'], ['color', 'Color'], ['slide', 'Slide'],
  ['slots', 'Slots'], ['tomeoflife', 'Tome of Life'], ['crash', 'Crash'], ['limbo', 'Limbo'],
  ['dice', 'Dice'], ['pump', 'Pump'], ['drill', 'Drill'], ['dino', 'Dino'], ['mines', 'Mines'],
  ['tower', 'Tower'], ['keno', 'Keno'], ['diamonds', 'Diamonds'], ['snakes', 'Snakes'],
  ['chickencross', 'Chicken Cross'], ['moles', 'Moles'], ['lottery', 'Lottery'], ['plinko', 'Plinko'],
  ['cases', 'Cases'], ['packs', 'Packs'], ['coinflip', 'Coin Flip'], ['flip', 'Flip'],
  ['rps', 'Rock Paper Scissors'], ['darts', 'Darts'], ['guess', 'Guess'],
] as const

const aliases: Array<[string, string]> = [
  ['hilocards', 'hilo'], ['colorpick', 'color'], ['casinowar', 'war'], ['tome-of-life', 'tomeoflife'],
  ['video-poker', 'videopoker'], ['coin-flip', 'coinflip'], ['rock-paper-scissors', 'rps'],
]

const utilityRoutes: Array<[string, string]> = [
  ['sports', 'Sports learning hub'], ['sportsbook', 'Sportsbook sandbox'], ['strategy-sandbox', 'Strategy sandbox'],
  ['sports/*', 'Sports learning hub'], ['sportsbook/*', 'Sportsbook sandbox'],
  ['pnl-stats', 'P&L study'], ['slot-factory', 'Slot factory'], ['risk-academy', 'Risk academy'],
  ['vip-lab', 'VIP lab'], ['observatory', 'Observatory'], ['missions', 'Missions'], ['vip', 'VIP progress'],
  ['learn', 'Learn'], ['activity', 'Activity'], ['verify', 'Verify fairness'], ['race', 'Race board'],
  ['promotions', 'Practice promotions'], ['collections', 'Collections'], ['settings', 'Settings'],
  ['originals', 'Originals lobby'], ['slots-lobby', 'Slots lobby'], ['live', 'Live studio'],
  ['sandbox', 'Strategy sandbox'], ['insights', 'P&L study'],
]

const slotTemplateRoutes: Array<[string, string]> = [
  ['vault-rush', 'Vault Rush'], ['river-catcher', 'River Catcher'], ['dust-rail', 'Dust Rail Bounty'],
  ['storm-banner', 'Storm Banner'], ['bassline-bonus', 'Bassline Bonus'], ['scarab-spin', 'Scarab Spin'],
  ['bars', 'Bars'], ['blue-samurai', 'Blue Samurai'], ['wanted-revelation', 'Wanted Revelation'],
  ['gates-ascent', 'Gates of Ascent'], ['bass-bayou', 'Bass Bayou Collect'], ['mummy-cascade', 'Mummy Cascade'],
  ['phoenix-megaways', 'Phoenix Megaways'], ['mansion-megaways', 'Mansion Megaways'],
  ['ghostblade-strike', 'Ghostblade Strike'], ['iron-fist', 'Iron Fist Demolition'],
  ['coop-cluck', 'Coop Cluck Cluster'], ['miko-spirit', 'Miko Spirit Lanterns'],
  ['forge-anvil', 'Forge of the Anvil'], ['gummy-drops', 'Gummy Drops'],
]

const slotAliases: Array<[string, string]> = [
  ['scarab', 'scarab-spin'], ['bass-bayou-collect', 'bass-bayou'], ['bass-bayou-collection', 'bass-bayou'],
  ['ghostblade', 'ghostblade-strike'], ['miko-spirit-lanterns', 'miko-spirit'],
  ['miko-spirit-laterns', 'miko-spirit'], ['forge-of-the-anvil', 'forge-anvil'],
]

const routeDefinitions: RouteDefinition[] = [
  { path: '/', label: 'Lobby', page: pageFor('Lobby') },
  ...gameRoutes.map(([slug, label]) => ({ path: `/${slug}`, label, page: pageFor(label) })),
  ...aliases.map(([alias, slug]) => ({
    path: `/${alias}`,
    label: gameRoutes.find(([candidate]) => candidate === slug)?.[1] ?? slug,
    page: pageFor(gameRoutes.find(([candidate]) => candidate === slug)?.[1] ?? slug),
  })),
  ...utilityRoutes.map(([slug, label]) => ({ path: `/${slug}`, label, page: pageFor(label) })),
  ...slotTemplateRoutes.map(([slug, label]) => ({ path: `/${slug}`, label, page: pageFor(label) })),
  ...slotAliases.map(([alias, target]) => ({
    path: `/${alias}`,
    label: slotTemplateRoutes.find(([slug]) => slug === target)?.[1] ?? target,
    page: pageFor(slotTemplateRoutes.find(([slug]) => slug === target)?.[1] ?? target),
  })),
]

export default function App() {
  return (
    <Suspense fallback={<div className="grid min-h-screen place-items-center bg-obsidian-950 text-sm text-gray-400">Loading runtime…</div>}>
      <Routes>
        {routeDefinitions.map(({ path, page: Page }) => <Route key={path} path={path} element={<Page />} />)}
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </Suspense>
  )
}
