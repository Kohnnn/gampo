import { Children, isValidElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CREDIT_STORAGE_KEY, CreditProvider, HISTORY_STORAGE_KEY } from '../../../context/CreditContext'
import SicBoGame from '../sicbo/SicBoGame'
import DiceGame from './DiceGame'

const fixture = vi.hoisted(() => ({ scope: null, wallet: null, roll: vi.fn(), placeBet: vi.fn() }))

// As in BetPanel.diceAutoJoin, run the real route and panel controls with a
// Node hook adapter. Here the real provider and session write to an in-memory
// storage adapter, so a refused attempt can be distinguished from a paid push.
vi.mock('react', async original => ({
    ...await original(),
    useState(initial) {
        const { slots } = fixture.scope
        const slot = slots[fixture.scope.cursor++] ??= { value: typeof initial === 'function' ? initial() : initial }
        return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
    },
    useRef(initial) {
        const { slots } = fixture.scope
        return slots[fixture.scope.cursor++] ??= { current: initial }
    },
    useEffect(effect) { fixture.scope.effects.push(effect) },
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useId: () => 'wager-panel',
}))
vi.mock('react-dom', async original => ({ ...await original(), createPortal: () => null }))
vi.mock('../../../context/CreditContext', async original => ({
    ...await original(), useCredits: () => ({ ...fixture.wallet, placeBet: fixture.placeBet }),
}))
vi.mock('../../../utils/fairRng', async original => ({ ...await original(), nextRoll: fixture.roll }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play() {} }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play() {} }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm() {} }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))

const dispose = []
function hookScope(Component) {
    const scope = { slots: [], effects: [], cursor: 0 }
    let mounted = false
    return props => {
        scope.cursor = 0
        scope.effects.length = 0
        fixture.scope = scope
        let tree
        try { tree = Component(props) } finally { fixture.scope = null }
        if (!mounted) {
            mounted = true
            dispose.push(...scope.effects.map(effect => effect()).filter(Boolean))
        }
        return tree
    }
}

function mount(Game, balance) {
    localStorage.setItem(CREDIT_STORAGE_KEY, balance)
    const wallet = hookScope(CreditProvider)
    const stage = hookScope(Game)
    const panel = hookScope(element => element.type(element.props))
    return () => {
        fixture.wallet = wallet({}).props.value
        const game = stage({})
        return { stage: game, panel: panel(game.props.panel) }
    }
}

function find(node, match) {
    if (!isValidElement(node)) return undefined
    if (match(node)) return node
    for (const child of Children.toArray(node.props.children)) {
        const hit = find(child, match)
        if (hit) return hit
    }
}

function text(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    return isValidElement(node) ? Children.toArray(node.props.children).map(text).join('') : ''
}

const wager = (game, label) => find(game.stage, node => node.type === 'button' && text(node).startsWith(label))
const play = ({ panel }) => find(panel, node => node.type === 'button'
    && Object.hasOwn(node.props, 'data-ux-primary-action') && !Object.hasOwn(node.props, 'data-mobile-primary-action'))
const tab = ({ panel }, name) => find(panel, node => node.type === 'button' && text(node) === name)
const input = ({ panel }, name) => find(panel, node => node.type === 'input' && node.props.id?.endsWith(`-${name}`))
const change = (game, name, value) => input(game, name).props.onChange({ target: { value: String(value) } })

function click(control) {
    expect(control.props.disabled).toBeFalsy()
    return control.props.onClick()
}

function startAuto(game, count, bet, stop, limit) {
    click(tab(game(), 'auto'))
    const settings = game()
    change(settings, 'auto-count', count)
    if (bet != null) change(settings, 'bet-amount', bet)
    if (stop) change(settings, `stop-${stop}`, limit)
    return click(play(game()))
}

const rows = key => JSON.parse(localStorage.getItem(key) ?? '[]').reverse()
const balance = () => Number(localStorage.getItem(CREDIT_STORAGE_KEY))
const transactions = () => rows(HISTORY_STORAGE_KEY).map(({ type, label, amount }) => [type, label, amount])
const history = game => rows(`gampo_history_${game}`)

beforeEach(() => {
    vi.useFakeTimers()
    const store = new Map()
    vi.stubGlobal('localStorage', {
        getItem: key => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: key => store.delete(key),
    })
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }))
    vi.stubGlobal('document', { body: {}, documentElement: {} })
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '#00e701' }))
    fixture.roll.mockReset()
    fixture.placeBet.mockReset().mockImplementation((...args) => fixture.wallet.placeBet(...args))
})

afterEach(() => {
    for (const cleanup of dispose.splice(0).reverse()) cleanup()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

const big = 'Big (11–17) 2×'
const odd = 'Odd 2×'
function rollNine() {
    for (const roll of [0.2, 0.4, 0.6]) fixture.roll.mockReturnValueOnce({ roll })
}

it.each([
    { opening: 1286.92, second: 'not needed', stake: 5, afterDebit: 1281.92, ending: 1281.92, gross: 0 },
    { opening: 10, second: 'accepted at exact balance', stake: 10, afterDebit: 0, ending: 10, gross: 10 },
    { opening: 9.99, second: 'refused over budget', stake: 5, afterDebit: 4.99, ending: 4.99, gross: 0 },
])('QA021: 5 GC chip at $opening GC, second chip $second', async ({ opening, second, stake, afterDebit, ending, gross }) => {
    const game = mount(SicBoGame, opening)
    const initial = game()
    expect(play(initial).props.disabled).toBe(true)
    click(wager(initial, big))
    if (second === 'accepted at exact balance') {
        click(wager(game(), odd))
        expect(wager(game(), big).props.disabled).toBe(true)
    }
    if (second === 'refused over budget') {
        expect(wager(game(), odd).props.disabled).toBe(true)
        // Even two callbacks captured before a render must not stage 10 GC.
        wager(initial, odd).props.onClick()
        expect(wager(game(), odd).props['aria-pressed']).toBe(false)
    }
    expect(balance()).toBe(opening)
    expect(transactions()).toEqual([])

    rollNine() // Big loses on 2+3+4; Odd returns 2× its chip.
    const round = click(play(game()))
    expect(balance()).toBe(afterDebit)
    expect(play(game()).props.disabled).toBe(true)
    expect(history('sicbo')).toEqual([])
    await vi.runAllTimersAsync()
    await round
    expect(balance()).toBe(ending)
    expect(transactions()).toEqual([
        ['bet', 'Sic Bo', -stake],
        ...(gross ? [['win', 'Sic Bo return', gross]] : []),
    ])
    expect(history('sicbo')).toEqual([expect.objectContaining({ label: '2+3+4=9', betAmount: stake, profit: gross - stake })])
    if (second === 'refused over budget') {
        const next = play(game()) // The second whole ticket would also be 5 GC.
        expect(next.props.disabled).toBe(true)
        await next.props.onClick()
        expect(fixture.placeBet).toHaveBeenCalledExactlyOnceWith(stake, 'Sic Bo')
    }
})

it('QA021/027: refuses a stale funded Sic Bo repeat once, without staging or recording it', async () => {
    const game = mount(SicBoGame, 10)
    click(wager(game(), big))
    rollNine()
    const first = click(play(game()))
    await vi.runAllTimersAsync()
    await first
    expect(balance()).toBe(5)
    const paidHistory = history('sicbo')
    expect(paidHistory).toEqual([expect.objectContaining({ betAmount: 5, profit: -5 })])

    // A peer has already used a cent; the mounted provider still quotes 5 GC.
    localStorage.setItem(CREDIT_STORAGE_KEY, '4.99')
    fixture.placeBet.mockClear()
    const auto = startAuto(game, 3)
    await vi.runAllTimersAsync()
    await auto
    expect(fixture.placeBet).toHaveBeenCalledExactlyOnceWith(5, 'Sic Bo')
    expect(text(play(game()))).toContain('Start Autobet')
    expect(wager(game(), big).props['aria-pressed']).toBe(false)
    expect(transactions()).toEqual([['bet', 'Sic Bo', -5]])
    expect(history('sicbo')).toEqual(paidHistory)
    expect(balance()).toBe(4.99)
    expect(fixture.roll).toHaveBeenCalledTimes(3)
})

it('QA027: fixed count writes three Dice debits, one return, and three mixed results', async () => {
    const game = mount(DiceGame, 100)
    for (const roll of [0.9, 0.1, 0.8]) fixture.roll.mockReturnValueOnce({ roll })
    const auto = startAuto(game, 3, 1)
    await vi.runAllTimersAsync()
    await auto
    expect(transactions()).toEqual([
        ['bet', 'Dice', -1], ['bet', 'Dice', -1], ['win', 'Dice return', 1.98], ['bet', 'Dice', -1],
    ])
    const settled = history('dice')
    expect(settled).toEqual([
        expect.objectContaining({ label: '90.00', betAmount: 1, profit: -1 }),
        expect.objectContaining({ label: '10.00', betAmount: 1, profit: 0.98 }),
        expect.objectContaining({ label: '80.00', betAmount: 1, profit: -1 }),
    ])
    expect(new Set(settled.map(entry => entry.id)).size).toBe(3)
    expect(balance()).toBe(98.98)
    expect(text(play(game()))).toContain('Start Autobet')
})

it.each([
    { stop: 'loss', bet: 0.30, roll: 0.9, gross: 0, profit: -0.30, ending: 99.10 },
    { stop: 'profit', bet: 0.31, roll: 0.1, gross: 0.61, profit: 0.30, ending: 100.90 },
])('QA027: Dice Auto stops at exactly 0.90 GC $stop, with only three paid results', async ({ stop, bet, roll, gross, profit, ending }) => {
    const game = mount(DiceGame, 100)
    fixture.roll.mockReturnValue({ roll })
    const auto = startAuto(game, 5, bet, stop, 0.90)
    await vi.runAllTimersAsync()
    await auto
    expect(transactions()).toEqual(Array.from({ length: 3 }, () => [
        ['bet', 'Dice', -bet],
        ...(gross ? [['win', 'Dice return', gross]] : []),
    ]).flat())
    const settled = history('dice')
    expect(settled).toEqual(Array(3).fill(expect.objectContaining({ betAmount: bet, profit })))
    expect(new Set(settled.map(entry => entry.id)).size).toBe(3)
    expect(balance()).toBe(ending)
    expect(text(play(game()))).toContain('Start Autobet')
})

it('QA027: Dice Auto stops before another wager when the live wallet is exhausted', async () => {
    const game = mount(DiceGame, 2)
    fixture.roll.mockReturnValue({ roll: 0.9 })
    const auto = startAuto(game, 5, 1)
    await vi.advanceTimersByTimeAsync(980)
    game() // Commit the first debit to BetPanel before the next cadence.
    await vi.advanceTimersByTimeAsync(1100)
    expect(balance()).toBe(0)
    game()
    await vi.runAllTimersAsync()
    await auto
    expect(fixture.placeBet.mock.calls).toEqual([[1, 'Dice'], [1, 'Dice']])
    expect(transactions()).toEqual([['bet', 'Dice', -1], ['bet', 'Dice', -1]])
    expect(history('dice')).toEqual(Array(2).fill(expect.objectContaining({ betAmount: 1, profit: -1 })))
    expect(text(play(game()))).toContain('Start Autobet')
})
