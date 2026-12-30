import { useMemo, useRef, useState } from 'react'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { getBigWinThreshold,
    BetPanel,
    BigWinOverlay,
    GameShell,
    HistoryDrawer,
    RecentResultsStrip,
    StatsOverlay,
    useGameSession,
    MultiplierBadge,
    ResultToast,
    ActionLockOverlay,
    CoreStageFrame,
    ROUND_EVENTS,
    useRoundMachine,
} from '../primitives'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { Particles } from '../../fx'
import { buildBigEyeBoy, buildBigRoad, buildCockroachPig, buildSmallRoad, latestBigRoadPosition, tailRoadColumns, tailRoadDots } from './roads'
import { resolveBaccaratTicket } from './autoBets'
import CardFace, { CardBack } from '../../ui/CardFace'
import EducationPanel from '../../EducationPanel'
import './baccarat.css'
import { useGameBgm } from '../../../audio/useBgm'
import confetti from 'canvas-confetti'

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const SUITS = ['S', 'H', 'D', 'C']

function newDeck() {
    const out = []
    for (const s of SUITS) for (const r of RANKS) out.push({ rank: r, suit: s })
    // Fisher-Yates with provably-fair RNG. Each swap consumes one nonce.
    for (let i = out.length - 1; i > 0; i--) {
        const { roll } = nextRoll('baccarat')
        const j = Math.floor(roll * (i + 1))
        ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
}

function pointValue(rank) {
    if (['10', 'J', 'Q', 'K'].includes(rank)) return 0
    if (rank === 'A') return 1
    return Number(rank)
}

function handTotal(cards) {
    return cards.reduce((s, c) => s + pointValue(c.rank), 0) % 10
}

function drawBaccaratHand() {
    const deck = newDeck()
    const player = [deck[0], deck[2]]
    const banker = [deck[1], deck[3]]
    const playerTotal = handTotal(player)
    const bScore = handTotal(banker)
    if (playerTotal >= 8 || bScore >= 8) return { player, banker }

    let nextIdx = 4
    let playerThird = null
    if (playerTotal <= 5) {
        playerThird = deck[nextIdx++]
        player.push(playerThird)
    }
    // Banker rules
    let bankerDraws = false
    if (playerThird === null) {
        if (bScore <= 5) bankerDraws = true
    } else {
        const t = pointValue(playerThird.rank)
        if (bScore <= 2) bankerDraws = true
        else if (bScore === 3 && t !== 8) bankerDraws = true
        else if (bScore === 4 && [2, 3, 4, 5, 6, 7].includes(t)) bankerDraws = true
        else if (bScore === 5 && [4, 5, 6, 7].includes(t)) bankerDraws = true
        else if (bScore === 6 && [6, 7].includes(t)) bankerDraws = true
    }
    if (bankerDraws) banker.push(deck[nextIdx++])
    return { player, banker }
}

function betLabel(key) {
    switch (key) {
        case 'banker': return 'Banker'
        case 'player': return 'Player'
        case 'tie': return 'Tie'
        case 'pair_p': return 'Player Pair'
        case 'pair_b': return 'Banker Pair'
        case 'big': return 'Big'
        case 'small': return 'Small'
        default: return key
    }
}

function baccaratChipImage(amount) {
    const value = Number(amount) || 0
    if (value >= 500) return '/assets/games/chips/chip-500.webp'
    if (value >= 100) return '/assets/games/chips/chip-100.webp'
    if (value >= 25) return '/assets/games/chips/chip-25.webp'
    if (value >= 5) return '/assets/games/chips/chip-5.webp'
    return '/assets/games/chips/chip-1.webp'
}

export default function BaccaratGame() {
    useGameBgm('baccarat', 'idle')
    const definition = findGameDefinition('baccarat')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('baccarat')
    const session = useGameSession('baccarat')
    const preloader = useOriginalsPreloader('baccarat')

    const [bets, setBets] = useState({}) // { banker: amount, player: amount, tie: amount, pair_p: amount, pair_b: amount, big: amount, small: amount }
    const [betStack, setBetStack] = useState([])
    const [chip, setChip] = useState(5)
    const [hand, setHand] = useState(null)
    // Hydrate the road-map outcomes list from persisted session history so the
    // Big/Big Eye/Small/Cockroach panels are populated immediately on reload
    // (eval v3 §3b).
    const [outcomes, setOutcomes] = useState(() => {
        const seed = []
        // useGameSession serves history newest-first; reverse to oldest-first.
        const hydrated = (session.history || [])
            .map(h => h?.meta?.outcome)
            .filter(Boolean)
            .reverse()
        seed.push(...hydrated)
        return seed
    })
    const [running, setRunning] = useState(false)
    const tableRef = useRef(null)
    // Bring the dealt hands into view when a coup starts (mobile reachability).
    useScrollActionIntoView(tableRef, running, [running], { block: 'nearest' })
    const [lastWon, setLastWon] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [burstKey, setBurstKey] = useState(0)
    const [lastChips, setLastChips] = useState({})
    const [lastTotal, setLastTotal] = useState(null)
    const [toast, setToast] = useState(null)
    const [autoBetSource, setAutoBetSource] = useState('manual')

    const machine = useRoundMachine({})

    const totalStake = Object.values(bets).reduce((s, v) => s + (v || 0), 0)
    const canAddBaccaratChip = !running && Number.isFinite(balance) && totalStake + chip <= balance
    const addBet = (key) => {
        if (!canAddBaccaratChip) return
        setBets(prev => {
            const currentTotal = Object.values(prev).reduce((s, v) => s + (v || 0), 0)
            if (currentTotal + chip > balance) return prev
            setBetStack(stack => [...stack, { key, amount: chip }])
            return { ...prev, [key]: (prev[key] || 0) + chip }
        })
    }
    const undo = () => {
        if (running || !betStack.length) return
        const last = betStack[betStack.length - 1]
        setBetStack(stack => stack.slice(0, -1))
        setBets(prev => {
            const nextAmount = round2((prev[last.key] || 0) - last.amount)
            const copy = { ...prev }
            if (nextAmount > 0) copy[last.key] = nextAmount
            else delete copy[last.key]
            return copy
        })
    }
    const clear = () => {
        if (running) return
        setBets({})
        setBetStack([])
    }
    const restoreLast = () => {
        if (running) return
        if (!Object.keys(lastChips).length) {
            showToast('error', 'No previous bets', 'Place chips to seed Repeat')
            return
        }
        const repeatStake = Object.values(lastChips).reduce((sum, amount) => sum + (Number(amount) || 0), 0)
        if (repeatStake > balance) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(repeatStake)}`)
            return
        }
        setBets({ ...lastChips })
        setBetStack(Object.entries(lastChips).map(([key, amount]) => ({ key, amount })))
    }

    const performPlay = ({ mode, betAmount } = {}) => new Promise(resolve => {
        if (running) {
            resolve(rejectedResult('active-obligation'))
            return
        }
        const { bets: activeBets, stake, source } = resolveBaccaratTicket({ currentBets: bets, lastChips, outcomes, mode, betAmount })
        if (activeBets !== bets && stake > 0) setBets({ ...activeBets })
        setAutoBetSource(source)
        if (stake <= 0) {
            showToast('error', 'No bets', mode === 'auto' ? 'Select Banker or Player to seed Auto' : 'Place chips first')
            resolve(notAdmittedResult('invalid-input', { stopAuto: true }))
            return
        }
        if (!placeBet(stake, 'Baccarat')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(stake)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastChips({ ...activeBets })
        setLastTotal(stake)
        setToast(null)
        playSound('deal')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { stake }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount: stake, bets: activeBets }, at: 0 },
        ], { autoFinish: false })
        setRunning(true)
        const next = drawBaccaratHand()
        const playerScore = handTotal(next.player)
        const bankerScore = handTotal(next.banker)
        const outcome = playerScore === bankerScore ? 'T' : playerScore > bankerScore ? 'P' : 'B'
        const playerPair = next.player[0].rank === next.player[1].rank
        const bankerPair = next.banker[0].rank === next.banker[1].rank
        const totalCards = next.player.length + next.banker.length

        const payouts = {
            // On a tie, Banker/Player bets PUSH (refund stake = 1x) per standard
            // baccarat rules. Previously a tie returned 0, dropping banker RTP
            // from ~98.9% to ~89%.
            banker: outcome === 'B' ? 1.95 : outcome === 'T' ? 1 : 0,
            player: outcome === 'P' ? 2 : outcome === 'T' ? 1 : 0,
            tie: outcome === 'T' ? 9 : 0,
            pair_p: playerPair ? 12 : 0,
            pair_b: bankerPair ? 12 : 0,
            big: totalCards >= 5 ? 1.54 : 0,
            small: totalCards === 4 ? 2.5 : 0,
        }

        let totalReturn = 0
        for (const [k, amount] of Object.entries(activeBets)) {
            if (!amount) continue
            const mult = payouts[k] || 0
            totalReturn += amount * mult
        }
        totalReturn = round2(totalReturn)
        const profit = round2(totalReturn - stake)
        if (totalReturn > 0) addWinnings(totalReturn, 'Baccarat return')
        const effectiveMult = stake > 0 ? totalReturn / stake : 0
        setHand(next)
        setOutcomes(prev => [...prev, outcome])
        setLastWon(profit > 0)
        setBurstKey(k => k + 1)
        const naturalWin = (outcome === 'P' && playerScore >= 8) || (outcome === 'B' && bankerScore >= 8)
        if (typeof document !== 'undefined' && typeof document.createElement === 'function' && naturalWin && profit > 0) {
            confetti({ particleCount: 42, spread: 62, startVelocity: 28, scalar: 0.78, colors: ['#f6c85f', '#fff1b8', '#d7a943'], disableForReducedMotion: true })
        }
        if (effectiveMult >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: effectiveMult })
        } else {
            playSound(profit > 0 ? 'win' : 'loss')
        }
        sfx.play(profit > 0 ? 'win' : 'lose')
        setToast({
            kind: profit > 0 ? 'win' : profit === 0 ? 'push' : 'lose',
            multiplier: effectiveMult > 0 ? effectiveMult : null,
            amount: profit,
            message: `Baccarat ${outcome === 'B' ? 'Banker' : outcome === 'P' ? 'Player' : 'Tie'}`,
        })
        machine.finish({ kind: outcome, profit, multiplier: effectiveMult, playerScore, bankerScore })
        session.record({
            id: crypto.randomUUID(),
            label: `${outcome} ${playerScore}-${bankerScore}`,
            profit, betAmount: stake,
            meta: { outcome, playerScore, bankerScore, playerPair, bankerPair },
        })
        showToast(profit >= 0 ? 'win' : 'loss', `Baccarat ${outcome === 'B' ? 'Banker' : outcome === 'P' ? 'Player' : 'Tie'}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
        setBets({})
        setBetStack([])
        setRunning(false)
        resolve({ profit })
    })

    const bigRoad = useMemo(() => buildBigRoad(outcomes), [outcomes])
    const bigEye = useMemo(() => buildBigEyeBoy(bigRoad), [bigRoad])
    const smallRoad = useMemo(() => buildSmallRoad(bigRoad), [bigRoad])
    const cockroachPig = useMemo(() => buildCockroachPig(bigRoad), [bigRoad])
    const bigRoadLatest = useMemo(() => latestBigRoadPosition(bigRoad), [bigRoad])
    const bigRoadTail = useMemo(() => tailRoadColumns(bigRoad, 32), [bigRoad])
    const bigEyeTail = useMemo(() => tailRoadDots(bigEye, 36), [bigEye])
    const smallRoadTail = useMemo(() => tailRoadDots(smallRoad, 36), [smallRoad])
    const cockroachTail = useMemo(() => tailRoadDots(cockroachPig, 36), [cockroachPig])
    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const playerScore = hand ? handTotal(hand.player) : null
    const bankerScore = hand ? handTotal(hand.banker) : null
    const winner = hand ? (playerScore === bankerScore ? 'tie' : playerScore > bankerScore ? 'player' : 'banker') : null
    const selectedBets = Object.entries(bets).filter(([, amount]) => amount > 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#f05252"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    ticketStake={({ mode, betAmount }) => resolveBaccaratTicket({ currentBets: bets, lastChips, outcomes, mode, betAmount }).stake}
                    runningRound={running}
                    actionLabel="Deal Baccarat"
                    mobilePlayLabel="Deal"
                    onPlay={performPlay}
                    lastBet={lastTotal}
                >
                    <div className="bp-section">
                        <label className="bp-label">Chip</label>
                        <div className="bp-row">
                            {[1, 5, 25, 100, 500].flatMap(v => [
                                <img key={`${v}-chip`} className="bp-chip-option-image" src={baccaratChipImage(v)} alt="" aria-hidden="true" />,
                                <button key={v} type="button" className={`bp-bet-btn bp-chip-choice ${chip === v ? 'active' : ''}`} disabled={running} onClick={() => setChip(v)} aria-label={`Select ${v} chip`}>{v}</button>,
                            ])}
                        </div>
                    </div>
                    <div className="bp-row">
                        <button type="button" className="bp-bet-btn" onClick={undo} disabled={running || !betStack.length}>Undo</button>
                        <button type="button" className="bp-bet-btn" onClick={clear} disabled={running || !totalStake}>Clear</button>
                        <button type="button" className="bp-bet-btn" onClick={restoreLast} disabled={running || !Object.keys(lastChips).length}>Repeat</button>
                    </div>
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={620} maxWidth={960} loading={!preloader.ready} className="bac-stage-frame" mobileScrollable>
                <div
                    className={`bac-stage ${running ? 'is-dealing' : ''} ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}
                    data-baccarat-auto-source={autoBetSource}
                >
                    <RecentResultsStrip results={session.stats.lastResults} />
                    <p className="bac-shortcut-hint" aria-hidden="true">Space · Deal coup</p>
                    {!hand && totalStake <= 0 && (
                        <p className="bac-hint">Place chips on Banker / Player / Tie, then deal.</p>
                    )}
                    <div className="bac-meta">
                        <MultiplierBadge label="Stake" value={totalStake} suffix="" size="sm" state={running ? 'active' : 'idle'} />
                    </div>
                    <div className={`bac-round-status ${winner || 'idle'}`}>
                        <div>
                            <span>Round</span>
                            <strong>{running ? 'Dealing' : winner ? `${betLabel(winner)} wins` : 'Open'}</strong>
                        </div>
                        <div>
                            <span>Score</span>
                            <strong>{hand ? `${playerScore} - ${bankerScore}` : '—'}</strong>
                        </div>
                        <div>
                            <span>Ticket</span>
                            <strong>{selectedBets.length ? `${formatCredits(totalStake)} / ${selectedBets.length} bet${selectedBets.length === 1 ? '' : 's'}` : 'No chips'}</strong>
                        </div>
                    </div>
                    {winner && !running && (
                        <div className={`bac-winning-banner ${winner}`} role="status" aria-live="polite">
                            <span className="bac-winning-banner-kicker">Winning hand</span>
                            <strong>{winner === 'tie' ? 'Tie hand' : `${winner === 'player' ? 'Player' : 'Banker'} takes the coup`}</strong>
                            <span className="bac-winning-banner-score">{playerScore} — {bankerScore}</span>
                        </div>
                    )}
                    <div className="bac-ticket-strip">
                        {selectedBets.length === 0 ? (
                            <span>Tap Banker, Player, Tie, pairs, Big, or Small before dealing.</span>
                        ) : selectedBets.map(([key, amount]) => (
                            <span key={key} className={`bac-ticket-chip ${key}`}>
                                <b>{betLabel(key)}</b>
                                <em>{formatCredits(amount)}</em>
                            </span>
                        ))}
                    </div>
                    <div className="bac-table-ornament" aria-hidden="true">
                        <svg viewBox="0 0 820 120" preserveAspectRatio="none">
                            <defs>
                                <linearGradient id="bac-rail" x1="0" x2="1">
                                    <stop offset="0" stopColor="#ffe680" stopOpacity="0" />
                                    <stop offset=".5" stopColor="#ffe680" stopOpacity=".64" />
                                    <stop offset="1" stopColor="#ffe680" stopOpacity="0" />
                                </linearGradient>
                            </defs>
                            <path d="M12 92 Q410 8 808 92" fill="none" stroke="url(#bac-rail)" strokeWidth="2" />
                            <path d="M104 94 Q410 34 716 94" fill="none" stroke="#00e701" strokeOpacity=".18" strokeWidth="1" strokeDasharray="2 9" />
                            <circle cx="410" cy="68" r="18" fill="none" stroke="#ffe680" strokeOpacity=".26" />
                            <circle cx="410" cy="68" r="4" fill="#ffe680" fillOpacity=".66" />
                        </svg>
                    </div>
                    <div className="bac-vip-deck">
                    <div className="bac-table" ref={tableRef}>
                        <div className={`bac-side ${winner === 'player' ? 'winner' : ''} ${playerScore >= 8 ? 'natural' : ''}`}>
                            <h3>Player</h3>
                            <div className={`bac-score ${winner === 'player' ? 'winner-total' : ''}`}>{playerScore ?? '--'}</div>
                            {playerScore !== null && <span className={`bac-total-callout ${playerScore >= 8 ? 'bac-natural-badge' : ''}`}>{playerScore >= 8 ? `Natural ${playerScore}` : winner === 'player' ? 'Winning hand' : 'Player total'}</span>}
                            <div className="bac-cards">
                                {(hand?.player || [{}, {}]).map((c, i) => c.rank ? (
                                    <CardFace key={i} rank={c.rank} suit={c.suit} dealing className="bac-card-reveal" size="lg" />
                                ) : <CardBack key={i} size="lg" />)}
                            </div>
                        </div>
                        <div className={`bac-side ${winner === 'banker' ? 'winner' : ''} ${bankerScore >= 8 ? 'natural' : ''}`}>
                            <h3>Banker</h3>
                            <div className={`bac-score ${winner === 'banker' ? 'winner-total' : ''}`}>{bankerScore ?? '--'}</div>
                            {bankerScore !== null && <span className={`bac-total-callout ${bankerScore >= 8 ? 'bac-natural-badge' : ''}`}>{bankerScore >= 8 ? `Natural ${bankerScore}` : winner === 'banker' ? 'Winning hand' : 'Banker total'}</span>}
                            <div className="bac-cards">
                                {(hand?.banker || [{}, {}]).map((c, i) => c.rank ? (
                                    <CardFace key={i} rank={c.rank} suit={c.suit} dealing className="bac-card-reveal" size="lg" />
                                ) : <CardBack key={i} size="lg" />)}
                            </div>
                        </div>
                    </div>

                    <div className="bac-scoreboard-stack">
                    <div className="bac-bead-plate" aria-label="Baccarat bead plate">
                        <div className="bac-scoreboard-heading"><span>Bead Plate</span><small>Recent coups</small></div>
                        <div className="bac-bead-grid">
                            {outcomes.slice(-24).map((outcome, index) => (
                                <span key={`${outcome}-${index}`} className={`bac-bead-tile ${outcome === 'B' ? 'banker' : outcome === 'P' ? 'player' : 'tie'}`} aria-label={`${betLabel(outcome === 'B' ? 'banker' : outcome === 'P' ? 'player' : 'tie')} result`}>{outcome}</span>
                            ))}
                            {outcomes.length === 0 && <span className="bac-bead-empty">Awaiting first coup</span>}
                        </div>
                    </div>

                    <div className="bac-roads">
                        <div className="bac-road-card">
                            <h4>Big Road</h4>
                            <div className="bac-road-grid">
                                {bigRoadTail.columns.map((col, ci) => col.items.map((it, ri) => (
                                    <div
                                        key={`${bigRoadTail.offset + ci}-${ri}`}
                                        className={`bac-road-cell ${it.type === 'B' ? 'banker' : it.type === 'P' ? 'player' : 'tie'} ${it.tie ? 'has-tie' : ''} ${bigRoadLatest?.colIndex === bigRoadTail.offset + ci && bigRoadLatest?.rowIndex === ri ? 'latest' : ''}`}
                                        style={{ gridRow: ri + 1, gridColumn: ci + 1 }}
                                        aria-label={`${it.type === 'B' ? 'Banker' : it.type === 'P' ? 'Player' : 'Tie'} road cell${it.tie ? ' with tie' : ''}`}
                                    />
                                )))}
                            </div>
                        </div>
                        <div className="bac-road-card">
                            <h4>Big Eye Boy</h4>
                            <div className="bac-road-grid">
                                {bigEyeTail.dots.map((d, i) => (
                                    <div key={`${bigEyeTail.offset}-${i}`} className={`bac-road-cell ${d === 'red' ? 'dot-red' : 'dot-blue'} ${bigEyeTail.offset + i === bigEye.length - 1 ? 'latest' : ''}`} />
                                ))}
                            </div>
                            <h4 style={{ marginTop: 4 }}>Small Road</h4>
                            <div className="bac-road-grid">
                                {smallRoadTail.dots.map((d, i) => (
                                    <div key={`${smallRoadTail.offset}-${i}`} className={`bac-road-cell ${d === 'red' ? 'dot-red' : 'dot-blue'} ${smallRoadTail.offset + i === smallRoad.length - 1 ? 'latest' : ''}`} />
                                ))}
                            </div>
                            <h4 style={{ marginTop: 4 }}>Cockroach Pig</h4>
                            <div className="bac-road-grid">
                                {cockroachTail.dots.map((d, i) => (
                                    <div key={`${cockroachTail.offset}-${i}`} className={`bac-road-cell ${d === 'red' ? 'dot-red' : 'dot-blue'} ${cockroachTail.offset + i === cockroachPig.length - 1 ? 'latest' : ''}`} />
                                ))}
                            </div>
                        </div>
                    </div>
                    </div>
                    </div>

                    <div className="bac-bets" data-mobile-critical-surface>
                        {[
                            { key: 'banker', label: 'Banker 1.95×', cls: 'banker' },
                            { key: 'player', label: 'Player 2×', cls: 'player' },
                            { key: 'tie', label: 'Tie 9×', cls: 'tie' },
                            { key: 'pair_p', label: 'Player Pair 12×', cls: 'player' },
                            { key: 'pair_b', label: 'Banker Pair 12×', cls: 'banker' },
                            { key: 'big', label: 'Big 1.54×', cls: 'tie' },
                            { key: 'small', label: 'Small 2.5×', cls: 'tie' },
                        ].map(b => (
                            <button key={b.key} type="button" className={`bac-bet-cell ${b.cls} ${bets[b.key] ? 'has-bet' : ''}`} aria-pressed={Boolean(bets[b.key])} disabled={!canAddBaccaratChip} onClick={() => addBet(b.key)}>
                                <span className="bac-medallion-label">{b.label}</span>{bets[b.key] ? <><img className="bac-bet-chip" src={baccaratChipImage(bets[b.key])} alt="" /><em className="bac-medallion-stake">{formatCredits(bets[b.key])}</em></> : null}
                            </button>
                        ))}
                    </div>

                    {lastWon && burstKey > 0 && <Particles key={burstKey} count={14} color="#f6c85f" />}
                    <ActionLockOverlay active={running} label="Dealing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('baccarat')} />
            <EducationPanel definition={definition} betAmount={chip} winProbability={0.4586} payoutMultiplier={1.95} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
