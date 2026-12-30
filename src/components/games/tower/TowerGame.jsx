import { useCallback, useEffect, useRef, useState } from 'react'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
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
    StageActionButton,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { Particles } from '../../fx'
import { nextStepQuote } from '../primitives/autoAccounting'
import EducationPanel from '../../EducationPanel'
import './tower.css'
import { useGameBgm } from '../../../audio/useBgm'

// Growth is RTP-locked: per-step EV = safe × growth = TOWER_RTP, so each climb
// carries the house edge regardless of preset (was fixed growth → easy 100.3%
// player-favourable, hard 85.3% too stingy).
const TOWER_RTP = 0.96
const PRESETS = {
    easy: { safe: 0.85, growth: Number((TOWER_RTP / 0.85).toFixed(4)), label: 'Easy' },
    medium: { safe: 0.7, growth: Number((TOWER_RTP / 0.7).toFixed(4)), label: 'Medium' },
    hard: { safe: 0.55, growth: Number((TOWER_RTP / 0.55).toFixed(4)), label: 'Hard' },
}

const HEIGHT = 8

export default function TowerGame() {
    useGameBgm('tower', 'idle')
    const definition = findGameDefinition('tower')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('tower')
    const session = useGameSession('tower')
    const preloader = useOriginalsPreloader('tower')

    const [risk, setRisk] = useState('medium')
    const [level, setLevel] = useState(0)
    const [activeBet, setActiveBet] = useState(0)
    const [selectedStake, setSelectedStake] = useState(5)
    const [phase, setPhase] = useState('idle') // idle | climbing | bust
    const stageRef = useRef(null)
    // Bring the tower into view when a climb starts (mobile reachability).
    useScrollActionIntoView(stageRef, phase === 'climbing', [phase], { block: 'nearest' })
    const [fellAt, setFellAt] = useState(null)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [ladderPulseKey, setLadderPulseKey] = useState(0)
    const { schedule, cancelAll } = useCancellableTimeouts()

    const machine = useRoundMachine({})

    const config = PRESETS[risk]
    const multiplier = Number(Math.pow(config.growth, level).toFixed(2))
    const nextMultiplier = Number(Math.pow(config.growth, phase === 'climbing' ? level + 1 : 1).toFixed(2))
    // QA030: quote the climb the player faces now — level 1 while idle, the next
    // level while climbing — plus the banked multiplier as the cash-out option.
    const educationDecision = nextStepQuote({
        probability: config.safe,
        payoutMultiplier: nextMultiplier,
        cashoutMultiplier: phase === 'climbing' && level > 0 ? multiplier : undefined,
    })

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (phase !== 'idle') { resolve({ profit: 0 }); return }
        if (!placeBet(betAmount, 'Tower Climb')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve({ profit: 0 }); return }
        cancelAll?.()
        setLastBet(betAmount)
        setToast(null)
        playSound('click')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { betAmount, risk }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount, risk }, at: 0 },
        ], { autoFinish: false })
        setActiveBet(betAmount)
        setLevel(0)
        setLadderPulseKey(0)
        setFellAt(null)
        setPhase('climbing')
        // Resolves when player cashes out or falls.
        // We resolve immediately so autoplay doesn't queue a second start.
        // Autoplay isn't used for Tower since it's interactive.
        resolve({ profit: 0 })
    })

    const settleCashout = useCallback((targetLevel, multiplier) => {
        cancelAll?.()
        const returnAmount = round2(activeBet * multiplier)
        const profit = round2(returnAmount - activeBet)
        addWinnings(returnAmount, 'Tower return')
        if (multiplier >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier })
        } else {
            playSound('win')
        }
        sfx.play('cashout')
        setBurstKey(k => k + 1)
        session.record({
            id: crypto.randomUUID(),
            label: `${multiplier}×`,
            profit, betAmount: activeBet, multiplier,
            meta: { risk, level: targetLevel },
        })
        setToast({ kind: 'cashout', multiplier, amount: profit, message: targetLevel >= HEIGHT ? 'Tower summit cleared' : 'Tower cashed out' })
        machine.finish({ kind: 'cashed', profit, multiplier, level: targetLevel })
        showToast('win', targetLevel >= HEIGHT ? 'Tower summit cleared' : 'Tower cashed out', `+${formatCredits(profit)}`)
        setPhase('idle')
        setActiveBet(0)
        schedule(() => setLevel(0), 800)
    }, [activeBet, addWinnings, cancelAll, machine, playSound, risk, schedule, session, sfx, showToast])

    const climb = () => {
        if (phase !== 'climbing' || level >= HEIGHT) return
        const safe = nextRoll('tower').roll < config.safe
        if (safe) {
            const nextLevel = level + 1
            playSound('flip')
            sfx.play('reveal')
            setLevel(nextLevel)
            setLadderPulseKey(key => key + 1)
            if (nextLevel >= HEIGHT) {
                const summitMultiplier = Number(Math.pow(config.growth, nextLevel).toFixed(2))
                settleCashout(nextLevel, summitMultiplier)
            }
            return
        }
        setPhase('bust')
        playSound('explode')
        sfx.play('lose')
        setFellAt(level)
        session.record({
            id: crypto.randomUUID(),
            label: `Fall L${level}`,
            profit: -activeBet, betAmount: activeBet,
            meta: { risk, level },
        })
        setToast({ kind: 'lose', amount: -activeBet, message: `Fell at level ${level}` })
        machine.finish({ kind: 'bust', profit: -activeBet, multiplier: 0, level })
        showToast('loss', 'Tower fell', `-${formatCredits(activeBet)}`)
        schedule(() => {
            setPhase('idle')
            setActiveBet(0)
            setLevel(0)
            setFellAt(null)
        }, 700)
    }

    const cashout = useCallback(() => {
        if (phase !== 'climbing' || level === 0) return
        settleCashout(level, multiplier)
    }, [level, multiplier, phase, settleCashout])

    // Space is already handled by BetPanel for the opening wager. Once the
    // tower is live, route it to the next climb step instead of cashing out.
    useEffect(() => {
        const onKeyDown = (event) => {
            const target = event.target
            if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target?.tagName)) return
            if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.code !== 'Space' || phase !== 'climbing') return
            event.preventDefault()
            event.stopPropagation()
            climb()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [phase, climb])

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#41d6ff"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={phase === 'bust'}
                    actionLabel="Start Tower"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    onStakeChange={setSelectedStake}
                    playPhase={phase === 'climbing' && level > 0 ? 'in-round' : null}
                    playLabel={phase === 'climbing' && level > 0 ? `Cashout ${multiplier.toFixed(2)}×` : 'Start Tower'}
                    onPlayPhaseAction={cashout}
                >
                    <div className="bp-section">
                        <label className="bp-label">Difficulty</label>
                        <div className="bp-row">
                            {Object.entries(PRESETS).map(([k, p]) => (
                                <button key={k} disabled={phase !== 'idle'} className={`bp-bet-btn ${risk === k ? 'active' : ''}`} onClick={() => setRisk(k)}>{p.label}</button>
                            ))}
                        </div>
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
            <CoreStageFrame minHeight={520} maxWidth={760} loading={!preloader.ready} className="tower-stage-frame">
                <div ref={stageRef} className={`tower-stage ${fellAt !== null ? 'loss-flash' : ''}`}>
                    <svg className="tower-stage-art" viewBox="0 0 760 180" preserveAspectRatio="none" aria-hidden="true">
                        <defs><linearGradient id="towerDawn" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#41d6ff" stopOpacity=".28" /><stop offset="1" stopColor="#0f212e" stopOpacity="0" /></linearGradient></defs>
                        <path d="M0 142 Q180 70 380 122 T760 94 V180 H0Z" fill="url(#towerDawn)" />
                        <path d="M0 142 Q180 70 380 122 T760 94" fill="none" stroke="#7ce5ff" strokeOpacity=".45" strokeWidth="2" />
                        <path d="M70 154 H690 M170 136 H590" stroke="#7ce5ff" strokeOpacity=".12" />
                    </svg>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <p className="tower-shortcut-hint" aria-hidden="true">Space · Start / climb next</p>
                    <svg className="tower-safe-connectors" viewBox="0 0 440 400" preserveAspectRatio="none" aria-hidden="true">
                        <path d="M220 386 L220 14" />
                        {Array.from({ length: HEIGHT }, (_, i) => <circle key={i} cx="220" cy={376 - i * 50} r="5" />)}
                    </svg>
                    <div className="tower-spotlight" aria-hidden="true" />
                    <div className="tower-multiplier-ladder" aria-label={`Multiplier ${multiplier.toFixed(2)} times`}>
                        {[1, 2, 3, 4, 5, 6].map(step => {
                            const threshold = [1, 1.5, 2, 3, 5, 8][step - 1]
                            return <span key={step} className={multiplier >= threshold ? 'active' : ''} style={{ '--tower-heat-step': step }} />
                        })}
                    </div>
                    <div className="tower-stack" data-mobile-critical-surface style={{ transform: `translateY(${level * 4}px)` }}>
                        {Array.from({ length: HEIGHT }, (_, index) => {
                            const tileLevel = HEIGHT - index
                            const isCurrent = tileLevel === level + 1 && phase === 'climbing'
                            const isLit = tileLevel <= level
                            const isFallen = fellAt !== null && tileLevel === fellAt + 1
                            const isSummit = tileLevel === HEIGHT
                            return (
                                <button
                                    type="button"
                                    key={`${index}-${ladderPulseKey}`}
                                    className={`tower-tile ${isLit ? 'lit ladder-reveal' : 'locked'} ${isCurrent ? 'current' : ''} ${isSummit ? 'summit' : ''} ${isFallen ? 'fallen' : ''}`}
                                    style={{ '--tower-reveal-delay': `${index * 60}ms` }}
                                    disabled={!isCurrent}
                                    onClick={isCurrent ? climb : undefined}
                                    aria-label={`Floor ${tileLevel} · ${Math.pow(config.growth, tileLevel).toFixed(2)}x${isCurrent ? ' · active' : isSummit ? ' · summit' : isLit ? ' · safe' : ' · locked'}`}
                                >
                                    <img
                                        className="tower-tile-art"
                                        src={isFallen ? '/assets/games/tower/tower-broken.webp' : '/assets/games/tower/tower-tile.webp'}
                                        alt=""
                                        aria-hidden="true"
                                    />
                                    <span className="tower-tile-beacon" aria-hidden="true" />
                                    <span className="tower-tile-floor">{tileLevel}</span>
                                    <span className="tower-tile-state" aria-hidden="true">{isCurrent ? 'ACTIVE' : isSummit ? 'SUMMIT' : isLit ? 'SAFE' : 'LOCKED'}</span>
                                    <small className="tower-tile-mult">{Math.pow(config.growth, tileLevel).toFixed(2)}×</small>
                                </button>
                            )
                        })}
                    </div>
                    {fellAt !== null && <span className="tower-hazard-burst" aria-hidden="true"><span /><span /><span /></span>}
                    <p className="tower-status-line"><span>Level <strong>{level}</strong></span><span aria-hidden="true">·</span><span>Multiplier <strong>{multiplier.toFixed(2)}×</strong></span></p>
                    <MultiplierBadge label="Climb" value={multiplier} state={phase === 'climbing' ? 'active' : fellAt !== null ? 'bust' : 'idle'} size="sm" />
                    <div className="tower-action-btns">
                        <StageActionButton disabled={phase !== 'climbing' || level >= HEIGHT} onClick={climb}>Climb up</StageActionButton>
                        {phase === 'climbing' && level > 0 && (
                            <StageActionButton className="tower-cashout-action" onClick={cashout}>
                                Cash Out · {multiplier.toFixed(2)}×
                            </StageActionButton>
                        )}
                    </div>
                    {burstKey > 0 && phase === 'idle' && session.history[0]?.profit > 0 && <Particles key={burstKey} count={18} color="#41d6ff" />}
                    <ActionLockOverlay active={fellAt !== null} label="Fell" />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('tower')} />
            <EducationPanel
                definition={definition}
                betAmount={phase === 'climbing' ? activeBet : selectedStake}
                rtpLabel="RTP per climb"
                rtpNote="RTP and house edge describe one climb before rounding, not a whole round. Each further climb risks the amount you could cash out now."
                conditionalDecision={educationDecision}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}
