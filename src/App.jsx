import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import Layout from './components/Layout'
import NotFoundPage from './components/NotFoundPage'
import ErrorBoundary from './components/ErrorBoundary'
import HomePage from './pages/HomePage'
import { SLOT_TEMPLATE_ROUTES, SLOT_TEMPLATE_ROUTE_ALIASES } from './data/slotRoutes'
import { legacySportsbookPath } from './sportsbook/sportsbookRoutes'

function lazyCasinoPage(name) {
    return lazy(() => import('./pages/CasinoPages').then(pages => ({ default: pages[name] })))
}

const OriginalsPage = lazyCasinoPage('OriginalsPage')
const SlotsLobbyPage = lazyCasinoPage('SlotsLobbyPage')
const LiveStudioPage = lazyCasinoPage('LiveStudioPage')
const MissionsPage = lazyCasinoPage('MissionsPage')
const VipPage = lazyCasinoPage('VipPage')
const LearnPage = lazyCasinoPage('LearnPage')
const ActivityPage = lazyCasinoPage('ActivityPage')
const VerifyPage = lazyCasinoPage('VerifyPage')
const RacePage = lazyCasinoPage('RacePage')
const PromotionsPage = lazyCasinoPage('PromotionsPage')

// Heavy game pages: lazy-load
const SportsPage = lazy(() => import('./pages/SportsPage'))

// Refactored per-game routes (sub-batch A + B + C + D)
const CrashGame = lazy(() => import('./components/games/crash/CrashGame'))
const PlinkoGame = lazy(() => import('./components/games/plinko/PlinkoGame'))
const DinoGame = lazy(() => import('./components/games/dino/DinoGame'))
const MinesGame = lazy(() => import('./components/games/mines/MinesGame'))
const DiceGame = lazy(() => import('./components/games/dice/DiceGame'))
const LimboGame = lazy(() => import('./components/games/limbo/LimboGame'))
const WheelGame = lazy(() => import('./components/games/wheel/WheelGame'))
const RouletteGame = lazy(() => import('./components/games/roulette/RouletteGame'))
const BaccaratGame = lazy(() => import('./components/games/baccarat/BaccaratGame'))
const SicBoGame = lazy(() => import('./components/games/sicbo/SicBoGame'))
const SlotsGame = lazy(() => import('./components/games/slots/SlotsGame'))
const TowerGame = lazy(() => import('./components/games/tower/TowerGame'))
const HiloGame = lazy(() => import('./components/games/hilo/HiloGame'))
const CoinFlipGame = lazy(() => import('./components/games/coinflip/CoinFlipGame'))
const RpsGame = lazy(() => import('./components/games/rps/RpsGame'))
const GuessGame = lazy(() => import('./components/games/guess/GuessGame'))
const ColorGame = lazy(() => import('./components/games/color/ColorGame'))
const CasinoWarGame = lazy(() => import('./components/games/war/CasinoWarGame'))
const VideoPokerGame = lazy(() => import('./components/games/videopoker/VideoPokerGame'))
const LotteryGame = lazy(() => import('./components/games/lottery/LotteryGame'))
const KenoGame = lazy(() => import('./components/games/keno/KenoGame'))
const ChickenCrossGame = lazy(() => import('./components/games/chickencross/ChickenCrossGame'))
const BlackjackGame = lazy(() => import('./components/games/blackjack/BlackjackGame'))
const PokerGame = lazy(() => import('./components/games/poker/PokerGame'))
const FlipGame = lazy(() => import('./components/games/flip/FlipGame'))
const DiamondsGame = lazy(() => import('./components/games/diamonds/DiamondsGame'))
const DartsGame = lazy(() => import('./components/games/darts/DartsGame'))
const PumpGame = lazy(() => import('./components/games/pump/PumpGame'))
const SlideGame = lazy(() => import('./components/games/slide/SlideGame'))
const MolesGame = lazy(() => import('./components/games/moles/MolesGame'))
const SnakesGame = lazy(() => import('./components/games/snakes/SnakesGame'))
const CasesGame = lazy(() => import('./components/games/cases/CasesGame'))
const CollectionsPage = lazy(() => import('./pages/CollectionsPage'))
const DrillGame = lazy(() => import('./components/games/drill/DrillGame'))
const PacksGame = lazy(() => import('./components/games/packs/PacksGame'))
const TomeOfLifeGame = lazy(() => import('./components/games/tomeoflife/TomeOfLifeGame'))
const TarotGame = lazy(() => import('./components/games/tarot/TarotGame'))
const StrategySandboxPage = lazy(() => import('./pages/StrategySandboxPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const InsightsPage = lazy(() => import('./pages/InsightsPage'))
function RouteFallback() {
    return (
        <div className="route-fallback" data-route-fallback="loading">
            <div className="route-spinner" />
            <span>Loading lab...</span>
        </div>
    )
}

function lazied(element, routeKey) {
    return (
        <ErrorBoundary key={routeKey}>
            <Suspense fallback={<RouteFallback />}>{element}</Suspense>
        </ErrorBoundary>
    )
}

function SportsLegacyRedirect() {
    const location = useLocation()
    return <Navigate to={legacySportsbookPath(location.pathname)} replace />
}

function App() {
    return (
        <Routes>
            <Route path="/" element={<Layout />}>
                <Route index element={<HomePage />} />
                <Route path="originals" element={lazied(<OriginalsPage />, 'originals')} />
                <Route path="slots-lobby" element={lazied(<SlotsLobbyPage />, 'slots-lobby')} />
                <Route path="live" element={lazied(<LiveStudioPage />, 'live')} />
                <Route path="missions" element={lazied(<MissionsPage />, 'missions')} />
                <Route path="vip" element={lazied(<VipPage />, 'vip')} />
                <Route path="learn" element={lazied(<LearnPage />, 'learn')} />
                <Route path="activity" element={lazied(<ActivityPage />, 'activity')} />
                <Route path="verify" element={lazied(<VerifyPage />, 'verify')} />
                <Route path="race" element={lazied(<RacePage />, 'race')} />
                <Route path="promotions" element={lazied(<PromotionsPage />, 'promotions')} />
                <Route path="crash" element={lazied(<CrashGame />)} />
                <Route path="plinko" element={lazied(<PlinkoGame />)} />
                <Route path="dino" element={lazied(<DinoGame />)} />
                <Route path="mines" element={lazied(<MinesGame />)} />
                <Route path="sportsbook" element={lazied(<SportsPage />)} />
                <Route path="sportsbook/:viewOrSport" element={lazied(<SportsPage />)} />
                <Route path="sports" element={<SportsLegacyRedirect />} />
                <Route path="sports/:viewOrSport" element={<SportsLegacyRedirect />} />
                <Route path="dice" element={lazied(<DiceGame />)} />
                <Route path="limbo" element={lazied(<LimboGame />)} />
                <Route path="keno" element={lazied(<KenoGame />)} />
                <Route path="wheel" element={lazied(<WheelGame />)} />
                <Route path="roulette" element={lazied(<RouletteGame />)} />
                <Route path="blackjack" element={lazied(<BlackjackGame />)} />
                <Route path="slots" element={lazied(<SlotsGame />)} />
                <Route path="coinflip" element={lazied(<CoinFlipGame />)} />
                <Route path="rps" element={lazied(<RpsGame />)} />
                <Route path="guess" element={lazied(<GuessGame />)} />
                <Route path="hilo" element={lazied(<HiloGame />)} />
                <Route path="hilocards" element={<Navigate to="/hilo" replace />} />
                <Route path="baccarat" element={lazied(<BaccaratGame />)} />
                <Route path="sicbo" element={lazied(<SicBoGame />)} />
                <Route path="videopoker" element={lazied(<VideoPokerGame />)} />
                <Route path="color" element={lazied(<ColorGame />)} />
                <Route path="colorpick" element={<Navigate to="/color" replace />} />
                <Route path="tower" element={lazied(<TowerGame />)} />
                <Route path="lottery" element={lazied(<LotteryGame />)} />
                <Route path="war" element={lazied(<CasinoWarGame />)} />
                <Route path="casinowar" element={<Navigate to="/war" replace />} />
                <Route path="chickencross" element={lazied(<ChickenCrossGame />)} />
                <Route path="poker" element={lazied(<PokerGame />)} />
                <Route path="flip" element={lazied(<FlipGame />)} />
                <Route path="diamonds" element={lazied(<DiamondsGame />)} />
                <Route path="darts" element={lazied(<DartsGame />)} />
                <Route path="pump" element={lazied(<PumpGame />)} />
                <Route path="slide" element={lazied(<SlideGame />)} />
                <Route path="moles" element={lazied(<MolesGame />)} />
                <Route path="snakes" element={lazied(<SnakesGame />)} />
                <Route path="cases" element={lazied(<CasesGame />)} />
                <Route path="collections" element={lazied(<CollectionsPage />)} />
                <Route path="drill" element={lazied(<DrillGame />)} />
                <Route path="packs" element={lazied(<PacksGame />)} />
                <Route path="tomeoflife" element={lazied(<TomeOfLifeGame />)} />
                <Route path="tarot" element={lazied(<TarotGame />)} />
                <Route path="sandbox" element={lazied(<StrategySandboxPage />)} />
                <Route path="strategy-sandbox" element={<Navigate to="/sandbox" replace />} />
                <Route path="settings" element={lazied(<SettingsPage />)} />
                <Route path="insights" element={lazied(<InsightsPage />, 'insights')} />
                <Route path="observatory" element={lazied(<InsightsPage />, 'observatory')} />
                {SLOT_TEMPLATE_ROUTES.map(route => (
                    <Route
                        key={route.id}
                        path={route.path.slice(1)}
                        element={lazied(<SlotsGame initialTemplateId={route.id} />)}
                    />
                ))}
                {SLOT_TEMPLATE_ROUTE_ALIASES.map(route => (
                    <Route
                        key={route.path}
                        path={route.path.slice(1)}
                        element={<Navigate to={route.target} replace />}
                    />
                ))}
                <Route path="risk-academy" element={<Navigate to="/learn" replace />} />
                <Route path="vip-lab" element={<Navigate to="/vip" replace />} />
                <Route path="slot-factory" element={<Navigate to="/slots" replace />} />
                <Route path="pnl-stats" element={<Navigate to="/?dock=stats" replace />} />
                <Route path="*" element={<NotFoundPage />} />
            </Route>
        </Routes>
    )
}

export default App
