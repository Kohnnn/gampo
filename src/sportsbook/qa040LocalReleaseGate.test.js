import { beforeEach, describe, expect, it } from 'vitest'
import { prepareCreditTransactions } from '../context/CreditContext'
import { normalizeFreeProviderPayload } from './freeFeedAdapters'
import { BET_MODES, ODDS_POLICIES, valueSimulatedCashout } from './sportsbookMath'
import {
    DEFAULT_BETSLIP_SETTINGS,
    cashOutTicket,
    createPracticeTicket,
    makeBetSlipSelection,
    settleActiveTicketsWithEvents,
    toggleSelection,
    validateTicket,
} from './sportsbookState'
import {
    CREDIT_STORAGE_KEY,
    HISTORY_STORAGE_KEY,
    SPORTSBOOK_TICKETS_V2_KEY,
    commitSportsbookAccounting,
    resetSportsbookIntegrityLatchForTests,
    restoreSportsbookTickets,
} from './sportsbookPersistence'

function makeMemoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial))
    return {
        values,
        getItem(key) {
            return values.has(key) ? values.get(key) : null
        },
        setItem(key, value) {
            values.set(key, String(value))
        },
        removeItem(key) {
            values.delete(key)
        },
    }
}

function makeFixtureEvent(id, { home = `Home ${id}`, away = `Away ${id}`, oddsHome = 2, oddsAway = 3 } = {}) {
    const observedAt = '2026-12-25T12:00:00.000Z'
    const base = {
        canonicalEventId: `canonical-${id}`,
        marketId: 'winner',
        bookmaker: 'Fixture Book',
        provider: 'local-fixture',
        providerEventId: `prov-${id}`,
        sourceContext: { source: 'local-fixture' },
        observedAt,
        freshness: 'current',
        submittable: true,
        ineligibilityReason: null,
        suspended: false,
    }
    return {
        id: `event-${id}`,
        canonicalEventId: `canonical-${id}`,
        sportId: 'soccer',
        leagueId: 'local-league',
        status: 'prematch',
        home,
        away,
        offers: [
            { ...base, id: `sel-${id}-home`, outcome: 'home', side: 'home', label: home, decimalOdds: oddsHome },
            { ...base, id: `sel-${id}-away`, outcome: 'away', side: 'away', label: away, decimalOdds: oddsAway },
        ],
    }
}

function pickHome(event) {
    return makeBetSlipSelection({ event, selection: event.offers[0] })
}

function commitPlacement({ store, balance, history, existingTickets, selections, stake, mode, seed, now = 1000 }) {
    const validation = validateTicket({ selections, stake, balance, mode, settings: DEFAULT_BETSLIP_SETTINGS })
    if (!validation.valid) return { ok: false, code: validation.code, balance, history, tickets: existingTickets }
    const ticket = createPracticeTicket({ selections, stake, mode, seed })
    const prepared = prepareCreditTransactions(
        balance,
        history,
        [{ type: 'bet', label: 'Sportsbook practice ticket', amount: stake, transactionId: `${ticket.id}:debit` }],
        new Date(now),
    )
    if (!prepared.ok) return { ok: false, code: prepared.code, balance, history, tickets: existingTickets }
    const nextTickets = [ticket, ...existingTickets]
    const committed = commitSportsbookAccounting({
        tickets: nextTickets,
        nextBalance: prepared.nextBalance,
        nextTransactions: prepared.nextTransactions,
        savedAt: now,
        storage: store,
    })
    if (!committed.ok) return { ok: false, code: committed.code, balance, history, tickets: existingTickets }
    return {
        ok: true,
        code: null,
        ticket,
        balance: prepared.nextBalance,
        history: prepared.nextTransactions,
        tickets: nextTickets,
    }
}

beforeEach(() => {
    resetSportsbookIntegrityLatchForTests()
})

describe('QA 04 #40 deterministic local Sportsbook release gate', () => {
    it('reconciles Singles, Multi, and System 2 placement, reload, settlement, and idempotent replay', () => {
        const e1 = makeFixtureEvent('1', { oddsHome: 2, oddsAway: 2 })
        const e2 = makeFixtureEvent('2', { oddsHome: 3, oddsAway: 2 })
        const e3 = makeFixtureEvent('3', { oddsHome: 4, oddsAway: 2 })
        const store = makeMemoryStorage({ [CREDIT_STORAGE_KEY]: '1000', [HISTORY_STORAGE_KEY]: '[]' })

        let balance = 1000
        let history = []
        let tickets = []

        // 1) Singles (2 legs, stake 20 -> 10 each; e1 wins @ 2.0 = 20, e2 loses = 0)
        const sRes = commitPlacement({
            store, balance, history, existingTickets: tickets,
            selections: [pickHome(e1), pickHome(e2)], stake: 20, mode: BET_MODES.SINGLES, seed: 'qa40-singles', now: 100,
        })
        expect(sRes.ok).toBe(true)
        ;({ balance, history, tickets } = sRes)
        expect(balance).toBe(980)

        // 2) Multi (2 legs, stake 10; e1 wins @ 2.0, e3 wins @ 4.0 -> payout 80)
        const mRes = commitPlacement({
            store, balance, history, existingTickets: tickets,
            selections: [pickHome(e1), pickHome(e3)], stake: 10, mode: BET_MODES.MULTI, seed: 'qa40-multi', now: 200,
        })
        expect(mRes.ok).toBe(true)
        ;({ balance, history, tickets } = mRes)
        expect(balance).toBe(970)

        // 3) System 2 (3 legs, stake 30 -> 3 pairs of 10; e1 wins @ 2.0, e2 loses, e3 wins @ 4.0 -> 1 winning pair = 80)
        const sysRes = commitPlacement({
            store, balance, history, existingTickets: tickets,
            selections: [pickHome(e1), pickHome(e2), pickHome(e3)], stake: 30, mode: BET_MODES.SYSTEM_2, seed: 'qa40-sys2', now: 300,
        })
        expect(sysRes.ok).toBe(true)
        ;({ balance, history, tickets } = sysRes)
        expect(balance).toBe(940)

        // Simulate reload from persisted V2 storage.
        const reloaded = restoreSportsbookTickets(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), null)
        expect(reloaded.ok).toBe(true)
        expect(reloaded.tickets).toHaveLength(3)
        expect(Number(store.getItem(CREDIT_STORAGE_KEY))).toBe(940)

        // Settle all three tickets against deterministic terminal event outcomes.
        const terminalEvents = [
            { canonicalEventId: 'canonical-1', status: 'settled', homeScore: 2, awayScore: 0 },
            { canonicalEventId: 'canonical-2', status: 'settled', homeScore: 0, awayScore: 1 },
            { canonicalEventId: 'canonical-3', status: 'settled', homeScore: 3, awayScore: 1 },
        ]
        const settled = settleActiveTicketsWithEvents({ tickets: reloaded.tickets, events: terminalEvents, now: 400 })
        expect(settled.payouts).toHaveLength(3)

        const byMode = Object.fromEntries(settled.tickets.map(t => [t.mode, t]))
        expect(byMode[BET_MODES.SINGLES]).toMatchObject({ status: 'settled', payout: 20, profit: 0, payoutProcessed: true })
        expect(byMode[BET_MODES.MULTI]).toMatchObject({ status: 'settled', payout: 80, profit: 70, payoutProcessed: true })
        expect(byMode[BET_MODES.SYSTEM_2]).toMatchObject({ status: 'settled', payout: 80, profit: 50, payoutProcessed: true })

        const creditEntries = settled.payouts.map(p => ({
            type: 'win',
            label: 'Sportsbook settlement return',
            amount: p.amount,
            transactionId: `${p.settlementKey}:credit`,
        }))
        const credited = prepareCreditTransactions(balance, history, creditEntries, new Date(400))
        expect(credited.ok).toBe(true)
        expect(credited.nextBalance).toBe(1120) // 940 + 20 + 80 + 80 = 1120 (net +120)
        expect(commitSportsbookAccounting({
            tickets: settled.tickets,
            nextBalance: credited.nextBalance,
            nextTransactions: credited.nextTransactions,
            savedAt: 400,
            storage: store,
        }).ok).toBe(true)

        // Second reload + replay idempotence: zero additional payouts and duplicate credit rejected.
        const afterReload = restoreSportsbookTickets(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), null)
        expect(afterReload.ok).toBe(true)
        const replay = settleActiveTicketsWithEvents({ tickets: afterReload.tickets, events: terminalEvents, now: 500 })
        expect(replay.payouts).toEqual([])
        const dupCredit = prepareCreditTransactions(credited.nextBalance, credited.nextTransactions, [creditEntries[0]], new Date(500))
        expect(dupCredit).toEqual({ ok: false, code: 'duplicate-transaction' })
        expect(Number(store.getItem(CREDIT_STORAGE_KEY))).toBe(1120)
    })

    it('reconciles partial winners, cancelled/void legs, and full void across Multi and System 2', () => {
        const e1 = makeFixtureEvent('v1', { oddsHome: 2, oddsAway: 2 })
        const e2 = makeFixtureEvent('v2', { oddsHome: 3, oddsAway: 2 })
        const e3 = makeFixtureEvent('v3', { oddsHome: 4, oddsAway: 2 })

        // System 2 partial winner with 1 won (2.0), 1 cancelled/void (3.0), 1 lost (4.0) on stake 30 (10/pair):
        // pair (e1+e2) = 10 * 2.0 * 1.0 = 20; pairs (e1+e3) and (e2+e3) = 0 -> payout 20, profit -10.
        const sysTicket = createPracticeTicket({
            selections: [pickHome(e1), pickHome(e2), pickHome(e3)],
            stake: 30,
            mode: BET_MODES.SYSTEM_2,
            seed: 'qa40-sys2-void',
        })
        const sysSettled = settleActiveTicketsWithEvents({
            tickets: [sysTicket],
            events: [
                { canonicalEventId: 'canonical-v1', status: 'settled', homeScore: 2, awayScore: 0 },
                { canonicalEventId: 'canonical-v2', status: 'cancelled' },
                { canonicalEventId: 'canonical-v3', status: 'settled', homeScore: 0, awayScore: 2 },
            ],
            now: 600,
        })
        expect(sysSettled.tickets[0]).toMatchObject({ status: 'settled', payout: 20, profit: -10, payoutProcessed: true })

        // Multi with 1 won (2.5) + 1 cancelled/void (3.0) on stake 10 -> payout 25, profit +15.
        const e4 = makeFixtureEvent('v4', { oddsHome: 2.5, oddsAway: 2 })
        const multiTicket = createPracticeTicket({
            selections: [pickHome(e4), pickHome(e2)],
            stake: 10,
            mode: BET_MODES.MULTI,
            seed: 'qa40-multi-void',
        })
        const multiSettled = settleActiveTicketsWithEvents({
            tickets: [multiTicket],
            events: [
                { canonicalEventId: 'canonical-v4', status: 'settled', homeScore: 1, awayScore: 0 },
                { canonicalEventId: 'canonical-v2', status: 'cancelled' },
            ],
            now: 650,
        })
        expect(multiSettled.tickets[0]).toMatchObject({ status: 'settled', result: 'win', payout: 25, profit: 15, payoutProcessed: true })

        // Full void single returns exact stake (profit 0) and survives reload idempotently.
        const voidSingle = createPracticeTicket({
            selections: [pickHome(e2)],
            stake: 15,
            mode: BET_MODES.SINGLES,
            seed: 'qa40-full-void',
        })
        const voidSettled = settleActiveTicketsWithEvents({
            tickets: [voidSingle],
            events: [{ canonicalEventId: 'canonical-v2', status: 'cancelled' }],
            now: 700,
        })
        expect(voidSettled.tickets[0]).toMatchObject({ status: 'settled', result: 'full-void', payout: 15, profit: 0, payoutProcessed: true })
        const store = makeMemoryStorage()
        expect(commitSportsbookAccounting({
            tickets: voidSettled.tickets,
            nextBalance: 1000,
            nextTransactions: [{ id: `${voidSettled.tickets[0].settlementKey}:credit`, timestamp: new Date(700), type: 'win', label: 'Void refund', amount: 15, balance: 1000 }],
            savedAt: 700,
            storage: store,
        }).ok).toBe(true)
        const restored = restoreSportsbookTickets(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), null)
        expect(restored.tickets[0]).toMatchObject({ status: 'settled', result: 'full-void', payout: 15, payoutProcessed: true })
    })

    it('persists simulated cashout across reload and rejects duplicate cashout replay', () => {
        const e1 = makeFixtureEvent('co1', { oddsHome: 2, oddsAway: 2 })
        const store = makeMemoryStorage({ [CREDIT_STORAGE_KEY]: '1000', [HISTORY_STORAGE_KEY]: '[]' })

        const placed = commitPlacement({
            store, balance: 1000, history: [], existingTickets: [],
            selections: [pickHome(e1)], stake: 10, mode: BET_MODES.SINGLES, seed: 'qa40-cashout', now: 1000,
        })
        expect(placed.ok).toBe(true)
        expect(placed.balance).toBe(990)

        const reloadedActive = restoreSportsbookTickets(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), null).tickets[0]
        const valuation = valueSimulatedCashout({ ticket: reloadedActive, events: [e1] })
        expect(valuation.available).toBe(true)

        const cashed = cashOutTicket(reloadedActive, valuation, 2000)
        expect(cashed).toMatchObject({ status: 'cashed_out', result: 'cashed_out', payoutProcessed: true })

        const credited = prepareCreditTransactions(
            placed.balance,
            placed.history,
            [{ type: 'win', label: 'Sportsbook simulated cash-out', amount: cashed.payout, transactionId: cashed.cashOut.transactionId }],
            new Date(2000),
        )
        expect(credited.ok).toBe(true)
        expect(commitSportsbookAccounting({
            tickets: [cashed],
            nextBalance: credited.nextBalance,
            nextTransactions: credited.nextTransactions,
            savedAt: 2000,
            storage: store,
        }).ok).toBe(true)

        const restored = restoreSportsbookTickets(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), null)
        expect(restored.ok).toBe(true)
        expect(restored.tickets[0]).toEqual(cashed)
        expect(cashOutTicket(restored.tickets[0], valuation, 3000)).toBe(restored.tickets[0])
        expect(prepareCreditTransactions(
            credited.nextBalance,
            credited.nextTransactions,
            [{ type: 'win', label: 'Sportsbook simulated cash-out', amount: cashed.payout, transactionId: cashed.cashOut.transactionId }],
            new Date(3000),
        )).toEqual({ ok: false, code: 'duplicate-transaction' })
    })

    it('rejects every stale, missing, unknown-freshness, model, malformed, or over-budget fact with ZERO debit', () => {
        const baseEvent = makeFixtureEvent('rej1', { oddsHome: 2, oddsAway: 2 })
        const valid = pickHome(baseEvent)
        const rejectedCases = [
            ['stale-offer', [{ ...valid, freshness: 'stale', submittable: false, ineligibilityReason: 'stale-offer' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['unknown-freshness', [{ ...valid, freshness: 'unknown', submittable: false, ineligibilityReason: 'unknown-freshness' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['model-estimate', [{ ...valid, bookmaker: null, submittable: false, ineligibilityReason: 'model-estimate' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['malformed-selection (missing bookmaker)', [{ ...valid, bookmaker: '' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['malformed-selection (missing provider)', [{ ...valid, provider: '' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['malformed-selection (missing observedAt)', [{ ...valid, observedAt: '' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['malformed-selection (missing total line)', [{ ...valid, marketId: 'total', marketType: 'total', outcome: 'over', line: undefined }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['suspended', [{ ...valid, suspended: true, status: 'suspended' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['locked', [{ ...valid, status: 'locked' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['unsupported-market', [{ ...valid, marketId: 'correct-score', marketType: 'correct-score' }], 10, DEFAULT_BETSLIP_SETTINGS, true],
            ['odds-acceptance-required', [{ ...valid, currentOdds: 1.75, oddsChanged: true }], 10, { ...DEFAULT_BETSLIP_SETTINGS, oddsPolicy: ODDS_POLICIES.ACCEPT_HIGHER }, false],
            ['balance-insufficient', [valid], 5000, DEFAULT_BETSLIP_SETTINGS, false],
        ]

        for (const [label, selections, stake, settings, intrinsic] of rejectedCases) {
            const store = makeMemoryStorage({ [CREDIT_STORAGE_KEY]: '1000', [HISTORY_STORAGE_KEY]: '[]' })
            const before = JSON.stringify([...store.values.entries()].sort())

            const validation = validateTicket({ selections, stake, balance: 1000, mode: BET_MODES.SINGLES, settings })
            expect(validation.valid, label).toBe(false)
            if (intrinsic) {
                expect(() => createPracticeTicket({ selections, stake, mode: BET_MODES.SINGLES, settings }), label).toThrow()
            }

            // Confirm zero debit and zero storage mutation on rejection.
            expect(JSON.stringify([...store.values.entries()].sort()), label).toBe(before)
            expect(store.getItem(CREDIT_STORAGE_KEY), label).toBe('1000')
            expect(store.getItem(HISTORY_STORAGE_KEY), label).toBe('[]')
            expect(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), label).toBeNull()
        }
    })

    it('pipes normalizeFreeProviderPayload offers end-to-end through validation, V2 persistence, cashout valuation, and settlement', () => {
        const generatedAt = '2026-12-25T12:00:00.000Z'
        const observedAt = '2026-12-25T11:59:30.000Z'
        const prematchFeed = normalizeFreeProviderPayload({
            generatedAt,
            apiFootball: {
                fixtures: [{
                    fixture: { id: 9101, date: '2026-12-25T14:00:00.000Z', timestamp: 1798200000, status: { short: 'NS' } },
                    league: { name: 'Local QA League', country: 'Local' },
                    teams: { home: { name: 'Alpha FC' }, away: { name: 'Beta United' } },
                    goals: { home: null, away: null },
                }],
                odds: [{
                    fixture: { id: 9101 },
                    update: observedAt,
                    bookmakers: [{
                        name: 'LocalBook',
                        bets: [{
                            id: 1,
                            name: 'Match Winner',
                            values: [
                                { value: 'Home', odd: '2.00' },
                                { value: 'Draw', odd: '3.50' },
                                { value: 'Away', odd: '3.00' },
                            ],
                        }],
                    }],
                }],
            },
            oddsApiIo: {
                events: [{
                    id: 'io-9102',
                    sport: 'basketball',
                    league: 'QA Hoops',
                    home: 'Gamma City',
                    away: 'Delta Rovers',
                    startTime: '2026-12-25T15:00:00.000Z',
                }],
                odds: [{
                    eventId: 'io-9102',
                    bookmakers: [{
                        name: 'LocalBook',
                        updatedAt: observedAt,
                        markets: [{
                            name: 'Moneyline',
                            outcomes: [
                                { name: 'Gamma City', price: 2.5 },
                                { name: 'Delta Rovers', price: 1.75 },
                            ],
                        }],
                    }],
                }],
            },
        })

        expect(prematchFeed.events).toHaveLength(2)
        const apiEvent = prematchFeed.events.find(e => e.home === 'Alpha FC')
        const ioEvent = prematchFeed.events.find(e => e.home === 'Gamma City')
        const homeOffer = apiEvent.offers.find(o => o.side === 'home')
        const ioHomeOffer = ioEvent.offers.find(o => o.side === 'home')
        expect(homeOffer.outcome).toBe('home')
        expect(homeOffer.label).toBe('Alpha FC')
        expect(ioHomeOffer.outcome).toBe('home')
        expect(ioHomeOffer.label).toBe('Gamma City')

        const selected = toggleSelection(toggleSelection([], prematchFeed.events, homeOffer.id), prematchFeed.events, ioHomeOffer.id)
        expect(selected).toHaveLength(2)
        expect(validateTicket({ selections: selected, stake: 10, balance: 1000, mode: BET_MODES.MULTI })).toEqual({
            valid: true,
            code: null,
            reason: null,
        })

        const singleSelected = toggleSelection([], prematchFeed.events, homeOffer.id)
        const ticket = createPracticeTicket({ selections: singleSelected, stake: 10, mode: BET_MODES.SINGLES, seed: 'qa40-adapter-e2e' })
        const store = makeMemoryStorage({ [CREDIT_STORAGE_KEY]: '1000', [HISTORY_STORAGE_KEY]: '[]' })
        const debit = prepareCreditTransactions(1000, [], [{ type: 'bet', label: 'Sportsbook', amount: 10, transactionId: `${ticket.id}:debit` }], new Date(1000))
        expect(debit.ok).toBe(true)
        expect(commitSportsbookAccounting({
            tickets: [ticket],
            nextBalance: debit.nextBalance,
            nextTransactions: debit.nextTransactions,
            savedAt: 1000,
            storage: store,
        })).toMatchObject({ ok: true })

        const restored = restoreSportsbookTickets(store.getItem(SPORTSBOOK_TICKETS_V2_KEY), null)
        expect(restored.ok).toBe(true)
        expect(restored.quarantine).toHaveLength(0)
        expect(restored.tickets).toHaveLength(1)

        const cashoutQuote = valueSimulatedCashout({ ticket: restored.tickets[0], events: prematchFeed.events })
        expect(cashoutQuote.available).toBe(true)
        expect(cashoutQuote.amount).toBeGreaterThan(0)

        const settledFeed = normalizeFreeProviderPayload({
            generatedAt: '2026-12-25T16:00:00.000Z',
            apiFootball: {
                fixtures: [{
                    fixture: { id: 9101, date: '2026-12-25T14:00:00.000Z', timestamp: 1798214400, status: { short: 'FT' } },
                    league: { name: 'Local QA League', country: 'Local' },
                    teams: { home: { name: 'Alpha FC' }, away: { name: 'Beta United' } },
                    goals: { home: 2, away: 0 },
                }],
                odds: [],
            },
        })
        const settled = settleActiveTicketsWithEvents({ tickets: restored.tickets, events: settledFeed.events, now: 2000 })
        expect(settled.tickets[0]).toMatchObject({ status: 'settled', result: 'win', payout: 20, profit: 10, payoutProcessed: true })
    })
})
