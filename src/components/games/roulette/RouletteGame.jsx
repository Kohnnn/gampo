import { useEffect, useMemo, useRef, useState } from 'react'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { findGameDefinition } from '../../../data/gameDefinitions'
import { formatCredits, round2 } from '../../../utils/simulationMath'
import { nextRoll } from '../../../utils/fairRng'
import { useCancellableFrames, useCancellableTimeouts } from '../../../utils/scheduling'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import { getBigWinThreshold, BetPanel, BigWinOverlay, CoreStageFrame, GameShell, HistoryDrawer, RecentResultsStrip, StatsOverlay, useGameSession, ResultToast } from '../primitives'
import { notAdmittedResult, rejectedResult } from '../primitives/autoAccounting'
import { FRENCH_CALL_BETS, WHEEL_ORDER, buildRouletteCoverage, colorOf, makeBet, neighboursOf, resolveRouletteTicket } from './layout'
import EducationPanel from '../../EducationPanel'
import './roulette.css'
import { useGameBgm } from '../../../audio/useBgm'
import confetti from 'canvas-confetti'

const CHIP_VALUES = [1, 5, 25, 100, 500]
const BOARD_NUMBERS = Array.from({ length: 36 }, (_, index) => index + 1)
const SIM_NAMES = ['Kira', 'Reno', 'Mika', 'Jules', 'Vex', 'Nia', 'Sable', 'Ozzy', 'Tess', 'Rune', 'Bex', 'Cy', 'Dax', 'Fenn', 'Gio', 'Hux', 'Indi', 'Jax', 'Kol', 'Lux', 'Moss', 'Nox', 'Oda', 'Pia', 'Roux', 'Sol']
const CHIP_ASSET_VALUES = [1, 5, 25, 100, 500]
const POCKET_ANGLE = 360 / WHEEL_ORDER.length
const POCKET_INNER_RADIUS = 21
const POCKET_OUTER_RADIUS = 46

function polarPoint(radius, angleDegrees) {
    const angle = angleDegrees * Math.PI / 180
    return {
        x: 50 + radius * Math.sin(angle),
        y: 50 - radius * Math.cos(angle),
    }
}

function annularPocketPath(index) {
    const start = index * POCKET_ANGLE - POCKET_ANGLE / 2
    const end = index * POCKET_ANGLE + POCKET_ANGLE / 2
    const outerStart = polarPoint(POCKET_OUTER_RADIUS, start)
    const outerEnd = polarPoint(POCKET_OUTER_RADIUS, end)
    const innerEnd = polarPoint(POCKET_INNER_RADIUS, end)
    const innerStart = polarPoint(POCKET_INNER_RADIUS, start)
    return [
        `M ${outerStart.x.toFixed(4)} ${outerStart.y.toFixed(4)}`,
        `A ${POCKET_OUTER_RADIUS} ${POCKET_OUTER_RADIUS} 0 0 1 ${outerEnd.x.toFixed(4)} ${outerEnd.y.toFixed(4)}`,
        `L ${innerEnd.x.toFixed(4)} ${innerEnd.y.toFixed(4)}`,
        `A ${POCKET_INNER_RADIUS} ${POCKET_INNER_RADIUS} 0 0 0 ${innerStart.x.toFixed(4)} ${innerStart.y.toFixed(4)}`,
        'Z',
    ].join(' ')
}

function RouletteWheelVector({ winner }) {
    return (
        <svg className="rou-wheel-vector" viewBox="0 0 100 100" role="img" aria-label="European roulette wheel with 37 exact pockets">
            <defs>
                <radialGradient id="rouWoodBowl" cx="35%" cy="28%" r="78%">
                    <stop offset="0" stopColor="#7a4722" />
                    <stop offset=".28" stopColor="#4f2814" />
                    <stop offset=".68" stopColor="#241109" />
                    <stop offset="1" stopColor="#0c0705" />
                </radialGradient>
                <radialGradient id="rouBrass" cx="31%" cy="22%" r="78%">
                    <stop offset="0" stopColor="#fff2a6" />
                    <stop offset=".24" stopColor="#e9b94c" />
                    <stop offset=".58" stopColor="#8e551a" />
                    <stop offset="1" stopColor="#2b1708" />
                </radialGradient>
                <linearGradient id="rouDeflector" x1="0" x2="1" y1="0" y2="1">
                    <stop offset="0" stopColor="#6b3a0d" />
                    <stop offset=".45" stopColor="#fff0a0" />
                    <stop offset=".72" stopColor="#b2711d" />
                    <stop offset="1" stopColor="#3d210b" />
                </linearGradient>
                <filter id="rouPocketGlow" x="-80%" y="-80%" width="260%" height="260%">
                    <feGaussianBlur stdDeviation="1.4" result="blur" />
                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
            <circle cx="50" cy="50" r="49" fill="url(#rouWoodBowl)" stroke="#d19a3d" strokeWidth=".9" />
            <circle cx="50" cy="50" r="47.1" fill="none" stroke="#6f3d14" strokeWidth="1.3" />
            <circle cx="50" cy="50" r="46.5" fill="none" stroke="#f4d477" strokeOpacity=".5" strokeWidth=".35" />
            <g className="rou-pocket-ring">
                {WHEEL_ORDER.map((number, index) => {
                    const color = colorOf(number)
                    const highlighted = winner === number
                    const labelPoint = polarPoint(37.5, index * POCKET_ANGLE)
                    return (
                        <g key={`${number}-${index}`} className={`rou-pocket ${highlighted ? 'winner' : ''}`}>
                            <path d={annularPocketPath(index)} fill={color === 'green' ? '#0f8a4b' : color === 'red' ? '#b91c1c' : '#14151a'} stroke="#e0b54e" strokeWidth={highlighted ? '1.15' : '.42'} filter={highlighted ? 'url(#rouPocketGlow)' : undefined} />
                            <text className="rou-pocket-label" x={labelPoint.x.toFixed(4)} y={labelPoint.y.toFixed(4)} transform={`rotate(${index * POCKET_ANGLE} ${labelPoint.x.toFixed(4)} ${labelPoint.y.toFixed(4)})`}>{number}</text>
                            {highlighted && <circle className="rou-pocket-lamp" cx={polarPoint(43.4, index * POCKET_ANGLE).x.toFixed(4)} cy={polarPoint(43.4, index * POCKET_ANGLE).y.toFixed(4)} r="1.15" />}
                        </g>
                    )
                })}
            </g>
            <circle cx="50" cy="50" r="22" fill="url(#rouBrass)" stroke="#f6d774" strokeWidth=".7" />
            <g className="rou-wheel-turret" stroke="#f7dc87" strokeLinecap="round">
                <circle cx="50" cy="50" r="19.5" fill="none" stroke="#5d340f" strokeWidth="1" />
                {[0, 90, 180, 270].map(angle => (
                    <path key={angle} d="M 50 50 L 50 31" transform={`rotate(${angle} 50 50)`} stroke="url(#rouBrass)" strokeWidth="3.6" />
                ))}
                <circle cx="50" cy="50" r="7.1" fill="url(#rouBrass)" stroke="#ffe99c" strokeWidth=".75" />
                <circle cx="50" cy="50" r="2.2" fill="#4b280d" stroke="#fff0a4" strokeWidth=".45" />
            </g>
            <circle cx="50" cy="50" r="15.2" fill="none" stroke="#fff0a5" strokeOpacity=".28" strokeWidth=".42" />
            {Array.from({ length: 8 }, (_, index) => {
                const point = polarPoint(40.6, index * 45 + 22.5)
                return <polygon key={index} points={`${point.x},${point.y - 2.5} ${point.x + 1.5},${point.y} ${point.x},${point.y + 2.5} ${point.x - 1.5},${point.y}`} fill="url(#rouDeflector)" stroke="#ffe58b" strokeWidth=".25" transform={`rotate(${index * 45 + 22.5} ${point.x} ${point.y})`} />
            })}
            <circle cx="50" cy="50" r="48.1" fill="none" stroke="#fff0a0" strokeOpacity=".32" strokeWidth=".5" strokeDasharray=".7 2.3" />
        </svg>
    )
}

const SPIN_PHASE_LABELS = {
    idle: 'Ready',
    betting: 'Betting open',
    launch: 'Launch',
    rolling: 'Rolling',
    drop: 'Ball drop',
    settled: 'Settled',
}

// Fake table crowd for the sim-bettor rail. `number` is the REAL nextRoll-derived
// landed number passed in by the caller; these fake bettors only compare their fake
// pick against it so the rail can render won/lost chips. Nothing here touches the
// local player's bets, balance, or payout — that runs through settleBets/nextRoll.
function makeSimPlayers(number = null) {
    // 2026-06-11: livelier table — 14–20 unique bettors per spin.
    // gampo:allow-math-random-sim — how many fake bettors to render on the rail.
    const n = 14 + Math.floor(Math.random() * 7)
    const namePool = [...SIM_NAMES]
    for (let i = namePool.length - 1; i > 0; i -= 1) {
        // gampo:allow-math-random-sim — name-pool shuffle for fake bettor display names.
        const j = Math.floor(Math.random() * (i + 1))
        ;[namePool[i], namePool[j]] = [namePool[j], namePool[i]]
    }
    return Array.from({ length: n }, (_, i) => {
        // gampo:allow-math-random-sim — fake bettor stake shown on the rail, display only.
        const bet = [1, 5, 10, 25, 50][Math.floor(Math.random() * 5)]
        // gampo:allow-math-random-sim — which fake bet type this rail row displays.
        const pickType = Math.random()
        const type = pickType < 0.5 ? 'color' : pickType < 0.75 ? 'dozen' : 'straight'
        // gampo:allow-math-random-sim — fake bettor red/black pick for the rail.
        const colorPick = Math.random() < 0.5 ? 'red' : 'black'
        // gampo:allow-math-random-sim — fake bettor straight-up number pick for the rail.
        const straight = Math.floor(Math.random() * 37)
        // gampo:allow-math-random-sim — fake bettor dozen label for the rail.
        const label = type === 'color' ? colorPick : type === 'dozen' ? `${1 + Math.floor(Math.random() * 3)}st 12`.replace('1st', '1st').replace('2st', '2nd').replace('3st', '3rd') : `${straight}`
        const won = number === null ? null : type === 'color' ? colorOf(number) === colorPick : type === 'dozen' ? number > 0 && Math.ceil(number / 12) === Number(label[0]) : number === straight
        const payout = won ? bet * (type === 'straight' ? 35 : type === 'dozen' ? 3 : 2) : 0
        return {
            // gampo:allow-math-random-id — React key for a fake rail row, never persisted.
            id: `${i}-${Math.random().toString(16).slice(2, 6)}`,
            name: namePool[i % namePool.length],
            bet,
            label,
            won,
            payout,
        }
    })
}

// Bet type ids: stored as { id, type, params, amount }
function bestBetForCell(numbers, amount, type, params) {
    return { id: crypto.randomUUID(), type, params, amount }
}

function betLabel(type, params = {}) {
    if (type === 'straight') return `Number ${params.n}`
    if (type === 'dozen1') return '1st 12'
    if (type === 'dozen2') return '2nd 12'
    if (type === 'dozen3') return '3rd 12'
    if (type === 'col1') return 'Column 1'
    if (type === 'col2') return 'Column 2'
    if (type === 'col3') return 'Column 3'
    if (type === 'low') return '1-18'
    if (type === 'high') return '19-36'
    if (type === 'zeroNeighbours') return 'Zero Neighbours'
    if (type === 'tier') return 'Tier'
    if (type === 'voisins') return 'Voisins'
    if (type === 'orphelins') return 'Orphelins'
    return type.charAt(0).toUpperCase() + type.slice(1)
}

function chipAssetValue(amount) {
    const value = Number(amount) || 1
    return CHIP_ASSET_VALUES.reduce((best, candidate) => {
        if (candidate <= value && candidate > best) return candidate
        return best
    }, 1)
}

function placedChip(amount, className = '') {
    const value = chipAssetValue(amount)
    return <img className={`rou-placed-chip ${className}`.trim()} src={`/assets/games/chips/chip-${value}.webp`} alt={`${formatCredits(amount)} chip`} draggable="false" />
}

export default function RouletteGame() {
    useGameBgm('roulette', 'idle')
    const definition = findGameDefinition('roulette')
    const { balance, placeBet, addWinnings, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const sfx = useSfx('roulette')
    const session = useGameSession('roulette')

    const [chip, setChip] = useState(5)
    const [bets, setBets] = useState([]) // [{ id, type, params, amount }]
    const [result, setResult] = useState(null)
    const [spinning, setSpinning] = useState(false)
    const [spinPhase, setSpinPhase] = useState('idle')
    const [wheelRotation, setWheelRotation] = useState(0)
    const [ballRotation, setBallRotation] = useState(0)
    const [ballRadius, setBallRadius] = useState('46%')
    const [sparkBurst, setSparkBurst] = useState(false)
    const [bettingMs, setBettingMs] = useState(0)
    // Retained as a cancellation slot for callers that may still hold a frame
    // from an older round. Manual spins no longer schedule a betting loop.
    const bettingTickRef = useRef(null)
    const roulettePhysicsRef = useRef({ lastTick: -1, active: false })
    const inFlightRef = useRef(false)
    const pendingSettleRef = useRef(null)
    const { schedule, cancelAll } = useCancellableTimeouts()
    const { requestFrame, cancelFrames } = useCancellableFrames()
    const wheelAreaRef = useRef(null)
    useEffect(() => () => {
        roulettePhysicsRef.current.active = false
        const settlePending = pendingSettleRef.current
        if (settlePending) {
            pendingSettleRef.current = null
            inFlightRef.current = false
            settlePending(true)
        }
    }, [])
    const [history, setHistory] = useState([])
    const [lastWon, setLastWon] = useState(null)
    const [bigWin, setBigWin] = useState({ trigger: 0, profit: 0, multiplier: 0 })
    const [toast, setToast] = useState(null)
    const [simPlayers, setSimPlayers] = useState(() => makeSimPlayers())
    // Snapshot of last placed chips, kept across spins for Rebet + Auto re-bet.
    const [lastChips, setLastChips] = useState([])
    const [lastTotal, setLastTotal] = useState(null)
    const [hoveredCoverage, setHoveredCoverage] = useState(null)
    const [callBetsOpen, setCallBetsOpen] = useState(true)

    const roundLocked = spinning || bettingMs > 0
    const totalStake = bets.reduce((sum, b) => sum + b.amount, 0)

    // When the wheel starts spinning, bring the wheel/result area into view so
    // mobile players see the spin and the landed number instead of it firing
    // far below the betting board. Same class as the Poker action-bar fix.
    useScrollActionIntoView(wheelAreaRef, spinning, [spinning], { block: 'nearest' })

    const addBet = (type, params = {}) => {
        if (roundLocked) return
        if (chip <= 0) return
        setBets(prev => [...prev, bestBetForCell(makeBet(type, params).numbers, chip, type, params)])
        sfx.play('chip', { volume: type === 'straight' ? 0.42 : 0.56 })
    }

    const addCallBet = (call) => {
        if (roundLocked || chip <= 0) return
        const callGroup = crypto.randomUUID()
        const legs = []
        for (const leg of call.legs) {
            for (let i = 0; i < (leg.count || 1); i += 1) {
                legs.push({
                    ...bestBetForCell(makeBet(leg.type, leg.params).numbers, chip, leg.type, leg.params),
                    callGroup,
                    callId: call.id,
                    callLabel: call.label,
                })
            }
        }
        setBets(prev => [...prev, ...legs])
        sfx.play('chip', { volume: 0.58 })
    }

    const addNeighboursBet = (number) => {
        if (roundLocked || chip <= 0) return
        const callGroup = crypto.randomUUID()
        const numbers = neighboursOf(number, 2)
        const legs = numbers.map(n => ({
            ...bestBetForCell([n], chip, 'straight', { n }),
            callGroup,
            callId: `neighbours-${number}`,
            callLabel: `Neighbors ±2 · ${number}`,
        }))
        setBets(prev => [...prev, ...legs])
        sfx.play('chip', { volume: 0.52 })
    }

    const undo = () => {
        if (roundLocked) return
        sfx.play('click', { volume: 0.28 })
        setBets(prev => {
            const last = prev[prev.length - 1]
            if (!last) return prev
            if (!last.callGroup) return prev.slice(0, -1)
            return prev.filter(bet => bet.callGroup !== last.callGroup)
        })
    }
    const clear = () => {
        if (roundLocked) return
        sfx.play('click', { volume: 0.28 })
        setBets([])
    }

    const restoreLastChips = () => {
        if (roundLocked) return
        if (!lastChips.length) {
            showToast('error', 'No previous bets', 'Place chips to seed Rebet')
            return
        }
        sfx.play('chip', { volume: 0.5 })
        setBets(lastChips.map(b => ({ ...b, id: crypto.randomUUID() })))
    }

    const performPlay = ({ mode } = {}) => new Promise(resolve => {
        // A spin already in flight owns the scheduled settle.
        if (roundLocked || inFlightRef.current) {
            resolve(rejectedResult('active-obligation'))
            return
        }
        // Any timers/frames left over from a previous round are dead weight the
        // moment a new round starts; drop them so a stale phase reset can't
        // fire into this spin.
        cancelAll()
        roulettePhysicsRef.current.active = false
        cancelFrames()
        // If auto-loop or rebet fired without chips on the felt, restore the last snapshot.
        const ticket = resolveRouletteTicket(bets, lastChips, mode)
        const activeBets = ticket.bets === bets ? bets : ticket.bets.map(b => ({ ...b, id: crypto.randomUUID() }))
        if (activeBets !== bets) setBets(activeBets)
        if (!activeBets.length) {
            showToast('error', 'No bets', 'Place at least one chip on the board')
            resolve(notAdmittedResult('invalid-input', { stopAuto: true }))
            return
        }
        const stake = ticket.stake
        if (!placeBet(stake, 'Roulette')) {
            showToast('error', 'Not enough credits', `Need ${formatCredits(stake)}`)
            resolve(rejectedResult('insufficient-funds'))
            return
        }
        inFlightRef.current = true
        // Snapshot for Rebet/Auto.
        setLastChips(activeBets.map(b => ({
            type: b.type,
            params: b.params,
            amount: b.amount,
            callGroup: b.callGroup,
            callId: b.callId,
            callLabel: b.callLabel,
        })))
        setLastTotal(stake)
        playSound('tick')
        sfx.play('click', { volume: 0.35 })
        setToast(null)

        // Pre-roll the fair result and populate the simulated rail before the
        // wheel launches. Manual SPIN starts immediately so the interaction
        // responds in the same frame as the click.
        const { roll: r } = nextRoll('roulette')
        const number = Math.floor(r * 37)
        setSimPlayers(makeSimPlayers(number))

        let settled = false
        const settleRound = (background = false) => {
            if (settled) return
            settled = true
            roulettePhysicsRef.current.active = false
            pendingSettleRef.current = null
            inFlightRef.current = false
            let rawReturn = 0
            for (const bet of activeBets) {
                const m = makeBet(bet.type, bet.params)
                if (m.numbers.includes(number)) rawReturn += bet.amount * m.payout
            }
            // Racetrack/sector bets pay 36/n, which is not exact in binary
            // (Voisins is 36/17 = 2.1176...). Round the return once, here,
            // so the credited amount, the recorded profit, and the number
            // shown in the toast are all the same value.
            const totalReturn = round2(rawReturn)
            const profit = round2(totalReturn - stake)
            if (totalReturn > 0) addWinnings(totalReturn, 'Roulette return')
            const effectiveMult = stake > 0 ? totalReturn / stake : 0
            session.record({
                id: crypto.randomUUID(),
                label: `${number} ${colorOf(number)}`,
                profit, betAmount: stake,
                meta: { number, color: colorOf(number), legs: activeBets.length },
            })
            if (background) {
                resolve({ profit })
                return
            }
            setResult(number)
            setLastWon(profit > 0)
            setSpinning(false)
            setSpinPhase('settled')
            sfx.play('land', { volume: 0.78 })
            setHistory(prev => [number, ...prev].slice(0, 18))
            if (effectiveMult >= 5) {
                playSound('bigwin')
                setBigWin({ trigger: Date.now(), profit, multiplier: effectiveMult })
            } else {
                playSound(profit > 0 ? 'win' : 'loss')
            }
            if (profit > 0 && typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function') {
                try {
                    confetti({
                        particleCount: effectiveMult >= 5 ? 140 : 72,
                        spread: effectiveMult >= 5 ? 78 : 58,
                        startVelocity: effectiveMult >= 5 ? 34 : 26,
                        gravity: 1.05,
                        scalar: 0.82,
                        origin: { x: 0.5, y: 0.34 },
                        colors: ['#f8d477', '#f4b942', '#fff1b5', '#c9922e'],
                        disableForReducedMotion: true,
                    })
                } catch {
                    // Celebratory particles must never abort settlement or history recording.
                }
            }
            sfx.play(profit > 0 ? 'win' : 'lose', { volume: profit > 0 ? 0.72 : 0.5 })
            setToast({
                kind: profit > 0 ? 'win' : profit === 0 ? 'push' : 'lose',
                multiplier: effectiveMult > 0 ? effectiveMult : null,
                amount: profit,
                message: `Landed ${number} ${colorOf(number)}`,
            })
            showToast(profit >= 0 ? 'win' : 'loss', `Roulette ${number}`, `${profit >= 0 ? '+' : ''}${formatCredits(profit)}`)
            setBets([]) // clear placed bets after spin; lastChips snapshot keeps Auto/Rebet alive
            schedule(() => setSpinPhase('idle'), 900)
            resolve({ profit })
        }
        pendingSettleRef.current = settleRound

        // Begin spin animation.
        const beginSpin = () => {
            setResult(null)
            setSparkBurst(false)
            setSpinning(true)
            setSpinPhase('launch')
            sfx.play('spin', { volume: 0.52 })
            const idx = WHEEL_ORDER.indexOf(number)
            const segAngle = 360 / 37
            const reducedMotion = Boolean(
                window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
                || document.documentElement.classList.contains('gampo-reduce-motion'),
            )
            const spinMs = reducedMotion ? 120 : 3200
            setBallRadius('46%')
            const wheelStart = wheelRotation
            const ballStart = ballRotation
            // Keep the pointer fixed at twelve o'clock and rotate the selected
            // wheel pocket beneath it. The ball counter-rotates to that same
            // fixed angle before dropping to pocket depth.
            const targetPocketAngle = -idx * segAngle
            const minimumEnd = wheelStart + 360 * 6
            const turns = Math.ceil((minimumEnd - targetPocketAngle) / 360)
            const wheelEnd = targetPocketAngle + turns * 360
            // The ball's final world angle is the selected pocket's world angle.
            // Since wheelEnd puts that pocket exactly beneath the twelve-o'clock
            // pointer, the settled ball is mathematically inside the same wedge.
            const settledWorldAngle = idx * segAngle + wheelEnd
            const ballTurns = Math.max(9, Math.ceil((settledWorldAngle - ballStart) / 360) + 9)
            const ballEnd = settledWorldAngle - 360 * ballTurns
            roulettePhysicsRef.current = { lastTick: -1, active: true }
            const frameStart = performance.now()
            const animatePhysics = now => {
                const elapsed = Math.max(0, now - frameStart)
                const progress = Math.min(1, elapsed / spinMs)
                const eased = 1 - Math.pow(1 - progress, 3)
                const wheelSettleNudge = progress > 0.84
                    ? Math.sin((progress - 0.84) * Math.PI * 7) * (1 - progress) * 0.7
                    : 0
                const wheelAngle = wheelStart + (wheelEnd - wheelStart) * eased + wheelSettleNudge
                const ballAngle = ballStart + (ballEnd - ballStart) * (1 - Math.pow(1 - progress, 2.35))
                const radialProgress = Math.max(0, (progress - 0.42) / 0.58)
                const bounce = progress > 0.9 ? Math.sin((progress - 0.9) * Math.PI * 12) * (1 - progress) * 2.8 : 0
                const radius = progress < 0.42 ? 46 : 46 - radialProgress * 12 + bounce
                setWheelRotation(wheelAngle)
                setBallRotation(ballAngle)
                setBallRadius(`${radius.toFixed(2)}%`)
                const segment = Math.floor(Math.abs(ballAngle) / segAngle)
                if (segment !== roulettePhysicsRef.current.lastTick && progress < 0.92) {
                    roulettePhysicsRef.current.lastTick = segment
                    sfx.play('tick', { volume: progress > 0.46 ? 0.18 : 0.1 })
                }
                if (progress < 1 && roulettePhysicsRef.current.active) requestFrame(animatePhysics)
            }
            requestFrame(animatePhysics)
            schedule(() => {
                setSpinPhase('rolling')
                sfx.play('tick', { volume: 0.38 })
            }, reducedMotion ? 20 : 160)
            schedule(() => {
                setSpinPhase('drop')
                setSparkBurst(true)
                setBallRadius('34%')
                sfx.play('tick', { volume: 0.58 })
            }, reducedMotion ? 40 : Math.max(180, spinMs - 520))
            schedule(() => {
                setSparkBurst(false)
                setWheelRotation(wheelEnd)
                setBallRotation(ballEnd)
                setBallRadius('34%')
                settleRound(false)
            }, spinMs)
        }

        // Launch immediately for both manual and auto spins. A previous
        // six-second betting gate made the manual button appear frozen and
        // delayed the wheel animation. The board is already locked by the
        // in-flight ref, so no countdown is needed here.
        setBettingMs(0)
        bettingTickRef.current = null
        beginSpin()
    })

    const meta = result === null ? null : { color: colorOf(result) }
    const recentProfit = session.history.slice(0, 12).reduce((s, i) => s + (i.profit || 0), 0)

    const betTotal = (type, params = {}) => bets
        .filter(b => b.type === type && JSON.stringify(b.params) === JSON.stringify(params))
        .reduce((s, b) => s + b.amount, 0)

    const coverageMap = useMemo(() => buildRouletteCoverage(bets), [bets])
    const cellBet = (n) => coverageMap.get(n)?.straightAmount || 0
    const cellCoverage = (n) => coverageMap.get(n)
    const hoverNumbers = useMemo(() => {
        if (!hoveredCoverage) return new Set()
        return new Set(makeBet(hoveredCoverage.type, hoveredCoverage.params || {}).numbers)
    }, [hoveredCoverage])
    const cellCoverLabel = (coverage) => (coverage?.bets || [])
        .filter(b => !b.isStraight)
        .map(b => `${betLabel(b.type, b.params)} ${formatCredits(b.amount)}`)
        .join(', ')
    const groupedBets = useMemo(() => {
        const map = new Map()
        for (const bet of bets) {
            const key = bet.callGroup || `${bet.type}:${JSON.stringify(bet.params || {})}`
            const current = map.get(key) || {
                label: bet.callLabel || betLabel(bet.type, bet.params),
                amount: 0,
                count: 0,
                payout: bet.callGroup ? null : makeBet(bet.type, bet.params).payout,
            }
            current.amount += bet.amount
            current.count += 1
            map.set(key, current)
        }
        return [...map.values()].sort((a, b) => b.amount - a.amount).slice(0, 6)
    }, [bets])
    const resultText = result === null
        ? (bettingMs > 0 ? 'Bets closing' : 'Ready')
        : `${result} ${colorOf(result)}`
    const spinPhaseText = SPIN_PHASE_LABELS[spinPhase] || resultText
    const cellClassName = (n, extra = '') => {
        const coverage = cellCoverage(n)
        return [
            'rou-cell',
            extra,
            colorOf(n),
            cellBet(n) ? 'has-bet' : '',
            coverage?.coverCount ? 'covered-bet' : '',
            hoverNumbers.has(n) ? 'hover-covered' : '',
            result === n ? 'winner' : '',
        ].filter(Boolean).join(' ')
    }
    const cellTitle = (n) => {
        const coverage = cellCoverage(n)
        const labels = cellCoverLabel(coverage)
        const pieces = [`Number ${n}`]
        if (coverage?.straightAmount) pieces.push(`Straight ${formatCredits(coverage.straightAmount)}`)
        if (labels) pieces.push(`Covered by ${labels}`)
        return pieces.join(' · ')
    }

    return (
        <GameShell
            definition={definition}
            balance={balance}
            accent="#f05252"
            panel={
                <BetPanel
                    balance={balance}
                    initialBet={5}
                    ticketStake={({ mode }) => resolveRouletteTicket(bets, lastChips, mode).stake}
                    runningRound={roundLocked}
                    actionLabel="Spin"
                    mobilePlayLabel="Spin"
                    onPlay={performPlay}
                    disableAuto={false}
                    lastBet={lastTotal}
                >
                    <div className="bp-section">
                        <label className="bp-label">Chip Value</label>
                        <div className="rou-controls">
                            {CHIP_VALUES.map(v => (
                                <button
                                    key={v}
                                    type="button"
                                    className={`rou-chip ${chip === v ? 'active' : ''}`}
                                    onClick={() => setChip(v)}
                                    aria-label={v}
                                    title={`Select ${v} credit chip`}
                                    aria-pressed={chip === v}
                                >
                                    <img src={`/assets/games/chips/chip-${v}.webp`} alt={`${v} credit chip`} draggable="false" />
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="bp-row">
                        <button className="rou-undo" onClick={undo} disabled={roundLocked || !bets.length}>Undo</button>
                        <button className="rou-clear" onClick={clear} disabled={roundLocked || !bets.length}>Clear</button>
                        <button className="rou-undo" onClick={restoreLastChips} disabled={roundLocked || !lastChips.length}>Repeat</button>
                    </div>
                    <div className="rou-summary">
                        <span>Total: <strong>{formatCredits(totalStake)}</strong></span>
                        <span>Legs: <strong>{bets.length}</strong></span>
                    </div>
                    {!bets.length && (
                        <div className="rou-empty-hint">
                            Pick a chip, tap the felt, then spin.
                        </div>
                    )}
                </BetPanel>
            }
            aside={
                <>
                    <StatsOverlay stats={session.stats} definition={definition} />
                    <HistoryDrawer history={session.history} onClear={session.clear} />
                </>
            }
        >
            <CoreStageFrame minHeight={520} maxWidth={1040} mobileScrollable className="roulette-stage-frame">
            <div className={`roulette-stage spin-phase-${spinPhase} ${lastWon === true ? 'win-flash' : lastWon === false ? 'loss-flash' : ''}`}>
                <RecentResultsStrip results={session.stats.lastResults} />
                <p className="rou-shortcut-hint" aria-hidden="true">Space · Spin wheel</p>
                <div className={`rou-state-card ${meta?.color || 'idle'}`}>
                    <div>
                        <span>Wheel state</span>
                        <strong>{roundLocked || spinPhase !== 'idle' ? spinPhaseText : resultText}</strong>
                    </div>
                    <div>
                        <span>Ticket</span>
                        <strong>{bets.length ? `${formatCredits(totalStake)} on ${bets.length} leg${bets.length === 1 ? '' : 's'}` : 'No active chips'}</strong>
                    </div>
                    <div>
                        <span>Last result</span>
                        <strong>{result === null ? '—' : `${result} ${colorOf(result)}`}</strong>
                    </div>
                </div>
                <a className="rou-bet-jump" href="#roulette-bet-board" aria-label="Jump to the roulette betting table">
                    <span>Place your bets</span>
                    <strong>Tap the felt ↓</strong>
                </a>
                <div className="rou-top-deck">
                    <div className={`rou-wheel-area spin-phase-${spinPhase}`} ref={wheelAreaRef} style={{ '--ball-radius': ballRadius }}>
                        <div
                            className={`rou-wheel ${spinning ? 'is-spinning' : result === null ? 'is-idle' : ''}`}
                            style={spinning
                                ? { transform: `rotate(${wheelRotation}deg)`, transition: 'none' }
                                : {
                                    '--rou-idle-start': `${wheelRotation}deg`,
                                    '--rou-idle-end': `${wheelRotation + 360}deg`,
                                }}
                        >
                            <RouletteWheelVector winner={spinning ? null : result} />
                        </div>
                        <span className={`rou-pointer ${spinning ? 'is-active' : ''}`} aria-hidden="true" />
                        <div className={`rou-ball-track spin-phase-${spinPhase}`} style={{ transform: `rotate(${ballRotation}deg)`, transition: 'none' }}>
                            <img className={`rou-ball ${spinning ? 'spinning' : ''} ${result !== null ? 'is-settled' : ''} spin-phase-${spinPhase}`} src="/assets/games/roulette/roulette-ball.webp" alt="Roulette ball" draggable="false" />
                            {sparkBurst && <span className="rou-pocket-spark" aria-hidden="true" />}
                        </div>
                        {result !== null && (
                            <div className={`rou-winning-badge ${meta?.color || ''}`} aria-label={`Winning pocket ${result}`}>
                                <span>WINNING POCKET</span>
                                <strong>{result} · {meta?.color}</strong>
                            </div>
                        )}
                        <ResultToast result={toast} onDismiss={() => setToast(null)} />
                    </div>
                    <div className="rou-recent-rail-col">
                        <div className="rou-live-head"><span>Recent spins</span><strong>{spinning ? spinPhaseText : bettingMs > 0 ? `Betting ${(bettingMs / 1000).toFixed(1)}s` : result === null ? 'Open' : `${result} ${colorOf(result)}`}</strong></div>
                        <div className="rou-recent-rail">
                            {history.length === 0 ? <span className="sim-muted">No spins yet</span> : history.map((n, i) => (
                                <span key={i} className={`rou-history-pill ${colorOf(n)}`}>{n}</span>
                            ))}
                        </div>
                        {bettingMs > 0 && (
                            <div className="rou-bet-banner">
                                <span>BETTING OPEN</span>
                                <strong>{(bettingMs / 1000).toFixed(1)}s</strong>
                            </div>
                        )}
                    </div>
                    <div className="rou-feed-col">
                        <div className="rou-live-head"><span>Sim table</span><strong>{simPlayers.length} bots</strong></div>
                        <ul className="rou-player-feed" aria-label="Simulated roulette players">
                            {simPlayers.map(p => (
                                <li key={p.id} className={p.won === null ? 'pending' : p.won ? 'won' : 'lost'}>
                                    <span title={p.name}>{p.name}</span>
                                    <em title={p.label}>{p.label}</em>
                                    <strong title={p.won === null ? `${p.bet} GC` : p.won ? `+${p.payout.toFixed(2)} GC` : `-${p.bet} GC`}>
                                        {p.won === null ? `${p.bet} GC` : p.won ? `+${p.payout.toFixed(2)}` : `-${p.bet}`}
                                    </strong>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>

                <div className="rou-ticket-strip" aria-label="Current roulette bet slip">
                    <div className="rou-ticket-head">
                        <span>Bet slip</span>
                        <strong>{formatCredits(totalStake)}</strong>
                    </div>
                    <div className="rou-ticket-list">
                        {groupedBets.length === 0 ? (
                            <span className="rou-ticket-empty">Tap a number, outside group, or racetrack sector.</span>
                        ) : groupedBets.map(item => (
                            <span key={item.label} className="rou-ticket-chip">
                                <b>{item.label}</b>
                                <em>{formatCredits(item.amount)} · {item.count} chip{item.count === 1 ? '' : 's'}{item.payout === null ? '' : ` · ${item.payout.toFixed(2)}x`}</em>
                            </span>
                        ))}
                    </div>
                </div>

                <div className="rou-board" id="roulette-bet-board" aria-label="Roulette betting table" data-mobile-critical-surface>
                    <button type="button" className={cellClassName(0, 'zero')} data-bet={cellBet(0) || ''}
                        data-cover={cellCoverage(0)?.coverCount || ''}
                        data-cover-label={cellCoverLabel(cellCoverage(0))}
                        title={cellTitle(0)} aria-label={cellTitle(0)}
                        aria-pressed={cellBet(0) > 0} disabled={roundLocked}
                        onClick={() => addBet('straight', { n: 0 })}
                        data-has={cellBet(0) ? 'yes' : ''}
                    >0{cellBet(0) ? placedChip(cellBet(0)) : null}</button>
                    <div className="rou-bottom">
                        {BOARD_NUMBERS.map(n => (
                            <button key={n} type="button"
                                className={cellClassName(n)}
                                style={{ '--rou-column': Math.ceil(n / 3), '--rou-row': 3 - ((n - 1) % 3) }}
                                data-bet={cellBet(n) || ''}
                                data-cover={cellCoverage(n)?.coverCount || ''}
                                data-cover-label={cellCoverLabel(cellCoverage(n))}
                                title={cellTitle(n)} aria-label={cellTitle(n)}
                                aria-pressed={cellBet(n) > 0} disabled={roundLocked}
                                onClick={() => addBet('straight', { n })}
                            >{n}{cellBet(n) ? placedChip(cellBet(n)) : null}</button>
                        ))}
                    </div>
                </div>

                <details className="rou-advanced" open>
                    <summary>Advanced bets</summary>
                    <div className="rou-extra-row">
                        {[
                            { type: 'dozen1', label: '1st 12' },
                            { type: 'dozen2', label: '2nd 12' },
                            { type: 'dozen3', label: '3rd 12' },
                            { type: 'col1', label: '2:1 · 1' },
                            { type: 'col2', label: '2:1 · 2' },
                            { type: 'col3', label: '2:1 · 3' },
                        ].map(row => (
                            <button key={row.type} type="button"
                                className={`rou-extra-cell ${betTotal(row.type) ? 'has-bet' : ''}`}
                                aria-label={betLabel(row.type)} aria-pressed={betTotal(row.type) > 0} disabled={roundLocked}
                                onMouseEnter={() => setHoveredCoverage({ type: row.type })}
                                onMouseLeave={() => setHoveredCoverage(null)}
                                onFocus={() => setHoveredCoverage({ type: row.type })}
                                onBlur={() => setHoveredCoverage(null)}
                                onClick={() => addBet(row.type)}
                            >{row.label}{betTotal(row.type) ? placedChip(betTotal(row.type), 'rou-placed-chip-small') : null}</button>
                        ))}
                    </div>
                    <div className="rou-extra-row">
                        {[
                            { type: 'low', label: '1-18' },
                            { type: 'even', label: 'Even' },
                            { type: 'red', label: 'Red' },
                            { type: 'black', label: 'Black' },
                            { type: 'odd', label: 'Odd' },
                            { type: 'high', label: '19-36' },
                        ].map(row => (
                            <button key={row.type} type="button"
                                className={`rou-extra-cell ${betTotal(row.type) ? 'has-bet' : ''}`}
                                aria-label={betLabel(row.type)} aria-pressed={betTotal(row.type) > 0} disabled={roundLocked}
                                onMouseEnter={() => setHoveredCoverage({ type: row.type })}
                                onMouseLeave={() => setHoveredCoverage(null)}
                                onFocus={() => setHoveredCoverage({ type: row.type })}
                                onBlur={() => setHoveredCoverage(null)}
                                onClick={() => addBet(row.type)}
                            >{row.label}{betTotal(row.type) ? placedChip(betTotal(row.type), 'rou-placed-chip-small') : null}</button>
                        ))}
                    </div>
                    <section className="rou-call-strip" aria-label="French racetrack call bets">
                        <div className="rou-call-strip-head">
                            <div>
                                <span>French racetrack</span>
                                <strong>Call bets</strong>
                            </div>
                            <button type="button" className="rou-call-toggle" aria-expanded={callBetsOpen} onClick={() => setCallBetsOpen(value => !value)}>
                                {callBetsOpen ? 'Hide strip' : 'Show strip'}
                            </button>
                        </div>
                        {callBetsOpen && (
                            <div className="rou-call-strip-body">
                                <div className="rou-call-grid">
                                    {FRENCH_CALL_BETS.map(call => {
                                        const active = bets.some(bet => bet.callId === call.id)
                                        return (
                                            <button key={call.id} type="button" className={`rou-call-cell ${active ? 'has-bet' : ''}`} disabled={roundLocked}
                                                aria-label={`${call.label}, ${call.chips} chips`} aria-pressed={active}
                                                onMouseEnter={() => setHoveredCoverage({ type: call.id })}
                                                onMouseLeave={() => setHoveredCoverage(null)}
                                                onClick={() => addCallBet(call)}>
                                                <b>{call.label}</b>
                                                <small>{call.chips} chips{active ? ' · active' : ''}</small>
                                            </button>
                                        )
                                    })}
                                </div>
                                <div className="rou-neighbour-row">
                                    <span className="rou-neighbour-label">Neighbors ±2</span>
                                    <div className="rou-neighbour-chips" role="group" aria-label="Neighbors plus or minus two quick bets">
                                        {Array.from({ length: 37 }, (_, number) => (
                                            <button key={number} type="button" className={`rou-neighbour-chip ${bets.some(bet => bet.callId === `neighbours-${number}`) ? 'has-bet' : ''}`} disabled={roundLocked}
                                                aria-label={`Neighbors plus or minus two around ${number}`} onClick={() => addNeighboursBet(number)}>{number}</button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}
                    </section>
                </details>
            </div>
            </CoreStageFrame>
            <BigWinOverlay trigger={bigWin.trigger} profit={bigWin.profit} multiplier={bigWin.multiplier} threshold={getBigWinThreshold('roulette')} />
            <EducationPanel definition={definition} betAmount={chip} winProbability={18 / 37} payoutMultiplier={2} balance={balance} recentProfit={recentProfit} />
        </GameShell>
    )
}
