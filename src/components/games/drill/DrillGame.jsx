// Stake-style Drill (Wave 4 Batch 4A).
//
// Vertical mineshaft. Round starts at the surface (depth 0). Each tap
// drills through one of LAYERS configured rock types. Each layer has:
//   - A multiplier you'd lock in if you cashed out.
//   - A bust chance (collapse) that scales with depth.
//
// The deeper layers pay more but each tap is a separate fairRng draw,
// so risk compounds quickly. Cashout any time. Hitting a collapse on a
// layer ends the round at -bet.
//
// Distinct from Mines / Tower / Pump:
//   - Mines: grid pick, multi-cell.
//   - Tower: per-row pick, fixed difficulty.
//   - Pump: single counter, geometric ramp.
//   - Drill: layered ramp where each layer has a different bust chance,
//     so the EV-optimal stop is a function of depth, not just the
//     multiplier reached.

import { useCallback, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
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
    StageActionButton,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import EducationPanel from '../../EducationPanel'
import './drill.css'
import { useGameBgm } from '../../../audio/useBgm'

// 8-layer shaft. To keep the game honest, each layer's multiplier is locked to
// the RTP target divided by the cumulative survival probability of reaching
// (and surviving) that layer: mult_i = TARGET_RTP / Prod(1 - bustChance_k).
// That makes the cash-out EV exactly TARGET_RTP at every depth, so no layer is
// ever +EV. (Previously these multipliers were hand-baked and every stopping
// point paid >100% — drilling to Bedrock returned ~261%.)
const TARGET_RTP = 0.96
const DRILL_BUST_CHANCES = [0.06, 0.10, 0.14, 0.18, 0.22, 0.26, 0.32, 0.38]
const DRILL_NAMES = ['Topsoil', 'Clay', 'Sandstone', 'Granite', 'Iron Vein', 'Crystal Layer', 'Magma Pocket', 'Bedrock Core']
const DRILL_TELEMETRY_TICKS = ['SURFACE', '−12m', '−24m', '−36m', '−48m', 'CORE']
const LAYERS = (() => {
    let survival = 1
    return DRILL_BUST_CHANCES.map((bustChance, index) => {
        survival *= (1 - bustChance)
        return {
            name: DRILL_NAMES[index],
            multiplier: Math.round((TARGET_RTP / survival) * 100) / 100,
            bustChance,
        }
    })
})()

export default function DrillGame() {
    useGameBgm('drill', 'idle')
    const definition = findGameDefinition('drill') || { name: 'Drill', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('drill')
    const session = useGameSession('drill')
    const preloader = useOriginalsPreloader('drill')
    const prefersReducedMotion = useReducedMotion()

    const [phase, setPhase] = useState('idle') // idle | playing | busted | cashed
    const [depth, setDepth] = useState(0) // layers cleared (0..LAYERS.length)
    const [bustHit, setBustHit] = useState(null) // layer index where it busted
    const [stake, setStake] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const { schedule } = useCancellableTimeouts()

    const machine = useRoundMachine({})

    const inRound = phase === 'playing'
    const currentMult = depth === 0 ? 1 : LAYERS[depth - 1].multiplier
    const nextLayer = depth < LAYERS.length ? LAYERS[depth] : null

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (inRound) { resolve({ profit: 0 }); return }
        if (!placeBet(betAmount, 'Drill')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve({ profit: 0 })
            return
        }
        setLastBet(betAmount)
        setStake(betAmount)
        setDepth(0)
        setBustHit(null)
        setToast(null)
        playSound('click')
        sfx.play('click')
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { betAmount }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount }, at: 0 },
        ], { autoFinish: false })
        setPhase('playing')
        resolve({ profit: 0 })
    })

    const drillStep = () => {
        if (!inRound) return
        if (depth >= LAYERS.length) { cashOut(); return }
        const layer = LAYERS[depth]
        const { roll } = nextRoll('drill')
        if (roll < layer.bustChance) {
            // Collapse.
            sfx.play('lose')
            playSound('explode')
            setBustHit(depth)
            setPhase('busted')
            setToast({ kind: 'lose', amount: -stake, message: `Collapse at ${layer.name}` })
            session.record({
                id: crypto.randomUUID(),
                label: `Collapse ${layer.name}`,
                profit: -stake, betAmount: stake, multiplier: 0,
                meta: { layer: layer.name, depth: depth + 1 },
            })
            machine.finish({ kind: 'bust', profit: -stake, multiplier: 0, depth: depth + 1 })
            showToast('loss', 'Drill collapse', `-${formatCredits(stake)}`)
            schedule(() => setPhase('idle'), 1200)
            return
        }
        const nextDepth = depth + 1
        setDepth(nextDepth)
        sfx.play('reveal')
        if (nextDepth >= LAYERS.length) {
            // Auto cashout at the bottom.
            cashOut(nextDepth)
        }
    }

    const cashOut = useCallback((overrideDepth) => {
        if (!inRound) return
        const d = Number.isFinite(overrideDepth) ? overrideDepth : depth
        if (d === 0) return
        const m = LAYERS[d - 1].multiplier
        const totalReturn = round2(stake * m)
        const profit = round2(totalReturn - stake)
        addWinnings(totalReturn, 'Drill return')
        setToast({ kind: 'cashout', multiplier: m, amount: profit, message: 'Cashed out' })
        if (m >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: m })
            if (!prefersReducedMotion && typeof window !== 'undefined') {
                confetti({ particleCount: 84, spread: 68, startVelocity: 30, origin: { y: 0.56 }, colors: ['#3df3c3', '#ffd36a', '#fff4bd'] })
            }
        } else {
            playSound('win')
        }
        sfx.play('cashout')
        session.record({
            id: crypto.randomUUID(),
            label: `${m.toFixed(2)}× ${LAYERS[d - 1].name}`,
            profit, betAmount: stake, multiplier: m,
            meta: { depth: d, layer: LAYERS[d - 1].name },
        })
        machine.finish({ kind: 'cashed', profit, multiplier: m, depth: d })
        showToast('win', 'Drill cashed out', `+${formatCredits(profit)}`)
        setPhase('cashed')
        schedule(() => setPhase('idle'), 1200)
    }, [inRound, depth, stake, addWinnings, playSound, sfx, session, machine, showToast])

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)

    const expectedNext = useMemo(() => {
        if (!nextLayer) return 0
        const survival = 1 - nextLayer.bustChance
        return Number((survival * nextLayer.multiplier).toFixed(3))
    }, [nextLayer])

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ffd166"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={false}
                    actionLabel="Place Bet"
                    onPlay={performPlay}
                    disableAuto
                    lastBet={lastBet}
                    playPhase={inRound && depth > 0 ? 'in-round' : null}
                    playLabel={inRound && depth > 0 ? `Cashout ${currentMult.toFixed(2)}×` : 'Place Bet'}
                    onPlayPhaseAction={() => cashOut()}
                >
                    <div className="bp-bal-line">
                        <span>Current</span>
                        <strong>{currentMult.toFixed(2)}×</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Next layer</span>
                        <strong>{nextLayer ? `${nextLayer.multiplier.toFixed(2)}× · ${(nextLayer.bustChance * 100).toFixed(0)}%` : '—'}</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Next EV</span>
                        <strong>{expectedNext.toFixed(2)}×</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Bedrock</span>
                        <strong>{LAYERS[LAYERS.length - 1].multiplier.toFixed(0)}×</strong>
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
            <CoreStageFrame minHeight={620} maxWidth={760} loading={!preloader.ready} className="drill-stage-frame">
                <div className="drill-stage">
                    <div className="drill-stage-head">
                        <div>
                            <span className="drill-kicker">DEPTH MINING · PROTOCOL 07</span>
                            <strong>{inRound ? (nextLayer ? `Target · ${nextLayer.name}` : 'Core reached') : phase === 'busted' ? 'Shaft collapse' : phase === 'cashed' ? 'Claim secured' : 'Shaft ready'}</strong>
                        </div>
                        <span className={`drill-status-badge ${phase}`}>{inRound ? 'DRILLING' : phase === 'idle' ? 'STANDBY' : phase.toUpperCase()}</span>
                    </div>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className={`drill-telemetry-frame ${inRound ? 'is-live' : ''}`}>
                        <span className="drill-telemetry-label">SHAFT TELEMETRY</span>
                        <div className="drill-telemetry-ruler" aria-hidden="true">
                            {DRILL_TELEMETRY_TICKS.map((tick, idx) => <span key={tick} className={idx <= Math.round((depth / LAYERS.length) * (DRILL_TELEMETRY_TICKS.length - 1)) ? 'active' : ''}>{tick}</span>)}
                        </div>
                        <span className="drill-telemetry-readout">{String(depth * 6).padStart(2, '0')}m / {String(LAYERS.length * 6).padStart(2, '0')}m</span>
                    </div>
                    <motion.div
                        className={`drill-visual ${inRound ? 'is-drilling' : ''} ${phase === 'cashed' ? 'is-extracted' : ''} ${phase === 'busted' ? 'is-collapsed' : ''}`}
                        style={{ '--drill-depth': `${Math.round((depth / LAYERS.length) * 100)}%`, '--drill-shift': `${-Math.round((depth / LAYERS.length) * 65)}px`, '--drill-heat': 0.2 + (depth / LAYERS.length) * 0.8 }}
                        animate={!prefersReducedMotion ? { scale: phase === 'busted' ? [1, 1.018, 0.996, 1] : phase === 'cashed' ? [1, 1.025, 1] : 1 } : { scale: 1 }}
                        transition={{ duration: phase === 'busted' ? 0.42 : 0.58, ease: 'easeOut' }}
                        role="img"
                        aria-label={`Tungsten drill at ${depth} of ${LAYERS.length} layers`}
                    >
                        <div className="drill-bedrock" aria-hidden="true">
                            <span className="bedrock-stratum stratum-obsidian" />
                            <span className="bedrock-stratum stratum-basalt" />
                            <span className="bedrock-stratum stratum-lava" />
                            <span className="bedrock-stratum stratum-iron" />
                            <span className="bedrock-stratum stratum-core" />
                        </div>
                        <div className="drill-heat-haze" aria-hidden="true" />
                        <div className="drill-spark-field" aria-hidden="true">
                            {Array.from({ length: 12 }, (_, index) => <i key={index} style={{ '--spark-index': index, '--spark-x': `${(index - 5.5) * 6}%`, '--spark-bottom': `${13 + (index % 4) * 4}%`, '--spark-height': `${7 + (index % 3) * 4}px`, '--spark-angle': `${(index - 5.5) * 13}deg`, '--spark-drift': `${(index - 5.5) * 3}px`, '--spark-delay': `${index * -0.09}s` }} />)}
                        </div>
                        <div className="drill-bore-light" aria-hidden="true" />
                        <img className="drill-bit-art" src="/assets/games/drill/drill-bit.webp" alt="" />
                        <div className="drill-bit-pin" aria-hidden="true" />
                        {(phase === 'busted' || phase === 'cashed') && (
                            <div className={`drill-burst ${phase === 'busted' ? 'overload' : 'extraction'}`} aria-hidden="true">
                                {Array.from({ length: 10 }, (_, index) => <i key={index} style={{ '--burst-index': index, '--burst-angle': `${index * 36}deg`, '--burst-delay': `${index * 0.018}s` }} />)}
                                <strong>{phase === 'busted' ? 'OVERLOAD' : 'EXTRACTED'}</strong>
                            </div>
                        )}
                        <span className="drill-visual-depth" aria-hidden="true">{depth * 6}m</span>
                    </motion.div>
                    <svg className="drill-depth-gauge" viewBox="0 0 132 76" role="img" aria-label={`Depth meter ${depth} of ${LAYERS.length}`}>
                        <defs><linearGradient id="drill-gauge-gradient" x1="0" x2="1"><stop stopColor="#3df3c3" /><stop offset="1" stopColor="#ffd36a" /></linearGradient></defs>
                        <path className="drill-gauge-track" d="M14 62 A52 52 0 0 1 118 62" fill="none" />
                        <path className="drill-gauge-fill" d="M14 62 A52 52 0 0 1 118 62" fill="none" pathLength="100" strokeDasharray={`${Math.round((depth / LAYERS.length) * 100)} 100`} />
                        <path d="M14 62h8M31 28l5 7M66 12v9M101 28l-5 7M118 62h-8" stroke="#d5fff5" strokeOpacity=".55" strokeWidth="2" />
                        <path className="drill-gauge-needle" d="M66 62 66 22" style={{ transform: `rotate(${-90 + (depth / LAYERS.length) * 180}deg)` }} />
                        <circle cx="66" cy="62" r="5" fill="#ffd36a" />
                        <text x="66" y="53" textAnchor="middle">DEPTH {depth}/{LAYERS.length}</text>
                    </svg>
                    <div className="drill-shaft" data-mobile-critical-surface>
                        {LAYERS.map((layer, idx) => {
                            const cleared = idx < depth
                            const current = inRound && idx === depth
                            const bust = bustHit === idx
                            const cls = [
                                cleared ? 'cleared' : '',
                                current ? 'current' : '',
                                bust ? 'bust' : '',
                            ].join(' ')
                            return (
                                <div key={idx} className={`drill-layer ${cls}`}>
                                    <span>{layer.name}</span>
                                    <span className="mult">{layer.multiplier.toFixed(2)}×</span>
                                </div>
                            )
                        })}
                    </div>
                    <div className="drill-actions">
                        <StageActionButton disabled={!inRound} onClick={drillStep}>
                            {inRound && nextLayer ? `Drill (${(nextLayer.bustChance * 100).toFixed(0)}%)` : 'Drill'}
                        </StageActionButton>
                        <StageActionButton variant="secondary" disabled={!inRound || depth === 0} onClick={() => cashOut()}>
                            Cash Out {depth > 0 ? `${currentMult.toFixed(2)}×` : ''}
                        </StageActionButton>
                    </div>
                    <div>
                        <MultiplierBadge label="Current" value={currentMult} state={inRound ? 'active' : phase === 'cashed' ? 'win' : phase === 'busted' ? 'bust' : 'idle'} size="md" />
                        {nextLayer && inRound && (
                            <span style={{ marginLeft: 10 }}>
                                <MultiplierBadge label="Next" value={nextLayer.multiplier} size="sm" />
                            </span>
                        )}
                    </div>
                    <ActionLockOverlay active={phase === 'busted'} label="Collapse" />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('drill')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={(LAYERS[0] ? 1 - LAYERS[0].bustChance : 0.94)} payoutMultiplier={currentMult || 1} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
