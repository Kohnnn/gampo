// Stake-style Moles (Wave 3, distinct from Mines).
//
// 3x3 grid. Player picks N holes (selection phase). Submit reveals all
// 9 holes simultaneously; payout scales with how many of the player's
// picks contained moles, weighted by the configured mole count and
// pick count.
//
// Distinct from Mines: Mines is sequential reveal with cashout, this
// is a single-batch reveal where the math is hypergeometric.

import { useMemo, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { funBoostFactor } from '../../../utils/funMode'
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
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import EducationPanel from '../../EducationPanel'
import './moles.css'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'

const GRID = 9
const REVEAL_MS = 580
const MOLES_RTP = 0.96

// Raw payout shape (relative). The lift/sweep terms make this NOT
// probability-locked, so realized RTP drifted to 96%–144% depending on config.
// We calibrate a per-config scalar by simulation so realized RTP == MOLES_RTP.
function rawPayoutFor(hits, picks, moles) {
    if (picks <= 0 || hits <= 0) return 0
    const expected = (picks * moles) / GRID
    const lift = hits / Math.max(0.01, expected)
    const sweepBonus = hits === picks ? 1.5 : 1
    const baseCount = picks
    return lift * sweepBonus * (1 + (hits - 1) * 0.3 / Math.max(1, baseCount))
}

// Memoized calibration: mean raw return for a (picks, moles) config under fair
// hypergeometric placement, so scale = RTP / meanRawReturn.
const moleScaleCache = new Map()
function moleScale(picks, moles) {
    const key = `${picks}:${moles}`
    if (moleScaleCache.has(key)) return moleScaleCache.get(key)
    let seed = 0x1234567 ^ (picks * 131 + moles * 17)
    const rng = () => {
        seed = (Math.imul(seed ^ (seed >>> 15), seed | 1) >>> 0)
        seed ^= seed + Math.imul(seed ^ (seed >>> 7), seed | 61)
        return ((seed ^ (seed >>> 14)) >>> 0) / 4294967296
    }
    const N = 120000
    let sum = 0
    for (let n = 0; n < N; n += 1) {
        // place `moles` on GRID, pick `picks` distinct cells, count hits
        const moleSet = new Set()
        while (moleSet.size < moles) moleSet.add(Math.floor(rng() * GRID))
        const cells = Array.from({ length: GRID }, (_, i) => i)
        let hits = 0
        for (let p = 0; p < picks; p += 1) {
            const idx = Math.floor(rng() * cells.length)
            const cell = cells.splice(idx, 1)[0]
            if (moleSet.has(cell)) hits += 1
        }
        sum += rawPayoutFor(hits, picks, moles)
    }
    const mean = sum / N
    const scale = mean > 0 ? MOLES_RTP / mean : 1
    moleScaleCache.set(key, scale)
    return scale
}

function payoutFor(hits, picks, moles, funBoost = 1) {
    if (picks <= 0 || hits <= 0) return 0
    return Number((rawPayoutFor(hits, picks, moles) * moleScale(picks, moles) * funBoost).toFixed(3))
}

function placeMoles(count) {
    const cells = Array.from({ length: GRID }, (_, i) => i)
    const out = new Set()
    while (out.size < count) {
        const { roll } = nextRoll('moles')
        const idx = Math.floor(roll * cells.length)
        const v = cells.splice(idx, 1)[0]
        if (v != null) out.add(v)
    }
    return out
}



export default function MolesGame() {
    useGameBgm('moles', 'idle')
    const definition = findGameDefinition('moles') || { name: 'Moles', category: 'Arcade originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('moles')
    const session = useGameSession('moles')
    const preloader = useOriginalsPreloader('moles')

    const [moleCount, setMoleCount] = useState(3)
    const [picks, setPicks] = useState([])
    const [moles, setMoles] = useState(null)
    const [revealed, setRevealed] = useState(false)
    const [running, setRunning] = useState(false)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const inFlightRef = useRef(false)
    const settleTimerRef = useRef(null)
    const resetTimerRef = useRef(null)
    const { schedule, cancel } = useCancellableTimeouts()
    const funBoost = funBoostFactor(MOLES_RTP)
    const effectiveRtp = MOLES_RTP * funBoost

    const machine = useRoundMachine({})

    const togglePick = (i) => {
        if (running || revealed) return
        setPicks(prev => prev.includes(i) ? prev.filter(x => x !== i) : prev.length < 5 ? [...prev, i] : prev)
    }

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        // `running` is React state and flushes late, so it alone cannot stop two
        // calls in the same tick. The ref decides admission: without it the second
        // call would charge and then cancel the first round's payment timer.
        if (inFlightRef.current || running) { resolve(rejectedResult('active-obligation')); return }
        if (picks.length === 0) { showToast('error', 'No picks', 'Tap holes to pick first'); resolve(notAdmittedResult('invalid-input', { stopAuto: true })); return }
        if (!placeBet(betAmount, 'Moles')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        inFlightRef.current = true
        // Cancel only the pending post-round reset, so the board does not clear
        // under a reveal that is still settling. Never cancel the settle timer.
        if (resetTimerRef.current) { cancel(resetTimerRef.current); resetTimerRef.current = null }
        setLastBet(betAmount)
        setToast(null)
        setRevealed(false)
        playSound('click')
        sfx.play('click')

        const placed = placeMoles(moleCount)
        const hits = picks.filter(p => placed.has(p)).length
        const multiplier = payoutFor(hits, picks.length, moleCount, funBoost)
        const won = multiplier > 0
        const returnAmount = won ? round2(betAmount * multiplier) : 0
        const profit = round2(returnAmount - betAmount)

        setRunning(true)
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { picks, moleCount }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount }, at: 0 },
        ], { autoFinish: false })

        settleTimerRef.current = schedule(() => {
            setMoles(placed)
            setRevealed(true)
            sfx.play('reveal')
            if (returnAmount > 0) addWinnings(returnAmount, 'Moles return')
            const message = `${hits} of ${picks.length}`
            setToast({
                kind: won ? 'win' : 'lose',
                multiplier: won ? multiplier : null,
                amount: profit,
                message,
            })
            if (won && multiplier >= 5) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier })
            } else {
                playSound(won ? 'win' : 'loss')
            }
            sfx.play(won ? 'win' : 'lose')
            machine.finish({ kind: won ? 'win' : 'lose', profit, multiplier, hits })
            session.record({
                id: crypto.randomUUID(),
                label: `${hits}/${picks.length} hits`,
                profit, betAmount, multiplier: won ? multiplier : 0,
                meta: { hits, picks, moleCount },
            })
            showToast(profit >= 0 ? 'win' : 'loss', `Moles ${hits}/${picks.length}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            inFlightRef.current = false
            setRunning(false)
            // Next round resets after settling
            resetTimerRef.current = schedule(() => {
                setRevealed(false)
                setPicks([])
                setMoles(null)
            }, 1300)
            resolve({ profit })
        }, REVEAL_MS)
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const expectedHits = useMemo(() => (picks.length * moleCount) / GRID, [picks.length, moleCount])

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
                    runningRound={running}
                    actionLabel={`Reveal Moles (${picks.length})`}
                    onPlay={performPlay}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label">Moles in board</label>
                        <div className="moles-controls">
                            {[1, 2, 3, 4, 5].map(n => (
                                <button key={n} className={`moles-control-chip ${moleCount === n ? 'active' : ''}`} disabled={running || revealed} onClick={() => setMoleCount(n)}>{n}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line">
                        <span>Picks</span>
                        <strong>{picks.length}/5</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Expected hits</span>
                        <strong>{expectedHits.toFixed(2)}</strong>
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
            <CoreStageFrame minHeight={520} maxWidth={840} loading={!preloader.ready} className="moles-stage-frame">
                <div className="moles-stage">
                    <div className="moles-state-rail" aria-live="polite">
                        <span className="moles-state-kicker">MOLE PATROL</span>
                        <span className={`moles-state-chip ${running ? 'active' : revealed ? 'revealed' : picks.length ? 'armed' : ''}`}>
                            {running ? 'SCANNING' : revealed ? 'BOARD CLEAR' : picks.length ? 'ARMED' : 'SELECT HOLES'}
                        </span>
                        <span className="moles-state-meta">{moleCount} moles · up to 5 picks</span>
                    </div>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <svg className="moles-turf-banner" viewBox="0 0 560 96" role="img" aria-label="Twilight turf with hard-hat mole"><defs><linearGradient id="moles-turf" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#214b3b"/><stop offset="1" stopColor="#081b18"/></linearGradient><linearGradient id="moles-gold" x1="0" x2="1"><stop stopColor="#fff0a5"/><stop offset=".45" stopColor="#e39a28"/><stop offset="1" stopColor="#7d3e14"/></linearGradient></defs><path d="M0 82 Q90 40 180 75 T360 68 T560 70 V96 H0Z" fill="url(#moles-turf)"/><g transform="translate(232 14)"><circle cx="48" cy="41" r="29" fill="#5f3e2c" stroke="#d7a85d" strokeWidth="3"/><path d="M23 31 Q48 8 73 31 L68 17 Q48 4 28 17Z" fill="url(#moles-gold)"/><path d="M31 24 H65" stroke="#472817" strokeWidth="4"/><circle cx="37" cy="42" r="3" fill="#f7e7a7"/><circle cx="59" cy="42" r="3" fill="#f7e7a7"/><ellipse cx="48" cy="58" rx="10" ry="7" fill="#e7ae9c"/></g><path d="M18 82 Q24 62 31 82 M82 82 Q89 58 96 82 M466 82 Q474 60 481 82 M524 82 Q534 57 541 82" stroke="#52b87a" strokeWidth="4" strokeLinecap="round"/></svg>
                    <div className="moles-grid" data-mobile-critical-surface>
                        {Array.from({ length: GRID }, (_, i) => {
                            const isPicked = picks.includes(i)
                            const isMole = moles?.has(i)
                            const cls = revealed
                                ? (isMole ? (isPicked ? 'mole' : 'mole') : (isPicked ? 'empty revealed' : 'empty revealed'))
                                : (isPicked ? 'selected' : '')
                            return (
                                <button
                                    key={i}
                                    className={`moles-hole ${cls}`}
                                    disabled={running || revealed}
                                    onClick={() => togglePick(i)}
                                    aria-label={`Hole ${i + 1}${isPicked ? ' selected' : ''}`}
                                >
                                    {revealed ? (isMole ? '🟡' : '·') : (isPicked ? '?' : '')}
                                </button>
                            )
                        })}
                    </div>
                    <svg className={`moles-hit-fx ${revealed ? 'active' : ''}`} viewBox="0 0 180 48" aria-hidden="true">
                        <path d="M90 24 62 8 M90 24 52 24 M90 24 62 40 M90 24 118 8 M90 24 128 24 M90 24 118 40" />
                        <path d="M90 24 90 3 M90 24 90 45" />
                        <circle cx="90" cy="24" r="4" />
                    </svg>
                    <ActionLockOverlay active={running} label="Revealing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                    <MultiplierBadge label="Picks" value={picks.length} suffix="" size="sm" state={running ? 'active' : 'idle'} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('moles')} />
            <EducationPanel definition={definition} effectiveRtp={effectiveRtp} betAmount={5} winProbability={(GRID - moleCount) / GRID} payoutMultiplier={1.5} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
