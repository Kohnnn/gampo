import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CREDIT_STORAGE_KEY, HISTORY_STORAGE_KEY } from '../../../context/CreditContext'
import { MAX_SAFE_BLACKJACK_WAGER } from './blackjackRules'
import { reconstructShoeDetached } from './blackjackRecovery'
import { scoreBlackjackHand } from '../../../utils/simulationMath'

const fixture = vi.hoisted(() => ({
    states: [],
    refs: [],
    cursor: 0,
    refCursor: 0,
    effects: [],
    scheduled: [],
    record: vi.fn(),
    toast: vi.fn(),
    sound: vi.fn(),
    balance: 1000,
    transactions: [],
}))

vi.mock('react', async () => ({
    ...await vi.importActual('react'),
    useState(initial) {
        const i = fixture.cursor++
        if (!(i in fixture.states)) fixture.states[i] = typeof initial === 'function' ? initial() : initial
        return [fixture.states[i], value => { fixture.states[i] = typeof value === 'function' ? value(fixture.states[i]) : value }]
    },
    useMemo: fn => fn(),
    useRef(initial) { return fixture.refs[fixture.refCursor++] ||= { current: initial } },
    useEffect: effect => fixture.effects.push(effect),
    useCallback: callback => callback,
}))

vi.mock('../../../context/CreditContext', async () => {
    const actual = await vi.importActual('../../../context/CreditContext')
    const runTx = (entries, commit) => {
        const rawHistory = localStorage.getItem(actual.HISTORY_STORAGE_KEY)
        const currentHistory = rawHistory ? JSON.parse(rawHistory) : fixture.transactions
        const rawBal = localStorage.getItem(actual.CREDIT_STORAGE_KEY)
        const currentBal = rawBal !== null ? Number(rawBal) : fixture.balance
        const prepared = actual.prepareCreditTransactions(currentBal, currentHistory, entries)
        return actual.commitPreparedCreditTransactions(prepared, commit, (nextBalance, nextTransactions) => {
            fixture.balance = nextBalance
            fixture.transactions = nextTransactions
            localStorage.setItem(actual.CREDIT_STORAGE_KEY, String(nextBalance))
            localStorage.setItem(actual.HISTORY_STORAGE_KEY, JSON.stringify(nextTransactions))
        })
    }
    return {
        ...actual,
        useCredits: () => ({
            balance: fixture.balance,
            placeBet: (amt) => {
                if (amt > fixture.balance) return false
                fixture.balance = Number((fixture.balance - amt).toFixed(2))
                localStorage.setItem(actual.CREDIT_STORAGE_KEY, String(fixture.balance))
                return true
            },
            placeBetTransactional: (amount, label, transactionId, commit) => runTx([{ type: 'bet', label, amount, transactionId }], commit),
            addWinnings: (amt) => {
                fixture.balance = Number((fixture.balance + amt).toFixed(2))
                localStorage.setItem(actual.CREDIT_STORAGE_KEY, String(fixture.balance))
            },
            addWinningsTransactional: (amount, label, transactionId, commit) => runTx([{ type: 'win', label, amount, transactionId }], commit),
            showToast: fixture.toast,
        }),
    }
})
vi.mock('../../../audio/AudioProvider', () => ({ useAudio: () => ({ play: fixture.sound }) }))
vi.mock('../../../audio/useSfx', () => ({ useSfx: () => ({ play: fixture.sound }) }))
vi.mock('../../../audio/useBgm', () => ({ useGameBgm: () => {} }))
vi.mock('../resources/useOriginalsPreloader', () => ({ useOriginalsPreloader: () => ({ ready: true }) }))
vi.mock('../../../hooks/useScrollActionIntoView', () => ({ useScrollActionIntoView: () => {} }))
vi.mock('../../../utils/scheduling', () => ({
    useCancellableTimeouts: () => ({ schedule: (fn) => fixture.scheduled.push(fn) }),
}))
vi.mock('../primitives', async () => {
    const { buildEvents, ROUND_EVENTS, useRoundMachine } = await import('../primitives/roundEvents')
    const Empty = () => null
    return {
        buildEvents, ROUND_EVENTS, useRoundMachine, getBigWinThreshold: () => 5,
        useGameSession: () => ({ record: fixture.record, history: [], stats: { lastResults: [] } }),
        GameShell: Empty, BetPanel: Empty, CoreStageFrame: Empty,
        BigWinOverlay: Empty, HistoryDrawer: Empty, RecentResultsStrip: Empty, StatsOverlay: Empty,
        MultiplierBadge: Empty, ResultToast: Empty, StageActionButton: Empty,
    }
})

import BlackjackGame, { BLACKJACK_ACTIVE_ROUND_KEY } from './BlackjackGame'

function resetMount() {
    fixture.states = []
    fixture.refs = []
    fixture.cursor = 0
    fixture.refCursor = 0
    fixture.effects = []
    fixture.scheduled = []
}

function renderTree() {
    fixture.cursor = 0
    fixture.refCursor = 0
    fixture.effects = []
    return BlackjackGame()
}

function find(node, predicate) {
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    const children = [node.props?.panel, node.props?.aside, ...[node.props?.children].flat(Infinity)]
    for (const child of children) {
        const hit = find(child, predicate)
        if (hit) return hit
    }
    return null
}

function buildValidPredecessorFixture({ wager = 5, roundId = 'bj-recover-1', clientSeed = 'v1813' } = {}) {
    const stream = { serverSeed: 'test-seed', clientSeed, nonce: 207 }
    const fullShoe = reconstructShoeDetached(4, stream, 0)
    const playerCards = [fullShoe[0], fullShoe[2]]
    const dealerCards = [fullShoe[1], fullShoe[3]]
    const remainingShoe = fullShoe.slice(4)
    const isNatural = scoreBlackjackHand(playerCards) === 21
    const balance = Number((1000 - wager).toFixed(2))
    const savedRound = {
        version: 1,
        roundId,
        decks: 4,
        hitsSoft17: false,
        shoe: remainingShoe,
        hands: [{
            id: 'hand-1',
            cards: playerCards,
            wager,
            status: 'active',
            doubled: false,
            surrendered: false,
            isSplitAces: false,
            fromSplit: false,
        }],
        activeHandIndex: 0,
        dealer: dealerCards,
        phase: isNatural ? 'resolving' : 'playing',
        activeBet: wager,
        originalBet: wager,
        insurance: 0,
        insuranceOffered: !isNatural && dealerCards[0].rank === 'A',
    }
    const history = [{
        id: `${roundId}:deal`,
        timestamp: '2026-12-20T00:00:00.000Z',
        type: 'bet',
        label: 'Blackjack',
        amount: -wager,
        balance,
    }]
    return { stream, savedRound, history, balance }
}

function seedFixture(data) {
    fixture.balance = data.balance
    fixture.transactions = data.history
    localStorage.setItem(CREDIT_STORAGE_KEY, String(data.balance))
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(data.history))
    localStorage.setItem('gampo_pf_state', JSON.stringify(data.stream))
    localStorage.setItem(BLACKJACK_ACTIVE_ROUND_KEY, JSON.stringify(data.savedRound))
}

describe('BlackjackGame durable reload recovery and quarantine (#28/#50/#51)', () => {
    let store

    beforeEach(() => {
        store = new Map()
        globalThis.localStorage = {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => { store.set(k, String(v)) },
            removeItem: (k) => { store.delete(k) },
        }
        globalThis.crypto ||= { randomUUID: () => 'uuid-test' }
        vi.stubGlobal('window', {
            setTimeout: () => 0,
            clearTimeout: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
        })
        fixture.balance = 1000
        fixture.transactions = []
        fixture.record.mockReset()
        fixture.toast.mockReset()
        fixture.sound.mockReset()
        localStorage.setItem(CREDIT_STORAGE_KEY, '1000')
        resetMount()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('restores a verified active hand across remounts and settles cleanly once across two mounted peers', () => {
        // Pick a deterministic seed whose player hand wins on Stand against the dealer.
        let winningSeed = null
        for (let i = 0; i < 500; i += 1) {
            const candidate = buildValidPredecessorFixture({ wager: 5, clientSeed: `win-seed-${i}` })
            const pScore = scoreBlackjackHand(candidate.savedRound.hands[0].cards)
            const dScore = scoreBlackjackHand(candidate.savedRound.dealer)
            if (candidate.savedRound.phase === 'playing' && pScore >= 18 && pScore <= 20 && dScore >= 17 && dScore < pScore) {
                winningSeed = candidate
                break
            }
        }
        expect(winningSeed).not.toBeNull()
        seedFixture(winningSeed)

        // Tab A mount after reload: active hand restored, phase === 'playing'.
        let treeA = renderTree()
        const panelA = find(treeA, n => n.props?.actionLabel === 'Deal Hand')
        expect(panelA.props.playPhase).toBe('in-round')
        expect(panelA.props.playLabel).toBe('Stand')
        expect(fixture.balance).toBe(995)

        // Tab B mounts concurrently against the same persisted active round.
        resetMount()
        const treeB = renderTree()
        const panelB = find(treeB, n => n.props?.actionLabel === 'Deal Hand')
        expect(panelB.props.playPhase).toBe('in-round')

        // Tab A stands and completes settlement -> 995 + 10 = 1005.
        panelA.props.onPlayPhaseAction()
        expect(fixture.scheduled.length).toBeGreaterThan(0)
        while (fixture.scheduled.length) fixture.scheduled.shift()()

        expect(fixture.balance).toBe(1005)
        expect(Number(localStorage.getItem(CREDIT_STORAGE_KEY))).toBe(1005)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
        expect(fixture.record).toHaveBeenCalledTimes(1)
        expect(fixture.record.mock.calls[0][0].id).toBe('bj-recover-1')

        // Tab B attempts to Stand after Tab A already settled: must NOT pay a second return.
        panelB.props.onPlayPhaseAction()
        while (fixture.scheduled.length) fixture.scheduled.shift()()

        expect(fixture.balance).toBe(1005)
        expect(Number(localStorage.getItem(CREDIT_STORAGE_KEY))).toBe(1005)
        const storedHistory = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY))
        expect(storedHistory.filter(row => row.type === 'win')).toHaveLength(1)
        expect(storedHistory[0]).toMatchObject({ id: 'bj-recover-1:settle', type: 'win', amount: 10, balance: 1005 })
        expect(fixture.record).toHaveBeenCalledTimes(1)

        // Remount after settlement stays idle and preserves 1005.
        resetMount()
        treeA = renderTree()
        const panelAfter = find(treeA, n => n.props?.actionLabel === 'Deal Hand')
        expect(panelAfter.props.playPhase).toBeNull()
        expect(fixture.balance).toBe(1005)
    })

    it('quarantines all 27 malformed predecessor profiles without admitting or mutating storage', () => {
        const modes = [
            'array-like-hands', 'balance', 'missing', 'duplicate', 'competing', 'shoe', 'counter', 'seed', 'amount', 'completed',
            'malformed-round', 'malformed-history', 'malformed-stream', 'null-hand', 'null-shoe-card', 'null-dealer-card',
            'null-player-card', 'object-hand', 'missing-doubled', 'null-surrendered', 'numeric-split', 'empty-origin',
            'missing-stake', 'null-debit', 'mismatched-wager', 'object-round-id', 'array-round-id',
        ]
        let baseFixture = null
        for (let i = 0; i < 200; i += 1) {
            const candidate = buildValidPredecessorFixture({ wager: 5, clientSeed: `quarantine-${i}` })
            if (candidate.savedRound.phase === 'playing') {
                baseFixture = candidate
                break
            }
        }
        expect(baseFixture).not.toBeNull()

        for (const mode of modes) {
            store.clear()
            resetMount()
            const cloned = JSON.parse(JSON.stringify(baseFixture))
            seedFixture(cloned)

            const r = JSON.parse(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY))
            const h = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY))
            const f = JSON.parse(localStorage.getItem('gampo_pf_state'))
            const hand = r.hands[0]

            switch (mode) {
                case 'array-like-hands': r.hands = { 0: hand, 1: hand, length: 1 }; break
                case 'balance': localStorage.setItem(CREDIT_STORAGE_KEY, '1005'); break
                case 'missing': h.length = 0; break
                case 'duplicate': h.push({ ...h[0] }); break
                case 'competing': h.unshift({ ...h[0], type: 'win', amount: 10, balance: 1005 }); break
                case 'shoe': r.shoe[0].rank = r.shoe[0].rank === 'A' ? '9' : 'A'; break
                case 'counter': f.nonce -= 1; break
                case 'seed': f.clientSeed = 'different'; break
                case 'amount': h[0].amount = -10; break
                case 'completed': r.phase = 'idle'; break
                case 'malformed-round': localStorage.setItem(BLACKJACK_ACTIVE_ROUND_KEY, '{'); break
                case 'malformed-history': localStorage.setItem(HISTORY_STORAGE_KEY, '['); break
                case 'malformed-stream': localStorage.setItem('gampo_pf_state', '['); break
                case 'null-hand': r.hands[0] = null; break
                case 'null-shoe-card': r.shoe[50] = null; break
                case 'null-dealer-card': r.dealer[0] = null; break
                case 'null-player-card': hand.cards[1] = null; break
                case 'object-hand': r.hands[0] = {}; break
                case 'missing-doubled': delete hand.doubled; break
                case 'null-surrendered': hand.surrendered = null; break
                case 'numeric-split': hand.isSplitAces = 0; break
                case 'empty-origin': hand.fromSplit = ''; break
                case 'missing-stake': delete hand.wager; break
                case 'null-debit': localStorage.setItem(HISTORY_STORAGE_KEY, '[null]'); break
                case 'mismatched-wager': hand.wager += 1; break
                case 'object-round-id': r.roundId = {}; break
                case 'array-round-id': r.roundId = ['bj-recover-1']; break
                default: throw new Error(`unexpected mode: ${mode}`)
            }
            if (!['malformed-round', 'malformed-history', 'malformed-stream', 'null-debit'].includes(mode)) {
                localStorage.setItem(BLACKJACK_ACTIVE_ROUND_KEY, JSON.stringify(r))
                localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(h))
                localStorage.setItem('gampo_pf_state', JSON.stringify(f))
            }

            const before = JSON.stringify([...store.entries()].sort())
            const tree = renderTree()
            const panel = find(tree, n => n.props?.actionLabel === 'Deal Hand')
            expect(panel.props.playPhase, `mode=${mode} must not admit`).toBeNull()
            expect(JSON.stringify([...store.entries()].sort()), `mode=${mode} must not mutate storage`).toBe(before)
        }
    })

    it('refuses deal and preserves credits when storage rejects active-round persistence', async () => {
        const tree = renderTree()
        const panel = find(tree, n => n.props?.actionLabel === 'Deal Hand')
        const realSetItem = globalThis.localStorage.setItem
        globalThis.localStorage.setItem = (k, v) => {
            if (k === BLACKJACK_ACTIVE_ROUND_KEY) throw new Error('QuotaExceededError')
            return realSetItem(k, v)
        }

        await panel.props.onPlay({ betAmount: 50 })

        expect(fixture.balance).toBe(1000)
        expect(Number(localStorage.getItem(CREDIT_STORAGE_KEY))).toBe(1000)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
    })

    it('rolls back credits and snapshot when history receipt write rejects under quota', async () => {
        const tree = renderTree()
        const panel = find(tree, n => n.props?.actionLabel === 'Deal Hand')
        const realSetItem = globalThis.localStorage.setItem
        globalThis.localStorage.setItem = (k, v) => {
            if (k === HISTORY_STORAGE_KEY) throw new Error('QuotaExceededError')
            return realSetItem(k, v)
        }

        await panel.props.onPlay({ betAmount: 50 })

        expect(fixture.balance).toBe(1000)
        expect(Number(localStorage.getItem(CREDIT_STORAGE_KEY))).toBe(1000)
        expect(localStorage.getItem(HISTORY_STORAGE_KEY)).toBeNull()
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
    })

    it('settles a reloaded natural-finish pending round at 2.5x without drawing dealer cards or allowing competing actions', () => {
        // Find a deterministic shoe whose opening deal is a player natural 21
        // against a dealer soft/hard <= 16 where the next card would help the dealer.
        let naturalFixture = null
        for (let i = 0; i < 4000; i += 1) {
            const candidate = buildValidPredecessorFixture({ wager: 5, roundId: 'bj-nat-reload-1', clientSeed: `nat-seed-${i}` })
            const pScore = scoreBlackjackHand(candidate.savedRound.hands[0].cards)
            const dScore = scoreBlackjackHand(candidate.savedRound.dealer)
            const topShoe = candidate.savedRound.shoe[0]
            if (
                candidate.savedRound.phase === 'resolving'
                && pScore === 21
                && dScore < 17
                && topShoe
                && scoreBlackjackHand([...candidate.savedRound.dealer, topShoe]) === 21
            ) {
                naturalFixture = candidate
                break
            }
        }
        expect(naturalFixture).not.toBeNull()
        seedFixture(naturalFixture)

        const tree = renderTree()
        const panel = find(tree, n => n.props?.actionLabel === 'Deal Hand')
        const hitBtn = find(tree, n => n.props?.children === 'Hit')
        const standBtn = find(tree, n => n.props?.children === 'Stand')
        const doubleBtn = find(tree, n => n.props?.children === 'Double')
        const splitBtn = find(tree, n => n.props?.children === 'Split')
        const surrenderBtn = find(tree, n => n.props?.children === 'Surrender')

        expect(panel.props.playButtonProps?.disabled).toBe(true)
        expect(hitBtn.props.disabled).toBe(true)
        expect(standBtn.props.disabled).toBe(true)
        expect(doubleBtn.props.disabled).toBe(true)
        expect(splitBtn.props.disabled).toBe(true)
        expect(surrenderBtn.props.disabled).toBe(true)

        // Attempt competing actions while natural is pending in resolving phase.
        hitBtn.props.onClick()
        standBtn.props.onClick()
        doubleBtn.props.onClick()
        splitBtn.props.onClick()
        surrenderBtn.props.onClick()
        expect(fixture.balance).toBe(995)

        // Run mount effects (schedules natural settlement) and flush scheduled callback.
        for (const eff of fixture.effects) eff()
        expect(fixture.scheduled.length).toBeGreaterThan(0)
        while (fixture.scheduled.length) fixture.scheduled.shift()()

        // Dealer must NOT have drawn the next shoe card; natural pays 2.5x (995 + 12.50 = 1007.50).
        expect(fixture.balance).toBe(1007.5)
        expect(Number(localStorage.getItem(CREDIT_STORAGE_KEY))).toBe(1007.5)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
        expect(fixture.record).toHaveBeenCalledTimes(1)
        expect(fixture.record.mock.calls[0][0].profit).toBe(7.5)
        expect(fixture.record.mock.calls[0][0].meta.dealerScore).toBe(scoreBlackjackHand(naturalFixture.savedRound.dealer))
    })

    it('blocks competing same-tick actions (Stand + Double, double Deal, double Insurance) synchronously', async () => {
        // 1) Same-tick Stand + Double on a valid active hand
        let activeSeed = null
        for (let i = 0; i < 500; i += 1) {
            const candidate = buildValidPredecessorFixture({ wager: 5, roundId: 'bj-race-1', clientSeed: `race-seed-${i}` })
            const pScore = scoreBlackjackHand(candidate.savedRound.hands[0].cards)
            const dScore = scoreBlackjackHand(candidate.savedRound.dealer)
            if (candidate.savedRound.phase === 'playing' && pScore >= 12 && pScore <= 19 && dScore >= 17) {
                activeSeed = candidate
                break
            }
        }
        expect(activeSeed).not.toBeNull()
        seedFixture(activeSeed)

        const tree = renderTree()
        const standBtn = find(tree, n => n.props?.children === 'Stand')
        const doubleBtn = find(tree, n => n.props?.children === 'Double')
        standBtn.props.onClick()
        doubleBtn.props.onClick() // Same tick before re-render: must be ignored synchronously!
        while (fixture.scheduled.length) fixture.scheduled.shift()()

        const historyAfterRace = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY))
        expect(historyAfterRace.filter(row => row.label === 'Blackjack double')).toHaveLength(0)
        expect(fixture.record).toHaveBeenCalledTimes(1)

        // 2) Same-tick double Deal from idle
        store.clear()
        fixture.balance = 1000
        fixture.transactions = []
        fixture.record.mockReset()
        localStorage.setItem(CREDIT_STORAGE_KEY, '1000')
        resetMount()

        const idleTree = renderTree()
        const panel = find(idleTree, n => n.props?.actionLabel === 'Deal Hand')
        await Promise.all([
            panel.props.onPlay({ betAmount: 10 }),
            panel.props.onPlay({ betAmount: 10 }),
        ])
        expect(fixture.balance).toBe(990)

        // 3) Same-tick double Insurance click on Ace up-card
        let aceSeed = null
        for (let i = 0; i < 500; i += 1) {
            const candidate = buildValidPredecessorFixture({ wager: 10, roundId: 'bj-ins-race-1', clientSeed: `ins-seed-${i}` })
            if (candidate.savedRound.phase === 'playing' && candidate.savedRound.insuranceOffered) {
                aceSeed = candidate
                break
            }
        }
        expect(aceSeed).not.toBeNull()
        store.clear()
        resetMount()
        seedFixture(aceSeed)

        const insTree = renderTree()
        const yesBtn = find(insTree, n => typeof n.props?.children === 'object' && Array.isArray(n.props.children) && n.props.children[0] === 'Yes (')
        expect(yesBtn).not.toBeNull()
        yesBtn.props.onClick()
        yesBtn.props.onClick() // Same tick before re-render: must debit insurance at most once!
        expect(fixture.balance).toBe(985)
        const insHistory = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY))
        expect(insHistory.filter(row => row.label === 'Blackjack insurance')).toHaveLength(1)
    })

    it('rejects finite arithmetic overflow wagers (1e307 and > MAX_SAFE_BLACKJACK_WAGER) before debit or RNG mutation', async () => {
        fixture.balance = 1e308
        localStorage.setItem(CREDIT_STORAGE_KEY, String(1e308))
        localStorage.setItem('gampo_pf_state', JSON.stringify({ serverSeed: 's', clientSeed: 'c', nonce: 10 }))

        const tree = renderTree()
        const panel = find(tree, n => n.props?.actionLabel === 'Deal Hand')

        await panel.props.onPlay({ betAmount: 1e307 })
        await panel.props.onPlay({ betAmount: MAX_SAFE_BLACKJACK_WAGER + 1 })

        expect(fixture.balance).toBe(1e308)
        expect(JSON.parse(localStorage.getItem('gampo_pf_state')).nonce).toBe(10)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
        expect(fixture.record).not.toHaveBeenCalled()
    })

    it('preserves accepted obligation without silent reshuffle or invented terminal when mandatory dealer draw hits empty shoe', () => {
        const stream = { serverSeed: 'exhaust-seed', clientSeed: 'exhaust-client', nonce: 207 }
        const fullShoe = reconstructShoeDetached(4, stream, 0)
        // Construct a valid persisted active hand with shoeStartNonce=0 and exhausted shoe=[].
        const savedRound = {
            version: 1,
            roundId: 'bj-exhaust-1',
            decks: 4,
            hitsSoft17: false,
            shoeStartNonce: 0,
            shoe: [],
            hands: [{
                id: 'hand-1',
                cards: [{ rank: '10', suit: 'S' }, { rank: '8', suit: 'H' }],
                wager: 5,
                status: 'active',
                doubled: false,
                surrendered: false,
                isSplitAces: false,
                fromSplit: false,
            }],
            activeHandIndex: 0,
            dealer: [{ rank: '6', suit: 'D' }, { rank: '5', suit: 'C' }],
            phase: 'playing',
            activeBet: 5,
            originalBet: 5,
            insurance: 0,
            insuranceOffered: false,
        }
        const history = [{
            id: 'bj-exhaust-1:deal',
            timestamp: '2026-12-25T00:00:00.000Z',
            type: 'bet',
            label: 'Blackjack',
            amount: -5,
            balance: 995,
        }]
        expect(fullShoe.length).toBe(208)
        seedFixture({ stream, savedRound, history, balance: 995 })

        let tree = renderTree()
        const standBtn = find(tree, n => n.props?.children === 'Stand')
        standBtn.props.onClick()
        while (fixture.scheduled.length) fixture.scheduled.shift()()

        // Zero extra RNG rolls, zero fabricated settlement/refund, active round preserved!
        expect(JSON.parse(localStorage.getItem('gampo_pf_state')).nonce).toBe(207)
        expect(fixture.balance).toBe(995)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).not.toBeNull()
        expect(fixture.record).not.toHaveBeenCalled()

        tree = renderTree()
        const alertBanner = find(tree, n => n.props?.role === 'alert')
        expect(alertBanner).not.toBeNull()
        const text = JSON.stringify(alertBanner.props.children)
        expect(text).toContain('MANDATORY_DRAW_EXHAUSTED')
        expect(text).toContain('bj-exhaust-1')
        expect(text).toContain('GC 5.00')
        expect(text).toContain('unknown')

        // Persisted blocked obligation survives page reload with visible Void & Refund action.
        const persistedBlocked = JSON.parse(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY))
        expect(persistedBlocked.phase).toBe('blocked')
        expect(persistedBlocked.blockedIncident.code).toBe('MANDATORY_DRAW_EXHAUSTED')

        resetMount()
        tree = renderTree()
        const panelBlocked = find(tree, n => n.props?.actionLabel === 'Deal Hand')
        expect(panelBlocked.props.playLabel).toBe('Blocked')
        expect(panelBlocked.props.playButtonProps?.disabled).toBe(true)
        const voidBtn = find(tree, n => n.props?.className === 'bj-void-refund-btn')
        expect(voidBtn).not.toBeNull()
        expect(voidBtn.props.disabled).toBe(false)

        // Explicit Void Round & Refund Accepted Stake refunds GC 5.00 once (995 -> 1000) without false push in session history.
        voidBtn.props.onClick()
        expect(fixture.balance).toBe(1000)
        expect(Number(localStorage.getItem(CREDIT_STORAGE_KEY))).toBe(1000)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
        expect(fixture.record).not.toHaveBeenCalled()

        // Duplicate click or peer-tab void is an idempotent no-op (no double refund).
        voidBtn.props.onClick()
        expect(fixture.balance).toBe(1000)
        const histAfterVoid = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY))
        expect(histAfterVoid.filter(row => row.id === 'bj-exhaust-1:void-refund')).toHaveLength(1)
    })

    it('rejects unfunded deals before ensureShoe so RNG nonce is never mutated', async () => {
        fixture.balance = 10
        localStorage.setItem(CREDIT_STORAGE_KEY, '10')
        localStorage.setItem('gampo_pf_state', JSON.stringify({ serverSeed: 's', clientSeed: 'c', nonce: 17 }))

        const tree = renderTree()
        const panel = find(tree, n => n.props?.actionLabel === 'Deal Hand')
        await panel.props.onPlay({ betAmount: 50 })

        expect(fixture.balance).toBe(10)
        expect(JSON.parse(localStorage.getItem('gampo_pf_state')).nonce).toBe(17)
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
    })

    it('enforces in-hand shoe action reserves (Hit/Double >= 16, Split >= 17) without debit/draw while permitting Stand at 15', () => {
        const stream = { serverSeed: 'reserve-seed', clientSeed: 'reserve-client', nonce: 207 }
        const fullShoe = reconstructShoeDetached(4, stream, 0)
        const tail15 = fullShoe.slice(-15)
        const savedRound = {
            version: 1,
            roundId: 'bj-reserve-15',
            decks: 4,
            hitsSoft17: false,
            shoeStartNonce: 0,
            shoe: tail15,
            hands: [{
                id: 'hand-1',
                cards: [{ rank: '8', suit: 'S' }, { rank: '8', suit: 'H' }],
                wager: 5,
                status: 'active',
                doubled: false,
                surrendered: false,
                isSplitAces: false,
                fromSplit: false,
            }],
            activeHandIndex: 0,
            dealer: [{ rank: '10', suit: 'D' }, { rank: '7', suit: 'C' }],
            phase: 'playing',
            activeBet: 5,
            originalBet: 5,
            insurance: 0,
            insuranceOffered: false,
        }
        const history = [{
            id: 'bj-reserve-15:deal',
            timestamp: '2026-12-26T00:00:00.000Z',
            type: 'bet',
            label: 'Blackjack',
            amount: -5,
            balance: 995,
        }]
        seedFixture({ stream, savedRound, history, balance: 995 })

        const tree = renderTree()
        const hitBtn = find(tree, n => n.props?.children === 'Hit')
        const doubleBtn = find(tree, n => n.props?.children === 'Double')
        const splitBtn = find(tree, n => n.props?.children === 'Split')
        const standBtn = find(tree, n => n.props?.children === 'Stand')

        // At 15 cards remaining: Hit (16), Double (16), and Split (17) are refused with zero debit/draw/RNG.
        hitBtn.props.onClick()
        doubleBtn.props.onClick()
        splitBtn.props.onClick()
        expect(fixture.balance).toBe(995)
        expect(JSON.parse(localStorage.getItem('gampo_pf_state')).nonce).toBe(207)
        expect(JSON.parse(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).shoe).toHaveLength(15)

        // Stand at 15 cards settles cleanly against dealer 17 without exhaustion.
        standBtn.props.onClick()
        while (fixture.scheduled.length) fixture.scheduled.shift()()
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).toBeNull()
        expect(fixture.record).toHaveBeenCalledTimes(1)
    })

    it('ignores duplicate natural-final settlement callbacks idempotently via stable obligation IDs', () => {
        let naturalFixture = null
        for (let i = 0; i < 4000; i += 1) {
            const candidate = buildValidPredecessorFixture({ wager: 10, roundId: 'bj-nat-dup-1', clientSeed: `nat-dup-${i}` })
            if (candidate.savedRound.phase === 'resolving' && scoreBlackjackHand(candidate.savedRound.hands[0].cards) === 21 && scoreBlackjackHand(candidate.savedRound.dealer) < 21) {
                naturalFixture = candidate
                break
            }
        }
        expect(naturalFixture).not.toBeNull()
        seedFixture(naturalFixture)

        renderTree()
        for (const eff of fixture.effects) eff()
        expect(fixture.scheduled).toHaveLength(1)
        const settleCallback = fixture.scheduled.shift()

        // Invoke the exact same scheduled callback twice to simulate duplicate timer/callback delivery.
        settleCallback()
        settleCallback()

        expect(fixture.balance).toBe(1015) // 990 + 25.00 once, never double-credited
        const hist = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY))
        expect(hist.filter(row => row.id === 'bj-nat-dup-1:settle')).toHaveLength(1)
        expect(fixture.record).toHaveBeenCalledTimes(1)
    })

    it('preserves blocked ARITHMETIC_RANGE obligation on post-acceptance credit-return overflow without inventing a terminal', () => {
        const stream = { serverSeed: 'ovf-seed', clientSeed: 'ovf-client', nonce: 207 }
        const fullShoe = reconstructShoeDetached(4, stream, 0)
        // Balance right at safe-cent ceiling so winning +GC 10.00 return would overflow Number.MAX_SAFE_INTEGER cents.
        const nearMaxBal = 90_071_992_547_409.9
        const savedRound = {
            version: 1,
            roundId: 'bj-ovf-post-1',
            decks: 4,
            hitsSoft17: false,
            shoeStartNonce: 0,
            shoe: fullShoe.slice(4),
            hands: [{
                id: 'hand-1',
                cards: [{ rank: '10', suit: 'S' }, { rank: '10', suit: 'H' }],
                wager: 5,
                status: 'active',
                doubled: false,
                surrendered: false,
                isSplitAces: false,
                fromSplit: false,
            }],
            activeHandIndex: 0,
            dealer: [{ rank: '10', suit: 'D' }, { rank: '8', suit: 'C' }],
            phase: 'playing',
            activeBet: 5,
            originalBet: 5,
            insurance: 0,
            insuranceOffered: false,
        }
        const history = [{
            id: 'bj-ovf-post-1:deal',
            timestamp: '2026-12-26T00:00:00.000Z',
            type: 'bet',
            label: 'Blackjack',
            amount: -5,
            balance: nearMaxBal,
        }]
        seedFixture({ stream, savedRound, history, balance: nearMaxBal })

        let tree = renderTree()
        const standBtn = find(tree, n => n.props?.children === 'Stand')
        standBtn.props.onClick()
        while (fixture.scheduled.length) fixture.scheduled.shift()()

        expect(fixture.balance).toBe(nearMaxBal)
        expect(fixture.record).not.toHaveBeenCalled()
        expect(localStorage.getItem(BLACKJACK_ACTIVE_ROUND_KEY)).not.toBeNull()

        tree = renderTree()
        const alertBanner = find(tree, n => n.props?.role === 'alert')
        expect(alertBanner).not.toBeNull()
        expect(JSON.stringify(alertBanner.props.children)).toContain('ARITHMETIC_RANGE')
    })
})
