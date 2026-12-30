import { useCallback, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { nextRoll } from '../../../utils/fairRng'
import { funBoostedRtp } from '../../../utils/funMode'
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
import { Particles } from '../../fx'
import EducationPanel from '../../EducationPanel'
import './wheel.css'
import { rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

// Wave 2 retrofit. Spin animation timing stays at 2.2s; events emit at
// the matching wallclock so sfx + toast stay in sync with the visible
// wheel landing.

const SPIN_DURATION_MS = 2200
const TICK_COUNT = 8

const WHEEL_RTP = 0.96

const WHEEL_COLORS = ['#d63b4c', '#0f8b79', '#d8962d', '#3159a8', '#8d3f96', '#147a9a']

function wheelColor(segment, index) {
    if (segment <= 0) return '#1a2634'
    return WHEEL_COLORS[index % WHEEL_COLORS.length]
}

function wheelGradientFor(segments) {
    const step = 360 / segments.length
    const stops = []
    segments.forEach((segment, index) => {
        const start = index * step
        const end = (index + 1) * step
        const color = wheelColor(segment, index)
        stops.push(`${color} ${start + 1.1}deg ${end - 1.1}deg`)
        stops.push(`#0b1420 ${end - 1.1}deg ${end}deg`)
    })
    return `conic-gradient(from -90deg, ${stops.join(', ')})`
}

// Relative segment shapes (the "feel" of each risk preset). These are
// normalized at runtime so the mean payout equals WHEEL_RTP — i.e. the wheel
// always carries a real house edge regardless of the shape. Previously these
// raw arrays averaged 1.08–3.50 (108%–350% RTP, player-favourable).
const wheelShapes = {
    low: [0, 1.2, 1.2, 1.5, 0, 2, 1.2, 1.5, 0, 2, 1.2, 3],
    medium: [0, 0, 1.5, 0, 2, 0, 3, 0, 1.5, 0, 5, 0],
    high: [0, 0, 0, 2, 0, 0, 5, 0, 0, 10, 0, 25],
}

// Scale a shape so its mean equals the target RTP (or a Fun-Mode-boosted RTP).
function normalizeWheel(shape, targetRtp) {
    const mean = shape.reduce((sum, v) => sum + v, 0) / shape.length
    if (mean <= 0) return shape.map(() => 0)
    const scale = targetRtp / mean
    return shape.map(v => (v > 0 ? round2(v * scale) : 0))
}

export default function WheelGame() {
    const { schedule } = useCancellableTimeouts()
    useGameBgm('wheel', 'idle')
    const definition = findGameDefinition('wheel')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('wheel')
    const session = useGameSession('wheel')
    const preloader = useOriginalsPreloader('wheel')

    const [risk, setRisk] = useState('medium')
    const [rotation, setRotation] = useState(0)
    const [last, setLast] = useState(null)
    const [lastWon, setLastWon] = useState(null)
    const [winningSegment, setWinningSegment] = useState(null)
    const [spinning, setSpinning] = useState(false)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [simFeed, setSimFeed] = useState(() => makeInitialSimBetRows('wheel', { count: 9, cap: 10 }))
    const simSeqRef = useRef(0)
    const effectiveRtp = funBoostedRtp(WHEEL_RTP)
    const segments = normalizeWheel(wheelShapes[risk], effectiveRtp)
    const wheelGradient = wheelGradientFor(segments)
    const multiplierTiers = [...new Set(segments.map(segment => segment.toFixed(2)))].sort((a, b) => Number(a) - Number(b))

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setSpinning(true)
                break
            case ROUND_EVENTS.ANIMATION_CHECKPOINT:
                sfx.play('tick')
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, multiplier, profit, segmentLabel, segmentIndex } = ev.payload || {}
                setLast(multiplier)
                setLastWon(!!won)
                setWinningSegment(Number.isInteger(segmentIndex) ? segmentIndex : null)
                setBurstKey(k => k + 1)
                setToast({
                    kind: won ? (multiplier >= 5 ? 'win' : 'win') : 'lose',
                    multiplier,
                    amount: profit,
                    message: segmentLabel || (won ? 'Wheel hit' : 'Wheel miss'),
                })
                if (won) sfx.play('win'); else sfx.play('lose')
                break
            }
            case ROUND_EVENTS.INPUT_UNLOCK:
                setSpinning(false)
                break
            default:
                break
        }
    }, [sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (spinning) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Wheel')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastBet(betAmount)
        setLastWon(null)
        setWinningSegment(null)
        setToast(null)
        playSound('tick')
        sfx.play('click')

        const { roll: r } = nextRoll('wheel')
        const idx = Math.floor(r * segments.length)
        const multiplier = segments[idx]
        const returnAmount = round2(betAmount * multiplier)
        const profit = round2(returnAmount - betAmount)
        const won = multiplier > 1
        const segmentLabel = `Segment ${idx + 1} · ${multiplier.toFixed(2)}×`
        const segAngle = 360 / segments.length
        const target = 6 * 360 + (360 - idx * segAngle - segAngle / 2)
        setRotation(prev => prev + (target - (prev % 360)))

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { risk, segments }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, risk }, 0)
            for (let i = 1; i <= TICK_COUNT; i += 1) {
                const t = i / (TICK_COUNT + 1)
                api.push(ROUND_EVENTS.ANIMATION_CHECKPOINT, { tick: i }, Math.round(SPIN_DURATION_MS * t))
            }
            api.push(ROUND_EVENTS.RNG_REVEAL, { idx, multiplier }, SPIN_DURATION_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won,
                profit,
                multiplier,
                segmentIndex: idx,
                segmentLabel,
                risk,
            }, SPIN_DURATION_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, SPIN_DURATION_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, SPIN_DURATION_MS + 240)
        })
        machine.start(events, { autoFinish: false })

        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Wheel return')
            if (won && multiplier >= 5) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier })
            } else {
                playSound(won ? 'win' : 'loss')
            }
            session.record({ id: crypto.randomUUID(), label: `${multiplier}×`, profit, betAmount, multiplier, meta: { risk } })
            showToast(profit >= 0 ? 'win' : 'loss', `Wheel ${multiplier}×`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            simSeqRef.current += 1
            setSimFeed(prev => prependSimBetRow(prev, makeSimBetRow('wheel', {
                seed: `wheel:${simSeqRef.current}:${risk}:${idx}:${multiplier}`,
            }), 10))
            resolve({ profit })
        }, SPIN_DURATION_MS + 260)
    })

    const hitChance = segments.filter(item => item > 0).length / segments.length
    const avgMultiplier = segments.reduce((sum, item) => sum + item, 0) / segments.length
    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ffcf5a"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            primaryStage
            secondary={
                <>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <SimBetStrip rows={simFeed} title="Sim wheel" />
                    <EducationPanel definition={definition} effectiveRtp={effectiveRtp} betAmount={5} winProbability={hitChance} payoutMultiplier={avgMultiplier} balance={balance} recentProfit={recentProfit} />
                </>
            }
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={spinning}
                    actionLabel="Spin Wheel"
                    mobilePlayLabel="Spin"
                    onPlay={performPlay}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label">Risk</label>
                        <div className="bp-row">
                            {Object.keys(wheelShapes).map(r => (
                                <button key={r} className={`bp-bet-btn ${risk === r ? 'active' : ''}`} onClick={() => !spinning && setRisk(r)}>{r}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line">
                        <span>Average return</span>
                        <strong>{avgMultiplier.toFixed(2)}×</strong>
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
            <CoreStageFrame maxWidth={920} loading={!preloader.ready} className="wheel-stage-frame gs-primary-stage">
                <div className={`wheel-stage ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}>
                    {/* Keep the first grid track for the ticker's original
                        breathing room, while anchoring the actual pointer to
                        the disc row so its tip tracks the rim at every size. */}
                    <div className="wheel-pointer-grid-spacer" aria-hidden="true" />
                    <div className="wheel-disc-row">
                        <div className="wheel-pointer" />
                        <div data-mobile-critical-surface className={`wheel-disc ${spinning ? 'spinning' : ''}`} style={{ transform: `rotate(${rotation}deg)`, background: wheelGradient }}>
                            {segments.map((segment, i) => (
                                <span key={`${segment}-${i}`} className={`wheel-segment-label ${segment > 0 ? 'paying' : 'blank'} ${winningSegment === i && lastWon ? 'winner' : ''}`} style={{ '--segment-angle': `${i * (360 / segments.length)}deg`, '--segment-counter-angle': `${-(i * (360 / segments.length) + rotation)}deg` }}>
                                    <strong>{segment.toFixed(2)}×</strong>
                                </span>
                            ))}
                            <svg className="wheel-rim-hardware" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                                <defs>
                                    <linearGradient id="wheel-rim-metal" x1="0" y1="0" x2="1" y2="1">
                                        <stop offset="0" stopColor="#fff3ad" />
                                        <stop offset="0.22" stopColor="#d7a943" />
                                        <stop offset="0.5" stopColor="#6f4a09" />
                                        <stop offset="0.78" stopColor="#efc968" />
                                        <stop offset="1" stopColor="#8b5d0c" />
                                    </linearGradient>
                                </defs>
                                <circle cx="50" cy="50" r="46.5" fill="none" stroke="url(#wheel-rim-metal)" strokeWidth="2.3" />
                                <circle cx="50" cy="50" r="43.8" fill="none" stroke="rgba(255,255,255,.34)" strokeWidth="0.7" strokeDasharray="0.8 3.9" />
                                {Array.from({ length: 24 }, (_, i) => {
                                    const angle = (i * 15 - 90) * Math.PI / 180
                                    const x = 50 + Math.cos(angle) * 45.2
                                    const y = 50 + Math.sin(angle) * 45.2
                                    return <circle key={i} className="wheel-led" style={{ '--led-delay': `${i * -0.06}s` }} cx={x} cy={y} r="1.45" fill="url(#wheel-rim-metal)" stroke="#3d2808" strokeWidth="0.45" />
                                })}
                            </svg>
                            <div className={`wheel-hub ${lastWon === true ? 'is-win' : ''}`} style={{ '--wheel-hub-counter': `${-rotation}deg` }} aria-live="polite">
                                <span className="wheel-hub-label">{last === null ? 'READY' : 'SETTLED'}</span>
                                <strong>{last === null ? '—' : `${last.toFixed(2)}×`}</strong>
                            </div>
                        </div>
                    </div>
                    <div className="wheel-legend" aria-label={`${risk} risk multiplier tiers`}>
                        {multiplierTiers.map((tier, index) => {
                            const isLanded = last !== null && Number(tier) === last
                            return (
                                <span key={tier} className={`wheel-legend-tier tier-${index % 6} ${isLanded ? 'is-landed' : ''}`}>
                                    <i aria-hidden="true" />
                                    <strong>{tier}×</strong>
                                </span>
                            )
                        })}
                    </div>
                    <div className="wheel-last">
                        <MultiplierBadge label="Last" value={last === null ? 0 : last} state={lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle'} size="sm" />
                    </div>
                    {lastWon && burstKey > 0 && <Particles key={burstKey} count={20} color="#ffcf5a" />}
                    <ActionLockOverlay active={spinning} label="Spinning..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('wheel')} />
        </GameShell>
    )
}
