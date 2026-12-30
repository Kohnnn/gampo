// Stake-style Darts (Wave 3, plausible mechanic).
//
// Player picks a sector (or Bullseye). Dart lands with a weighted-bias
// distribution: 60% chance to hit the chosen sector, 25% chance to hit a
// neighbor, 15% chance to miss elsewhere. Bullseye is a separate pick
// with lower hit chance and bigger payout.

import { useCallback, useMemo, useState } from 'react'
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
    buildEvents,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import EducationPanel from '../../EducationPanel'
import './darts.css'
import { rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

const THROW_MS = 720
const SECTOR_COUNT = 12
const SECTOR_PAYOUT = 1.6
const NEIGHBOR_PAYOUT = 0
const BULLSEYE_PAYOUT = 12
const BULL_HIT_CHANCE = 0.078
// Engine bias distribution for a sector pick: the dart lands on the chosen
// sector SECTOR_HIT_CHANCE of the time (the only paying outcome), a neighbor
// NEIGHBOR_HIT_CHANCE of the time, otherwise it misses elsewhere. These are the
// authoritative win odds used both by sampleHit and the Probability Lab.
const SECTOR_HIT_CHANCE = 0.6
const NEIGHBOR_HIT_CHANCE = 0.25
const BOARD_CENTER = 180
const BOARD_RADIUS = 164
const DARTBOARD_SECTORS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19]

function polarPoint(radius, angle) {
    const radians = (angle - 90) * Math.PI / 180
    return {
        x: BOARD_CENTER + radius * Math.cos(radians),
        y: BOARD_CENTER + radius * Math.sin(radians),
    }
}

function wedgePath(innerRadius, outerRadius, startAngle, endAngle) {
    const outerStart = polarPoint(outerRadius, startAngle)
    const outerEnd = polarPoint(outerRadius, endAngle)
    const innerEnd = polarPoint(innerRadius, endAngle)
    const innerStart = polarPoint(innerRadius, startAngle)
    const largeArc = endAngle - startAngle > 180 ? 1 : 0
    return [
        `M ${outerStart.x.toFixed(3)} ${outerStart.y.toFixed(3)}`,
        `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${outerEnd.x.toFixed(3)} ${outerEnd.y.toFixed(3)}`,
        `L ${innerEnd.x.toFixed(3)} ${innerEnd.y.toFixed(3)}`,
        `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x.toFixed(3)} ${innerStart.y.toFixed(3)}`,
        'Z',
    ].join(' ')
}

function landingPoint(outcome) {
    const sectorIdx = outcome?.kind === 'bull' ? 0 : (outcome?.hitSector ?? 0)
    const angle = (sectorIdx / SECTOR_COUNT) * 360
    const radius = outcome?.kind === 'bull' ? 0 : 93
    const point = polarPoint(radius, angle)
    return { x: point.x - BOARD_CENTER, y: point.y - BOARD_CENTER }
}

function DartBoard({ target, hit, pointer, difficulty, impactKey }) {
    const selectedSector = target === 'bull' ? null : Number(target)
    const hitSector = hit?.kind === 'bull' ? null : hit?.hitSector
    const impact = hit ? landingPoint(hit) : null
    const ringGeometry = difficulty === 'precision'
        ? { trebleInner: 102, trebleOuter: 114, doubleInner: 145, doubleOuter: 158 }
        : difficulty === 'challenge'
            ? { trebleInner: 90, trebleOuter: 105, doubleInner: 138, doubleOuter: 151 }
            : { trebleInner: 96, trebleOuter: 108, doubleInner: 141, doubleOuter: 153 }

    return (
        <div className={`darts-board-shell ${hit ? 'has-impact' : ''}`} data-difficulty={difficulty}>
            <svg
                className="darts-board-svg"
                viewBox="0 0 360 360"
                role="img"
                aria-label="Precision dartboard with numbered sectors, double and treble rings"
            >
                <defs>
                    <radialGradient id="darts-board-face" cx="50%" cy="42%">
                        <stop offset="0%" stopColor="#314247" />
                        <stop offset="72%" stopColor="#17262a" />
                        <stop offset="100%" stopColor="#0b1216" />
                    </radialGradient>
                    <linearGradient id="darts-metal-wire" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#f4f8f2" />
                        <stop offset="34%" stopColor="#87959a" />
                        <stop offset="72%" stopColor="#26343a" />
                        <stop offset="100%" stopColor="#dbe7e3" />
                    </linearGradient>
                    <filter id="darts-neon-glow" x="-80%" y="-80%" width="260%" height="260%">
                        <feGaussianBlur stdDeviation="4" result="blur" />
                        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                    </filter>
                </defs>
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r="174" className="darts-board-rim-shadow" />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r="170" className="darts-board-rim" />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r={BOARD_RADIUS} fill="url(#darts-board-face)" className="darts-board-face" />

                {DARTBOARD_SECTORS.map((number, index) => {
                    const startAngle = index * 30 + 1.3
                    const endAngle = (index + 1) * 30 - 1.3
                    const isTarget = selectedSector === index
                    const isHit = hitSector === index
                    const tone = index % 2 === 0 ? 'dark' : 'light'
                    return (
                        <g key={number} className={`darts-sector ${tone} ${isTarget ? 'is-target' : ''} ${isHit ? 'is-hit' : ''}`}>
                            <title>{`Sector ${number}${isTarget ? ' · selected' : ''}${isHit ? ' · landed' : ''}`}</title>
                            <path d={wedgePath(40, BOARD_RADIUS - 2, startAngle, endAngle)} className="darts-sector-face" />
                            <path d={wedgePath(ringGeometry.doubleInner, ringGeometry.doubleOuter, startAngle, endAngle)} className="darts-double-ring" />
                            <path d={wedgePath(ringGeometry.trebleInner, ringGeometry.trebleOuter, startAngle, endAngle)} className="darts-treble-ring" />
                            <text {...polarPoint(150, index * 30 + 15)} className="darts-sector-number">{number}</text>
                        </g>
                    )
                })}

                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r="40" className="darts-outer-bull" />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r="20" className={`darts-inner-bull ${target === 'bull' ? 'is-target' : ''} ${hit?.kind === 'bull' ? 'is-hit' : ''}`} />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r="5" className="darts-bull-core" />

                {Array.from({ length: SECTOR_COUNT }, (_, index) => {
                    const point = polarPoint(BOARD_RADIUS, index * 30)
                    return <line key={`wire-${index}`} x1={BOARD_CENTER} y1={BOARD_CENTER} x2={point.x} y2={point.y} className="darts-wire" />
                })}
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r={ringGeometry.doubleInner} className="darts-ring-wire" />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r={ringGeometry.doubleOuter} className="darts-ring-wire" />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r={ringGeometry.trebleInner} className="darts-ring-wire" />
                <circle cx={BOARD_CENTER} cy={BOARD_CENTER} r={ringGeometry.trebleOuter} className="darts-ring-wire" />

                <g className="darts-ring-labels" aria-hidden="true">
                    <text x="180" y="34">DOUBLE</text>
                    <text x="180" y="74">TREBLE</text>
                    <text x="180" y="177">OUTER BULL</text>
                </g>

                {impact && (
                    <g key={impactKey} className="darts-impact" transform={`translate(${BOARD_CENTER + impact.x} ${BOARD_CENTER + impact.y})`} aria-hidden="true">
                        <circle r="8" className="darts-impact-core" />
                        <circle r="18" className="darts-impact-ripple" />
                        <path d="M 0 -11 L 0 -29 M 11 0 L 29 0 M 0 11 L 0 29 M -11 0 L -29 0" className="darts-impact-burst" />
                    </g>
                )}

                <g className="darts-dart-pointer" style={{ transform: `translate(${BOARD_CENTER + pointer.x}px, ${BOARD_CENTER + pointer.y}px)` }} aria-hidden="true">
                    <path d="M -5 7 L 0 -24 L 5 7 Z" className="darts-dart-shaft" />
                    <path d="M 0 -24 L -4 -34 L 4 -34 Z" className="darts-dart-flight" />
                    <circle r="5" className="darts-dart-tip" />
                </g>
            </svg>
            <div className="darts-board-readout" aria-live="polite">
                <span>{hit ? (hit.kind === 'bull' ? 'BULLSEYE' : hit.kind === 'sector' ? `SECTOR ${DARTBOARD_SECTORS[hit.hitSector]}` : hit.kind === 'neighbor' ? 'NEIGHBOR' : 'MISS') : 'READY'}</span>
                <strong>{hit?.kind === 'bull' ? '12×' : hit?.kind === 'sector' ? '1.60×' : '—'}</strong>
            </div>
            <div className="darts-zone-legend" aria-label="Dartboard practice zones">
                <span><i className="zone-miss" />MISS</span>
                <span><i className="zone-bronze" />BRONZE <b>1.60×</b></span>
                <span><i className="zone-silver" />SILVER</span>
                <span><i className="zone-emerald" />EMERALD</span>
                <span><i className="zone-gold" />GOLD BULL <b>12×</b></span>
            </div>
        </div>
    )
}

function sampleHit({ sector }) {
    const r = nextRoll('darts').roll
    if (sector === 'bull') {
        if (r < BULL_HIT_CHANCE) return { kind: 'bull' }
        return { kind: 'miss', hitSector: Math.floor(nextRoll('darts').roll * SECTOR_COUNT) }
    }
    if (r < SECTOR_HIT_CHANCE) return { kind: 'sector', hitSector: sector }
    if (r < SECTOR_HIT_CHANCE + NEIGHBOR_HIT_CHANCE) {
        const dir = nextRoll('darts').roll < 0.5 ? -1 : 1
        const neighbor = ((sector + dir) + SECTOR_COUNT) % SECTOR_COUNT
        return { kind: 'neighbor', hitSector: neighbor }
    }
    let hit = sector
    while (hit === sector) hit = Math.floor(nextRoll('darts').roll * SECTOR_COUNT)
    return { kind: 'miss', hitSector: hit }
}

export default function DartsGame() {
    useGameBgm('darts', 'idle')
    const definition = findGameDefinition('darts') || { name: 'Darts', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('darts')
    const session = useGameSession('darts')
    const preloader = useOriginalsPreloader('darts')

    const [target, setTarget] = useState('bull') // 'bull' | sector index 0..11
    const [difficulty, setDifficulty] = useState('standard')
    const [running, setRunning] = useState(false)
    const [hit, setHit] = useState(null) // { kind, hitSector } | null
    const [impactKey, setImpactKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [pointer, setPointer] = useState({ x: 0, y: 0 })
    const { schedule } = useCancellableTimeouts()

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.INPUT_LOCK:
                setRunning(true)
                break
            case ROUND_EVENTS.STAGE_SELECT:
                if (ev.payload?.kind === 'aim') sfx.play('reveal')
                break
            case ROUND_EVENTS.RNG_REVEAL:
                if (ev.payload?.outcome) {
                    setHit(ev.payload.outcome)
                    setImpactKey(key => key + 1)
                }
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, multiplier, profit, label } = ev.payload || {}
                setToast({
                    kind: won ? 'win' : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: label,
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
        if (running) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Darts')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        setLastBet(betAmount)
        setHit(null)
        setToast(null)
        playSound('tick')
        sfx.play('click')

        const outcome = sampleHit({ sector: target === 'bull' ? 'bull' : Number(target) })
        let multiplier = 0
        let label = 'Miss'
        if (outcome.kind === 'bull') { multiplier = BULLSEYE_PAYOUT; label = 'Bullseye' }
        else if (outcome.kind === 'sector') { multiplier = SECTOR_PAYOUT; label = `Sector ${DARTBOARD_SECTORS[outcome.hitSector]}` }
        else if (outcome.kind === 'neighbor') { multiplier = NEIGHBOR_PAYOUT; label = 'Neighbor' }
        const won = multiplier > 0
        // SECTOR_PAYOUT is 1.6, which is inexact in binary: a stake of 1 books
        // a raw profit of 0.6000000000000001, and 140 of the first 200 whole
        // stakes drift the same way. Round once here so the credited return,
        // the recorded profit, and the toast all agree.
        const returnAmount = won ? round2(betAmount * multiplier) : 0
        const profit = round2(returnAmount - betAmount)

        // Pointer position: place dart inside the chosen sector ring.
        const { x, y } = landingPoint(outcome)

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { target }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, target }, 0)
            api.push(ROUND_EVENTS.STAGE_SELECT, { kind: 'aim' }, 60)
            api.push(ROUND_EVENTS.RNG_REVEAL, { outcome }, THROW_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won, profit, multiplier, label, target, outcome,
            }, THROW_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, THROW_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, THROW_MS + 220)
        })
        machine.start(events, { autoFinish: false })

        // Schedule pointer visual at the same wallclock as the reveal so
        // the dart "lands" with the events.
        schedule(() => setPointer({ x, y }), THROW_MS - 80)

        // Settlement has to land with ROUND_RESULT. Crediting and toasting
        // synchronously here spoiled the outcome a full animation ahead: the
        // balance jumped and the toast named the sector while the dart was
        // still in flight.
        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Darts return')
            if (won && multiplier >= 12) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier })
            } else {
                playSound(won ? 'win' : 'loss')
            }
            session.record({
                id: crypto.randomUUID(),
                label,
                profit, betAmount, multiplier: won ? multiplier : 0,
                meta: { target, outcome },
            })
            showToast(won ? 'win' : 'loss', label, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
        }, THROW_MS)

        schedule(() => resolve({ profit }), THROW_MS + 240)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const sectorOptions = useMemo(() => DARTBOARD_SECTORS.map((number, index) => ({ value: String(index), label: String(number) })), [])

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ff7a7c"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Throw Dart"
                    onPlay={performPlay}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label">Target</label>
                        <div className="bp-row">
                            <button className={`bp-bet-btn ${target === 'bull' ? 'active' : ''}`} disabled={running} onClick={() => setTarget('bull')}>Bullseye 12×</button>
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label">Sector</label>
                        <div className="darts-sector-row">
                            {sectorOptions.map(s => (
                                <button
                                    key={s.value}
                                    className={`darts-sector-chip ${target === s.value ? 'active' : ''}`}
                                    disabled={running}
                                    onClick={() => setTarget(s.value)}
                                >{s.label}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label">Board profile</label>
                        <div className="darts-profile-row" role="group" aria-label="Board profile">
                            {['standard', 'precision', 'challenge'].map(profile => (
                                <button
                                    key={profile}
                                    type="button"
                                    className={`darts-profile-chip ${difficulty === profile ? 'active' : ''}`}
                                    disabled={running}
                                    onClick={() => setDifficulty(profile)}
                                >{profile}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line"><span>Sector pay</span><strong>{SECTOR_PAYOUT.toFixed(2)}×</strong></div>
                    <div className="bp-bal-line"><span>Bullseye pay</span><strong>{BULLSEYE_PAYOUT.toFixed(2)}×</strong></div>
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={520} maxWidth={840} loading={!preloader.ready} className="darts-stage-frame">
                <div className="darts-stage">
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="darts-board" data-mobile-critical-surface>
                        <DartBoard target={target} hit={hit} pointer={pointer} difficulty={difficulty} impactKey={impactKey} />
                    </div>
                    <div>
                        <MultiplierBadge label={target === 'bull' ? 'Bullseye' : `Sector ${DARTBOARD_SECTORS[Number(target)]}`} value={target === 'bull' ? BULLSEYE_PAYOUT : SECTOR_PAYOUT} state={running ? 'active' : 'idle'} size="sm" />
                    </div>
                    <ActionLockOverlay active={running} label="Throwing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('darts')} />
            {/* Win odds derived from the engine's sampleHit thresholds for the
                currently-selected target. Only the chosen sector (or the bull)
                pays — neighbor lands at NEIGHBOR_PAYOUT=0 — so the paying chance
                is exactly SECTOR_HIT_CHANCE (0.6 → 1.6× = 0.96 RTP) or
                BULL_HIT_CHANCE (0.078 → 12× = 0.936 RTP). */}
            <EducationPanel
                definition={definition}
                betAmount={5}
                winProbability={target === 'bull' ? BULL_HIT_CHANCE : SECTOR_HIT_CHANCE}
                payoutMultiplier={target === 'bull' ? BULLSEYE_PAYOUT : SECTOR_PAYOUT}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}
