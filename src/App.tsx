import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { CasinoShell } from './ui/CasinoShell'
import { HotkeyCheatsheetModal } from './ui/HotkeyCheatsheetModal'
import type { StandaloneSlotId } from './engines/slot/slotTemplates'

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

// Table & Card Games (direct per-file dynamic imports — zero barrel megachunks)
const BlackjackGame = lazy(() =>
  import('./games/tables/BlackjackGame').then((m) => ({ default: m.BlackjackGame })),
)
const BaccaratGame = lazy(() =>
  import('./games/tables/BaccaratGame').then((m) => ({ default: m.BaccaratGame })),
)
const PokerGame = lazy(() =>
  import('./games/tables/PokerGame').then((m) => ({ default: m.PokerGame })),
)
const CasinoWarGame = lazy(() =>
  import('./games/tables/CasinoWarGame').then((m) => ({ default: m.CasinoWarGame })),
)
const VideoPokerGame = lazy(() =>
  import('./games/tables/VideoPokerGame').then((m) => ({ default: m.VideoPokerGame })),
)
const HiloGame = lazy(() =>
  import('./games/tables/HiloGame').then((m) => ({ default: m.HiloGame })),
)
const SicBoGame = lazy(() =>
  import('./games/tables/SicBoGame').then((m) => ({ default: m.SicBoGame })),
)
const TarotGame = lazy(() =>
  import('./games/tables/TarotGame').then((m) => ({ default: m.TarotGame })),
)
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
const LightningDiceGame = lazy(() =>
  import('./games/tables/LightningDiceGame').then((m) => ({ default: m.LightningDiceGame })),
)
const UltimateHoldemGame = lazy(() =>
  import('./games/tables/UltimateHoldemGame').then((m) => ({ default: m.UltimateHoldemGame })),
)
const MahjongVipGame = lazy(() =>
  import('./games/tables/MahjongVipGame').then((m) => ({ default: m.MahjongVipGame })),
)
const BaccaratSqueezeGame = lazy(() =>
  import('./games/tables/BaccaratSqueezeGame').then((m) => ({ default: m.BaccaratSqueezeGame })),
)
const ThreeCardPokerGame = lazy(() =>
  import('./games/tables/ThreeCardPokerGame').then((m) => ({ default: m.ThreeCardPokerGame })),
)

// Wheel & Ribbon Games (direct per-file dynamic imports)
const RouletteGame = lazy(() =>
  import('./games/wheels/RouletteGame').then((m) => ({ default: m.RouletteGame })),
)
const WheelGame = lazy(() =>
  import('./games/wheels/WheelGame').then((m) => ({ default: m.WheelGame })),
)
const ColorPickGame = lazy(() =>
  import('./games/wheels/ColorPickGame').then((m) => ({ default: m.ColorPickGame })),
)
const SlideGame = lazy(() =>
  import('./games/wheels/SlideGame').then((m) => ({ default: m.SlideGame })),
)
const RollGame = lazy(() =>
  import('./games/wheels/RollGame').then((m) => ({ default: m.RollGame })),
)
const MetroRollLiveGame = lazy(() =>
  import('./games/wheels/MetroRollLiveGame').then((m) => ({ default: m.MetroRollLiveGame })),
)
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

// Slot Studios + 31 Standalone Slot Titles (direct per-file dynamic imports)
const SlotsGame = lazy(() =>
  import('./games/slots/SlotsGame').then((m) => ({ default: m.SlotsGame })),
)
const TomeOfLifeGame = lazy(() =>
  import('./games/slots/TomeOfLifeGame').then((m) => ({ default: m.TomeOfLifeGame })),
)
const BonusBattlesGame = lazy(() => import('./games/slots/BonusBattlesGame'))
const CelestialPrincessGame = lazy(() =>
  import('./games/slots/CelestialPrincessGame').then((m) => ({ default: m.CelestialPrincessGame })),
)
const MoonlightTrinityGame = lazy(() =>
  import('./games/slots/MoonlightTrinityGame').then((m) => ({ default: m.MoonlightTrinityGame })),
)

// Curve & Runner Games (direct per-file dynamic imports)
const CrashGame = lazy(() =>
  import('./games/curves/CrashGame').then((m) => ({ default: m.CrashGame })),
)
const LimboGame = lazy(() =>
  import('./games/curves/LimboGame').then((m) => ({ default: m.LimboGame })),
)
const DiceGame = lazy(() =>
  import('./games/curves/DiceGame').then((m) => ({ default: m.DiceGame })),
)
const DiceDuelsGame = lazy(() =>
  import('./games/curves/DiceDuelsGame').then((m) => ({ default: m.DiceDuelsGame })),
)
const PumpGame = lazy(() =>
  import('./games/curves/PumpGame').then((m) => ({ default: m.PumpGame })),
)
const DrillGame = lazy(() =>
  import('./games/curves/DrillGame').then((m) => ({ default: m.DrillGame })),
)
const DinoGame = lazy(() =>
  import('./games/curves/DinoGame').then((m) => ({ default: m.DinoGame })),
)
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
const CyberDerbyGame = lazy(() =>
  import('./games/curves/CyberDerbyGame').then((m) => ({ default: m.CyberDerbyGame })),
)

// Grid & Ascent Games (direct per-file dynamic imports)
const MinesGame = lazy(() =>
  import('./games/grids/MinesGame').then((m) => ({ default: m.MinesGame })),
)
const TowerGame = lazy(() =>
  import('./games/grids/TowerGame').then((m) => ({ default: m.TowerGame })),
)
const KenoGame = lazy(() =>
  import('./games/grids/KenoGame').then((m) => ({ default: m.KenoGame })),
)
const DiamondsGame = lazy(() =>
  import('./games/grids/DiamondsGame').then((m) => ({ default: m.DiamondsGame })),
)
const SnakesGame = lazy(() =>
  import('./games/grids/SnakesGame').then((m) => ({ default: m.SnakesGame })),
)
const ChickenCrossGame = lazy(() =>
  import('./games/grids/ChickenCrossGame').then((m) => ({ default: m.ChickenCrossGame })),
)
const CluckNBoomGame = lazy(() =>
  import('./games/grids/CluckNBoomGame').then((m) => ({ default: m.CluckNBoomGame })),
)
const MolesGame = lazy(() =>
  import('./games/grids/MolesGame').then((m) => ({ default: m.MolesGame })),
)
const LotteryGame = lazy(() =>
  import('./games/grids/LotteryGame').then((m) => ({ default: m.LotteryGame })),
)

// Showcase, Physics & CS2 Arena Games (direct per-file dynamic imports)
const PlinkoGame = lazy(() =>
  import('./games/showcase/PlinkoGame').then((m) => ({ default: m.PlinkoGame })),
)
const CasesGame = lazy(() =>
  import('./games/showcase/CasesGame').then((m) => ({ default: m.CasesGame })),
)
const CaseBattlesGame = lazy(() =>
  import('./games/showcase/CaseBattlesGame').then((m) => ({ default: m.CaseBattlesGame })),
)
const UpgraderGame = lazy(() =>
  import('./games/showcase/UpgraderGame').then((m) => ({ default: m.UpgraderGame })),
)
const PacksGame = lazy(() =>
  import('./games/showcase/PacksGame').then((m) => ({ default: m.PacksGame })),
)
const CoinFlipGame = lazy(() =>
  import('./games/showcase/CoinFlipGame').then((m) => ({ default: m.CoinFlipGame })),
)
const FlipGame = lazy(() =>
  import('./games/showcase/FlipGame').then((m) => ({ default: m.FlipGame })),
)
const RpsGame = lazy(() =>
  import('./games/showcase/RpsGame').then((m) => ({ default: m.RpsGame })),
)
const DartsGame = lazy(() =>
  import('./games/showcase/DartsGame').then((m) => ({ default: m.DartsGame })),
)
const GuessGame = lazy(() =>
  import('./games/showcase/GuessGame').then((m) => ({ default: m.GuessGame })),
)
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
const SkinJackpotGame = lazy(() =>
  import('./games/showcase/SkinJackpotGame').then((m) => ({ default: m.SkinJackpotGame })),
)
const SkinCoinflipGame = lazy(() =>
  import('./games/showcase/SkinCoinflipGame').then((m) => ({ default: m.SkinCoinflipGame })),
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
  { id: 'astral-valkyrie', path: '/astral-valkyrie' },
  { id: 'sakura-phantom', path: '/sakura-phantom' },
  { id: 'prism-pop', path: '/prism-pop' },
  { id: 'obsidian-shatter', path: '/obsidian-shatter' },
  { id: 'jade-qipao-ways', path: '/jade-qipao-ways' },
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
  { path: '/prismpop', target: '/prism-pop' },
  { path: '/jumping-wilds', target: '/prism-pop' },
  { path: '/obsidianshatter', target: '/obsidian-shatter' },
  { path: '/xbomb-shatter', target: '/obsidian-shatter' },
  { path: '/jadeqipao', target: '/jade-qipao-ways' },
  { path: '/qipao-ways', target: '/jade-qipao-ways' },
  { path: '/mahjong-ways', target: '/jade-qipao-ways' },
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
          <Route path="/lightning-dice" element={<LightningDiceGame />} />
          <Route path="/lightningdice" element={<Navigate replace to="/lightning-dice" />} />
          <Route path="/dice-tower-live" element={<Navigate replace to="/lightning-dice" />} />
          <Route path="/ultimate-holdem" element={<UltimateHoldemGame />} />
          <Route path="/ultimateholdem" element={<Navigate replace to="/ultimate-holdem" />} />
          <Route path="/uth" element={<Navigate replace to="/ultimate-holdem" />} />
          <Route path="/texas-holdem" element={<Navigate replace to="/ultimate-holdem" />} />
          <Route path="/mahjong-vip" element={<MahjongVipGame />} />
          <Route path="/mahjong" element={<Navigate replace to="/mahjong-vip" />} />
          <Route path="/mahjongvip" element={<Navigate replace to="/mahjong-vip" />} />
          <Route path="/macau-mahjong" element={<Navigate replace to="/mahjong-vip" />} />
          <Route path="/baccarat-squeeze" element={<BaccaratSqueezeGame />} />
          <Route path="/baccaratsqueeze" element={<Navigate replace to="/baccarat-squeeze" />} />
          <Route path="/squeeze-baccarat" element={<Navigate replace to="/baccarat-squeeze" />} />
          <Route path="/three-card-poker" element={<ThreeCardPokerGame />} />
          <Route path="/threecardpoker" element={<Navigate replace to="/three-card-poker" />} />
          <Route path="/3-card-poker" element={<Navigate replace to="/three-card-poker" />} />
          <Route path="/3cp" element={<Navigate replace to="/three-card-poker" />} />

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
          <Route path="/derby-live" element={<CyberDerbyGame />} />
          <Route path="/derbylive" element={<Navigate replace to="/derby-live" />} />
          <Route path="/cyber-derby" element={<Navigate replace to="/derby-live" />} />
          <Route path="/horse-racing" element={<Navigate replace to="/derby-live" />} />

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
          <Route path="/skin-jackpot" element={<SkinJackpotGame />} />
          <Route path="/skinjackpot" element={<Navigate replace to="/skin-jackpot" />} />
          <Route path="/cs2-jackpot" element={<Navigate replace to="/skin-jackpot" />} />
          <Route path="/jackpot" element={<Navigate replace to="/skin-jackpot" />} />
          <Route path="/skin-coinflip" element={<SkinCoinflipGame />} />
          <Route path="/skincoinflip" element={<Navigate replace to="/skin-coinflip" />} />
          <Route path="/cs2-coinflip" element={<Navigate replace to="/skin-coinflip" />} />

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
