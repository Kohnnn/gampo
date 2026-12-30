import { memo, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, Flame, Plus, RotateCcw, Search, ShieldCheck, Trophy, Clock, GraduationCap, Pin } from 'lucide-react'
import { useCredits } from '../context/CreditContext'
import { useMissions } from '../hooks/useMissions'
import { useProgress } from '../hooks/useProgress'
import { useSidebarPins } from '../hooks/useSidebarPins'
import { useXp } from '../hooks/useXp'
import { findGameDefinition } from '../data/gameDefinitions'
import { resolveCoverSources } from '../utils/assetPaths'
import {
    featuredCollections,
    fullGameCatalog,
    liveStudioTables,
    lobbyStats,
} from '../data/casinoCatalog'
import { formatCredits, rolloverProgress } from '../utils/simulationMath'
import { deriveSessionRecap } from '../utils/sessionRecap'
import { LiveWinsTicker } from '../components/LiveWinsTicker'
import '../styles/casino.css'
import '../styles/home.css'

const filters = ['All', 'Originals', 'Slots', 'Table', 'Arcade', 'Sports']

// Compact volatility labels so the metadata chip reads fully on narrow cards
// instead of hard-truncating ("Low to ext..." -> "Low–Extreme"). Falls back to
// the source string for any label not in the map.
const VOLATILITY_ABBR = {
    'Low to extreme': 'Low–Extreme',
    'Low to medium': 'Low–Med',
    'Low to high': 'Low–High',
    'Medium to high': 'Med–High',
    'Medium high': 'Med-high',
    'Very high': 'Very high',
    'Market dependent': 'Market',
    'Target dependent': 'Target',
    'Skill dependent': 'Skill',
    'Configurable': 'Config',
}

function abbreviateVolatility(volatility) {
    if (!volatility) return 'Variable'
    return VOLATILITY_ABBR[volatility] || volatility
}

// Catalogue cover art. `alt` is empty on purpose: the game name is rendered as
// a heading beside the art, so the image is decorative and a non-empty alt
// would double-announce it. The name-initials fallback already covered a
// missing `image` prop, but not a source that 404s — that left an empty box
// with no identity. The error handler closes that gap.
function GameArt({ image, name, eager = false, highPriority = false }) {
    const [failed, setFailed] = useState(false)
    if (!image || failed) return <span>{name.slice(0, 2)}</span>
    const { src, srcSet, sizes } = resolveCoverSources(image)
    return (
        <img
            src={src}
            srcSet={srcSet}
            sizes={sizes}
            alt=""
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={highPriority ? 'high' : undefined}
            width="360"
            height="360"
            style={{ aspectRatio: 'auto', minWidth: 0, minHeight: 0 }}
            onError={() => setFailed(true)}
        />
    )
}

const labelToGameId = {
    'Dice': 'dice', 'Limbo': 'limbo', 'Keno': 'keno', 'Wheel': 'wheel', 'Roulette': 'roulette',
    'Blackjack': 'blackjack', 'Slots': 'slots', 'Coin Flip': 'coinflip', 'Rock Paper Scissors': 'rps',
    'Guess Number': 'guess', 'Hi-Lo Cards': 'hilo', 'Baccarat': 'baccarat', 'Sic Bo': 'sicbo',
    'Video Poker': 'videopoker', 'Color Pick': 'color', 'Tower Climb': 'tower', 'Lottery Draw': 'lottery',
    'Casino War': 'war', 'Chicken Cross': 'chickencross', 'Crash': 'crash', 'Plinko': 'plinko',
    'Dino Run': 'dino', 'Mines': 'mines',
}

function deriveRecentlyPlayed(transactions) {
    const seen = new Set()
    const out = []
    for (const tx of transactions) {
        if (tx.type !== 'bet') continue
        const id = labelToGameId[tx.label]
        if (!id || seen.has(id)) continue
        seen.add(id)
        const game = findGameDefinition(id)
        if (game) out.push(game)
        if (out.length >= 8) break
    }
    return out
}

function HomePage() {
    const { balance, grantPracticeCredits, resetBalance, transactions } = useCredits()
    const { pins } = useSidebarPins()
    const progress = useProgress()
    const missionProgress = useMissions()
    const xp = useXp()
    const [query, setQuery] = useState('')
    const [filter, setFilter] = useState('All')

    const wagered = transactions.filter(item => item.type === 'bet').reduce((sum, item) => sum + Math.abs(item.amount || 0), 0)
    const rollover = rolloverProgress({ wagered, required: 500 })

    const games = useMemo(() => fullGameCatalog.filter(item => {
        const haystack = `${item.name} ${item.category || ''} ${item.provider || ''} ${item.volatility || ''}`.toLowerCase()
        const matchesSearch = haystack.includes(query.trim().toLowerCase())
        const matchesFilter = filter === 'All'
            || (filter === 'Originals' && ['Arcade originals', 'Table math', 'Decision games', 'Lottery math'].includes(item.category))
            || (filter === 'Slots' && item.provider)
            || (filter === 'Table' && ['Table math', 'Card room', 'Dice table'].includes(item.category))
            || (filter === 'Arcade' && String(item.category || '').includes('Arcade'))
            || (filter === 'Sports' && item.id === 'sports')
        return matchesSearch && matchesFilter
    }), [filter, query])

    const recent = transactions.slice(0, 5)
    const liveMissions = missionProgress.missions.filter(mission => !mission.claimed).slice(0, 3)
    const sessionRecap = deriveSessionRecap({
        progressStats: progress.stats,
        missionSummary: missionProgress.summary,
        challenge: missionProgress.challenge,
        xp,
    })
    const recentlyPlayed = useMemo(() => deriveRecentlyPlayed(transactions), [transactions])
    const pinnedRow = useMemo(() => (
        pins
            .map(path => fullGameCatalog.find(game => game.path === path))
            .filter(Boolean)
            .slice(0, 12)
    ), [pins])

    // Curated rows scroll horizontally. Only the contextual rows remain
    // (recently played, pinned, recommended starters); the per-category rows
    // were removed because the filterable grid below is the canonical browse
    // surface and duplicated them verbatim.
    const recommendedRow = useMemo(() => {
        // Pick a few games with low complexity / strong educational value first
        const priority = ['dice', 'coinflip', 'limbo', 'wheel', 'blackjack', 'baccarat', 'roulette', 'videopoker']
        return priority.slice(0, 6).map(id => findGameDefinition(id)).filter(Boolean)
    }, [])

    return (
        <div className="casino-page" data-ux-surface="stage">
            <section className="casino-hero" data-ux-surface="stage">
                <div className="casino-hero-copy" data-ux-surface="stage">
                    <div className="casino-hero-visual" aria-hidden="true">
                        <svg viewBox="0 0 240 240" focusable="false">
                            <defs>
                                <radialGradient id="hero-orb" cx="50%" cy="45%" r="55%">
                                    <stop offset="0" stopColor="#ffe59a" stopOpacity=".9" />
                                    <stop offset=".35" stopColor="#d39b37" stopOpacity=".42" />
                                    <stop offset="1" stopColor="#d39b37" stopOpacity="0" />
                                </radialGradient>
                                <linearGradient id="hero-die" x1="0" y1="0" x2="1" y2="1">
                                    <stop offset="0" stopColor="#fff3ca" />
                                    <stop offset=".48" stopColor="#d7a94f" />
                                    <stop offset="1" stopColor="#714615" />
                                </linearGradient>
                            </defs>
                            <circle cx="120" cy="120" r="112" fill="url(#hero-orb)" />
                            <g transform="translate(120 120) rotate(-18) translate(-66 -66)">
                                <rect x="10" y="10" width="132" height="132" rx="30" fill="url(#hero-die)" opacity=".92" />
                                <rect x="16" y="16" width="120" height="120" rx="25" fill="none" stroke="#fff1bc" strokeOpacity=".7" strokeWidth="2" />
                                <circle cx="45" cy="45" r="10" fill="#17100a" opacity=".8" />
                                <circle cx="105" cy="45" r="10" fill="#17100a" opacity=".8" />
                                <circle cx="75" cy="75" r="10" fill="#17100a" opacity=".8" />
                                <circle cx="45" cy="105" r="10" fill="#17100a" opacity=".8" />
                                <circle cx="105" cy="105" r="10" fill="#17100a" opacity=".8" />
                            </g>
                        </svg>
                    </div>
                    <span className="casino-kicker">
                        <span className="ticker-dot" />
                        Practice Casino
                    </span>
                    <h1>GamPo</h1>
                    <p>Originals, slots, table games, and sportsbook — all in one premium casino experience. No real money, no accounts, just pure play.</p>
                    <div className="casino-actions">
                        <button className="casino-action primary" onClick={() => grantPracticeCredits(500)} data-ux-primary-action>
                            <Plus size={16} />
                            Add 500 GC
                        </button>
                        <button className="casino-action" onClick={resetBalance}>
                            <RotateCcw size={16} />
                            Reset Balance
                        </button>
                        <Link className="casino-action" to="/learn">
                            <BookOpen size={16} />
                            Probability Lab
                        </Link>
                        <Link className="casino-action" to="/verify">
                            <ShieldCheck size={16} />
                            Local Result Log
                        </Link>
                    </div>
                </div>
                <div className="casino-bank-panel">
                    <div>
                        <span>Practice Credits</span>
                        <strong>{formatCredits(balance)}</strong>
                        <button className="balance-claim-btn" onClick={() => grantPracticeCredits(1000)}>
                            Claim Credits
                        </button>
                    </div>
                    <div className="casino-progress">
                        <span style={{ width: `${rollover * 100}%` }} />
                    </div>
                    <div className="casino-stat-grid">
                        {lobbyStats.map(stat => {
                            const displayLabel = { 'Playable labs': 'Games', 'Practice balance': 'Balance', 'Cash value': 'Real money', 'Math panels': 'Fairness' }[stat.label] || stat.label
                            const displayValue = stat.label === 'Practice balance' ? formatCredits(balance) : stat.label === 'Cash value' ? 'None' : stat.value
                            return (
                                <div key={stat.label} data-stat={stat.label}>
                                    <span>{displayLabel}</span>
                                    <strong>{displayValue}</strong>
                                </div>
                            )
                        })}
                    </div>
                </div>
            </section>

            <LiveWinsTicker />

            <section className="casino-strip" data-ux-surface="card">
                {featuredCollections.map(collection => (
                    <Link key={collection.id} to={collection.path} className="collection-tile" style={{ '--accent': collection.accent }} data-ux-surface="card">
                        <span>{collection.title}</span>
                        <p>{collection.description}</p>
                    </Link>
                ))}
            </section>

            {/* Contextual discovery rows only — the curated per-category rows
                (Originals / Tables / Arcade / Slots) used to duplicate the
                filterable grid below verbatim. The grid + filters are now the
                single canonical browse surface, so we keep just the rows that
                add context the grid can't: what you played, what you pinned, and
                a beginner-friendly starter set. */}
            {recentlyPlayed.length > 0 && (
                <CategoryRow icon={<Clock size={16} />} title="Recently played" link="/activity" games={recentlyPlayed} />
            )}
            {pinnedRow.length > 0 && (
                <CategoryRow icon={<Pin size={16} />} title="Pinned games" link="/" games={pinnedRow} />
            )}
            <CategoryRow icon={<GraduationCap size={16} />} title="Featured Games" link="/originals" games={recommendedRow} eagerCount={2} />

            <section className="casino-workspace" data-ux-surface="stage">
                <main>
                    <div className="casino-toolbar">
                        <div className="casino-search">
                            <Search size={17} />
                            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search games, volatility, provider" aria-label="Search games" />
                        </div>
                        <div className="casino-filters">
                            {filters.map(item => (
                                <button key={item} className={filter === item ? 'active' : ''} aria-pressed={filter === item} onClick={() => setFilter(item)}>
                                    {item}
                                </button>
                            ))}
                        </div>
                    </div>
                    <h2 className="casino-grid-heading">All games</h2>
                    <GameGrid games={games} />
                </main>
                <aside className="casino-rail">
                    <RailBlock icon={<Flame size={16} />} title="Studio Simulations">
                        {liveStudioTables.slice(0, 3).map(table => (
                            <Link key={table.id} to={table.gamePath} className="rail-link">
                                <span>{table.name}</span>
                                <strong>{table.pace}</strong>
                            </Link>
                        ))}
                    </RailBlock>
                    <RailBlock icon={<Trophy size={16} />} title="Missions">
                        {liveMissions.length > 0 ? liveMissions.map(mission => (
                            <div key={mission.id} className="mini-progress">
                                <span>{mission.title}</span>
                                <div><i style={{ width: `${Math.min(1, mission.ratio ?? mission.progress ?? 0) * 100}%` }} /></div>
                            </div>
                        )) : (
                            <p className="muted">No unclaimed practice missions right now — open Missions to review or reset progress.</p>
                        )}
                    </RailBlock>
                    <RailBlock icon={<Flame size={16} />} title="Daily Momentum">
                        <div className="activity-mini">
                            <span>Day streak</span>
                            <strong>{progress.stats.currentDayStreak || 0} days</strong>
                        </div>
                        <div className="activity-mini">
                            <span>{xp.rank?.current?.label || 'Level'} {xp.level}</span>
                            <strong>{xp.intoLevel}/{xp.span} XP</strong>
                        </div>
                        <div className="mini-progress">
                            <span>Achievements {progress.summary.unlockedCount}/{progress.summary.total}</span>
                            <div><i style={{ width: `${progress.summary.percent || 0}%` }} /></div>
                        </div>
                    </RailBlock>
                    <RailBlock icon={<Trophy size={16} />} title="Progress Snapshot">
                        <div className="activity-mini">
                            <span>{sessionRecap.mood}</span>
                            <strong className={sessionRecap.profit >= 0 ? 'positive' : 'negative'}>
                                {sessionRecap.profit >= 0 ? '+' : ''}{formatCredits(sessionRecap.profit)}
                            </strong>
                        </div>
                        <div className="activity-mini">
                            <span>Rounds / win rate</span>
                            <strong>{sessionRecap.rounds} · {Math.round(sessionRecap.winRate * 100)}%</strong>
                        </div>
                        <div className="activity-mini">
                            <span>{sessionRecap.rankLabel} level</span>
                            <strong>Lvl {sessionRecap.level}</strong>
                        </div>
                        <div className="mini-progress">
                            <span>{sessionRecap.challengeName}</span>
                            <div><i style={{ width: `${Math.round(sessionRecap.challengeProgress * 100)}%` }} /></div>
                        </div>
                        <p className="session-recap-note">{sessionRecap.nextAction}</p>
                        <p className="session-recap-note muted">{sessionRecap.educationNote}</p>
                    </RailBlock>
                    <RailBlock icon={<ShieldCheck size={16} />} title="Recent Activity">
                        {recent.length === 0 ? (
                            <p className="muted">No simulations yet.</p>
                        ) : recent.map(item => (
                            <div key={item.id} className="activity-mini">
                                <span>{item.label || item.type}</span>
                                <strong className={(item.amount || 0) >= 0 ? 'positive' : 'negative'}>
                                    {(item.amount || 0) >= 0 ? '+' : ''}{formatCredits(item.amount || 0)}
                                </strong>
                            </div>
                        ))}
                    </RailBlock>
                </aside>
            </section>
        </div>
    )
}

function CategoryRow({ icon, title, link, games, eagerCount = 0 }) {
    if (!games || games.length === 0) return null
    return (
        <section className="category-row" data-ux-surface="card">
            <header>
                <h2>{icon}{title}</h2>
                <Link to={link}>View all</Link>
            </header>
            <div className="category-scroll">
                {games.map((game, index) => (
                    <Link key={game.id} to={game.path} className="category-card" style={{ '--accent': game.accent || '#00e701', flex: '0 0 180px' }} data-ux-surface="card">
                        <div className="category-art" style={{ height: '170px' }}>
                            <GameArt image={game.image} name={game.name} eager={index < eagerCount} highPriority={eagerCount > 0 && index === 0} />
                            {game.tag ? <span className="casino-game-tag">{game.tag}</span> : null}
                            <div className="category-card-overlay">
                                <span>{game.category || game.provider || 'GamPo Lab'}</span>
                                <strong>{game.name}</strong>
                                <div>
                                    <b>{game.rtp ? `House edge ${((1 - game.rtp) * 100).toFixed(1)}%` : 'Practice lab'}</b>
                                    <em>Play</em>
                                </div>
                            </div>
                            <i className="category-glow" />
                        </div>
                        <h3 className="sr-only">{game.name}</h3>
                        <small className="sr-only">{game.provider || game.category || 'GamPo Lab'}</small>
                    </Link>
                ))}
            </div>
        </section>
    )
}

export const GameGrid = memo(function GameGrid({ games = [], eagerCount = 0 }) {
    if (!games.length) {
        return (
            <div className="casino-empty-state">
                <strong>No matching games</strong>
                <span>Try a game name, category, volatility, provider, or mode.</span>
            </div>
        )
    }

    return (
        <div className="casino-game-grid" data-ux-surface="card">
            {games.map((game, index) => {
                const badges = [
                    `RTP ${game.rtp ? `${(game.rtp * 100).toFixed(1)}%` : 'Lab'}`,
                    abbreviateVolatility(game.volatility),
                    game.hitFrequency || game.category || 'Practice',
                ].filter(Boolean)
                const visibleBadges = badges.slice(0, 2)
                const hiddenCount = Math.max(0, badges.length - visibleBadges.length)
                return (
                    <Link key={game.id} to={game.path} className="casino-game-card" style={{ '--accent': game.accent || '#00e701' }} data-ux-surface="card">
                        <div className="casino-game-art" style={{ height: 'clamp(160px, 14vw, 190px)' }}>
                            <GameArt image={game.image} name={game.name} eager={index < eagerCount} highPriority={eagerCount > 0 && index === 0} />
                            {game.tag ? <span className="casino-game-tag">{game.tag}</span> : null}
                            <div className="casino-game-titlemark">
                                <span>{game.category?.split(' ')[0] || 'Game'}</span>
                                <strong>{game.name}</strong>
                                <div className="casino-game-overlay-meta">
                                    <b>{game.rtp ? `House edge ${((1 - game.rtp) * 100).toFixed(1)}%` : 'Practice lab'}</b>
                                    <em>Play</em>
                                </div>
                            </div>
                        </div>
                        <div className="casino-game-body">
                            <span>{game.provider || game.category || 'GamPo Lab'}</span>
                            <div className="casino-game-badges" title={[`RTP ${game.rtp ? `${(game.rtp * 100).toFixed(1)}%` : 'Lab'}`, game.volatility || 'Variable', game.hitFrequency || game.category || 'Practice'].join(' · ')}>
                                {visibleBadges.map((label, badgeIndex) => <b key={label} className={badgeIndex === 0 ? 'casino-badge-rtp' : 'casino-badge-volatility'}>{label}</b>)}
                                {hiddenCount > 0 ? <b className="casino-game-more">+{hiddenCount}</b> : null}
                            </div>
                        </div>
                    </Link>
                )
            })}
        </div>
    )
})

function RailBlock({ icon, title, children }) {
    return (
        <section className="rail-block">
            <h3>{icon}{title}</h3>
            {children}
        </section>
    )
}

export default HomePage
