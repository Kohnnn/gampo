import { useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { nextRoll } from '../../../utils/fairRng'
import { BetPanel, BigWinOverlay, CoreStageFrame, GameShell, HistoryDrawer, RecentResultsStrip, StatsOverlay, useGameSession, Asset, ResultToast, ActionLockOverlay, getBigWinThreshold } from '../primitives'
import { rejectedResult } from '../primitives/autoAccounting'
import { Particles } from '../../fx'
import EducationPanel from '../../EducationPanel'
import './coinflip.css'
import { useGameBgm } from '../../../audio/useBgm'
import { resolveImage } from '../../../utils/assetPaths'

const HEAD = resolveImage('/assets/games/coin/coin-heads.png')
const TAIL = resolveImage('/assets/games/coin/coin-tails.png')

function HeadsIcon() {
    return <svg className="coin-fallback-icon" viewBox="0 0 48 48" role="img" aria-label="Heads"><circle cx="24" cy="24" r="20" fill="#ffd766" stroke="#fff4aa" strokeWidth="2" /><path d="m15 24 4-5 3 3 4-7 4 7 4-3 3 5-3 5-4-3-4 7-4-7-4 3Z" fill="none" stroke="#80560d" strokeWidth="2" strokeLinejoin="round" /></svg>
}

function TailsIcon() {
    return <svg className="coin-fallback-icon" viewBox="0 0 48 48" role="img" aria-label="Tails"><circle cx="24" cy="24" r="20" fill="#c4d5e3" stroke="#eaf6ff" strokeWidth="2" /><path d="M24 10v28M10 24h28M14 14l20 20M34 14 14 34" fill="none" stroke="#526b7d" strokeWidth="2.2" strokeLinecap="round" /></svg>
}

export default function CoinFlipGame() {
    useGameBgm('coinflip', 'idle')
    const definition = findGameDefinition('coinflip')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('coinflip')
    const session = useGameSession('coinflip')

    const [choice, setChoice] = useState('head')
    const [flipping, setFlipping] = useState(false)
    const [spinTarget, setSpinTarget] = useState('head')
    const [landedSide, setLandedSide] = useState(null)
    const [lastWon, setLastWon] = useState(null)
    const [burstKey, setBurstKey] = useState(0)
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const inFlightRef = useRef(false)
    const pendingSettleRef = useRef(null)
    const { schedule } = useCancellableTimeouts()
    const payout = 1.96

    useEffect(() => () => {
        const settlePending = pendingSettleRef.current
        if (settlePending) {
            pendingSettleRef.current = null
            inFlightRef.current = false
            settlePending(true)
        }
    }, [])

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (flipping || inFlightRef.current) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Coin Flip')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(rejectedResult('insufficient-funds')); return }
        inFlightRef.current = true
        setLastBet(betAmount)
        setToast(null)
        playSound('flip')
        const next = nextRoll('coinflip').roll < 0.5 ? 'head' : 'tail'
        const won = next === choice
        const returnAmount = won ? round2(betAmount * payout) : 0
        const profit = round2(returnAmount - betAmount)
        setSpinTarget(next)
        setFlipping(true)
        let settled = false
        const settleRound = (background = false) => {
            if (settled) return
            settled = true
            pendingSettleRef.current = null
            inFlightRef.current = false
            if (returnAmount > 0) addWinnings(returnAmount, 'Coin Flip return')
            session.record({ id: crypto.randomUUID(), label: next, profit, betAmount, multiplier: won ? payout : 0 })
            if (background) {
                resolve({ profit })
                return
            }
            setLastWon(won)
            setLandedSide(next)
            setBurstKey(k => k + 1)
            setFlipping(false)
            playSound(won ? 'win' : 'loss')
            if (won) sfx.play('win'); else sfx.play('lose')
            if (won) setBigWin({ trigger: Date.now(), profit, multiplier: payout })
            setToast({
                kind: won ? 'win' : 'lose',
                multiplier: won ? payout : null,
                amount: profit,
                message: won ? 'Coin matched' : 'Coin missed',
            })
            showToast(won ? 'win' : 'loss', won ? 'Coin matched' : 'Coin missed', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            resolve({ profit })
        }
        pendingSettleRef.current = settleRound
        schedule(() => settleRound(false), 900)
    })

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const streakRail = session.history.slice(0, 8).map((item, index) => ({
        side: item.label === 'tail' ? 'tail' : 'head',
        won: (item.profit || 0) >= 0,
        index,
    }))

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ffcf5a"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            panel={
                <BetPanel balance={balance} initialBet={5} runningRound={flipping} actionLabel="Flip Coin" mobilePlayLabel="Flip" onPlay={performPlay} lastBet={lastBet}>
                    <div className="bp-section">
                        <label className="bp-label">Pick</label>
                        <div className="coin-choices">
                            <button className={`coin-choice heads ${choice === 'head' ? 'active' : ''}`} disabled={flipping} onClick={() => setChoice('head')}>
                                <span className="coin-choice-disc"><Asset src={HEAD} fallback={<HeadsIcon />} /></span><span>Heads</span>
                            </button>
                            <button className={`coin-choice tails ${choice === 'tail' ? 'active' : ''}`} disabled={flipping} onClick={() => setChoice('tail')}>
                                <span className="coin-choice-disc"><Asset src={TAIL} fallback={<TailsIcon />} /></span><span>Tails</span>
                            </button>
                        </div>
                    </div>
                    <div className="bp-bal-line"><span>Payout</span><strong>{payout.toFixed(2)}×</strong></div>
                </BetPanel>
            }
            aside={<><StatsOverlay stats={session.stats} definition={definition} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={420} maxWidth={760} className="coinflip-stage-frame">
            <div className={`coinflip-stage ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}>
                <RecentResultsStrip results={session.stats.lastResults} />
                <div className="coin-stage-choices" data-mobile-critical-surface>
                    <button className={choice === 'head' ? 'active' : ''} disabled={flipping} onClick={() => setChoice('head')}>
                        Heads
                    </button>
                    <button className={choice === 'tail' ? 'active' : ''} disabled={flipping} onClick={() => setChoice('tail')}>
                        Tails
                    </button>
                </div>
                <div className="coin-streak-rail" aria-label="Heads and Tails streak history">
                    <span className="coin-streak-label">STREAK</span>
                    <div className="coin-streak-items">
                        {streakRail.length === 0 && <span className="coin-streak-empty">Awaiting flips</span>}
                        {streakRail.map(({ side, won, index }) => (
                            <span key={`${side}-${index}`} className={`coin-streak-chip ${side} ${won ? 'won' : 'lost'}`} title={`${side === 'head' ? 'Heads' : 'Tails'}${won ? ' · win' : ' · miss'}`}>
                                {side === 'head' ? 'H' : 'T'}
                            </span>
                        ))}
                    </div>
                </div>
                <div className={`coin3d-stage ${flipping ? 'flipping' : ''}`} data-landed-side={landedSide} role="img" aria-label={flipping ? 'Coin flipping' : landedSide ? `Landed ${landedSide === 'head' ? 'Heads' : 'Tails'}` : 'Coin ready'}>
                    <div className="coin3d" style={{ '--coin-landing': landedSide === 'tail' ? '180deg' : '0deg', '--coin-spin-end': spinTarget === 'tail' ? '900deg' : '720deg' }}>
                        <div className="coin3d-face front"><Asset src={HEAD} fallback={<HeadsIcon />} /><svg className="coin-face-emboss" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><circle cx="50" cy="50" r="45" fill="none" stroke="#fff4aa" strokeWidth="1.5" strokeDasharray="1.5 2.3" opacity=".74" /><circle cx="50" cy="50" r="37" fill="none" stroke="#80560d" strokeWidth="1.5" opacity=".76" /><path d="M50 23 56 36l14 2-10 10 2 15-12-6-12 6 2-15-10-10 14-2z" fill="none" stroke="#fff1a4" strokeWidth="1.35" opacity=".72" /></svg></div>
                        <div className="coin3d-face back"><Asset src={TAIL} fallback={<TailsIcon />} /><svg className="coin-face-emboss" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><circle cx="50" cy="50" r="45" fill="none" stroke="#fff1a4" strokeWidth="1.5" strokeDasharray="1.5 2.3" opacity=".74" /><circle cx="50" cy="50" r="37" fill="none" stroke="#80560d" strokeWidth="1.5" opacity=".76" /><path d="M50 20 58 42l22 8-22 8-8 22-8-22-22-8 22-8z" fill="none" stroke="#fff1a4" strokeWidth="1.35" opacity=".72" /></svg></div>
                        <div className="coin3d-edge" />
                    </div>
                </div>
                {lastWon && burstKey > 0 && <Particles key={burstKey} count={16} color="#ffcf5a" />}
                <ActionLockOverlay active={flipping} label="Flipping..." />
                <ResultToast result={toast} onDismiss={() => setToast(null)} />
            </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('coinflip')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={0.5} payoutMultiplier={payout} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
