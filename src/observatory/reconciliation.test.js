import { describe, expect, it } from 'vitest'
import { createObservatoryCut, OBSERVATORY_METRIC_REGISTRY, reconcilePracticeCredits } from './index.js'

const epoch = 'fixture-epoch-a'
const cutRevision = 8
const complete = 'complete-within-cut'
const timestamp = { kind: 'legacy-wall', timestampMs: 4172 }
const maxCents = Number.MAX_SAFE_INTEGER

function row(source, eventId, payload, fields = {}) {
    return {
        schemaVersion: 1, source, eventId, payload, epoch: null, sequence: null, revision: null,
        clockProvenance: { kind: 'unknown', timestampMs: null }, coverage: 'unknown', ...fields,
    }
}

function authority(id, payload, sequence, fields = {}) {
    return row('authority', id, payload, sequence === null ? fields : {
        epoch, sequence, revision: sequence, coverage: complete, ...fields,
    })
}

const debit = (id, roundId, stakeCents, seq = 1, fields) => authority(id,
    { kind: 'committed', milestone: 'accepted-start', roundId, stakeCents }, seq, fields)
const gross = (id, roundId, stakeCents, grossCents, seq = 2, fields) => authority(id,
    { kind: 'committed', milestone: 'settled-result', roundId, stakeCents, grossCents }, seq, fields)
const command = (id, seq = 1, fields) => authority(id, { kind: 'committed', milestone: 'command-final' }, seq, fields)
const effect = (eventId, kind, amountCents) => ({
    epoch, cutRevision, eventId, kind, ...(amountCents !== undefined && { amountCents }),
})
const wallet = (id, amountCents, coverage) => row('legacy-wallet', id, { rowId: id, amountCents }, { clockProvenance: timestamp, coverage })
const game = (id, stakeCents, netCents, coverage) => row('legacy-game', id,
    { rowId: id, gameId: 'blackjack', stakeCents, netCents }, { clockProvenance: timestamp, coverage })
const makeCut = (events, overrides) => createObservatoryCut({ epoch, cutRevision, events, ...overrides })
const reconcile = (events, openingCents, closingCents, overrides) => reconcilePracticeCredits({
    cut: makeCut(events), openingCents, closingCents, coverage: complete, ...overrides,
})

const noEffects = {
    grantCents: 0, adjustmentCents: 0, acceptedDebitCents: 0, committedGrossCents: 0, authorizedReversalCents: 0,
}

describe('Synthetic Observatory practice-credit reconciliation', () => {
    it('uses supplied split/Double and insurance aggregates, never a payout calculation', () => {
        // OBS-01 literals: 10,000 + 1,000 - 3,200 + 6,000 = 13,800;
        // add a separately supplied insurance obligation (1,500 accepted, 1,500 gross).
        const result = reconcile([
            command('promotion'), debit('take-a', 'split-double', 3200, 2), gross('return-a', 'split-double', 3200, 6000, 3),
            debit('take-b', 'insurance', 1500, 4), gross('return-b', 'insurance', 1500, 1500, 5),
        ], 10000, 13800, { commandEffects: [effect('promotion', 'grant', 1000)] })
        expect(result).toEqual({
            scope: 'authority-cut', epoch: 'fixture-epoch-a', cutRevision: 8, coverage: 'complete-within-cut',
            openingCents: 10000, closingCents: 13800,
            totals: { grantCents: 1000, adjustmentCents: 0, acceptedDebitCents: 4700, committedGrossCents: 7500, authorizedReversalCents: 0 },
            expectedClosingCents: 13800, residualCents: 0, status: 'balanced', legacyStatus: null,
        })
    })

    it('reconciles a win, an explicit zero return, and a push; ignores settlement stake when totaling debits', () => {
        const result = reconcile([
            debit('stake-w', 'win', 125, 1), gross('gross-w', 'win', 125, 275, 2),
            debit('stake-l', 'loss', 200, 3), gross('gross-l', 'loss', 200, 0, 4),
            debit('stake-p', 'push', 125, 5), gross('gross-p', 'push', null, 125, 6),
        ], 5000, 4950)
        expect(result).toMatchObject({ status: 'balanced', expectedClosingCents: 4950, residualCents: 0,
            totals: { ...noEffects, acceptedDebitCents: 450, committedGrossCents: 400 },
        })
    })

    it('counts a known open debit without requiring a result; does not invent an unmatched settlement debit', () => {
        expect(reconcile([debit('take', 'open', 800)], 13800, 13000)).toMatchObject({
            status: 'balanced', residualCents: 0, totals: { ...noEffects, acceptedDebitCents: 800 },
        })
        // The gross alone would also explain 1,200 if the debit were before the opening.
        // There is no in-cut fact proving that, or a standalone atomic debit adapter.
        expect(reconcile([gross('return', 'unmatched', 100, 300)], 900, 1200)).toMatchObject({
            status: 'incomplete', totals: null, expectedClosingCents: null, residualCents: null,
        })
    })

    it('keeps grants, signed adjustments, and signed authorized reversals separate across reordered exact replay', () => {
        const debitRow = debit('take', 'win', 275, 2)
        const grantRow = command('promo')
        const grant = effect('promo', 'grant', 250)
        const events = [grantRow, debitRow, gross('return', 'win', 275, 510, 3),
            command('adjust-up', 4), command('adjust-down', 5), command('reversal-up', 6), command('reversal-down', 7)]
        const effects = [grant, effect('adjust-up', 'adjustment', 12), effect('adjust-down', 'adjustment', -47),
            effect('reversal-up', 'reversal', 63), effect('reversal-down', 'reversal', -10)]
        const expected = {
            status: 'balanced', expectedClosingCents: 1753, residualCents: 0,
            totals: { grantCents: 250, adjustmentCents: -35, acceptedDebitCents: 275, committedGrossCents: 510, authorizedReversalCents: 53 },
        }
        expect(reconcile(events, 1250, 1753, { commandEffects: effects })).toMatchObject(expected)
        expect(reconcile([
            ...events.toReversed(), { ...grantRow, payload: { milestone: 'command-final', kind: 'committed' } }, { ...debitRow },
        ], 1250, 1753, { commandEffects: [{ ...grant }, ...effects.toReversed()] })).toMatchObject(expected)
        expect(() => reconcile([...events, debit('take', 'win', 276, 2)], 1250, 1753, { commandEffects: effects }))
            .toThrow(/conflicting.*event identity/i)
        expect(() => reconcile(events, 1250, 1753, { commandEffects: [...effects, effect('promo', 'grant', 251)] }))
            .toThrow(/conflicting.*command effect/i)
        expect(() => reconcile(events, 1250, 1753, { commandEffects: [...effects, effect('promo', 'adjustment', 250)] }))
            .toThrow(/conflicting.*command effect/i)
    })

    it('starts independent wallet boundaries at replacement, even when a committed event ID repeats', () => {
        const repeatId = 'resettable-id'
        const oldEffect = effect(repeatId, 'grant', 1000)
        expect(reconcile([command(repeatId), debit('old-open', 'r', 800, 2)], 10000, 10200, { commandEffects: [oldEffect] }))
            .toMatchObject({ epoch, cutRevision: 8, status: 'balanced', expectedClosingCents: 10200 })
        const newEpoch = 'fixture-epoch-reset'
        const newScope = { epoch: newEpoch, cutRevision: 0 }
        const firstRevision = { epoch: newEpoch, revision: 0 }
        const newInput = {
            cut: makeCut([
                command(repeatId, 0, firstRevision), debit('take', 'r', 125, 1, firstRevision),
                gross('return', 'r', 125, 275, 2, firstRevision),
            ], newScope), openingCents: 5000, closingCents: 5150, coverage: complete,
        }
        expect(reconcilePracticeCredits({ ...newInput, commandEffects: [{ ...newScope, eventId: repeatId, kind: 'none' }] }))
            .toMatchObject({ epoch: 'fixture-epoch-reset', cutRevision: 0, status: 'balanced', expectedClosingCents: 5150,
                totals: { ...noEffects, acceptedDebitCents: 125, committedGrossCents: 275 },
            })
        // Same ID and target cut revision do not excuse foreign epoch evidence.
        expect(() => reconcilePracticeCredits({ ...newInput, commandEffects: [{ ...oldEffect, cutRevision: 0 }] }))
            .toThrow(/foreign.*command effect/i)
        expect(() => reconcile([command(repeatId)], 0, 1000, { commandEffects: [{ ...oldEffect, cutRevision: 7 }] }))
            .toThrow(/foreign.*command effect/i)
    })

    it('ignores non-effect milestones and refusals, but unresolved authority blocks a claimed complete wallet cut', () => {
        const events = [authority('registered', { kind: 'committed', milestone: 'stage' }, 1),
            authority('denied', { kind: 'rejected' }, 2, { coverage: 'partial' }),
            authority('no-attempt', { kind: 'not-admitted' }, null),
            authority('aborted', { kind: 'aborted' }, null), authority('superseded', { kind: 'superseded' }, null), command('noop', 3)]
        const annotations = { commandEffects: [effect('noop', 'none'), effect('noop', 'none', 0)] }
        expect(reconcile(events, 1000, 1000, annotations)).toMatchObject({ status: 'balanced', totals: noEffects, residualCents: 0 })
        expect(reconcile([...events, authority('unresolved', { kind: 'unknown' }, null)], 1000, 1000, annotations))
            .toMatchObject({ status: 'incomplete', totals: null, expectedClosingCents: null, residualCents: null })
    })

    it.each(['unknown', 'partial', 'capped', 'stale', 'absent', 'corrupt', 'unsupported', undefined])(
        'does not treat %s source coverage as complete, even with matching inputs', coverage => {
            expect(reconcile([debit('take', 'r', 100)], 100, 0, { coverage })).toMatchObject({
                status: 'incomplete', totals: null, expectedClosingCents: null, residualCents: null,
            })
        },
    )

    it('distinguishes observed zero from an absent opening or closing boundary', () => {
        const input = { cut: makeCut([]), coverage: complete }
        expect(reconcilePracticeCredits({ ...input, openingCents: 0, closingCents: 0 })).toMatchObject({
            status: 'balanced', totals: noEffects, openingCents: 0, closingCents: 0, expectedClosingCents: 0, residualCents: 0,
        })
        expect(reconcilePracticeCredits({ ...input, closingCents: 0 })).toMatchObject({
            status: 'incomplete', openingCents: null, closingCents: 0, expectedClosingCents: null, residualCents: null,
        })
        expect(reconcilePracticeCredits({ ...input, openingCents: 0, closingCents: null })).toMatchObject({
            status: 'incomplete', openingCents: 0, closingCents: null, expectedClosingCents: 0, residualCents: null,
        })
    })

    it.each([
        ['unknown accepted stake', [debit('take', 'r', null)], []],
        ['unknown committed gross', [debit('take', 'r', 100), gross('return', 'r', 100, null)], []],
        ['stale accepted stake', [debit('take', 'r', 100, 1, { coverage: 'stale' })], []],
        ['partial committed gross', [debit('take', 'r', 100), gross('return', 'r', 100, 100, 2, { coverage: 'partial' })], []],
        ['unclassified command', [command('refund')], []],
        ['unknown command amount', [command('refund')], [effect('refund', 'reversal', null)]],
        ['stale command', [command('refund', 1, { coverage: 'stale' })], [effect('refund', 'reversal', 100)]],
    ])('requires complete needed evidence: %s', (_, events, commandEffects) => {
        expect(reconcile(events, 100, 100, { commandEffects })).toMatchObject({
            status: 'incomplete', totals: null, expectedClosingCents: null, residualCents: null,
        })
    })

    it('rejects fabricated effects even on incomplete cuts and for IDs on any other event kind or stream', () => {
        const events = [wallet('legacy', 200, 'stale'), command('valid'), debit('take', 'r', 200, 2),
            gross('return', 'r', 200, 200, 3), authority('stage', { kind: 'committed', milestone: 'stage' }, 4),
            authority('denied', { kind: 'rejected' }, 5), authority('unknown-attempt', { kind: 'unknown' }, null)]
        for (const id of ['missing', 'legacy', 'take', 'return', 'stage', 'denied', 'unknown-attempt']) {
            expect(() => reconcile(events, null, null, { coverage: 'partial', commandEffects: [effect(id, 'grant', 200)] }))
                .toThrow(/lacks a committed command-final/i)
        }
    })

    it('rejects malformed command annotations and cents instead of coercing or rounding', () => {
        const events = [command('cmd')]
        for (const invalid of [
            null, {}, effect('cmd', 'grant'), effect('cmd', 'grant', -1), effect('cmd', 'grant', 1.5),
            effect('cmd', 'adjustment', '1'), effect('cmd', 'reversal', Number.MIN_SAFE_INTEGER - 1), effect('cmd', 'return', 1),
            effect('cmd', 'none', 2), effect('cmd', 'none', null), { ...effect('cmd', 'grant', 1), revision: 1 },
        ]) {
            expect(() => reconcile(events, 0, 0, { commandEffects: [invalid] })).toThrow(TypeError)
        }
        expect(() => reconcile(events, 0, 0, { commandEffects: null })).toThrow(TypeError)
        expect(() => reconcile([], 0, 0, { coverage: 'complete' })).toThrow(TypeError)
        for (const invalid of [-1, 1.5, '100', NaN, Infinity, maxCents + 1]) {
            expect(() => reconcile([], invalid, 0)).toThrow(TypeError)
            expect(() => reconcile([], 0, invalid)).toThrow(TypeError)
        }
        expect(() => reconcile([debit('bad-stake', 'r', 0.25)], 100, 100)).toThrow(TypeError)
        expect(() => reconcile([gross('bad-gross', 'r', 1, maxCents + 1)], 100, 100)).toThrow(TypeError)
    })

    it('keeps arithmetic exact near the safe integer boundary and rejects unrepresentable results', () => {
        expect(reconcile([debit('safe-debit', 'r', 2), command('safe-grant', 2)], maxCents, maxCents, {
            commandEffects: [effect('safe-grant', 'grant', 2)],
        })).toMatchObject({ status: 'balanced', expectedClosingCents: 9007199254740991, residualCents: 0 })
        expect(() => reconcile([
            debit('max-debit', 'r', maxCents), gross('max-return', 'r', maxCents, maxCents), debit('extra-debit', 'r2', 1, 3),
        ], maxCents, maxCents - 1)).toThrow(RangeError)
        expect(() => reconcile([command('extra')], maxCents, maxCents, { commandEffects: [effect('extra', 'grant', 1)] }))
            .toThrow(RangeError)
        expect(() => reconcile([debit('deduct', 'r', 2)], 0, maxCents)).toThrow(RangeError)
    })

    it.each([
        ['matching capped wallet row', [wallet('same', -500, 'capped')]],
        ['matching stale game row', [game('same', 500, -500, 'stale')]],
        ['unknown amounts and observed legacy zero', [wallet('unknown', null, 'unknown'), game('zero', 0, 0, 'partial')]],
    ])('never offsets an authority residual with %s', (_, legacyRows) => {
        const accepted = debit('same', 'same', 500, 1, { clockProvenance: timestamp })
        // The legacy ID, wall time and amounts can match, but they have no authority epoch.
        expect(reconcile([accepted, ...legacyRows], 2000, 1000)).toMatchObject({
            epoch, status: 'unexplained', expectedClosingCents: 1500, residualCents: -500, legacyStatus: 'legacy-unjoined',
        })
        expect(reconcile([accepted, ...legacyRows], 2000, 1750)).toMatchObject({
            status: 'unexplained', residualCents: 250, legacyStatus: 'legacy-unjoined',
        })
        expect(reconcile(legacyRows, 2000, 2000, { coverage: 'unknown' })).toMatchObject({
            status: 'incomplete', residualCents: null, legacyStatus: 'legacy-unjoined',
        })
    })

    it('publishes a cut-level residual in practice-credit cents with no ratio denominator', () => {
        expect(OBSERVATORY_METRIC_REGISTRY.residual).toMatchObject({
            unit: 'practice-gc-cent', source: 'authority-cut-with-wallet-facts', denominator: null,
        })
    })
})
