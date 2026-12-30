// Stake/Rainbet-style Limbo on the shared shell.
//
// Wave 2 retrofit: drives multiplier ramp + result toast + sfx through the
// round event machine. Math (limboWinChance, target multiplier) unchanged.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { clamp, formatCredits, limboWinChance, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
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
    SimBetStrip,
    makeInitialSimBetRows,
    makeSimBetRow,
    prependSimBetRow,
    ROUND_EVENTS,
    buildEvents,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { NumberRoll, Particles } from '../../fx'
import { rejectedResult } from '../primitives/autoAccounting'
import EducationPanel from '../../EducationPanel'
import './limbo.css'
import { useGameBgm } from '../../../audio/useBgm'

const RAMP_DURATION_MS = 720
const RAMP_TICKS = 8
const LIMBO_HOUSE_EDGE = 0.01

export function rollLimboMultiplier(roll, houseEdge = LIMBO_HOUSE_EDGE) {
    const u = Math.min(0.999999, Math.max(0, Number(roll) || 0))
    const raw = (1 - houseEdge) / Math.max(1e-9, 1 - u)
    return Math.min(10000, Math.max(1, Math.floor(raw * 100 + 1e-9) / 100))
}

export default function LimboGame() {
    useGameBgm('limbo', 'idle')
    const definition = findGameDefinition('limbo')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('limbo')
    const session = useGameSession('limbo')
    const preloader = useOriginalsPreloader('limbo')

    const [target, setTarget] = useState(2)
    const [last, setLast] = useState(null)
    const [lastWon, setLastWon] = useState(null)
    const [running, setRunning] = useState(false)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [supernovaKey, setSupernovaKey] = useState(0)
    const [odometerValue, setOdometerValue] = useState(1)
    const [simFeed, setSimFeed] = useState(() => makeInitialSimBetRows('limbo', { count: 9, cap: 10 }))
    const { schedule } = useCancellableTimeouts()
    const simSeqRef = useRef(0)
    const inFlightRef = useRef(false)
    const pendingSettleRef = useRef(null)
    const odometerValueRef = useRef(1)
    useEffect(() => () => {
        const settlePending = pendingSettleRef.current
        if (settlePending) {
            pendingSettleRef.current = null
            inFlightRef.current = false
            settlePending(true)
        }
    }, [])
    const chance = limboWinChance(target)

    useEffect(() => {
        const targetValue = last === null ? 1 : Number(last.toFixed(2))
        const startValue = odometerValueRef.current
        const startedAt = performance.now()
        let frame = 0
        const tick = now => {
            const progress = Math.min(1, (now - startedAt) / 110)
            const eased = 1 - ((1 - progress) ** 3)
            const nextValue = startValue + ((targetValue - startValue) * eased)
            odometerValueRef.current = nextValue
            setOdometerValue(nextValue)
            if (progress < 1) frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
    }, [last])

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setRunning(true)
                break
            case ROUND_EVENTS.MULTIPLIER_UPDATE: {
                const m = ev.payload?.value
                if (Number.isFinite(m)) {
                    setLast(m)
                    sfx.play('tick')
                }
                break
            }
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, multiplier, profit } = ev.payload || {}
                setLast(multiplier)
                setLastWon(!!won)
                setBurstKey(k => k + 1)
                if (won) setSupernovaKey(k => k + 1)
                setToast({
                    kind: won ? 'win' : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: won ? 'Target cleared' : 'Below target',
                })
                if (won) sfx.play('win'); else sfx.play('lose')
                break
            }
            case ROUND_EVENTS.INPUT_UNLOCK:
                setRunning(false)
                break
            default:
                break
        }
    }, [sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (running || inFlightRef.current) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Limbo')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        inFlightRef.current = true
        setLastBet(betAmount)
        setToast(null)
        setLastWon(null)
        playSound('tick')
        sfx.play('click')

        const { roll: r } = nextRoll('limbo')
        // True Pareto multiplier (1 - edge) / (1 - r) without artificial near-miss bias.
        const multiplier = rollLimboMultiplier(r)
        const won = multiplier >= target
        const returnAmount = won ? round2(betAmount * target) : 0
        const profit = round2(returnAmount - betAmount)

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { target }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, target }, 0)
            for (let i = 1; i <= RAMP_TICKS; i += 1) {
                const t = i / (RAMP_TICKS + 1)
                const ramp = 1 + (multiplier - 1) * t
                api.push(ROUND_EVENTS.MULTIPLIER_UPDATE, { value: ramp, tick: i }, Math.round(RAMP_DURATION_MS * t))
            }
            api.push(ROUND_EVENTS.RNG_REVEAL, { roll: r, won }, RAMP_DURATION_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                profit,
                multiplier,
                target,
            }, RAMP_DURATION_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, RAMP_DURATION_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, RAMP_DURATION_MS + 240)
        })
        machine.start(events, { autoFinish: false })

        let settled = false
        const settleRound = (background = false) => {
            if (settled) return
            settled = true
            pendingSettleRef.current = null
            inFlightRef.current = false
            if (won) addWinnings(returnAmount, 'Limbo return')
            session.record({ id: crypto.randomUUID(), label: `${multiplier.toFixed(2)}×`, profit, betAmount, multiplier: won ? target : 0, meta: { target } })
            if (background) {
                resolve({ profit })
                return
            }
            if (won && target >= 5) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier: target })
            } else {
                playSound(won ? 'win' : 'loss')
            }
            showToast(won ? 'win' : 'loss', won ? 'Target cleared' : 'Below target', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            simSeqRef.current += 1
            setSimFeed(prev => prependSimBetRow(prev, makeSimBetRow('limbo', {
                seed: `limbo:${simSeqRef.current}:${target}:${multiplier.toFixed(2)}`,
            }), 10))
        }
        pendingSettleRef.current = settleRound

        schedule(() => settleRound(false), RAMP_DURATION_MS)
        schedule(() => resolve({ profit }), RAMP_DURATION_MS + 260)
    })

    const gaugePct = last ? Math.min(100, ((last - 1) / Math.max(0.01, target - 1)) * 90) : 0
    const orbitPct = last ? Math.min(100, ((last - 1) / Math.max(0.01, target - 1)) * 100) : 0
    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#41d6ff"
            backdrop="/assets/games/backdrops/backdrop-stars.webp"
            variant="stake"
            primaryStage
            secondary={
                <>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <SimBetStrip rows={simFeed} title="Sim limbo" />
                    <EducationPanel definition={definition} betAmount={5} winProbability={chance} payoutMultiplier={target} balance={balance} recentProfit={recentProfit} />
                </>
            }
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Run Limbo"
                    mobilePlayLabel="Run"
                    onPlay={performPlay}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label" htmlFor="limbo-target-multiplier">Target Multiplier</label>
                        <input id="limbo-target-multiplier" type="number" min="1.01" max="100" step="0.1" value={target} onChange={event => setTarget(clamp(Number(event.target.value) || 1.01, 1.01, 100))} className="bp-bet-input" disabled={running} />
                    </div>
                    <div className="bp-quick-actions">
                        {[1.5, 2, 5, 10, 50, 100].map(t => (
                            <button key={t} disabled={running} onClick={() => setTarget(t)}>{t}×</button>
                        ))}
                    </div>
                    <div className="bp-bal-line">
                        <span>Estimated hit chance</span>
                        <strong>{(chance * 100).toFixed(2)}%</strong>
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
            <CoreStageFrame maxWidth={920} loading={!preloader.ready} className="limbo-stage-frame gs-primary-stage">
                <div className={`limbo-stage ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}>
                    <div className="limbo-stars-bg" />
                    <svg className="limbo-horizon-art" viewBox="0 0 920 220" preserveAspectRatio="none" aria-hidden="true">
                        <defs><linearGradient id="limboHorizonGlow" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#41d6ff" stopOpacity=".34" /><stop offset="1" stopColor="#41d6ff" stopOpacity="0" /></linearGradient></defs>
                        <path d="M0 176 C150 140 240 170 380 148 S650 126 920 152 V220 H0Z" fill="url(#limboHorizonGlow)" />
                        <path d="M0 176 C150 140 240 170 380 148 S650 126 920 152" fill="none" stroke="#7ce5ff" strokeOpacity=".5" strokeWidth="2" />
                        <path d="M40 196 H880 M140 184 H780 M250 171 H670" stroke="#7ce5ff" strokeOpacity=".14" strokeWidth="1" />
                        <circle cx="742" cy="72" r="24" fill="none" stroke="#ad7cff" strokeOpacity=".22" strokeWidth="2" /><circle cx="742" cy="72" r="34" fill="none" stroke="#ad7cff" strokeOpacity=".1" strokeWidth="1" />
                    </svg>
                    <div className={`limbo-target-label ${lastWon === true ? 'is-hit' : ''}`}>
                        <MultiplierBadge label="Target" value={target} state={running ? 'active' : lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle'} size="sm" />
                        <span>Hit chance {(chance * 100).toFixed(2)}%</span>
                    </div>
                    <div className="limbo-rocket-row">
                        <svg className={`limbo-speedlines ${running ? 'is-launching' : ''}`} viewBox="0 0 520 300" preserveAspectRatio="none" aria-hidden="true">
                            {Array.from({ length: 16 }, (_, i) => {
                                const y = 18 + i * 18
                                const x = 28 + (i % 4) * 26
                                return <path key={i} d={`M${x} ${y + 28} L${x + 80 + (i % 3) * 22} ${y}`} />
                            })}
                        </svg>
                        <svg className="limbo-telemetry-arc" viewBox="0 0 420 260" aria-hidden="true">
                            <path d="M34 228 C72 64 250 18 392 72" pathLength="1" />
                            <path className="limbo-telemetry-progress" d="M34 228 C72 64 250 18 392 72" pathLength="1" style={{ '--limbo-progress': `${Math.max(0, Math.min(1, gaugePct / 100))}` }} />
                            <circle cx="392" cy="72" r="5" />
                        </svg>
                        <div className={`limbo-ring ${lastWon === true ? 'won' : lastWon === false ? 'lost' : ''}`}>
                            {supernovaKey > 0 && <span key={supernovaKey} className="limbo-supernova" aria-hidden="true" />}
                            <div className="limbo-nebula" aria-hidden="true" />
                            <svg className="limbo-orbital-gauge" viewBox="0 0 320 320" role="img" aria-label="Limbo multiplier orbital gauge">
                                <defs>
                                    <linearGradient id="limboOrbitGradient" x1="0" x2="1" y1="1" y2="0">
                                        <stop offset="0" stopColor="#41d6ff" />
                                        <stop offset=".58" stopColor="#00e701" />
                                        <stop offset="1" stopColor="#d7ff8a" />
                                    </linearGradient>
                                    <filter id="limboOrbitGlow" x="-60%" y="-60%" width="220%" height="220%">
                                        <feGaussianBlur stdDeviation="4" result="blur" />
                                        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                    </filter>
                                </defs>
                                <circle className="limbo-orbit-track" cx="160" cy="160" r="132" pathLength="100" />
                                <circle className="limbo-orbit-progress" cx="160" cy="160" r="132" pathLength="100" style={{ strokeDasharray: `${orbitPct} 100` }} />
                                <circle className="limbo-orbit-inner" cx="160" cy="160" r="108" />
                                <line className="limbo-target-tick" x1="160" y1="14" x2="160" y2="34" />
                                <circle className="limbo-orbit-node" cx="160" cy="28" r="5" filter="url(#limboOrbitGlow)" />
                            </svg>
                            <div className="limbo-gauge-core" data-mobile-critical-surface>
                                <span className="limbo-value"><NumberRoll className="limbo-odometer" value={odometerValue} format={v => `${v.toFixed(2)}×`} /></span>
                                <span className="limbo-value-caption">Live multiplier</span>
                            </div>
                            <div className="limbo-telemetry-pills" aria-label="Round telemetry">
                                <span><small>Target</small><strong>{target.toFixed(2)}×</strong></span>
                                <span><small>Hit chance</small><strong>{(chance * 100).toFixed(2)}%</strong></span>
                                <span><small>Payout</small><strong>{target.toFixed(2)}×</strong></span>
                            </div>
                        </div>
                        {lastWon && burstKey > 0 && <Particles key={burstKey} count={18} color="#41d6ff" />}
                    </div>
                    <ActionLockOverlay active={running} label="Climbing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('limbo')} />
        </GameShell>
    )
}
