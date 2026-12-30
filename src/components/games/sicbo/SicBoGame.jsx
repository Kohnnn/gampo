import { useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import { useSfx } from '../../../audio/useSfx'
import { getBigWinThreshold, BetPanel, BigWinOverlay, CoreStageFrame, GameShell, HistoryDrawer, RecentResultsStrip, StatsOverlay, useGameSession, ResultToast, ActionLockOverlay } from '../primitives'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import { Particles } from '../../fx'
import { SIC_BO_TOTAL_PAYOUTS, evaluate, rollDice, resolveSicBoTicket } from './bets'
import SicBoDie from './SicBoDie'
import SicBoDome from './SicBoDome'
import EducationPanel from '../../EducationPanel'
import './SicBoDie.css'
import './sicbo.css'
import { useGameBgm } from '../../../audio/useBgm'
import confetti from 'canvas-confetti'

export const canAddSicBoBet = (running, totalStake, chip, balance) => !running
    && Number.isFinite(balance) && balance >= 0
    && Number.isFinite(totalStake) && totalStake >= 0
    && Number.isFinite(chip) && chip > 0
    && totalStake + chip <= balance

// Pure handler for a chip tap on one board cell. The disabled *control* on
// every cell and this *handler* both route through `canAddSicBoBet`, so the
// two can never disagree about affordability. Returns the SAME map reference
// when the chip is rejected so a caller can compare identity.
export const applySicBoChipAdd = (bets, key, chip, running, balance) => {
    const totalStake = Object.values(bets).reduce((sum, amount) => sum + amount, 0)
    if (!canAddSicBoBet(running, totalStake, chip, balance)) return bets
    return { ...bets, [key]: (bets[key] || 0) + chip }
}

export default function SicBoGame() {
    useGameBgm('sicbo', 'idle')
    const definition = findGameDefinition('sicbo')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('dice')
    const session = useGameSession('sicbo')

    const [chip, setChip] = useState(5)
    const [bets, setBets] = useState({}) // key: 'big', 'total:8', 'single:3', 'pair:5', 'triple:any', 'triple:6', 'combo:1-2'
    const [betStack, setBetStack] = useState([])
    const [dice, setDice] = useState([1, 2, 3])
    // QA v4: dice start revealed so the user always sees a real pip face
    // pre-roll instead of "?" placeholders.
    const [revealed, setRevealed] = useState([true, true, true])
    const [shaking, setShaking] = useState(false)
    const [running, setRunning] = useState(false)
    const runningRef = useRef(false)
    const [lastWon, setLastWon] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [burstKey, setBurstKey] = useState(0)
    const [lastChips, setLastChips] = useState({})
    const [lastTotal, setLastTotal] = useState(null)
    const [toast, setToast] = useState(null)
    const [winningZones, setWinningZones] = useState([])
    const rattleTimerRef = useRef(null)
    const { schedule, cancelAll } = useCancellableTimeouts()
    const stageRef = useRef(null)

    const stopRattle = () => {
        if (rattleTimerRef.current) {
            clearInterval(rattleTimerRef.current)
            rattleTimerRef.current = null
        }
    }

    useEffect(() => stopRattle, [])

    // When the dice roll starts, bring the dice/result stage into view so mobile
    // players see the shake + reveal instead of it firing below the bet board.
    useScrollActionIntoView(stageRef, running, [running], { block: 'nearest' })

    const totalStake = Object.values(bets).reduce((s, v) => s + v, 0)
    const zoneForBet = (key) => {
        if (key === 'small' || key === 'big') return key
        if (key.startsWith('triple-')) return 'triple'
        if (key.startsWith('total-')) return 'total'
        return key
    }
    const isWinningZone = (key) => winningZones.includes(key) || winningZones.includes(zoneForBet(key))
    const cellClass = (key) => 'sb-cell ' + (cellOn(key) ? 'has-bet ' : '') + (isWinningZone(key) ? 'is-winning ' : '') + 'zone-' + zoneForBet(key)
    const addBet = (key) => {
        if (running || runningRef.current) return
        setWinningZones([])
        setLastWon(null)
        setBets(prev => {
            const next = applySicBoChipAdd(prev, key, chip, running, balance)
            if (next !== prev) setBetStack(stack => [...stack, { key, amount: chip }])
            return next
        })
    }
    const undo = () => {
        if (running || runningRef.current || !betStack.length) return
        const last = betStack[betStack.length - 1]
        setBetStack(stack => stack.slice(0, -1))
        setBets(prev => {
            const nextAmount = round2((prev[last.key] || 0) - last.amount)
            const copy = { ...prev }
            if (nextAmount > 0) copy[last.key] = nextAmount
            else delete copy[last.key]
            return copy
        })
    }
    const clear = () => {
        if (running || runningRef.current) return
        setWinningZones([])
        setLastWon(null)
        setBets({})
        setBetStack([])
    }
    const restoreLast = () => {
        if (running || runningRef.current) return
        if (!Object.keys(lastChips).length) {
            showToast('error', 'No previous bets', 'Place chips to seed Repeat')
            return
        }
        const repeatStake = Object.values(lastChips).reduce((sum, amount) => sum + (Number(amount) || 0), 0)
        if (repeatStake > balance) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(repeatStake)}`)
            return
        }
        setBets({ ...lastChips })
        setWinningZones([])
        setLastWon(null)
        setBetStack(Object.entries(lastChips).map(([key, amount]) => ({ key, amount })))
    }

    const settleBet = (key, d) => {
        if (key === 'big' || key === 'small' || key === 'odd' || key === 'even') return evaluate(d, key)
        if (key === 'triple-any') return evaluate(d, 'any-triple')
        if (key.startsWith('triple-')) return evaluate(d, 'specific-triple', { n: Number(key.split('-')[1]) })
        if (key.startsWith('pair-')) return evaluate(d, 'specific-double', { n: Number(key.split('-')[1]) })
        if (key.startsWith('single-')) return evaluate(d, 'single-dice', { n: Number(key.split('-')[1]) })
        if (key.startsWith('total-')) return evaluate(d, 'total', { t: Number(key.split('-')[1]) })
        if (key.startsWith('combo-')) {
            const [a, b] = key.split('-').slice(1).map(Number)
            return evaluate(d, 'two-dice-combo', { a, b })
        }
        return 0
    }

    const performPlay = ({ mode } = {}) => new Promise(resolve => {
        if (running || runningRef.current) {
            resolve(rejectedResult('active-obligation'))
            return
        }
        const { bets: activeBets, stake } = resolveSicBoTicket(bets, lastChips, mode)
        if (stake <= 0) {
            showToast('error', 'No bets', 'Place chips first')
            resolve(notAdmittedResult('invalid-input', { stopAuto: true }))
            return
        }
        if (!placeBet(stake, 'Sic Bo')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(stake)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        if (activeBets !== bets) setBets({ ...activeBets })
        cancelAll()
        setWinningZones([])
        setLastWon(null)
        setLastChips({ ...activeBets })
        setLastTotal(stake)
        playSound('tick')
        setToast(null)
        runningRef.current = true
        setRunning(true)
        setShaking(true)
        setRevealed([false, false, false])
        sfx.play('roll')
        stopRattle()
        rattleTimerRef.current = setInterval(() => {
            sfx.play('tick', { volume: .42 })
        }, 92)
        const next = rollDice(() => nextRoll('sicbo').roll)
        schedule(() => {
            setShaking(false)
            stopRattle()
            setDice(next)
            playSound('flip')
            sfx.play('land')
            setRevealed([true, false, false])
            schedule(() => { playSound('flip'); setRevealed([true, true, false]) }, 250)
            schedule(() => {
                playSound('flip')
                setRevealed([true, true, true])
                let totalReturn = 0
                const roundWins = []
                for (const [k, amount] of Object.entries(activeBets)) {
                    const mult = settleBet(k, next)
                    if (mult) {
                        totalReturn += amount * mult
                        roundWins.push(k, zoneForBet(k))
                    }
                }
                totalReturn = round2(totalReturn)
                const profit = round2(totalReturn - stake)
                if (totalReturn > 0) addWinnings(totalReturn, 'Sic Bo return')
                const effectiveMult = stake > 0 ? totalReturn / stake : 0
                setWinningZones([...new Set(roundWins)])
                setLastWon(profit > 0)
                setBurstKey(k => k + 1)
                if (effectiveMult >= 8) {
                    playSound('bigwin')
                    sfx.play('win')
                    setBigWin({ trigger: Date.now(), profit, multiplier: effectiveMult })
                } else {
                    playSound(profit > 0 ? 'win' : 'loss')
                    if (profit > 0) sfx.play('win'); else sfx.play('lose')
                }
                if (
                    typeof window !== 'undefined'
                    && typeof document !== 'undefined'
                    && typeof document.createElement === 'function'
                    && !document.documentElement?.classList?.contains('gampo-reduce-motion')
                    && profit > 0
                    && (effectiveMult >= 8 || next.every(value => value === next[0]))
                ) {
                    try {
                        confetti({
                            particleCount: effectiveMult >= 30 ? 150 : 95,
                            spread: 78,
                            startVelocity: 34,
                            origin: { y: 0.58 },
                            colors: ['#ffdb73', '#ff8f3d', '#fff4ba', '#55e6a5'],
                            disableForReducedMotion: true,
                        })
                    } catch {
                        // Celebratory particles must never abort settlement or lock the table.
                    }
                }
                setToast({
                    kind: profit > 0 ? 'win' : profit === 0 ? 'push' : 'lose',
                    multiplier: effectiveMult > 0 ? effectiveMult : null,
                    amount: profit,
                    message: `Rolled ${next.join('+')} = ${next.reduce((a, b) => a + b, 0)}`,
                })
                session.record({
                    id: crypto.randomUUID(),
                    label: `${next.join('+')}=${next.reduce((a, b) => a + b, 0)}`,
                    profit, betAmount: stake,
                    meta: { dice: next, total: next.reduce((a, b) => a + b, 0) },
                })
                showToast(profit >= 0 ? 'win' : 'loss', `Sic Bo ${next.reduce((a, b) => a + b, 0)}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
                setBets({})
                setBetStack([])
                runningRef.current = false
                setRunning(false)
                resolve({ profit })
            }, 520)
        }, 800)
    })

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const cellOn = (key) => bets[key] > 0
    const chipDenomination = (amount) => [500, 100, 25, 5, 1].find(value => amount >= value) || 1
    const chipToken = (key) => {
        if (!cellOn(key)) return null
        const amount = Number(bets[key]) || 0
        const denomination = chipDenomination(amount)
        return <span className={`sb-chip-token ${isWinningZone(key) ? 'is-winning' : ''}`} aria-label={`${formatCredits(amount)} credits placed`}>
            <img className="sb-chip-image" src={`/assets/games/chips/chip-${denomination}.webp`} alt="" draggable="false" />
            <span>{formatCredits(amount)}</span>
        </span>
    }
    const rollTotal = dice.reduce((sum, value) => sum + value, 0)
    const rollBadge = dice.every(value => value === dice[0]) ? 'TRIPLE' : rollTotal <= 10 ? 'SMALL' : 'BIG'
    const payoutHint = (key) => {
        if (key === 'small' || key === 'big' || key === 'odd' || key === 'even') return 'Pays 2× on a non-triple result'
        if (key.startsWith('total-')) return `Pays ${SIC_BO_TOTAL_PAYOUTS[Number(key.split('-')[1])] || 0}× when the three-dice total matches`
        if (key.startsWith('single-')) return 'Pays 2×, 3×, or 4× for one, two, or three matching dice'
        if (key.startsWith('pair-')) return 'Pays 11× when this pair appears'
        if (key === 'triple-any') return 'Pays 31× for any triple'
        if (key.startsWith('triple-')) return 'Pays 181× for this exact triple'
        if (key.startsWith('combo-')) return 'Pays 7× when both numbers appear'
        return 'Virtual Practice Credits wager'
    }

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ff8f3d"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    ticketStake={({ mode }) => resolveSicBoTicket(bets, lastChips, mode).stake}
                    runningRound={running}
                    actionLabel="Roll Dice"
                    mobilePlayLabel="Roll"
                    onPlay={performPlay}
                    lastBet={lastTotal}
                >
                    <div className="bp-section">
                        <label className="bp-label">Chip</label>
                        <div className="bp-row">
                            {[1, 5, 25, 100, 500].map(v => (
                                <button
                                    key={v}
                                    type="button"
                                    className={`bp-bet-btn sb-chip-select ${chip === v ? 'active' : ''}`}
                                    aria-label={`Select ${v} credit chip`}
                                    disabled={running}
                                    onClick={() => setChip(v)}
                                >
                                    <img src={`/assets/games/chips/chip-${v}.webp`} alt={`${v} credit chip`} draggable="false" />
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line">
                        <span>Ticket total</span>
                        <strong>{formatCredits(totalStake)}</strong>
                    </div>
                    <div className="bp-row">
                        <button type="button" className="bp-bet-btn" onClick={undo} disabled={running || !betStack.length}>Undo</button>
                        <button type="button" className="bp-bet-btn" onClick={clear} disabled={running || !totalStake}>Clear</button>
                        <button type="button" className="bp-bet-btn" onClick={restoreLast} disabled={running || !Object.keys(lastChips).length}>Repeat</button>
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
            <CoreStageFrame minHeight={560} maxWidth={900} mobileScrollable className="sicbo-stage-frame">
            <div ref={stageRef} className={`sb-stage sicbo-root ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`} data-mobile-scroll-surface>
                <RecentResultsStrip results={session.stats.lastResults} />
                <div className={`sb-shaker-stage ${shaking ? 'is-shaking' : ''}`}>
                    <div className="sb-dome-hero">
                        <SicBoDome values={dice} shaking={shaking} />
                    </div>
                    <div className={`sb-landing-tray ${shaking ? 'is-tumbling' : ''}`} aria-label="Recessed velvet dice landing tray">
                        <div className="sb-dice" aria-live="polite">
                            {dice.map((v, i) => (
                                <SicBoDie
                                    key={i}
                                    value={v}
                                    revealed={revealed[i]}
                                    rolling={shaking}
                                    className={revealed[i] && winningZones.includes('triple') ? 'triple-win' : ''}
                                />
                            ))}
                        </div>
                        <div className="sb-tray-readout" aria-live="polite">
                            <span className="sb-total"><span>Total</span><strong>{revealed.every(Boolean) ? rollTotal : '—'}</strong></span>
                            <span className={`sb-result-badge ${winningZones.includes('triple') ? 'is-triple' : ''}`}>{revealed.every(Boolean) ? rollBadge : 'TUMBLE'}</span>
                        </div>
                    </div>
                    {shaking && <div className="sb-shake-status" aria-live="polite">Dice tumbling under glass</div>}
                </div>
                <ActionLockOverlay active={running} label="Rolling..." />
                <ResultToast result={toast} onDismiss={() => setToast(null)} />

                <div className="sb-board" data-mobile-critical-surface>
                    <div className="sb-row-label">Even-money / Odd-Even / Big-Small</div>
                    <div className="sb-row even-money">
                        {[
                            { key: 'small', label: 'Small (4–10) 2×' },
                            { key: 'big', label: 'Big (11–17) 2×' },
                            { key: 'odd', label: 'Odd 2×' },
                            { key: 'even', label: 'Even 2×' },
                        ].map(b => {
                            const selected = cellOn(b.key)
                            const canAddBet = canAddSicBoBet(running, totalStake, chip, balance)
                            return <button key={b.key} type="button" className={cellClass(b.key)} title={payoutHint(b.key)} aria-pressed={selected} disabled={!canAddBet} onClick={() => addBet(b.key)}>{b.label}{chipToken(b.key)}</button>
                        })}
                    </div>

                    <div className="sb-row-label">Totals 4–17 <small>· three-dice sum</small></div>
                    <div className="sb-row totals">
                        {[4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(t => {
                            const key = `total-${t}`
                            const selected = cellOn(key)
                            const canAddBet = canAddSicBoBet(running, totalStake, chip, balance)
                            return <button key={t} type="button" className={cellClass(key)} title={payoutHint(key)} aria-label={selected ? undefined : `Total ${t} wager`} aria-pressed={selected} disabled={!canAddBet} onClick={() => addBet(key)}>
                                {t}
                                {chipToken(key)}
                            </button>
                        })}
                    </div>

                    <div className="sb-row-label">Single Dice 1–6 <small>· pays 2× for 1, 3× for 2, 4× for 3 of a kind</small></div>
                    <div className="sb-row singles">
                        {[1, 2, 3, 4, 5, 6].map(n => {
                            const key = `single-${n}`
                            const selected = cellOn(key)
                            const canAddBet = canAddSicBoBet(running, totalStake, chip, balance)
                            return <button key={n} type="button" className={cellClass(key)} title={payoutHint(key)} aria-label={selected ? undefined : `Single dice ${n} wager`} aria-pressed={selected} disabled={!canAddBet} onClick={() => addBet(key)}>
                                {n}
                                {chipToken(key)}
                            </button>
                        })}
                    </div>

                    <div className="sb-row-label">Doubles / Specific Pair (11×)</div>
                    <div className="sb-row pairs">
                        {[1, 2, 3, 4, 5, 6].map(n => {
                            const key = `pair-${n}`
                            const selected = cellOn(key)
                            const canAddBet = canAddSicBoBet(running, totalStake, chip, balance)
                            return <button key={n} type="button" className={cellClass(key)} title={payoutHint(key)} aria-label={selected ? undefined : `Pair ${n}-${n} wager`} aria-pressed={selected} disabled={!canAddBet} onClick={() => addBet(key)}>
                                {n}-{n}
                                {chipToken(key)}
                            </button>
                        })}
                    </div>

                    <div className="sb-row-label">Any Triple / Specific Triples</div>
                    <div className="sb-row triples">
                        <button type="button" className={cellClass('triple-any')} title={payoutHint('triple-any')} aria-pressed={cellOn('triple-any')} disabled={!canAddSicBoBet(running, totalStake, chip, balance)} onClick={() => addBet('triple-any')}>Any 31×{chipToken('triple-any')}</button>
                        {[1, 2, 3, 4, 5, 6].map(n => {
                            const key = `triple-${n}`
                            const selected = cellOn(key)
                            const canAddBet = canAddSicBoBet(running, totalStake, chip, balance)
                            return <button key={n} type="button" className={cellClass(key)} title={payoutHint(key)} aria-label={selected ? undefined : `Triple ${n}-${n}-${n} wager`} aria-pressed={selected} disabled={!canAddBet} onClick={() => addBet(key)}>
                                {n}-{n}-{n}
                                <span className="sb-payout">181×</span>
                                {chipToken(key)}
                            </button>
                        })}
                    </div>

                    <div className="sb-row-label">Two-Dice Combos (7× return)</div>
                    <div className="sb-row combos">
                        {[
                            [1, 2], [1, 3], [1, 4], [1, 5], [1, 6],
                            [2, 3], [2, 4], [2, 5], [2, 6],
                            [3, 4], [3, 5], [3, 6],
                            [4, 5], [4, 6], [5, 6],
                        ].map(([a, b]) => {
                            const key = `combo-${a}-${b}`
                            const selected = cellOn(key)
                            const canAddBet = canAddSicBoBet(running, totalStake, chip, balance)
                            return <button key={`${a}-${b}`} type="button" className={cellClass(key)} title={payoutHint(key)} aria-label={selected ? undefined : `Two-dice combo ${a}-${b} wager`} aria-pressed={selected} disabled={!canAddBet} onClick={() => addBet(key)}>
                                {a}-{b}
                                <span className="sb-payout">7×</span>
                                {chipToken(key)}
                            </button>
                        })}
                    </div>
                </div>

                {lastWon && burstKey > 0 && <Particles key={burstKey} count={16} color="#ff8f3d" />}
            </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('sicbo')} />
            <EducationPanel definition={definition} betAmount={chip} winProbability={0.486} payoutMultiplier={2} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
