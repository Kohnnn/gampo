import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ state: [], refs: [], stateCursor: 0, refCursor: 0, effects: [], store: null, wallet: null, engine: null, roll: vi.fn(), toast: vi.fn(), sound: vi.fn(), finish: vi.fn() }))
vi.mock('react', async () => ({
    ...await vi.importActual('react'),
    useState(initial) {
        const state = fixture.state
        const index = fixture.stateCursor++
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
        return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    useRef(initial) { const index = fixture.refCursor++; return fixture.refs[index] ||= { current: initial } },
    useEffect: effect => fixture.effects.push(effect),
    useMemo: callback => callback(),
    useCallback: callback => callback,
    useContext: () => fixture.wallet,
}))
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play: fixture.sound }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play: fixture.sound }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm: () => {} }))
vi.mock('../../../hooks/useScrollActionIntoView', () => ({ useScrollActionIntoView: () => {} }))
vi.mock('../../../hooks/useGlobalPnl', () => ({ recordPnl() {} }))
vi.mock('../../../hooks/useProgress', () => ({ recordRound() {} }))
vi.mock('../../../hooks/useMissions', () => ({ recordMissionRound() {} }))
vi.mock('../../../hooks/useXp', () => ({ recordXpRound() {} }))
vi.mock('../../../hooks/useSessionGuard', () => ({ recordGuardRound() {} }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../../../utils/fairRng', () => ({ nextRoll: fixture.roll }))
vi.mock('../primitives', async () => {
    const { default: useGameSession } = await import('../primitives/useGameSession')
    const { default: StatsOverlay } = await import('../primitives/StatsOverlay')
    const Empty = () => null
    return {
        GameShell: Empty, BetPanel: Empty, CoreStageFrame: Empty, BigWinOverlay: Empty, HistoryDrawer: Empty,
        RecentResultsStrip: Empty, StatsOverlay, MultiplierBadge: Empty, ResultToast: Empty, ActionLockOverlay: Empty, SimBetStrip: Empty,
        getBigWinThreshold: () => 15,
        useGameSession,
        makeInitialSimBetRows: () => [], makeSimBetRow: () => ({}), prependSimBetRow: () => [],
        ROUND_EVENTS: {}, useRoundMachine: () => ({ start: () => {}, finish: fixture.finish }),
    }
})
vi.mock('./engine/PlinkoEngine.js', () => ({
    default: class {
        constructor(_canvas, options) { this.options = options; this.nextId = 0; fixture.engine = this }
        start() {}
        stop() {}
        updateRowCount() {}
        updateRiskLevel() {}
        updateBallStyle() {}
        updateBetAmount() {}
        dropBall() { return { id: `ball-${++this.nextId}` } }
    },
}))

import { CREDIT_STORAGE_KEY, HISTORY_STORAGE_KEY, CreditProvider } from '../../../context/CreditContext'
import PlinkoGame from './PlinkoGame'
import EducationPanel from '../../EducationPanel'
import OddsPopup from '../primitives/OddsPopup'
import StatsOverlay from '../primitives/StatsOverlay'

function render() {
    fixture.stateCursor = 0
    fixture.refCursor = 0
    fixture.effects = []
    // The real provider and game history read receipts from in-memory storage.
    // A second visit gets fresh hooks, not the prior provider's state.
    const { value } = CreditProvider({ children: null }).props
    fixture.wallet = { ...value, showToast: fixture.toast }
    return PlinkoGame()
}
function find(node, predicate) {
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    for (const child of [node.props?.panel, node.props?.secondary, node.props?.aside, ...[node.props?.children].flat(Infinity)]) {
        const match = find(child, predicate)
        if (match) return match
    }
    return null
}
async function mount() {
    fixture.state = []
    fixture.refs = []
    const tree = render()
    find(tree, node => node.type === 'canvas').ref.current = {}
    const cleanups = fixture.effects.map(effect => effect()).filter(Boolean)
    await vi.dynamicImportSettled()
    return { tree: render(), unmount: () => cleanups.forEach(cleanup => cleanup()) }
}

const pressQuick = (tree, count) => find(tree, node => node.type === 'button' && node.props.children === `+${count}`).props.onClick()
const quickStatus = () => find(render(), node => node.props?.role === 'status')?.props.children
const land = (id, binIndex, multiplier) => fixture.engine.options.onBallEnterBin({
    ballId: `ball-${id}`, binIndex, payout: { multiplier },
})
const history = () => JSON.parse(fixture.store.get('gampo_history_plinko') ?? '[]')
const walletMoves = () => JSON.parse(fixture.store.get(HISTORY_STORAGE_KEY) ?? '[]')
    .reverse().map(({ type, amount }) => [type, amount])

beforeEach(() => {
    vi.useFakeTimers()
    const events = new EventTarget()
    vi.stubGlobal('window', {
        setTimeout, clearTimeout,
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
    })
    fixture.store = new Map()
    vi.stubGlobal('localStorage', {
        getItem: key => fixture.store.get(key) ?? null,
        setItem: (key, value) => fixture.store.set(key, String(value)),
    })
    vi.clearAllMocks()
    fixture.engine = null
    fixture.roll.mockReturnValue({ roll: 0.1 })
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Plinko current stake and accepted outcomes', () => {
    it('describes the weighted return against the current total scaled ball cost', async () => {
        const mounted = await mount()
        find(mounted.tree, node => typeof node.props?.onStakeChange === 'function').props.onStakeChange(7.5)
        find(mounted.tree, node => node.type === 'button' && node.props?.title?.startsWith('Sapphire')).props.onClick()
        const tree = render()
        const props = find(tree, node => node.type === EducationPanel).props
        expect(props.betAmount).toBeCloseTo(150, 10)
        // QA007: 12-row medium target-bin weights over the Sapphire credits
        // give GC 148.48388671875 gross, GC -1.51611328125 net at this cost.
        expect(props.effectiveRtp).toBeCloseTo(0.989892578125, 10)
        expect(props.rtpLabel).toBe('Galton model RTP')
        expect(props.winProbability).toBeGreaterThan(0)
        expect(props.winProbability).toBeLessThan(1)
        // Passing the distribution through suppresses the binary win/lose ruin
        // model, which cannot describe Plinko's partial returns.
        expect(props.expectedGrossMultiplier).toBe(props.effectiveRtp)
        expect(props.payoutMultiplier).toBeUndefined()
        expect(props.rtpNote).toContain('cost GC 150.00; modeled gross GC 148.48 and net GC -1.52')
        expect(props.rtpNote).toContain('physical landing, which may differ from the target')
        const gross = find(tree, node => node.props?.className === 'bp-bal-line'
            && node.props.children[0]?.props.children === 'Model gross (selected bet)')
        expect(gross.props.children[1].props.children).toBe('GC 148.48')
        const popup = OddsPopup({ open: true, definition: tree.props.definition, odds: tree.props.odds })
        expect(find(popup, node => node.props?.label === 'RTP').props.value).toBe('Unavailable')
        expect(find(popup, node => node.props?.label === 'House edge').props.value).toBe('Unavailable')
        expect(find(popup, node => node.props?.['data-odds-selection']).props.children.at(-1).props.children).toContain('Galton target-bin model')
        const stats = StatsOverlay(find(tree, node => node.type === StatsOverlay).props)
        expect(find(stats, node => node.props?.label === 'Aggregate observed RTP')).not.toBeNull()
        expect(find(stats, node => node.props?.label === 'Selected nominal RTP').props.value).toBe('—')
        expect(find(stats, node => node.props?.['data-ev-verdict'])).toBeNull()
        expect(find(stats, node => node.props?.className === 'so-coach-note').props.children[1])
            .toContain('Physical RTP is unavailable. See Game Info for the Galton target-bin model.')
        mounted.unmount()
    })

    it.each([
        { requested: 5, opening: 2.1, ball: 'Basic', cost: 1, returns: [0.3, 0.6], profits: [-0.7, -0.4], closing: 1 },
        { requested: 10, opening: 40.1, ball: 'Sapphire', cost: 20, returns: [6, 12], profits: [-14, -8], closing: 18.1 },
        { requested: 25, opening: 4, ball: 'Bronze', cost: 2, returns: [0.6, 1.2], profits: [-1.4, -0.8], closing: 1.8 },
    ])('accepts only funded balls in +$requested $ball quick drop (QA001)', async ({ requested, opening, ball, cost, returns, profits, closing }) => {
        fixture.store.set(CREDIT_STORAGE_KEY, String(opening))
        const mounted = await mount()
        find(mounted.tree, node => node.type === 'button' && node.props?.title?.startsWith(`${ball} ·`)).props.onClick()

        pressQuick(render(), requested)
        expect(quickStatus()).toBe(`Latest quick drop: 1 of ${requested} accepted · 0 not accepted · ${requested - 1} queued`)
        vi.advanceTimersByTime(499)
        expect(walletMoves()).toEqual([['bet', -cost]])
        vi.advanceTimersByTime(1)
        expect(walletMoves()).toEqual([['bet', -cost], ['bet', -cost]])
        vi.advanceTimersByTime((requested - 2) * 500)

        expect(quickStatus()).toBe(`Latest quick drop: 2 of ${requested} accepted · ${requested - 2} not accepted · 0 queued`)
        expect(walletMoves()).toEqual([['bet', -cost], ['bet', -cost]])
        expect(fixture.roll).toHaveBeenCalledTimes(24)
        expect(history()).toEqual([])

        land(1, 6, 0.3)
        land(2, 5, 0.6)
        expect(walletMoves()).toEqual([['bet', -cost], ['bet', -cost], ['win', returns[0]], ['win', returns[1]]])
        expect(history().map(({ betAmount, profit, meta }) => [betAmount, profit, meta.binIndex])).toEqual([
            [cost, profits[1], 5], [cost, profits[0], 6],
        ])
        expect(render().props.balance).toBe(closing)
        mounted.unmount()
    })

    it('still tries a later requested slot when a landed ball restores affordability (QA001)', async () => {
        fixture.store.set(CREDIT_STORAGE_KEY, '1')
        const mounted = await mount()
        pressQuick(mounted.tree, 5)
        vi.advanceTimersByTime(500)
        expect(quickStatus()).toBe('Latest quick drop: 1 of 5 accepted · 1 not accepted · 3 queued')

        land(1, 4, 1.1)
        vi.advanceTimersByTime(1500)
        expect(walletMoves()).toEqual([['bet', -1], ['win', 1.1], ['bet', -1]])
        expect(quickStatus()).toBe('Latest quick drop: 2 of 5 accepted · 3 not accepted · 0 queued')
        land(2, 6, 0.3)
        expect(render().props.balance).toBe(0.4)
        expect(history().map(entry => entry.profit)).toEqual([-0.7, 0.1])
        mounted.unmount()
    })

    it('keeps the settled multiplier and hit bin in the primary board after a drop', async () => {
        const mounted = await mount()
        const round = find(mounted.tree, node => typeof node.props?.onPlay === 'function').props.onPlay({ betAmount: 5, mode: 'manual' })
        fixture.engine.options.onBallEnterBin({ ballId: 'ball-1', binIndex: 0, payout: { multiplier: 33 } })
        await expect(round).resolves.toEqual({ profit: 160 })

        const primary = find(render(), node => node.props?.className === 'plinko-stage')
        expect(find(primary, node => node.props?.label === 'Last').props.value).toBe(33)
        expect(find(primary, node => typeof node.props?.className === 'string' && node.props.className.split(' ').includes('plinko-bin-chip') && node.props.className.split(' ').includes('hit')).props.children).toEqual([33, '×'])
        expect(find(primary, node => node.props?.title === 'Sim drops')).toBeNull()
        expect(history()).toHaveLength(1)
        const receipts = [...fixture.store]
        mounted.unmount()
        expect([...fixture.store]).toEqual(receipts)
    })

    it('settles only accepted drops on same-document unmount and never replays on remount (QA033)', async () => {
        const mounted = await mount()
        const play = find(mounted.tree, node => typeof node.props?.onPlay === 'function').props.onPlay
        const first = play({ betAmount: 5, mode: 'manual' })
        pressQuick(mounted.tree, 5)
        const priorEngine = fixture.engine
        expect(walletMoves()).toEqual([['bet', -5], ['bet', -1]])
        expect(history()).toEqual([])
        fixture.sound.mockClear()
        mounted.unmount()
        await expect(first).resolves.toEqual({ profit: 160 })
        expect(walletMoves()).toEqual([['bet', -5], ['bet', -1], ['win', 165], ['win', 33]])
        expect(history().map(({ betAmount, profit }) => [betAmount, profit])).toEqual([[1, 32], [5, 160]])
        const receipts = [...fixture.store]

        const returned = await mount()
        priorEngine.options.onBallEnterBin({ ballId: 'ball-1', binIndex: 6, payout: { multiplier: 0.3 } })
        vi.advanceTimersByTime(2500)
        const board = find(returned.tree, node => node.props?.className === 'plinko-stage')
        expect(find(board, node => node.props?.label === 'Last').props.value).toBe(33)
        const inFlight = find(board, node => node.type === 'span' && node.props.children?.[0]?.props?.children === 'In flight')
        expect(inFlight.props.children[1].props.children).toBe(0)
        expect(returned.tree.props.balance).toBe(1192)
        expect(fixture.roll).toHaveBeenCalledTimes(24)
        expect([...fixture.store]).toEqual(receipts)
        expect(fixture.sound).not.toHaveBeenCalled()
        expect(fixture.toast).not.toHaveBeenCalled()
        expect(fixture.finish).not.toHaveBeenCalled()
        returned.unmount()
    })
})
