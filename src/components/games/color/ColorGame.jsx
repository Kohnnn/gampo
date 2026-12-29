import { useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { nextRoll } from '../../../utils/fairRng'
import { getBigWinThreshold, BetPanel, BigWinOverlay, CoreStageFrame, GameShell, HistoryDrawer, RecentResultsStrip, StatsOverlay, useGameSession, ResultToast, ActionLockOverlay } from '../primitives'
import { rejectedResult } from '../primitives/autoAccounting'
import { Particles } from '../../fx'
import EducationPanel from '../../EducationPanel'
import './color.css'
import { useGameBgm } from '../../../audio/useBgm'

const COLORS = [
    { id: 'red', label: 'Red', color: '#e23d4f' },
    { id: 'blue', label: 'Blue', color: '#3d7dff' },
    { id: 'green', label: 'Green', color: '#00c781' },
    { id: 'gold', label: 'Gold', color: '#ffcf5a' },
]

export default function ColorGame() {
    useGameBgm('color', 'idle')
    const definition = findGameDefinition('color')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('color')
    const session = useGameSession('color')

    const [choice, setChoice] = useState('red')
    const [result, setResult] = useState(null)
    const [spinning, setSpinning] = useState(false)
    const [rotation, setRotation] = useState(0)
    const [lastWon, setLastWon] = useState(null)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const inFlightRef = useRef(false)
    const pendingSettleRef = useRef(null)
    const { schedule } = useCancellableTimeouts()
    const payout = 3.84

    useEffect(() => () => {
        const settlePending = pendingSettleRef.current
        if (settlePending) {
            pendingSettleRef.current = null
            inFlightRef.current = false
            settlePending(true)
        }
    }, [])

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (spinning || inFlightRef.current) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Color Pick')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(rejectedResult('insufficient-funds')); return }
        inFlightRef.current = true
        setLastBet(betAmount)
        playSound('tick')
        setToast(null)
        setSpinning(true)
        const idx = Math.floor(nextRoll('color').roll * COLORS.length)
        const next = COLORS[idx]
        const won = next.id === choice
        const returnAmount = won ? round2(betAmount * payout) : 0
        const profit = round2(returnAmount - betAmount)
        const segAngle = 360 / COLORS.length
        const target = 5 * 360 + (360 - idx * segAngle - segAngle / 2)
        setRotation(prev => prev + (target - (prev % 360)))
        let settled = false
        const settleRound = (background = false) => {
            if (settled) return
            settled = true
            pendingSettleRef.current = null
            inFlightRef.current = false
            if (returnAmount > 0) addWinnings(returnAmount, 'Color Pick return')
            session.record({ id: crypto.randomUUID(), label: next.label, profit, betAmount, multiplier: won ? payout : 0 })
            if (background) {
                resolve({ profit })
                return
            }
            setResult(next)
            setLastWon(won)
            setBurstKey(k => k + 1)
            setSpinning(false)
            if (won) {
                playSound('bigwin')
                sfx.play('win')
                setBigWin({ trigger: Date.now(), profit, multiplier: payout })
            } else {
                playSound('loss')
                sfx.play('lose')
            }
            setToast({
                kind: won ? 'win' : 'lose',
                multiplier: won ? payout : null,
                amount: profit,
                message: `Landed ${next.label}`,
            })
            showToast(won ? 'win' : 'loss', `Color ${next.label}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            resolve({ profit })
        }
        pendingSettleRef.current = settleRound
        schedule(() => settleRound(false), 1900)
    })

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <div className="color-game-root">
        <GameShell
            definition={definition}
            balance={balance}
            accent="#7c5cff"
            backdrop="/assets/games/backdrops/backdrop-neon-grid.png"
            panel={
                <BetPanel balance={balance} initialBet={5} runningRound={spinning} actionLabel="Pick Color" onPlay={performPlay} lastBet={lastBet}>
                    <div className="bp-section">
                        <label className="bp-label">Color</label>
                        <div className="color-choices">
                            {COLORS.map(c => (
                                <button key={c.id} type="button" className={`color-choice ${choice === c.id ? 'active' : ''}`} style={{ '--swatch': c.color }} data-color-id={c.id} aria-pressed={choice === c.id} disabled={spinning} onClick={() => setChoice(c.id)}>{c.label}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line"><span>Payout</span><strong>{payout.toFixed(2)}×</strong></div>
                </BetPanel>
            }
            aside={<><StatsOverlay stats={session.stats} definition={definition} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={460} maxWidth={760} className="color-stage-frame">
            <div className={`color-stage ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`} style={{ '--result-color': result?.color }}>
                <div className="color-stage-head" aria-live="polite">
                    <div><span className="color-kicker">PRISMATIC DRAW</span><h2>Choose your spectrum</h2></div>
                    <span className={`color-status ${spinning ? 'live' : lastWon === true ? 'win' : lastWon === false ? 'loss' : ''}`}>
                        {spinning ? 'Spinning' : result ? `Landed ${result.label}` : 'Ready to spin'}
                    </span>
                </div>
                <RecentResultsStrip results={session.stats.lastResults} />
                <div className="color-stage-choices" data-mobile-critical-surface role="group" aria-label="Pick a color">
                    {COLORS.map(c => (
                        <button
                            key={c.id}
                            type="button"
                            className={`color-stage-btn ${choice === c.id ? 'active' : ''}`}
                            style={{ '--swatch': c.color }}
                            data-color-id={c.id}
                            aria-pressed={choice === c.id}
                            disabled={spinning}
                            onClick={() => setChoice(c.id)}
                        >
                            {c.label}
                        </button>
                    ))}
                </div>
                <div className="color-wheel-wrap">
                    <div className="color-wheel-caption">1 in 4 chance · {payout.toFixed(2)}× return</div>
                    <div className="color-pointer" />
                    <div className="color-spectrum" data-mobile-critical-surface style={{ transform: `rotate(${rotation}deg)` }}>
                        <svg className="color-gem-wheel" viewBox="0 0 360 360" aria-hidden="true">
                            <defs>
                                <linearGradient id="color-gem-red" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffbdc7" /><stop offset=".4" stopColor="#ed4160" /><stop offset="1" stopColor="#73152d" /></linearGradient>
                                <linearGradient id="color-gem-blue" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#d0f7ff" /><stop offset=".4" stopColor="#4cb4ff" /><stop offset="1" stopColor="#173e9e" /></linearGradient>
                                <linearGradient id="color-gem-green" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#b4ffe0" /><stop offset=".4" stopColor="#22d99a" /><stop offset="1" stopColor="#07654e" /></linearGradient>
                                <linearGradient id="color-gem-gold" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff5b5" /><stop offset=".4" stopColor="#ffcf5a" /><stop offset="1" stopColor="#8d5412" /></linearGradient>
                                <filter id="color-gem-shine"><feGaussianBlur stdDeviation="1.8" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                            </defs>
                            <g className="color-gem color-gem-red"><polygon points="180,35 208,66 180,180 152,66" fill="url(#color-gem-red)" /><path d="M160 63 180 45 194 66" fill="none" stroke="#fff" strokeOpacity=".72" strokeWidth="4" /></g>
                            <g className="color-gem color-gem-blue"><polygon points="325,180 294,208 180,180 294,152" fill="url(#color-gem-blue)" /><path d="M297 160 314 180 295 194" fill="none" stroke="#fff" strokeOpacity=".72" strokeWidth="4" /></g>
                            <g className="color-gem color-gem-green"><polygon points="180,325 152,294 180,180 208,294" fill="url(#color-gem-green)" /><path d="M160 297 180 315 195 295" fill="none" stroke="#fff" strokeOpacity=".72" strokeWidth="4" /></g>
                            <g className="color-gem color-gem-gold"><polygon points="35,180 66,152 180,180 66,208" fill="url(#color-gem-gold)" /><path d="M63 160 45 180 65 195" fill="none" stroke="#fff" strokeOpacity=".72" strokeWidth="4" /></g>
                            <circle cx="180" cy="180" r="42" fill="url(#color-gem-gold)" stroke="#fff0aa" strokeOpacity=".7" strokeWidth="3" filter="url(#color-gem-shine)" />
                            <path d="M158 165 Q174 146 196 160" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="7" strokeLinecap="round" />
                        </svg>
                    </div>
                </div>
                <div className="color-result-label">{result?.label || 'Pick'}</div>
                {lastWon && burstKey > 0 && <Particles key={burstKey} count={20} color={result?.color || '#fff'} />}
                <ActionLockOverlay active={spinning} label="Spinning..." />
                <ResultToast result={toast} onDismiss={() => setToast(null)} />
            </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('color')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={0.25} payoutMultiplier={payout} balance={balance} recentProfit={recentProfit} />
        </GameShell>
        </div>
    )
}
