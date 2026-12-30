import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Hand as SolverHand } from 'pokersolver'
import { useCredits } from '../../../context/CreditContext'
import { useAudio } from '../../../audio/AudioProvider'
import { useSfx } from '../../../audio/useSfx'
import { useGameBgm } from '../../../audio/useBgm'
import { formatCredits } from '../../../utils/simulationMath'
import { claimEscape } from '../../../utils/escapeClaims'
import { applyAction, createInitialState, dealNext, legalActions, startHand } from '../../../poker/engine/Game'
import { icmEquity } from '../../../poker/icm'
import HeuristicBot from '../../../poker/bots/HeuristicBot'
import { preloadGto } from '../../../poker/gto/loader'
import { normalizeDecisionContext, resolveDecision } from '../../../poker/strategy/decisionContract'
import { currentDecisionSource } from '../../../poker/strategy/strategySource'
import CoachPanel from './CoachPanel'
import RangeBrowser from './RangeBrowser'
import HandHistoryTab, { recordHand } from './HandHistoryTab'
import { useScrollActionIntoView } from '../../../hooks/useScrollActionIntoView'
import { useCancellableFrames, useCancellableTimeouts } from '../../../utils/scheduling'
import { recordGameAuthorityFinal } from '../../../authority/gameLedger'
import CardFace, { CardBack } from '../../ui/CardFace'
import confetti from 'canvas-confetti'
import './PokerGame.css'

const BUY_INS = [100, 250, 500, 1000, 5000, 25000, 100000, 500000]
const POKER_ASSETS = {
    cardBack: '/assets/games/cards/card-back-lux.webp',
    felt: '/assets/games/poker/poker-felt.webp',
    backdrop: '/assets/games/backdrops/backdrop-felt-green.webp',
    dealer: '/assets/games/poker/poker-dealer-button.webp',
    smallBlind: '/assets/games/poker/poker-blinds-sb.webp',
    bigBlind: '/assets/games/poker/poker-blinds-bb.webp',
    avatar: index => `/assets/games/poker/poker-avatar-${index}.webp`,
    chip: value => {
        const amount = Number(value) || 0
        if (amount >= 500) return '/assets/games/chips/chip-500.webp'
        if (amount >= 100) return '/assets/games/chips/chip-100.webp'
        if (amount >= 25) return '/assets/games/chips/chip-25.webp'
        if (amount >= 5) return '/assets/games/chips/chip-5.webp'
        return '/assets/games/chips/chip-1.webp'
    },
}
// 6-max sit-and-go: real tournament. No rebuys once seated, play to elimination,
// top 3 paid from the 6-buy-in prize pool at 50/30/20.
const SNG_SEATS = 6
const SNG_PAYOUTS = [0.5, 0.3, 0.2]
const LEVEL_HANDS = 10
// Curated blind ladder (bb). Escalates gently — roughly +50% a step instead of
// the old 20*2^level doubling that crushed 50bb stacks under 6bb by hand ~18 and
// forced everyone into push/fold jams. Caps out so deep play survives late.
const BLIND_LADDER = [20, 30, 40, 60, 80, 120, 160, 240, 320, 480]
const BOT_PERSONAS = [
    { name: 'lucky_lemur', avatar: 1, aggression: 0.52, pokerStyle: 'whale', chat: ['glgl', 'small pot poker', 'river saved me'] },
    { name: 'binary_bee', avatar: 2, aggression: 0.38, pokerStyle: 'analyst', chat: ['range says call', 'too many bluffs?', 'checking back'] },
    { name: 'oddsmonkey', avatar: 3, aggression: 0.68, pokerStyle: 'analyst', chat: ['pot odds say yes', 'thin value?', 'priced in'] },
    { name: 'crash_capt', avatar: 4, aggression: 0.82, pokerStyle: 'loose-aggressive', chat: ['pressure spot', 'big sizing', 'no fear'] },
    { name: 'plinko_pat', avatar: 5, aggression: 0.47, pokerStyle: 'cautious', chat: ['bouncy flop', 'one time', 'variance lol'] },
    { name: 'turn_barrel', avatar: 1, aggression: 0.74, pokerStyle: 'loose-aggressive', chat: ['barrel card', 'polar now', 'turn is mine'] },
    { name: 'nit_nova', avatar: 2, aggression: 0.29, pokerStyle: 'tight-passive', chat: ['not defending that', 'discipline', 'folding range'] },
    { name: 'river_raccoon', avatar: 3, aggression: 0.58, pokerStyle: 'analyst', chat: ['river spot', 'show me', 'thin call'] },
    { name: 'solver_sam', avatar: 4, aggression: 0.61, pokerStyle: 'analyst', chat: ['mixed node', 'spr matters', 'balanced enough'] },
    { name: 'bubble_ace', avatar: 5, aggression: 0.43, pokerStyle: 'cautious', chat: ['survive first', 'ladder brain', 'no punt'] },
    { name: 'value_vix', avatar: 1, aggression: 0.55, pokerStyle: 'analyst', chat: ['thin value!', 'snap call', 'two-pair good'] },
    { name: 'donk_dora', avatar: 2, aggression: 0.65, pokerStyle: 'whale', chat: ['donk lead', 'no time to waste', 'shove it'] },
    { name: 'mtt_max', avatar: 3, aggression: 0.7, pokerStyle: 'loose-aggressive', chat: ['final-table mode', 'icm pressure', 'short stack ammo'] },
    { name: 'straddle_sue', avatar: 4, aggression: 0.78, pokerStyle: 'loose-aggressive', chat: ['straddle pot', 'open jam', 'level it up'] },
    { name: 'fish_finn', avatar: 5, aggression: 0.34, pokerStyle: 'whale', chat: ['call call call', 'I had a draw', 'nh'] },
]

function blindLevelForHand(handNumber) {
    const level = Math.min(BLIND_LADDER.length - 1, Math.floor((handNumber - 1) / LEVEL_HANDS))
    const bb = BLIND_LADDER[level]
    return { level: level + 1, sb: Math.floor(bb / 2), bb, ante: level >= 3 ? Math.max(1, Math.floor(bb / 10)) : 0 }
}

function cashGameLevel() {
    return { level: 1, sb: 5, bb: 10, ante: 0 }
}

function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd']
    const v = n % 100
    return n + (s[(v - 20) % 10] || s[v] || s[0])
}

function suitGlyph(s) { return s === 'h' ? '\u2665' : s === 'd' ? '\u2666' : s === 's' ? '\u2660' : '\u2663' }
function suitClass(s) { return (s === 'h' || s === 'd') ? 'red' : 'black' }
function rankPretty(r) { return r === 'T' ? '10' : r }
function cardCode(card) {
    if (!card) return ''
    return `${rankPretty(card[0])}${suitGlyph(card[1])}`
}
function prettyStreet(street) {
    if (!street) return 'Waiting'
    if (street === 'showdown') return 'Showdown'
    return street.charAt(0).toUpperCase() + street.slice(1)
}

function heroHandStrength(hole, community) {
    if (!hole?.length) return 'Waiting for cards'
    if (!community?.length) return 'Preflop · live cards'
    try {
        const cards = [...hole, ...community].map(card => card.toUpperCase())
        return SolverHand.solve(cards).descr
    } catch {
        return 'Live hand'
    }
}

// Short read-tag per play style so opponent tendencies are legible at a glance.
const STYLE_TAGS = {
    'tight-passive': { label: 'Rock', tone: 'rock' },
    'loose-aggressive': { label: 'LAG', tone: 'lag' },
    whale: { label: 'Fish', tone: 'fish' },
    cautious: { label: 'Nit', tone: 'nit' },
    analyst: { label: 'TAG', tone: 'tag' },
}
function styleTag(style) {
    const key = typeof style === 'string' ? style : style?.pokerStyle || style?.id
    return STYLE_TAGS[key] || null
}

const DIFFICULTY_TUNING = { beginner: -0.18, intermediate: -0.06, advanced: 0.06 }

function difficultyRoll() {
    const r = Math.random()
    if (r < 0.18) return 'beginner'
    if (r < 0.74) return 'intermediate'
    return 'advanced'
}

function makePersona(slotId, usedNames) {
    const pool = BOT_PERSONAS.filter(p => !usedNames.has(p.name))
    const candidates = pool.length ? pool : BOT_PERSONAS
    const base = candidates[Math.floor(Math.random() * candidates.length)]
    const difficulty = difficultyRoll()
    return {
        ...base,
        id: slotId,
        difficulty,
        aggression: Math.max(0.18, Math.min(0.92, base.aggression + DIFFICULTY_TUNING[difficulty])),
        avatar: base.avatar,
    }
}

function samplePersonas() {
    const used = new Set()
    const out = []
    for (let i = 0; i < 5; i += 1) {
        const persona = makePersona(`bot${i}`, used)
        used.add(persona.name)
        out.push(persona)
    }
    return out
}

function botLine(persona, decision, state) {
    const pot = state?.pot || 0
    if (decision.type === 'raise') return decision.amount > pot ? (persona.difficulty === 'advanced' ? 'ICM pressure' : 'overbet pressure') : persona.chat[Math.floor(Math.random() * persona.chat.length)]
    if (decision.type === 'fold') return ['not defending that', 'too expensive', 'live to fight'][Math.floor(Math.random() * 3)]
    if (decision.type === 'call') return ['priced in', 'call and see', 'sticky one'][Math.floor(Math.random() * 3)]
    return ['check it', 'pot control', 'free card?'][Math.floor(Math.random() * 3)]
}

function PokerCard({ card, hidden, dealing = true }) {
    if (!card) return <div className="pk-card empty">--</div>
    if (hidden) return <CardBack size="md" dealing={dealing} className="pk-card hidden" />
    return <CardFace rank={rankPretty(card[0])} suit={card[1]} size="md" dealing={dealing} className={`pk-card ${suitClass(card[1])}`} />
}

function PokerChipStack({ value, tone = 'gold', compact = false }) {
    const numericValue = Number(value) || 0
    const chipCount = Math.min(6, Math.max(2, Math.ceil(Math.log10(numericValue + 10))))
    return (
        <span className={`pk-chip-stack pk-chip-stack-${tone} ${compact ? 'is-compact' : ''}`} aria-label={`${formatCredits(numericValue)} chips`}>
            <span className="pk-chip-stack-art" aria-hidden="true">
                {Array.from({ length: chipCount }, (_, index) => (
                    <img key={index} src={POKER_ASSETS.chip(numericValue)} alt="" loading="lazy" />
                ))}
            </span>
            <span>{formatCredits(numericValue)}</span>
        </span>
    )
}

export default function PokerGame() {
    useGameBgm('poker', 'idle')
    const navigate = useNavigate()
    const { balance, placeBet, addWinnings, grantPracticeCredits, showToast } = useCredits()
    const { play: playSound } = useAudio()
    const pokerSfx = useSfx('blackjack')

    const [state, setState] = useState(null)
    const [seated, setSeated] = useState(false)
    const [chat, setChat] = useState([
        { id: 1, user: 'lucky_lemur', text: 'gg good luck' },
        { id: 2, user: 'binary_bee', text: 'limp limp limp' },
    ])
    const [chatInput, setChatInput] = useState('')
    const [raiseAmount, setRaiseAmount] = useState(null)
    const [raiseOpen, setRaiseOpen] = useState(false)
    const [tab, setTab] = useState('history')
    const [buyIn, setBuyIn] = useState(1000)
    const [format, setFormat] = useState('sng')
    const [handNumber, setHandNumber] = useState(1)
    const [sngComplete, setSngComplete] = useState(false)
    const [sngPlacements, setSngPlacements] = useState([])
    const [sngResult, setSngResult] = useState(null)
    const prizePoolRef = useRef(0)
    const { schedule } = useCancellableTimeouts()
    const { requestFrame } = useCancellableFrames()
    const [bubbles, setBubbles] = useState({})
    const [confirmCashout, setConfirmCashout] = useState(false)
    const [pendingExit, setPendingExit] = useState(null)
    // While the exit guard is up it owns Escape. It must CONSUME the key, not
    // merely claim it: a claim with no handler blocks the drawer and leaves the
    // user with a key that does nothing. Escape dismisses the guard exactly like
    // its "Stay seated" control, which is the safe default — an accidental
    // Escape must never abandon table chips.
    useEffect(() => {
        if (!pendingExit) return undefined
        return claimEscape(() => {
            setPendingExit(null)
            return true
        })
    }, [pendingExit])

    const [rotationLog, setRotationLog] = useState([])
    const [rebuyPrompt, setRebuyPrompt] = useState(false)
    const [chipMotions, setChipMotions] = useState([])
    const [thinkProgress, setThinkProgress] = useState(0)
    const [postflopChart, setPostflopChart] = useState(null)
    const stepTimer = useRef(null)
    const lastRecordedShowdown = useRef(null)
    const heroStartStackRef = useRef(0)
    const lastHandStartHistoryLen = useRef(-1)
    const initialBuyInRef = useRef(0)
    const pokerSessionIdRef = useRef(null)
    const pokerSessionStakeRef = useRef(0)
    const pokerSessionBalanceBeforeRef = useRef(0)
    const eliminatedRef = useRef({})
    const placementOrderRef = useRef([])
    const handStartStacksRef = useRef({})
    const lastPutInRef = useRef({})
    const actionsRef = useRef(null)
    const thinkRafRef = useRef(null)
    const thinkStartRef = useRef(0)
    const tableRef = useRef(null)

    const affordableBuyIns = useMemo(
        () => BUY_INS.filter(amount => amount <= Math.max(0, Number(balance) || 0)),
        [balance],
    )

    useEffect(() => {
        if (affordableBuyIns.length > 0 && !affordableBuyIns.includes(buyIn)) {
            setBuyIn(affordableBuyIns[affordableBuyIns.length - 1])
        }
    }, [affordableBuyIns, buyIn])

    useEffect(() => {
        let active = true
        preloadGto().then(([, postflop]) => {
            if (active) setPostflopChart(postflop)
        })
        return () => { active = false }
    }, [])

    useEffect(() => {
        if (!state || !state.players?.length) return
        const hero = state.players.find(p => p.isHuman)
        if (!hero) return
        const street = state.street
        const handStartedNow = street === 'preflop' && state.community.length === 0 && lastHandStartHistoryLen.current !== state.history.length
        if (handStartedNow && hero.lastAction === null) {
            heroStartStackRef.current = hero.stack + (hero.putIn || 0)
            lastHandStartHistoryLen.current = state.history.length
            lastRecordedShowdown.current = null
            handStartStacksRef.current = Object.fromEntries(
                state.players.map(p => [p.id, (p.stack || 0) + (p.putIn || 0)])
            )
        }
    }, [state])

    useEffect(() => {
        if (!state) {
            lastPutInRef.current = {}
            return
        }
        const motions = []
        const next = {}
        for (let i = 0; i < state.players.length; i += 1) {
            const p = state.players[i]
            const key = p.id
            const put = p.putIn || 0
            const prev = lastPutInRef.current[key] ?? 0
            if (put > prev) {
                motions.push({
                    id: `${key}-${state.history.length}-${Math.random().toString(16).slice(2, 6)}`,
                    seat: i,
                    amount: put - prev,
                    ts: Date.now(),
                })
            }
            next[key] = put
        }
        lastPutInRef.current = next
        if (motions.length) {
            setChipMotions(prev => [...prev.slice(-12), ...motions])
            const ids = motions.map(m => m.id)
            schedule(() => {
                setChipMotions(prev => prev.filter(m => !ids.includes(m.id)))
            }, 1100)
        }
    }, [schedule, state])

    const enterPokerSession = (selectedFormat = format, selectedBuyIn = buyIn) => {
        if (balance < selectedBuyIn) {
            showToast('error', `Need ${formatCredits(selectedBuyIn)}`, 'Add credits to sit down')
            return
        }
        const balanceBefore = balance
        if (!placeBet(selectedBuyIn, 'Poker buy-in')) return
        pokerSessionIdRef.current = `poker-${selectedFormat}-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now()}`
        pokerSessionStakeRef.current = selectedBuyIn
        pokerSessionBalanceBeforeRef.current = balanceBefore
        const blindLevel = selectedFormat === 'cash' ? cashGameLevel() : blindLevelForHand(1)
        const personas = samplePersonas()
        const seats = [
            { id: 'you', name: 'you', stack: selectedBuyIn, isHuman: true },
            ...personas.map(p => ({ id: p.id, name: p.name, stack: selectedBuyIn, avatar: p.avatar, persona: p, pokerStyle: p.pokerStyle })),
        ]
        const init = createInitialState({ players: seats, sb: blindLevel.sb, bb: blindLevel.bb, ante: blindLevel.ante, buttonIndex: 4 })
        initialBuyInRef.current = selectedBuyIn
        prizePoolRef.current = selectedFormat === 'sng' ? SNG_SEATS * selectedBuyIn : 0
        eliminatedRef.current = {}
        placementOrderRef.current = []
        setFormat(selectedFormat)
        setState(startHand(init))
        setHandNumber(1)
        setSngComplete(false)
        setSngPlacements([])
        setSngResult(null)
        setSeated(true)
        setRotationLog([])
        setConfirmCashout(false)
        setRebuyPrompt(false)
        setChipMotions([])
        setThinkProgress(0)
        playSound('deal')
        pokerSfx.play('deal')
        requestFrame(() => {
            const table = tableRef.current
            if (table && table.getBoundingClientRect().top < 0) {
                table.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            }
        })
    }

    useEffect(() => {
        if (!state) return
        if (state.street === 'showdown') return
        if (state.toAct < 0) {
            const stepTimerId = window.setTimeout(() => {
                setState(prev => {
                    if (!prev || prev.street === 'showdown' || prev.toAct >= 0) return prev
                    return applyAction(prev, { type: 'check' })
                })
            }, 250)
            return () => window.clearTimeout(stepTimerId)
        }
        const p = state.players[state.toAct]
        if (!p || p.isHuman) {
            setThinkProgress(0)
            return
        }
        thinkStartRef.current = performance.now()
        setThinkProgress(0)
        // Keep the table lively while preserving a brief readable thinking beat.
        // Bots always resolve inside the 320–500ms pacing window so the hero sees
        // the action dock immediately after sitting down.
        const thinkMs = Math.round(320 + Math.random() * 60 + Math.random() * 60 + Math.random() * 60)
        const tick = () => {
            const elapsed = performance.now() - thinkStartRef.current
            const ratio = Math.min(1, elapsed / thinkMs)
            setThinkProgress(ratio)
            if (ratio < 1) thinkRafRef.current = window.requestAnimationFrame(tick)
        }
        thinkRafRef.current = window.requestAnimationFrame(tick)
        const decideTimer = window.setTimeout(() => {
            const persona = p.persona || { aggression: 0.5, chat: ['nice'] }
            const blindPressure = Math.min(0.1, Math.max(0, (state.bb || 20) / Math.max(1, p.stack + (p.putIn || 0))) * 0.55)
            const anteFactor = state.ante > 0 ? 0.04 : 0
            const decision = HeuristicBot({
                state,
                seatIndex: state.toAct,
                aggression: Math.min(0.96, persona.aggression + blindPressure + anteFactor),
                difficulty: persona.difficulty || 'intermediate',
                persona: persona.pokerStyle || persona,
                postflopChart,
            })
            setState(prev => applyAction(prev, decision))
            setThinkProgress(0)
            playSound(decision.type === 'fold' ? 'click' : decision.type === 'raise' ? 'flip' : 'tick')
            pokerSfx.play(decision.type === 'fold' ? 'click' : decision.type === 'raise' ? 'chip' : 'click')
            if (Math.random() < 0.42) {
                const text = botLine(persona, decision, state)
                setChat(prev => [...prev.slice(-30), { id: Date.now(), user: p.name, text }])
                setBubbles(prev => ({ ...prev, [p.id]: text }))
                schedule(() => setBubbles(prev => {
                    const next = { ...prev }
                    delete next[p.id]
                    return next
                }), 2800)
            }
        }, thinkMs)
        const escapeTimer = window.setTimeout(() => {
            setState(prev => {
                if (!prev || prev.street === 'showdown') return prev
                const cur = prev.players[prev.toAct]
                if (!cur || cur.isHuman || cur.id !== p.id) return prev
                console.warn('[PokerGame] bot escape-hatch fold:', p.name, 'seat', state.toAct)
                return applyAction(prev, { type: 'fold' })
            })
        }, 5000)
        stepTimer.current = { decideTimer, escapeTimer }
        return () => {
            window.clearTimeout(decideTimer)
            window.clearTimeout(escapeTimer)
            if (thinkRafRef.current) window.cancelAnimationFrame(thinkRafRef.current)
            setThinkProgress(0)
        }
    }, [state, playSound, postflopChart, schedule])

    const acts = state ? legalActions(state) : []
    const human = state ? state.players.find(p => p.isHuman) : null
    const isHumanTurn = state && state.toAct >= 0 && state.players[state.toAct]?.isHuman
    const hasLiveTableStack = Boolean(seated && state && human && (human.stack || 0) > 0)
    const playersLeft = state ? state.players.filter(p => (p.stack || 0) > 0).length : 0
    const heroIcmEquity = useMemo(() => {
        if (!state || format !== 'sng') return null
        const survivors = state.players.filter(p => (p.stack || 0) > 0)
        if (survivors.length < 2 || survivors.length > SNG_PAYOUTS.length + 1) return null
        const pool = prizePoolRef.current || 0
        if (pool <= 0) return null
        const payouts = SNG_PAYOUTS.slice(0, survivors.length).map(f => f * pool)
        const eq = icmEquity(survivors.map(p => p.stack || 0), payouts)
        const heroIdx = survivors.findIndex(p => p.isHuman)
        return heroIdx >= 0 ? Math.round(eq[heroIdx]) : null
    }, [state, format])

    useScrollActionIntoView(actionsRef, Boolean(isHumanTurn), [isHumanTurn], { block: 'nearest' })

    const decision = useMemo(() => {
        if (!state || !human || !isHumanTurn) return { state: 'unavailable', reason: 'MISSING_HERO_TURN', provenance: null, result: null }
        const normalized = normalizeDecisionContext({
            game: state,
            format,
            heroId: human.id,
            configuredSeatCount: SNG_SEATS,
            legalActions: acts,
            sng: format === 'sng' ? { payoutSignature: SNG_PAYOUTS, icmModel: 'malmuth-harville-v1' } : undefined,
        })
        if (!normalized.ok) return { state: 'unavailable', reason: normalized.reason, provenance: null, result: null }
        return resolveDecision({ context: normalized.context, source: currentDecisionSource(normalized.context) })
    }, [state, human, isHumanTurn, format, acts])

    const coachTable = useMemo(() => {
        if (!state || !human || !isHumanTurn) return null
        const toCall = Math.max(0, (state.currentBet || 0) - (human.putIn || 0))
        const rivals = state.players.filter(p => p.id !== human.id && (p.status === 'active' || p.status === 'allin'))
        const biggestRival = rivals.reduce((max, p) => Math.max(max, (p.stack || 0) + (p.putIn || 0)), 0)
        return {
            pot: state.pot || 0,
            toCall,
            effectiveStack: Math.min((human.stack || 0) + (human.putIn || 0), biggestRival),
            bb: state.bb || 0,
            legalActions: acts.map(a => a.type),
        }
    }, [state, human, isHumanTurn, acts])

    useEffect(() => {
        if (!isHumanTurn && raiseOpen) setRaiseOpen(false)
    }, [isHumanTurn, raiseOpen])

    // Keep the sizing controls ready the moment the hero gets the action. The
    // dock remains stable through bot turns, then upgrades to the live controls
    // without requiring an extra reveal click.
    useEffect(() => {
        const canRaise = acts.some(a => a.type === 'raise')
        if (isHumanTurn && canRaise) setRaiseOpen(true)
        else if (!canRaise && raiseOpen) setRaiseOpen(false)
    }, [isHumanTurn, acts, raiseOpen])

    useEffect(() => {
        if (!hasLiveTableStack) return undefined
        const warn = (event) => {
            event.preventDefault()
            event.returnValue = 'Cash out before leaving poker or your current table stack will not return to balance.'
        }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [hasLiveTableStack])

    useEffect(() => {
        if (!hasLiveTableStack) return undefined
        const blockAnchorExit = (event) => {
            if (event.defaultPrevented) return
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            const anchor = event.target.closest?.('a[href]')
            if (!anchor) return
            const href = anchor.getAttribute('href') || ''
            if (!href || href.startsWith('#')) return
            const url = new URL(href, window.location.href)
            if (url.origin === window.location.origin && url.pathname === '/poker') return
            event.preventDefault()
            event.stopPropagation()
            setPendingExit({ kind: 'link', href: url.href, internalPath: url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null })
        }
        document.addEventListener('click', blockAnchorExit, true)
        return () => document.removeEventListener('click', blockAnchorExit, true)
    }, [hasLiveTableStack])

    useEffect(() => {
        if (!hasLiveTableStack) return undefined
        window.history.pushState({ gampoPokerGuard: true }, '', window.location.href)
        const blockBackExit = () => {
            setPendingExit({ kind: 'back', internalPath: '/' })
            window.history.pushState({ gampoPokerGuard: true }, '', window.location.href)
        }
        window.addEventListener('popstate', blockBackExit)
        return () => window.removeEventListener('popstate', blockBackExit)
    }, [hasLiveTableStack])

    const leaveToHub = (event) => {
        if (!hasLiveTableStack) return
        event.preventDefault()
        setPendingExit({ kind: 'hub', internalPath: '/' })
    }

    const completePendingExit = (target = pendingExit) => {
        setPendingExit(null)
        if (!target) return
        if (target.internalPath) navigate(target.internalPath)
        else if (target.href) window.location.assign(target.href)
    }

    useEffect(() => {
        if (!state || state.street !== 'showdown' || !human) return
        const sigKey = state.history.length + ':' + state.winners.map(w => `${w.id}:${w.share}`).join(',')
        if (lastRecordedShowdown.current === sigKey) return
        lastRecordedShowdown.current = sigKey
        const heroWin = state.winners.find(w => w.id === human.id)
        if (typeof document !== 'undefined' && typeof document.createElement === 'function' && heroWin) {
            confetti({ particleCount: 52, spread: 68, startVelocity: 31, scalar: 0.78, colors: ['#f6c85f', '#fff1b8', '#d7a943'], disableForReducedMotion: true })
        }
        pokerSfx.play('reveal')
        pokerSfx.play(heroWin ? 'win' : 'lose')
        const startStack = heroStartStackRef.current || 0
        const finalStack = human.stack || 0
        const handProfit = startStack > 0 ? (finalStack - startStack) : ((heroWin?.share || 0) - (human.putIn || 0))
        const wagered = startStack > 0 ? Math.max(0, startStack - finalStack + Math.max(0, handProfit)) : (human.putIn || 0)
        recordHand({
            id: `hand-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
            label: heroWin ? (heroWin.hand || 'Won') : 'Folded/Lost',
            profit: handProfit,
            betAmount: wagered,
            meta: { winners: state.winners.map(w => w.id), street: state.street, startStack, finalStack },
        })
        if ((human.stack || 0) <= 0 && format === 'cash') {
            setRebuyPrompt(true)
        }
    }, [state, human, format])

    const handleAction = (act) => {
        if (!isHumanTurn) return
        playSound(act.type === 'fold' ? 'click' : act.type === 'raise' ? 'flip' : 'tick')
        pokerSfx.play(act.type === 'fold' ? 'click' : act.type === 'raise' ? 'chip' : 'click')
        setState(prev => applyAction(prev, act))
    }

    // Cash game only: busted bots buy back in with a fresh persona so the table
    // stays 6-handed. SNG never rotates — busts are eliminations.
    const rotateBustedBots = (prev) => {
        if (!prev) return prev
        const next = structuredClone(prev)
        const usedNames = new Set(next.players.map(p => p.persona?.name || p.name))
        const reseat = []
        const buyAmount = initialBuyInRef.current || buyIn
        for (let i = 0; i < next.players.length; i += 1) {
            const seat = next.players[i]
            if (seat.isHuman) continue
            if ((seat.stack || 0) > 0) continue
            const fresh = makePersona(seat.id, usedNames)
            usedNames.delete(seat.persona?.name || seat.name)
            usedNames.add(fresh.name)
            seat.name = fresh.name
            seat.stack = buyAmount
            seat.avatar = fresh.avatar
            seat.persona = fresh
            seat.pokerStyle = fresh.pokerStyle
            seat.status = 'active'
            seat.putIn = 0
            seat.lastAction = null
            seat.hole = []
            reseat.push(fresh.name)
        }
        if (reseat.length) {
            setRotationLog(prevLog => [
                { id: Date.now(), names: reseat, hand: handNumber + 1, ts: Date.now() },
                ...prevLog,
            ].slice(0, 10))
        }
        return next
    }

    const settlePokerAuthoritySession = (payout, exitReason) => {
        const roundId = pokerSessionIdRef.current
        if (!roundId) return
        pokerSessionIdRef.current = null
        const stake = pokerSessionStakeRef.current
        const balanceBeforeRound = pokerSessionBalanceBeforeRef.current
        pokerSessionStakeRef.current = 0
        void recordGameAuthorityFinal({
            gameId: 'poker',
            roundId,
            label: format === 'sng' ? 'Poker SNG' : 'Poker Cash',
            stake,
            payout,
            balanceBeforeRound,
            selected: { gameId: 'poker', format, exitReason },
        })
    }

    // Award the SNG prize pool by finishing place (top 3 pay 50/30/20).
    const finishSng = (placements, heroPlace) => {
        const pool = prizePoolRef.current || 0
        const payoutFrac = SNG_PAYOUTS[heroPlace - 1] || 0
        const prize = Math.round(pool * payoutFrac)
        if (prize > 0) addWinnings(prize, `Poker SNG — ${ordinal(heroPlace)} place`)
        settlePokerAuthoritySession(prize, `sng-place-${heroPlace}`)
        setSngPlacements(placements)
        setSngResult({ place: heroPlace, prize, seats: SNG_SEATS, pool })
        setSngComplete(true)
        showToast(
            prize > 0 ? 'win' : 'loss',
            `SNG finished — ${ordinal(heroPlace)} of ${SNG_SEATS}`,
            prize > 0 ? `Won ${formatCredits(prize)}` : 'Out of the money',
        )
        setState(null); setSeated(false); setConfirmCashout(false); setRebuyPrompt(false)
    }

    // SNG progression: record eliminations from the just-finished hand, then
    // either end the tournament (human busted or heads-up decided) or deal on.
    const advanceSng = () => {
        const startStacks = handStartStacksRef.current || {}
        const survivors = state.players.filter(p => (p.stack || 0) > 0)
        const aliveAfter = survivors.length
        const newlyOut = state.players.filter(
            p => (p.stack || 0) <= 0 && !eliminatedRef.current[p.id]
        )
        // Larger starting stack finishes in the better (lower-numbered) place.
        newlyOut.sort((a, b) => (startStacks[b.id] || 0) - (startStacks[a.id] || 0))
        newlyOut.forEach((p, idx) => {
            eliminatedRef.current[p.id] = { place: aliveAfter + idx + 1, name: p.name, isHuman: !!p.isHuman }
        })

        const placeList = () => {
            const out = Object.values(eliminatedRef.current)
            if (aliveAfter === 1) out.push({ place: 1, name: survivors[0].name, isHuman: !!survivors[0].isHuman })
            return out.sort((a, b) => a.place - b.place)
        }

        const heroRec = eliminatedRef.current['you']
        if (heroRec) {
            finishSng(placeList(), heroRec.place)
            return
        }
        if (aliveAfter <= 1) {
            // Human is the last player standing — 1st place.
            finishSng(placeList(), 1)
            return
        }

        const nextHandNumber = handNumber + 1
        const blindLevel = blindLevelForHand(nextHandNumber)
        setHandNumber(nextHandNumber)
        setState(prev => dealNext({ ...prev, sb: blindLevel.sb, bb: blindLevel.bb, ante: blindLevel.ante }))
        setConfirmCashout(false)
    }

    const nextHand = () => {
        if (!state) return
        if (format === 'sng') {
            advanceSng()
            return
        }
        if ((human?.stack || 0) <= 0) {
            setRebuyPrompt(true)
            return
        }
        const nextHandNumber = handNumber + 1
        const blindLevel = cashGameLevel()
        setHandNumber(nextHandNumber)
        setState(prev => {
            const rotated = rotateBustedBots(prev)
            return dealNext({ ...rotated, sb: blindLevel.sb, bb: blindLevel.bb, ante: blindLevel.ante })
        })
        setConfirmCashout(false)
    }

    const cashOut = (force = false, afterCashout = null) => {
        if (!state || !human || format === 'sng') return
        const midHand = state.street !== 'showdown' && state.street !== 'idle' && human.status !== 'folded'
        if (midHand && !force) {
            setConfirmCashout(true)
            return
        }
        const finalStack = human.stack || 0
        if (finalStack > 0) addWinnings(finalStack, 'Poker cashout')
        settlePokerAuthoritySession(finalStack, 'cashout')
        showToast('bet', 'Left the table', `Cashed out ${formatCredits(finalStack)}`)
        setState(null); setSeated(false); setSngComplete(false); setConfirmCashout(false); setRebuyPrompt(false)
        if (afterCashout) schedule(afterCashout, 0)
    }

    const cashOutAndExit = () => {
        const target = pendingExit
        cashOut(true, () => completePendingExit(target))
    }

    const forfeitSng = () => {
        settlePokerAuthoritySession(0, 'sng-forfeit')
        showToast('loss', 'Forfeited Sit-and-Go', 'Tournament chips cannot be cashed out')
        setState(null); setSeated(false); setSngComplete(false); setConfirmCashout(false); setRebuyPrompt(false); setPendingExit(null)
    }

    const abandonAndExit = () => {
        const target = pendingExit
        settlePokerAuthoritySession(0, format === 'sng' ? 'sng-forfeit' : 'abandoned')
        showToast('loss', format === 'sng' ? 'Forfeited Sit-and-Go' : 'Left poker without cashing out', format === 'sng' ? 'Tournament entry was forfeited' : 'Table stack was abandoned')
        setState(null); setSeated(false); setSngComplete(false); setConfirmCashout(false); setRebuyPrompt(false); setPendingExit(null)
        schedule(() => completePendingExit(target), 0)
    }

    const topUp = () => {
        if (!state || !human) return
        const buyAmount = initialBuyInRef.current || buyIn
        const need = Math.max(0, buyAmount - (human.stack || 0))
        if (need <= 0) {
            showToast('info', 'Already at full buy-in', `${formatCredits(human.stack)}`)
            return
        }
        if (balance < need) {
            showToast('error', `Need ${formatCredits(need)}`, 'Add credits to top up')
            return
        }
        if (!placeBet(need, 'Poker top-up')) return
        pokerSessionStakeRef.current += need
        setState(prev => {
            if (!prev) return prev
            const next = structuredClone(prev)
            const seat = next.players.find(p => p.isHuman)
            if (seat) {
                seat.stack += need
                if (seat.status === 'sittingOut') seat.status = 'active'
            }
            return next
        })
        showToast('bet', 'Topped up', `+${formatCredits(need)}`)
    }

    const rebuy = () => {
        if (!state || !human) return
        const buyAmount = initialBuyInRef.current || buyIn
        if (balance < buyAmount) {
            showToast('error', `Need ${formatCredits(buyAmount)}`, 'Add credits to rebuy')
            return
        }
        if (!placeBet(buyAmount, 'Poker rebuy')) return
        pokerSessionStakeRef.current += buyAmount
        setState(prev => {
            if (!prev) return prev
            const next = structuredClone(prev)
            const seat = next.players.find(p => p.isHuman)
            if (seat) {
                seat.stack += buyAmount
                seat.status = 'active'
            }
            return next
        })
        setRebuyPrompt(false)
        showToast('bet', 'Rebought', `+${formatCredits(buyAmount)}`)
    }

    const declineRebuy = () => {
        settlePokerAuthoritySession(0, 'busted')
        showToast('loss', 'Busted', 'Buy-in lost')
        setState(null); setSeated(false); setRebuyPrompt(false); setConfirmCashout(false)
    }

    const raiseRange = useMemo(() => {
        const r = acts.find(a => a.type === 'raise')
        return r ? { min: r.min, max: r.max } : null
    }, [acts])

    useEffect(() => {
        if (raiseRange) setRaiseAmount(raiseRange.min)
    }, [raiseRange?.min, raiseRange?.max])

    const sendChat = () => {
        if (!chatInput.trim()) return
        setChat(prev => [...prev.slice(-40), { id: Date.now(), user: 'you', text: chatInput.trim() }])
        setChatInput('')
    }

    const blindLevel = state
        ? (format === 'cash' ? cashGameLevel() : blindLevelForHand(handNumber))
        : null
    const handsToNextLevel = format === 'sng' && blindLevel && blindLevel.level < BLIND_LADDER.length
        ? LEVEL_HANDS - ((handNumber - 1) % LEVEL_HANDS)
        : null
    const profitInSession = state && human && initialBuyInRef.current
        ? (human.stack || 0) - initialBuyInRef.current
        : 0
    const actor = state?.toAct >= 0 ? state.players[state.toAct] : null
    const facingAmount = state && human ? Math.max(0, (state.currentBet || 0) - (human.putIn || 0)) : 0
    const potOdds = facingAmount > 0 ? facingAmount / Math.max(1, state.pot + facingAmount) : 0
    const heroCards = human?.hole?.length ? human.hole.map(cardCode).join(' ') : '—'
    const handStrength = heroHandStrength(human?.hole, state?.community)
    const tableStateLabel = state?.street === 'showdown'
        ? 'Showdown'
        : isHumanTurn
            ? 'Your action'
            : actor
                ? `${actor.name} thinking`
                : 'Dealing'
    const seatRole = (index) => {
        if (!state) return null
        const distance = (index - state.buttonIndex + state.players.length) % state.players.length
        if (distance === 0) return 'BTN'
        if (distance === 1) return 'SB'
        if (distance === 2) return 'BB'
        return null
    }
    const coachHint = decision?.result?.summary || decision?.result?.recommendation || (isHumanTurn ? 'Choose a line that protects your range.' : 'Watch the table and plan your next street.')
    return (
            <div className="poker-page" data-ux-surface="shell">
            <div className="poker-titlebar" data-ux-surface="shell">
                <div className="poker-topbar poker-header">
                    <Link to="/" className="poker-back" onClick={leaveToHub}>‹ Hub</Link>
                    <h1>Practice Poker (No-Limit Hold'em, 6-max)</h1>
                    <div className="poker-balance"><span>Balance</span><strong>{formatCredits(balance)}</strong></div>
                </div>
            </div>

            {!seated && (
                <div className="poker-lobby-stage">
                    <div className="poker-preview-felt" aria-hidden="true">
                        <svg className="poker-preview-geometry" viewBox="0 0 1000 560" role="img" aria-label="Six seat emerald poker table preview">
                            <defs>
                                <radialGradient id="pk-preview-felt" cx="50%" cy="40%" r="68%">
                                    <stop offset="0" stopColor="#3fb77a" stopOpacity=".8" />
                                    <stop offset=".58" stopColor="#0e5a40" stopOpacity=".96" />
                                    <stop offset="1" stopColor="#031b16" />
                                </radialGradient>
                                <linearGradient id="pk-preview-rail" x1="0" y1="0" x2="1" y2="1">
                                    <stop offset="0" stopColor="#f8e29a" />
                                    <stop offset=".5" stopColor="#a97732" />
                                    <stop offset="1" stopColor="#f8d67c" />
                                </linearGradient>
                                <filter id="pk-preview-glow" x="-30%" y="-30%" width="160%" height="160%">
                                    <feGaussianBlur stdDeviation="7" result="blur" />
                                    <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                </filter>
                            </defs>
                            <ellipse cx="500" cy="280" rx="452" ry="236" fill="url(#pk-preview-felt)" stroke="url(#pk-preview-rail)" strokeWidth="12" filter="url(#pk-preview-glow)" />
                            <ellipse cx="500" cy="280" rx="412" ry="198" fill="none" stroke="#caffdf" strokeOpacity=".2" strokeWidth="2" strokeDasharray="4 12" />
                            <ellipse cx="500" cy="280" rx="328" ry="142" fill="none" stroke="#d9ffea" strokeOpacity=".12" strokeWidth="2" />
                        </svg>
                        <div className="poker-preview-mark">GAMPO <span>6-MAX</span></div>
                        <div className="poker-preview-pot"><span>Practice table</span><strong>Pot · 0 GC</strong></div>
                        <div className="poker-preview-board" aria-label="Community board preview">
                            {[['A', 'S'], ['K', 'H'], ['Q', 'D'], null, null].map((card, index) => card
                                ? <CardFace key={`${card[0]}-${card[1]}-${index}`} rank={card[0]} suit={card[1]} size="sm" />
                                : <span key={`empty-${index}`} className="is-empty">—</span>)}
                        </div>
                        <div className="poker-preview-seats">
                            {['YOU', 'LUNA', 'BYTE', 'ACE', 'MINT', 'NOVA'].map((name, index) => (
                                <div key={name} className={`poker-preview-seat seat-${index}`}>
                                    <span className="poker-preview-avatar">{name.slice(0, 2)}</span>
                                    <span><b>{name}</b><em>{index === 0 ? 'Your seat' : 'Ready to play'}</em></span>
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="poker-lobby">
                        <div className="poker-lobby-kicker">Emerald room · 6-max practice</div>
                        <h2>Sit down at the felt</h2>
                        <p>{format === 'sng'
                            ? '6-max sit-and-go. No rebuys — play to elimination. Top 3 paid 50/30/20 of the prize pool. Practice credits only.'
                            : 'Fresh 6-handed cash table. Bots rotate when busted; top up or rebuy any time. Practice credits only.'}</p>
                        <div className="poker-format-toggle" role="tablist" aria-label="Format">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={format === 'sng'}
                                className={format === 'sng' ? 'active' : ''}
                                onClick={() => setFormat('sng')}
                            >Sit-and-go ({SNG_SEATS}-max)</button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={format === 'cash'}
                                className={format === 'cash' ? 'active' : ''}
                                onClick={() => setFormat('cash')}
                            >Cash game (5/10)</button>
                        </div>
                        <span className="poker-buyin-label">Choose your practice stack</span>
                        <div className="poker-buyin-options">
                            {affordableBuyIns.map(amount => (
                                <button type="button" key={amount} className={buyIn === amount ? 'active' : ''} onClick={() => setBuyIn(amount)}>{formatCredits(amount)}</button>
                            ))}
                        </div>
                        {balance < BUY_INS[0] && (
                            <div className="poker-lobby-lowbalance" role="status">
                                <p>Your balance ({formatCredits(balance)}) is below the minimum buy-in of {formatCredits(BUY_INS[0])}.</p>
                                <button type="button" className="poker-lobby-topup" onClick={() => grantPracticeCredits(BUY_INS[0] - balance)}>
                                    Add {formatCredits(BUY_INS[0] - balance)} practice credits
                                </button>
                            </div>
                        )}
                        {sngComplete && sngResult && (
                            <div className="pk-sng-result" role="status">
                                <strong>
                                    {sngResult.place <= 3 ? 'In the money' : 'Out of the money'} — {ordinal(sngResult.place)} of {sngResult.seats}
                                </strong>
                                {sngResult.prize > 0
                                    ? <p>Won {formatCredits(sngResult.prize)} from a {formatCredits(sngResult.pool)} prize pool (top 3 pay 50/30/20).</p>
                                    : <p>Only the top 3 of {sngResult.seats} cash. Prize pool was {formatCredits(sngResult.pool)}.</p>}
                                {sngPlacements.length > 0 && (
                                    <ol className="pk-sng-places">
                                        {sngPlacements.map(pl => (
                                            <li key={pl.place} className={pl.isHuman ? 'is-human' : ''}>
                                                <span>{ordinal(pl.place)}</span>
                                                <b>{pl.isHuman ? 'You' : pl.name}</b>
                                                <em>{SNG_PAYOUTS[pl.place - 1] ? formatCredits(Math.round(sngResult.pool * SNG_PAYOUTS[pl.place - 1])) : '—'}</em>
                                            </li>
                                        ))}
                                    </ol>
                                )}
                                <span className="pk-sng-hint">Choose a stake to sit a fresh table.</span>
                            </div>
                        )}
                        <button
                            type="button"
                            className="poker-buyin"
                            disabled={balance < buyIn}
                            onClick={() => enterPokerSession(format, buyIn)}
                            data-poker-action="sit-down"
                            data-mobile-hit-target="primary"
                            data-ux-primary-action
                        >
                            Sit Down {formatCredits(buyIn)}
                        </button>
                    </div>
                </div>
            )}

            {seated && state && blindLevel && (
                <>
                    <div className="pk-info-strip" role="status" aria-label="Hand info">
                        <div className="pk-info-cell">
                            <span>Hand</span>
                            <strong>{handNumber}</strong>
                        </div>
                        {format === 'sng' && (
                            <div className="pk-info-cell">
                                <span>Players left</span>
                                <strong>{playersLeft} / {SNG_SEATS}</strong>
                            </div>
                        )}
                        <div className="pk-info-cell">
                            <span>Format</span>
                            <strong>{format === 'cash' ? 'Cash' : 'SNG'}</strong>
                        </div>
                        <div className="pk-info-cell">
                            <span>Blinds · Lvl {blindLevel.level}</span>
                            <strong>{formatCredits(blindLevel.sb)} / {formatCredits(blindLevel.bb)}</strong>
                            {format === 'sng' && handsToNextLevel != null && (
                                <em className="pk-info-sub">{handsToNextLevel > 0 ? `up in ${handsToNextLevel}` : 'max level'}</em>
                            )}
                        </div>
                        <div className="pk-info-cell">
                            <span>Ante</span>
                            <strong>{blindLevel.ante > 0 ? formatCredits(blindLevel.ante) : '—'}</strong>
                        </div>
                        <div className="pk-info-cell">
                            <span>Pot</span>
                            <strong className="pk-info-pot">{formatCredits(state.pot)}</strong>
                        </div>
                        <div className="pk-info-cell">
                            <span>Your stack</span>
                            <strong>{formatCredits(human?.stack || 0)}</strong>
                        </div>
                        <div className={`pk-info-cell pk-info-pl ${profitInSession >= 0 ? 'pos' : 'neg'}`}>
                            <span>Session P/L</span>
                            <strong>{profitInSession >= 0 ? '+' : ''}{formatCredits(profitInSession)}</strong>
                        </div>
                        {format === 'sng' && heroIcmEquity != null && (
                            <div className="pk-info-cell" title="Independent Chip Model equity — your expected share of the prize pool. Study aid only.">
                                <span>ICM equity</span>
                                <strong>{formatCredits(heroIcmEquity)}</strong>
                            </div>
                        )}
                        {format === 'cash' && (
                            <button className="pk-info-topup" onClick={topUp} aria-label="Top up to full buy-in">
                                Top Up
                            </button>
                        )}
                        {format === 'cash' ? (
                            <button className="pk-info-cashout" onClick={() => cashOut(false)} aria-label="Cash out and leave the table">
                                Cash Out
                            </button>
                        ) : (
                            <button className="pk-info-cashout" onClick={() => setConfirmCashout(true)} aria-label="Forfeit Sit-and-Go and leave the table">
                                Forfeit SNG
                            </button>
                        )}
                    </div>

                    {rotationLog.length > 0 && (
                        <div className="pk-rotation-log" aria-live="polite">
                            <span>Seat rotation</span>
                            {rotationLog.slice(0, 1).map(entry => (
                                <em key={entry.id}>
                                    Hand {entry.hand}: {entry.names.join(', ')} bought in
                                </em>
                            ))}
                        </div>
                    )}

                    {confirmCashout && (
                        <div className="pk-cashout-confirm" role="dialog" aria-label={format === 'sng' ? 'Confirm forfeit Sit-and-Go' : 'Confirm cash out'}>
                            <strong>{format === 'sng' ? 'Forfeit Sit-and-Go?' : 'Cash out mid-hand?'}</strong>
                            <p>
                                {format === 'sng'
                                    ? 'Tournament chips cannot be cashed out into practice credits. Leaving now forfeits your entry with no payout.'
                                    : `You'll fold this hand and leave the table with ${formatCredits(human?.stack || 0)}. Bets already in the pot stay there.`}
                            </p>
                            <div className="pk-cashout-actions">
                                <button className="pk-act" onClick={() => setConfirmCashout(false)}>Stay seated</button>
                                {format === 'sng' ? (
                                    <button className="pk-act fold" onClick={forfeitSng}>Forfeit SNG</button>
                                ) : (
                                    <button className="pk-act primary" onClick={() => cashOut(true)}>Cash out & leave</button>
                                )}
                            </div>
                        </div>
                    )}

                    {rebuyPrompt && (
                        <div className="pk-rebuy-prompt" role="dialog" aria-label="Rebuy">
                            <strong>You're out of chips</strong>
                            <p>Rebuy at {formatCredits(initialBuyInRef.current || buyIn)} to keep your seat, or leave the table.</p>
                            <div className="pk-cashout-actions">
                                <button className="pk-act" onClick={declineRebuy}>Leave table</button>
                                <button className="pk-act primary" disabled={balance < (initialBuyInRef.current || buyIn)} onClick={rebuy}>Rebuy {formatCredits(initialBuyInRef.current || buyIn)}</button>
                            </div>
                        </div>
                    )}

                    {pendingExit && (
                        <div className="pk-exit-guard" role="dialog" aria-modal="true" aria-label={format === 'sng' ? 'Forfeit Sit-and-Go before leaving poker' : 'Cash out before leaving poker'}>
                            <div className="pk-exit-guard-card">
                                <strong>{format === 'sng' ? 'Forfeit Sit-and-Go before leaving?' : 'Cash out before leaving?'}</strong>
                                <p>
                                    {format === 'sng'
                                        ? 'Tournament chips cannot be cashed out. Leaving early forfeits your Sit-and-Go seat with no payout.'
                                        : `Your current table stack is ${formatCredits(human?.stack || 0)}. Leaving without cashing out abandons those table chips and they will not return to your practice balance.`}
                                </p>
                                <div className="pk-exit-guard-actions">
                                    <button className="pk-act" onClick={() => setPendingExit(null)}>Stay seated</button>
                                    <button className="pk-act fold" onClick={abandonAndExit}>{format === 'sng' ? 'Forfeit SNG & leave' : 'Leave without cashout'}</button>
                                    {format === 'cash' && <button className="pk-act primary" onClick={cashOutAndExit}>Cash out & leave</button>}
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="poker-layout" ref={tableRef}>
                        <div className="poker-table" data-ux-surface="stage">
                            <div className="pk-table-status" aria-label="Simulated poker table status">
                                <div>
                                    <span>Street</span>
                                    <strong>{prettyStreet(state.street)}</strong>
                                </div>
                                <div>
                                    <span>To act</span>
                                    <strong>{tableStateLabel}</strong>
                                </div>
                                <div>
                                    <span>Your hand</span>
                                    <strong>{heroCards}</strong>
                                </div>
                                <div>
                                    <span>Hand strength</span>
                                    <strong>{handStrength}</strong>
                                </div>
                                <div>
                                    <span>Facing</span>
                                    <strong>{facingAmount > 0 ? formatCredits(facingAmount) : 'No bet'}</strong>
                                </div>
                                <div>
                                    <span>Pot odds</span>
                                    <strong>{facingAmount > 0 ? `${(potOdds * 100).toFixed(0)}%` : '—'}</strong>
                                </div>
                            </div>
                            <div className="poker-table-felt">
                                <svg className="pk-table-geometry" viewBox="0 0 1000 560" role="img" aria-label="Emerald casino table">
                                    <defs>
                                        <radialGradient id="pk-felt-light" cx="50%" cy="42%" r="64%">
                                            <stop offset="0" stopColor="#2f9d67" stopOpacity=".36" />
                                            <stop offset=".68" stopColor="#0b3c2e" stopOpacity=".08" />
                                            <stop offset="1" stopColor="#020d0a" stopOpacity=".58" />
                                        </radialGradient>
                                        <linearGradient id="pk-rail" x1="0" x2="1" y1="0" y2="1">
                                            <stop offset="0" stopColor="#d3ae67" stopOpacity=".75" />
                                            <stop offset=".5" stopColor="#6f4d25" stopOpacity=".7" />
                                            <stop offset="1" stopColor="#e9cf8a" stopOpacity=".5" />
                                        </linearGradient>
                                        <filter id="pk-rail-glow" x="-30%" y="-30%" width="160%" height="160%">
                                            <feGaussianBlur stdDeviation="5" result="blur" />
                                            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                                        </filter>
                                    </defs>
                                    <ellipse cx="500" cy="280" rx="452" ry="236" fill="url(#pk-felt-light)" stroke="url(#pk-rail)" strokeWidth="10" filter="url(#pk-rail-glow)" />
                                    <ellipse cx="500" cy="280" rx="414" ry="202" fill="none" stroke="#c5f4d4" strokeOpacity=".16" strokeWidth="2" strokeDasharray="3 9" />
                                    <path d="M180 280H820" stroke="#d6ffdf" strokeOpacity=".18" strokeWidth="2" strokeDasharray="6 12" />
                                    <rect x="325" y="205" width="350" height="150" rx="26" fill="#041d18" fillOpacity=".42" stroke="#c7ffdc" strokeOpacity=".2" strokeWidth="2" />
                                </svg>
                                <div className="pk-board-bay" aria-label="Community card bay">
                                    <span>COMMUNITY</span>
                                </div>
                                <div className="pk-pot">
                                    <span>Pot {formatCredits(state.pot)}</span>
                                    {state.pot > 0 && <PokerChipStack value={state.pot} />}
                                </div>
                                <div className="pk-board">
                                    {state.community.map((c, i) => <PokerCard key={i} card={c} />)}
                                    {Array.from({ length: 5 - state.community.length }, (_, i) => (
                                        <PokerCard key={`empty-${i}`} card={null} />
                                    ))}
                                </div>
                                <div className="pk-seats">
                                    {state.players.map((p, i) => (
                                        <div key={p.id}
                                            className={`pk-seat seat-${i} ${p.status} ${p.isHuman ? 'is-human' : ''} ${i === state.toAct ? 'on-turn' : ''} ${i === state.buttonIndex ? 'has-button' : ''} ${state.street === 'showdown' && state.winners.some(w => w.id === p.id) ? 'is-winner' : ''}`}>
                                            {p.isHuman ? (
                                                <div className="pk-avatar pk-avatar-token">YOU</div>
                                            ) : (
                                                <img className="pk-avatar pk-avatar-image" src={POKER_ASSETS.avatar(Number(p.avatar || p.persona?.avatar || 1))} alt={`${p.name} avatar`} loading="lazy" />
                                            )}
                                            {seatRole(i) && <span className={`pk-seat-puck pk-seat-puck-${seatRole(i).toLowerCase()}`}><img src={seatRole(i) === 'BTN' ? POKER_ASSETS.dealer : seatRole(i) === 'SB' ? POKER_ASSETS.smallBlind : POKER_ASSETS.bigBlind} alt={`${seatRole(i)} marker`} /></span>}
                                            <div className="pk-seat-info">
                                                <span className="pk-seat-line">
                                                    <span className="pk-name">{p.name}</span>
                                                    {!p.isHuman && styleTag(p.pokerStyle || p.persona) && (
                                                        <span className={`pk-style pk-style-${styleTag(p.pokerStyle || p.persona).tone}`} title="Play style read">{styleTag(p.pokerStyle || p.persona).label}</span>
                                                    )}
                                                </span>
                                                <span className="pk-stack">{formatCredits(p.stack)}</span>
                                                {p.lastAction && <span className={`pk-last pk-action-badge pk-action-${String(p.lastAction).toLowerCase().replace(/[^a-z]/g, '-')}`}>{p.lastAction}</span>}
                                                {(p.putIn || 0) > 0 && state.street !== 'showdown' && (
                                                    <span className="pk-bet"><PokerChipStack value={p.putIn} tone="green" compact /></span>
                                                )}
                                            </div>
                                            <div className="pk-seat-cards">
                                                {p.status === 'folded' || p.status === 'sittingOut' ? null : (
                                                    p.hole.length === 0 ? null : (
                                                        p.isHuman || state.street === 'showdown'
                                                            ? p.hole.map((c, j) => <PokerCard key={j} card={c} />)
                                                            : p.hole.map((c, j) => <PokerCard key={j} card={c} hidden />)
                                                    )
                                                )}
                                            </div>
                                            {bubbles[p.id] && <div className="pk-speech">{bubbles[p.id]}</div>}
                                            {i === state.toAct && !p.isHuman && thinkProgress > 0 && (
                                                <span className="pk-think-ring" style={{ '--p': thinkProgress }} aria-hidden="true" />
                                            )}
                                            {i === state.buttonIndex && <span className="pk-button-chip"><img src={POKER_ASSETS.dealer} alt="Dealer button" /></span>}
                                            {i === state.toAct && <span className="pk-turn-label">{p.isHuman ? 'YOUR TURN' : 'THINKING'}</span>}
                                        </div>
                                    ))}
                                </div>
                                {chipMotions.map(motion => (
                                    <span
                                        key={motion.id}
                                        className={`pk-chip-motion seat-${motion.seat}`}
                                        aria-hidden="true"
                                    >
                                        <img src={POKER_ASSETS.chip(motion.amount)} alt="" />
                                        <span>+{formatCredits(motion.amount)}</span>
                                    </span>
                                ))}
                            </div>
                                <div className="pk-coach-hint" aria-live="polite">
                                    <span className="pk-coach-hint-label">GTO COACH</span>
                                    <strong>{coachHint}</strong>
                                    {human?.hole?.length > 0 && <em>{heroCards}</em>}
                                </div>
                            <div
                                className={`pk-actions ${isHumanTurn ? 'is-live' : 'is-waiting'} ${raiseOpen ? 'is-raise-open' : ''} ${state.street === 'showdown' ? 'is-showdown' : ''}`}
                                data-ux-surface="controls"
                                ref={actionsRef}
                            >
                                {state.street === 'showdown' ? (
                                    <>
                                        {(() => {
                                            const heroWin = human && state.winners.find(w => w.id === human.id)
                                            return (
                                                <div className={`pk-showdown-banner ${heroWin ? 'is-win' : 'is-loss'}`}>
                                                    <strong>{heroWin ? `You won ${formatCredits(heroWin.share)}` : 'Hand over'}</strong>
                                                    {heroWin?.hand && <em>{heroWin.hand}</em>}
                                                </div>
                                            )
                                        })()}
                                        <div className="pk-winners">
                                            {state.winners.map((w, i) => {
                                                const wname = state.players.find(p => p.id === w.id)?.name || w.id
                                                return <div key={i}>{wname} won {formatCredits(w.share)}{w.hand ? ` · ${w.hand}` : ''}</div>
                                            })}
                                        </div>
                                        <button className="pk-act primary" onClick={nextHand}>Next hand</button>
                                        {format === 'cash' && <button className="pk-act" onClick={() => cashOut(true)}>Cash out</button>}
                                    </>
                                ) : (
                                    <>
                                        <div className={`pk-action-status ${isHumanTurn ? 'is-live' : 'is-bot-turn'}`}>
                                            <span>{isHumanTurn ? 'Decision ready' : 'Live table status'}</span>
                                            <strong>{isHumanTurn ? 'Choose fold, call/check, or size a raise.' : (state.toAct >= 0 ? `${state.players[state.toAct]?.name || 'Opponent'} acting...` : tableStateLabel)}</strong>
                                        </div>
                                        {isHumanTurn && acts.map(a => {
                                            if (a.type === 'fold') return <button key={a.type} className="pk-act fold" disabled={!isHumanTurn} onClick={() => handleAction({ type: 'fold' })} data-poker-action="fold" data-ux-primary-action>Fold</button>
                                            if (a.type === 'check') return <button key={a.type} className="pk-act check" disabled={!isHumanTurn} onClick={() => handleAction({ type: 'check' })} data-poker-action="check" data-ux-primary-action>Check</button>
                                            if (a.type === 'call') return <button key={a.type} className="pk-act call" disabled={!isHumanTurn} onClick={() => handleAction({ type: 'call' })} data-poker-action="call" data-ux-primary-action>Call {formatCredits(a.amount)}</button>
                                            if (a.type === 'raise') {
                                                const r = a
                                                if (!raiseOpen) {
                                                    return (
                                                        <button
                                                            key={a.type}
                                                            className="pk-act raise pk-raise-open"
                                                            disabled={!isHumanTurn}
                                                            onClick={() => { setRaiseAmount(raiseAmount ?? r.min); setRaiseOpen(true) }}
                                                            data-poker-action="raise-open"
                                                        >
                                                            Raise ▸
                                                        </button>
                                                    )
                                                }
                                                return (
                                                    <div key={a.type} className="pk-raise pk-raise-open-panel">
                                                        <div className="pk-raise-presets">
                                                            <button onClick={() => setRaiseAmount(Math.min(r.max, Math.max(r.min, Math.round(state.pot * 0.5))))}>½ Pot</button>
                                                            <button onClick={() => setRaiseAmount(Math.min(r.max, Math.max(r.min, Math.round(state.pot * 0.75))))}>¾ Pot</button>
                                                            <button onClick={() => setRaiseAmount(Math.min(r.max, Math.max(r.min, state.pot)))}>Pot</button>
                                                            <button onClick={() => setRaiseAmount(Math.min(r.max, Math.max(r.min, state.pot * 1.5)))}>1.5× pot</button>
                                                            <button onClick={() => setRaiseAmount(r.max)}>All-In</button>
                                                        </div>
                                                        <input type="range" min={r.min} max={r.max} value={raiseAmount ?? r.min} onChange={e => setRaiseAmount(Number(e.target.value))} />
                                                        <button className="pk-act raise" disabled={!isHumanTurn} onClick={() => { handleAction({ type: 'raise', amount: raiseAmount ?? r.min }); setRaiseOpen(false) }} data-poker-action="raise" data-ux-primary-action>Raise to {formatCredits(raiseAmount ?? r.min)}</button>
                                                    </div>
                                                )
                                            }
                                            return null
                                        })}
                                        {!isHumanTurn && (
                                            <div className="pk-action-preview" aria-label="Actions available while opponent acts">
                                                <button type="button" className="pk-act fold" disabled>Fold</button>
                                                <button type="button" className="pk-act check" disabled>
                                                    {acts.find(a => a.type === 'call') ? `Call ${formatCredits(acts.find(a => a.type === 'call').amount)}` : 'Check'}
                                                </button>
                                                <button type="button" className="pk-act raise" disabled>Raise</button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                        <aside className="poker-sidebar" data-ux-surface="aside">
                            <div className="poker-tabs">
                                <button className={`poker-tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>History</button>
                                <button className={`poker-tab ${tab === 'coach' ? 'active' : ''}`} onClick={() => setTab('coach')}>Coach</button>
                                <button className={`poker-tab ${tab === 'ranges' ? 'active' : ''}`} onClick={() => setTab('ranges')}>Ranges</button>
                                <button className={`poker-tab ${tab === 'chat' ? 'active' : ''}`} onClick={() => setTab('chat')}>Chat</button>
                            </div>
                            <div className="poker-sidebar-body" data-poker-mobile-panel="history" hidden={tab !== 'history'}>
                                <HandHistoryTab liveState={state} />
                            </div>
                            {tab === 'coach' && (
                                <div className="poker-sidebar-body" data-poker-mobile-panel="coach">
                                    <CoachPanel decision={decision} table={coachTable} sourceConfigured={false} />
                                </div>
                            )}
                            {tab === 'ranges' && (
                                <div className="poker-sidebar-body" data-poker-mobile-panel="ranges">
                                    <RangeBrowser />
                                </div>
                            )}
                            {tab === 'chat' && (
                                <div className="poker-sidebar-body poker-chat" data-poker-mobile-panel="chat">
                                    <h3>Table chat</h3>
                                    <div className="pk-chat-banner">Simulated chat. Bots and you only.</div>
                                    <div className="pk-chat-list">
                                        {chat.map(m => <div key={m.id} className={`pk-msg ${m.user === 'you' ? 'self' : ''}`}><span>{m.user}</span><b>{m.text}</b></div>)}
                                    </div>
                                    <div className="pk-chat-input">
                                        <input value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendChat()} placeholder="Say nh..." />
                                        <button onClick={sendChat}>Send</button>
                                    </div>
                                </div>
                            )}
                        </aside>
                    </div>
                </>
            )}
        </div>
    )
}
