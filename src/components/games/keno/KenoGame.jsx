// Stake/Rainbet-style Keno on the shared shell.
//
// Wave 2 retrofit: drives draw animation + result toast + sfx through the
// round event machine. Math (kenoPayout) is unchanged.

import { useCallback, useMemo, useRef, useState } from 'react'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, kenoPayout, sampleUniqueNumbers, round2 } from '../../../utils/simulationMath'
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
import { Particles } from '../../fx'
import DrawEducation from './DrawEducation'
import { drawDistribution } from './drawEducationMath'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import './keno.css'
import { useGameBgm } from '../../../audio/useBgm'

const DRAW_INTERVAL_MS = 220
const DRAW_DELAY_MS = 200

export default function KenoGame() {
    useGameBgm('keno', 'idle')
    const definition = findGameDefinition('keno')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('keno')
    const session = useGameSession('keno')
    const preloader = useOriginalsPreloader('keno')

    const [selected, setSelected] = useState([4, 8, 15, 16, 23])
    const [stake, setStake] = useState(5)
    const [drawAnim, setDrawAnim] = useState([])
    const [drawing, setDrawing] = useState(false)
    const [burstKey, setBurstKey] = useState(0)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [lastBet, setLastBet] = useState(null)
    const [toast, setToast] = useState(null)
    const [lastMultiplier, setLastMultiplier] = useState(null)
    const [simFeed, setSimFeed] = useState(() => makeInitialSimBetRows('keno', { count: 9, cap: 10 }))
    const { schedule } = useCancellableTimeouts()
    const simSeqRef = useRef(0)
    const stageRef = useRef(null)
    // Bring the draw grid into view when a round starts (mobile reachability).
    useScrollActionIntoView(stageRef, drawing, [drawing], { block: 'nearest' })

    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.RNG_REVEAL: {
                const n = ev.payload?.number
                if (Number.isFinite(n)) {
                    sfx.play('reveal')
                    setDrawAnim(prev => prev.includes(n) ? prev : [...prev, n])
                }
                break
            }
            case ROUND_EVENTS.ROUND_RESULT: {
                const { won, multiplier, profit, hits, total } = ev.payload || {}
                setLastMultiplier(multiplier || 0)
                setToast({
                    kind: won ? 'win' : 'lose',
                    multiplier: multiplier > 0 ? multiplier : null,
                    amount: profit,
                    message: `Keno ${hits}/${total}`,
                })
                if (won) sfx.play('win'); else sfx.play('lose')
                break
            }
            default:
                break
        }
    }, [sfx])

    const machine = useRoundMachine({ onEvent: handleEvent })

    const toggle = (n) => {
        if (drawing) return
        setSelected(prev => prev.includes(n) ? prev.filter(x => x !== n) : prev.length < 10 ? [...prev, n].sort((a, b) => a - b) : prev)
    }

    const performPlay = ({ betAmount }) => new Promise(resolve => {
        if (drawing) { resolve(rejectedResult('active-obligation')); return }
        if (selected.length === 0) { resolve(notAdmittedResult('invalid-input', { stopAuto: true })); return }
        if (!placeBet(betAmount, 'Keno')) { showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`); resolve(rejectedResult('insufficient-funds')); return }
        setLastBet(betAmount)
        setToast(null)
        playSound('tick')
        sfx.play('click')
        setDrawing(true); setDrawAnim([])
        const picks = sampleUniqueNumbers({ max: 40, count: 10, random: () => nextRoll('keno').roll })
        const hits = selected.filter(n => picks.includes(n)).length
        const multiplier = kenoPayout(selected.length, hits)
        const returnAmount = round2(betAmount * multiplier)
        const profit = round2(returnAmount - betAmount)
        const totalDuration = DRAW_DELAY_MS + picks.length * DRAW_INTERVAL_MS + 200

        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { selected }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, selected }, 0)
            picks.forEach((n, i) => {
                api.push(ROUND_EVENTS.RNG_REVEAL, { number: n, drawIndex: i }, DRAW_DELAY_MS + i * DRAW_INTERVAL_MS)
            })
            api.push(ROUND_EVENTS.ROUND_RESULT, {
                won: profit > 0,
                profit,
                multiplier,
                hits,
                total: selected.length,
                drawn: picks,
                selected,
            }, totalDuration)
            api.push(ROUND_EVENTS.PAYOUT_PREVIEW, { amount: returnAmount }, totalDuration + 16)
            api.push(ROUND_EVENTS.INPUT_UNLOCK, {}, totalDuration + 240)
        })
        machine.start(events, { autoFinish: false })

        // Real engine effects fire at the same wallclock as the events so
        // visuals stay synchronized.
        schedule(() => {
            if (returnAmount > 0) addWinnings(returnAmount, 'Keno return')
            setBurstKey(k => k + 1); setDrawing(false)
            if (multiplier >= 8) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier })
            } else {
                playSound(returnAmount > 0 ? 'win' : 'loss')
            }
            session.record({ id: crypto.randomUUID(), label: `${hits}/${selected.length}`, profit, betAmount, multiplier })
            showToast(profit >= 0 ? 'win' : 'loss', `Keno ${hits} hits`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            simSeqRef.current += 1
            setSimFeed(prev => prependSimBetRow(prev, makeSimBetRow('keno', {
                seed: `keno:${simSeqRef.current}:${selected.length}:${hits}:${multiplier}`,
            }), 10))
            resolve({ profit })
        }, totalDuration)
    })

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const liveDist = useMemo(() => drawDistribution('keno', selected.length, stake), [selected.length, stake])
    const liveHits = useMemo(() => drawAnim.filter(number => selected.includes(number)).length, [drawAnim, selected])
    const tierIndex = liveHits >= 5 ? 4 : liveHits >= 4 ? 3 : liveHits >= 3 ? 2 : liveHits >= 2 ? 1 : 0
    const riskMode = selected.length <= 4 ? 'LOW' : selected.length <= 7 ? 'MEDIUM' : 'HIGH'
    const liveRtp = liveDist?.effectiveRtp ?? definition?.rtp
    const liveDefinition = useMemo(() => (
        Number.isFinite(liveRtp) ? { ...definition, rtp: liveRtp, houseEdge: 1 - liveRtp } : definition
    ), [definition, liveRtp])

    return (
        <div className="keno-game-root">
        <GameShell
            definition={liveDefinition}
            balance={balance}
            accent="#ffcf5a"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            panel={
                <BetPanel balance={balance} initialBet={5} onStakeChange={setStake} runningRound={drawing} actionLabel="Draw Keno" mobilePlayLabel="Draw" onPlay={performPlay} lastBet={lastBet}>
                    <button className="bp-bet-btn" disabled={drawing} onClick={() => setSelected(sampleUniqueNumbers({ max: 40, count: 5, random: () => nextRoll('keno').roll }))}>Quick pick 5</button>
                    <div className="bp-bal-line"><span>Selected</span><strong>{selected.length}/10</strong></div>
                    {Number.isFinite(lastMultiplier) && lastMultiplier > 0 && (
                        <div className="bp-section">
                            <MultiplierBadge label="Last multiplier" value={lastMultiplier} state="win" size="sm" />
                        </div>
                    )}
                </BetPanel>
            }
            aside={<><StatsOverlay stats={session.stats} definition={liveDefinition} effectiveRtp={liveRtp} /><HistoryDrawer history={session.history} onClear={session.clear} /></>}
        >
            <CoreStageFrame minHeight={520} maxWidth={920} loading={!preloader.ready} className="keno-stage-frame" mobileScrollable>
                <div className="keno-stage" ref={stageRef}>
                    <svg className="keno-orelight" viewBox="0 0 800 220" preserveAspectRatio="none" aria-hidden="true">
                        <defs>
                            <linearGradient id="keno-ore-vein" x1="0" x2="1"><stop offset="0" stopColor="#27e7bf" stopOpacity="0" /><stop offset=".45" stopColor="#27e7bf" stopOpacity=".85" /><stop offset="1" stopColor="#f4c45c" stopOpacity="0" /></linearGradient>
                            <filter id="keno-ore-glow"><feGaussianBlur stdDeviation="4" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                        </defs>
                        <path d="M-20 156 C130 92 164 188 292 126 S506 72 820 132" fill="none" stroke="url(#keno-ore-vein)" strokeWidth="3" filter="url(#keno-ore-glow)" />
                        <path d="M-20 174 C132 112 168 208 300 144 S528 90 820 150" fill="none" stroke="#f4c45c" strokeOpacity=".24" strokeWidth="1" />
                        <path d="M100 38 L172 22 M620 44 L700 24" stroke="#8fffea" strokeOpacity=".2" strokeWidth="2" />
                    </svg>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="keno-draw-deck" aria-live="polite">
                        <div className="keno-draw-deck-head"><span>DRAW TRAY</span><strong>{drawAnim.length ? `${drawAnim.length}/10 balls` : 'Awaiting draw'}</strong></div>
                        <div className="keno-draw-rail" aria-hidden="true">
                            <span className="keno-rail-light" />
                            {drawAnim.map((number, index) => <span key={`${number}-${index}`} className={`keno-draw-orb ${drawing && index === drawAnim.length - 1 ? 'active' : ''}`} style={{ '--orb-index': index }}>{number}</span>)}
                        </div>
                        <div className="keno-tray-meta">
                            <div className="keno-tier-pills" aria-label={`Payout tiers, ${liveHits} hits`}>
                                {['MATCH', '2×', '5×', '10×', 'JACKPOT'].map((tier, index) => <span key={tier} className={index === tierIndex ? 'active' : ''}>{tier}</span>)}
                            </div>
                            <span className="keno-space-hint"><kbd>Space</kbd> Draw</span>
                        </div>
                    </div>
                    <section className="keno-payout-ladder" aria-label={`Live payout ladder, ${selected.length} picks, ${riskMode} risk`}>
                        <div className="keno-payout-ladder-head">
                            <span>LIVE PAYOUT LADDER</span>
                            <strong><span className={`keno-risk-dot ${riskMode.toLowerCase()}`} /> {riskMode} RISK · {selected.length} PICKS</strong>
                        </div>
                        <div className="keno-payout-ladder-rows">
                            {(liveDist?.outcomes || []).map(row => {
                                const current = row.hits === liveHits
                                return <div key={row.hits} className={`keno-payout-rung ${current ? 'current' : ''} ${row.multiplier > 0 ? 'paying' : 'empty'}`}>
                                    <span className="keno-rung-hits">{row.hits} <small>HIT{row.hits === 1 ? '' : 'S'}</small></span>
                                    <span className="keno-rung-track"><i style={{ '--rung-fill': `${Math.min(100, row.multiplier > 0 ? 26 + Math.log10(row.multiplier + 1) * 32 : 6)}%` }} /></span>
                                    <strong>{row.multiplier > 0 ? `${row.multiplier}×` : '—'}</strong>
                                    <em>{row.multiplier > 0 ? formatCredits(round2(stake * row.multiplier)) : 'No return'}</em>
                                </div>
                            })}
                        </div>
                    </section>
                    <div className="keno-grid" data-mobile-critical-surface>
                        {Array.from({ length: 40 }, (_, i) => i + 1).map(n => {
                            const isSel = selected.includes(n)
                            const isDr = drawAnim.includes(n)
                            const isHit = isSel && isDr
                            const isMiss = !isSel && isDr
                            const idx = isDr ? drawAnim.indexOf(n) : -1
                            return (
                                <button key={n}
                                    className={`${isSel ? 'selected' : ''} ${isDr ? 'drawn' : ''} ${isHit ? 'hit' : ''} ${isMiss ? 'miss' : ''}`}
                                    data-number={n}
                                    style={isDr ? { animationDelay: `${idx * 30}ms` } : undefined}
                                    aria-label={`Number ${n}${isHit ? ', hit' : isMiss ? ', miss' : isSel ? ', selected' : ''}`}
                                    onClick={() => toggle(n)}>{n}</button>
                            )
                        })}
                    </div>
                    <SimBetStrip rows={simFeed} title="Sim keno" />
                    {burstKey > 0 && session.history[0]?.profit > 0 && <Particles key={burstKey} count={16} color="#ffcf5a" />}
                    <ActionLockOverlay active={drawing} label="Drawing..." />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('keno')} />
            <DrawEducation game="keno" picks={selected.length} stake={stake} definition={definition} balance={balance} recentProfit={recentProfit} />
        </GameShell>
        </div>
    )
}
