import { useEffect, useMemo, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, sampleUniqueNumbers, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { getBigWinThreshold, BetPanel, BigWinOverlay, CoreStageFrame, GameShell, HistoryDrawer, RecentResultsStrip, StatsOverlay, useGameSession, ResultToast, ActionLockOverlay } from '../primitives'
import { Particles } from '../../fx'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import DrawEducation from '../keno/DrawEducation'
import { LOTTERY_PAYOUTS, drawDistribution } from '../keno/drawEducationMath'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import './lottery.css'
import { useGameBgm } from '../../../audio/useBgm'


export default function LotteryGame() {
    useGameBgm('lottery', 'idle')
    const definition = findGameDefinition('lottery')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('lottery')
    const session = useGameSession('lottery')

    const [selected, setSelected] = useState([3, 9, 14, 21, 32])
    const [stake, setStake] = useState(5)
    const [drawAnim, setDrawAnim] = useState([])
    const [drawing, setDrawing] = useState(false)
    const [burstKey, setBurstKey] = useState(0)
    const [lastWon, setLastWon] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [settling, setSettling] = useState(false)
    const { schedule } = useCancellableTimeouts()
    const settleTimer = useRef(null)

    useEffect(() => () => {
        if (settleTimer.current) window.clearTimeout(settleTimer.current)
    }, [])

    const toggle = (n) => {
        if (drawing) return
        setSelected(prev => prev.includes(n) ? prev.filter(x => x !== n) : prev.length < 5 ? [...prev, n].sort((a, b) => a - b) : prev)
    }

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (drawing) { resolve(rejectedResult('active-obligation')); return }
        if (selected.length !== 5) { showToast('error', 'Pick 5 numbers', 'Lottery requires 5 picks'); resolve(notAdmittedResult('invalid-input', { stopAuto: true })); return }
        if (!placeBet(betAmount, 'Lottery')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(rejectedResult('insufficient-funds')); return }
        setLastBet(betAmount)
        playSound('tick')
        setToast(null)
        setDrawing(true); setDrawAnim([])
        const next = sampleUniqueNumbers({ max: 36, count: 5, random: () => nextRoll('lottery').roll })
        next.forEach((n, i) => schedule(() => { playSound('flip'); setDrawAnim(prev => [...prev, n]) }, 400 + i * 350))
        const hits = selected.filter(n => next.includes(n)).length
        const multiplier = LOTTERY_PAYOUTS[hits]
        const returnAmount = round2(betAmount * multiplier)
        const profit = round2(returnAmount - betAmount)
        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Lottery return')
            setLastWon(returnAmount > 0)
            setBurstKey(k => k + 1)
            setDrawing(false)
            setSettling(true)
            if (settleTimer.current) window.clearTimeout(settleTimer.current)
            settleTimer.current = schedule(() => setSettling(false), 220)
            if (multiplier >= 8) {
                playSound('bigwin')
                sfx.play('win')
                setBigWin({ trigger: Date.now(), profit, multiplier })
            } else {
                playSound(returnAmount > 0 ? 'win' : 'loss')
                if (returnAmount > 0) sfx.play('win'); else sfx.play('lose')
            }
            setToast({
                kind: profit >= 0 ? 'win' : 'lose',
                multiplier: multiplier > 0 ? multiplier : null,
                amount: profit,
                message: `${hits}/5 numbers hit`,
            })
            session.record({ id: crypto.randomUUID(), label: `${hits}/5`, profit, betAmount, multiplier, meta: { picked: selected, drawn: next } })
            showToast(profit >= 0 ? 'win' : 'loss', `Lottery ${hits} hits`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            resolve({ profit })
        }, 400 + next.length * 350 + 200)
    })

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const liveDist = useMemo(() => drawDistribution('lottery', selected.length, stake), [selected.length, stake])
    const liveRtp = liveDist?.effectiveRtp ?? definition?.rtp
    const liveDefinition = useMemo(() => (
        Number.isFinite(liveRtp) ? { ...definition, rtp: liveRtp, houseEdge: 1 - liveRtp } : definition
    ), [definition, liveRtp])

    return (
        <div className="lottery-game-root">
        <GameShell
            definition={liveDefinition}
            balance={balance}
            accent="#ffcf5a"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            panel={
                <BetPanel balance={balance} initialBet={5} onStakeChange={setStake} runningRound={drawing} actionLabel="Draw Lottery" onPlay={performPlay} lastBet={lastBet}>
                    <button className="bp-bet-btn" disabled={drawing} onClick={() => setSelected(sampleUniqueNumbers({ max: 36, count: 5, random: () => nextRoll('lottery').roll }))}>Quick pick</button>
                    <div className="bp-bal-line"><span>Selected</span><strong>{selected.length}/5</strong></div>
                </BetPanel>
            }
            aside={<><StatsOverlay stats={session.stats} definition={liveDefinition} effectiveRtp={liveRtp} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={520} maxWidth={780} mobileScrollable className="lottery-stage-frame">
            <div className="lottery-stage">
                <svg className="lottery-arcade-mark" viewBox="0 0 680 160" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                        <linearGradient id="lottery-plasma" x1="0" x2="1"><stop offset="0" stopColor="#34f1d1" stopOpacity="0" /><stop offset=".5" stopColor="#34f1d1" /><stop offset="1" stopColor="#ffcf5a" stopOpacity="0" /></linearGradient>
                        <filter id="lottery-plasma-glow"><feGaussianBlur stdDeviation="3" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                    </defs>
                    <path d="M-20 120 Q120 18 260 90 T420 72 T700 42" fill="none" stroke="url(#lottery-plasma)" strokeWidth="2" filter="url(#lottery-plasma-glow)" />
                    <path d="M-20 132 Q120 30 260 102 T420 84 T700 54" fill="none" stroke="#ffcf5a" strokeOpacity=".18" strokeWidth="1" />
                    <circle cx="180" cy="58" r="3" fill="#fff2b0" /><circle cx="506" cy="52" r="2" fill="#a5fff0" />
                </svg>
                <div className="lottery-state-rail" aria-live="polite">
                    <span className="lottery-state-kicker">GOLDEN DRAW</span>
                    <span className={`lottery-state-chip ${drawing ? 'active' : lastWon ? 'win' : drawAnim.length ? 'revealed' : ''}`}>
                        {drawing ? 'DRAWING' : lastWon ? 'WINNING DRAW' : drawAnim.length ? 'RESULT' : 'READY'}
                    </span>
                    <span className="lottery-state-meta">Pick 5 numbers · 1–36</span>
                </div>
                <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                <div className={`lot-tumbler ${drawing ? 'shaking' : ''} ${settling ? 'settling' : ''}`}>
                    <svg className="lottery-drum-svg" viewBox="0 0 180 96" aria-hidden="true">
                        <defs>
                            <linearGradient id="lottery-glass" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".38" /><stop offset=".38" stopColor="#34f1d1" stopOpacity=".16" /><stop offset="1" stopColor="#06171d" stopOpacity=".7" /></linearGradient>
                            <radialGradient id="lottery-ball-gold" cx="30%" cy="22%"><stop stopColor="#fff" /><stop offset=".3" stopColor="#ffe68b" /><stop offset=".72" stopColor="#d19727" /><stop offset="1" stopColor="#633908" /></radialGradient>
                            <filter id="lottery-glass-glow"><feGaussianBlur stdDeviation="3" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                        </defs>
                        <ellipse cx="90" cy="48" rx="78" ry="39" fill="url(#lottery-glass)" stroke="#8effed" strokeOpacity=".52" strokeWidth="2" filter="url(#lottery-glass-glow)" />
                        <path d="M25 34 Q90 3 155 34 M25 62 Q90 93 155 62" fill="none" stroke="#fff" strokeOpacity=".16" strokeWidth="2" />
                        <g className="lottery-drum-svg-balls" fill="url(#lottery-ball-gold)" stroke="#fff3b0" strokeOpacity=".72">
                            <circle cx="57" cy="35" r="10" /><circle cx="91" cy="27" r="10" /><circle cx="119" cy="48" r="10" /><circle cx="78" cy="62" r="10" /><circle cx="137" cy="67" r="8" />
                        </g>
                        <path d="M17 48h-8M163 48h8" stroke="#ffcf5a" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                    {/* Idle: rotating drum with ghost balls so the panel is never empty. */}
                    {drawAnim.length === 0 && !drawing && (
                        <>
                            <div className="lot-drum" aria-hidden="true">
                                <span className="lot-drum-ball b1">7</span>
                                <span className="lot-drum-ball b2">14</span>
                                <span className="lot-drum-ball b3">22</span>
                                <span className="lot-drum-ball b4">31</span>
                            </div>
                            <span className="lot-tumbler-hint">Pick 5 · then Draw</span>
                        </>
                    )}
                    {drawAnim.map((n, i) => <span key={`${n}-${i}`} className="lot-ball">{n}</span>)}
                </div>
                <div className="lot-grid" data-mobile-critical-surface>
                    {Array.from({ length: 36 }, (_, i) => i + 1).map(n => {
                        const isSel = selected.includes(n)
                        const isDr = drawAnim.includes(n)
                        const isHit = isSel && isDr
                        return (
                            <button key={n}
                                className={`${isSel ? 'selected' : ''} ${isDr ? 'drawn' : ''} ${isHit ? 'hit' : ''}`}
                                disabled={drawing}
                                onClick={() => toggle(n)}>{n}</button>
                        )
                    })}
                </div>
                {burstKey > 0 && lastWon && <Particles key={burstKey} count={20} color="#ffcf5a" />}
                <ActionLockOverlay active={drawing} label="Drawing..." interactive />
                <ResultToast result={toast} onDismiss={() => setToast(null)} />
            </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('lottery')} />
            <DrawEducation game="lottery" picks={selected.length} stake={stake} definition={definition} balance={balance} recentProfit={recentProfit} />
        </GameShell>
        </div>
    )
}
