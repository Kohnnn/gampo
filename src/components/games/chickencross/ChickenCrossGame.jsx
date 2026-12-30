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
import EducationPanel from '../../EducationPanel'
import './chickencross.css'
import { useGameBgm } from '../../../audio/useBgm'

// RTP-locked growth: per-step EV = safe × growth = CHICKEN_RTP (was fixed
// growth → easy 100.3% player-favourable, hard 89.9% too stingy).
const CHICKEN_RTP = 0.98
const PRESETS = {
    easy: { safe: 0.85, growth: Number((CHICKEN_RTP / 0.85).toFixed(4)), label: 'Easy' },
    medium: { safe: 0.72, growth: Number((CHICKEN_RTP / 0.72).toFixed(4)), label: 'Medium' },
    hard: { safe: 0.58, growth: Number((CHICKEN_RTP / 0.58).toFixed(4)), label: 'Hard' },
}
const LANES = 12

function SplatIcon() {
    return <svg className="cc-chicken-mark" viewBox="0 0 48 48" role="img" aria-label="Chicken hit"><path d="m24 4 4 12 10-7-3 13 13-1-10 8 8 9-13-3-1 13-8-10-9 9 1-13-13 2 9-10-11-7 14-1-3-13 11 8Z" fill="#ff7048" stroke="#ffd16a" strokeWidth="2" strokeLinejoin="round" /><circle cx="24" cy="24" r="6" fill="#8d2432" opacity=".8" /></svg>
}

function HazardIcon() {
    return <svg className="cc-hazard-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3 10 18H2L12 3Z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M12 9v6M12 18v.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
}

function ManholeIcon() {
    return <svg className="cc-manhole-icon" viewBox="0 0 28 20" aria-hidden="true" focusable="false"><ellipse cx="14" cy="10" rx="11" ry="7" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M7 10h14M9 6.8h10M9 13.2h10" stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity=".78" /></svg>
}

function ChickenSprite({ splatted = false }) {
    if (splatted) return <SplatIcon />
    return <svg className="cc-chicken-svg" viewBox="0 0 64 64" role="img" aria-label="Chicken">
        <path d="M20 42c-7-3-10-10-6-17 3-6 10-8 16-5 3-8 12-12 19-7-3 2-4 5-3 8 7 2 10 9 8 15-2 8-11 12-19 8l-7 8-5-2 2-8Z" fill="#ffd65a" stroke="#fff3bc" strokeWidth="2.5" />
        <circle cx="43" cy="19" r="2.4" fill="#13202b" /><path d="m51 24 8 3-8 4M25 50l-1 8m10-8 2 8" stroke="#ff9f43" strokeWidth="3" strokeLinecap="round" />
        <path d="M25 26c5 0 8 3 9 7-5 1-10-1-12-5" fill="#ffb840" opacity=".8" />
    </svg>
}

export default function ChickenCrossGame() {
    useGameBgm('chickencross', 'idle')
    const definition = findGameDefinition('chickencross')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('chickencross')
    const session = useGameSession('chickencross')
    const preloader = useOriginalsPreloader('chickencross')

    const [risk, setRisk] = useState('medium')
    const [lane, setLane] = useState(0)
    const [activeBet, setActiveBet] = useState(0)
    const [phase, setPhase] = useState('idle') // idle | crossing | splat
    const roadRef = useRef(null)
    // Bring the road into view when a crossing starts (mobile reachability).
    useScrollActionIntoView(roadRef, phase === 'crossing', [phase], { block: 'nearest' })
    const [splat, setSplat] = useState(false)
    const [carKey, setCarKey] = useState(0)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [laneFx, setLaneFx] = useState({ key: 0, from: 0, to: 0 })
    const { schedule, cancelAll } = useCancellableTimeouts()

    const machine = useRoundMachine({})

    const config = PRESETS[risk]
    const multiplier = Number(Math.pow(config.growth, lane).toFixed(2))

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (phase !== 'idle') { resolve({ profit: 0 }); return }
        if (!placeBet(betAmount, 'Chicken Cross')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve({ profit: 0 }); return }
        cancelAll()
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
        setLane(0)
        setLaneFx({ key: 0, from: 0, to: 0 })
        setSplat(false)
        setPhase('crossing')
        resolve({ profit: 0 })
    })

    const cross = () => {
        if (phase !== 'crossing' || splat) return
        if (lane >= LANES) { cashout(); return }
        // Cosmetic-only car flyby (independent of game outcome).
        // gampo:allow-math-random-visual — triggers a decorative car sprite, not the lane result.
        if (Math.random() < 0.3) setCarKey(k => k + 1)
        const safe = nextRoll('chickencross').roll < config.safe
        if (safe) {
            playSound('flip')
            sfx.play('reveal')
            const nextLane = lane + 1
            setLane(nextLane)
            setLaneFx(prev => ({ key: prev.key + 1, from: lane, to: nextLane }))
            return
        }
        playSound('explode')
        sfx.play('lose')
        setPhase('splat')
        setSplat(true)
        session.record({ id: crypto.randomUUID(), label: `Splat L${lane}`, profit: -activeBet, betAmount: activeBet, meta: { risk, lane } })
        setToast({ kind: 'lose', amount: -activeBet, message: `Splat lane ${lane}` })
        machine.finish({ kind: 'bust', profit: -activeBet, multiplier: 0, lane })
        showToast('loss', 'Chicken hit', `-${formatCredits(activeBet)}`)
        schedule(() => {
            setPhase('idle')
            setActiveBet(0)
            setLane(0)
            setSplat(false)
        }, 800)
    }

    const cashout = useCallback(() => {
        if (phase !== 'crossing' || splat || lane === 0) return
        cancelAll()
        const returnAmount = round2(activeBet * multiplier)
        const profit = round2(returnAmount - activeBet)
        addWinnings(returnAmount, 'Chicken Cross return')
        if (multiplier >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier })
        } else {
            playSound('win')
        }
        sfx.play('cashout')
        setBurstKey(k => k + 1)
        session.record({ id: crypto.randomUUID(), label: `${multiplier}×`, profit, betAmount: activeBet, multiplier, meta: { risk, lane } })
        setToast({ kind: 'cashout', multiplier, amount: profit, message: 'Cashed out' })
        machine.finish({ kind: 'cashed', profit, multiplier, lane })
        showToast('win', 'Chicken cashed out', `+${formatCredits(profit)}`)
        setPhase('idle')
        setActiveBet(0)
        schedule(() => setLane(0), 800)
    }, [activeBet, addWinnings, cancelAll, lane, machine, multiplier, phase, playSound, risk, schedule, session, sfx, showToast, splat])

    // Space starts the wager through BetPanel. During a crossing it advances
    // one lane so the keyboard path matches the on-stage action button.
    useEffect(() => {
        const onKeyDown = (event) => {
            const target = event.target
            if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target?.tagName)) return
            if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.code !== 'Space' || phase !== 'crossing') return
            event.preventDefault()
            event.stopPropagation()
            cross()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [phase, cross])

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ffcf5a"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={phase === 'splat'}
                    actionLabel="Start Crossing"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    playPhase={phase === 'crossing' && lane > 0 ? 'in-round' : null}
                    playLabel={phase === 'crossing' && lane > 0 ? `Cashout ${multiplier.toFixed(2)}×` : 'Start Crossing'}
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
            aside={<><StatsOverlay stats={session.stats} definition={definition} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={580} maxWidth={920} loading={!preloader.ready} className="cc-stage-frame">
                <div className="cc-stage">
                    <svg className="cc-stage-art" viewBox="0 0 920 160" preserveAspectRatio="none" aria-hidden="true">
                        <defs><linearGradient id="ccSkyline" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ffcf5a" stopOpacity=".24" /><stop offset="1" stopColor="#0f212e" stopOpacity="0" /></linearGradient></defs>
                        <path d="M0 128 C130 90 230 112 340 78 S600 96 920 62 V160 H0Z" fill="url(#ccSkyline)" />
                        <path d="M0 128 C130 90 230 112 340 78 S600 96 920 62" fill="none" stroke="#ffcf5a" strokeOpacity=".4" strokeWidth="2" />
                        <path d="M30 142 H890 M140 126 H780" stroke="#ffcf5a" strokeOpacity=".12" />
                    </svg>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <p className="cc-shortcut-hint" aria-hidden="true">Space · Start / cross next</p>
                    <div className="cc-road" ref={roadRef} data-mobile-critical-surface>
                        <svg className="cc-safe-path" viewBox="0 0 920 160" preserveAspectRatio="none" aria-hidden="true">
                            <path d="M18 120 C160 40 300 142 452 70 S720 48 902 96" />
                            {Array.from({ length: LANES + 1 }, (_, i) => <circle key={i} cx={18 + (i * 884) / LANES} cy={120 - Math.sin((i / LANES) * Math.PI * 2) * 30} r="4" />)}
                        </svg>
                        <span className="cc-traffic cc-traffic-a" aria-hidden="true" />
                        <span className="cc-traffic cc-traffic-b" aria-hidden="true" />
                        {Array.from({ length: LANES + 1 }, (_, i) => {
                            const isFadeFrom = laneFx.key > 0 && i === laneFx.from
                            const isFadeTo = laneFx.key > 0 && i === laneFx.to
                            return (
                                <div
                                    key={`${i}-${isFadeFrom || isFadeTo ? laneFx.key : 0}`}
                                    className={`cc-lane ${i === lane ? 'current' : ''} ${i < lane ? 'crossed' : ''} ${splat && i === lane ? 'splat' : ''} ${isFadeFrom ? 'fade-out' : ''} ${isFadeTo ? 'fade-in' : ''}`}
                                    onClick={() => i === lane && phase === 'crossing' && cross()}
                                    role={i === lane && phase === 'crossing' ? 'button' : undefined}
                                    tabIndex={i === lane && phase === 'crossing' ? 0 : undefined}
                                    onKeyDown={(event) => { if (i === lane && phase === 'crossing' && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); cross() } }}
                                    aria-label={i === lane && phase === 'crossing' ? `Cross lane ${i + 1} for ${Math.pow(config.growth, i + 1).toFixed(2)} times` : undefined}
                                >
                                    {i === 0 && phase === 'idle' && <span className="cc-chicken idle"><ChickenSprite /></span>}
                                    {i === lane && (phase === 'crossing' || phase === 'splat') && (
                                        <span className={`cc-chicken ${splat ? 'splatted' : 'hopping'}`}><ChickenSprite splatted={splat} /></span>
                                    )}
                                    {i > 0 && i % 3 === 0 && <span className="cc-hazard"><HazardIcon /></span>}
                                    {i > 0 && <span className="cc-manhole"><ManholeIcon /></span>}
                                    <span className="cc-mult">{Math.pow(config.growth, i).toFixed(2)}×</span>
                                </div>
                            )
                        })}
                        {carKey > 0 && phase === 'crossing' && <span key={`car-${carKey}`} className="cc-car" />}
                    </div>
                    <div className="cc-action-btns">
                        <StageActionButton disabled={phase !== 'crossing' || splat} onClick={cross}>Cross next</StageActionButton>
                        <button className="cc-cashout-pill" disabled={phase !== 'crossing' || splat || lane === 0} onClick={cashout}>Cash Out <strong>{multiplier.toFixed(2)}×</strong></button>
                    </div>
                    <p className="bp-bal-line" style={{ color: 'var(--text-secondary)' }}>Lane <strong>{lane}/{LANES}</strong></p>
                    <MultiplierBadge label="Current" value={multiplier} state={phase === 'crossing' ? 'active' : 'idle'} size="sm" />
                    {burstKey > 0 && phase === 'idle' && session.history[0]?.profit > 0 && <Particles key={burstKey} count={18} color="#ffcf5a" />}
                    <ActionLockOverlay active={splat} label="Splat" />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('chickencross')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={Math.pow(config.safe, Math.max(1, lane + 1))} payoutMultiplier={Math.max(1, multiplier)} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
