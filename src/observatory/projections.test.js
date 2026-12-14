import { describe, expect, it } from 'vitest'
import { OBSERVATORY_SCHEMA_VERSION, createObservatoryCut } from './index.js'
import { COMMIT_MILESTONES, RESULT_KINDS } from '../authority/resultContract.js'

const epoch = 'fixture-epoch-1'
const unknownClock = { kind: 'unknown', timestampMs: null }
const observedClock = { kind: 'legacy-wall', timestampMs: 1250 }

function row(source, eventId, payload, overrides = {}) {
    return {
        schemaVersion: 1, eventId, source, epoch: null, sequence: null, revision: null,
        clockProvenance: unknownClock, coverage: 'unknown', payload, ...overrides,
    }
}

function authority(eventId, payload, sequence = null, revision = 0) {
    return row('authority', eventId, payload, sequence === null ? {} : {
        epoch, sequence, revision, coverage: 'complete-within-cut',
        clockProvenance: { kind: 'synthetic', timestampMs: 42 },
    })
}

const stage = (id, seq = 0) => authority(id, { kind: 'committed', milestone: 'stage' }, seq)
const accepted = (id, roundId, stakeCents, seq = 1) => authority(id, { kind: 'committed', milestone: 'accepted-start', roundId, stakeCents }, seq)
const settled = (id, roundId, stakeCents, grossCents, seq = 2) => authority(id, { kind: 'committed', milestone: 'settled-result', roundId, stakeCents, grossCents }, seq, 1)
const wallet = (id, amountCents, coverage = 'capped') => row('legacy-wallet', id, { rowId: id, amountCents }, { clockProvenance: observedClock, coverage })
const game = (id, stakeCents, netCents) => row('legacy-game', id, { rowId: id, gameId: 'blackjack', stakeCents, netCents }, { clockProvenance: observedClock, coverage: 'partial' })
const diagnostic = (id, code = 'projection-failed') => row('diagnostic', id, { code })
const cut = (events, overrides = {}) => createObservatoryCut({ epoch, cutRevision: 6, events, ...overrides })
const ids = rows => rows.map(({ eventId }) => eventId)

describe('Observatory fixture projections v1', () => {
    it('preserves exactly the six authority kinds and four committed milestones', () => {
        const expectedKinds = ['committed', 'rejected', 'not-admitted', 'aborted', 'unknown', 'superseded']
        const expectedMilestones = ['stage', 'accepted-start', 'settled-result', 'command-final']
        expect(RESULT_KINDS).toEqual(expectedKinds)
        expect(COMMIT_MILESTONES).toEqual(expectedMilestones)
        const observed = cut([
            authority('a-rejected', { kind: 'rejected' }, 4, 1),
            authority('b-not-admitted', { kind: 'not-admitted' }),
            authority('c-aborted', { kind: 'aborted' }),
            authority('d-unknown', { kind: 'unknown' }),
            authority('e-superseded', { kind: 'superseded' }),
            authority('command', { kind: 'committed', milestone: 'command-final' }, 3, 1),
            settled('settled', 'r1', 250, 250), accepted('accepted', 'r1', 250), stage('stage'),
        ])
        expect(observed.schemaVersion).toBe(1)
        expect(OBSERVATORY_SCHEMA_VERSION).toBe(1)
        const facts = observed.streams.authority.map(event => event.payload)
        expect([...new Set(facts.map(fact => fact.kind))]).toEqual(expectedKinds)
        expect(facts.filter(fact => fact.kind === 'committed').map(fact => fact.milestone)).toEqual(expectedMilestones)
        expect(observed.rounds.map(round => [round.roundId, round.accepted?.eventId, round.settled?.eventId]))
            .toEqual([['r1', 'accepted', 'settled']])
    })

    it('does not turn a reported zero into missing data, or a missing terminal into zero', () => {
        const { rounds, streams } = cut([
            settled('loss', 'zero-gross', 400, 0),
            settled('unknown-gross', 'missing-gross', 250, null),
            accepted('open', 'missing-final', 250),
            accepted('unknown-stake', 'missing-stake', null),
            authority('unresolved', { kind: 'unknown' }),
            wallet('zero', 0), wallet('unknown', null, 'unknown'),
        ])
        const byId = Object.fromEntries(rounds.map(r => [r.roundId, r]))
        expect(byId['zero-gross'].settled.payload.grossCents).toBe(0)
        expect(byId['zero-gross'].accepted).toBeNull()
        expect(byId['missing-gross'].settled.payload.grossCents).toBeNull()
        expect(byId['missing-final'].settled).toBeNull()
        expect(byId['missing-stake'].accepted.payload.stakeCents).toBeNull()
        expect(streams.authority.at(-1).payload).toEqual({ kind: 'unknown' })
        expect(streams.legacyWallet.map(e => e.payload.amountCents)).toEqual([null, 0])
    })

    it('leaves partial streams unjoined even when ID, amount and wall time match', () => {
        const coin = 'same'
        const observed = cut([
            wallet(coin, -500), game(coin, 500, -500), diagnostic(coin),
            { ...accepted(coin, coin, 500), clockProvenance: observedClock },
        ])
        expect(observed.rounds).toEqual([{ roundId: coin, accepted: observed.streams.authority[0], settled: null }])
        expect(observed.streams.legacyWallet[0]).toMatchObject({ epoch: null, sequence: null, revision: null, coverage: 'capped' })
        expect(observed.streams.legacyGame[0]).toMatchObject({ epoch: null, sequence: null, revision: null, coverage: 'partial' })
        expect(observed.streams.diagnostics[0].payload).toEqual({ code: 'projection-failed' })
        expect(cut([wallet(coin, -500), game(coin, 500, -500), diagnostic(coin)]).rounds).toEqual([])
    })

    it.each(['stale', 'absent', 'corrupt', 'unsupported', 'unknown'])('preserves %s coverage without an ordered authority fact', coverage => {
        const event = wallet('coverage', null, coverage)
        const projected = cut([event]).streams.legacyWallet[0]
        expect(projected.coverage).toBe(coverage)
        expect(projected.payload.amountCents).toBeNull()
        expect(projected.sequence).toBeNull()
    })

    it('orders by sequence, then ID, not input order or display clocks, and coalesces exact deliveries', () => {
        const a = { ...stage('a', 1), clockProvenance: { kind: 'synthetic', timestampMs: 99 } }
        const b = { ...stage('b', 1), clockProvenance: { kind: 'synthetic', timestampMs: 0 } }
        const copy = { ...b, payload: { milestone: 'stage', kind: 'committed' } }
        const mixed = [wallet('b', -250), authority('unknown', { kind: 'unknown' }), b, stage('z', 0), a, copy, wallet('a', -250)]
        expect(ids(cut(mixed).page().rows)).toEqual(['z', 'a', 'b', 'unknown', 'a', 'b'])
        expect(cut([...mixed].reverse()).page().rows).toEqual(cut(mixed).page().rows)
    })

    it('rejects conflicting deliveries and different IDs claiming the same round milestone', () => {
        expect(() => cut([wallet('same', 0), wallet('same', null)])).toThrow()
        expect(() => cut([accepted('a', 'r', 5), accepted('b', 'r', 5)])).toThrow()
        expect(() => cut([settled('a', 'r', 5, 0), settled('b', 'r', 5, 0)])).toThrow()
        expect(() => cut([settled('a', 'r', 5, 0, 1), accepted('b', 'r', 5, 2)])).toThrow()
    })

    it('isolates epoch/reset cuts without borrowing older accepted or terminal facts', () => {
        const old = cut([accepted('open', 'r', 250)])
        const newEpoch = 'fixture-epoch-2'
        const afterReset = cut([{ ...settled('terminal', 'r', 250, 0), epoch: newEpoch, revision: 0 }], {
            epoch: newEpoch, cutRevision: 0,
        })
        expect(old.rounds[0].settled).toBeNull()
        expect(afterReset.rounds[0].accepted).toBeNull()
        expect(afterReset.rounds[0].settled.revision).toBe(0)
        expect(() => cut([accepted('old', 'r', 250)], { epoch: newEpoch })).toThrow()
        expect(() => cut([settled('later', 'r', 250, 0)], { cutRevision: 0 })).toThrow()
    })

    it('keeps an old cursor on its exact cut, despite later cuts and mutable input', () => {
        const mutable = { ...wallet('receipt', -125), clockProvenance: { ...observedClock } }
        const inputs = [mutable, stage('first')]
        const firstCut = cut(inputs)
        const firstPage = firstCut.page({ limit: 1 })
        const equivalentCut = cut(inputs)
        mutable.payload.amountCents = -999
        mutable.clockProvenance.timestampMs = 9876
        inputs.push(diagnostic('new'))
        const newerCut = cut(inputs, { cutRevision: 7 })
        expect(ids(firstPage.rows)).toEqual(['first'])
        expect(firstPage.cutRevision).toBe(6)
        expect(() => newerCut.page({ cursor: firstPage.nextCursor })).toThrow()
        expect(() => equivalentCut.page({ cursor: firstPage.nextCursor })).toThrow()
        const rest = firstCut.page({ limit: 1, cursor: firstPage.nextCursor })
        expect(rest.rows[0]).toMatchObject({ eventId: 'receipt', payload: { amountCents: -125 }, clockProvenance: { timestampMs: 1250 } })
        expect(rest).toMatchObject({ nextCursor: null, cutRevision: 6 })
        expect(firstCut.page({ cursor: firstPage.nextCursor })).toEqual(rest)
        expect(ids(newerCut.page().rows)).toEqual(['first', 'receipt', 'new'])
        expect(Object.isFrozen(rest.rows)).toBe(true)
        expect(Object.isFrozen(rest.rows[0].payload)).toBe(true)
        expect(Object.isFrozen(rest.rows[0].clockProvenance)).toBe(true)
        expect(Object.isFrozen(firstCut.streams.legacyWallet)).toBe(true)
    })

    it('bounds pagination and returns an empty cut without a cursor', () => {
        const events = Array.from({ length: 101 }, (_, sequence) => stage('event-' + sequence, sequence))
        const observed = cut(events)
        const first = observed.page({ limit: 100, cursor: null })
        expect(ids(first.rows)).toEqual(events.slice(0, 100).map(e => e.eventId))
        expect(observed.page({ limit: 100, cursor: first.nextCursor })).toMatchObject({ rows: [events[100]], nextCursor: null })
        expect(cut([]).page()).toEqual({ rows: [], nextCursor: null, cutRevision: 6 })
    })

    it.each([0, -1, 101, 1.5, NaN, Infinity, '1', null])('rejects invalid page limit %s', limit => {
        expect(() => cut([]).page({ limit })).toThrow()
    })

    it.each([[{}], [[]], ['foreign'], [1]])('rejects a fabricated cursor %j', cursor => {
        expect(() => cut([stage('one')]).page({ cursor })).toThrow()
    })

    it.each([
        ['future schema', { schemaVersion: 2 }], ['source not in union', { source: 'roll' }],
        ['durable missing epoch', { epoch: null }], ['negative sequence', { sequence: -1 }],
        ['unsafe revision', { revision: Number.MAX_SAFE_INTEGER + 1 }], ['missing durable sequence', { sequence: null }],
        ['unknown clock with zero', { clockProvenance: { kind: 'unknown', timestampMs: 0 } }],
        ['invalid clock time', { clockProvenance: { kind: 'synthetic', timestampMs: -1 } }],
        ['invalid coverage', { coverage: 'all-history' }], ['bad result kind', { payload: { kind: 'ok' } }],
        ['bad milestone', { payload: { kind: 'committed', milestone: 'started' } }],
        ['economics on rejection', { payload: { kind: 'rejected', grossCents: 0 } }],
        ['milestone on non-commit', { payload: { kind: 'rejected', milestone: 'stage' } }],
        ['unsafe cents', { payload: { kind: 'committed', milestone: 'accepted-start', roundId: 'r', stakeCents: 0.1 } }],
        ['hidden details', { payload: { kind: 'committed', milestone: 'stage', activeSeed: 'not-for-observatory' } }],
    ])('rejects malformed envelopes: %s', (_, overrides) => {
        expect(() => cut([{ ...stage('event'), ...overrides }])).toThrow()
    })

    it('rejects legacy promotion and diagnostic payloads with arbitrary detail', () => {
        expect(() => cut([wallet('legacy', 0, 'complete-within-cut')])).toThrow()
        expect(() => cut([{ ...wallet('legacy', 0), sequence: 0 }])).toThrow()
        expect(() => cut([diagnostic('diag', 'private detail')])).toThrow()
        expect(() => cut([row('diagnostic', 'diag', { code: 'projection-failed', rawRequest: {} })])).toThrow()
        expect(() => cut([{ ...authority('pending', { kind: 'unknown' }), epoch: 'another-epoch' }])).toThrow()
        expect(() => cut([{ ...authority('pending', { kind: 'unknown' }), revision: 0 }])).toThrow()
        expect(() => cut([], { cutRevision: -1 })).toThrow()
    })

    it('rejects accessor payloads without evaluating or leaking them', () => {
        let read = false
        const payload = { get kind() { read = true; return 'committed' }, milestone: 'stage' }
        expect(() => cut([{ ...stage('bad'), payload }])).toThrow()
        expect(read).toBe(false)
    })
})
