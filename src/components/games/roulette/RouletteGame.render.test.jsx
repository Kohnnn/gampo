import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import RouletteGame from './RouletteGame'

const fixture = vi.hoisted(() => ({ driving: false, states: [], refs: [], stateCursor: 0, refCursor: 0, debit: vi.fn(), credit: vi.fn(), record: vi.fn() }))
vi.mock('react', async importOriginal => {
    const actual = await importOriginal()
    return {
        ...actual,
        useState(initial) {
            if (!fixture.driving) return actual.useState(initial)
            const index = fixture.stateCursor++
            if (!(index in fixture.states)) fixture.states[index] = typeof initial === 'function' ? initial() : initial
            return [fixture.states[index], value => { fixture.states[index] = typeof value === 'function' ? value(fixture.states[index]) : value }]
        },
        useRef(initial) {
            if (!fixture.driving) return actual.useRef(initial)
            return fixture.refs[fixture.refCursor++] ||= { current: initial }
        },
        useEffect: (...args) => { if (!fixture.driving) actual.useEffect(...args) },
        useMemo: (callback, deps) => fixture.driving ? callback() : actual.useMemo(callback, deps),
        useCallback: (callback, deps) => fixture.driving ? callback : actual.useCallback(callback, deps),
    }
})
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({ balance: 100, placeBet: fixture.debit, addWinnings: fixture.credit, showToast: () => {} }) }))
vi.mock('../../../utils/fairRng', () => ({ nextRoll: () => ({ roll: 36.5 / 37 }) }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play: vi.fn() }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play: vi.fn() }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm: vi.fn() }))
vi.mock('../../EducationPanel', () => ({ default: () => null }))
vi.mock('../primitives', async importOriginal => {
    const actual = await importOriginal()
    return {
        ...actual,
        GameShell: ({ panel, children }) => <>{panel}{children}</>,
        BigWinOverlay: () => null,
        useGameSession: () => ({ history: [], stats: { lastResults: [] }, record: fixture.record, clear: () => {} }),
    }
})

// Drive the game's rendered controls; render the real BetPanel for the dock quote.
function game() {
    fixture.driving = true
    fixture.stateCursor = 0
    fixture.refCursor = 0
    try { return RouletteGame() } finally { fixture.driving = false }
}

function button(node, label) {
    if (!node || typeof node !== 'object') return null
    if (node.type === 'button') {
        const name = node.props['aria-label'] ?? node.props.children
        if (name === label || (typeof name === 'string' && name.startsWith(`${label} · `))) return node
    }
    for (const child of [node.props?.panel, ...[node.props?.children].flat(Infinity)]) {
        const match = button(child, label)
        if (match) return match
    }
    return null
}

function expectDockQuote(tree, amount) {
    expect(renderToStaticMarkup(tree.props.panel)).toContain(`<span>Ticket stake</span><strong>GC ${amount}</strong>`)
}

describe('roulette native betting targets', () => {
    it('renders every number as a named keyboard-operable button', () => {
        const html = renderToStaticMarkup(<RouletteGame />)
        for (let number = 0; number <= 36; number += 1) {
            expect(html).toMatch(new RegExp(`<button[^>]*aria-label="Number ${number}"[^>]*aria-pressed="false"[^>]*>${number}</button>`))
        }
    })

    it('renders columns and outside bets as named keyboard-operable buttons', () => {
        const html = renderToStaticMarkup(<RouletteGame />)
        for (const label of ['Column 1', 'Column 2', 'Column 3', '1st 12', '2nd 12', '3rd 12', '1-18', '19-36', 'Red', 'Black', 'Odd', 'Even']) {
            expect(html).toMatch(new RegExp(`<button[^>]*aria-label="${label}"[^>]*aria-pressed="false"`))
        }
    })

    // QA020: the mobile dock quotes the live ticket total and the desktop rail
    // names the active chip, so the total stays attributable when the dock is
    // collapsed. Both read the same `bets` array, so add/remove/clear move both.
    it('quotes the ticket total and names the active chip denomination', () => {
        const html = renderToStaticMarkup(<RouletteGame />)
        expect(html).toContain('Ticket stake')
        expect(html).toContain('No active chips')
        expect(html).toContain('rou-chip active')
        expect(html).toContain('Chip Value')
    })

    it('keeps the charged ticket unchanged through countdown and restores it with Repeat', async () => {
        vi.clearAllMocks()
        vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
        onTestFinished(() => {
            vi.clearAllTimers()
            vi.useRealTimers()
            vi.unstubAllGlobals()
        })
        vi.stubGlobal('window', {
            setTimeout, clearTimeout,
            requestAnimationFrame: callback => setTimeout(callback, 16),
            cancelAnimationFrame: clearTimeout,
            matchMedia: () => ({ matches: true }),
        })
        fixture.states = []
        fixture.refs = []
        fixture.debit.mockReturnValue(true)

        button(game(), 1).props.onClick()
        function placeTicket() {
            button(game(), 'Number 36').props.onClick()
            button(game(), '19-36').props.onClick()
        }
        placeTicket()
        expectDockQuote(game(), '2.00')
        button(game(), 'Undo').props.onClick()
        expectDockQuote(game(), '1.00')
        button(game(), 'Clear').props.onClick()
        expectDockQuote(game(), '0.00')

        placeTicket()
        const round = game().props.panel.props.onPlay({ mode: 'manual' })
        expect(fixture.debit).toHaveBeenCalledExactlyOnceWith(2, 'Roulette')
        function expectLockedTicket() {
            const locked = game()
            for (const label of ['Undo', 'Clear', 'Repeat']) {
                expect(button(locked, label).props.disabled, label).toBe(true)
            }
            expectDockQuote(locked, '2.00')
            expect(fixture.record).not.toHaveBeenCalled()
        }
        const denomination = button(game(), 25)
        expect(denomination.props.disabled).not.toBe(true)
        denomination.props.onClick()
        expect(button(game(), 25).props.className).toContain('active')
        expectLockedTicket()

        await vi.advanceTimersByTimeAsync(6000)
        expectLockedTicket()
        await vi.advanceTimersByTimeAsync(200)
        await expect(round).resolves.toEqual({ profit: 36 })
        expect(fixture.credit).toHaveBeenCalledExactlyOnceWith(38, 'Roulette return')
        expect(fixture.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            label: '36 red', betAmount: 2, profit: 36, meta: expect.objectContaining({ legs: 2 }),
        }))
        const settled = game()
        expect(button(settled, 'Number 36').props['aria-pressed']).toBe(false)
        expect(button(settled, '19-36').props['aria-pressed']).toBe(false)
        const repeat = button(settled, 'Repeat')
        expect(repeat.props.disabled).toBe(false)
        repeat.props.onClick()
        const restored = game()
        expect(button(restored, 'Number 36').props['aria-pressed']).toBe(true)
        expect(button(restored, '19-36').props['aria-pressed']).toBe(true)
        expectDockQuote(restored, '2.00')
        expect(fixture.debit).toHaveBeenCalledTimes(1)
    })
})
