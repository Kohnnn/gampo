// Stake-style Plinko on the shared shell with real canvas physics.
//
// QA v3 update: drops are non-blocking. The play button never disables on a
// running drop; rapid-fire spam works and each ball settles its own promise
// via the engine's `ballId`. Per-ball colour propagates so each ball keeps
// its own procedural visual treatment.

import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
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
    SimBetStrip,
    makeInitialSimBetRows,
    makeSimBetRow,
    prependSimBetRow,
    ROUND_EVENTS,
    useRoundMachine,
} from '../primitives'
import { useOriginalsPreloader } from '../../games/resources/useOriginalsPreloader'
import { useCancellableTimeouts } from '../../../utils/scheduling'
import { plinkoBackingSize } from './frameSize'
import { PLINKO_BALLS, plinkoSettlementRtp } from './plinkoRtp'
import { BIN_PAYOUTS, getBinColors } from './engine/constants.js'
import { acceptedResult, rejectedResult } from '../primitives/autoAccounting'
import {
    addPendingPlinkoDrop,
    hasSettledPlinkoDrop,
    markSettledPlinkoDrop,
    readPendingPlinkoDrops,
    removePendingPlinkoDrop,
} from './plinkoPendingRecovery'
import { readRaw } from '../../../utils/storage'
import { CREDIT_STORAGE_KEY } from '../../../context/CreditContext'
import EducationPanel from '../../EducationPanel'
import './plinko.css'
import { useGameBgm } from '../../../audio/useBgm'
import confetti from 'canvas-confetti'

// Engine code is lazy-loaded; per-row outcome data is fetched separately as
// static JSON only when the selected Plinko board needs it.
let enginePromise = null
function loadEngine() {
    if (!enginePromise) {
        enginePromise = import('./engine/PlinkoEngine.js').then(m => m.default)
    }
    return enginePromise
}

const ROW_OPTIONS = [8, 10, 12, 14, 16]
const RISK_OPTIONS = ['low', 'medium', 'high']
const QUICK_DROP_STAKE = 1
const DROP_INTERVAL_MS = 500
const DEFINITION = findGameDefinition('plinko') || { name: 'Plinko', category: 'Originals' }
// The target-bin model cannot supply physical RTP or edge.
const SHELL_DEFINITION = { ...DEFINITION, rtp: null, houseEdge: null }
const PHYSICAL_ODDS = { label: 'Physical landing odds unavailable. See Game Info for the Galton target-bin model.' }

function isPlinkoMotionReduced() {
    return typeof document !== 'undefined'
        && (document.documentElement?.classList.contains('gampo-reduce-motion')
            || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches))
}

function celebratePlinkoWin(multiplier) {
    if (isPlinkoMotionReduced() || typeof window === 'undefined' || typeof document === 'undefined') return
    confetti({
        particleCount: Math.min(130, 54 + Math.round(Number(multiplier || 0) * 3)),
        spread: 84,
        startVelocity: 46,
        origin: { x: 0.5, y: 0.62 },
        colors: ['#ffcf5a', '#9bf08a', '#6db7ff', '#ff7ab6'],
        disableForReducedMotion: true,
    })
}

// QA008: keep the canvas backing store equal to the rendered CSS box × clamped
// DPR, so the fixed 760×570 model art never drifts out of its frame.
function sizeCanvasToFrame(engine, canvas) {
    if (!engine || !canvas) return
    const rect = canvas.getBoundingClientRect?.()
    const size = plinkoBackingSize(rect?.width || canvas.clientWidth, rect?.height || canvas.clientHeight, window.devicePixelRatio)
    // A hidden or unlaid-out canvas reports 0×0; leave the buffer alone rather
    // than collapsing it to nothing.
    if (!size.width || !size.height) return
    if (canvas.width === size.width && canvas.height === size.height) return
    engine.handleResize?.()
}

const BALL_COLORS = {
    normal: '#ff4d4f',
    bronze: '#cd7f32',
    silver: '#bdc3c7',
    emerald: '#2ecc71',
    ruby: '#e74c3c',
    sapphire: '#3498db',
}
const BALL_TYPES = Object.fromEntries(PLINKO_BALLS.map(ball => [ball.id, {
    ...ball,
    color: BALL_COLORS[ball.id],
}]))

export function expectedReturn(payouts) {
    const n = payouts.length - 1
    return payouts.reduce((acc, m, k) => {
        let coeff = 1
        for (let j = 1; j <= k; j++) coeff *= (n - j + 1) / j
        return acc + (coeff / Math.pow(2, n)) * m
    }, 0)
}

export function plinkoReturn(betAmount, multiplier, cost) {
    const returnAmount = round2(betAmount * multiplier)
    return { returnAmount, profit: round2(returnAmount - cost) }
}


export default function PlinkoGame() {
    useGameBgm('plinko', 'idle')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('plinko')
    const session = useGameSession('plinko')
    const preloader = useOriginalsPreloader('plinko')

    const canvasRef = useRef(null)
    const mountedRef = useRef(false)
    const engineRef = useRef(null)
    // Each ball keeps its resolver and selected outcome until it settles.
    const settleByIdRef = useRef(new Map())
    const lastBigWinAtRef = useRef(0)
    const simSeqRef = useRef(0)
    const latestQuickDropRef = useRef(0)

    const [risk, setRisk] = useState('medium')
    const [rows, setRows] = useState(12)
    const [ballType, setBallType] = useState('normal')
    const [activeDrops, setActiveDrops] = useState(0)
    const [quickDropStatus, setQuickDropStatus] = useState('')
    const boardRef = useRef(null)
    // Bring the board into view when balls are in flight (mobile reachability).
    useScrollActionIntoView(boardRef, activeDrops > 0, [activeDrops > 0], { block: 'nearest' })
    const [lastBet, setLastBet] = useState(null)
    const [selectedBet, setSelectedBet] = useState(5)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [highlightBin, setHighlightBin] = useState(null)
    const [hitPopup, setHitPopup] = useState(null)
    const [impactRipples, setImpactRipples] = useState([])
    const [payouts, setPayouts] = useState(null)
    const [binColors, setBinColors] = useState(null)
    const [engineReady, setEngineReady] = useState(false)
    const [toast, setToast] = useState(null)
    const [simFeed, setSimFeed] = useState(() => makeInitialSimBetRows('plinko', { count: 12, cap: 14 }))
    const { schedule } = useCancellableTimeouts()

    // Wave 2 lightweight machine. Emits round-start on each drop and
    // round-result on each ball settlement; sim feed and physics flow
    // unchanged.
    const machine = useRoundMachine({})

    // 2026-06-11: keep the sim-drops feed alive even when the player is idle, so
    // the board always feels busy. A new simulated drop ticks in every ~2.4–4s.
    useEffect(() => {
        let timer = null
        const schedule = () => {
            // gampo:allow-math-random-visual — visual drop cadence jitter only; settle is keyed by per-ball id.
            const delay = 2400 + Math.random() * 1600
            timer = window.setTimeout(() => {
                simSeqRef.current += 1
                setSimFeed(prev => prependSimBetRow(prev, makeSimBetRow('plinko', {
                    seed: `plinko-idle:${simSeqRef.current}:${Date.now()}`,
                }), 14))
                schedule()
            }, delay)
        }
        schedule()
        return () => { if (timer) window.clearTimeout(timer) }
    }, [])

    useEffect(() => {
        if (!canvasRef.current) return
        const pendingDrops = settleByIdRef.current
        let cancelled = false
        let resizeObserver = null
        let dprQuery = null
        let dprCleanup = null
        let lastPegPingAt = 0
        function armDpr() {
            if (typeof window.matchMedia !== 'function') return
            dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
            dprQuery.addEventListener?.('change', onDprChange)
            dprCleanup = () => dprQuery?.removeEventListener?.('change', onDprChange)
        }
        // A DPR change (drag to another display, browser zoom) re-reads the new
        // ratio before resizing, then re-arms the query so it can fire again.
        const onDprChange = () => {
            sizeCanvasToFrame(engineRef.current, canvasRef.current)
            dprCleanup?.()
            armDpr()
        }
        mountedRef.current = true
        // QA033: recover any accepted drops persisted before a reload or
        // browser restart. Each drop settles once on its committed Galton
        // target tuple and is cleared so reentry never double-credits.
        const recoveredDrops = readPendingPlinkoDrops()
        if (recoveredDrops.length > 0) {
            const unsettledDrops = []
            for (const drop of recoveredDrops) {
                if (hasSettledPlinkoDrop(drop.id)) {
                    removePendingPlinkoDrop(drop.id)
                } else {
                    unsettledDrops.push(drop)
                }
            }
            for (let i = 0; i < unsettledDrops.length; i += 1) {
                const drop = unsettledDrops[i]
                const remainingStake = unsettledDrops.slice(i + 1).reduce((sum, item) => sum + item.cost, 0)
                const mult = Number((drop.multiplier * drop.ballBonus).toFixed(4))
                const { returnAmount, profit } = plinkoReturn(drop.betAmount, mult, drop.cost)
                if (returnAmount > 0) addWinnings(returnAmount, 'Plinko return')
                const storedCredits = Number(readRaw(CREDIT_STORAGE_KEY, NaN))
                const balanceBeforeRound = Number.isFinite(storedCredits)
                    ? round2(Math.max(drop.cost, storedCredits + remainingStake - profit))
                    : undefined
                session.record({
                    id: drop.id,
                    label: `${mult.toFixed(2)}× bin ${drop.binIndex}`,
                    profit,
                    betAmount: drop.cost,
                    multiplier: mult,
                    meta: {
                        rows: drop.rows,
                        risk: drop.risk,
                        ballType: drop.ballType,
                        binIndex: drop.binIndex,
                        recovered: true,
                        ...(balanceBeforeRound !== undefined ? { balanceBeforeRound } : {}),
                    },
                })
                markSettledPlinkoDrop(drop.id)
                removePendingPlinkoDrop(drop.id)
            }
        }
        loadEngine().then(async PlinkoEngine => {
            if (cancelled) return
            const engine = new PlinkoEngine(canvasRef.current, {
                rowCount: rows,
                riskLevel: risk,
                betAmount: 1,
                onBallEnterBin: ({ ballId, binIndex, payout }) => {
                    const pending = pendingDrops.get(ballId)
                    if (pending) {
                        pendingDrops.delete(ballId)
                        pending.settle({ binIndex, multiplier: payout.multiplier })
                    }
                    if (!mountedRef.current) return
                    setHighlightBin(binIndex)
                    setHitPopup({ id: `${ballId}-${Date.now()}`, binIndex, multiplier: payout.multiplier })
                    const impactId = `${ballId}-impact-${Date.now()}`
                    setImpactRipples(prev => [...prev.slice(-3), { id: impactId, binIndex }])
                    schedule(() => setHighlightBin(null), 800)
                    schedule(() => setHitPopup(null), 1100)
                    schedule(() => setImpactRipples(prev => prev.filter(ripple => ripple.id !== impactId)), 720)
                },
                onPegHit: () => {
                    // Keep the board's bounce pings musical without flooding
                    // the shared audio bus when a ball grazes two pins in one
                    // frame.
                    const now = Date.now()
                    if (now - lastPegPingAt < 42) return
                    lastPegPingAt = now
                    playSound('tick')
                },
                onBalanceChange: () => { },
            })
            engine.start()
            engineRef.current = engine
            // Wait briefly for the active row outcomes table so the very first
            // drop uses a valid precomputed drop X rather than fallback center.
            if (engine.outcomesReadyPromise) {
                await Promise.race([
                    engine.outcomesReadyPromise,
                    new Promise(resolve => window.setTimeout(resolve, 1500)),
                ])
            }
            if (cancelled) return
            // QA008: the backing store is sized from the rendered box, so it has
            // to follow the frame (rotation, window resize, panel reflow) and
            // DPR changes. Without this the buffer kept its mount size and the
            // board drifted out of its CSS frame.
            sizeCanvasToFrame(engine, canvasRef.current)
            if (typeof ResizeObserver !== 'undefined' && canvasRef.current) {
                resizeObserver = new ResizeObserver(() => sizeCanvasToFrame(engine, canvasRef.current))
                resizeObserver.observe(canvasRef.current)
            }
            armDpr()
            setPayouts(BIN_PAYOUTS[rows][risk])
            setBinColors(getBinColors(rows))
            setEngineReady(true)
        })
        return () => {
            cancelled = true
            mountedRef.current = false
            if (resizeObserver) resizeObserver.disconnect()
            resizeObserver = null
            if (dprCleanup) dprCleanup()
            dprCleanup = null
            dprQuery = null
            if (engineRef.current) engineRef.current.stop()
            engineRef.current = null
            // Preserve the navigation payout rule: pending drops use the
            // captured target, not an as-yet-unknown physical landing.
            for (const [ballId, pending] of pendingDrops) {
                pendingDrops.delete(ballId)
                pending.settle({ binIndex: pending.binIndex, multiplier: pending.multiplier, background: true })
            }
        }
    }, [])

    useEffect(() => {
        const engine = engineRef.current
        if (!engine) return
        engine.updateRowCount(rows)
        engine.updateRiskLevel(risk)
        loadEngine().then(() => {
            setPayouts(BIN_PAYOUTS[rows][risk])
            setBinColors(getBinColors(rows))
        })
    }, [rows, risk])

    // Keep the selected procedural ball style as the engine-wide default.
    useEffect(() => {
        const engine = engineRef.current
        if (!engine) return
        const ball = BALL_TYPES[ballType]
        engine.updateBallStyle(ball.color)
    }, [ballType])

    // Admission is synchronous. A manual caller can also wait for the landing;
    // timed drops settle through the same per-ball map without waiting.
    const startDrop = useCallback((betAmount, resolve, quick = false) => {
        const engine = engineRef.current
        if (!engine || !payouts) return false
        const numericBet = Number(betAmount)
        if (!Number.isFinite(numericBet) || numericBet <= 0) return false
        const ball = BALL_TYPES[ballType]
        const cost = round2(numericBet * ball.cost)
        if (!Number.isFinite(cost) || cost <= 0) return false
        if (!placeBet(cost, 'Plinko')) {
            if (!quick) showToast('error', 'Not enough credits', `Need ${formatCredits(cost)}`)
            return false
        }
        setLastBet(numericBet)
        setActiveDrops(n => n + 1)
        playSound('tick')
        sfx.play('click')

        // Galton walk to determine the bin via fair RNG.
        let binIndex = 0
        for (let i = 0; i < rows; i++) {
            const { roll } = nextRoll('plinko')
            if (roll >= 0.5) binIndex += 1
        }

        engine.updateBetAmount(numericBet)
        const droppedBall = engine.dropBall(binIndex, ballType, { color: ball.color })
        const ballId = droppedBall.id
        const roundId = crypto.randomUUID()
        addPendingPlinkoDrop({
            id: roundId,
            betAmount: numericBet,
            cost,
            ballType,
            ballBonus: ball.bonus,
            rows,
            risk,
            binIndex,
            multiplier: payouts[binIndex],
            createdAt: Date.now(),
        })

        // Lightweight Wave 2 round events: start + lock at drop time. The
        // result event fires at bucket-hit settlement below.
        machine.start([
            { index: 0, type: ROUND_EVENTS.ROUND_START, payload: { ballId, rows, risk, ballType, betAmount: numericBet }, at: 0 },
            { index: 1, type: ROUND_EVENTS.INPUT_LOCK, payload: { ballId }, at: 0 },
            { index: 2, type: ROUND_EVENTS.BET_ACCEPTED, payload: { betAmount: cost, ballId }, at: 0 },
        ], { autoFinish: false })

        let settled = false
        const settle = ({ binIndex: bi, multiplier: rawMult, cancelled, background = false }) => {
            // Engine emits cancelled events when row count changes mid-flight.
            if (cancelled) {
                removePendingPlinkoDrop(roundId)
                setActiveDrops(n => Math.max(0, n - 1))
                resolve?.({ profit: 0 })
                return
            }
            if (settled || hasSettledPlinkoDrop(roundId)) {
                removePendingPlinkoDrop(roundId)
                resolve?.({ profit: 0 })
                return
            }
            settled = true
            const mult = Number((rawMult * ball.bonus).toFixed(4))

            const { returnAmount, profit } = plinkoReturn(numericBet, mult, cost)
            if (returnAmount > 0) addWinnings(returnAmount, 'Plinko return')
            let otherInFlightStake = 0
            for (const [otherId, entry] of settleByIdRef.current) {
                if (otherId !== ballId && Number.isFinite(entry?.cost)) otherInFlightStake += entry.cost
            }
            const storedCredits = Number(readRaw(CREDIT_STORAGE_KEY, NaN))
            const balanceBeforeRound = Number.isFinite(storedCredits)
                ? round2(Math.max(cost, storedCredits + otherInFlightStake - profit))
                : undefined
            session.record({
                id: roundId,
                label: `${mult.toFixed(2)}× bin ${bi}`,
                profit, betAmount: cost, multiplier: mult,
                meta: { rows, risk, ballType, binIndex: bi, ...(balanceBeforeRound !== undefined ? { balanceBeforeRound } : {}) },
            })
            markSettledPlinkoDrop(roundId)
            removePendingPlinkoDrop(roundId)
            if (background) {
                resolve?.({ profit })
                return
            }
            const now = Date.now()
            if (rawMult >= 15 && profit > 0 && now - lastBigWinAtRef.current > 4500) {
                lastBigWinAtRef.current = now
                playSound('bigwin')
                setBigWin({ trigger: now, profit, multiplier: mult })
                celebratePlinkoWin(mult)
            } else {
                playSound(profit > 0 ? 'win' : profit === 0 ? 'click' : 'loss')
            }
            sfx.play(profit > 0 ? 'win' : 'lose')
            machine.finish({ won: profit > 0, profit, multiplier: mult, binIndex: bi })
            setToast({
                kind: profit > 0 ? 'win' : profit === 0 ? 'push' : 'lose',
                multiplier: mult,
                amount: profit,
                message: `Plinko bin ${bi}`,
            })
            showToast(profit > 0 ? 'win' : profit === 0 ? 'bet' : 'loss', `Plinko ${mult.toFixed(2)}×`, `${profit > 0 ? '+' : ''}${formatCredits(profit)}`)
            simSeqRef.current += 1
            setSimFeed(prev => prependSimBetRow(prev, makeSimBetRow('plinko', {
                seed: `plinko:${simSeqRef.current}:${rows}:${risk}:${bi}:${mult}`,
            }), 14))
            setActiveDrops(n => Math.max(0, n - 1))
            resolve?.({ profit })
        }
        settleByIdRef.current.set(ballId, { settle, binIndex, multiplier: payouts[binIndex], cost, roundId })
        return true
    }, [payouts, ballType, rows, risk, placeBet, addWinnings, playSound, sfx, showToast, session, machine])

    const performPlay = useCallback(({ betAmount, mode }) => new Promise(resolve => {
        const auto = mode === 'auto'
        const accepted = startDrop(betAmount, auto ? undefined : resolve)
        if (!accepted) {
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        if (auto) resolve(acceptedResult(0))
    }), [startDrop])

    // Keep each requested slot on its original cadence. A return can make a
    // later slot affordable even after a refusal; only wallet admissions count.
    const quickDrop = useCallback(count => {
        const id = ++latestQuickDropRef.current
        let attempted = 0
        let accepted = 0
        const tick = () => {
            if (startDrop(QUICK_DROP_STAKE, undefined, true)) accepted += 1
            attempted += 1
            if (id === latestQuickDropRef.current) {
                setQuickDropStatus(`Latest quick drop: ${accepted} of ${count} accepted · ${attempted - accepted} not accepted · ${count - attempted} queued`)
            }
            if (attempted < count) schedule(tick, DROP_INTERVAL_MS)
        }
        tick()
    }, [startDrop, schedule])

    const lastResult = session.history[0]
    const lastMultiplier = lastResult?.multiplier ?? null
    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const ball = BALL_TYPES[ballType]
    // Use the actual per-bin credit rule, but model the target distribution:
    // the engine can land a ball in a different bin than the walk selected.
    const quote = useMemo(() => plinkoSettlementRtp({
        rows,
        risk,
        betAmount: selectedBet,
        ballId: ballType,
    }), [rows, risk, selectedBet, ballType])

    return (
        <GameShell
            definition={SHELL_DEFINITION}
            balance={balance}
            odds={PHYSICAL_ODDS}
            accent="#ffcf5a"
            backdrop="/assets/games/backdrops/backdrop-felt-navy.png"
            variant="stake"
            primaryStage
            secondary={
                <>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <SimBetStrip rows={simFeed} title="Sim drops" />
                    <EducationPanel
                        definition={DEFINITION}
                        betAmount={quote?.cost ?? selectedBet * ball.cost}
                        winProbability={quote?.settlementWinChance}
                        // QA007: Plinko's payout is a discrete distribution with
                        // partial returns (0.5x), so bankrollRisk's binary
                        // win/lose-stake model does not describe it. Passing the
                        // distribution suppresses that inapplicable risk figure,
                        // exactly as EducationPanel already does for other slots.
                        expectedGrossMultiplier={quote?.settlementRtp}
                        effectiveRtp={quote?.settlementRtp}
                        rtpLabel="Galton model RTP"
                        rtpNote={quote
                            ? `${rows} rows · ${risk} risk · ${ball.name} ball: cost ${formatCredits(quote.cost)}; modeled gross ${formatCredits(quote.expectedReturnGc)} and net ${formatCredits(quote.expectedProfitGc)} per ball after payout rounding. Win means credited return strictly above accepted ball cost (break-even push chance ${(quote.pushChance * 100).toFixed(2)}% and partial returns excluded). These odds use the Galton target bins; completed animations pay the physical landing, which may differ from the target.`
                            : undefined}
                        balance={balance}
                        recentProfit={recentProfit}
                    />
                </>
            }
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    ticketStake={({ betAmount: amt }) => round2((Number(amt) || 0) * ball.cost)}
                    runningRound={!engineReady}
                    actionLabel={engineReady ? 'Drop Ball' : 'Loading…'}
                    onPlay={performPlay}
                    lastBet={lastBet}
                    onStakeChange={setSelectedBet}
                    autoIntervalMs={DROP_INTERVAL_MS}
                    autoTimeoutMs={6000}
                >
                    <div className="bp-section">
                        <label className="bp-label">Rows</label>
                        <div className="bp-row">
                            {ROW_OPTIONS.map(r => (
                                <button key={r} className={`bp-bet-btn ${rows === r ? 'active' : ''}`} disabled={activeDrops > 0} onClick={() => setRows(r)}>{r}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label">Risk</label>
                        <div className="bp-row">
                            {RISK_OPTIONS.map(r => (
                                <button key={r} className={`bp-bet-btn ${risk === r ? 'active' : ''}`} disabled={activeDrops > 0} onClick={() => setRisk(r)}>{r}</button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label">Ball ({ball.name} · {ball.cost}× cost / {ball.bonus}× payout)</label>
                        <div className="plinko-ball-grid">
                            {Object.values(BALL_TYPES).map(b => (
                                <button
                                    key={b.id}
                                    className={`plinko-ball-chip ${ballType === b.id ? 'active' : ''}`}
                                    title={`${b.name} · cost ${b.cost}× · bonus ${b.bonus}×`}
                                    onClick={() => setBallType(b.id)}
                                >
                                    <span className="plinko-ball-swatch" style={{ '--ball-color': b.color }} aria-label={`${b.name} ball`} />
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-bal-line"><span>Model gross (selected bet)</span><strong>{quote ? formatCredits(quote.expectedReturnGc) : '—'}</strong></div>
                    <div className="bp-section">
                        <label className="bp-label">Quick drop · {formatCredits(QUICK_DROP_STAKE * ball.cost)} per ball · {DROP_INTERVAL_MS} ms apart</label>
                        <div className="bp-row">
                            <button className="bp-bet-btn" type="button" disabled={!engineReady} onClick={() => quickDrop(5)}>+5</button>
                            <button className="bp-bet-btn" type="button" disabled={!engineReady} onClick={() => quickDrop(10)}>+10</button>
                            <button className="bp-bet-btn" type="button" disabled={!engineReady} onClick={() => quickDrop(25)}>+25</button>
                        </div>
                        {quickDropStatus && <div className="bp-bal-line" role="status">{quickDropStatus}</div>}
                    </div>
                    <div className="bp-bal-line"><span>In flight</span><strong>{activeDrops}</strong></div>
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay
                        stats={session.stats}
                        definition={SHELL_DEFINITION}
                        aggregateRtpNote="Observed RTP combines past drops across stakes, ball types, rows and risks. Physical RTP is unavailable. See Game Info for the Galton target-bin model."
                    />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame maxWidth={920} loading={!preloader.ready || !engineReady} className="plinko-stage-frame gs-primary-stage">
                <div className="plinko-stage" ref={boardRef}>
                    <div className="plinko-board-viewport">
                        <div className="plinko-canvas-wrap" data-mobile-critical-surface>
                            <div className="plinko-drop-nozzle" aria-hidden="true">
                                <span className="plinko-nozzle-ring" />
                                <span className="plinko-nozzle-light" />
                                <span className="plinko-nozzle-label">DROP ZONE</span>
                            </div>
                            <span className="plinko-guidance-beam" aria-hidden="true" />
                            <canvas ref={canvasRef} className="plinko-canvas" />
                            {impactRipples.map(ripple => (
                                <span
                                    key={ripple.id}
                                    className="plinko-impact-ripple"
                                    aria-hidden="true"
                                    style={{ '--ripple-x': `${((ripple.binIndex + 0.5) / (payouts?.length || 1)) * 100}%` }}
                                >
                                    <span />
                                </span>
                            ))}
                            {hitPopup && payouts && (
                                <span
                                    key={hitPopup.id}
                                    className="plinko-hit-popup"
                                    style={{ '--popup-bin': hitPopup.binIndex, '--popup-count': payouts.length }}
                                >
                                    +{Number(hitPopup.multiplier).toFixed(2)}×
                                </span>
                            )}
                            {payouts && binColors && (
                                <div className="plinko-bins" style={{ '--bins': payouts.length }}>
                                    {payouts.map((m, i) => (
                                        <div
                                            key={i}
                                            className={`plinko-bin-chip ${i === highlightBin ? 'hit' : ''} ${m >= 10 ? 'heat-jackpot' : m >= 2 ? 'heat-hot' : 'heat-cool'}`}
                                            style={{ background: binColors.background[i], boxShadow: `0 4px 0 ${binColors.shadow[i]}` }}
                                        >
                                            {m}{m < 100 ? '×' : ''}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                    <div className="plinko-meta">
                        <MultiplierBadge label="Last" value={Number(lastMultiplier) || 0} state={(lastResult?.profit ?? 0) > 0 ? 'win' : 'idle'} size="sm" />
                        <span className="plinko-meta-item"><em>Rows</em><strong>{rows}</strong></span>
                        <span className="plinko-meta-item"><em>Risk</em><strong>{risk}</strong></span>
                        <span className="plinko-meta-item"><em>In flight</em><strong>{activeDrops}</strong></span>
                    </div>
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                    <ActionLockOverlay active={!engineReady} label="Loading..." />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('plinko')} />
        </GameShell>
    )
}
