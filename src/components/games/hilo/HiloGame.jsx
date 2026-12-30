import { useCallback, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { funBoostedRtp } from '../../../utils/funMode'
import { nextRoll } from '../../../utils/fairRng'
import { getBigWinThreshold,
    BetPanel,
    BigWinOverlay,
    GameShell,
    HistoryDrawer,
    RecentResultsStrip,
    StatsOverlay,
    useGameSession,
    SegmentedModeTabs,
    MultiplierBadge,
    ResultToast,
    ActionLockOverlay,
    CoreStageFrame,
    ROUND_EVENTS,
    buildEvents,
    useRoundMachine,
} from '../primitives'
import { notAdmittedResult } from '../primitives/autoAccounting'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import CardFace, { CardBack } from '../../ui/CardFace'
import '../../ui/card-face.css'
import { Particles } from '../../fx'
import EducationPanel from '../../EducationPanel'
import './hilo.css'
import { useGameBgm } from '../../../audio/useBgm'

// Wave 2 retrofit. Hilo now uses the shared CardFace primitive and the
// round event machine. Stake guide section 7: deal 220-320ms travel,
// flip 260-420ms 3D rotate.
const FLIP_DURATION_MS = 380
const HILO_RTP = 0.96
const SUITS = ['S', 'H', 'D', 'C']

export function hiloPayModel(rank, direction, effectiveRtp = HILO_RTP) {
    const winChance = direction === 'higher' ? (13 - rank) / 13 : (rank - 1) / 13
    // On Ace->Higher and King->Lower (12/13 win chance), a tie refund plus a
    // >1.00x win payout would exceed 100% RTP. Treat equal-rank ties at those
    // two boundaries as losses so every valid bet stays strictly RTP-locked.
    const tieIsLoss = (direction === 'higher' && rank === 1) || (direction === 'lower' && rank === 13)
    const pushChance = tieIsLoss ? 0 : (1 / 13)
    const hiloTargetRtp = effectiveRtp - pushChance
    const payout = winChance > 0 ? hiloTargetRtp / winChance : 0
    return { winChance, tieIsLoss, pushChance, payout }
}

const renderRank = (v) => v === 1 ? 'A' : v === 11 ? 'J' : v === 12 ? 'Q' : v === 13 ? 'K' : String(v)

// The live ladder quotes a 52-card deck with the anchor card removed.  The
// older hiloPayModel export remains available for the payout contract used by
// the simulator's compatibility tests, while the table surface uses these
// exact remaining-card counts.
export function hiloDeckDecisions(rank, effectiveRtp = HILO_RTP) {
    const higher = 4 * (13 - rank)
    const lower = 4 * (rank - 1)
    const same = 3
    const total = 51
    const quote = (key, label, count) => ({
        key,
        label,
        count,
        probability: count / total,
        multiplier: count > 0 ? effectiveRtp / (count / total) : 0,
    })
    if (rank === 1) return [quote('higher', 'Higher', higher), quote('same', 'Same', same)]
    if (rank === 13) return [quote('same', 'Same', same), quote('lower', 'Lower', lower)]
    return [
        quote('higherOrSame', 'Higher or Same', higher + same),
        quote('lowerOrSame', 'Lower or Same', lower + same),
    ]
}

function LuxuryAnchorCard({ card, className = '' }) {
    const rank = renderRank(card.rank)
    const suit = { S: '♠', H: '♥', D: '♦', C: '♣' }[card.suit] || card.suit
    const red = card.suit === 'H' || card.suit === 'D'
    return (
        <span className={`hilo-anchor-card ${red ? 'red' : ''} ${className}`} role="img" aria-label={`${rank} of ${suit}`}>
            <svg viewBox="0 0 180 250" aria-hidden="true" focusable="false">
                <defs>
                    <linearGradient id="hiloCardSheen" x1="0" x2="1" y1="0" y2="1">
                        <stop offset="0" stopColor="#fffdf6" />
                        <stop offset=".52" stopColor="#f4efe2" />
                        <stop offset="1" stopColor="#d8cfbc" />
                    </linearGradient>
                    <linearGradient id="hiloGoldEdge" x1="0" x2="1">
                        <stop offset="0" stopColor="#8f6a2a" />
                        <stop offset=".5" stopColor="#f5d37a" />
                        <stop offset="1" stopColor="#8f6a2a" />
                    </linearGradient>
                </defs>
                <rect x="4" y="4" width="172" height="242" rx="18" fill="url(#hiloCardSheen)" stroke="url(#hiloGoldEdge)" strokeWidth="4" />
                <rect x="12" y="12" width="156" height="226" rx="13" fill="none" stroke="#a8894f" strokeOpacity=".35" />
                <g className="hilo-anchor-corner" fill="currentColor" textAnchor="middle">
                    <text x="29" y="39">{rank}</text><text x="29" y="59" className="suit">{suit}</text>
                    <text x="151" y="215" transform="rotate(180 151 215)">{rank}</text><text x="151" y="195" transform="rotate(180 151 195)" className="suit">{suit}</text>
                </g>
                <text x="90" y="146" className="hilo-anchor-center-suit" textAnchor="middle" fill="currentColor">{suit}</text>
                <path d="M24 24h74" stroke="#fff" strokeOpacity=".7" strokeWidth="2" strokeLinecap="round" />
            </svg>
        </span>
    )
}

function HiloDeckStack() {
    return (
        <svg className="hilo-deck-stack" viewBox="0 0 260 190" aria-hidden="true" focusable="false">
            <g className="hilo-deck-shadow">
                <rect x="45" y="28" width="132" height="148" rx="14" transform="rotate(-9 111 102)" />
                <rect x="60" y="22" width="132" height="148" rx="14" transform="rotate(-4 126 96)" />
            </g>
            <rect className="hilo-deck-card" x="73" y="20" width="132" height="148" rx="14" />
            <rect className="hilo-deck-inset" x="84" y="31" width="110" height="126" rx="10" />
            <path className="hilo-deck-mark" d="m139 61 8 16 18 2-13 12 4 18-17-9-17 9 4-18-13-12 18-2Z" />
            <path className="hilo-deck-sheen" d="M91 42h78" />
        </svg>
    )
}

function pickSuit(rng) {
    const idx = Math.floor(rng().roll * SUITS.length)
    return SUITS[Math.min(SUITS.length - 1, Math.max(0, idx))]
}

export default function HiloGame() {
    useGameBgm('hilo', 'idle')
    const definition = findGameDefinition('hilo')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('hilo')
    const session = useGameSession('hilo')
    const preloader = useOriginalsPreloader('hilo')

    const [direction, setDirection] = useState('higher')
    const [currentCard, setCurrentCard] = useState({ rank: 7, suit: 'S' })
    const [nextCard, setNextCard] = useState(null)
    const [streak, setStreak] = useState(0)
    const [flipping, setFlipping] = useState(false)
    const [lastWon, setLastWon] = useState(null)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [revealedFace, setRevealedFace] = useState(false)
    const [decision, setDecision] = useState('higherOrSame')
    const [stakeAmount, setStakeAmount] = useState(5)
    const [ladderMultiplier, setLadderMultiplier] = useState(1)
    const [cardTrail, setCardTrail] = useState([])
    const [lockedStake, setLockedStake] = useState(null)
    const { schedule } = useCancellableTimeouts()

    const effectiveRtp = funBoostedRtp(HILO_RTP)
    const { winChance, tieIsLoss, payout } = hiloPayModel(currentCard.rank, direction, effectiveRtp)
    const liveDecisions = hiloDeckDecisions(currentCard.rank, effectiveRtp)
    const selectedDecision = liveDecisions.find(item => item.key === decision) || liveDecisions[0]

    const drawCard = useCallback(() => ({
        rank: Math.floor(nextRoll('hilo').roll * 13) + 1,
        suit: pickSuit(() => nextRoll('hilo')),
    }), [])

    const cashOut = useCallback(() => {
        if (flipping || streak < 1 || !lockedStake) return
        const returnAmount = round2(lockedStake * ladderMultiplier)
        const profit = round2(returnAmount - lockedStake)
        addWinnings(returnAmount, 'Hi-Lo cash out')
        setToast({ kind: 'win', multiplier: ladderMultiplier, amount: profit, message: `Streak secured at ${ladderMultiplier.toFixed(2)}x` })
        setStreak(0)
        setLadderMultiplier(1)
        setCardTrail([])
        setLockedStake(null)
        session.record({ id: crypto.randomUUID(), label: `Cash out → ${ladderMultiplier.toFixed(2)}x`, profit, betAmount: lockedStake, meta: { ladderMultiplier } })
    }, [addWinnings, flipping, ladderMultiplier, lockedStake, session, streak])

    const handleSkip = useCallback(() => {
        if (flipping) return
        const skipped = drawCard()
        setCurrentCard(skipped)
        setNextCard(null)
        setRevealedFace(false)
        setLastWon(null)
        setToast({ kind: 'bet', amount: 0, message: streak > 0 ? 'Anchor cycled — streak remains live' : 'Anchor card cycled' })
    }, [drawCard, flipping, streak])

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setFlipping(true)
                setRevealedFace(false)
                break
            case ROUND_EVENTS.STAGE_SELECT:
                if (ev.payload?.kind === 'card-flip-start') sfx.play('flip')
                break
            case ROUND_EVENTS.RNG_REVEAL:
                if (ev.payload?.card) {
                    setNextCard(ev.payload.card)
                    setRevealedFace(true)
                }
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, push, profit, multiplier, card } = ev.payload || {}
                setLastWon(push ? null : !!won)
                setBurstKey(k => k + 1)
                setToast({
                    kind: push ? 'push' : won ? 'win' : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: push ? 'Push' : won ? `Hi-Lo hit ${renderRank(card.rank)}` : `Hi-Lo miss ${renderRank(card.rank)}`,
                })
                if (won) sfx.play('win'); else if (!push) sfx.play('lose')
                break
            }
            case ROUND_EVENTS.INPUT_UNLOCK:
                setFlipping(false)
                break
            default:
                break
        }
    }, [sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const performPlay = ({ betAmount, choice = null }) => new Promise(resolve => {
        const progressive = choice !== null
        const liveChoice = progressive ? (liveDecisions.find(item => item.key === choice) || selectedDecision) : null
        if ((!progressive && winChance <= 0) || (progressive && (!liveChoice || liveChoice.count <= 0))) {
            showToast('error', 'No winning cards', 'Choose other direction')
            resolve(notAdmittedResult('no-winning-cards', { stopAuto: true }))
            return
        }
        const shouldCharge = !progressive || streak < 1
        if (shouldCharge && !placeBet(betAmount, 'Hi-Lo')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(notAdmittedResult('insufficient-funds', { stopAuto: true })); return }
        if (progressive && shouldCharge) setLockedStake(betAmount)
        setLastBet(betAmount)
        setStakeAmount(betAmount)
        setToast(null)
        playSound('flip')
        sfx.play('click')

        const next = drawCard()
        const push = progressive ? false : !tieIsLoss && next.rank === currentCard.rank
        const won = progressive
            ? choice === 'higher' ? next.rank > currentCard.rank
                : choice === 'lower' ? next.rank < currentCard.rank
                    : choice === 'same' ? next.rank === currentCard.rank
                        : choice === 'higherOrSame' ? next.rank >= currentCard.rank
                            : next.rank <= currentCard.rank
            : direction === 'higher' ? next.rank > currentCard.rank : next.rank < currentCard.rank
        const roundPayout = progressive ? liveChoice.multiplier : payout
        // Keep the legacy settlement expression intact for the simulator
        // contract. Progressive rounds hold that return until Cash Out.
        const returnAmount = push ? betAmount : won ? round2(betAmount * payout) : 0
        const progressiveReturnAmount = progressive ? 0 : returnAmount
        const profit = round2(returnAmount - betAmount)
        const progressiveProfit = progressive ? (won ? 0 : round2(-betAmount)) : profit

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { current: currentCard, direction, choice }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, direction, choice }, 0)
            api.push(ROUND_EVENTS.STAGE_SELECT, { kind: 'card-flip-start' }, 60)
            api.push(ROUND_EVENTS.RNG_REVEAL, { card: next }, FLIP_DURATION_MS - 60)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                push,
                profit: progressiveProfit,
                multiplier: won ? roundPayout : 0,
                card: next,
                direction,
                choice,
            }, FLIP_DURATION_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: progressiveReturnAmount }, FLIP_DURATION_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, FLIP_DURATION_MS + 220)
        })
        machine.start(events, { autoFinish: false })

        schedule(() => {
            if (progressiveReturnAmount > 0) addWinnings(progressiveReturnAmount, 'Hi-Lo return')
            setCurrentCard(next)
            if (progressive && won) {
                const nextLadder = round2(ladderMultiplier * roundPayout)
                setLadderMultiplier(nextLadder)
                setCardTrail(prev => [...prev, { card: next, multiplier: nextLadder }])
                setStreak(prev => prev + 1)
            } else if (progressive) {
                setStreak(0)
                setLadderMultiplier(1)
                setCardTrail([])
                setLockedStake(null)
            } else {
                setStreak(prev => won ? prev + 1 : 0)
            }
            if (won && !progressive && roundPayout >= 5) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit: progressiveProfit, multiplier: roundPayout })
            } else {
                playSound(won ? 'win' : push ? 'click' : 'loss')
            }
            session.record({
                id: crypto.randomUUID(),
                label: push ? 'Push' : won ? `Win → ${renderRank(next.rank)}` : `Miss → ${renderRank(next.rank)}`,
                profit: progressiveProfit, betAmount,
                meta: { current: currentCard, next, direction, choice, multiplier: roundPayout },
            })
            showToast(won ? 'win' : push ? 'bet' : 'loss', push ? 'Push' : won ? 'Hi-Lo hit' : 'Hi-Lo miss', `${progressiveProfit >= 0 ? '+' : ''}${formatCredits(progressiveProfit)}`)
            resolve({ profit: progressiveProfit })
        }, FLIP_DURATION_MS + 240)
    })

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#c8a45d"
            backdrop="/assets/games/backdrops/backdrop-felt-green.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={flipping}
                    actionLabel="Draw Card"
                    mobilePlayLabel="Draw"
                    onPlay={performPlay}
                    onStakeChange={setStakeAmount}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label">Direction</label>
                        <SegmentedModeTabs
                            options={[
                                { value: 'higher', label: 'Higher' },
                                { value: 'lower', label: 'Lower' },
                            ]}
                            value={direction}
                            onChange={d => !flipping && setDirection(d)}
                            size="sm"
                        />
                    </div>
                    <div className="bp-bal-line">
                        <span>Hit chance</span>
                        <strong>{(winChance * 100).toFixed(1)}%</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Payout</span>
                        <strong>{payout.toFixed(2)}×</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Streak</span>
                        <strong className={streak >= 3 ? 'hilo-streak-flair' : ''}>{streak}{streak >= 3 ? ' 🔥' : ''}</strong>
                    </div>
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} effectiveRtp={effectiveRtp} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={520} maxWidth={920} loading={!preloader.ready} className="hilo-stage-frame" mobileScrollable>
                <div className={`hilo-stage ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}>
                    <RecentResultsStrip results={session.stats.lastResults} />
                    <p className="hilo-shortcut-hint" aria-hidden="true">Space · Draw card</p>
                    <div className="hilo-tableau">
                        <HiloDeckStack />
                        <div className="hilo-cards" data-mobile-critical-surface>
                            <LuxuryAnchorCard card={currentCard} className={flipping ? 'dealing' : ''} />
                            {revealedFace && nextCard ? (
                                <CardFace rank={renderRank(nextCard.rank)} suit={nextCard.suit} size="lg" dealing className={lastWon === true ? 'won' : lastWon === false ? 'lost' : ''} />
                            ) : (
                                <CardBack size="lg" dealing={flipping} />
                            )}
                        </div>
                        <div className="hilo-anchor-caption">
                            <span>Anchor card</span>
                            <strong>{renderRank(currentCard.rank)} {({ S: '♠', H: '♥', D: '♦', C: '♣' })[currentCard.suit]}</strong>
                        </div>
                    </div>
                    <div className="hilo-ladder-bar" aria-live="polite">
                        <span>Streak <strong>{streak}</strong></span>
                        <span>Current ladder <strong>{ladderMultiplier.toFixed(2)}x</strong></span>
                        <span>Fresh-deck quote <strong>51 cards</strong></span>
                    </div>
                    <div className="hilo-decision-grid" aria-label="Hi-Lo decisions">
                        {liveDecisions.map(option => (
                            <button
                                type="button"
                                className={`hilo-decision-button ${selectedDecision.key === option.key ? 'selected' : ''}`}
                                key={option.key}
                                disabled={flipping}
                                onClick={() => {
                                    setDecision(option.key)
                                    setDirection(option.key.startsWith('lower') ? 'lower' : 'higher')
                                    performPlay({ betAmount: stakeAmount, choice: option.key })
                                }}
                            >
                                <span>{option.label}</span>
                                <strong>{(option.probability * 100).toFixed(1)}% <em>·</em> {option.multiplier.toFixed(2)}x</strong>
                            </button>
                        ))}
                    </div>
                    <div className="hilo-stage-actions">
                        <button type="button" className="hilo-skip-button" disabled={flipping} onClick={handleSkip}>Skip Card</button>
                        {streak >= 1 && lockedStake && (
                            <button type="button" className="hilo-cashout-button" disabled={flipping} onClick={cashOut}>Cash Out (+GC {round2(lockedStake * ladderMultiplier).toFixed(2)})</button>
                        )}
                    </div>
                    <div className="hilo-card-trail" aria-label="Survived card history">
                        <span className="hilo-history-label">Streak trail</span>
                        {cardTrail.length === 0 && <span className="hilo-history-empty">Choose a side to start the ladder</span>}
                        {cardTrail.map((item, index) => (
                            <span className="hilo-trail-card" key={`${item.card.rank}-${item.card.suit}-${index}`}>
                                <span>{renderRank(item.card.rank)}{({ S: '♠', H: '♥', D: '♦', C: '♣' })[item.card.suit]}</span>
                                <strong>{item.multiplier.toFixed(2)}x</strong>
                            </span>
                        ))}
                    </div>
                    <div className="hilo-meta">
                        <MultiplierBadge label="Ladder" value={ladderMultiplier} state={lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle'} size="sm" />
                    </div>
                    <div className="hilo-history-ribbon" aria-label="Recent Hi-Lo rounds">
                        <span className="hilo-history-label">Recent</span>
                        {session.history.slice(0, 6).map((item, index) => (
                            <span className={`hilo-history-chip ${item.profit > 0 ? 'win' : item.profit < 0 ? 'loss' : 'push'}`} key={`${item.id || 'hilo'}-${index}`}>
                                {item.profit > 0 ? '↑' : item.profit < 0 ? '↓' : '•'}
                            </span>
                        ))}
                        {session.history.length === 0 && <span className="hilo-history-empty">Draw a card to build a streak</span>}
                    </div>
                    {lastWon && burstKey > 0 && <Particles key={burstKey} count={12} color="#ffcf5a" />}
                    <ActionLockOverlay active={flipping} label="Drawing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('hilo')} />
            <EducationPanel definition={definition} effectiveRtp={effectiveRtp} betAmount={5} winProbability={winChance || 0.01} payoutMultiplier={payout || 1} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
