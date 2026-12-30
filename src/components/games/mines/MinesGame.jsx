// Stake/Rainbet-style Mines game on the shared shell.
// Player picks how many bombs are on a 5x5 grid, places a bet, then reveals tiles.
// Each safe reveal raises the multiplier; cashing out pays bet × multiplier.
// Hitting a bomb ends the round at -bet. Pure JS, deterministic via fairRng.
//
// Wave 2 retrofit: drives toast/lock/sfx through the round event machine.
// Math is unchanged; events are emitted alongside the existing engine so a
// future deterministic replay can read the round transcript.

import { useCallback, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import confetti from 'canvas-confetti'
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
    ResultToast,
    ActionLockOverlay,
    CoreStageFrame,
    SimBetStrip,
    makeInitialSimBetRows,
    makeSimBetRow,
    prependSimBetRow,
    ROUND_EVENTS,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { Particles } from '../../fx'
import { nextStepQuote, rejectedResult } from '../primitives/autoAccounting'
import EducationPanel from '../../EducationPanel'
import './mines.css'
import { useGameBgm } from '../../../audio/useBgm'

const GRID = 25
const HOUSE_EDGE = 0.01

function MinesGemIcon({ variant = 0 }) {
    const gems = ['blue', 'green', 'pink', 'purple']
    const color = gems[Math.abs(variant) % gems.length]
    return <img className="mines-art mines-gem-art" src={`/assets/games/mines/gem-${color}.webp`} alt="Safe gem" draggable="false" />
}

function NavalMineIcon() {
    return <img className="mines-art mines-bomb-art" src="/assets/games/mines/bomb.webp" alt="Bomb" draggable="false" />
}

function MinesBlastIcon() {
    return <img className="mines-blast-art" src="/assets/games/mines/bomb-explosion.webp" alt="Bomb blast" draggable="false" />
}

// Multiplier after k safe picks given m bombs (no edge); we apply (1 - edge) at output.
export function multiplierFor(picks, bombs) {
    if (picks <= 0) return 1
    if (!Number.isFinite(bombs) || bombs < 1 || bombs >= GRID || picks > GRID - bombs) return null
    let m = 1
    for (let i = 0; i < picks; i++) {
        m *= (GRID - i) / (GRID - bombs - i)
    }
    return Number((m * (1 - HOUSE_EDGE)).toFixed(4))
}

function placeBombs(bombs) {
    const cells = Array.from({ length: GRID }, (_, i) => i)
    const out = new Set()
    while (out.size < bombs) {
        const { roll } = nextRoll('mines')
        const idx = Math.floor(roll * cells.length)
        const v = cells.splice(idx, 1)[0]
        if (v != null) out.add(v)
    }
    return out
}

export default function MinesGame() {
    const definition = findGameDefinition('mines') || { name: 'Mines', category: 'Originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('mines')
    const session = useGameSession('mines')
    const preloader = useOriginalsPreloader('mines')

    const [bombs, setBombs] = useState(3)
    const [phase, setPhase] = useState('idle') // idle | playing | busted | cashed
    const [bombSet, setBombSet] = useState(null)
    const [revealed, setRevealed] = useState([])
    const [stake, setStake] = useState(0)
    const [selectedStake, setSelectedStake] = useState(5)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [settledMult, setSettledMult] = useState(null)
    const [burstKey, setBurstKey] = useState(0)
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [autoCashoutPicks, setAutoCashoutPicks] = useState(3)
    const [simFeed, setSimFeed] = useState(() => makeInitialSimBetRows('mines', { bombs: 3, count: 9, cap: 10 }))
    const reducedMotion = useReducedMotion()
    const simSeqRef = useRef(0)
    const stageRef = useRef(null)
    // Bring the mine grid into view when a round starts (mobile reachability).
    useScrollActionIntoView(stageRef, phase === 'playing', [phase], { block: 'nearest' })
    const { schedule, cancelAll } = useCancellableTimeouts()

    // Imperative round machine. Mines emits events as the player interacts
    // (per-pick) rather than a fully pre-baked event list, so we use the
    // machine's `finish` for bust/cashout and start with an empty event list.
    const machine = useRoundMachine({})

    const inRound = phase === 'playing'
    const picks = inRound ? revealed.length : 0
    const currentMult = useMemo(() => {
        if (inRound) return multiplierFor(picks, bombs) ?? 1
        if (phase === 'cashed' && Number.isFinite(settledMult)) return settledMult
        if (phase === 'busted') return 0
        return 1
    }, [inRound, phase, picks, bombs, settledMult])
    const nextMult = inRound && picks < GRID - bombs ? multiplierFor(picks + 1, bombs) : null
    const educationDecision = useMemo(() => {
        const remainingTiles = GRID - picks
        const remainingSafe = Math.max(0, GRID - bombs - picks)
        if (inRound && remainingSafe === 0) {
            return { label: 'Cashout', probability: 1, payoutMultiplier: currentMult, cashoutMultiplier: currentMult }
        }
        const targetMult = inRound ? nextMult : multiplierFor(1, bombs)
        if (!Number.isFinite(targetMult)) return undefined
        return nextStepQuote({
            probability: remainingTiles > 0 ? remainingSafe / remainingTiles : 0,
            payoutMultiplier: targetMult,
            cashoutMultiplier: inRound && picks > 0 ? currentMult : undefined,
        })
    }, [bombs, currentMult, inRound, nextMult, picks])
    const minesBgmMode = inRound && currentMult >= 3 ? 'bonus' : 'idle'
    useGameBgm('mines', minesBgmMode)

    const changeBombs = useCallback((nextBombs) => {
        if (inRound) return
        setBombs(nextBombs)
        setRevealed([])
        setBombSet(null)
        setSettledMult(null)
        setToast(null)
        if (phase !== 'idle') setPhase('idle')
    }, [inRound, phase])

    const performPlay = ({ betAmount, mode }) => new Promise(resolve => {
        if (inRound) { resolve(rejectedResult('active-obligation')); return }
        if (!placeBet(betAmount, 'Mines')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(rejectedResult('insufficient-funds')); return }
        cancelAll()
        setLastBet(betAmount)
        setStake(betAmount)
        const nextBombSet = placeBombs(bombs)
        setBombSet(nextBombSet)
        setRevealed([])
        setSettledMult(null)
        setPhase('playing')
        setToast(null)
        playSound('click')
        sfx.play('click')
        // Emit round start through the machine. We don't pre-bake a full
        // event list because Mines is per-pick.
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { bombs, betAmount }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: {}, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount, bombs }, at: 0 },
        ], { autoFinish: false })
        if (mode === 'auto') {
            const targetPicks = Math.max(1, Math.min(autoCashoutPicks, GRID - bombs))
            const remaining = Array.from({ length: GRID }, (_, i) => i)
            const picked = []
            let hit = null
            for (let i = 0; i < targetPicks; i++) {
                const { roll } = nextRoll('mines-auto')
                const nextIndex = Math.floor(roll * remaining.length)
                const cell = remaining.splice(nextIndex, 1)[0]
                picked.push(cell)
                if (nextBombSet.has(cell)) {
                    hit = cell
                    break
                }
            }
            schedule(() => {
                setRevealed(picked)
                setBurstKey(k => k + 1)
                if (hit !== null) {
                    playSound('explode')
                    sfx.play('lose')
                    session.record({
                        id: crypto.randomUUID(),
                        label: `Auto bust ${picked.length} picks`,
                        profit: -betAmount,
                        betAmount,
                        meta: { bombs, hit, autoCashoutPicks: targetPicks },
                    })
                    showToast('loss', 'Mines auto bust', `-${formatCredits(betAmount)}`)
                    setToast({ kind: 'lose', amount: -betAmount, message: 'Mines auto bust' })
                    machine.finish({ won: false, profit: -betAmount, picks: picked.length, hit })
                    pushSimResult({ bombs, outcome: 'auto-bust' })
                    setSettledMult(0)
                    setPhase('busted')
                    schedule(() => {
                        setPhase('idle')
                        resolve({ profit: -betAmount })
                    }, 420)
                    return
                }
                const m = multiplierFor(picked.length, bombs)
                const totalReturn = round2(betAmount * m)
                const profit = round2(totalReturn - betAmount)
                addWinnings(totalReturn, 'Mines auto return')
                if (!reducedMotion && typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function' && profit > 0) {
                    try {
                        confetti({ particleCount: m >= 5 ? 96 : 48, spread: m >= 5 ? 78 : 58, startVelocity: m >= 5 ? 34 : 26, origin: { y: 0.62 }, disableForReducedMotion: true })
                    } catch {
                        // Celebratory particles must never abort settlement or history recording.
                    }
                }
                playSound(m >= 5 ? 'bigwin' : 'win')
                sfx.play('cashout')
                session.record({
                    id: crypto.randomUUID(),
                    label: `Auto ${m.toFixed(2)}×`,
                    profit,
                    betAmount,
                    multiplier: m,
                    meta: { bombs, picks: picked.length, autoCashoutPicks: targetPicks },
                })
                showToast('win', 'Mines auto cashout', `+${formatCredits(profit)}`)
                setToast({ kind: 'cashout', amount: profit, multiplier: m, message: 'Mines auto cashout' })
                machine.finish({ won: true, profit, multiplier: m, picks: picked.length })
                pushSimResult({ bombs, outcome: 'auto-cashout' })
                setSettledMult(m)
                setPhase('cashed')
                schedule(() => {
                    setPhase('idle')
                    resolve({ profit })
                }, 420)
            }, 160)
            return
        }
        resolve({ profit: 0 })
    })

    const pushSimResult = useCallback((context = {}) => {
        simSeqRef.current += 1
        const row = makeSimBetRow('mines', {
            bombs: context.bombs ?? bombs,
            seed: `mines:${simSeqRef.current}:${context.outcome || phase}`,
        })
        setSimFeed(prev => prependSimBetRow(prev, row, 10))
    }, [bombs, phase])

    const reveal = (idx) => {
        if (!inRound || revealed.includes(idx) || !bombSet) return
        if (bombSet.has(idx)) {
            const next = [...revealed, idx]
            setRevealed(next)
            playSound('explode')
            sfx.play('lose')
            setBurstKey(k => k + 1)
            session.record({
                id: crypto.randomUUID(),
                label: `Bust ${next.length} picks`,
                profit: -stake, betAmount: stake,
                meta: { bombs, hit: idx },
            })
            showToast('loss', 'Mines bust', `-${formatCredits(stake)}`)
            setToast({ kind: 'lose', amount: -stake, message: 'Mines bust' })
            machine.finish({ won: false, profit: -stake, picks: next.length, hit: idx })
            pushSimResult({ bombs, outcome: 'bust' })
            setSettledMult(0)
            setPhase('busted')
            schedule(() => setPhase('idle'), 1100)
            return
        }
        const next = [...revealed, idx]
        setRevealed(next)
        playSound('flip')
        sfx.play('reveal', { volume: Math.min(1, 0.46 + next.length * 0.075) })
        // Sparkle burst on every safe diamond reveal (Phase F game-feel).
        setBurstKey(k => k + 1)
        // If the player has cleared every safe square, auto-cashout.
        if (next.length >= GRID - bombs) cashOut(next)
    }

    const cashOut = useCallback((revealedOverride) => {
        const list = revealedOverride || revealed
        if (!inRound || list.length === 0) return
        const m = multiplierFor(list.length, bombs)
        const totalReturn = round2(stake * m)
        const profit = round2(totalReturn - stake)
        addWinnings(totalReturn, 'Mines return')
        if (!reducedMotion && typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function' && profit > 0) {
            try {
                confetti({ particleCount: m >= 5 ? 110 : 56, spread: m >= 5 ? 84 : 62, startVelocity: m >= 5 ? 38 : 28, origin: { y: 0.62 }, disableForReducedMotion: true })
            } catch {
                // Celebratory particles must never abort settlement or history recording.
            }
        }
        if (m >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: m })
        } else {
            playSound('win')
        }
        sfx.play('cashout')
        setBurstKey(k => k + 1)
        session.record({
            id: crypto.randomUUID(),
            label: `${m.toFixed(2)}× cashout`,
            profit, betAmount: stake, multiplier: m,
            meta: { bombs, picks: list.length },
        })
        showToast('win', 'Mines cashed out', `+${formatCredits(profit)}`)
        setToast({ kind: 'cashout', amount: profit, multiplier: m, message: 'Mines cashed out' })
        machine.finish({ won: true, profit, multiplier: m, picks: list.length })
        pushSimResult({ bombs, outcome: 'cashout' })
        setSettledMult(m)
        setPhase('cashed')
        schedule(() => setPhase('idle'), 1100)
    }, [revealed, inRound, bombs, stake, addWinnings, playSound, sfx, session, showToast, machine, schedule, reducedMotion])

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#6db7ff"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={false}
                    actionLabel="Place Bet"
                    mobilePlayLabel={inRound && picks > 0 ? `Cash ${currentMult.toFixed(2)}x` : 'Bet'}
                    onPlay={performPlay}
                    autoChildren={
                        <div className="bp-section">
                            <label className="bp-label" htmlFor="mines-auto-cashout">Auto cashout after safe picks</label>
                            <input
                                id="mines-auto-cashout"
                                type="range"
                                min="1"
                                max={Math.max(1, GRID - bombs)}
                                value={Math.min(autoCashoutPicks, GRID - bombs)}
                                onChange={event => setAutoCashoutPicks(Number(event.target.value))}
                                className="dice-slider"
                            />
                            <div className="bp-quick-actions">
                                {[1, 2, 3, 5, 8].filter(value => value <= GRID - bombs).map(value => (
                                    <button key={value} type="button" onClick={() => setAutoCashoutPicks(value)}>{value}</button>
                                ))}
                            </div>
                        </div>
                    }
                    lastBet={lastBet}
                    onStakeChange={setSelectedStake}
                    playPhase={inRound ? 'in-round' : null}
                    playLabel={inRound ? `Cash Out ${currentMult.toFixed(2)}×` : 'Place Bet'}
                    onPlayPhaseAction={() => cashOut()}
                >
                    <div className="bp-section">
                        <label className="bp-label" htmlFor="mines-bomb-count">Bombs ({bombs})</label>
                        <input id="mines-bomb-count" type="range" min="1" max="24" value={bombs} disabled={inRound} onChange={e => changeBombs(Number(e.target.value))} className="dice-slider" />
                        <div className="bp-quick-actions">
                            {[1, 3, 5, 10, 24].map(b => (
                                <button key={b} type="button" disabled={inRound} onClick={() => changeBombs(b)}>{b}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line">
                        <span>Current</span>
                        <strong>{currentMult.toFixed(2)}×</strong>
                    </div>
                    <div className="bp-bal-line">
                        <span>Next pick</span>
                        <strong>{nextMult === null ? 'No next pick' : `${nextMult.toFixed(2)}×`}</strong>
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
            <CoreStageFrame minHeight={520} maxWidth={920} loading={!preloader.ready} className="mines-stage-frame">
                <div className={`mines-stage phase-${phase}`}>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="mines-progress-rail" aria-label="Mines next pick progression">
                        <div className="mines-progress-card current">
                            <span>Current multiplier</span>
                            <strong>{currentMult.toFixed(2)}×</strong>
                        </div>
                        <div className="mines-progress-card next">
                            <span>Next safe multiplier</span>
                            <strong>{nextMult === null ? '—' : `${nextMult.toFixed(2)}×`}</strong>
                        </div>
                        <div className="mines-progress-card profit">
                            <span>Profit on next pick</span>
                            <strong>{nextMult === null ? '—' : `+${formatCredits(round2((stake || selectedStake) * nextMult - (stake || selectedStake)))}`}</strong>
                        </div>
                        <div className="mines-progress-card inventory">
                            <span>Board remaining</span>
                            <strong><b>{Math.max(0, GRID - bombs - picks)}</b> gems <i>·</i> <b>{bombs}</b> bombs</strong>
                        </div>
                    </div>
                    <div className="mines-heat-ladder" aria-label={`Multiplier heat ${currentMult.toFixed(2)} times`}>
                        {[1, 2, 3, 4, 5, 6].map(step => {
                            const threshold = [1, 1.5, 2, 3, 5, 8][step - 1]
                            return <span key={step} className={currentMult >= threshold ? 'active' : ''} style={{ '--heat-step': step }} />
                        })}
                    </div>
                    <div className="mines-grid" data-mobile-critical-surface ref={stageRef}>
                        {Array.from({ length: GRID }, (_, i) => {
                            const isRevealed = revealed.includes(i)
                            const isBomb = bombSet?.has(i)
                            const showBomb = (phase === 'busted' || phase === 'cashed') && isBomb
                            const isHit = phase === 'busted' && isBomb && revealed[revealed.length - 1] === i
                            const flipped = isRevealed || showBomb
                            return (
                                    <motion.button
                                    key={i}
                                    disabled={!inRound}
                                    className={`mines-cell ${flipped ? 'flipped' : ''} ${isRevealed ? 'revealed' : ''} ${showBomb ? 'bomb' : ''} ${isHit ? 'hit' : ''}`}
                                    onClick={() => reveal(i)}
                                    whileHover={reducedMotion ? undefined : { y: -4, rotateX: 4, rotateY: i % 2 ? -3 : 3, scale: 1.025 }}
                                    whileTap={reducedMotion ? undefined : { scale: 0.96, y: 2 }}
                                    transition={{ type: 'spring', stiffness: 520, damping: 28, mass: 0.7 }}
                                    aria-label={flipped ? (isBomb ? 'Bomb' : 'Diamond') : 'Hidden cell'}
                                >
                                    <span className="mines-face mines-face-back" aria-hidden="true"><img className="mines-tile-art" src="/assets/games/mines/mines-tile.webp" alt="" draggable="false" /></span>
                                    <span className="mines-face mines-face-front" aria-hidden="true">
                                        {isBomb ? (
                                            <>
                                                <NavalMineIcon />
                                                {isHit && <span className="mines-burst" aria-hidden="true"><MinesBlastIcon /></span>}
                                            </>
                                        ) : (
                                            <MinesGemIcon variant={i} />
                                        )}
                                    </span>
                                </motion.button>
                            )
                        })}
                    </div>
                    {inRound && (
                        <div className={`mines-cashout-bar ${picks > 0 ? 'ready' : 'waiting'}`} role="status" aria-live="polite">
                            {picks > 0 ? (
                                <button type="button" className="mines-cashout-action" onClick={() => cashOut()}>
                                    <span className="mines-cashout-kicker">Secure your run</span>
                                    <strong>Cash Out · +{formatCredits(round2(stake * currentMult - stake))} <em>({currentMult.toFixed(2)}×)</em></strong>
                                </button>
                            ) : (
                                <div className="mines-cashout-prompt">
                                    <span className="mines-cashout-orb" aria-hidden="true" />
                                    <strong>Pick a tile to uncover a gem</strong>
                                </div>
                            )}
                        </div>
                    )}
                    <SimBetStrip rows={simFeed} title="Sim mines" />
                    {(phase === 'cashed' || phase === 'playing') && burstKey > 0 && <Particles key={burstKey} count={phase === 'cashed' ? 22 : 8} color={phase === 'cashed' ? '#6db7ff' : '#9bf08a'} />}
                    <ActionLockOverlay active={phase === 'busted'} label="Bust" />
                    {toast && <ResultToast result={toast} onDismiss={() => setToast(null)} />}
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('mines')} />
            <EducationPanel
                definition={definition}
                betAmount={inRound ? stake : selectedStake}
                conditionalDecision={educationDecision}
                balance={balance}
                recentProfit={recentProfit}
            />
        </GameShell>
    )
}
