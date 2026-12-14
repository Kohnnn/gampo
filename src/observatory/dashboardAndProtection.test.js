import { describe, expect, it } from 'vitest'
import {
    buildBlackjackExplorer, buildObservatoryDashboard, buildPersonalProtection, classifyIntegrityIncidents,
    createObservatoryCut, PERSONAL_PROTECTION_DEFAULTS, reconcilePracticeCredits,
} from './index.js'

const complete = 'complete-within-cut'
const epoch = 'practice-fixture'
const cutRevision = 12

function authority(eventId, sequence, payload, timestampMs = sequence * 100, coverage = complete) {
    return {
        schemaVersion: 1, source: 'authority', eventId, epoch, sequence, revision: sequence,
        clockProvenance: timestampMs === null ? { kind: 'unknown', timestampMs } : { kind: 'synthetic', timestampMs },
        coverage, payload,
    }
}

const debit = (id, seq, roundId, stakeCents, time) => authority(id, seq,
    { kind: 'committed', milestone: 'accepted-start', roundId, stakeCents }, time)
const settle = (id, seq, roundId, stakeCents, grossCents, time) => authority(id, seq,
    { kind: 'committed', milestone: 'settled-result', roundId, stakeCents, grossCents }, time)
const command = (id, seq) => authority(id, seq, { kind: 'committed', milestone: 'command-final' })
const effect = (eventId, kind, amountCents) => ({ epoch, cutRevision, eventId, kind, amountCents })
const makeCut = events => createObservatoryCut({ epoch, cutRevision, events })

function dashboardFixture() {
    const events = [
        command('grant-a', 1),
        debit('accepted-a', 2, 'round-a', 100), settle('settled-a', 3, 'round-a', 100, 300),
        debit('accepted-b', 4, 'round-b', 400), settle('settled-b', 5, 'round-b', 400, 0),
        command('reset-a', 6), debit('accepted-c', 7, 'round-c', 150),
    ]
    return {
        events,
        cut: makeCut([events[3], ...events.toReversed(), events[0]]),
        reconciliation: {
            openingCents: 1000, closingCents: 1450, coverage: complete,
            openingRecordId: 'observed-start', closingRecordId: 'observed-end',
            commandEffects: [effect('grant-a', 'grant', 300), effect('reset-a', 'adjustment', 500)],
        },
        roundFacts: [
            { roundId: 'round-a', sessionId: 's1', game: 'blackjack', mode: 'manual', model: 'v1' },
            { roundId: 'round-b', sessionId: 's1', game: 'dice', mode: 'manual', model: 'v2' },
            { roundId: 'round-c', sessionId: 's2', game: 'blackjack', mode: 'guided', model: 'v2', open: true },
        ],
        resetEventIds: ['reset-a'],
        incidents: [],
    }
}

const sample = (monotonicMs, wallMs = 10000 + monotonicMs) => ({ wallMs, monotonicMs })
const fixtureSession = Object.freeze({ sessionId: 's1', start: sample(100), activeIntervals: Object.freeze([
    Object.freeze({ start: sample(120), end: sample(180) }), Object.freeze({ start: sample(220) }),
]) })
const settlement = (recordId, settledMonotonicMs, stakeCents, grossCents, sessionId = 's1') =>
    Object.freeze({ recordId, sessionId, settledMonotonicMs, stakeCents, grossCents })
const preferences = Object.freeze({ enabled: true, reminderAfterMs: 150, timeLimitMs: 200,
    spendLimitCents: 100, cooldownMs: 90, lastReminderAtMonotonicMs: 210 })
const awarenessInput = Object.freeze({ session: fixtureSession, now: sample(300), settlementCoverage: complete,
    settlements: Object.freeze([settlement('old-loss', 150, 200, 0), settlement('later-return', 270, 100, 200),
        settlement('other-session', 250, 900, 0, 's2')]), preferences })

// These view-models report data; the product is not mounted and there are no game actions to exercise.
const promotionalOrActionWording = /\b(?:play again|keep playing|win it back|recover (?:your )?losses|autoplay|hot streak|cash out|deposit|push notification)\b/i

describe('Synthetic Observatory overview and personal activity', () => {
    it('attributes exact practice-credit amounts and stake-weighted RTP to retained records', () => {
        const fixture = dashboardFixture()
        const model = buildObservatoryDashboard(fixture)
        const { cards } = model.overview
        const independent = reconcilePracticeCredits({ cut: fixture.cut, ...fixture.reconciliation })
        expect(model.reconciliation).toEqual(independent)
        expect(independent).toMatchObject({ expectedClosingCents: 1450, residualCents: 0, status: 'balanced',
            totals: { grantCents: 300, adjustmentCents: 500, acceptedDebitCents: 650, committedGrossCents: 300 } })
        expect(cards.accepted.value).toBe(3)
        expect(cards.settled.value).toBe(2)
        expect(cards.open.value).toBe(1)
        expect(cards.net.value).toBe(-200)
        expect(cards.gross.value).toBe(300)
        expect(cards.rtp.value).toBe(0.6)
        expect(cards.rtp.basis).toMatchObject({ coverage: complete, numeratorCents: 300, denominatorCents: 500,
            knownNumeratorCents: 300, knownDenominatorCents: 500, knownRoundCount: 2 })
        expect(cards.balance.value).toBe(1450)
        expect(cards.freshness.value).toBe(700)
        expect(cards.accepted.recordIds.toSorted()).toEqual(['accepted-a', 'accepted-b', 'accepted-c'])
        expect(cards.settled.recordIds.toSorted()).toEqual(['settled-a', 'settled-b'])
        expect(cards.open.recordIds).toEqual(['accepted-c'])
        expect(cards.net.recordIds.toSorted()).toEqual(['settled-a', 'settled-b'])
        expect(cards.balance.recordIds).toContain('observed-end')
        expect(cards.reconciliation.recordIds).toEqual(expect.arrayContaining(['observed-start', 'observed-end', 'reset-a']))
        expect(cards.freshness.recordIds).toEqual(['accepted-c'])
        const reordered = buildObservatoryDashboard({ ...fixture, cut: makeCut(fixture.events),
            roundFacts: fixture.roundFacts.toReversed() })
        expect(reordered.overview).toEqual(model.overview)
    })

    it('separates wager results, wallet effects and unresolved obligations, with a table for every chart and card', () => {
        const model = buildObservatoryDashboard(dashboardFixture())
        const { series } = model.activity
        expect(series.grants.table.rows).toMatchObject([{ value: 300, recordIds: ['grant-a'] }])
        expect(series.resets.table.rows).toMatchObject([{ value: 500, recordIds: ['reset-a'] }])
        expect(series.acceptedStakes.table.rows.map(row => row.value)).toEqual([100, 400, 150])
        expect(series.grossReturns.table.rows.map(row => row.value)).toEqual([300, 0])
        const netIds = series.net.table.rows.flatMap(row => row.recordIds)
        expect(netIds).not.toContain('grant-a')
        expect(netIds).not.toContain('reset-a')
        expect(netIds).toEqual(expect.arrayContaining(['settled-a', 'settled-b']))
        expect(series.balance.table.rows.at(-1).value).toBe(1450)
        expect(series.drawdown.table.rows.map(row => row.value)).toEqual([0, 400])
        expect(series.drawdown.basis).toMatchObject({ kind: 'cumulative-settled-net', maxDrawdownCents: 400 })
        expect(series.unresolvedObligations.table.rows.at(-1)).toMatchObject({ value: 1, recordIds: ['accepted-c'] })
        for (const chart of Object.values(series)) {
            expect(chart.text).toEqual(expect.any(String))
            expect(chart.text).not.toMatch(promotionalOrActionWording)
            expect(chart.table.caption).toEqual(expect.any(String))
            expect(chart.table.columns.length).toBeGreaterThan(0)
            expect(chart.data.labels).toEqual(chart.table.rows.map(row => row.label))
            expect(chart.data.datasets[0].data).toEqual(chart.table.rows.map(row => row.value))
        }
        for (const card of Object.values(model.overview.cards)) {
            expect(card.text).toEqual(expect.any(String))
            expect(card.text).not.toMatch(promotionalOrActionWording)
            expect(card.table.rows.length).toBeGreaterThan(0)
        }
    })

    it('does not replace an independently observed closing balance with the reconciliation prediction', () => {
        const fixture = dashboardFixture()
        const unexplained = buildObservatoryDashboard({ ...fixture,
            reconciliation: { ...fixture.reconciliation, closingCents: 1400 } })
        expect(unexplained.reconciliation).toMatchObject({ expectedClosingCents: 1450, residualCents: -50, status: 'unexplained' })
        expect(unexplained.overview.cards.balance.value).toBe(1400)
        expect(unexplained.activity.series.balance.table.rows.at(-1).value).toBe(1400)
    })

    it('intersects all activity filters, leaves Overview cut-wide, and pages newest first', () => {
        const fixture = dashboardFixture()
        const filtered = buildObservatoryDashboard({ ...fixture,
            filters: { sessionId: 's1', game: 'blackjack', mode: 'manual', model: 'v1', fromMs: 300, toMs: 500 } })
        expect(filtered.overview.cards.accepted.value).toBe(3)
        expect(filtered.activity.rounds).toMatchObject({ totalCount: 1, retainedCount: 1,
            items: [{ roundId: 'round-a', acceptedRecordId: 'accepted-a', settledRecordId: 'settled-a', netCents: 200 }] })
        expect(filtered.activity.series.acceptedStakes.table.rows).not.toEqual(expect.arrayContaining([
            expect.objectContaining({ recordIds: expect.arrayContaining(['accepted-a']) }),
        ]))
        expect(filtered.activity.series.grossReturns.table.rows).toMatchObject([{ value: 300, recordIds: ['settled-a'] }])
        expect(filtered.activity.series.grants.table.rows.every(row => row.value === null)).toBe(true)
        for (const [filters, expected] of [
            [{ sessionId: 's2' }, ['round-c']], [{ game: 'blackjack' }, ['round-c', 'round-a']],
            [{ mode: 'manual' }, ['round-b', 'round-a']], [{ model: 'v2' }, ['round-c', 'round-b']],
            [{ fromMs: 300, toMs: 500 }, ['round-a']],
        ]) {
            const { rounds } = buildObservatoryDashboard({ ...fixture, filters }).activity
            expect(rounds.items.map(row => row.roundId)).toEqual(expected)
        }
        const first = buildObservatoryDashboard({ ...fixture, page: { limit: 1 } }).activity.rounds
        expect(first).toMatchObject({ totalCount: 3, nextOffset: 1, items: [{ roundId: 'round-c', netCents: null }] })
        const last = buildObservatoryDashboard({ ...fixture, page: { offset: first.nextOffset, limit: 2 } }).activity.rounds
        expect(last).toMatchObject({ totalCount: 3, nextOffset: null, items: [{ roundId: 'round-b' }, { roundId: 'round-a' }] })
    })

    it('keeps Activity ready when the selected period contains only an accepted stake', () => {
        const { activity } = buildObservatoryDashboard({ ...dashboardFixture(), filters: { fromMs: 200, toMs: 300 } })
        expect(activity.state).toBe('ready')
        expect(activity.series.acceptedStakes.table.rows).toMatchObject([{ timestampMs: 200, value: 100, recordIds: ['accepted-a'] }])
        expect(activity.rounds.items).toEqual([])
        expect(activity.rounds.totalCount).toBe(0)
        expect(activity.series.grossReturns.table.rows).toEqual([])
    })

    it('withholds an incomplete settlement basis and does not turn unknown membership into an empty result', () => {
        const fixture = dashboardFixture()
        const unknownGross = settle('settled-b', 5, 'round-b', 400, null, null)
        const cut = makeCut(fixture.events.map(row => row.eventId === 'settled-b' ? unknownGross : row))
        const model = buildObservatoryDashboard({ ...fixture, cut, filters: { fromMs: 450, toMs: 550 } })
        expect(model.state).toBe('partial')
        expect(model.overview.cards.net.value).toBeNull()
        expect(model.overview.cards.open.value).toBe(1)
        expect(model.overview.cards.rtp).toMatchObject({ value: null, basis: { numeratorCents: null,
            denominatorCents: 500, knownNumeratorCents: 300, knownDenominatorCents: 100, knownRoundCount: 1 } })
        expect(model.overview.cards.rtp.basis.reasons.length).toBeGreaterThan(0)
        expect(model.activity.state).toBe('partial')
        expect(model.activity.rounds.totalCount).toBeNull()
        expect(model.reconciliation).toMatchObject({ status: 'incomplete', totals: null, residualCents: null })
        const unprovenOpen = buildObservatoryDashboard({ ...fixture, roundFacts: fixture.roundFacts.slice(0, 2) })
        expect(unprovenOpen.overview.cards.open.value).toBeNull()
    })

    it('keeps observed balance separate when the cut has partial aggregate coverage', () => {
        const fixture = dashboardFixture()
        const partial = buildObservatoryDashboard({ ...fixture, reconciliation: { ...fixture.reconciliation, coverage: 'partial' } })
        expect(partial.state).toBe('partial')
        expect(partial.overview.cards.accepted.value).toBeNull()
        expect(partial.overview.cards.balance.value).toBe(1450)
        expect(partial.overview.cards.rtp).toMatchObject({ value: null, basis: { coverage: 'partial',
            numeratorCents: null, denominatorCents: null, knownRoundCount: 2 } })
        expect(partial.activity.rounds).toMatchObject({ totalCount: null, retainedCount: 3 })
    })

    it('distinguishes loading, error, stale and an explicitly empty cut without fabricating evidence', () => {
        for (const state of ['loading', 'error']) {
            const model = buildObservatoryDashboard({ cut: null, availability: state })
            expect(model.state).toBe(state)
            expect(model.overview.cards.net.value).toBeNull()
            expect(model.activity.rounds.totalCount).toBeNull()
            expect(Object.values(model.activity.series).flatMap(chart => chart.data.datasets[0].data)
                .every(value => value === null)).toBe(true)
        }
        const fixture = dashboardFixture()
        const stale = buildObservatoryDashboard({ ...fixture, availability: 'stale' })
        expect(stale.state).toBe('stale')
        expect(stale.overview.cards.freshness.value).toBe(700)
        const empty = buildObservatoryDashboard({ cut: makeCut([]), reconciliation: { coverage: complete }, incidents: [] })
        expect(empty.state).toBe('empty')
        expect(empty.overview.cards.settled.value).toBe(0)
        expect(empty.overview.cards.rtp.value).toBeNull()
        expect(empty.overview.cards.balance.value).toBeNull()
        expect(empty.activity.rounds).toMatchObject({ items: [], totalCount: 0, nextOffset: null })
    })

    it('does not confuse a known zero return with a zero denominator', () => {
        const loss = buildObservatoryDashboard({ cut: makeCut([debit('take', 1, 'r', 125), settle('final', 2, 'r', 125, 0)]),
            reconciliation: { coverage: complete } })
        expect(loss.overview.cards.rtp).toMatchObject({ value: 0, basis: { numeratorCents: 0, denominatorCents: 125 } })
        expect(loss.overview.cards.net.value).toBe(-125)
        const zeroStake = buildObservatoryDashboard({ cut: makeCut([debit('take', 1, 'r', 0), settle('final', 2, 'r', 0, 0)]),
            reconciliation: { coverage: complete } })
        expect(zeroStake.overview.cards.rtp).toMatchObject({ value: null, basis: { numeratorCents: 0, denominatorCents: 0 } })
        expect(zeroStake.overview.cards.net.value).toBe(0)
    })

    it('distinguishes a classified incident, an observed absence, and no incident evidence', () => {
        const fixture = dashboardFixture()
        const explorer = buildBlackjackExplorer({ cut: fixture.cut, reconciliation: {
            coverage: complete, openingCents: 1000, closingCents: 1450,
            commandEffects: fixture.reconciliation.commandEffects,
        } })
        const incidents = classifyIntegrityIncidents({ explorer, signals: [{ epoch, cutRevision,
            roundId: null, operationId: null, factId: 'storage-signal', kind: 'storage-failure',
            certainty: 'attempt', observedAtMs: 701 }], nowMs: 800 })
        expect(incidents).toHaveLength(1)
        const card = buildObservatoryDashboard({ ...fixture, incidents }).overview.cards.incidents
        expect(card.value).toBe(1)
        expect(card.recordIds).toEqual(['storage-signal'])
        expect(card.breakdown).toMatchObject({ active: 1, warning: 1, critical: 0 })
        expect(buildObservatoryDashboard(fixture).overview.cards.incidents.value).toBe(0)
        expect(buildObservatoryDashboard({ ...fixture, incidents: null }).overview.cards.incidents.value).toBeNull()
    })
})

describe('Synthetic personal time and practice-credit awareness', () => {
    it('uses monotonic elapsed time and settled session GC at inclusive thresholds', () => {
        const result = buildPersonalProtection(awarenessInput)
        expect(result).toMatchObject({
            boundary: 'read-only-awareness',
            session: { status: 'active', elapsedMs: 200, activeMs: 140, wallSkewMs: 0 },
            history: { coverage: complete, settledCount: 2, settledStakeCents: 300,
                settledGrossCents: 200, settledNetCents: -100, spentCents: 100 },
            awareness: { enabled: true, resetStatus: 'none', elapsedMs: 200, activeMs: 140, spentCents: 100,
                reminder: { status: 'reached', threshold: 150 }, timeLimit: { status: 'reached', threshold: 200 },
                spendLimit: { status: 'reached', threshold: 100 }, cooldown: { status: 'ready', remainingMs: 0 } },
        })
        const oneMsEarlier = buildPersonalProtection({ ...awarenessInput, now: sample(299) })
        expect(oneMsEarlier.awareness.timeLimit.status).toBe('below')
        expect(oneMsEarlier.awareness.cooldown).toMatchObject({ status: 'cooling-down', remainingMs: 1 })
        const unknownReminder = buildPersonalProtection({ ...awarenessInput,
            preferences: { ...preferences, lastReminderAtMonotonicMs: undefined } })
        expect(unknownReminder.awareness.cooldown.status).toBe('unknown')
        for (const item of [result.awareness.reminder, result.awareness.timeLimit, result.awareness.spendLimit]) {
            expect(item.message).toMatch(/voluntary|optional|chosen|set/i)
            expect(item.message).not.toMatch(promotionalOrActionWording)
        }
    })

    it('reports wall clock changes without moving thresholds and freezes at an explicit session end', () => {
        const skewed = buildPersonalProtection({ ...awarenessInput, now: sample(300, 9000) })
        expect(skewed.session).toMatchObject({ elapsedMs: 200, activeMs: 140, wallSkewMs: -1300 })
        expect(skewed.awareness.timeLimit.status).toBe('reached')
        const backward = buildPersonalProtection({ ...awarenessInput, now: sample(99) })
        expect(backward.session.elapsedMs).toBeNull()
        expect(backward.awareness.timeLimit.status).toBe('unknown')
        expect(backward.awareness.spendLimit.status).toBe('unknown')
        const ended = buildPersonalProtection({ ...awarenessInput, now: sample(900),
            session: { ...fixtureSession, end: sample(250), activeIntervals: [{ start: sample(120), end: sample(180) }] } })
        expect(ended.session).toMatchObject({ status: 'ended', elapsedMs: 150, activeMs: 60 })
        expect(ended.history.settledNetCents).toBe(-100)
        expect(ended.awareness.spentCents).toBe(200)
        expect(ended.awareness.timeLimit.status).toBe('below')
    })

    it('resets awareness without changing past settled evidence or accepting a bad reset clock', () => {
        const before = buildPersonalProtection(awarenessInput)
        const reset = buildPersonalProtection({ ...awarenessInput, session: { ...fixtureSession, reset: sample(240) } })
        expect(reset.history).toEqual(before.history)
        expect(reset.session).toEqual(before.session)
        expect(reset.awareness).toMatchObject({ resetStatus: 'applied', elapsedMs: 60, activeMs: 60, spentCents: 0,
            reminder: { status: 'below' }, spendLimit: { status: 'below' }, cooldown: { status: 'ready', remainingMs: 0 } })
        const futureReset = buildPersonalProtection({ ...awarenessInput, session: { ...fixtureSession, reset: sample(301) } })
        expect(futureReset.history).toEqual(before.history)
        expect(futureReset.awareness).toMatchObject({ resetStatus: 'unknown', elapsedMs: null, spentCents: null,
            timeLimit: { status: 'unknown' }, spendLimit: { status: 'unknown' } })
    })

    it('coalesces repeat settlements and excludes a settlement exactly at the reset boundary only from awareness', () => {
        const boundaryLoss = settlement('reset-boundary', 240, 50, 0)
        const result = buildPersonalProtection({ ...awarenessInput,
            session: { ...fixtureSession, reset: sample(240) },
            settlements: [...awarenessInput.settlements.toReversed(), boundaryLoss, { ...boundaryLoss }],
        })
        expect(result.history).toMatchObject({ settledCount: 3, settledNetCents: -150, spentCents: 150 })
        expect(result.awareness).toMatchObject({ resetStatus: 'applied', spentCents: 0 })
        const conflicting = buildPersonalProtection({ ...awarenessInput,
            settlements: [boundaryLoss, { ...boundaryLoss, grossCents: 20 }],
        })
        expect(conflicting.history).toMatchObject({ coverage: 'corrupt', settledCount: null, settledNetCents: null })
        expect(conflicting.awareness.spendLimit.status).toBe('unknown')
    })

    it('does not change an accepted obligation when every voluntary threshold is reached', () => {
        const original = makeCut([debit('original-debit', 1, 'original-round', 125)])
        const before = reconcilePracticeCredits({ cut: original, coverage: complete, openingCents: 1000, closingCents: 875 })
        const result = buildPersonalProtection({ ...awarenessInput, preferences: { ...preferences,
            lastReminderAtMonotonicMs: 250 } })
        expect(result.awareness).toMatchObject({ reminder: { status: 'reached' }, timeLimit: { status: 'reached' },
            spendLimit: { status: 'reached' }, cooldown: { status: 'cooling-down' } })
        expect(original.rounds[0]).toMatchObject({ roundId: 'original-round',
            accepted: { eventId: 'original-debit', payload: { stakeCents: 125 } }, settled: null })
        expect(reconcilePracticeCredits({ cut: original, coverage: complete, openingCents: 1000, closingCents: 875 })).toEqual(before)
        const finished = makeCut([original.rounds[0].accepted, settle('original-gross', 2, 'original-round', 125, 250)])
        expect(reconcilePracticeCredits({ cut: finished, coverage: complete, openingCents: 1000, closingCents: 1125 }))
            .toMatchObject({ status: 'balanced', residualCents: 0, totals: { acceptedDebitCents: 125, committedGrossCents: 250 } })
    })

    it('has off defaults and opt-out, and distinguishes missing facts from an explicitly recorded zero', () => {
        expect(PERSONAL_PROTECTION_DEFAULTS).toMatchObject({ enabled: false, reminderAfterMs: null,
            timeLimitMs: null, spendLimitCents: null, cooldownMs: null })
        const defaults = buildPersonalProtection({})
        expect(defaults.session).toMatchObject({ status: 'absent', elapsedMs: null, activeMs: null })
        expect(defaults.awareness).toMatchObject({ enabled: false, reminder: { status: 'off' },
            timeLimit: { status: 'off' }, spendLimit: { status: 'off' }, cooldown: { status: 'off' } })
        const optedOut = buildPersonalProtection({ ...awarenessInput, preferences: { ...preferences, enabled: false } })
        expect(optedOut.awareness).toMatchObject({ enabled: false, reminder: { status: 'off' },
            timeLimit: { status: 'off' }, spendLimit: { status: 'off' }, cooldown: { status: 'off' } })
        expect(optedOut.history.settledNetCents).toBe(-100)
        const reminderOff = buildPersonalProtection({ ...awarenessInput,
            preferences: { ...preferences, reminderAfterMs: null } })
        expect(reminderOff.awareness).toMatchObject({ enabled: true, reminder: { status: 'off' },
            timeLimit: { status: 'reached' }, spendLimit: { status: 'reached' }, cooldown: { status: 'off' } })
        const unknown = buildPersonalProtection({ ...awarenessInput, session: { sessionId: 's1', start: sample(100) },
            settlements: [settlement('unknown-gross', 150, 200, null)] })
        expect(unknown.session.activeMs).toBeNull()
        expect(unknown.history.settledNetCents).toBeNull()
        expect(unknown.awareness.spendLimit.status).toBe('unknown')
        const partial = buildPersonalProtection({ ...awarenessInput, settlementCoverage: 'partial' })
        expect(partial.history.settledNetCents).toBeNull()
        const empty = buildPersonalProtection({ ...awarenessInput, settlements: [],
            session: { sessionId: 's1', start: sample(100), activeIntervals: [] } })
        expect(empty.session.activeMs).toBe(0)
        expect(empty.history).toMatchObject({ settledCount: 0, settledNetCents: 0, spentCents: 0 })
    })
})
