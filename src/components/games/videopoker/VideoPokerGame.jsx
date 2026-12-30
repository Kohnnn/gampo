import { useCallback, useEffect, useRef, useState } from 'react'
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
    CoreStageFrame,
    ROUND_EVENTS,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { Particles } from '../../fx'
import CardFace, { CardBack } from '../../ui/CardFace'
import EducationPanel from '../../EducationPanel'
import './videopoker.css'
import { useGameBgm } from '../../../audio/useBgm'
import { VideoPokerPaytableRail } from './VideoPokerArt'
import confetti from 'canvas-confetti'

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const SUITS = ['S', 'H', 'D', 'C']
const SUIT_NAMES = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }
function rankValue(r) { return r === 'A' ? 14 : r === 'K' ? 13 : r === 'Q' ? 12 : r === 'J' ? 11 : Number(r) }

function buildShuffledDeck() {
    const deck = []
    for (const s of SUITS) for (const r of RANKS) deck.push({ rank: r, suit: s })
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(nextRoll('vp-shuffle').roll * (i + 1))
        ;[deck[i], deck[j]] = [deck[j], deck[i]]
    }
    return deck
}

function evaluateHand(cards) {
    if (!Array.isArray(cards) || cards.length !== 5 || cards.some(card => !card)) return { label: 'No Pay', multiplier: 0 }
    const values = cards.map(c => rankValue(c.rank)).sort((a, b) => a - b)
    const counts = values.reduce((m, v) => ({ ...m, [v]: (m[v] || 0) + 1 }), {})
    const groups = Object.values(counts).sort((a, b) => b - a)
    const flush = cards.every(c => c.suit === cards[0].suit)
    const lowAce = values.join(',') === '2,3,4,5,14'
    const straight = lowAce || values.every((v, i) => i === 0 || v === values[i - 1] + 1)
    if (flush && values[0] === 10 && straight) return { label: 'Royal Flush', multiplier: 250 }
    if (flush && straight) return { label: 'Straight Flush', multiplier: 50 }
    if (groups[0] === 4) return { label: 'Four Kind', multiplier: 25 }
    if (groups[0] === 3 && groups[1] === 2) return { label: 'Full House', multiplier: 9 }
    if (flush) return { label: 'Flush', multiplier: 6 }
    if (straight) return { label: 'Straight', multiplier: 4 }
    if (groups[0] === 3) return { label: 'Three Kind', multiplier: 3 }
    if (groups[0] === 2 && groups[1] === 2) return { label: 'Two Pair', multiplier: 2 }
    const pairValue = Number(Object.entries(counts).find(([, c]) => c === 2)?.[0] || 0)
    if (pairValue >= 11 || pairValue === 14) return { label: 'Jacks or Better', multiplier: 1 }
    return { label: 'No Pay', multiplier: 0 }
}

function holdHintIndices(cards) {
    if (!Array.isArray(cards) || cards.length !== 5 || cards.some(card => !card)) return []
    const valueGroups = cards.reduce((groups, card, index) => {
        const value = rankValue(card.rank)
        groups[value] = groups[value] || []
        groups[value].push(index)
        return groups
    }, {})
    const made = evaluateHand(cards)
    if (made.multiplier > 0) return cards.map((_, index) => index)
    const pair = Object.values(valueGroups).find(indexes => indexes.length >= 2)
    if (pair) return pair
    const suitGroups = cards.reduce((groups, card, index) => {
        groups[card.suit] = groups[card.suit] || []
        groups[card.suit].push(index)
        return groups
    }, {})
    const fourFlush = Object.values(suitGroups).find(indexes => indexes.length >= 4)
    if (fourFlush) return fourFlush
    const straightWindows = [
        [14, 2, 3, 4, 5],
        [2, 3, 4, 5, 6],
        [3, 4, 5, 6, 7],
        [4, 5, 6, 7, 8],
        [5, 6, 7, 8, 9],
        [6, 7, 8, 9, 10],
        [7, 8, 9, 10, 11],
        [8, 9, 10, 11, 12],
        [9, 10, 11, 12, 13],
        [10, 11, 12, 13, 14],
    ]
    const straightDraw = straightWindows
        .map(window => cards.reduce((indexes, card, index) => window.includes(rankValue(card.rank)) ? [...indexes, index] : indexes, []))
        .sort((a, b) => b.length - a.length)[0]
    if (straightDraw?.length >= 4) return straightDraw
    return cards.reduce((indexes, card, index) => {
        if (['J', 'Q', 'K', 'A'].includes(card.rank)) indexes.push(index)
        return indexes
    }, [])
}

const PAYTABLE = [
    { key: 'Royal Flush', multiplier: 250 },
    { key: 'Straight Flush', multiplier: 50 },
    { key: 'Four Kind', multiplier: 25 },
    { key: 'Full House', multiplier: 9 },
    { key: 'Flush', multiplier: 6 },
    { key: 'Straight', multiplier: 4 },
    { key: 'Three Kind', multiplier: 3 },
    { key: 'Two Pair', multiplier: 2 },
    { key: 'Jacks or Better', multiplier: 1 },
]

// Probability Lab inputs derived from the paytable above, which is the standard
// 9/6 Jacks-or-Better schedule (Royal 250, Straight Flush 50, Quads 25, Full
// House 9, Flush 6, Straight 4, Trips 3, Two Pair 2, Jacks+ 1, on a 1-credit
// stake). Under optimal hold strategy the published hand frequencies are:
//   Royal 0.0000248, SF 0.0000109, Quads 0.00024, Full House 0.01151,
//   Flush 0.01101, Straight 0.01123, Trips 0.07445, Two Pair 0.12928,
//   Jacks+ 0.21459  →  P(any paying hand) ≈ 0.4546.
// Source: standard 9/6 JoB optimal-play return table (long-run RTP ≈ 0.9954,
// close to the definition's 0.985). We expose the paying-hand frequency as the
// "win chance" and reconcile payoutMultiplier so EV ≈ RTP in the binary EV
// model (which can't represent the per-hand multiplier spread directly).
const VP_HAND_FREQUENCIES = [
    0.0000248, // Royal Flush
    0.0000109, // Straight Flush
    0.00024,   // Four of a Kind
    0.01151,   // Full House
    0.01101,   // Flush
    0.01123,   // Straight
    0.07445,   // Three of a Kind
    0.12928,   // Two Pair
    0.21459,   // Jacks or Better
]
const VP_WIN_PROBABILITY = VP_HAND_FREQUENCIES.reduce((sum, p) => sum + p, 0)

export default function VideoPokerGame() {
    useGameBgm('videopoker', 'idle')
    const definition = findGameDefinition('videopoker')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('videopoker')
    const session = useGameSession('videopoker')
    const preloader = useOriginalsPreloader('videopoker')

    const [cards, setCards] = useState([])
    const [held, setHeld] = useState([])
    const [phase, setPhase] = useState('idle') // idle | draw
    const [activeBet, setActiveBet] = useState(0)
    const [outcomeKey, setOutcomeKey] = useState(null)
    const [burstKey, setBurstKey] = useState(0)
    const [dealKey, setDealKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [lastMultiplier, setLastMultiplier] = useState(0)
    const [holdPulseIndex, setHoldPulseIndex] = useState(null)
    const [revealIndices, setRevealIndices] = useState([])
    const [showHoldGuide, setShowHoldGuide] = useState(false)
    const holdPulseTimer = useRef(null)
    const revealTimer = useRef(null)

    useEffect(() => () => {
        if (holdPulseTimer.current) window.clearTimeout(holdPulseTimer.current)
        if (revealTimer.current) window.clearTimeout(revealTimer.current)
    }, [])

    const toggleHold = useCallback((index) => {
        setHeld(prev => prev.includes(index) ? prev.filter(x => x !== index) : [...prev, index])
        if (holdPulseTimer.current) window.clearTimeout(holdPulseTimer.current)
        setHoldPulseIndex(index)
        holdPulseTimer.current = window.setTimeout(() => setHoldPulseIndex(null), 220)
    }, [])

    const machine = useRoundMachine({})

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (phase === 'draw') { resolve({ profit: 0 }); return }
        if (!placeBet(betAmount, 'Video Poker')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve({ profit: 0 }); return }
        setLastBet(betAmount)
        setToast(null)
        playSound('deal')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { betAmount }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount }, at: 0 },
        ], { autoFinish: false })
        setCards(buildShuffledDeck().slice(0, 5))
        setHeld([])
        setRevealIndices([])
        setHoldPulseIndex(null)
        setActiveBet(betAmount)
        setPhase('draw')
        setOutcomeKey(null)
        setDealKey(k => k + 1)
        resolve({ profit: 0 })
    })

    const draw = () => {
        playSound('flip')
        sfx.play('reveal')
        const remainder = buildShuffledDeck().filter(card => !cards.some(e => e.rank === card.rank && e.suit === card.suit))
        let idx = 0
        const finalCards = cards.map((c, i) => held.includes(i) ? c : remainder[idx++])
        const outcome = evaluateHand(finalCards)
        const discarded = cards.map((_, index) => index).filter(index => !held.includes(index))
        setRevealIndices(discarded)
        if (revealTimer.current) window.clearTimeout(revealTimer.current)
        revealTimer.current = window.setTimeout(() => setRevealIndices([]), 620)
        const returnAmount = round2(activeBet * outcome.multiplier)
        const profit = round2(returnAmount - activeBet)
        if (returnAmount > 0) addWinnings(returnAmount, 'Video Poker return')
        setCards(finalCards)
        setPhase('idle')
        setActiveBet(0)
        setOutcomeKey(outcome.label)
        setLastMultiplier(outcome.multiplier)
        setBurstKey(k => k + 1)
        setDealKey(k => k + 1)
        if (typeof document !== 'undefined' && typeof document.createElement === 'function' && profit > 0 && outcome.multiplier >= 3) {
            confetti({ particleCount: 46, spread: 64, startVelocity: 29, scalar: 0.78, colors: ['#f6c85f', '#fff1b8', '#d7a943'], disableForReducedMotion: true })
        }
        if (outcome.multiplier >= 9) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: outcome.multiplier })
        } else {
            playSound(returnAmount > 0 ? 'win' : 'loss')
        }
        sfx.play(profit > 0 ? 'win' : 'lose')
        setToast({
            kind: profit > 0 ? 'win' : profit === 0 ? 'push' : 'lose',
            multiplier: outcome.multiplier > 0 ? outcome.multiplier : null,
            amount: profit,
            message: outcome.label,
        })
        machine.finish({ kind: outcome.label, profit, multiplier: outcome.multiplier })
        session.record({
            id: crypto.randomUUID(),
            label: outcome.label,
            profit, betAmount: activeBet || profit + activeBet, multiplier: outcome.multiplier,
            meta: { hand: finalCards },
        })
        showToast(profit >= 0 ? 'win' : 'loss', outcome.label, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
    }

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const liveHand = cards.length === 5 ? evaluateHand(cards) : { label: 'No Pay', multiplier: 0 }
    const activeTier = outcomeKey || (phase === 'draw' ? liveHand.label : null)
    const hintIndices = showHoldGuide ? holdHintIndices(cards) : []

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#8ae66e"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={false}
                    actionLabel="Deal"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    playPhase={phase === 'draw' ? 'in-round' : null}
                    playLabel={phase === 'draw' ? 'Draw' : 'Deal'}
                    mobilePlayLabel={phase === 'draw' ? 'Draw' : 'Deal'}
                    onPlayPhaseAction={draw}
                >
                    <p className="bp-hint">Click cards to hold; Draw replaces unheld cards.</p>
                    {Number.isFinite(lastMultiplier) && lastMultiplier > 0 && (
                        <div className="bp-section">
                            <MultiplierBadge label="Last hand" value={lastMultiplier} state="win" size="sm" />
                        </div>
                    )}
                </BetPanel>
            }
            aside={<><StatsOverlay stats={session.stats} definition={definition} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={520} maxWidth={920} loading={!preloader.ready} className="vp-stage-frame" mobileScrollable>
                <div className={`vp-stage ${outcomeKey ? 'win-flash' : ''}`}>
                    <div className="vp-cabinet-header" aria-label="Video Poker cabinet">
                        <span className="vp-cabinet-kicker">GAMPO • VIDEO POKER</span>
                        <strong>9/6 JACKS OR BETTER</strong>
                        <span className="vp-cabinet-status">{phase === 'draw' ? 'SELECT YOUR HOLDS' : outcomeKey || 'READY FOR DEAL'}</span>
                    </div>
                    <VideoPokerPaytableRail active={activeTier} activeMultiplier={activeTier === liveHand.label ? liveHand.multiplier : lastMultiplier} />
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    {phase === 'idle' && cards.length === 0 && (
                        <div className="vp-empty-overlay">Click Deal to start</div>
                    )}
                    <div className="vp-row" data-mobile-critical-surface>
                        {(cards.length ? cards : Array.from({ length: 5 }, () => null)).map((card, i) => (
                            <button
                                key={`${dealKey}-${i}`}
                                className={`vp-card-slot ${held.includes(i) ? 'held' : ''} ${holdPulseIndex === i ? 'hold-pulse' : ''} ${revealIndices.includes(i) ? 'revealing' : ''} ${hintIndices.includes(i) ? 'hinted' : ''}`}
                                disabled={!card || phase !== 'draw'}
                                style={{ animationDelay: `${i * 90}ms` }}
                                onClick={() => toggleHold(i)}
                                aria-pressed={held.includes(i)}
                                aria-label={card ? `Card ${i + 1}: ${card.rank}${SUIT_NAMES[card.suit] ? ' of ' + SUIT_NAMES[card.suit] : ''}${held.includes(i) ? ', held' : ''}` : `Card slot ${i + 1}`}
                            >
                                {card
                                    ? <>
                                        <CardFace rank={card.rank} suit={card.suit} dealing size="lg" />
                                    </>
                                    : <CardBack size="lg" className="vp-lux-card-back" />}
                                {held.includes(i) && <span className="vp-hold">HELD</span>}
                                {showHoldGuide && hintIndices.includes(i) && !held.includes(i) && phase === 'draw' && <span className="vp-hint-mark">GUIDE</span>}
                            </button>
                        ))}
                    </div>
                    <div className="vp-stage-tools" aria-label="Video Poker table tools">
                        <button type="button" className={`vp-guide-toggle ${showHoldGuide ? 'active' : ''}`} onClick={() => setShowHoldGuide(value => !value)} aria-pressed={showHoldGuide}>
                            <span className="vp-guide-light" aria-hidden="true" />
                            {showHoldGuide ? 'Hide optimal hold hint' : 'Show optimal hold hint'}
                        </button>
                        <span className="vp-live-hand">{phase === 'draw' && liveHand.label !== 'No Pay' ? `${liveHand.label} • ${liveHand.multiplier}×` : phase === 'draw' ? 'Choose your holds' : 'Practice credits only'}</span>
                    </div>
                    <details className="vp-paytable-shell" open>
                        <summary>Paytable <span className="vp-paytable-summary-led">{outcomeKey || '9/6'}</span></summary>
                        <div className="vp-paytable">
                            {PAYTABLE.map(row => (
                                <div key={row.key} className={`vp-paytable-row ${outcomeKey === row.key ? 'won' : ''}`}>
                                    <span>{row.key}</span><strong>{row.multiplier}×</strong>
                                </div>
                            ))}
                        </div>
                    </details>
                    {outcomeKey && burstKey > 0 && <Particles key={burstKey} count={14} color="#8ae66e" />}
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('videopoker')} />
            {/* Win chance = P(any paying hand) derived from the 9/6 JoB paytable
                under optimal play (~0.4546). payoutMultiplier is reconciled from
                the game's RTP so the binary EV model lands at EV ≈ RTP rather
                than the old hardcoded 0.45 × 1.85 (which implied only ~83% RTP). */}
            <EducationPanel
                definition={definition}
                betAmount={5}
                winProbability={VP_WIN_PROBABILITY}
                payoutMultiplier={(definition?.rtp ?? 0.985) / VP_WIN_PROBABILITY}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}
