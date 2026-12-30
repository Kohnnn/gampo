import { Children, isValidElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DinoGame from '../dino/DinoGame'
import WheelGame from '../wheel/WheelGame'
import GuessGame from '../guess/GuessGame'
import ChickenCrossGame from '../chickencross/ChickenCrossGame'
import FlipGame from '../flip/FlipGame'
import DartsGame from '../darts/DartsGame'
import SlideGame from '../slide/SlideGame'
import SnakesGame from '../snakes/SnakesGame'
import DrillGame from '../drill/DrillGame'
import { ResultToast, StageActionButton } from '../primitives'
import { NumberRoll } from '../../fx'
import { getFunModeState, setFunMode } from '../../../utils/funMode'

const fixture = vi.hoisted(() => ({
    active: null, balance: 100, debit: vi.fn(), credit: vi.fn(), record: vi.fn(), roll: vi.fn(),
}))

// Same Node hook adapter pattern as CasesGame.manifest and BetPanel.diceAutoJoin.
// Run the route and its real BetPanel separately; no DOM or canvas is mounted.
vi.mock('react', async original => {
    const react = await original()
    const changed = (previous, deps) => !previous || !deps || !previous.deps
        || deps.length !== previous.deps.length || deps.some((value, i) => !Object.is(value, previous.deps[i]))
    const memo = (compute, deps) => {
        const scope = fixture.active
        const { hooks } = scope
        const index = scope.cursor++
        const previous = hooks[index]
        if (changed(previous, deps)) hooks[index] = { value: compute(), deps }
        return hooks[index].value
    }
    const effect = (setup, deps) => {
        const scope = fixture.active
        const index = scope.cursor++
        const previous = scope.hooks[index]
        if (changed(previous, deps)) scope.effects.push(() => {
            previous?.cleanup?.()
            scope.hooks[index] = { deps, cleanup: setup() }
        })
    }
    return {
        ...react,
        useState(initial) {
            const scope = fixture.active
            const index = scope.cursor++
            if (!scope.hooks[index]) {
                const slot = { value: typeof initial === 'function' ? initial() : initial }
                slot.set = next => { slot.value = typeof next === 'function' ? next(slot.value) : next }
                scope.hooks[index] = slot
            }
            const { value, set } = scope.hooks[index]
            return [value, set]
        },
        useRef(initial) {
            const scope = fixture.active
            return scope.hooks[scope.cursor++] ||= { current: initial }
        },
        useId: () => 'qa04-bet-panel',
        useMemo: memo,
        useCallback: (fn, deps) => memo(() => fn, deps),
        useEffect: effect,
        useLayoutEffect: effect,
    }
})
vi.mock('react-dom', async original => ({ ...await original(), createPortal: () => null }))
vi.mock('framer-motion', () => {
    const motion = new Proxy({}, { get: (_target, tag) => tag })
    return { motion, AnimatePresence: ({ children }) => children, useReducedMotion: () => false }
})
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({
    balance: fixture.balance, placeBet: fixture.debit, addWinnings: fixture.credit, showToast() {},
}) }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play() {} }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play() {} }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm() {} }))
vi.mock('../../../utils/fairRng', async original => ({ ...await original(), nextRoll: fixture.roll }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../primitives/useGameSession', () => ({ default: () => ({ history: [], stats: { lastResults: [] }, record: fixture.record }) }))

const cleanups = []
function hookScope(render) {
    const scope = { hooks: [], effects: [], cursor: 0 }
    cleanups.push(() => scope.hooks.forEach(slot => slot.cleanup?.()))
    return props => {
        scope.cursor = 0
        scope.effects.length = 0
        fixture.active = scope
        let tree
        try { tree = render(props) } finally { fixture.active = null }
        scope.effects.forEach(run => run())
        return tree
    }
}

function find(tree, predicate) {
    if (!isValidElement(tree)) return undefined
    if (predicate(tree)) return tree
    let hit
    Children.forEach(tree.props.children, child => { hit ??= find(child, predicate) })
    return hit
}

function text(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    return isValidElement(node) ? Children.toArray(node.props.children).map(text).join('') : ''
}

const hasClass = name => node => node.props.className?.split(/\s+/).includes(name)
const hasLabel = label => node => node.props['aria-label'] === label
const buttonNamed = label => node => (node.type === 'button' || node.type === StageActionButton)
    && text(node).trim() === label
const isPlay = node => node.type === 'button' && Object.hasOwn(node.props, 'data-ux-primary-action')

function mount(Game) {
    const route = hookScope(Game)
    const panel = hookScope(element => element.type(element.props))
    const select = (tree, predicate) => {
        const node = find(tree, predicate)
        if (!node) throw new Error(`Missing rendered control or result in ${Game.name}`)
        return node
    }
    return {
        stage: predicate => select(route(), predicate),
        panel: predicate => select(panel(route().props.panel), predicate),
    }
}

function click(node) {
    expect(node.props.disabled).toBeFalsy()
    return node.props.onClick()
}

function rolls(...values) {
    fixture.roll.mockImplementation(gameId => {
        if (!values.length) throw new Error(`Unexpected extra RNG draw for ${gameId}`)
        return { roll: values.shift() }
    })
}

function expectUnsettled() {
    expect(fixture.credit).not.toHaveBeenCalled()
    expect(fixture.record).not.toHaveBeenCalled()
}

function expectSettlement(game, stake, gross, entry) {
    expect(fixture.debit).toHaveBeenCalledExactlyOnceWith(stake, game)
    if (gross > 0) expect(fixture.credit).toHaveBeenCalledExactlyOnceWith(gross, `${game} return`)
    else expect(fixture.credit).not.toHaveBeenCalled()
    expect(fixture.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ betAmount: stake, ...entry }))
    expect(fixture.balance).toBeCloseTo(100 + entry.profit, 2)
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    fixture.balance = 100
    rolls()
    fixture.debit.mockImplementation(amount => {
        if (amount > fixture.balance) return false
        fixture.balance -= amount
        return true
    })
    fixture.credit.mockImplementation(amount => { fixture.balance += amount })
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }))
    vi.stubGlobal('document', { body: {}, documentElement: {} })
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '#00e701' }))
})

afterEach(() => {
    try { cleanups.splice(0).reverse().forEach(cleanup => cleanup()) } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    }
})

describe('QA04 ordinary route behavior', { timeout: 3000 }, () => {
    it('/dino banks the first safe jump through the cashout button', async () => {
        rolls(0.1)
        const game = mount(DinoGame)
        expect(game.stage(hasClass('dino-jump')).props.disabled).toBe(true)
        await click(game.panel(isPlay))
        click(game.stage(hasClass('dino-jump')))
        expectUnsettled()
        const cashout = game.panel(isPlay)
        expect(text(cashout).trim()).toBe('Cashout 1.38×')
        await click(cashout)
        expect(game.stage(hasClass('dino-jump')).props.disabled).toBe(true)
        expectSettlement('Dino', 5, 6.9, { label: '1.38× cashout', profit: 1.9, multiplier: 1.38, meta: { difficulty: 'medium', steps: 1 } })
    })

    it('/wheel reveals the paying segment before it credits and records the spin', async () => {
        const priorMode = getFunModeState()
        vi.stubGlobal('localStorage', { setItem() {} })
        setFunMode('serious')
        try {
            rolls(0.9)
            const game = mount(WheelGame)
            const spin = click(game.panel(isPlay))
            await vi.advanceTimersByTimeAsync(2200)
            expect(game.stage(node => node.type === ResultToast).props.result).toMatchObject({ message: 'Segment 11 · 4.43×', amount: 17.15 })
            expectUnsettled()
            await vi.advanceTimersByTimeAsync(260)
            await spin
            expectSettlement('Wheel', 5, 22.15, { label: '4.43×', profit: 17.15, multiplier: 4.43, meta: { risk: 'medium' } })
        } finally {
            setFunMode(priorMode)
        }
    })

    it('/guess pays the chosen nondefault digit only when it is revealed', async () => {
        rolls(0.39)
        const game = mount(GuessGame)
        click(game.panel(buttonNamed('3')))
        const reveal = click(game.panel(isPlay))
        await vi.advanceTimersByTimeAsync(1099)
        expectUnsettled()
        expect(game.stage(node => node.type === NumberRoll).props.value).toBe('?')
        await vi.advanceTimersByTimeAsync(1)
        await reveal
        expect(game.stage(node => node.type === NumberRoll).props.value).toBe(3)
        expectSettlement('Guess Number', 5, 47, { label: '3', profit: 42, multiplier: 9.4, meta: { picked: 3 } })
    })

    it('/chickencross advances a safe lane then records a splat without a return', async () => {
        rolls(0.1, 0.99)
        vi.spyOn(Math, 'random').mockReturnValue(0.9) // cosmetic car flyby only
        const game = mount(ChickenCrossGame)
        await click(game.panel(isPlay))
        click(game.stage(buttonNamed('Cross next')))
        expect(text(game.panel(isPlay)).trim()).toBe('Cashout 1.36×')
        expectUnsettled()
        click(game.stage(buttonNamed('Cross next')))
        expect(game.stage(node => node.type === ResultToast).props.result).toMatchObject({ kind: 'lose', message: 'Splat lane 1' })
        expectSettlement('Chicken Cross', 5, 0, { label: 'Splat L1', profit: -5, meta: { risk: 'medium', lane: 1 } })
        await vi.advanceTimersByTimeAsync(800)
        expect(game.stage(buttonNamed('Cross next')).props.disabled).toBe(true)
    })

    it('/flip lands on the selected tails face and settles that same face', async () => {
        rolls(0.5)
        const game = mount(FlipGame)
        click(game.stage(buttonNamed('Tails')))
        const flip = click(game.panel(isPlay))
        await vi.advanceTimersByTimeAsync(1)
        expect(game.panel(isPlay).props.disabled).toBe(true)
        await vi.advanceTimersByTimeAsync(1050)
        await flip
        expect(text(game.stage(hasLabel('Coin showing tails')))).toBe('T')
        expect(game.panel(isPlay).props.disabled).toBe(false)
        expectSettlement('Flip', 5, 9.8, { label: 'T win', profit: 4.8, multiplier: 1.96, meta: { side: 'tails', revealed: 'tails' } })
    })

    it('/darts lands a selected sector before booking the rounded return', async () => {
        rolls(0.59)
        const game = mount(DartsGame)
        click(game.panel(buttonNamed('4')))
        game.panel(node => node.type === 'input' && node.props.id.endsWith('-bet-amount')).props.onChange({ target: { value: '1' } })
        const dart = click(game.panel(isPlay))
        await vi.advanceTimersByTimeAsync(719)
        expectUnsettled()
        await vi.advanceTimersByTimeAsync(1)
        expect(game.stage(node => node.type === ResultToast).props.result).toMatchObject({ message: 'Sector 4', amount: 0.6 })
        expectSettlement('Darts', 1, 1.6, {
            label: 'Sector 4', profit: 0.6, multiplier: 1.6, meta: { target: '3', outcome: { kind: 'sector', hitSector: 3 } },
        })
        await vi.advanceTimersByTimeAsync(240)
        await dart
    })

    it('/slide counts the shifted target’s right edge as a hit', async () => {
        rolls(0.9)
        const game = mount(SlideGame)
        for (const [setting, value] of [['width', '20'], ['center', '80']]) {
            game.panel(node => node.props.id === `slide-target-${setting}`).props.onChange({ target: { value } })
        }
        const slide = click(game.panel(isPlay))
        await vi.advanceTimersByTimeAsync(960)
        await slide
        expect(game.stage(hasClass('slide-marker')).props.style.left).toBe('90%')
        expect(game.stage(node => node.type === ResultToast).props.result).toMatchObject({ message: 'Slide hit', amount: 19 })
        expectSettlement('Slide', 5, 24, { label: 'Hit 90.0', profit: 19, multiplier: 4.8, meta: { position: 90, left: 70, right: 90, targetWidth: 20, targetCenter: 80 } })
    })

    it('/snakes banks a safe cell from the generated ladder', async () => {
        rolls(...Array(8).fill(0.1)) // one snake in column 1 of each rung
        const game = mount(SnakesGame)
        await click(game.panel(isPlay))
        expect(game.stage(hasLabel('Rung 2, column 2')).props.disabled).toBe(true)
        click(game.stage(hasLabel('Rung 1, column 2')))
        const snakeCell = game.stage(hasLabel('Rung 1, column 1'))
        expect(snakeCell.props.className).toContain('snake')
        expect(Children.toArray(snakeCell.props.children).some(child => typeof child?.type === 'function' && child.type.name === 'SnakeIcon')).toBe(true)
        expect(game.stage(hasLabel('Rung 2, column 2')).props.disabled).toBe(false)
        expectUnsettled()
        const cashout = game.panel(isPlay)
        expect(text(cashout).trim()).toBe('Cashout 1.44×')
        await click(cashout)
        expectSettlement('Snakes', 5, 7.2, { label: '1.44× rung 1', profit: 2.2, multiplier: 1.44, meta: { rung: 1, snakesPerRow: 1 } })
    })

    it('/drill survives Topsoil and collapses on Clay with the same roll', async () => {
        rolls(0.08, 0.08)
        const game = mount(DrillGame)
        await click(game.panel(isPlay))
        click(game.stage(buttonNamed('Drill (6%)')))
        expect(text(game.panel(isPlay)).trim()).toBe('Cashout 1.02×')
        expectUnsettled()
        click(game.stage(buttonNamed('Drill (10%)')))
        expect(game.stage(node => node.type === ResultToast).props.result).toMatchObject({ kind: 'lose', message: 'Collapse at Clay' })
        expectSettlement('Drill', 5, 0, { label: 'Collapse Clay', profit: -5, multiplier: 0, meta: { depth: 2, layer: 'Clay' } })
    })
})
