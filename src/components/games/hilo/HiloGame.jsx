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
    const { schedule } = useCancellableTimeouts()

    const effectiveRtp = funBoostedRtp(HILO_RTP)
    const { winChance, tieIsLoss, payout } = hiloPayModel(currentCard.rank, direction, effectiveRtp)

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

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (winChance <= 0) { showToast('error', 'No winning cards', 'Choose other direction'); resolve(notAdmittedResult('no-winning-cards', { stopAuto: true })); return }
        if (!placeBet(betAmount, 'Hi-Lo')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(notAdmittedResult('insufficient-funds', { stopAuto: true })); return }
        setLastBet(betAmount)
        setToast(null)
        playSound('flip')
        sfx.play('click')

        const next = { rank: Math.floor(nextRoll('hilo').roll * 13) + 1, suit: pickSuit(() => nextRoll('hilo')) }
        const push = !tieIsLoss && next.rank === currentCard.rank
        const won = direction === 'higher' ? next.rank > currentCard.rank : next.rank < currentCard.rank
        const returnAmount = push ? betAmount : won ? round2(betAmount * payout) : 0
        const profit = round2(returnAmount - betAmount)

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { current: currentCard, direction }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, direction }, 0)
            api.push(ROUND_EVENTS.STAGE_SELECT, { kind: 'card-flip-start' }, 60)
            api.push(ROUND_EVENTS.RNG_REVEAL, { card: next }, FLIP_DURATION_MS - 60)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                push,
                profit,
                multiplier: won ? payout : 0,
                card: next,
                direction,
            }, FLIP_DURATION_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, FLIP_DURATION_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, FLIP_DURATION_MS + 220)
        })
        machine.start(events, { autoFinish: false })

        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Hi-Lo return')
            setCurrentCard(next)
            setStreak(prev => won ? prev + 1 : 0)
            if (won && payout >= 5) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier: payout })
            } else {
                playSound(won ? 'win' : push ? 'click' : 'loss')
            }
            session.record({
                id: crypto.randomUUID(),
                label: push ? 'Push' : won ? `Win → ${renderRank(next.rank)}` : `Miss → ${renderRank(next.rank)}`,
                profit, betAmount,
                meta: { current: currentCard, next, direction },
            })
            showToast(won ? 'win' : push ? 'bet' : 'loss', push ? 'Push' : won ? 'Hi-Lo hit' : 'Hi-Lo miss', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            resolve({ profit })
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
                        <div className="hilo-probability-badge hilo-probability-higher" aria-label={`Higher chance ${(winChance * 100).toFixed(1)} percent`}>
                            <span>Higher</span>
                            <strong>{direction === 'higher' ? `${(winChance * 100).toFixed(1)}%` : '—'}</strong>
                        </div>
                        <div className="hilo-cards" data-mobile-critical-surface>
                            <CardFace rank={renderRank(currentCard.rank)} suit={currentCard.suit} size="lg" />
                            <span className="hilo-arrow">{direction === 'higher' ? '↑' : '↓'}</span>
                            {revealedFace && nextCard ? (
                                <CardFace rank={renderRank(nextCard.rank)} suit={nextCard.suit} size="lg" dealing className={lastWon === true ? 'won' : lastWon === false ? 'lost' : ''} />
                            ) : (
                                <CardBack size="lg" dealing={flipping} />
                            )}
                        </div>
                        <div className="hilo-probability-badge hilo-probability-lower" aria-label={`Lower chance ${(winChance * 100).toFixed(1)} percent`}>
                            <span>{direction === 'lower' ? 'Lower' : 'Payout'}</span>
                            <strong>{direction === 'lower' ? `${(winChance * 100).toFixed(1)}%` : `${payout.toFixed(2)}×`}</strong>
                        </div>
                    </div>
                    <div className="hilo-meta">
                        <MultiplierBadge label="Payout" value={payout} state={lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle'} size="sm" />
                    </div>
                    <div className="hilo-history-ribbon" aria-label="Recent Hi-Lo cards">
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
