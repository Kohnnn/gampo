import { useCallback, useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { dicePayout, formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { getBigWinThreshold,
    BetPanel,
    BigWinOverlay,
    GameShell,
    HistoryDrawer,
    RecentResultsStrip,
    StatsOverlay,
    useGameSession,
    SegmentedModeTabs,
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
import { acceptedResult, rejectedResult } from '../primitives/autoAccounting'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { createRoundRng } from '../../../utils/roundRng'
import { Particles } from '../../fx'
import EducationPanel from '../../EducationPanel'
import './dice.css'
import { useGameBgm } from '../../../audio/useBgm'

// Wave 1 pilot game. Drives all UI motion from the deterministic round
// event machine. Pre-existing synth audio (`useAudio`) stays in place;
// Wave 1 also wires the new `useSfx('dice')` channel which is silent until
// audio batch waves drop 16-bit PCM .wav files into
// `public/audio/originals/dice/`.

const DICE_ROLL_DURATION_MS = 720

export default function DiceGame() {
    useGameBgm('dice', 'idle')
    const definition = findGameDefinition('dice')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('dice')
    const session = useGameSession('dice')
    const preloader = useOriginalsPreloader('dice')

    const [winChance, setWinChance] = useState(50)
    const [rollMode, setRollMode] = useState('under')
    const [lastRoll, setLastRoll] = useState(null)
    const [lastWon, setLastWon] = useState(null)
    const [running, setRunning] = useState(false)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    // Live stake owned by BetPanel; mirrored here only so the odds popup can
    // explain the bet the player is currently editing.
    const [stake, setStake] = useState(null)
    const [toast, setToast] = useState(null)
    const [simFeed, setSimFeed] = useState(() => makeInitialSimBetRows('dice', { count: 9, cap: 10 }))
    const simSeqRef = useRef(0)
    const pendingRoundsRef = useRef(new Map())
    const currentRoundIdRef = useRef(null)

    useEffect(() => () => {
        currentRoundIdRef.current = null
        for (const pending of pendingRoundsRef.current.values()) pending.finish()
    }, [])
    const payout = dicePayout(winChance / 100)

    const handleEvent = useCallback((ev) => {
        if (!ev || ev.payload?.roundId !== currentRoundIdRef.current) return
        switch (ev.type) {
            case ROUND_EVENTS.ANIMATION_CHECKPOINT:
                sfx.play('tick')
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { roll, won, profit, multiplier } = ev.payload || {}
                if (Number.isFinite(roll)) setLastRoll(roll)
                setLastWon(!!won)
                pendingRoundsRef.current.get(ev.payload.roundId)?.record()
                setBurstKey(k => k + 1)
                setToast({
                    kind: won ? (multiplier >= 5 ? 'win' : 'win') : 'lose',
                    multiplier: won ? multiplier : null,
                    amount: profit,
                    message: won ? 'Dice hit' : 'Dice miss',
                })
                if (won) sfx.play('win'); else sfx.play('lose')
                if (won) {
                    if (multiplier >= 5) {
                        playSound('bigwin')
                        setBigWin({ trigger: Date.now(), profit, multiplier })
                    } else playSound('win')
                } else playSound('loss')
                showToast(won ? 'win' : 'loss', won ? 'Dice hit' : 'Dice miss', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
                simSeqRef.current += 1
                setSimFeed(prev => prependSimBetRow(prev, makeSimBetRow('dice', {
                    seed: `dice:${simSeqRef.current}:${roll.toFixed(2)}:${ev.payload.winChance}:${ev.payload.rollMode}`,
                }), 10))
                break
            }
            case ROUND_EVENTS.INPUT_UNLOCK:
                pendingRoundsRef.current.get(ev.payload.roundId)?.finish()
                setRunning(false)
                break
            default:
                break
        }
    }, [sfx, playSound, showToast])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (currentRoundIdRef.current !== null) {
            resolve(rejectedResult('active-obligation'))
            return
        }
        if (!placeBet(betAmount, 'Dice')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds', { betAmount }))
            return
        }
        setLastBet(betAmount)
        setRunning(true)
        setToast(null)
        setLastWon(null)
        sfx.play('roll')
        playSound('tick')

        const rng = createRoundRng()
        const rollFloat = nextRoll('dice').roll
        const roll = rollFloat * 100
        const won = rollMode === 'under' ? roll < winChance : roll > (100 - winChance)
        const returnAmount = won ? round2(betAmount * payout) : 0
        const profit = round2(returnAmount - betAmount)
        const entry = { id: crypto.randomUUID(), label: roll.toFixed(2), profit, betAmount, multiplier: won ? payout : 0, meta: { winChance, rollMode } }
        let recorded = false
        const pending = {
            record: () => {
                if (recorded) return
                recorded = true
                if (returnAmount > 0) addWinnings(returnAmount, 'Dice return')
                session.record(entry)
            },
            finish: () => {
                if (!pendingRoundsRef.current.delete(entry.id)) return
                if (currentRoundIdRef.current === entry.id) currentRoundIdRef.current = null
                pending.record()
                resolve(acceptedResult(profit, { id: entry.id, betAmount }))
            },
        }
        pendingRoundsRef.current.set(entry.id, pending)
        currentRoundIdRef.current = entry.id

        // Pre-roll ticks -> reveal -> result. Drives both visuals and SFX
        // from a single deterministic event list.
        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { seed: rng.seed }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, { roundId: entry.id }, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, mode: rollMode, target: winChance }, 16)
            const ticks = 6
            for (let i = 1; i <= ticks; i += 1) {
                api.push(ROUND_EVENTS.ANIMATION_CHECKPOINT, { roundId: entry.id, tick: i }, Math.round(DICE_ROLL_DURATION_MS * (i / (ticks + 1))))
            }
            api.push(ROUND_EVENTS.ANIMATION_CHECKPOINT, { roundId: entry.id }, DICE_ROLL_DURATION_MS - 80)
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                roundId: entry.id,
                roll,
                won,
                profit,
                multiplier: payout,
                winChance,
                rollMode,
            }, DICE_ROLL_DURATION_MS)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, DICE_ROLL_DURATION_MS + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, { roundId: entry.id }, DICE_ROLL_DURATION_MS + 260)
        })
        machine.start(events, { autoFinish: false })
    })

    const recentProfit = session.history.slice(0, 12).reduce((sum, item) => sum + (item.profit || 0), 0)
    const targetValue = rollMode === 'under' ? winChance : (100 - winChance)

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#00e701"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            primaryStage
            secondary={
                <>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="dice-pips" aria-label="Last 4 rolls">
                        {Array.from({ length: 4 }, (_, i) => {
                            const item = session.history[i]
                            const empty = !item
                            const won = !empty && (item.profit || 0) >= 0
                            const label = empty ? '?' : (item.label || '—')
                            return (
                                <div key={i} className={`dice-pip ${empty ? 'empty' : won ? 'won' : 'lost'}`}>
                                    <span className="dice-pip-label">{label}</span>
                                    <span className="dice-pip-tag">{empty ? 'roll' : won ? 'win' : 'loss'}</span>
                                </div>
                            )
                        })}
                    </div>
                    <SimBetStrip rows={simFeed} title="Sim dice" />
                    <EducationPanel definition={definition} betAmount={stake} winProbability={winChance / 100} payoutMultiplier={payout} balance={balance} recentProfit={recentProfit} />
                </>
            }
            // Dice owns the authoritative under/over + win chance, so it states
            // them explicitly. Without this the odds popup would fall back to a
            // fabricated hit chance instead of the player's actual selection.
            odds={{
                winChance: winChance / 100,
                payoutMultiplier: payout,
                label: `${rollMode === 'under' ? 'Roll under' : 'Roll over'} ${targetValue}`,
            }}
            betAmount={stake}
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    runningRound={running}
                    actionLabel="Roll Dice"
                    onPlay={performPlay}
                    onStakeChange={setStake}
                    lastBet={lastBet}
                >
                    <div className="bp-section">
                        <label className="bp-label" htmlFor="dice-win-chance">Win Chance: {winChance}%</label>
                        <input id="dice-win-chance" type="range" min="2" max="95" value={winChance} onChange={e => setWinChance(Number(e.target.value))} className="dice-slider" disabled={running} />
                    </div>
                    <div className="bp-section">
                        <SegmentedModeTabs
                            options={[
                                { value: 'under', label: 'Roll Under', disabled: running },
                                { value: 'over', label: 'Roll Over', disabled: running },
                            ]}
                            value={rollMode}
                            onChange={mode => !running && setRollMode(mode)}
                            size="sm"
                        />
                    </div>
                    <div className="bp-bal-line">
                        <span>Multiplier</span>
                        <strong>{payout.toFixed(2)}×</strong>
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
            <CoreStageFrame maxWidth={920} loading={!preloader.ready} className="dice-stage-frame gs-primary-stage">
                <div className={`dice-stage ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}>
                    <div className="dice-outcome-wrap">
                        <div className="dice-odometer-hero">
                            <div className={`dice-roll-status ${running ? 'rolling' : lastWon === true ? 'win' : lastWon === false ? 'loss' : ''}`} aria-live="polite">
                                <span className="dice-roll-status-dot" />
                                {running ? 'ROLLING' : lastWon === true ? 'WIN ZONE' : lastWon === false ? 'MISS' : 'READY'}
                            </div>
                            <div className="dice-odometer-caption">ROLL ODOMETER <span>LIVE TARGET</span></div>
                            <div className={`dice-odometer-display ${lastWon === true ? 'win' : lastWon === false ? 'loss' : ''}`}>
                                <span className="dice-odometer-bracket" aria-hidden="true">[</span>
                                <div className={`dice-big ${lastWon === true ? 'win' : lastWon === false ? 'loss' : 'idle'}`}>
                                    {lastWon === null ? '50.00' : lastRoll.toFixed(2)}
                                </div>
                                <span className="dice-odometer-bracket" aria-hidden="true">]</span>
                            </div>
                            <div className="dice-target-pill" aria-label={`${rollMode === 'under' ? 'Roll under' : 'Roll over'} ${targetValue.toFixed(2)}, ${payout.toFixed(2)} times multiplier`}>
                                <span>{rollMode === 'under' ? 'ROLL UNDER' : 'ROLL OVER'} {targetValue.toFixed(2)}</span>
                                <span className="dice-target-separator" aria-hidden="true">·</span>
                                <strong>{payout.toFixed(2)}×</strong>
                            </div>
                        </div>
                        {lastWon && burstKey > 0 && <Particles key={burstKey} count={20} color="#00e701" />}
                    </div>
                    <div className={`dice-track ${rollMode === 'over' ? 'over-mode' : ''}`} data-mobile-critical-surface>
                        <svg className="dice-track-grid" viewBox="0 0 700 80" preserveAspectRatio="none" aria-hidden="true">
                            <path d="M10 40 H690" />
                            {Array.from({ length: 11 }, (_, i) => <line key={i} x1={10 + i * 68} x2={10 + i * 68} y1="26" y2="54" />)}
                            <path className="dice-track-threshold" d={rollMode === 'under' ? `M${10 + winChance * 6.8} 6 V74` : `M${10 + (100 - winChance) * 6.8} 6 V74`} />
                        </svg>
                        <div className="dice-rule">{Array.from({ length: 11 }, (_, i) => <span key={i} data-n={i * 10} style={{ left: `${i * 10}%` }} />)}</div>
                        <span className="dice-zone-label dice-zone-label-loss" aria-hidden="true">LOSE</span>
                        <div className="dice-safe-zone" style={rollMode === 'under' ? { width: `${winChance}%` } : { left: `${100 - winChance}%`, width: `${winChance}%` }} />
                        <span className="dice-zone-label dice-zone-label-win" aria-hidden="true">WIN ZONE</span>
                        {!(running && lastWon === null) && (
                            <div className={`dice-marker ${lastWon === true ? 'won' : lastWon === false ? 'lost' : ''}`} style={{ left: `${lastRoll ?? 50}%` }}>
                                <span className="dice-marker-cube"><svg className="dice-marker-glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="8" cy="8" r="1.5" /><circle cx="16" cy="16" r="1.5" /><circle cx="16" cy="8" r="1.5" /><circle cx="8" cy="16" r="1.5" /></svg></span>
                            </div>
                        )}
                    </div>
                    <div className="dice-meta-row">
                        <div className="dice-meta-card target">
                            <span>{rollMode === 'under' ? 'Roll Under' : 'Roll Over'}</span>
                            <strong>{targetValue.toFixed(2)}</strong>
                        </div>
                        <div className="dice-meta-card chance">
                            <span>Win Chance</span>
                            <strong>{winChance.toFixed(2)}%</strong>
                        </div>
                        <MultiplierBadge label="Multiplier" value={payout} state={running ? 'active' : (lastWon === true ? 'win' : lastWon === false ? 'bust' : 'idle')} size="md" />
                    </div>
                    <ActionLockOverlay active={running && lastWon === null} label="Rolling..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('dice')} />
        </GameShell>
    )
}
