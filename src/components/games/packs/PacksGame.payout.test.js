import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatCredits } from '../../../utils/simulationMath'

const h = vi.hoisted(() => ({
    states: [], cursor: 0, scope: 'game', effects: [], timers: [], rolls: [], buttons: [], panel: null, result: null,
    balance: 1000, debit: vi.fn(), credit: vi.fn(), record: vi.fn(), toast: vi.fn(), finish: vi.fn(),
}))
vi.mock('react', async original => ({
    ...await original(),
    useState(initial) {
        const state = h.states[h.scope] ??= []
        const index = h.cursor++
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
        return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    useRef: initial => ({ current: initial }),
    useCallback: callback => callback,
    useId: () => 'packs-ticket',
    useEffect: (effect, deps) => { h.effects.push({ effect, deps }) },
}))
vi.mock('../../../context/CreditContext', () => ({ useCredits: () => ({ balance: h.balance, placeBet: h.debit, addWinnings: h.credit, showToast: h.toast }) }))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play: () => {} }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play: () => {} }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm: () => {} }))
vi.mock('../../../utils/fairRng', () => ({ nextRoll: () => ({ roll: h.rolls.shift() ?? 0 }) }))
vi.mock('../../../utils/scheduling', () => ({ useCancellableTimeouts: () => ({ schedule: callback => h.timers.push(callback) }) }))
vi.mock('../../games/resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../../EducationPanel', () => ({ default: () => null }))
vi.mock('../primitives', async () => {
    const { default: ActionLockOverlay } = await import('../primitives/ActionLockOverlay')
    const Empty = () => null
    function captureButtons(node) {
        React.Children.forEach(node, child => {
            if (!React.isValidElement(child)) return
            if (child.type === 'button') h.buttons.push(child.props)
            captureButtons(child.props.children)
        })
    }
    return {
        ROUND_EVENTS: { ROUND_START: 'start', INPUT_LOCK: 'lock', BET_ACCEPTED: 'bet' },
        useRoundMachine: () => ({ start: () => {}, finish: h.finish }),
        getBigWinThreshold: () => 12,
        useGameSession: () => ({ history: [], stats: { lastResults: [] }, record: h.record }),
        GameShell: ({ panel, children }) => React.createElement(React.Fragment, null, panel, children),
        BetPanel: props => { h.panel = props; return props.children },
        CoreStageFrame: ({ children }) => { captureButtons(children); return children },
        ResultToast: ({ result }) => { h.result = result; return null },
        BigWinOverlay: Empty, HistoryDrawer: Empty, RecentResultsStrip: Empty, StatsOverlay: Empty,
        MultiplierBadge: Empty, ActionLockOverlay,
    }
})

import PacksGame, { TIERS, tierMetrics } from './PacksGame'
import BetPanel from '../primitives/BetPanel'
import ResultToast from '../primitives/ResultToast'

function render() {
    h.scope = 'game'
    h.cursor = 0
    h.buttons = []
    return renderToStaticMarkup(React.createElement(PacksGame))
}

function find(node, predicate) {
    if (!React.isValidElement(node)) return null
    if (predicate(node)) return node
    for (const child of [node.props.children].flat(Infinity)) {
        const result = find(child, predicate)
        if (result) return result
    }
    return null
}

function panelTree() {
    h.scope = 'panel'
    h.cursor = 0
    h.effects = []
    return renderToStaticMarkup(React.createElement(BetPanelProbe))
}
function BetPanelProbe() {
    const tree = BetPanel(h.panel)
    h.controls = {
        amount: find(tree, node => node.props.id === 'packs-ticket-bet-amount').props,
        open: find(tree, node => node.props.className?.split(' ').includes('bp-play')).props,
    }
    return tree
}
function editBaseBet(amount) {
    panelTree()
    h.controls.amount.onChange({ target: { value: String(amount) } })
    const panel = panelTree()
    h.effects.find(({ deps }) => deps?.includes(h.panel.onStakeChange)).effect()
    render()
    return panel
}

function resultMarkup() {
    h.scope = 'toast'
    h.states.toast = []
    h.cursor = 0
    h.effects = []
    const toast = React.createElement(ResultToast, { result: h.result })
    renderToStaticMarkup(toast)
    const cleanup = h.effects.find(({ deps }) => deps?.includes(h.result)).effect()
    h.cursor = 0
    const html = renderToStaticMarkup(toast)
    cleanup()
    return html
}
function selectTier(index) {
    h.buttons[index].onClick()
    render()
}
async function play(amount, rolls = [0, 0, 0]) {
    h.rolls = [...rolls]
    const pending = h.panel.onPlay({ betAmount: amount })
    render()
    h.timers.splice(0).forEach(callback => callback())
    const result = await pending
    render()
    return result
}

beforeEach(() => {
    h.states = {}
    h.effects = []
    h.timers = []
    h.rolls = []
    h.balance = 1000
    vi.clearAllMocks()
    h.debit.mockImplementation(amount => amount <= h.balance)
})

describe('Packs live quote and production settlement', () => {
    it('updates the quote before play, then debits the quoted amount through stake and tier changes', async () => {
        render()
        expect(h.panel.actionLabel).toContain(formatCredits(5))
        h.panel.onStakeChange(7.127)
        render()
        for (const [tier, cost] of [[0, 7.13], [1, 21.38], [2, 57.02]]) {
            selectTier(tier)
            expect(h.panel.actionLabel).toContain(formatCredits(cost))
            expect(h.panel.ticketStake({ betAmount: 7.127 })).toBe(cost)
            await play(7.127)
            expect(h.debit).toHaveBeenLastCalledWith(cost, 'Packs')
            expect(h.record.mock.lastCall[0].betAmount).toBe(cost)
        }
        h.panel.onStakeChange(0.01)
        render()
        selectTier(0)
        expect(h.panel.actionLabel).toContain(formatCredits(1))
        expect(h.panel.ticketStake({ betAmount: 0.01 })).toBe(1)
        await play(0.01)
        expect(h.debit).toHaveBeenLastCalledWith(1, 'Packs')
    })

    it('keeps the accepted Rare quote while a different base bet sets up the next pack (QA031)', async () => {
        render()
        selectTier(1)
        expect(editBaseBet(7.127)).toContain('<span>Ticket stake</span><strong>GC 21.38</strong>')
        expect(panelTree()).toContain('Open Rare (GC 21.38)')
        h.rolls = [0.7, 0.7, 0.7]
        expect(h.controls.open.disabled).toBe(false)
        const pending = h.controls.open.onClick()
        expect(render()).toContain('Opening Rare · Accepted stake GC 21.38')
        expect(h.buttons.every(button => button.disabled)).toBe(true)
        expect(editBaseBet(25)).toContain('<span>Ticket stake</span><strong>GC 75.00</strong>')
        expect(render()).toContain('Opening Rare · Accepted stake GC 21.38')
        expect(h.controls.open.disabled).toBe(true)
        h.timers.shift()()
        expect(render()).toContain('Opening Rare · Accepted stake GC 21.38')
        expect(h.credit).not.toHaveBeenCalled()
        h.timers.splice(0).forEach(callback => callback())
        await pending
        expect(render()).not.toContain('Opening Rare')
        expect(panelTree()).toContain('Open Rare (GC 75.00)')
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(21.38, 'Packs')
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(21.38, 'Packs return')
        expect(h.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ betAmount: 21.38, profit: 0, meta: expect.objectContaining({ tier: 'rare' }) }))
        expect(h.toast.mock.lastCall[2]).toContain('Stake GC 21.38')
    })

    it('reports the three-card mean (1.03), not the best card, with gross and net (QA032)', async () => {
        render()
        // Common: Bronze 0.5, Silver 1, Gold 1.6 => mean 1.033333…
        const result = await play(5, [0.4, 0.6, 0.85])
        const multiplier = (0.5 + 1 + 1.6) / 3
        expect(result).toEqual({ profit: 0.17 })
        expect(h.credit).toHaveBeenCalledExactlyOnceWith(5.17, 'Packs return')
        expect(h.record.mock.lastCall[0]).toMatchObject({ betAmount: 5, profit: 0.17, multiplier })
        expect(h.finish).toHaveBeenCalledWith(expect.objectContaining({ multiplier, profit: 0.17 }))
        const toast = resultMarkup()
        expect(toast).toContain('<strong class="rt-mult">1.03x</strong>')
        expect(toast).toContain('3-card mean · Best card ×1.60')
        expect(toast).toContain('Gross GC 5.17 · Net +GC 0.17 · Stake GC 5.00')
        expect(h.toast).toHaveBeenLastCalledWith('win', 'Packs Common · 3-card mean ×1.03', expect.stringContaining('Best card ×1.60'))
    })

    it('keeps a high card separate from a losing aggregate, and books a zero return', async () => {
        render()
        await play(5, [0, 0, 0.85])
        expect(h.result).toMatchObject({ multiplier: 1.6 / 3, kind: 'lose', amount: -2.33 })
        expect(h.credit).toHaveBeenLastCalledWith(2.67, 'Packs return')
        expect(h.result.message).toContain('Best card ×1.60')
        h.credit.mockClear()
        await play(7)
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.record.mock.lastCall[0]).toMatchObject({ betAmount: 7, profit: -7, multiplier: 0 })
        expect(h.result.message).toContain(`Gross ${formatCredits(0)} · Net ${formatCredits(-7)}`)
    })

    it('exposes the tier-adjusted funding quote and refuses an unfunded play without credit or history', async () => {
        h.balance = 10
        render()
        selectTier(2)
        expect(h.panel.ticketStake({ betAmount: 5 })).toBe(40)
        expect(h.panel.ticketStake({ betAmount: 5 })).toBeGreaterThan(h.panel.balance)
        await expect(h.panel.onPlay({ betAmount: 5 })).resolves.toMatchObject({ kind: 'rejected', code: 'insufficient-funds', profit: 0 })
        expect(h.debit).toHaveBeenCalledExactlyOnceWith(40, 'Packs')
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.record).not.toHaveBeenCalled()
        expect(h.timers).toHaveLength(0)
    })

    it.each([NaN, Infinity, -Infinity, -5, 0])('rejects invalid amount %s before debit or settlement', async amount => {
        render()
        await expect(h.panel.onPlay({ betAmount: amount })).resolves.toMatchObject({ kind: 'not-admitted', code: 'invalid-input', profit: 0 })
        expect(h.debit).not.toHaveBeenCalled()
        expect(h.credit).not.toHaveBeenCalled()
        expect(h.record).not.toHaveBeenCalled()
        expect(h.timers).toHaveLength(0)
        expect(h.toast).toHaveBeenCalledWith('error', 'Invalid bet amount', expect.any(String))
    })

    it('normalizes Common, Rare, and Mythic prize pools to exact 92% RTP against tier stake', () => {
        for (const [key, tier] of Object.entries(TIERS)) {
            const metrics = tierMetrics(tier.pool)
            expect(metrics.expectedMult, `${key} tier RTP`).toBeCloseTo(0.92, 6)
        }
    })
})
