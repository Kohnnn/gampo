import { Suspense, lazy, type ComponentType } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { CasinoShell } from './ui/CasinoShell'
import { HotkeyCheatsheetModal } from './ui/HotkeyCheatsheetModal'
import type { StandaloneSlotId } from './engines/slot/slotTemplates'

function lazyNamed<T extends Record<string, unknown>, K extends keyof T>(
  loader: () => Promise<T>,
  key: K,
) {
  return lazy(async () => ({ default: (await loader())[key] as ComponentType<any> }))
}

// Pages
const LobbyPage = lazy(() => import('./pages/LobbyPage'))
const OriginalsPage = lazy(() => import('./pages/OriginalsPage'))
const SlotsLobbyPage = lazy(() => import('./pages/SlotsLobbyPage'))
const LiveTablesPage = lazy(() => import('./pages/LiveTablesPage'))
const MissionsPage = lazy(() => import('./pages/MissionsPage'))
const VipPage = lazy(() => import('./pages/VipPage'))
const LearnPage = lazy(() => import('./pages/LearnPage'))
const SandboxPage = lazy(() => import('./pages/SandboxPage'))
const InsightsPage = lazy(() => import('./pages/InsightsPage'))
const CollectionsPage = lazy(() => import('./pages/CollectionsPage'))
const InventoryPage = lazy(() => import('./pages/InventoryPage'))
const SportsbookPage = lazy(() => import('./pages/SportsbookPage'))
const VerifyPage = lazy(() => import('./pages/VerifyPage'))
const RacePage = lazy(() => import('./pages/RacePage'))
const PromotionsPage = lazy(() => import('./pages/PromotionsPage'))
const ActivityPage = lazy(() => import('./pages/ActivityPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))

// 9 Table & Card Games (PixiTableEngine + Dragon Tiger VIP)
const loadTables = () => import('./games/tables')
const BlackjackGame = lazyNamed(loadTables, 'BlackjackGame')
const BaccaratGame = lazyNamed(loadTables, 'BaccaratGame')
const PokerGame = lazyNamed(loadTables, 'PokerGame')
const CasinoWarGame = lazyNamed(loadTables, 'CasinoWarGame')
const VideoPokerGame = lazyNamed(loadTables, 'VideoPokerGame')
const HiloGame = lazyNamed(loadTables, 'HiloGame')
const SicBoGame = lazyNamed(loadTables, 'SicBoGame')
const TarotGame = lazyNamed(loadTables, 'TarotGame')
const DragonTigerGame = lazy(() =>
  import('./games/tables/DragonTigerGame').then((m) => ({ default: m.DragonTigerGame })),
)
const BacBoLiveGame = lazy(() =>
  import('./games/tables/BacBoLiveGame').then((m) => ({ default: m.BacBoLiveGame })),
)
const CrapsLiveGame = lazy(() =>
  import('./games/tables/CrapsLiveGame').then((m) => ({ default: m.CrapsLiveGame })),
)
const SpeedBlackjackGame = lazy(() =>
  import('./games/tables/SpeedBlackjackGame').then((m) => ({ default: m.SpeedBlackjackGame })),
)

// 10 Wheel & Ribbon Games (PixiWheelEngine + 15-Tile Roll + Crazy Showdown + Lightning Roulette + Wave 6/14 Live Wheels)
const loadWheels = () => import('./games/wheels')
const RouletteGame = lazyNamed(loadWheels, 'RouletteGame')
const WheelGame = lazyNamed(loadWheels, 'WheelGame')
const ColorPickGame = lazyNamed(loadWheels, 'ColorPickGame')
const SlideGame = lazyNamed(loadWheels, 'SlideGame')
const RollGame = lazyNamed(loadWheels, 'RollGame')
const MetroRollLiveGame = lazyNamed(loadWheels, 'MetroRollLiveGame')
const CrazyWheelGame = lazy(() => import('./games/wheels/CrazyWheelGame'))
const LightningRouletteGame = lazy(() => import('./games/wheels/LightningRouletteGame'))
const MetropolisTycoonGame = lazy(() =>
  import('./games/wheels/MetropolisTycoonGame').then((m) => ({ default: m.MetropolisTycoonGame })),
)
const FunkyDiscoGame = lazy(() =>
  import('./games/wheels/FunkyDiscoGame').then((m) => ({ default: m.FunkyDiscoGame })),
)
const SkyBlimpLiveGame = lazy(() =>
  import('./games/wheels/SkyBlimpLiveGame').then((m) => ({ default: m.SkyBlimpLiveGame })),
)

// 5 Slot Studios + 20 Standalone Slot Titles (PixiSlotEngine + Slot Bonus Battles + Wave 9 Anime Slots)
const loadSlots = () => import('./games/slots')
const SlotsGame = lazyNamed(loadSlots, 'SlotsGame')
const TomeOfLifeGame = lazyNamed(loadSlots, 'TomeOfLifeGame')
const BonusBattlesGame = lazy(() => import('./games/slots/BonusBattlesGame'))
const CelestialPrincessGame = lazy(() =>
  import('./games/slots/CelestialPrincessGame').then((m) => ({ default: m.CelestialPrincessGame })),
)
const MoonlightTrinityGame = lazy(() =>
  import('./games/slots/MoonlightTrinityGame').then((m) => ({ default: m.MoonlightTrinityGame })),
)

// 10 Curve & Runner Games (PixiCurveEngine + PvP Dice Duels + 1000× Leverage Arena + Aviator JetX Pro + Stock Market Live)
const loadCurves = () => import('./games/curves')
const CrashGame = lazyNamed(loadCurves, 'CrashGame')
const LimboGame = lazyNamed(loadCurves, 'LimboGame')
const DiceGame = lazyNamed(loadCurves, 'DiceGame')
const DiceDuelsGame = lazyNamed(loadCurves, 'DiceDuelsGame')
const PumpGame = lazyNamed(loadCurves, 'PumpGame')
const DrillGame = lazyNamed(loadCurves, 'DrillGame')
const DinoGame = lazyNamed(loadCurves, 'DinoGame')
const LeverageArenaGame = lazy(() => import('./games/curves/LeverageArenaGame'))
const AviatorJetXGame = lazy(() =>
  import('./games/curves/AviatorJetXGame').then((m) => ({ default: m.AviatorJetXGame })),
)
const StockMarketLiveGame = lazy(() =>
  import('./games/curves/StockMarketLiveGame').then((m) => ({ default: m.StockMarketLiveGame })),
)
const PulseMarketsGame = lazy(() =>
  import('./games/curves/PulseMarketsGame').then((m) => ({ default: m.PulseMarketsGame })),
)

// 9 Grid & Ascent Games (PixiGridEngine + Cluck 'N' Boom)
const loadGrids = () => import('./games/grids')
const MinesGame = lazyNamed(loadGrids, 'MinesGame')
const TowerGame = lazyNamed(loadGrids, 'TowerGame')
const KenoGame = lazyNamed(loadGrids, 'KenoGame')
const DiamondsGame = lazyNamed(loadGrids, 'DiamondsGame')
const SnakesGame = lazyNamed(loadGrids, 'SnakesGame')
const ChickenCrossGame = lazyNamed(loadGrids, 'ChickenCrossGame')
const CluckNBoomGame = lazyNamed(loadGrids, 'CluckNBoomGame')
const MolesGame = lazyNamed(loadGrids, 'MolesGame')
const LotteryGame = lazyNamed(loadGrids, 'LotteryGame')

// 13 Showcase & Physics Games (PixiShowcasePhysicsEngine + Skin Upgrader + Banker's Vault + Wave 9/14 Live Shows & Case Battles)
const loadShowcase = () => import('./games/showcase')
const PlinkoGame = lazyNamed(loadShowcase, 'PlinkoGame')
const CasesGame = lazyNamed(loadShowcase, 'CasesGame')
const CaseBattlesGame = lazyNamed(loadShowcase, 'CaseBattlesGame')
const UpgraderGame = lazyNamed(loadShowcase, 'UpgraderGame')
const PacksGame = lazyNamed(loadShowcase, 'PacksGame')
const CoinFlipGame = lazyNamed(loadShowcase, 'CoinFlipGame')
const FlipGame = lazyNamed(loadShowcase, 'FlipGame')
const RpsGame = lazyNamed(loadShowcase, 'RpsGame')
const DartsGame = lazyNamed(loadShowcase, 'DartsGame')
const GuessGame = lazyNamed(loadShowcase, 'GuessGame')
const BankersVaultGame = lazy(() =>
  import('./games/showcase/BankersVaultGame').then((m) => ({ default: m.BankersVaultGame })),
)
const CrazyPachinkoGame = lazy(() =>
  import('./games/showcase/CrazyPachinkoGame').then((m) => ({ default: m.CrazyPachinkoGame })),
)
const MegaBallGame = lazy(() =>
  import('./games/showcase/MegaBallGame').then((m) => ({ default: m.MegaBallGame })),
)
const SkinRouletteGame = lazy(() =>
  import('./games/showcase/SkinRouletteGame').then((m) => ({ default: m.SkinRouletteGame })),
)
const LightningPlinkoGame = lazy(() =>
  import('./games/showcase/LightningPlinkoGame').then((m) => ({ default: m.LightningPlinkoGame })),
)

const STANDALONE_SLOT_ROUTES: ReadonlyArray<{ id: StandaloneSlotId; path: string }> = [
  { id: 'vault-rush', path: '/vault-rush' },
  { id: 'river-catcher', path: '/river-catcher' },
  { id: 'dust-rail', path: '/dust-rail' },
  { id: 'storm-banner', path: '/storm-banner' },
  { id: 'bassline-bonus', path: '/bassline-bonus' },
  { id: 'scarab-spin', path: '/scarab-spin' },
  { id: 'bars', path: '/bars' },
  { id: 'blue-samurai', path: '/blue-samurai' },
  { id: 'wanted-revelation', path: '/wanted-revelation' },
  { id: 'gates-ascent', path: '/gates-ascent' },
  { id: 'bass-bayou', path: '/bass-bayou' },
  { id: 'mummy-cascade', path: '/mummy-cascade' },
  { id: 'phoenix-megaways', path: '/phoenix-megaways' },
  { id: 'mansion-megaways', path: '/mansion-megaways' },
  { id: 'ghostblade-strike', path: '/ghostblade-strike' },
  { id: 'iron-fist', path: '/iron-fist' },
  { id: 'coop-cluck', path: '/coop-cluck' },
  { id: 'miko-spirit', path: '/miko-spirit' },
  { id: 'forge-anvil', path: '/forge-anvil' },
  { id: 'gummy-drops', path: '/gummy-drops' },
  { id: 'dragons-fortune', path: '/dragons-fortune' },
  { id: 'zeus-vs-hades', path: '/zeus-vs-hades' },
  { id: 'cyber-kitsune' as StandaloneSlotId, path: '/cyber-kitsune' },
  { id: 'valkyrie-frost' as StandaloneSlotId, path: '/valkyrie-frost' },
  { id: 'crimson-empress' as StandaloneSlotId, path: '/crimson-empress' },
  { id: 'neon-siren-2099' as StandaloneSlotId, path: '/neon-siren-2099' },
  { id: 'astral-valkyrie' as StandaloneSlotId, path: '/astral-valkyrie' },
  { id: 'sakura-phantom' as StandaloneSlotId, path: '/sakura-phantom' },
]

const SLOT_ROUTE_ALIASES: ReadonlyArray<{ path: string; target: string }> = [
  { path: '/scarab', target: '/scarab-spin' },
  { path: '/bass-bayou-collect', target: '/bass-bayou' },
  { path: '/bass-bayou-collection', target: '/bass-bayou' },
  { path: '/ghostblade', target: '/ghostblade-strike' },
  { path: '/miko-spirit-lanterns', target: '/miko-spirit' },
  { path: '/miko-spirit-laterns', target: '/miko-spirit' },
  { path: '/forge-of-the-anvil', target: '/forge-anvil' },
  { path: '/dragonsfortune', target: '/dragons-fortune' },
  { path: '/dragon-fortune', target: '/dragons-fortune' },
  { path: '/zeusvshades', target: '/zeus-vs-hades' },
  { path: '/zeus-hades', target: '/zeus-vs-hades' },
  { path: '/cyberkitsune', target: '/cyber-kitsune' },
  { path: '/valkyriefrost', target: '/valkyrie-frost' },
  { path: '/crimsonempress', target: '/crimson-empress' },
  { path: '/empress', target: '/crimson-empress' },
  { path: '/neonsiren', target: '/neon-siren-2099' },
  { path: '/siren-2099', target: '/neon-siren-2099' },
  { path: '/astralvalkyrie', target: '/astral-valkyrie' },
  { path: '/astral', target: '/astral-valkyrie' },
  { path: '/sakuraphantom', target: '/sakura-phantom' },
  { path: '/blood-moon', target: '/sakura-phantom' },
]

export default function App() {
  return (
    <CasinoShell>
      <Suspense fallback={<div className="grid min-h-[60vh] place-items-center text-sm text-slate-400">Loading stage…</div>}>
        <Routes>
          <Route path="/" element={<LobbyPage />} />
          <Route path="/originals" element={<OriginalsPage />} />
          <Route path="/slots-lobby" element={<SlotsLobbyPage />} />
          <Route path="/live" element={<LiveTablesPage />} />

          {/* 9 Table & Card Games */}
          <Route path="/blackjack" element={<BlackjackGame />} />
          <Route path="/baccarat" element={<BaccaratGame />} />
          <Route path="/poker" element={<PokerGame />} />
          <Route path="/war" element={<CasinoWarGame />} />
          <Route path="/casinowar" element={<CasinoWarGame />} />
          <Route path="/videopoker" element={<VideoPokerGame />} />
          <Route path="/video-poker" element={<VideoPokerGame />} />
          <Route path="/hilo" element={<HiloGame />} />
          <Route path="/hilocards" element={<HiloGame />} />
          <Route path="/sicbo" element={<SicBoGame />} />
          <Route path="/tarot" element={<TarotGame />} />
          <Route path="/dragon-tiger" element={<DragonTigerGame />} />
          <Route path="/dragontiger" element={<Navigate replace to="/dragon-tiger" />} />
          <Route path="/dragon-tiger-vip" element={<Navigate replace to="/dragon-tiger" />} />
          <Route path="/bac-bo" element={<BacBoLiveGame />} />
          <Route path="/bacbo" element={<Navigate replace to="/bac-bo" />} />
          <Route path="/bac-bo-live" element={<Navigate replace to="/bac-bo" />} />
          <Route path="/craps-live" element={<CrapsLiveGame />} />
          <Route path="/craps" element={<Navigate replace to="/craps-live" />} />
          <Route path="/speed-blackjack" element={<SpeedBlackjackGame />} />
          <Route path="/speedblackjack" element={<Navigate replace to="/speed-blackjack" />} />
          <Route path="/vip-blackjack" element={<Navigate replace to="/speed-blackjack" />} />

          {/* 9 Wheel & Ribbon Games */}
          <Route path="/roulette" element={<RouletteGame />} />
          <Route path="/wheel" element={<WheelGame />} />
          <Route path="/color" element={<ColorPickGame />} />
          <Route path="/colorpick" element={<ColorPickGame />} />
          <Route path="/slide" element={<SlideGame />} />
          <Route path="/roll" element={<RollGame />} />
          <Route path="/roulette-15" element={<Navigate replace to="/roll" />} />
          <Route path="/crazy-wheel" element={<CrazyWheelGame />} />
          <Route path="/crazywheel" element={<Navigate replace to="/crazy-wheel" />} />
          <Route path="/showdown-wheel" element={<Navigate replace to="/crazy-wheel" />} />
          <Route path="/lightning-roulette" element={<LightningRouletteGame />} />
          <Route path="/lightningroulette" element={<Navigate replace to="/lightning-roulette" />} />
          <Route path="/metropolis-tycoon" element={<MetropolisTycoonGame />} />
          <Route path="/metropolistycoon" element={<Navigate replace to="/metropolis-tycoon" />} />
          <Route path="/tycoon-wheel" element={<Navigate replace to="/metropolis-tycoon" />} />
          <Route path="/funky-disco" element={<FunkyDiscoGame />} />
          <Route path="/funkydisco" element={<Navigate replace to="/funky-disco" />} />
          <Route path="/disco-64" element={<Navigate replace to="/funky-disco" />} />
          <Route path="/sky-blimp" element={<SkyBlimpLiveGame />} />
          <Route path="/skyblimp" element={<Navigate replace to="/sky-blimp" />} />
          <Route path="/cash-or-crash" element={<Navigate replace to="/sky-blimp" />} />
          <Route path="/metro-roll" element={<MetroRollLiveGame />} />
          <Route path="/metroroll" element={<Navigate replace to="/metro-roll" />} />
          <Route path="/monopoly-live" element={<Navigate replace to="/metro-roll" />} />
          <Route path="/metro-roll-live" element={<Navigate replace to="/metro-roll" />} />

          {/* Slot Studio + Slot Bonus Battles + Wave 9 Anime Slots + Tome of Life + 28 Standalone Slot Titles + Route Aliases */}
          <Route path="/slots" element={<SlotsGame />} />
          <Route path="/slot-factory" element={<Navigate replace to="/slots" />} />
          <Route path="/bonus-battles" element={<BonusBattlesGame />} />
          <Route path="/bonusbattles" element={<Navigate replace to="/bonus-battles" />} />
          <Route path="/slot-bonus-battles" element={<Navigate replace to="/bonus-battles" />} />
          <Route path="/celestial-princess" element={<CelestialPrincessGame />} />
          <Route path="/celestialprincess" element={<Navigate replace to="/celestial-princess" />} />
          <Route path="/starlight-princess" element={<Navigate replace to="/celestial-princess" />} />
          <Route path="/celestial-princess-1000" element={<Navigate replace to="/celestial-princess" />} />
          <Route path="/moonlight-trinity" element={<MoonlightTrinityGame />} />
          <Route path="/moonlighttrinity" element={<Navigate replace to="/moonlight-trinity" />} />
          <Route path="/trinity-grid" element={<Navigate replace to="/moonlight-trinity" />} />
          <Route path="/tomeoflife" element={<TomeOfLifeGame />} />
          <Route path="/tome-of-life" element={<TomeOfLifeGame />} />
          {STANDALONE_SLOT_ROUTES.map(({ id, path }) => (
            <Route key={id} path={path} element={<SlotsGame key={id} initialTemplateId={id} standalone />} />
          ))}
          {SLOT_ROUTE_ALIASES.map(({ path, target }) => (
            <Route key={path} path={path} element={<Navigate replace to={target} />} />
          ))}

          {/* 10 Curve & Runner Games */}
          <Route path="/crash" element={<CrashGame />} />
          <Route path="/limbo" element={<LimboGame />} />
          <Route path="/dice" element={<DiceGame />} />
          <Route path="/diceduels" element={<DiceDuelsGame />} />
          <Route path="/dice-duels" element={<Navigate replace to="/diceduels" />} />
          <Route path="/pump" element={<PumpGame />} />
          <Route path="/drill" element={<DrillGame />} />
          <Route path="/dino" element={<DinoGame />} />
          <Route path="/leverage-arena" element={<LeverageArenaGame />} />
          <Route path="/leveragearena" element={<Navigate replace to="/leverage-arena" />} />
          <Route path="/perp-arena" element={<Navigate replace to="/leverage-arena" />} />
          <Route path="/aviator-jetx" element={<AviatorJetXGame />} />
          <Route path="/aviatorjetx" element={<Navigate replace to="/aviator-jetx" />} />
          <Route path="/jetx" element={<Navigate replace to="/aviator-jetx" />} />
          <Route path="/stock-market-live" element={<StockMarketLiveGame />} />
          <Route path="/stockmarketlive" element={<Navigate replace to="/stock-market-live" />} />
          <Route path="/stock-market" element={<Navigate replace to="/stock-market-live" />} />
          <Route path="/pulse-markets" element={<PulseMarketsGame />} />
          <Route path="/pulsemarkets" element={<Navigate replace to="/pulse-markets" />} />
          <Route path="/prediction-markets" element={<Navigate replace to="/pulse-markets" />} />
          <Route path="/polymarket-5m" element={<Navigate replace to="/pulse-markets" />} />

          {/* 9 Grid & Ascent Games */}
          <Route path="/mines" element={<MinesGame />} />
          <Route path="/tower" element={<TowerGame />} />
          <Route path="/keno" element={<KenoGame />} />
          <Route path="/diamonds" element={<DiamondsGame />} />
          <Route path="/snakes" element={<SnakesGame />} />
          <Route path="/chickencross" element={<ChickenCrossGame />} />
          <Route path="/clucknboom" element={<CluckNBoomGame />} />
          <Route path="/cluck-n-boom" element={<Navigate replace to="/clucknboom" />} />
          <Route path="/moles" element={<MolesGame />} />
          <Route path="/lottery" element={<LotteryGame />} />

          {/* 12 Showcase & Physics Games */}
          <Route path="/plinko" element={<PlinkoGame />} />
          <Route path="/cases" element={<CasesGame />} />
          <Route path="/upgrader" element={<UpgraderGame />} />
          <Route path="/skin-upgrader" element={<Navigate replace to="/upgrader" />} />
          <Route path="/packs" element={<PacksGame />} />
          <Route path="/coinflip" element={<CoinFlipGame />} />
          <Route path="/coin-flip" element={<CoinFlipGame />} />
          <Route path="/flip" element={<FlipGame />} />
          <Route path="/rps" element={<RpsGame />} />
          <Route path="/rock-paper-scissors" element={<RpsGame />} />
          <Route path="/darts" element={<DartsGame />} />
          <Route path="/guess" element={<GuessGame />} />
          <Route path="/bankers-vault" element={<BankersVaultGame />} />
          <Route path="/bankersvault" element={<Navigate replace to="/bankers-vault" />} />
          <Route path="/deal-vault" element={<Navigate replace to="/bankers-vault" />} />
          <Route path="/crazy-pachinko" element={<CrazyPachinkoGame />} />
          <Route path="/crazypachinko" element={<Navigate replace to="/crazy-pachinko" />} />
          <Route path="/pachinko-live" element={<Navigate replace to="/crazy-pachinko" />} />
          <Route path="/mega-ball" element={<MegaBallGame />} />
          <Route path="/megaball" element={<Navigate replace to="/mega-ball" />} />
          <Route path="/mega-ball-100x" element={<Navigate replace to="/mega-ball" />} />
          <Route path="/skin-roulette" element={<SkinRouletteGame />} />
          <Route path="/cs2-roulette" element={<Navigate replace to="/skin-roulette" />} />
          <Route path="/x14-roulette" element={<Navigate replace to="/skin-roulette" />} />
          <Route path="/lightning-plinko" element={<LightningPlinkoGame />} />
          <Route path="/lightningplinko" element={<Navigate replace to="/lightning-plinko" />} />
          <Route path="/plinko-live" element={<Navigate replace to="/lightning-plinko" />} />
          <Route path="/case-battles" element={<CaseBattlesGame />} />
          <Route path="/casebattles" element={<Navigate replace to="/case-battles" />} />
          <Route path="/cs2-battles" element={<Navigate replace to="/case-battles" />} />
          <Route path="/cs2-case-battles" element={<Navigate replace to="/case-battles" />} />

          {/* 12 Meta / Analytics / Utility Pages */}
          <Route path="/missions" element={<MissionsPage />} />
          <Route path="/vip" element={<VipPage />} />
          <Route path="/vip-lab" element={<VipPage />} />
          <Route path="/learn" element={<LearnPage />} />
          <Route path="/risk-academy" element={<LearnPage />} />
          <Route path="/sandbox" element={<SandboxPage />} />
          <Route path="/strategy-sandbox" element={<SandboxPage />} />
          <Route path="/insights" element={<InsightsPage />} />
          <Route path="/observatory" element={<InsightsPage />} />
          <Route path="/pnl-stats" element={<InsightsPage />} />
          <Route path="/collections" element={<CollectionsPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/sports" element={<SportsbookPage />} />
          <Route path="/sports/*" element={<SportsbookPage />} />
          <Route path="/sportsbook" element={<SportsbookPage />} />
          <Route path="/sportsbook/*" element={<SportsbookPage />} />
          <Route path="/verify" element={<VerifyPage />} />
          <Route path="/race" element={<RacePage />} />
          <Route path="/promotions" element={<PromotionsPage />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/passport" element={<Navigate replace to="/profile" />} />

          <Route path="*" element={<Navigate replace to="/" />} />
        </Routes>
      </Suspense>
      <HotkeyCheatsheetModal />
    </CasinoShell>
  )
}
