// Stake-style Tarot (Wave 4 Batch 4B).
//
// Player picks a suit before the reveal. Three cards are drawn from the
// 78-card Plateau Tarot deck. Minor cards matching the chosen suit get a
// bonus; Major Arcana are high-variance omen cards.

import { useMemo, useState } from 'react'
import confetti from 'canvas-confetti'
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
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import EducationPanel from '../../EducationPanel'
import TarotCardArt, { SuitEmblem } from './TarotCardArt'
import { contributionFor, drawSpread, expectedMultiplierForSuit, MATCH_BONUS, readingFor, SUITS, TARGET_RTP, topContributionForSuit } from './tarotModel'
import './tarot.css'
import { rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

const REVEAL_DELAY_MS = 360
const REVEAL_STAGGER_MS = 240
const POSITIONS = ['Past', 'Present', 'Future']

export default function TarotGame() {
    const definition = findGameDefinition('tarot') || { name: 'Tarot', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('tarot')
    const session = useGameSession('tarot')
    const preloader = useOriginalsPreloader('tarot')

    const [pickedSuit, setPickedSuit] = useState('wands')
    const [running, setRunning] = useState(false)
    const [revealed, setRevealed] = useState([null, null, null]) // { card, contribution, matched }
    const [activeReadingIndex, setActiveReadingIndex] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [payoutSummary, setPayoutSummary] = useState(null)
    const { schedule } = useCancellableTimeouts()
    const prefersReducedMotion = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

    const machine = useRoundMachine({})
    const matchedCount = revealed.filter(r => r && r.matched).length
    const synergyCount = revealed.filter(r => r && r.synergy).length
    const majorCount = revealed.filter(r => r?.card?.isMajor).length
    const arcanaCombo = majorCount >= 2
    const bgmMode = running || majorCount > 0 || matchedCount >= 2 ? 'bonus' : 'idle'
    useGameBgm('tarot', bgmMode)

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (running) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Tarot')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastBet(betAmount)
        setRunning(true)
        setToast(null)
        setPayoutSummary(null)
        setActiveReadingIndex(null)
        setRevealed([null, null, null])
        playSound('click')
        sfx.play('click')
        sfx.play('deal', { volume: 0.5 })

        const draws = drawSpread(() => nextRoll('tarot').roll)
        const majorDrawCount = draws.filter(card => card.isMajor).length
        const hasArcanaCombo = majorDrawCount >= 2
        const contributions = draws.map(c => ({
            card: c,
            contribution: contributionFor(c, pickedSuit),
            matched: c.suit === pickedSuit,
            synergy: c.suit === pickedSuit || (c.isMajor && hasArcanaCombo),
        }))
        const totalMult = Number(contributions.reduce((s, r) => s + r.contribution, 0).toFixed(3))
        const returnAmount = round2(betAmount * totalMult)
        const profit = round2(returnAmount - betAmount)

        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { suit: pickedSuit }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount, suit: pickedSuit }, at: 0 },
        ], { autoFinish: false })

        contributions.forEach((entry, i) => {
            schedule(() => {
                setRevealed(prev => {
                    const out = [...prev]
                    out[i] = entry
                    return out
                })
                setActiveReadingIndex(i)
                sfx.play('reveal')
                if (entry.card.isMajor) sfx.play('major', { volume: 0.45 })
            }, REVEAL_DELAY_MS + i * REVEAL_STAGGER_MS)
        })

        const totalDelay = REVEAL_DELAY_MS + contributions.length * REVEAL_STAGGER_MS + 320
        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Tarot return')
            const headlineMult = totalMult
            const won = profit > 0
            setToast({
                kind: won ? 'win' : 'lose',
                multiplier: won ? headlineMult : null,
                amount: profit,
                message: contributions.map(c => c.card.name).join(', '),
            })
            setPayoutSummary({ multiplier: headlineMult, returnAmount, profit, matchedCount: contributions.filter(c => c.matched).length, synergyCount: contributions.filter(c => c.synergy).length, arcanaCombo: hasArcanaCombo })
            if (won && headlineMult >= 5) {
                playSound('bigwin')
                sfx.play('bonus', { volume: 0.72 })
                setBigWin({ trigger: Date.now(), profit, multiplier: headlineMult })
            } else {
                playSound(won ? 'win' : 'loss')
            }
            if (won && (headlineMult >= 5 || contributions.filter(c => c.matched).length >= 2) && !prefersReducedMotion && typeof window !== 'undefined') {
                confetti({
                    particleCount: arcanaCombo ? 128 : 92,
                    spread: arcanaCombo ? 86 : 72,
                    startVelocity: 36,
                    origin: { y: 0.58 },
                    colors: ['#ffe69d', '#b478ff', '#8be9d4'],
                })
            }
            sfx.play(won ? 'win' : 'lose')
            session.record({
                id: crypto.randomUUID(),
                label: `${pickedSuit} ${headlineMult.toFixed(2)}×`,
                profit, betAmount, multiplier: headlineMult,
                        meta: { suit: pickedSuit, draws: draws.map(c => c.id) },
            })
            machine.finish({ kind: won ? 'win' : 'lose', profit, multiplier: headlineMult, draws: draws.map(c => c.id) })
            showToast(won ? 'win' : 'loss', `Tarot ${pickedSuit}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            setRunning(false)
            resolve({ profit })
        }, totalDelay)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const activeReading = useMemo(() => {
        const entry = activeReadingIndex === null ? null : revealed[activeReadingIndex]
        return readingFor(entry, POSITIONS[activeReadingIndex] || 'Present', pickedSuit)
    }, [activeReadingIndex, pickedSuit, revealed])

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#b478ff"
            backdrop="/assets/games/backdrops/backdrop-stars.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel={`Pull ${SUITS[pickedSuit].name}`}
                    onPlay={performPlay}
                    lastBet={lastBet}
                    disableAuto
                    playButtonProps={{
                        'data-game-action': 'tarot-pull',
                        'data-testid': 'tarot-pull-cta',
                    }}
                >
                    <p className="bp-hint">Pick a suit before pulling. Matching Minor Arcana receive a {MATCH_BONUS.toFixed(1)}× raw omen boost, then the spread is normalized to {Math.round(TARGET_RTP * 100)}% RTP.</p>
                    <div className="bp-bal-line">
                        <span>Suit bonus</span>
                        <strong>×{MATCH_BONUS.toFixed(1)}</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Top single</span>
                        <strong>×{topContributionForSuit(pickedSuit).toFixed(2)}</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Suit EV</span>
                        <strong>×{expectedMultiplierForSuit(pickedSuit).toFixed(2)}</strong>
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
            <CoreStageFrame minHeight={620} maxWidth={760} loading={!preloader.ready} className="tarot-stage-frame">
                <div className="tarot-stage">
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="tarot-suit-row">
                        {(['wands', 'cups', 'swords', 'pentacles']).map(s => (
                            <button
                                key={s}
                                className={`tarot-suit-chip ${pickedSuit === s ? 'active' : ''}`}
                                disabled={running}
                                onClick={() => setPickedSuit(s)}
                            >
                                <span className="glyph" style={{ color: SUITS[s].color }}><SuitEmblem suit={s} color={SUITS[s].color} size={30} /></span>
                                {SUITS[s].name}
                            </button>
                        ))}
                    </div>
                    <div className="tarot-spread" data-mobile-critical-surface>
                        {revealed.map((entry, i) => {
                            const card = entry?.card
                            const matched = entry?.matched
                            const synergy = entry?.synergy
                            const cls = [
                                entry ? '' : 'hidden',
                                matched ? 'matched' : '',
                                synergy ? 'synergy' : '',
                            ].join(' ')
                            return (
                                <div key={i} className={`tarot-slot ${cls}`} style={{ '--rarity': synergy ? SUITS[pickedSuit].color : 'rgba(180, 120, 255, 0.45)', '--flip-delay': `${i * REVEAL_STAGGER_MS}ms` }}>
                                    <button
                                        className="tarot-card-button"
                                        type="button"
                                        disabled={!card}
                                        aria-pressed={activeReadingIndex === i}
                                        onClick={() => setActiveReadingIndex(i)}
                                    >
                                        <TarotCardArt
                                            key={`${i}-${card?.id || 'back'}`}
                                            card={card}
                                            hidden={!card}
                                            position={POSITIONS[i]}
                                            matched={matched}
                                            synergy={synergy}
                                            multiplier={entry?.contribution || 0}
                                        />
                                    </button>
                                    {card && (
                                        <div className="tarot-card-readout">
                                            <span>{SUITS[card.suit]?.name || 'Major Arcana'}</span>
                                        <strong>{synergy && !matched ? 'Arcana combo' : card.isMajor ? 'Major omen' : matched ? 'Matched omen' : 'Base omen'}</strong>
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                    <div>
                        <div className="tarot-signal-row">
                            <MultiplierBadge label="Matched" value={matchedCount} suffix="" size="sm" state={running ? 'active' : 'idle'} />
                            <MultiplierBadge label="Synergy" value={synergyCount} suffix="" size="sm" state={synergyCount > 0 ? 'win' : 'idle'} />
                            {arcanaCombo && <span className="tarot-combo-badge">ARCANA COMBO</span>}
                        </div>
                    </div>
                    <section className="tarot-payout-summary" aria-live="polite">
                        <div><span>Spread payout</span><strong>{payoutSummary ? `×${payoutSummary.multiplier.toFixed(2)}` : 'Awaiting pull'}</strong></div>
                        <div><span>Return</span><strong>{payoutSummary ? formatCredits(payoutSummary.returnAmount) : '—'}</strong></div>
                        <div><span>Net practice credits</span><strong className={payoutSummary?.profit >= 0 ? 'positive' : 'negative'}>{payoutSummary ? `${payoutSummary.profit >= 0 ? '+' : ''}${formatCredits(payoutSummary.profit)}` : '—'}</strong></div>
                    </section>
                    {activeReading && (
                        <section className="tarot-reading-panel" aria-live="polite">
                            <header>
                                <span>{activeReading.subtitle}</span>
                                <strong>{activeReading.title}</strong>
                            </header>
                            <div className="tarot-reading-grid">
                                <span>
                                    <small>Arcana</small>
                                    <b>{activeReading.arcana}</b>
                                </span>
                                <span>
                                    <small>Suit</small>
                                    <b>{activeReading.suit}</b>
                                </span>
                                <span>
                                    <small>Rank</small>
                                    <b>{activeReading.rank}</b>
                                </span>
                                <span>
                                    <small>Omen</small>
                                    <b>x{activeReading.contribution.toFixed(2)}</b>
                                </span>
                            </div>
                            <p className="tarot-reading-symbols">{activeReading.symbols}</p>
                            <p>{activeReading.description}</p>
                            <em>{activeReading.omen}</em>
                        </section>
                    )}
                    <ActionLockOverlay active={running} label="Pulling..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('tarot')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={0.42} payoutMultiplier={TARGET_RTP / 0.42} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
