// Stake/Rainbet-style Crash game built on the shared shell.
// Player picks an auto-cashout target. Multiplier rises until the round busts.
// If the player cashes out before the bust, profit = bet × multiplier - bet.
// House edge baked into the bust distribution (1% house edge approximation).
//
// Visuals: canvas chart with rocket/exhaust sprites + explosion GIF on crash.
// A small simulated "other players" strip is sampled per round.

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, clamp, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { useTremor, triggerTremor } from '../../../utils/tremor'
import { useSettings } from '../../../hooks/useSettings'
import { useCancellableTimeouts } from '../../../utils/scheduling'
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
import { Particles } from '../../fx'
import EducationPanel from '../../EducationPanel'
import CrashChart from './CrashChart'
import { rollCrashMultiplier } from './crashMath'
import './crash.css'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import { useGameBgm } from '../../../audio/useBgm'
import confetti from 'canvas-confetti'

const HOUSE_EDGE = 0.01
const TARGET_PRESETS = [1.25, 1.5, 2, 3, 5, 10, 25, 50, 100]
const BETTING_OPEN_MS = 3500

function celebrateCrashWin(reduceMotion, multiplier) {
    if (reduceMotion || typeof window === 'undefined' || typeof document === 'undefined') return
    confetti({
        particleCount: Math.min(110, 48 + Math.round(Number(multiplier || 0) * 4)),
        spread: 76,
        startVelocity: 42,
        origin: { x: 0.5, y: 0.56 },
        colors: ['#ff7ab6', '#9bf08a', '#6db7ff', '#ffcf5a'],
        disableForReducedMotion: true,
    })
}

// Time → multiplier curve, Rainbet-style. Slow ease-in for first 5s
// (~1.07× per second) then accelerates (~1.10× per second) so big rounds
// build tension faster.
function multiplierAt(t) {
    if (t <= 0) return 1
    if (t < 5) return Math.pow(1.07, t)
    return Math.pow(1.07, 5) * Math.pow(1.10, t - 5)
}

export function resolveCrashVisibilityRecovery({ multiplier, bust, autoTarget, alreadyCashed }) {
    const shouldAutoCash = !alreadyCashed && autoTarget > 1.0 && bust >= autoTarget && multiplier >= autoTarget
    const hasBusted = multiplier >= bust
    return { shouldAutoCash, hasBusted }
}

// Inverse of multiplierAt. Used to bake a deterministic event timeline
// when we know the bust target up front.
function solveBustTimeSec(bust) {
    if (bust <= 1) return 0
    const fiveSecPeak = Math.pow(1.07, 5)
    if (bust <= fiveSecPeak) {
        return Math.log(bust) / Math.log(1.07)
    }
    return 5 + Math.log(bust / fiveSecPeak) / Math.log(1.10)
}

const SIM_NAMES = ['Lyra', 'Reno', 'Kaia', 'Ozzy', 'Nia', 'Vex', 'Mika', 'Juno', 'Sable', 'Rune', 'Pixie', 'Quark', 'Tess', 'Echo', 'Wynn', 'Zev', 'Mira', 'Lev', 'Kit', 'Rhea', 'Bex', 'Cy', 'Dax', 'Fenn', 'Gio', 'Hux', 'Indi', 'Jax', 'Kol', 'Lux', 'Moss', 'Nox', 'Oda', 'Pia', 'Roux', 'Sol', 'Taj', 'Uma', 'Vance', 'Wren']
const SIM_COLORS = ['#ff7ab6', '#6db7ff', '#ffcf5a', '#9bf08a', '#c08bff', '#ff9457', '#5be0d4', '#41d6ff', '#ffe680', '#7bd389']

// Wave 28 / 2026-06-11: bigger sim crowd (18–30 players) with persona biases.
//
// Everything in here is set dressing for the player strip. `bust` is the REAL
// nextRoll-derived bust point passed in by the caller; these fake players only
// compare their fake target against it to decide whether to render as cashed.
// No value produced below reaches the local player's stake, profit, or payout.
function simulatePlayers(bust) {
    // gampo:allow-math-random-sim — how many fake bettors to render this round.
    const n = 18 + Math.floor(Math.random() * 13)
    // Unique names: shuffle the pool and take the first n (pool is large enough).
    const namePool = [...SIM_NAMES]
    for (let i = namePool.length - 1; i > 0; i -= 1) {
        // gampo:allow-math-random-sim — name-pool shuffle for fake bettor display names.
        const j = Math.floor(Math.random() * (i + 1))
        ;[namePool[i], namePool[j]] = [namePool[j], namePool[i]]
    }
    const out = []
    for (let i = 0; i < n; i++) {
        // Persona bias: roughly 30% cautious (low target), 50% mid, 15% gambler, 5% whale.
        // gampo:allow-math-random-sim — picks which fake persona band this bettor displays as.
        const r = Math.random()
        let target
        // gampo:allow-math-random-sim — fake cautious-persona cashout target for display (1.2-2.0).
        if (r < 0.3) target = 1.2 + Math.random() * 0.8
        // gampo:allow-math-random-sim — fake mid-persona cashout target for display (1.8-5.0).
        else if (r < 0.8) target = 1.8 + Math.random() * 3.2
        // gampo:allow-math-random-sim — fake gambler-persona cashout target for display (4-16).
        else if (r < 0.95) target = 4 + Math.random() * 12
        // gampo:allow-math-random-sim — fake whale-persona cashout target for display (12-52).
        else target = 12 + Math.random() * 40
        // Bet sizes vary by persona too (rough proxy via target band). Display-only numbers.
        // gampo:allow-math-random-sim — fake cautious-persona bet size shown in the player strip.
        const bet = r < 0.3 ? Math.round((1 + Math.random() * 9) * 100) / 100
            // gampo:allow-math-random-sim — fake mid-persona bet size shown in the player strip.
            : r < 0.8 ? Math.round((2 + Math.random() * 28) * 100) / 100
                // gampo:allow-math-random-sim — fake gambler-persona bet size shown in the strip.
                : r < 0.95 ? Math.round((10 + Math.random() * 60) * 100) / 100
                    // gampo:allow-math-random-sim — fake whale-persona bet size shown in the strip.
                    : Math.round((50 + Math.random() * 250) * 100) / 100
        const cashed = bust >= target
        out.push({
            // gampo:allow-math-random-id — React key for a fake player row, never persisted.
            id: `${i}-${Math.random().toString(16).slice(2, 6)}`,
            name: namePool[i % namePool.length],
            color: SIM_COLORS[i % SIM_COLORS.length],
            bet, target: Number(target.toFixed(2)), cashed, cashedAt: cashed ? Number(target.toFixed(2)) : 0,
        })
    }
    return out
}

const CrashSideRail = memo(function CrashSideRail({ players, phase, stepMultiplier }) {
    return (
        <aside className="crash-side-rail" aria-label="Simulated bot players — not real users">
            <div className="crash-rail-head">
                <span>Bots · Simulated</span>
                <strong>{players.length}</strong>
            </div>
            <ul>
                {players.map(p => {
                    const liveCashed = (phase === 'running' || phase === 'cashed') && p.cashed && stepMultiplier >= p.target
                    const isBetting = phase === 'betting'
                    const state = isBetting ? 'pending' : liveCashed ? 'cashed' : phase === 'crashed' ? (p.cashed ? 'cashed' : 'busted') : 'flying'
                    return (
                        <li key={p.id} className={state}>
                            <span className="crash-rail-dot" style={{ background: p.color }} />
                            <span className="crash-rail-name">{p.name}</span>
                            <span className="crash-rail-bet">{p.bet.toFixed(2)}</span>
                            <span className="crash-rail-target">@{p.target.toFixed(2)}×</span>
                            <strong>
                                {isBetting ? 'queued'
                                    : state === 'cashed' ? `+${(p.bet * (p.cashedAt - 1)).toFixed(2)}`
                                    : state === 'busted' ? `-${p.bet.toFixed(2)}`
                                    : 'in play'}
                            </strong>
                        </li>
                    )
                })}
            </ul>
        </aside>
    )
})

export default function CrashGame() {
    const definition = findGameDefinition('crash') || { name: 'Crash', category: 'Originals' }
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('crash')
    const session = useGameSession('crash')
    const preloader = useOriginalsPreloader('crash')

    const [phase, setPhase] = useState('idle')
    const [multiplier, setMultiplier] = useState(1)
    const [elapsed, setElapsed] = useState(0)
    const [target, setTarget] = useState(2)
    const [betMode, setBetMode] = useState('single')
    const [slotBStake, setSlotBStake] = useState(5)
    const [slotBTarget, setSlotBTarget] = useState(10)
    const [dualSlots, setDualSlots] = useState({ A: null, B: null })
    const [crashedAt, setCrashedAt] = useState(null)
    const [cashedAt, setCashedAt] = useState(null)
    const [missedAt, setMissedAt] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [burstKey, setBurstKey] = useState(0)
    const { reduceMotion } = useSettings()
    const [lastBet, setLastBet] = useState(null)
    const [players, setPlayers] = useState(() => simulatePlayers(2.2))
    const [bettingMs, setBettingMs] = useState(0)
    const [, setPendingBet] = useState(null)
    const [toast, setToast] = useState(null)

    const tickRef = useRef(null)
    const startTsRef = useRef(0)
    const bustRef = useRef(0)
    const settleRef = useRef(null)
    const cashoutRef = useRef(null)
    const stakeRef = useRef(0)
    const screenRef = useTremor()
    const lastTickMultRef = useRef(1)
    const bettingDeadlineRef = useRef(0)
    const bettingTickRef = useRef(null)
    const dualRoundRef = useRef(null)
    const pendingResolveRef = useRef(null)
    const targetRef = useRef(target)
    const cashRoundRef = useRef(null)
    targetRef.current = target
    const { schedule, cancelAll } = useCancellableTimeouts()
    const crashBgmMode = phase === 'running' && multiplier >= 5 ? 'bonus' : 'idle'
    useGameBgm('crash', crashBgmMode)

    // Wave 2 deterministic round machine. Crash drives the multiplier
    // through pre-baked events: betting countdown, ramp checkpoints, bust
    // marker, result. The 60fps rAF still drives smooth multiplier
    // animation on top of the event timeline so the chart stays smooth.
    const handleEvent = useCallback((ev) => {
        if (!ev) return
        switch (ev.type) {
            case ROUND_EVENTS.ANIMATION_CHECKPOINT:
                if (ev.payload?.kind === 'tick') sfx.play('tick')
                break
            case ROUND_EVENTS.ROUND_RESULT: {
                const { kind, profit, multiplier: m } = ev.payload || {}
                if (kind === 'cashed') {
                    setToast({ kind: 'cashout', amount: profit, multiplier: m, message: 'Cashed out' })
                    sfx.play('cashout')
                } else if (kind === 'bust') {
                    setToast({ kind: 'lose', amount: -Math.abs(profit), message: `Crashed ${m.toFixed(2)}x` })
                    sfx.play('lose')
                }
                break
            }
            default:
                break
        }
    }, [sfx])
    const machine = useRoundMachine({ onEvent: handleEvent })

    useEffect(() => () => {
        if (tickRef.current) window.cancelAnimationFrame(tickRef.current)
        if (bettingTickRef.current) window.cancelAnimationFrame(bettingTickRef.current)
        if (dualRoundRef.current?.raf) window.cancelAnimationFrame(dualRoundRef.current.raf)
    }, [])

    // QA v4: visibility recovery. Browsers throttle requestAnimationFrame to
    // ~1Hz when the tab is backgrounded. Without this, returning to the tab
    // mid-round leaves the multiplier stuck. Check auto-cashout before bust so
    // a winning target reached while backgrounded is never forfeited.
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState !== 'visible') return
            if (phase !== 'running' || !settleRef.current) return
            const t = (performance.now() - startTsRef.current) / 1000
            const m = multiplierAt(t)
            const { shouldAutoCash, hasBusted } = resolveCrashVisibilityRecovery({
                multiplier: m,
                bust: bustRef.current,
                autoTarget: targetRef.current,
                alreadyCashed: Boolean(cashoutRef.current),
            })
            if (shouldAutoCash) {
                cashRoundRef.current?.(targetRef.current)
            }
            if (hasBusted) {
                setMultiplier(bustRef.current)
                setCrashedAt(bustRef.current)
                if (cashoutRef.current) {
                    setMissedAt(bustRef.current)
                    playSound('explode')
                    settleRef.current = null
                    cashRoundRef.current = null
                    if (tickRef.current) { window.cancelAnimationFrame(tickRef.current); tickRef.current = null }
                    schedule(() => setPhase('idle'), 2200)
                    const cashedProfit = cashoutRef.current.profit
                    cashoutRef.current = null
                    const pendingResolve = pendingResolveRef.current
                    pendingResolveRef.current = null
                    pendingResolve?.({ profit: cashedProfit })
                } else {
                    settleRef.current?.({ cashed: false, effective: bustRef.current, profit: -stakeRef.current })
                }
            }
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => document.removeEventListener('visibilitychange', onVisible)
    }, [phase, playSound, schedule])

    // Dual mode runs one shared flight while keeping two independent tickets.
    // Each ticket has its own stake, target, cashout state, and payout.
    const performDualPlay = ({ betAmount }) => new Promise(resolve => {
        if (phase === 'running' || phase === 'cashed' || phase === 'betting') { resolve(notAdmittedResult('in-round')); return }
        const slots = [
            { id: 'A', stake: clamp(Number(betAmount) || 0, 0.01, 10000), target: clamp(Number(target) || 1.01, 1.01, 1000) },
            { id: 'B', stake: clamp(Number(slotBStake) || 0, 0.01, 10000), target: clamp(Number(slotBTarget) || 1.01, 1.01, 1000) },
        ]
        const totalStake = round2(slots.reduce((sum, slot) => sum + slot.stake, 0))
        if (!placeBet(totalStake, 'Crash Dual Bet')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(totalStake)}`)
            resolve(rejectedResult('insufficient-funds')); return
        }
        cancelAll()
        const { roll } = nextRoll('crash')
        const bust = rollCrashMultiplier(roll)
        const round = { slots, bust, resolve, startTs: 0, raf: null, settled: false }
        dualRoundRef.current = round
        setLastBet(totalStake)
        setPlayers(simulatePlayers(bust))
        setDualSlots({ A: { ...slots[0], status: 'armed', cashedAt: null }, B: { ...slots[1], status: 'armed', cashedAt: null } })
        setCrashedAt(null); setCashedAt(null); setMissedAt(null); setMultiplier(1); setElapsed(0); setToast(null)
        setPhase('betting')
        bettingDeadlineRef.current = performance.now() + BETTING_OPEN_MS
        setBettingMs(BETTING_OPEN_MS)
        playSound('tick'); sfx.play('click')

        const settleDual = () => {
            if (round.settled) return
            round.settled = true
            if (round.raf) { window.cancelAnimationFrame(round.raf); round.raf = null }
            const totalProfit = round2(round.slots.reduce((sum, slot) => sum + (slot.cashoutAt ? slot.profit : -slot.stake), 0))
            const cashed = round.slots.filter(slot => slot.cashoutAt)
            session.record({
                id: crypto.randomUUID(),
                label: cashed.length ? `Dual cashout ${cashed.map(slot => `${slot.id} ${slot.cashoutAt.toFixed(2)}×`).join(' · ')}` : `Dual bust ${round.bust.toFixed(2)}×`,
                profit: totalProfit,
                betAmount: totalStake,
                multiplier: cashed.length ? Math.max(...cashed.map(slot => slot.cashoutAt)) : 0,
                meta: { bust: round.bust, slots: round.slots.map(slot => ({ id: slot.id, stake: slot.stake, target: slot.target, cashedAt: slot.cashoutAt })) },
            })
            if (totalProfit > 0) playSound('win'); else playSound('explode')
            showToast(totalProfit >= 0 ? 'win' : 'loss', cashed.length ? 'Dual bet settled' : 'Crashed', `${totalProfit >= 0 ? '+' : ''}${formatCredits(totalProfit)}`)
            machine.finish({ kind: totalProfit >= 0 ? 'cashed' : 'bust', profit: totalProfit, multiplier, bust: round.bust })
            schedule(() => { setPhase('idle'); setDualSlots({ A: null, B: null }) }, 1800)
            dualRoundRef.current = null
            resolve({ profit: totalProfit })
        }

        const cashDualSlot = (id, value) => {
            if (round.settled || round.startTs <= 0) return false
            const slot = round.slots.find(item => item.id === id)
            if (!slot || slot.cashoutAt) return false
            const effective = Number(Math.max(1, value).toFixed(2))
            slot.cashoutAt = effective
            slot.profit = round2(slot.stake * effective - slot.stake)
            addWinnings(round2(slot.stake * effective), `Crash ${id} return`)
            setDualSlots(current => ({ ...current, [id]: { ...current[id], status: 'cashed', cashedAt: effective } }))
            if (effective >= 5) {
                setBigWin({ trigger: Date.now(), profit: slot.profit, multiplier: effective })
                celebrateCrashWin(reduceMotion, effective)
            }
            setToast({ kind: 'cashout', amount: slot.profit, multiplier: effective, message: `Slot ${id} cashed out` })
            setPhase('cashed')
            return true
        }
        round.cashSlot = cashDualSlot

        const startDual = () => {
            if (round.settled) return
            setPhase('running'); setBettingMs(0); round.startTs = performance.now()
            const tickDual = () => {
                if (round.settled) return
                const t = (performance.now() - round.startTs) / 1000
                const m = multiplierAt(t)
                setElapsed(t); setMultiplier(m)
                round.slots.forEach(slot => {
                    if (!slot.cashoutAt && m >= slot.target && round.bust >= slot.target) cashDualSlot(slot.id, slot.target)
                })
                if (m >= round.bust) {
                    setMultiplier(round.bust); setCrashedAt(round.bust)
                    setPhase('crashed'); settleDual(); return
                }
                round.raf = window.requestAnimationFrame(tickDual)
            }
            round.raf = window.requestAnimationFrame(tickDual)
        }
        const beat = () => {
            const remaining = Math.max(0, bettingDeadlineRef.current - performance.now())
            setBettingMs(remaining)
            if (remaining <= 0) { bettingTickRef.current = null; startDual(); return }
            bettingTickRef.current = window.requestAnimationFrame(beat)
        }
        bettingTickRef.current = window.requestAnimationFrame(beat)
    })

    const performPlay = ({ betAmount }) => {
        if (betMode === 'dual') return performDualPlay({ betAmount })
        return new Promise(resolve => {
        // QA021: a refusal must be distinguishable from a settled round, or Auto
        // counts a declined stake as a completed one and drifts its P/L.
        if (phase === 'running' || phase === 'cashed' || phase === 'betting') { resolve(notAdmittedResult('in-round')); return }
        if (!placeBet(betAmount, 'Crash')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(betAmount)}`)
            resolve(rejectedResult('insufficient-funds')); return
        }
        cancelAll()
        setLastBet(betAmount)
        stakeRef.current = betAmount
        const { roll } = nextRoll('crash')
        const bust = rollCrashMultiplier(roll)
        bustRef.current = bust
        setPlayers(simulatePlayers(bust))
        setCrashedAt(null)
        setCashedAt(null)
        setMissedAt(null)
        setMultiplier(1)
        setElapsed(0)
        setPendingBet(betAmount)
        setToast(null)
        cashoutRef.current = null
        // Start a Rainbet-style "Betting open" countdown. Sim players visibly
        // queue bets during this window. The actual round (rocket flight)
        // doesn't start until the countdown elapses.
        setPhase('betting')
        bettingDeadlineRef.current = performance.now() + BETTING_OPEN_MS
        setBettingMs(BETTING_OPEN_MS)
        playSound('tick')
        sfx.play('click')
        pendingResolveRef.current = resolve

        // Wave 2 deterministic event timeline. The bust point and result
        // are computed up front; visual rAF below renders the smooth
        // multiplier on top of these events.
        const bustTimeSec = solveBustTimeSec(bust)
        const busts = bustTimeSec * 1000
        const events = buildEvents(api => {
            api.push(ROUND_EVENTS.ROUND_START, { bust, betAmount, target }, 0)
            api.push(ROUND_EVENTS.INPUT_LOCK, {}, 0)
            api.push(ROUND_EVENTS.BET_ACCEPTED, { betAmount, bettingMs: BETTING_OPEN_MS }, 0)
            // Periodic checkpoints so audio + replay tooling can scrub.
            const checkpointEvery = 350
            for (let off = checkpointEvery; off < busts; off += checkpointEvery) {
                const tSec = off / 1000
                api.push(ROUND_EVENTS.MULTIPLIER_UPDATE, { value: multiplierAt(tSec) }, BETTING_OPEN_MS + off)
                api.push(ROUND_EVENTS.ANIMATION_CHECKPOINT, { kind: 'tick' }, BETTING_OPEN_MS + off)
            }
            api.push(ROUND_EVENTS.RNG_REVEAL, { bust }, BETTING_OPEN_MS + busts)
        })
        machine.start(events, { autoFinish: false })

        const beat = () => {
            const remaining = Math.max(0, bettingDeadlineRef.current - performance.now())
            setBettingMs(remaining)
            if (remaining <= 0) {
                if (bettingTickRef.current) { window.cancelAnimationFrame(bettingTickRef.current); bettingTickRef.current = null }
                startRound()
                return
            }
            bettingTickRef.current = window.requestAnimationFrame(beat)
        }
        bettingTickRef.current = window.requestAnimationFrame(beat)

        const startRound = () => {
            setPhase('running')
            setBettingMs(0)
            setPendingBet(null)
            const betAmount = stakeRef.current
            const bust = bustRef.current
            startTsRef.current = performance.now()

            settleRef.current = (outcome) => {
                settleRef.current = null
                cashRoundRef.current = null
                if (tickRef.current) { window.cancelAnimationFrame(tickRef.current); tickRef.current = null }
                const profit = outcome.profit
                const eff = outcome.effective
                session.record({
                    id: crypto.randomUUID(),
                    label: outcome.cashed ? `Cashed ${eff.toFixed(2)}×` : `Bust ${bust.toFixed(2)}×`,
                    profit, betAmount,
                    multiplier: outcome.cashed ? eff : 0,
                    meta: { bust, cashedAt: outcome.cashed ? eff : null },
                })
                if (outcome.cashed) {
                    if (eff >= 5) {
                        playSound('bigwin')
                        setBigWin({ trigger: Date.now(), profit, multiplier: eff })
                        celebrateCrashWin(reduceMotion, eff)
                        if (!reduceMotion) triggerTremor(screenRef, 'lg')
                    } else {
                        playSound('win')
                    }
                } else {
                    playSound('explode')
                    if (!reduceMotion) triggerTremor(screenRef, 'lg')
                    setPhase('crashed')
                }
                showToast(profit >= 0 ? 'win' : 'loss', outcome.cashed ? 'Cashed out' : 'Crashed', `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
                machine.finish({
                    kind: outcome.cashed ? 'cashed' : 'bust',
                    profit,
                    multiplier: eff,
                    bust,
                })
                schedule(() => setPhase('idle'), 1400)
                cashoutRef.current = null
                pendingResolveRef.current = null
                resolve({ profit })
            }

            const cashRound = (m) => {
                if (cashoutRef.current || !settleRef.current) return false
                const effective = Number(m.toFixed(2))
                const totalReturn = round2(stakeRef.current * effective)
                const profit = round2(totalReturn - stakeRef.current)
                cashoutRef.current = { effective, profit }
                setCashedAt(effective)
                setPhase('cashed')
                addWinnings(totalReturn, 'Crash return')
                session.record({
                    id: crypto.randomUUID(),
                    label: `Cashed ${effective.toFixed(2)}×`,
                    profit,
                    betAmount,
                    multiplier: effective,
                    meta: { bust, cashedAt: effective },
                })
                if (effective >= 5) {
                    playSound('bigwin')
                    setBigWin({ trigger: Date.now(), profit, multiplier: effective })
                    celebrateCrashWin(reduceMotion, effective)
                    if (!reduceMotion) triggerTremor(screenRef, 'lg')
                } else {
                    playSound('win')
                }
                setBurstKey(k => k + 1)
                showToast('win', 'Cashed out', `+${formatCredits(profit)}`)
                return true
            }
            cashRoundRef.current = cashRound

            const tick = () => {
                const now = performance.now()
                const t = (now - startTsRef.current) / 1000
                const m = multiplierAt(t)
                setElapsed(t)
                if (!cashoutRef.current && m >= target && target > 1.0 && bustRef.current >= target) {
                    cashRound(target)
                }
                if (m >= bustRef.current) {
                    setMultiplier(bustRef.current)
                    setCrashedAt(bustRef.current)
                    if (cashoutRef.current) {
                        setMissedAt(bustRef.current)
                        playSound('explode')
                        settleRef.current = null
                        cashRoundRef.current = null
                        if (tickRef.current) { window.cancelAnimationFrame(tickRef.current); tickRef.current = null }
                        schedule(() => setPhase('idle'), 2200)
                        const cashedProfit = cashoutRef.current.profit
                        cashoutRef.current = null
                        pendingResolveRef.current = null
                        resolve({ profit: cashedProfit })
                    } else {
                        settleRef.current?.({ cashed: false, effective: bustRef.current, profit: -stakeRef.current })
                    }
                    return
                }
                // Per-0.1× tick audio for tactile feel.
                if (m - lastTickMultRef.current >= 0.1) {
                    lastTickMultRef.current = m
                    playSound('tick')
                }
                setMultiplier(m)
                tickRef.current = window.requestAnimationFrame(tick)
            }
            lastTickMultRef.current = 1
            tickRef.current = window.requestAnimationFrame(tick)
        }
    })
    }

    const cashOutSlot = slotId => {
        if (betMode === 'dual' && dualRoundRef.current?.cashSlot) {
            dualRoundRef.current.cashSlot(slotId, multiplier)
            return
        }
        if (slotId !== 'A') return
        cashOut()
    }

    const cashOut = () => {
        if (betMode === 'dual') {
            cashOutSlot('A')
            return
        }
        if (phase !== 'running') return
        const m = multiplier
        const effective = Number(m.toFixed(2))
        if (cashoutRef.current || !settleRef.current) return
        const totalReturn = round2(stakeRef.current * effective)
        const profit = round2(totalReturn - stakeRef.current)
        cashoutRef.current = { effective, profit }
        setCashedAt(effective)
        setPhase('cashed')
        addWinnings(totalReturn, 'Crash return')
        session.record({
            id: crypto.randomUUID(),
            label: `Cashed ${effective.toFixed(2)}×`,
            profit,
            betAmount: stakeRef.current,
            multiplier: effective,
            meta: { bust: bustRef.current, cashedAt: effective },
        })
        if (effective >= 5) {
            playSound('bigwin')
            setBigWin({ trigger: Date.now(), profit, multiplier: effective })
            celebrateCrashWin(reduceMotion, effective)
            if (!reduceMotion) triggerTremor(screenRef, 'lg')
        } else {
            playSound('win')
        }
        setBurstKey(k => k + 1)
        showToast('win', 'Cashed out', `+${formatCredits(profit)}`)
        machine.finish({ kind: 'cashed', profit, multiplier: effective, bust: bustRef.current })
    }

    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)
    const inRound = phase === 'running' || phase === 'cashed' || phase === 'betting'
    const tagText = phase === 'crashed' ? 'BUST' : phase === 'cashed' ? 'CASHED - STILL FLYING' : phase === 'betting' ? 'BETTING OPEN' : null
    const bettingSeconds = (bettingMs / 1000).toFixed(1)
    const chartTargets = betMode === 'dual'
        ? [
            dualSlots.A && { id: 'A', target: dualSlots.A.target, cashoutAt: dualSlots.A.cashedAt, active: dualSlots.A.status !== 'cashed', color: '#74ffd2' },
            dualSlots.B && { id: 'B', target: dualSlots.B.target, cashoutAt: dualSlots.B.cashedAt, active: dualSlots.B.status !== 'cashed', color: '#d29cff' },
        ].filter(Boolean)
        : [{ id: 'A', target, cashoutAt: cashedAt, active: !cashedAt, color: '#74ffd2' }]
    const displayCashedAt = betMode === 'dual'
        ? (dualSlots.A?.cashedAt || dualSlots.B?.cashedAt || null)
        : cashedAt

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#ff7ab6"
            backdrop="/assets/games/backdrops/backdrop-stars.webp"
            variant="stake"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    betLabel={betMode === 'dual' ? 'Slot A stake' : 'Bet Amount'}
                    runningRound={false}
                    actionLabel="Place Bet"
                    mobilePlayLabel={inRound ? `Cash ${multiplier.toFixed(2)}x` : 'Bet'}
                    onPlay={performPlay}
                    lastBet={lastBet}
                    playPhase={inRound ? 'in-round' : null}
                    playLabel={inRound ? `Cashout ${multiplier.toFixed(2)}×` : 'Place Bet'}
                    onPlayPhaseAction={cashOut}
                >
                    <div className="bp-section">
                        <span className="bp-label">Bet mode</span>
                        <div className="bp-quick-actions crash-mode-toggle" role="group" aria-label="Crash bet mode">
                            <button type="button" className={betMode === 'single' ? 'active' : ''} disabled={inRound} onClick={() => setBetMode('single')}>Single</button>
                            <button type="button" className={betMode === 'dual' ? 'active' : ''} disabled={inRound} onClick={() => setBetMode('dual')}>Dual Bet</button>
                        </div>
                    </div>
                    <div className="bp-section">
                        <label className="bp-label" htmlFor="crash-auto-cashout">{betMode === 'dual' ? 'Slot A Auto Cashout (×)' : 'Auto Cashout (×)'}</label>
                        <input
                            id="crash-auto-cashout"
                            type="number"
                            min="1.01"
                            max="1000"
                            step="0.1"
                            value={target}
                            disabled={inRound}
                            onChange={e => setTarget(clamp(Number(e.target.value) || 1.01, 1.01, 1000))}
                            className="bp-bet-input"
                        />
                        <div className="bp-quick-actions">
                            {TARGET_PRESETS.map(t => (
                                <button key={t} onClick={() => !inRound && setTarget(t)}>{t}×</button>
                            ))}
                        </div>
                    </div>
                    {betMode === 'dual' && (
                        <div className="crash-dual-config" aria-label="Slot B configuration">
                            <div className="bp-section">
                                <label className="bp-label" htmlFor="crash-slot-b-stake">Slot B stake</label>
                                <input id="crash-slot-b-stake" className="bp-bet-input" type="number" min="0.01" max="10000" step="0.5" value={slotBStake} disabled={inRound} onChange={e => setSlotBStake(Math.max(0.01, Number(e.target.value) || 0.01))} />
                            </div>
                            <div className="bp-section">
                                <label className="bp-label" htmlFor="crash-slot-b-target">Slot B Auto Cashout (×)</label>
                                <input id="crash-slot-b-target" className="bp-bet-input" type="number" min="1.01" max="1000" step="0.1" value={slotBTarget} disabled={inRound} onChange={e => setSlotBTarget(clamp(Number(e.target.value) || 1.01, 1.01, 1000))} />
                                <div className="bp-quick-actions">
                                    {[1.5, 2, 5, 10, 25].map(t => <button type="button" key={t} onClick={() => !inRound && setSlotBTarget(t)}>{t}×</button>)}
                                </div>
                            </div>
                            {inRound && (
                                <div className="crash-dual-actions" role="group" aria-label="Dual cash out controls">
                                    <button type="button" className="crash-slot-cashout" disabled={!dualSlots.A || dualSlots.A.status === 'cashed'} onClick={() => cashOutSlot('A')}>Cash Out A · {multiplier.toFixed(2)}×</button>
                                    <button type="button" className="crash-slot-cashout alt" disabled={!dualSlots.B || dualSlots.B.status === 'cashed'} onClick={() => cashOutSlot('B')}>Cash Out B · {multiplier.toFixed(2)}×</button>
                                </div>
                            )}
                        </div>
                    )}
                    <div className="bp-bal-line">
                        <span>Hit chance</span>
                        <strong>{((1 - HOUSE_EDGE) / target * 100).toFixed(1)}%</strong>
                    </div>
                    <div className="crash-odds-card">
                        <div><span>Target</span><strong>{target.toFixed(2)}×</strong></div>
                        <div><span>Profit on 5 GC</span><strong>+{formatCredits(5 * (target - 1))}</strong></div>
                        <div><span>Bust risk</span><strong>{(100 - ((1 - HOUSE_EDGE) / target * 100)).toFixed(1)}%</strong></div>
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
            <CoreStageFrame minHeight={580} maxWidth={960} loading={!preloader.ready} className="crash-stage-frame" mobileScrollable>
                <div className={`crash-stage phase-${phase}`}>
                    <RecentResultsStrip results={session.stats.lastResults} mode="multiplier" />
                    <div className="crash-mobile-targets" data-mobile-critical-surface>
                        <span>Auto cashout {target.toFixed(2)}×</span>
                        <div className="crash-mobile-target-row">
                            {TARGET_PRESETS.map(t => (
                                <button key={t} type="button" className={target === t ? 'active' : ''} disabled={inRound} onClick={() => setTarget(t)}>
                                    {t}×
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="crash-deck">
                        <div ref={screenRef} className={`crash-screen ${phase === 'crashed' ? 'busted' : ''} ${phase === 'cashed' ? 'cashed' : ''} ${phase === 'betting' ? 'betting' : ''} ${phase === 'idle' ? 'standby' : ''}`}>
                            <CrashChart phase={phase === 'betting' ? 'idle' : phase} multiplier={multiplier} elapsedTime={elapsed} target={target} targetLines={chartTargets} players={players} />
                            <div className="crash-mult">
                                {phase === 'betting' ? (
                                    <>
                                        <span className="crash-countdown">{bettingSeconds}s</span>
                                        <span className="crash-tag">BETTING OPEN</span>
                                        <span className="crash-standby-readout"><b>Target payout</b><strong>+{formatCredits(5 * target)}</strong><small>Launch readiness · {target.toFixed(2)}× auto cashout</small></span>
                                    </>
                                ) : phase === 'idle' ? (
                                    <div className="crash-standby-readout ready">
                                        <span className="crash-standby-kicker">NEXT ROUND STANDBY</span>
                                        <strong>+{formatCredits(5 * target)} target payout</strong>
                                        <small>Launch ready · auto cashout at {target.toFixed(2)}×</small>
                                    </div>
                                ) : (
                                    <>
                                        <span className="crash-mult-num">{multiplier.toFixed(2)}<span className="crash-mult-x">×</span></span>
                                        {tagText && <span className={`crash-tag ${phase === 'cashed' ? 'good' : ''}`}>{tagText}</span>}
                                        {displayCashedAt && phase === 'cashed' && <span className="crash-missed">You locked {displayCashedAt.toFixed(2)}×. Current miss: {Math.max(0, multiplier - displayCashedAt).toFixed(2)}×</span>}
                                        {missedAt && <span className="crash-missed danger">Missed runway: {missedAt.toFixed(2)}×</span>}
                                    </>
                                )}
                            </div>
                            {burstKey > 0 && phase === 'cashed' && !reduceMotion && <Particles key={burstKey} count={20} color="#ff7ab6" />}
                        </div>
                        <CrashSideRail players={players} phase={phase} stepMultiplier={Math.floor(multiplier * 20) / 20} />
                    </div>
                    <div className="crash-meta">
                        <MultiplierBadge label="Target" value={target} state={inRound ? 'active' : 'idle'} size="sm" />
                        <span>{phase === 'betting' ? `Round opens in ${bettingSeconds}s` : phase === 'crashed' ? `Last bust ${crashedAt?.toFixed(2)}×` : phase === 'cashed' ? `Cashed ${displayCashedAt?.toFixed(2)}×` : phase === 'running' ? `Running ${multiplier.toFixed(2)}×` : 'Stable'}</span>
                    </div>
                    <ActionLockOverlay active={phase === 'crashed'} label="Bust" />
                    <ResultToast result={toast} onDismiss={() => setToast(null)} />
                </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('crash')} />
            <EducationPanel definition={definition} betAmount={5} winProbability={(1 - HOUSE_EDGE) / target} payoutMultiplier={target} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
