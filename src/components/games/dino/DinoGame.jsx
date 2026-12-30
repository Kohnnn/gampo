// Dino — survival run on the shared shell. Each "step" the dino faces a
// procedurally-rolled obstacle whose survival chance depends on the chosen
// difficulty. Cleared steps multiply the bet; cashout banks the current
// multiplier; failure ends the run at -bet.
//
// Visual core uses an in-canvas engine (DinoEngine) driven by the Chrome
// dino sprite atlas at /dino-assets/sprites/dino-atlas.png.

import { useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { getBigWinThreshold, BetPanel, BigWinOverlay, CoreStageFrame, GameShell, HistoryDrawer, RecentResultsStrip, StatsOverlay, useGameSession } from '../primitives'
import { Particles } from '../../fx'
import { nextStepQuote, rejectedResult } from '../primitives/autoAccounting'
import EducationPanel from '../../EducationPanel'
import DinoEngine from './engine/DinoEngine'
import './dino.css'
import { useGameBgm } from '../../../audio/useBgm'

// Growth per preset is locked to TARGET_RTP / safe so each surviving step has
// an expected value of exactly TARGET_RTP (no preset is ever +EV). Previously
// `easy` used a fixed growth of 1.18 against safe 0.86 → 1.0148 per step, i.e.
// player-favorable and uncapped — optimal play was "never cash out".
// TARGET_RTP matches Dino's advertised 99% (gameDefinitions: rtp 0.99).
const TARGET_RTP = 0.99
const lockGrowth = safe => Number((TARGET_RTP / safe).toFixed(4))
const PRESETS = {
    easy:    { safe: 0.86, growth: lockGrowth(0.86), label: 'Easy',    speed: 240 },
    medium:  { safe: 0.72, growth: lockGrowth(0.72), label: 'Medium',  speed: 290 },
    hard:    { safe: 0.58, growth: lockGrowth(0.58), label: 'Hard',    speed: 340 },
    extreme: { safe: 0.42, growth: lockGrowth(0.42), label: 'Extreme', speed: 400 },
}
const MILESTONES = [1.38, 1.92, 2.68, 3.74, 5.22]

export default function DinoGame() {
    useGameBgm('dino', 'idle')
    const definition = findGameDefinition('dino') || { name: 'Dino', category: 'Originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('dino')
    const session = useGameSession('dino')

    const canvasRef = useRef(null)
    const engineRef = useRef(null)

    const [difficulty, setDifficulty] = useState('medium')
    const [phase, setPhase] = useState('idle') // idle | running | crashed | cashed
    const [steps, setSteps] = useState(0)
    const [stake, setStake] = useState(0)
    const [selectedStake, setSelectedStake] = useState(5)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [burstKey, setBurstKey] = useState(0)
    const [lastBet, setLastBet] = useState(null)
    const { schedule, cancelAll } = useCancellableTimeouts()

    const config = PRESETS[difficulty]
    const multiplier = Number(Math.pow(config.growth, steps).toFixed(2))
    const inRound = phase === 'running'
    const nextMultiplier = Number(Math.pow(config.growth, inRound ? steps + 1 : 1).toFixed(2))
    // QA030: the lesson states what the next jump pays in the state the player is
    // in. The old `{ settled: true }` arm dropped the conditional quote as soon as
    // a round ended, so the panel lost the very numbers it exists to teach.
    const educationDecision = nextStepQuote({
        probability: config.safe,
        payoutMultiplier: nextMultiplier,
        cashoutMultiplier: inRound && steps > 0 ? multiplier : undefined,
    })

    // Mount engine
    useEffect(() => {
        if (!canvasRef.current) return
        const engine = new DinoEngine(canvasRef.current, {
            onStep: () => { /* obstacle cleared visually; betting step is rolled by jump() below */ },
            onDie:  () => { /* engine-detected death; not used since betting drives phase */ },
        })
        engine.start()
        engineRef.current = engine
        return () => { engine.stop(); engineRef.current = null }
    }, [])

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (phase !== 'idle') { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Dino')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds')); return
        }
        cancelAll?.()
        setLastBet(betAmount)
        setStake(betAmount)
        setSteps(0)
        engineRef.current?.beginRun(config.speed)
        setPhase('running')
        playSound('click')
        sfx.play('click')
        resolve({ profit: 0 })
    })

    const jump = () => {
        if (!inRound) return
        const { roll } = nextRoll('dino')
        const survive = roll < config.safe
        engineRef.current?.jump(survive ? 1.0 : 0.55)
        if (survive) {
            playSound('flip')
            sfx.play('flip')
            setSteps(prev => prev + 1)
            return
        }
        playSound('explode')
        sfx.play('explode')
        engineRef.current?.die()
        session.record({
            id: crypto.randomUUID(),
            label: `Crashed step ${steps}`,
            profit: -stake, betAmount: stake,
            meta: { difficulty, steps },
        })
        showToast('loss', 'Dino fell', `-${formatCredits(stake)}`)
        setPhase('crashed')
        schedule(() => {
            setPhase('idle'); setSteps(0)
            engineRef.current?.endRun()
        }, 1300)
    }

    const cashOut = () => {
        if (!inRound || steps === 0) return
        const m = Number(Math.pow(config.growth, steps).toFixed(2))
        const totalReturn = round2(stake * m)
        const profit = round2(totalReturn - stake)
        addWinnings(totalReturn, 'Dino return')
        if (m >= 5) {
            playSound('bigwin')
            sfx.play('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: m })
        } else {
            playSound('win')
            sfx.play('win')
        }
        setBurstKey(k => k + 1)
        session.record({
            id: crypto.randomUUID(),
            label: `${m.toFixed(2)}× cashout`,
            profit, betAmount: stake, multiplier: m,
            meta: { difficulty, steps },
        })
        showToast('win', 'Dino cashed out', `+${formatCredits(profit)}`)
        setPhase('cashed')
        schedule(() => {
            setPhase('idle'); setSteps(0)
            engineRef.current?.endRun()
        }, 1300)
    }

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#9bf08a"
            backdrop="/assets/games/backdrops/backdrop-felt-green.webp"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={phase !== 'idle' && !(inRound && steps > 0)}
                    actionLabel="Start Run"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    onStakeChange={setSelectedStake}
                    playPhase={inRound && steps > 0 ? 'in-round' : null}
                    playLabel={inRound && steps > 0 ? `Cashout ${multiplier.toFixed(2)}×` : 'Start Run'}
                    onPlayPhaseAction={cashOut}
                >
                    <div className="bp-section">
                        <label className="bp-label">Difficulty</label>
                        <div className="bp-row">
                            {Object.entries(PRESETS).map(([k, p]) => (
                                <button key={k} disabled={inRound} className={`bp-bet-btn ${difficulty === k ? 'active' : ''}`} onClick={() => setDifficulty(k)}>{p.label}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line"><span>Step</span><strong>{steps}</strong></div>
                    <div className="bp-bal-line"><span>Multiplier</span><strong>{multiplier.toFixed(2)}×</strong></div>
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={380} maxWidth={760} className="dino-stage-frame">
            <div className={`dino-stage phase-${phase}`}>
                <div className="dino-stage-head">
                    <div>
                        <span className="dino-kicker">RUN PROTOCOL · {config.label.toUpperCase()}</span>
                        <strong>{phase === 'running' ? `Obstacle ${steps + 1}` : phase === 'crashed' ? 'Run ended' : phase === 'cashed' ? 'Payout secured' : 'Ready to sprint'}</strong>
                    </div>
                    <span className={`dino-status-badge ${phase}`}>{phase === 'running' ? 'LIVE' : phase === 'idle' ? 'ARMED' : phase.toUpperCase()}</span>
                </div>
                <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                <div className="dino-telemetry" aria-label="Run telemetry">
                    <span>STEP <strong>{steps}</strong></span>
                    <span>MULT <strong>{multiplier.toFixed(2)}×</strong></span>
                    <span>SAFE <strong>{(config.safe * 100).toFixed(0)}%</strong></span>
                </div>
                <div className="dino-scene">
                    <svg className="dino-bezel-art" viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
                        <defs><linearGradient id="dino-bezel" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#58ffdb" stopOpacity=".8"/><stop offset=".5" stopColor="#173b52" stopOpacity=".35"/><stop offset="1" stopColor="#ffd36a" stopOpacity=".65"/></linearGradient></defs>
                        <path d="M8 176V24h584v152" fill="none" stroke="url(#dino-bezel)" strokeWidth="3"/>
                        <path d="M30 160h540M30 40h540" stroke="#5eeed2" strokeOpacity=".2"/>
                        <path d="M34 176V144M566 176V144" stroke="#ffd36a" strokeOpacity=".5" strokeWidth="4"/>
                    </svg>
                    <canvas ref={canvasRef} className="dino-canvas" data-mobile-critical-surface data-dino-asset="/assets/games/dino/dino-cyber.webp" aria-label="Cyber T-Rex runner" />
                    <div className="dino-scanline" aria-hidden="true" />
                </div>
                <div className="dino-ladder" aria-label="Cash out multiplier ladder">
                    <span className="dino-ladder-label">CASH OUT LADDER</span>
                    <div className="dino-ladder-steps">
                        {MILESTONES.map((milestone, index) => {
                            const reached = multiplier >= milestone
                            const next = !reached && (index === 0 || multiplier >= MILESTONES[index - 1])
                            return <span key={milestone} className={`dino-milestone ${reached ? 'reached' : ''} ${next ? 'next' : ''}`}><i aria-hidden="true">{reached ? '✓' : '◆'}</i>{milestone.toFixed(2)}×</span>
                        })}
                    </div>
                </div>
                <div className="dino-action-row">
                    <button className="dino-jump" disabled={!inRound} onClick={jump}>Jump · safe {(config.safe * 100).toFixed(0)}%</button>
                    <button className="dino-cashout" disabled={!inRound || steps === 0} onClick={cashOut}>Cash Out <strong>{multiplier.toFixed(2)}×</strong></button>
                </div>
                {phase === 'cashed' && burstKey > 0 && <Particles key={burstKey} count={16} color="#9bf08a" />}
            </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('dino')} />
            <EducationPanel
                definition={definition}
                betAmount={inRound ? stake : selectedStake}
                rtpLabel="RTP per jump"
                rtpNote="RTP and house edge describe one jump before rounding, not a whole round. Each further jump risks the amount you could cash out now."
                conditionalDecision={educationDecision}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}
