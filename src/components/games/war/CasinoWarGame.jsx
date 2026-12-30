import { useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { useCancellableTimeouts } from '../../../utils/scheduling'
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
import { CardBack } from '../../ui/CardFace'
import EducationPanel from '../../EducationPanel'
import './war.css'
import { useGameBgm } from '../../../audio/useBgm'
import WarDuelCrest, { WarCardFace } from './WarArt'

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const SUITS = ['S', 'H', 'D', 'C']
function rankValue(r) { return r === 'A' ? 14 : r === 'K' ? 13 : r === 'Q' ? 12 : r === 'J' ? 11 : Number(r) }

function warChipImage(amount) {
    const value = Number(amount) || 0
    if (value >= 500) return '/assets/games/chips/chip-500.webp'
    if (value >= 100) return '/assets/games/chips/chip-100.webp'
    if (value >= 25) return '/assets/games/chips/chip-25.webp'
    if (value >= 5) return '/assets/games/chips/chip-5.webp'
    return '/assets/games/chips/chip-1.webp'
}

function buildShuffledShoe() {
    const out = []
    for (const s of SUITS) for (const r of RANKS) out.push({ rank: r, suit: s })
    // Fisher-Yates with provably-fair RNG.
    for (let i = out.length - 1; i > 0; i--) {
        const { roll } = nextRoll('war')
        const j = Math.floor(roll * (i + 1))
        ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
}

export default function CasinoWarGame() {
    useGameBgm('war', 'idle')
    const definition = findGameDefinition('war')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('war')
    const session = useGameSession('war')
    const preloader = useOriginalsPreloader('war')

    const shoeRef = useRef(null)
    const drawCard = () => {
        // Lazy-init and reshuffle when fewer than 6 cards remain so re-renders burn zero RNG.
        if (!shoeRef.current || shoeRef.current.length < 6) shoeRef.current = buildShuffledShoe()
        return shoeRef.current.pop()
    }

    const [hand, setHand] = useState(null)
    const [phase, setPhase] = useState('idle') // idle | tied | slamming
    const [tiedHand, setTiedHand] = useState(null)
    const [slamming, setSlamming] = useState(false)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [pendingBet, setPendingBet] = useState(0)
    const [selectedChip, setSelectedChip] = useState(5)
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [warBurns, setWarBurns] = useState({ player: [], dealer: [] })
    const [warFinal, setWarFinal] = useState(null)
    const [warPhase, setWarPhase] = useState('idle') // idle | burning | showdown
    const { schedule, cancelAll } = useCancellableTimeouts()

    const machine = useRoundMachine({})

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (slamming || phase === 'tied') { resolve(notAdmittedResult('in-round', { stopAuto: true })); return }
        if (!placeBet(betAmount, 'Casino War')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(rejectedResult('insufficient-funds')); return }
        cancelAll()
        setLastBet(betAmount)
        setToast(null)
        setWarBurns({ player: [], dealer: [] })
        setWarFinal(null)
        setWarPhase('idle')
        playSound('deal')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { betAmount }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount }, at: 0 },
        ], { autoFinish: false })
        setSlamming(true)
        setPendingBet(betAmount)
        const player = drawCard()
        const dealer = drawCard()
        const pv = rankValue(player.rank); const dv = rankValue(dealer.rank)
        schedule(() => {
            setSlamming(false)
            sfx.play('reveal')
            if (pv > dv) {
                addWinnings(round2(betAmount * 2), 'Casino War return')
                setHand({ player, dealer, outcome: 'win' })
                setBurstKey(k => k + 1); playSound('win'); sfx.play('win')
                session.record({ id: crypto.randomUUID(), label: 'Win', profit: betAmount, betAmount, meta: { player, dealer } })
                setToast({ kind: 'win', multiplier: 2, amount: betAmount, message: 'War win' })
                machine.finish({ kind: 'win', profit: betAmount, multiplier: 2 })
                showToast('win', 'War win', `+${formatCredits(betAmount)}`)
                setPhase('idle'); resolve({ profit: betAmount })
            } else if (pv === dv) {
                setTiedHand({ player, dealer })
                setHand({ player, dealer, outcome: 'tie' })
                setPhase('tied')
                setWarPhase('idle')
                setToast({ kind: 'push', message: 'Tie! Surrender or Go to War' })
                showToast('bet', 'Tie!', 'Surrender or Go to War')
                resolve({ profit: 0 })
            } else {
                setHand({ player, dealer, outcome: 'loss' })
                playSound('loss'); sfx.play('lose')
                session.record({ id: crypto.randomUUID(), label: 'Loss', profit: -betAmount, betAmount, meta: { player, dealer } })
                setToast({ kind: 'lose', amount: -betAmount, message: 'War loss' })
                machine.finish({ kind: 'lose', profit: -betAmount, multiplier: 0 })
                showToast('loss', 'War loss', `-${formatCredits(betAmount)}`)
                setPhase('idle'); resolve({ profit: -betAmount })
            }
        }, 600)
    })

    const surrender = () => {
        if (!tiedHand || slamming) return
        const refund = round2(pendingBet / 2)
        addWinnings(refund, 'Casino War surrender')
        const profit = round2(refund - pendingBet)
        session.record({ id: crypto.randomUUID(), label: 'Surrender', profit, betAmount: pendingBet })
        setPhase('idle'); setTiedHand(null); setHand(null); setWarBurns({ player: [], dealer: [] }); setWarFinal(null); setWarPhase('idle')
        showToast('loss', 'Surrender', `${formatCredits(profit)}`)
    }

    const goToWar = () => {
        if (!tiedHand || slamming) return
        if (!placeBet(pendingBet, 'Casino War double')) { showToast('error', 'Not enough credits', 'Cannot go to war'); return }
        playSound('deal'); setSlamming(true); setWarPhase('burning'); setWarBurns({ player: [], dealer: [] }); setWarFinal(null)
        // Casino War burns three cards from each side before the final showdown.
        // Reserve the final showdown pair first so the existing shoe order remains
        // stable while the three-card burn animation plays in front of it.
        const np = drawCard(); const nd = drawCard()
        const burnPlayer = [drawCard(), drawCard(), drawCard()]
        const burnDealer = [drawCard(), drawCard(), drawCard()]
        for (let index = 0; index < 3; index += 1) {
            schedule(() => {
                setWarBurns(current => ({
                    player: [...current.player, burnPlayer[index]],
                    dealer: [...current.dealer, burnDealer[index]],
                }))
                sfx.play('deal')
            }, 120 + index * 120)
        }
        schedule(() => {
            setWarPhase('showdown')
            setWarFinal({ player: np, dealer: nd })
            sfx.play('reveal')
        }, 470)
        const pv = rankValue(np.rank); const dv = rankValue(nd.rank)
        schedule(() => {
            setSlamming(false)
            if (pv >= dv) {
                addWinnings(round2(pendingBet * 3), 'Casino War tie-win')
                setHand({ player: np, dealer: nd, outcome: 'tie-win' })
                setBurstKey(k => k + 1); playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit: pendingBet, multiplier: 3 })
                session.record({ id: crypto.randomUUID(), label: 'Tie-win', profit: pendingBet, betAmount: pendingBet * 2 })
                showToast('win', 'Tie won', `+${formatCredits(pendingBet)}`)
            } else {
                setHand({ player: np, dealer: nd, outcome: 'tie-loss' })
                playSound('loss')
                session.record({ id: crypto.randomUUID(), label: 'Tie-loss', profit: -pendingBet * 2, betAmount: pendingBet * 2 })
                showToast('loss', 'Tie lost', `-${formatCredits(pendingBet * 2)}`)
            }
            setPhase('idle'); setTiedHand(null)
        }, 600)
    }

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ff7ab6"
            backdrop="/assets/games/backdrops/backdrop-felt-green.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    fixedBetAmount={selectedChip}
                    runningRound={slamming}
                    actionLabel="Draw Cards"
                    onPlay={performPlay}
                    lastBet={lastBet}
                    playPhase={phase === 'tied' ? 'in-round' : null}
                    playLabel={phase === 'tied' ? 'Go to War (+1×)' : 'Draw Cards'}
                    mobilePlayLabel={phase === 'tied' ? 'Go to War' : null}
                    onPlayPhaseAction={goToWar}
                    afterPlayChildren={phase === 'tied' ? (
                        <button className="bp-bet-btn war-surrender-btn" disabled={slamming} onClick={surrender}>
                            Surrender (50%)
                        </button>
                    ) : null}
                    dockExtras={phase === 'tied' ? (
                        <button type="button" disabled={slamming} onClick={surrender}>
                            Surrender (50%)
                        </button>
                    ) : null}
                >
                    <div className="bp-section">
                        <label className="bp-label">Chip</label>
                        <div className="bp-row war-chip-choice-row">
                            {[1, 5, 25, 100, 500].flatMap(value => [
                                <img key={`${value}-chip`} className="bp-chip-option-image" src={warChipImage(value)} alt="" aria-hidden="true" />,
                                <button key={value} type="button" className={`bp-bet-btn bp-chip-choice ${selectedChip === value ? 'active' : ''}`} disabled={slamming || phase === 'tied'} onClick={() => setSelectedChip(value)} aria-label={`Select ${value} chip`}>{value}</button>,
                            ])}
                        </div>
                    </div>
                    <div className="bp-bal-line"><span>Win</span><strong>2×</strong></div>
                    <div className="bp-bal-line"><span>Tie-win</span><strong>+1×</strong></div>
                </BetPanel>
            }
            aside={<><StatsOverlay stats={session.stats} definition={definition} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={520} maxWidth={920} loading={!preloader.ready} className="war-stage-frame">
                <div className={`war-stage ${hand?.outcome === 'win' || hand?.outcome === 'tie-win' ? 'win-flash' : (hand?.outcome === 'loss' || hand?.outcome === 'tie-loss') ? 'loss-flash' : ''} ${phase === 'tied' ? 'is-tie' : ''}`}>
                    <RecentResultsStrip results={session.stats.lastResults} />
                    <div className="war-chip-tray" aria-label={pendingBet ? `Current wager ${formatCredits(pendingBet)}` : 'Casino War chip tray'}>
                        <img src={warChipImage(pendingBet || 100)} alt="" />
                        <img src={warChipImage(Math.max(5, Math.round((pendingBet || 25) / 4)))} alt="" />
                        <img src={warChipImage(Math.max(1, Math.round((pendingBet || 5) / 20)))} alt="" />
                        <strong>{pendingBet ? formatCredits(pendingBet) : 'BET'}</strong>
                    </div>
                    <div className={`war-row ${slamming ? 'slamming' : ''}`}>
                        <div className="war-side war-player" data-mobile-critical-surface>
                            <span>Player</span>
                            <div className={`war-card-slot ${hand?.outcome === 'win' || hand?.outcome === 'tie-win' ? 'win' : (hand?.outcome === 'loss' || hand?.outcome === 'tie-loss') ? 'loss' : ''}`}>
                                {(warFinal?.player || hand?.player)
                                    ? <WarCardFace rank={(warFinal?.player || hand.player).rank} suit={(warFinal?.player || hand.player).suit} dealing={warPhase === 'showdown'} className={warPhase === 'showdown' ? 'war-showdown-card' : ''} size="lg" />
                                    : <CardBack size="lg" />}
                            </div>
                        </div>
                        <div className="war-crest-divider" aria-hidden="true"><WarDuelCrest tie={phase === 'tied'} /><strong className="war-versus">VS</strong>{(phase === 'tied' || warPhase !== 'idle') && <span className="war-clash-sparks" />}</div>
                        <div className="war-side war-dealer" data-mobile-critical-surface>
                            <span>Dealer</span>
                            <div className={`war-card-slot ${hand?.outcome === 'loss' || hand?.outcome === 'tie-loss' ? 'win' : (hand?.outcome === 'win' || hand?.outcome === 'tie-win') ? 'loss' : ''}`}>
                                {(warFinal?.dealer || hand?.dealer)
                                    ? <WarCardFace rank={(warFinal?.dealer || hand.dealer).rank} suit={(warFinal?.dealer || hand.dealer).suit} dealing={warPhase === 'showdown'} className={warPhase === 'showdown' ? 'war-showdown-card' : ''} size="lg" />
                                    : <CardBack size="lg" />}
                            </div>
                        </div>
                    </div>
                    {warPhase !== 'idle' && <div className="war-burn-zone" aria-label="Three burn cards before the final showdown">
                        <span className="war-burn-title">WAR BURN · 3 CARDS EACH</span>
                        <div className="war-burn-lane" aria-hidden="true">
                            <div className="war-burn-cards">{[0, 1, 2].map(index => warBurns.player[index] ? <WarCardFace key={`player-burn-${index}`} rank={warBurns.player[index].rank} suit={warBurns.player[index].suit} dealing size="sm" /> : <CardBack key={`player-burn-${index}`} size="sm" dealing />)}</div>
                            <span className="war-burn-divider">VS</span>
                            <div className="war-burn-cards">{[0, 1, 2].map(index => warBurns.dealer[index] ? <WarCardFace key={`dealer-burn-${index}`} rank={warBurns.dealer[index].rank} suit={warBurns.dealer[index].suit} dealing size="sm" /> : <CardBack key={`dealer-burn-${index}`} size="sm" dealing />)}</div>
                        </div>
                    </div>}
                    {phase === 'tied' && <div className="war-tie-banner" role="status" aria-live="assertive"><span>GO TO WAR</span><small>THE RANKS ARE EQUAL · VIRTUAL CREDITS ONLY</small><div className="war-tie-odds"><strong>Go to War</strong> 46.2% win · 46.2% loss · 7.7% tie <b>•</b> <strong>Surrender</strong> returns 50% of the original stake</div><div className="war-tie-actions" role="group" aria-label="Tie decision"><button type="button" className="war-go-btn" disabled={slamming} onClick={goToWar}>Go to War <small>+1×</small></button><button type="button" className="war-surrender-btn" disabled={slamming} onClick={surrender}>Surrender <small>50%</small></button></div></div>}
                    {(hand?.outcome === 'tie-win' || hand?.outcome === 'tie-loss') && <div className="war-final-banner" role="status" aria-live="polite"><span>{hand.outcome === 'tie-win' ? 'WAR TIE RESOLVED · PLAYER WINS' : 'WAR TIE RESOLVED · DEALER WINS'}</span><small>FINAL SHOWDOWN COMPLETE · VIRTUAL CREDITS ONLY</small></div>}
                    <p className="bp-bal-line" style={{ color: 'var(--text-secondary)' }}>{hand ? `Result: ${hand.outcome.toUpperCase()}` : 'Higher rank wins'}</p>
                    <MultiplierBadge label="Pay" value={2} suffix="x" size="sm" state={slamming ? 'active' : hand?.outcome?.includes('win') ? 'win' : hand?.outcome?.includes('loss') ? 'bust' : 'idle'} />
                    {(hand?.outcome === 'win' || hand?.outcome === 'tie-win') && burstKey > 0 && <Particles key={burstKey} count={14} color="#ff7ab6" />}
                    <ActionLockOverlay active={slamming} label="Drawing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('war')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={0.467} payoutMultiplier={2} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
