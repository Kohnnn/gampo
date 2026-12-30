import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evaluate as evaluateSicBo } from '../sicbo/bets'
import { makeBet as makeRouletteBet } from '../roulette/layout'
import { multiplierFor } from '../mines/MinesGame'
import { getFunModeState, setFunMode } from '../../../utils/funMode'
import BlackjackGame from '../blackjack/BlackjackGame'
import PokerGame from '../poker/PokerGame'
import BaccaratGame from '../baccarat/BaccaratGame'
import SicBoGame from '../sicbo/SicBoGame'
import RouletteGame from '../roulette/RouletteGame'
import VideoPokerGame from '../videopoker/VideoPokerGame'
import CasinoWarGame from '../war/CasinoWarGame'
import RpsGame from '../rps/RpsGame'
import TowerGame from '../tower/TowerGame'
import MinesGame from '../mines/MinesGame'
import HiloGame from '../hilo/HiloGame'
import { ResultToast, SegmentedModeTabs, StageActionButton } from '../primitives'

// Node event seam used by the existing Roulette and Cases tests: render actual
// game JSX and invoke its controls, retaining hooks across renders. The wallet,
// random draws and poker opponents are fixture inputs; game rules, scheduling,
// round events and game callbacks remain real.
const h = vi.hoisted(() => ({
    active: null, visits: [], balance: 20000, draws: new Map(),
    debit: vi.fn(), credit: vi.fn(), grant: vi.fn(), record: vi.fn(), navigate: vi.fn(),
    bot: vi.fn(), sound: { play() {} }, toast() {},
}))
vi.mock('react', async original => {
    const react = await original()
    const changed = (slot, deps) => !slot || !deps || slot.deps?.length !== deps.length
        || deps.some((value, i) => !Object.is(value, slot.deps[i]))
    const memo = (create, deps) => {
        const visit = h.active, index = visit.cursor++
        if (changed(visit.hooks[index], deps)) visit.hooks[index] = { value: create(), deps }
        return visit.hooks[index].value
    }
    return {
        ...react,
        useState(initial) {
            if (!h.active) return react.useState(initial)
            const visit = h.active, index = visit.cursor++
            const slot = visit.hooks[index] ??= { value: typeof initial === 'function' ? initial() : initial }
            slot.set ??= next => {
                const value = typeof next === 'function' ? next(slot.value) : next
                if (!Object.is(value, slot.value)) { slot.value = value; visit.dirty = true }
            }
            return [slot.value, slot.set]
        },
        useRef(initial) {
            if (!h.active) return react.useRef(initial)
            const visit = h.active
            return visit.hooks[visit.cursor++] ??= { current: initial }
        },
        useMemo: (create, deps) => h.active ? memo(create, deps) : react.useMemo(create, deps),
        useCallback: (fn, deps) => h.active ? memo(() => fn, deps) : react.useCallback(fn, deps),
        useEffect(effect, deps) {
            if (!h.active) return react.useEffect(effect, deps)
            const visit = h.active, index = visit.cursor++, prior = visit.hooks[index]
            if (changed(prior, deps)) visit.pending.push(() => {
                prior?.cleanup?.()
                visit.hooks[index] = { deps, cleanup: effect() }
            })
        },
    }
})
vi.mock('framer-motion', () => {
    const motion = new Proxy({}, { get: (_target, tag) => tag })
    return { motion, AnimatePresence: ({ children }) => children, useReducedMotion: () => false }
})
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({
    balance: h.balance, placeBet: h.debit, addWinnings: h.credit, grantPracticeCredits: h.grant, showToast: h.toast,
}) }))
vi.mock('../../../utils/fairRng', async original => ({
    ...await original(),
    nextRoll(channel) {
        const draw = h.draws.get(channel)
        if (!draw || (!draw.repeat && draw.cursor >= draw.rolls.length)) throw new Error(`No fixture draw left for ${channel}`)
        return { roll: draw.rolls[draw.cursor++ % draw.rolls.length] }
    },
}))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => h.sound }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => h.sound }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm() {} }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../primitives', async original => ({
    ...await original(),
    useGameSession: () => ({ record: h.record, history: [], stats: { lastResults: [] } }),
}))
vi.mock('react-router-dom', async original => ({ ...await original(), useNavigate: () => h.navigate }))
vi.mock('../../../poker/bots/HeuristicBot', async original => ({ ...await original(), default: h.bot }))

let savedFunMode
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
    vi.spyOn(Math, 'random').mockReturnValue(0.9)
    const requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16)
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
        setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame: clearTimeout,
        matchMedia: () => ({ matches: true }),
        history: { pushState() {} }, location: new URL('http://localhost/poker'),
    }))
    vi.stubGlobal('document', new EventTarget())
    // GTO chart loads only: return empty local chart data and never use real fetch.
    vi.stubGlobal('fetch', async path => {
        expect(['/data/poker/preflop.json', '/data/poker/postflop.json']).toContain(path)
        return { json: async () => null }
    })
    savedFunMode = getFunModeState()
    setFunMode('serious')
    h.balance = 20000
    h.draws.clear()
    vi.clearAllMocks()
    h.debit.mockImplementation(amount => {
        if (amount > h.balance) return false
        h.balance -= amount
        return true
    })
    h.credit.mockImplementation(amount => { h.balance += amount })
    h.grant.mockImplementation(amount => { h.balance += amount })
    h.bot.mockReset().mockImplementation(() => { throw new Error('Unexpected opponent turn') })
})

afterEach(() => {
    for (const visit of h.visits.splice(0)) for (const slot of visit.hooks) slot?.cleanup?.()
    setFunMode(savedFunMode)
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

function mount(Component) {
    const visit = { hooks: [] }
    h.visits.push(visit)
    return () => {
        for (let pass = 0; pass < 12; pass += 1) {
            Object.assign(visit, { cursor: 0, pending: [], dirty: false })
            let tree
            h.active = visit
            try { tree = Component({}) } finally { h.active = null }
            for (const effect of visit.pending) effect()
            if (!visit.dirty) return tree
        }
        throw new Error('Game did not stabilize after committing effects')
    }
}

function* elements(tree) {
    if (!React.isValidElement(tree)) return
    yield tree
    if (tree.type === StageActionButton || tree.type === SegmentedModeTabs) yield* elements(tree.type(tree.props))
    for (const key of ['children', 'panel', 'afterPlayChildren', 'autoChildren']) {
        for (const child of React.Children.toArray(tree.props[key])) yield* elements(child)
    }
}
function text(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(text).join('')
    if (React.isValidElement(node) && !node.props['aria-hidden']) return text(node.props.children)
    return ''
}
const find = (tree, match) => [...elements(tree)].find(match)
const byAria = (tree, label) => find(tree, node => node.props['aria-label'] === label)
const button = (tree, label) => find(tree, node => node.type === 'button'
    && (node.props['aria-label'] === label || text(node) === String(label)))
const panel = tree => tree.props.panel.props
const result = tree => find(tree, node => node.type === ResultToast)?.props.result

function click(control) {
    expect(control, 'available game control').toBeDefined()
    expect(control.props.disabled).toBeFalsy()
    return control.props.onClick({ button: 0, preventDefault() {} })
}
function play(render, betAmount = 5, mode = 'manual') {
    return panel(render()).onPlay({ betAmount, mode })
}
function phaseAction(render, label) {
    const { playPhase, playLabel, onPlayPhaseAction } = panel(render())
    expect(playPhase).toBe('in-round')
    expect(playLabel).toBe(label)
    onPlayPhaseAction()
}
const tick = ms => vi.advanceTimersByTimeAsync(ms)

function rolls(channel, values, repeat = false) {
    h.draws.set(channel, { rolls: values, cursor: 0, repeat })
}

// Encode a named deck prefix as swap indices, leaving the game to shuffle,
// deal, apply the rules and settle. A suffix is used for War, which pops cards.
const ACE_FIRST = 'A 2 3 4 5 6 7 8 9 10 J Q K'.split(' ')
const ACE_LAST = [...ACE_FIRST.slice(1), 'A']
const suited = ranks => ['S', 'H', 'D', 'C'].flatMap(suit => ranks.map(rank => rank + suit))
const standardDeck = suited(ACE_FIRST)
const pokerDeck = '23456789TJQKA'.split('').flatMap(rank => ['s', 'h', 'd', 'c'].map(suit => rank + suit))
function deckRolls(deck, prefix, suffix = false) {
    const source = deck.slice()
    const wanted = prefix.split(' ')
    const rest = source.slice()
    for (const card of wanted) {
        const index = rest.indexOf(card)
        if (index < 0) throw new Error(`Fixture card is missing from deck: ${card}`)
        rest.splice(index, 1)
    }
    const target = suffix ? [...rest, ...wanted.reverse()] : [...wanted, ...rest]
    const result = []
    for (let i = source.length - 1; i > 0; i -= 1) {
        const swap = source.indexOf(target[i])
        result.push((swap + 0.5) / (i + 1))
        ;[source[i], source[swap]] = [source[swap], source[i]]
    }
    return result
}
function blackjack(shoe) {
    rolls('blackjack', deckRolls(Array.from({ length: 4 }, () => suited(ACE_LAST)).flat(), shoe))
    return mount(BlackjackGame)
}
function recorded(expected) {
    expect(h.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(expected))
}

describe('QA04 /blackjack', () => {
    const dealerHand = tree => find(tree, node => node.props.label?.startsWith('Dealer '))

    it('debits a split and Double, settles both hands, and records the whole exposure', async () => {
        const game = blackjack('8S 10S 8H 8D 3S 9S KS')
        await play(game, 10)
        click(button(game(), 'Split'))
        expect(button(game(), 'Surrender').props.disabled).toBe(true)
        click(button(game(), 'Double'))
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [10, 'Blackjack split'], [10, 'Blackjack double']])
        expect(h.record).not.toHaveBeenCalled()
        await tick(300)
        click(button(game(), 'Stand'))
        await tick(220)
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(40, 'Blackjack return')
        recorded({ label: 'H1 Win · H2 Loss', betAmount: 30, profit: 10, meta: {
            dealerScore: 18, insuranceReturn: 0,
            hands: [expect.objectContaining({ playerScore: 21, returnAmount: 40 }), expect.objectContaining({ playerScore: 17, returnAmount: 0 })],
        } })
    })

    it('auto-stands split aces and pays split 21 as an ordinary win', async () => {
        const game = blackjack('AS 10H AH 8H KS 9S')
        await play(game, 10)
        click(button(game(), 'Split'))
        expect(button(game(), 'Hit').props.disabled).toBe(true)
        expect(button(game(), 'Double').props.disabled).toBe(true)
        await tick(220)
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [10, 'Blackjack split']])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(40, 'Blackjack return')
        recorded({ label: 'H1 Win · H2 Win', betAmount: 20, profit: 20, multiplier: 2 })
    })

    it.each([
        ['dealer natural', '9S AS 8S KH', 15, 0, 15],
        ['dealer non-natural', '9S AS QS 7H', 20, 5, 0],
    ])('takes half-stake insurance and reconciles it against a %s', async (_name, shoe, gross, profit, insuranceReturn) => {
        const game = blackjack(shoe)
        await play(game, 10)
        click(button(game(), 'Yes (GC 5.00)'))
        expect(button(game(), 'Yes (GC 5.00)')).toBeUndefined()
        click(button(game(), 'Stand'))
        await tick(220)
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [5, 'Blackjack insurance']])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(gross, 'Blackjack return')
        recorded({ betAmount: 15, profit, meta: expect.objectContaining({ insuranceReturn }) })
    })

    it('surrenders the original hand for half without charging another stake', async () => {
        const game = blackjack('10S 6S 6H 9S')
        await play(game, 7)
        click(button(game(), 'Surrender'))
        await tick(220)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(7, 'Blackjack')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(3.5, 'Blackjack return')
        recorded({ label: 'H1 Surrender', betAmount: 7, profit: -3.5 })
    })

    it('returns to unfinished Hand 1 when the second split hand stands first', async () => {
        const game = blackjack('8S 10S 8H 7H 3S 9S')
        const handTab = index => find(game(), node => node.props.role === 'tab' && text(node).startsWith(`Hand ${index}`))
        await play(game, 10)
        click(button(game(), 'Split'))
        click(handTab(2))
        click(button(game(), 'Stand'))
        await tick(220)
        expect(h.record).not.toHaveBeenCalled()
        expect(h.credit).not.toHaveBeenCalled()
        expect(handTab(1).props.className).toContain('active')
        expect(handTab(2).props.disabled).toBe(true)
        click(button(game(), 'Stand'))
        await tick(220)
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [10, 'Blackjack split']])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(10, 'Blackjack return')
        recorded({ label: 'H1 Loss · H2 Push', betAmount: 20, profit: -10 })
    })

    it.each([
        ['Double', '3S', 'Win', 40, [[10, 'Blackjack double']]],
        ['Hit', '10S', 'Bust', 0, []],
    ])('blocks further input while Hand 2 %s advances, then wraps once to Hand 1', async (action, splitDraw, hand2Result, hand2Return, extraDebits) => {
        const game = blackjack(`8S AS 8H 6D 10H ${splitDraw} KS QS`)
        const handTab = (tree, index) => find(tree, node => node.props.role === 'tab' && text(node).startsWith(`Hand ${index}`))
        const tryClick = control => { if (!control.props.disabled) click(control) }
        await play(game, 10)
        click(button(game(), 'Split'))
        click(handTab(game(), 2))
        click(button(game(), action))

        const pending = game()
        tryClick(handTab(pending, 1))
        phaseAction(game, 'Stand') // BetPanel's Space shortcut also reaches this handler.
        tryClick(button(game(), 'Yes (GC 5.00)'))
        if (button(game(), 'Decline')) tryClick(button(game(), 'Decline'))
        tryClick(button(game(), action))
        tryClick(button(game(), 'Stand'))

        await tick(299)
        expect(h.record, 'the pending hand must not allow premature settlement').not.toHaveBeenCalled()
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [10, 'Blackjack split'], ...extraDebits])
        expect(handTab(game(), 2).props.className).toContain('active')
        expect(dealerHand(pending).props.hideHole).toBe(true)
        expect(panel(pending).playButtonProps?.disabled).toBe(true)
        for (const control of [handTab(pending, 1), handTab(pending, 2),
            ...['Hit', 'Stand', 'Split', 'Double', 'Surrender', 'Yes (GC 5.00)', 'Decline'].map(label => button(pending, label))]) {
            expect(control.props.disabled, text(control)).toBe(true)
        }

        await tick(1)
        const resumed = game()
        expect(handTab(resumed, 1).props.className).toContain('active')
        expect(handTab(resumed, 1).props.disabled).toBe(false)
        expect(handTab(resumed, 2).props.disabled).toBe(true)
        expect(panel(resumed).playButtonProps?.disabled).toBeFalsy()
        expect(button(resumed, 'Yes (GC 5.00)').props.disabled).toBeFalsy()
        expect(dealerHand(resumed).props.hideHole).toBe(true)
        phaseAction(game, 'Stand')
        tryClick(button(game(), 'Yes (GC 5.00)'))
        await tick(219)
        expect(h.record).not.toHaveBeenCalled()
        expect(dealerHand(game()).props.hideHole).toBe(true)
        await tick(1)
        expect(dealerHand(game()).props.hideHole).toBe(false)
        expect(panel(game()).playLabel).toBe('Deal Hand')
        await tick(300)
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [10, 'Blackjack split'], ...extraDebits])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(20 + hand2Return, 'Blackjack return')
        recorded({ label: `H1 Win · H2 ${hand2Result}`, betAmount: action === 'Double' ? 30 : 20,
            profit: action === 'Double' ? 30 : 0, meta: {
                dealerScore: 17, insuranceReturn: 0,
                hands: [expect.objectContaining({ returnAmount: 20 }), expect.objectContaining({ returnAmount: hand2Return })],
            } })
    })

    it('stays locked through dealer settlement when the last hand busts with insurance', async () => {
        const game = blackjack('10S AS 8S KH QS')
        await play(game, 10)
        click(button(game(), 'Yes (GC 5.00)'))
        click(button(game(), 'Hit'))
        await tick(300)
        const pending = game()
        expect(panel(pending).playPhase).toBe('in-round')
        expect(panel(pending).playButtonProps?.disabled).toBe(true)
        expect(dealerHand(pending).props.hideHole).toBe(true)
        phaseAction(game, 'Stand')
        await tick(219)
        expect(h.record).not.toHaveBeenCalled()
        await tick(1)
        expect(panel(game()).playLabel).toBe('Deal Hand')
        await tick(300)
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [5, 'Blackjack insurance']])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(15, 'Blackjack return')
        recorded({ label: 'H1 Bust', betAmount: 15, profit: 0, meta: expect.objectContaining({ insuranceReturn: 15 }) })
    })

    it('keeps the dealer hole hidden, locks controls during resolving, and pays 3:2 once on a natural', async () => {
        const game = blackjack('AS 10H KS 8H')
        await play(game, 10)
        expect(panel(game()).playButtonProps?.disabled).toBe(true)
        expect(button(game(), 'Hit').props.disabled).toBe(true)
        expect(button(game(), 'Stand').props.disabled).toBe(true)
        // Attempt competing action during the 320ms natural window; must be ignored.
        panel(game()).onPlayPhaseAction()
        await tick(319)
        expect(h.record).not.toHaveBeenCalled()
        expect(dealerHand(game()).props.hideHole).toBe(true)
        await tick(1)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(10, 'Blackjack')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(25, 'Blackjack return')
        recorded({ label: 'H1 Blackjack', betAmount: 10, profit: 15, multiplier: 2.5 })
    })

    it('plays newly split hands in order before returning to the earlier active hand', async () => {
        const game = blackjack('8S 10S 8H 7H 3S 8D 9S 10H')
        const handTab = index => find(game(), node => node.props.role === 'tab' && text(node).startsWith(`Hand ${index}`))
        await play(game, 10)
        click(button(game(), 'Split'))
        click(handTab(2))
        click(button(game(), 'Split'))
        for (const [current, next] of [[2, 3], [3, 1]]) {
            expect(handTab(current).props.className).toContain('active')
            click(button(game(), 'Stand'))
            expect(handTab(next).props.className).toContain('active')
            await tick(220)
            expect(h.record).not.toHaveBeenCalled()
            expect(h.credit).not.toHaveBeenCalled()
        }
        click(button(game(), 'Stand'))
        await tick(220)
        expect(h.debit.mock.calls).toEqual([[10, 'Blackjack'], [10, 'Blackjack split'], [10, 'Blackjack split']])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(30, 'Blackjack return')
        recorded({ label: 'H1 Loss · H2 Push · H3 Win', betAmount: 30, profit: 0 })
    })
})

describe('QA04 /poker', () => {
    function enter(format, deck = 'As Kd') {
        rolls('poker-shuffle', deckRolls(pokerDeck, deck))
        const game = mount(PokerGame)
        click(button(game(), format === 'cash' ? 'Cash game (5/10)' : 'Sit-and-go (6-max)'))
        click(button(game(), 'Sit Down GC 1,000.00'))
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(1000, 'Poker buy-in')
        return game
    }
    const action = (game, name) => find(game(), node => node.props['data-poker-action'] === name)
    const stack = game => text(find(game(), node => node.type === 'div'
        && React.Children.toArray(node.props.children).some(child => child?.type === 'span' && text(child) === 'Your stack')))
    const callOrCheck = ({ state }) => ({ type: state.players[state.toAct].putIn < state.currentBet ? 'call' : 'check' })
    async function opponents(game, turns) {
        game() // commit the next-turn effect after the preceding control event
        for (let turn = 0; turn < turns; turn += 1) {
            await tick(3500)
            game()
        }
    }
    function raise(game, preset) {
        click(action(game, 'raise-open'))
        click(button(game(), preset))
        click(action(game, 'raise'))
    }

    it('transfers a cash buy-in, charges a top-up after raising, and confirms cashout once', async () => {
        h.bot.mockReturnValue({ type: 'fold' })
        const game = enter('cash')
        expect(stack(game)).toBe('Your stackGC 995.00')
        expect(text(byAria(game(), 'Hand info'))).toContain('GC 5.00 / GC 10.00')
        await opponents(game, 4)
        raise(game, '½ Pot') // min raise is 20, even though half the pot is 7.5
        expect(stack(game)).toBe('Your stackGC 980.00')
        expect(text(byAria(game(), 'Hand info'))).toContain('PotGC 30.00')
        expect(h.debit).toHaveBeenCalledTimes(1)

        click(button(game(), 'Top up to full buy-in'))
        expect(h.debit.mock.calls).toEqual([[1000, 'Poker buy-in'], [20, 'Poker top-up']])
        expect(stack(game)).toBe('Your stackGC 1,000.00')
        click(button(game(), 'Cash out and leave the table'))
        expect(byAria(game(), 'Confirm cash out')).toBeDefined()
        expect(h.credit).not.toHaveBeenCalled()
        click(button(game(), 'Stay seated'))
        expect(byAria(game(), 'Confirm cash out')).toBeUndefined()
        click(button(game(), 'Cash out and leave the table'))
        click(button(game(), 'Cash out & leave'))
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(1000, 'Poker cashout')
        expect(h.balance).toBe(19980)
        expect(button(game(), 'Sit Down GC 1,000.00')).toBeDefined()
        expect(button(game(), 'Cash out and leave the table')).toBeUndefined()
    })

    it('moves Call, Check and Fold through the real cash table without treating them as wallet wagers', async () => {
        h.bot.mockImplementation(({ state }) => state.street === 'flop' && state.currentBet === 0
            ? { type: 'raise', amount: 20 } : callOrCheck({ state }))
        const game = enter('cash')
        await opponents(game, 4)
        expect(text(action(game, 'call'))).toBe('Call GC 5.00')
        click(action(game, 'call'))
        expect(stack(game)).toBe('Your stackGC 990.00')
        await opponents(game, 1)
        expect(text(byAria(game(), 'Simulated poker table status'))).toContain('StreetFlop')
        click(action(game, 'check'))
        expect(action(game, 'check')).toBeUndefined()
        await opponents(game, 5)
        click(action(game, 'fold'))
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(1000, 'Poker buy-in')
        click(button(game(), 'Cash out and leave the table'))
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(990, 'Poker cashout')
        expect(h.balance).toBe(19990)
    })

    it('pays a Sit-and-go winner from the prize pool, not the all-in table pot', async () => {
        h.bot.mockImplementation(callOrCheck)
        const game = enter('sng', 'As 2h 3h 4h 5h 6h Ks 2d 3d 4d 5d 6d Qs Js Ts 8c 9c')
        expect(text(byAria(game(), 'Hand info'))).toContain('Players left6 / 6')
        expect(text(byAria(game(), 'Hand info'))).toContain('GC 10.00 / GC 20.00')
        expect(button(game(), 'Top up to full buy-in')).toBeUndefined()
        expect(button(game(), 'Cash out and leave the table')).toBeUndefined()
        expect(button(game(), 'Forfeit Sit-and-Go and leave the table')).toBeDefined()
        await opponents(game, 4)
        raise(game, 'All-In')
        await opponents(game, 5)
        expect(text(byAria(game(), 'Simulated poker table status'))).toContain('StreetShowdown')
        expect(text(game())).toContain('You won GC 6,000.00')
        expect(button(game(), 'Cash out')).toBeUndefined()
        expect(h.credit).not.toHaveBeenCalled()
        click(button(game(), 'Next hand'))
        expect(text(game())).toContain('In the money — 1st of 6')
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(1000, 'Poker buy-in')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(3000, 'Poker SNG — 1st place')
        expect(h.balance).toBe(22000)
    })

    it('buys back into a busted cash seat with a new transfer, then returns only the rebought stack', async () => {
        h.bot.mockImplementation(callOrCheck)
        const game = enter('cash', '2h As 3h 4h 5h 6h 2d Ks 3d 4d 5d 6d Qs Js Ts 8c 9c')
        await opponents(game, 4)
        raise(game, 'All-In')
        await opponents(game, 5)
        expect(stack(game)).toBe('Your stackGC 0.00')
        expect(h.credit).not.toHaveBeenCalled()
        click(button(game(), 'Rebuy GC 1,000.00'))
        expect(stack(game)).toBe('Your stackGC 1,000.00')
        click(button(game(), 'Cash out and leave the table'))
        expect(h.debit.mock.calls).toEqual([[1000, 'Poker buy-in'], [1000, 'Poker rebuy']])
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(1000, 'Poker cashout')
        expect(h.balance).toBe(19000)
    })

    it('takes the explicit abandon exit without crediting table chips', async () => {
        const game = enter('cash')
        click(find(game(), node => node.props.to === '/' && text(node) === '‹ Hub'))
        expect(byAria(game(), 'Cash out before leaving poker')).toBeDefined()
        click(button(game(), 'Leave without cashout'))
        await tick(0)
        expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/')
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.balance).toBe(19000)
    })
})

describe('QA04 /baccarat', () => {
    function table(shoe) {
        rolls('baccarat', deckRolls(standardDeck, shoe))
        return mount(BaccaratGame)
    }
    function bet(game, label) {
        click(find(game(), node => node.type === 'button' && node.props.onClick && text(node) === label))
    }

    it('refunds Banker and Player on a natural tie while paying both pairs, Tie and Small', async () => {
        const game = table('4S 4H 4D 4C')
        click(button(game(), 1))
        for (const label of ['Banker 1.95×', 'Player 2×', 'Tie 9×', 'Player Pair 12×', 'Banker Pair 12×', 'Big 1.54×', 'Small 2.5×']) bet(game, label)
        await expect(play(game)).resolves.toEqual({ profit: 30.5 })
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(7, 'Baccarat')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(37.5, 'Baccarat return')
        recorded({ label: 'T 8-8', betAmount: 7, profit: 30.5, meta: expect.objectContaining({ playerPair: true, bankerPair: true }) })
    })

    it.each([
        ['the banker stands on three against a player eight', '2S 6H 3D 7C 8S 2H', 'T 3-3'],
        ['the banker draws on three against a player seven', '2S 6H 3D 7C 7S 4H', 'B 2-7'],
    ])('pays Big but not Small when %s', async (_name, shoe, label) => {
        const game = table(shoe)
        bet(game, 'Big 1.54×')
        bet(game, 'Small 2.5×')
        await expect(play(game)).resolves.toEqual({ profit: -2.3 })
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(10, 'Baccarat')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(7.7, 'Baccarat return')
        recorded({ label, betAmount: 10, profit: -2.3 })
    })

    it.each([
        ['player', '5S AH 4S AD 7H', 'P 9-2'],
        ['banker', 'AH 4H AD 4D 7H', 'B 2-8'],
    ])('pays Small on a %s natural even when the opponent opens on two', async (_name, shoe, label) => {
        const game = table(shoe)
        bet(game, 'Small 2.5×')
        await expect(play(game)).resolves.toEqual({ profit: 7.5 })
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(5, 'Baccarat')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(12.5, 'Baccarat return')
        recorded({ label, betAmount: 5, profit: 7.5 })
    })
})

describe('QA04 /sicbo', () => {
    it.each([
        ['1/2/3 dice count pays 2/3/4', 'single-dice', { n: 2 }, [[2, 1, 3], [2, 2, 3], [2, 2, 2], [1, 3, 4]], [2, 3, 4, 0]],
        ['a double also covers a triple', 'specific-double', { n: 2 }, [[2, 2, 3], [2, 2, 2], [2, 3, 3]], [11, 11, 0]],
        ['a combo needs both distinct faces', 'two-dice-combo', { a: 1, b: 2 }, [[2, 1, 2], [2, 2, 2]], [7, 0]],
        ['total seventeen excludes adjacent totals', 'total', { t: 17 }, [[6, 5, 6], [5, 5, 6], [6, 6, 6]], [60, 0, 0]],
    ])('%s', (_name, wager, params, draws, returns) => {
        expect(draws.map(dice => evaluateSicBo(dice, wager, params))).toEqual(returns)
    })

    it('settles any and specific triples without paying small or even on triple twos', async () => {
        rolls('sicbo', [0.25, 0.25, 0.25])
        const game = mount(SicBoGame)
        for (const label of ['Any 31×', 'Triple 2-2-2 wager', 'Triple 3-3-3 wager', 'Small (4–10) 2×', 'Even 2×', 'Total 6 wager', 'Single dice 2 wager']) {
            click(button(game(), label))
        }
        const round = play(game)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(35, 'Sic Bo')
        await tick(1050)
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.record).not.toHaveBeenCalled()
        await tick(270)
        await expect(round).resolves.toEqual({ profit: 1130 })
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(1165, 'Sic Bo return')
        recorded({ label: '2+2+2=6', betAmount: 35, profit: 1130, meta: { dice: [2, 2, 2], total: 6 } })
    })
})

describe('QA04 /roulette', () => {
    it('on green zero pays the straight and overlapping outside wheel sectors, not even/color/column', async () => {
        rolls('roulette', [0.5 / 37])
        const game = mount(RouletteGame)
        for (const label of [
            'Number 0',
            'Voisins du Zéro, 9 chips',
            'Zero, 4 chips',
            'Even',
            'Red',
            'Column 1',
            'Tiers du Cylindre, 6 chips',
            'Orphelins, 5 chips',
        ]) click(button(game(), label))
        const round = play(game, 0, 'auto')
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(140, 'Roulette')
        expect(h.record).not.toHaveBeenCalled()
        await tick(120)
        await expect(round).resolves.toEqual({ profit: 250 })
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(390, 'Roulette return')
        recorded({ label: '0 green', betAmount: 140, profit: 250, meta: { number: 0, color: 'green', legs: 28 } })
    })

    it.each([
        ['Tiers du Cylindre, 6 chips', 13, 30, 90, 6],
        ['Orphelins, 5 chips', 17, 25, 180, 5],
    ])('credits a covered pocket on %s without covering green zero', async (sectorLabel, pocket, stake, gross, legs) => {
        rolls('roulette', [(pocket + 0.5) / 37])
        const game = mount(RouletteGame)
        click(button(game(), sectorLabel))
        expect(byAria(game(), 'Number 0')).toBeDefined()
        const coveredCell = find(game(), node => typeof node.props['aria-label'] === 'string' && node.props['aria-label'].startsWith(`Number ${pocket} · Covered by `))
        expect(coveredCell).toBeDefined()
        const round = play(game, 0, 'auto')
        await tick(120)
        await expect(round).resolves.toEqual({ profit: gross - stake })
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(gross, 'Roulette return')
        recorded({ betAmount: stake, profit: gross - stake, meta: expect.objectContaining({ number: pocket, legs }) })
    })

    it('wraps a generic wheel-neighbour wager across zero in the engine', () => {
        expect(makeRouletteBet('neighbours', { n: 0, span: 2 })).toEqual({ numbers: [3, 26, 0, 32, 15], payout: 7.2 })
    })
})

describe('QA04 /videopoker', () => {
    const hand = cards => cards.split(' ').map(code => ({ rank: code.slice(0, -1), suit: code.slice(-1) }))
    const cardAt = (game, index) => find(game(), node => node.type === 'button' && node.props['aria-label']?.startsWith(`Card ${index}:`))

    it('keeps four held cards and draws the missing ace without redrawing the discarded card', async () => {
        rolls('vp-shuffle', [
            ...deckRolls(standardDeck, '10S JS QS KS 2H'),
            ...deckRolls(standardDeck, '2H AS'),
        ])
        const game = mount(VideoPokerGame)
        await play(game)
        for (const index of [1, 2, 3, 4]) {
            click(cardAt(game, index))
            expect(cardAt(game, index).props['aria-pressed']).toBe(true)
        }
        expect(cardAt(game, 5).props['aria-pressed']).toBe(false)
        phaseAction(game, 'Draw')
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(5, 'Video Poker')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(1250, 'Video Poker return')
        recorded({ label: 'Royal Flush', profit: 1245, betAmount: 5, multiplier: 250, meta: { hand: hand('10S JS QS KS AS') } })
    })

    it.each([
        ['Straight Flush', 'AH 2H 3H 4H 5H', 50],
        ['Four Kind', '4S 4H 4D 4C 9H', 25],
        ['Full House', '4S 4H 4D 9S 9H', 9],
        ['Flush', 'AS 2S 5S 9S JS', 6],
        ['Straight', 'AS 2H 3S 4H 5S', 4],
        ['Three Kind', '4S 4H 4D 9S 10H', 3],
        ['Two Pair', '4S 4H 9D 9S 10H', 2],
        ['Jacks or Better', 'JS JH 2S 8H 10H', 1],
        ['No Pay', '10S 10H 2S 8H JH', 0],
    ])('classifies and settles a held %s', async (label, cards, multiplier) => {
        const deck = deckRolls(standardDeck, cards)
        rolls('vp-shuffle', [...deck, ...deck])
        const game = mount(VideoPokerGame)
        await play(game)
        for (let index = 1; index <= 5; index += 1) click(cardAt(game, index))
        phaseAction(game, 'Draw')
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(5, 'Video Poker')
        if (multiplier) expect(h.credit).toHaveBeenCalledExactlyOnceWith(5 * multiplier, 'Video Poker return')
        else expect(h.credit).not.toHaveBeenCalled()
        recorded({ label, betAmount: 5, profit: 5 * multiplier - 5, multiplier, meta: { hand: hand(cards) } })
    })
})

describe('QA04 /war', () => {
    it.each([
        ['surrender', '7S 7H', 4, 'Casino War surrender', 'Surrender', 8, -4],
        ['another tie', '7S 7H AS AH', 24, 'Casino War tie-win', 'Tie-win', 16, 8],
        ['lower second card', '7S 7H QS KH', 0, null, 'Tie-loss', 16, -16],
    ])('defers settlement on the initial tie, then resolves %s', async (choice, cards, gross, reason, label, wagered, profit) => {
        rolls('war', deckRolls(standardDeck, cards, true), true)
        const game = mount(CasinoWarGame)
        const round = play(game, 8)
        await tick(600)
        await expect(round).resolves.toEqual({ profit: 0 }) // acknowledged tie, not a terminal push
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.record).not.toHaveBeenCalled()
        const surrendered = choice === 'surrender'
        if (surrendered) click(button(game(), 'Surrender (50%)'))
        else {
            phaseAction(game, 'Go to War (+1×)')
            expect(h.record).not.toHaveBeenCalled()
            await tick(600)
        }
        expect(h.debit.mock.calls).toEqual(surrendered ? [[8, 'Casino War']] : [[8, 'Casino War'], [8, 'Casino War double']])
        if (gross) expect(h.credit).toHaveBeenCalledExactlyOnceWith(gross, reason)
        else expect(h.credit).not.toHaveBeenCalled()
        recorded({ label, betAmount: wagered, profit })
        expect(panel(game()).playPhase).toBeNull()
    })
})

describe('QA04 /rps', () => {
    it('returns exactly the accepted stake on matching Paper and records a push rather than a win', async () => {
        rolls('rps', [0.5])
        const game = mount(RpsGame)
        click(button(game(), 'Paper'))
        const round = play(game, 4.35)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(4.35, 'RPS')
        expect(h.credit).not.toHaveBeenCalled()
        await tick(600)
        await expect(round).resolves.toMatchObject({ kind: 'committed', outcome: 'push', profit: 0, multiplier: 1 })
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(4.35, 'RPS return')
        recorded({ label: 'Push', betAmount: 4.35, profit: 0, multiplier: 1, meta: { player: 'paper', dealer: 'paper' } })
        expect(result(game())).toMatchObject({ kind: 'push', amount: 0 })
        expect(h.balance).toBe(20000)
    })
})

describe('QA04 /tower', () => {
    it.each([
        ['Easy', 0.849, 1.28, 12.8, 2.8],
        ['Medium', 0.699, 1.88, 18.8, 8.8],
    ])('banks two %s safe steps only after the player cashes out', async (difficulty, draw, multiplier, gross, profit) => {
        rolls('tower', [draw, draw])
        const game = mount(TowerGame)
        click(button(game(), difficulty))
        await play(game, 10)
        expect(panel(game()).playPhase).toBeNull()
        for (let step = 0; step < 2; step += 1) click(button(game(), 'Climb up'))
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.record).not.toHaveBeenCalled()
        phaseAction(game, `Cashout ${multiplier.toFixed(2)}×`)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(10, 'Tower Climb')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(gross, 'Tower return')
        recorded({ betAmount: 10, profit, multiplier, meta: { risk: difficulty.toLowerCase(), level: 2 } })
    })

    it('loses the stake on the hard threshold after a safe step without paying the prior quote', async () => {
        rolls('tower', [0.549, 0.55])
        const game = mount(TowerGame)
        click(button(game(), 'Hard'))
        await play(game, 10)
        click(button(game(), 'Climb up'))
        expect(panel(game()).playLabel).toBe('Cashout 1.75×')
        click(button(game(), 'Climb up'))
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(10, 'Tower Climb')
        expect(h.credit).not.toHaveBeenCalled()
        recorded({ label: 'Fall L1', betAmount: 10, profit: -10, meta: { risk: 'hard', level: 1 } })
        await tick(700)
        expect(panel(game()).playPhase).toBeNull()
        expect(button(game(), 'Climb up').props.disabled).toBe(true)
    })

    it('does not allow a cashout on the panel during the post-bust reveal', async () => {
        rolls('tower', [0.549, 0.55])
        const game = mount(TowerGame)
        click(button(game(), 'Hard'))
        await play(game, 10)
        click(button(game(), 'Climb up'))
        click(button(game(), 'Climb up'))
        const exposedPanel = panel(game())
        exposedPanel.onPlayPhaseAction()
        expect(exposedPanel.playPhase).toBeNull()
        expect(exposedPanel.runningRound).toBe(true)
        expect(button(game(), 'Climb up').props.disabled).toBe(true)
        await play(game, 5)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(10, 'Tower Climb')
        expect(h.credit).not.toHaveBeenCalled()
        recorded({ label: 'Fall L1', betAmount: 10, profit: -10 })
        await tick(700)
        expect(panel(game()).runningRound).toBe(false)
        await play(game, 5)
        expect(h.debit.mock.calls).toEqual([[10, 'Tower Climb'], [5, 'Tower Climb']])
    })
})

describe('QA04 /mines', () => {
    const cells = game => [...elements(game())].filter(node => node.type === 'button'
        && ['Hidden cell', 'Diamond', 'Bomb'].includes(node.props['aria-label']))
    function mines(bombs = 3) {
        rolls('mines', Array(bombs).fill(0))
        const game = mount(MinesGame)
        if (bombs !== 3) click(button(game(), bombs))
        return game
    }

    it('computes the deepest feasible count and no quote for an impossible next depth', () => {
        expect(multiplierFor(24, 1)).toBe(24.75)
        expect(multiplierFor(25, 1)).toBeNull()
        expect(multiplierFor(1, 24)).toBe(24.75)
        expect(multiplierFor(2, 24)).toBeNull()
    })

    it.each([
        [1, 1.125, 9, 1],
        [5, 1.9974, 15.98, 7.98],
    ])('cashes out after %i safe manual picks with a single debit and one matching return', async (depth, multiplier, gross, profit) => {
        const game = mines()
        await play(game, 8)
        expect(panel(game()).playPhase).toBeNull()
        for (let index = 3; index < 3 + depth; index += 1) {
            click(cells(game)[index])
            expect(cells(game)[index].props['aria-label']).toBe('Diamond')
        }
        expect(h.record).not.toHaveBeenCalled()
        phaseAction(game, `Cashout ${multiplier.toFixed(2)}×`)
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(8, 'Mines')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(gross, 'Mines return')
        recorded({ betAmount: 8, profit, multiplier, meta: { bombs: 3, picks: depth } })
    })

    it('auto-settles the last safe cell on the 24-bomb board without an extra cashout', async () => {
        const game = mines(24)
        await play(game)
        click(cells(game)[24])
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(5, 'Mines')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(123.75, 'Mines return')
        recorded({ betAmount: 5, profit: 118.75, multiplier: 24.75, meta: { bombs: 24, picks: 1 } })
        expect(panel(game()).playPhase).toBeNull()
        expect(cells(game)[24].props.disabled).toBe(true)
    })

    it.each([
        ['safe picks', Array.from({ length: 5 }, (_, i) => 3.5 / (25 - i)), 7.98],
        ['a bomb on pick two', [3.5 / 25, 0], -8],
    ])('settles autoplay at chosen depth five or earlier on %s', async (_name, draws, profit) => {
        rolls('mines-auto', draws)
        const game = mines()
        const slider = find(game(), node => node.props.id === 'mines-auto-cashout')
        slider.props.onChange({ target: { value: '5' } })
        const round = play(game, 8, 'auto')
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(8, 'Mines')
        expect(h.record).not.toHaveBeenCalled()
        await tick(580)
        await expect(round).resolves.toEqual({ profit })
        if (profit > 0) {
            expect(h.credit).toHaveBeenCalledExactlyOnceWith(15.98, 'Mines auto return')
            recorded({ betAmount: 8, profit, multiplier: 1.9974, meta: { bombs: 3, picks: 5, autoCashoutPicks: 5 } })
        } else {
            expect(h.credit).not.toHaveBeenCalled()
            recorded({ label: 'Auto bust 2 picks', betAmount: 8, profit, meta: { bombs: 3, hit: 0, autoCashoutPicks: 5 } })
        }
    })
})

describe('QA04 /hilo', () => {
    it('treats ace low, pushes equal ranks across suits, locks boundary RTP without +EV clamp, and refuses impossible directions at ace and king', async () => {
        rolls('hilo', [6.5 / 13, 0.4, 0.5 / 13, 0.1, 0.5 / 13, 0.4, 12.5 / 13, 0.6, 11.5 / 13, 0.8])
        const game = mount(HiloGame)
        const guess = async profit => {
            const round = play(game, 10)
            await tick(620)
            await expect(round).resolves.toEqual({ profit })
        }
        // Rank 7 -> 7 across suits pushes back exact stake.
        click(button(game(), 'Lower'))
        await guess(0)
        expect(result(game())).toMatchObject({ kind: 'push', amount: 0 })
        expect(h.record.mock.calls[0][0].meta).toMatchObject({ current: { suit: 'S' }, next: { suit: 'H' } })
        // Rank 7 -> Ace wins Lower.
        await guess(9.13)
        expect(result(game())).toMatchObject({ kind: 'win', message: 'Hi-Lo hit A' })
        await expect(play(game, 10)).resolves.toMatchObject({ kind: 'not-admitted', code: 'no-winning-cards' })
        expect(h.debit).toHaveBeenCalledTimes(2)
        expect(h.record).toHaveBeenCalledTimes(2)
        // Ace -> Higher boundary: equal-rank Ace loses (eliminating the +EV clamp) and wins pay 1.04x.
        click(button(game(), 'Higher'))
        await guess(-10)
        expect(result(game())).toMatchObject({ kind: 'lose', amount: -10 })
        await guess(0.4)
        expect(result(game())).toMatchObject({ kind: 'win', message: 'Hi-Lo hit K' })
        await expect(play(game, 10)).resolves.toMatchObject({ kind: 'not-admitted', code: 'no-winning-cards' })
        expect(h.debit).toHaveBeenCalledTimes(4)
        expect(h.record).toHaveBeenCalledTimes(4)
        click(button(game(), 'Lower'))
        await guess(0.4)
        expect(result(game())).toMatchObject({ kind: 'win', message: 'Hi-Lo hit Q' })
        expect(h.debit.mock.calls).toEqual(Array.from({ length: 5 }, () => [10, 'Hi-Lo']))
        expect(h.credit.mock.calls).toEqual([10, 19.13, 10.4, 10.4].map(amount => [amount, 'Hi-Lo return']))
        expect(h.record.mock.calls.map(([row]) => [row.label, row.profit, row.betAmount, row.meta.current.rank, row.meta.next.rank])).toEqual([
            ['Push', 0, 10, 7, 7], ['Win → A', 9.13, 10, 7, 1], ['Miss → A', -10, 10, 1, 1], ['Win → K', 0.4, 10, 1, 13], ['Win → Q', 0.4, 10, 13, 12],
        ])
    })
})
