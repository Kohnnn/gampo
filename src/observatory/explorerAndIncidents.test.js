import { describe, expect, it } from 'vitest'
import { buildBlackjackExplorer, classifyIntegrityIncidents, createObservatoryCut } from './index.js'

const epoch = 'fixture-epoch'
const cutRevision = 20
const complete = 'complete-within-cut'
const unknownClock = { kind: 'unknown', timestampMs: null }
const clock = timestampMs => ({ kind: 'synthetic', timestampMs })
const card = (rank, suit) => ({ rank, suit })

function event(source, eventId, payload, fields = {}) {
    return { schemaVersion: 1, eventId, source, payload, epoch: null, sequence: null, revision: null,
        coverage: 'unknown', clockProvenance: unknownClock, ...fields }
}

function authority(eventId, payload, sequence = null, fields = {}) {
    return event('authority', eventId, payload, { epoch, sequence, revision: sequence,
        ...(sequence !== null && { coverage: complete }), ...fields })
}

const stage = (id, sequence, fields) => authority(id, { kind: 'committed', milestone: 'stage' }, sequence, fields)
const accept = (id, roundId, stakeCents, sequence = 1) => authority(id,
    { kind: 'committed', milestone: 'accepted-start', roundId, stakeCents }, sequence)
const settle = (id, roundId, stakeCents, grossCents, sequence = 2) => authority(id,
    { kind: 'committed', milestone: 'settled-result', roundId, stakeCents, grossCents }, sequence)
const diagnostic = (id, timestampMs) => event('diagnostic', id, { code: 'projection-failed' },
    { clockProvenance: clock(timestampMs) })
const link = (eventId, roundId, fields = {}) => ({ epoch, cutRevision, source: 'authority', eventId, roundId, ...fields })
const balances = (openingCents, closingCents) => ({ openingCents, closingCents, coverage: complete })
const cut = (events, scope = {}) => createObservatoryCut({ epoch, cutRevision, events, ...scope })
const project = (events, annotations = [], reconciliation = {}, scope) => buildBlackjackExplorer({
    cut: cut(events, scope), annotations, reconciliation,
})
const fault = (kind, factId, fields = {}) => ({ epoch, cutRevision, roundId: null, operationId: null, kind, factId,
    certainty: 'confirmed', observedAtMs: null, ...fields })
const codes = incidents => incidents.map(incident => incident.code)
const findCode = (incidents, code) => incidents.find(incident => incident.code === code)

const singleHands = [
    { label: 'natural', action: 'deal', natural: true, stake: 1000, gross: 2500, close: 11500,
        cards: [card('A', 'S'), card('K', 'D')], dealer: [card('6', 'C'), card('Q', 'H')] },
    { label: 'win', action: 'hit', natural: false, stake: 500, gross: 1000, close: 10500,
        cards: [card('8', 'D'), card('7', 'S'), card('4', 'H')], dealer: [card('A', 'C'), card('6', 'H')] },
    { label: 'loss', action: 'stand', natural: false, stake: 650, gross: 0, close: 9350,
        cards: [card('K', 'D'), card('7', 'C')], dealer: [card('J', 'H'), card('Q', 'S')] },
    { label: 'push', action: 'stand', natural: false, stake: 750, gross: 750, close: 10000,
        cards: [card('K', 'C'), card('8', 'S')], dealer: [card('Q', 'H'), card('8', 'D')] },
    { label: 'surrender', action: 'surrender', natural: false, stake: 500, gross: 250, close: 9750,
        cards: [card('10', 'H'), card('6', 'D')], dealer: [card('K', 'S')], noDealerPhase: true },
]

function naturalDue(annotations = {}, eventFields = {}) {
    return project([
        accept('natural-debit', 'natural-round', 1000), stage('natural-due', 2, eventFields),
    ], [link('natural-due', 'natural-round', { phase: 'settlement-due', operationId: 'finish-natural',
        details: { natural: true, dueCents: 2500 }, ...annotations })], balances(10000, 9000))
}

function settledRound() {
    return project([
        accept('taken', 'settled-round', 1000), settle('finished', 'settled-round', 1000, 2500),
    ], [link('finished', 'settled-round', { operationId: 'settle-op', creditRecordId: 'gross-receipt' })], balances(10000, 11500))
}

describe('Blackjack explorer over retained synthetic facts', () => {
    it.each(singleHands)('renders $label as a public hand outcome, not a wallet inference', ({
        label, action, natural, stake, gross, close, cards, dealer, noDealerPhase,
    }) => {
        const rules = { decks: 4, dealerHitsSoft17: false }
        const explorer = project([
            settle('result', 'round-1', stake, gross, 5), ...(!noDealerPhase ? [stage('dealer', 4)] : []),
            stage('action', 3), accept('opening', 'round-1', stake, 2),
        ], [
            link('result', 'round-1', { operationId: 'finish-op', handId: 'main-hand', creditRecordId: 'credit-result',
                details: { handResult: label, handStakeCents: stake, handGrossCents: gross, natural } }),
            link('action', 'round-1', { phase: 'player-action', operationId: 'main-op', handId: 'main-hand',
                details: { action, rules, playerCards: cards, dealerPublicCards: [dealer[0]] } }),
            ...(!noDealerPhase ? [link('dealer', 'round-1', { phase: 'dealer-phase', details: { dealerPublicCards: dealer } })] : []),
        ], balances(10000, close))
        expect(explorer.rounds).toMatchObject([{
            roundId: 'round-1', disposition: 'settled', acceptedStakeCents: stake, committedGrossCents: gross,
            replayStatus: 'unavailable',
            timeline: [
                { eventId: 'opening', phase: 'accepted-start', operationId: null, handId: null, creditRecordId: null,
                    sequence: 2, revision: 2, details: null },
                { phase: 'player-action', operationId: 'main-op', handId: 'main-hand',
                    details: { action, rules, playerCards: cards, dealerPublicCards: [dealer[0]] } },
                ...(!noDealerPhase ? [{ phase: 'dealer-phase', details: { dealerPublicCards: dealer } }] : []),
                { eventId: 'result', phase: 'committed-terminal', operationId: 'finish-op', handId: 'main-hand',
                    creditRecordId: 'credit-result', details: { handResult: label, handStakeCents: stake, handGrossCents: gross, natural } },
            ],
        }])
        expect(explorer.reconciliation).toMatchObject({ status: 'balanced', residualCents: 0, expectedClosingCents: close,
            totals: { acceptedDebitCents: stake, committedGrossCents: gross } })
    })

    it('keeps Split and Double hand identities and H17 dealer reveals in sequence, apart from diagnostic timing', () => {
        const reveal = [card('A', 'D'), card('6', 'C'), card('3', 'S')]
        const explorer = project([
            settle('final', 'split-round', 1500, 2500, 12), diagnostic('late-render-block', 14),
            stage('split', 5, { clockProvenance: clock(110) }),
            accept('debit', 'split-round', 1500, 4), stage('admitted', 3, { clockProvenance: clock(500) }),
            stage('requested', 2, { clockProvenance: clock(900) }),
            stage('stand', 7), stage('double', 6, { clockProvenance: clock(30) }), stage('dealer', 8),
            stage('hand-a-result', 9), stage('hand-b-result', 10), stage('due', 11),
        ], [
            link('late-render-block', 'split-round', { source: 'diagnostic', phase: 'blocked', operationId: 'render-op',
                creditRecordId: 'uncommitted-receipt', handId: 'uncommitted-hand', details: { handGrossCents: 9000 } }),
            link('requested', 'split-round', { phase: 'requested', operationId: 'deal-op' }),
            link('admitted', 'split-round', { phase: 'admitted', operationId: 'deal-op', details: {
                action: 'deal', rules: { decks: 6, dealerHitsSoft17: true }, playerCards: [card('8', 'H'), card('8', 'S')],
                dealerPublicCards: [card('A', 'D')],
            } }),
            link('split', 'split-round', { phase: 'player-action', operationId: 'split-op', details: { action: 'split' } }),
            link('double', 'split-round', { phase: 'player-action', handId: 'left-hand', operationId: 'double-op',
                details: { action: 'double', playerCards: [card('8', 'H'), card('2', 'C'), card('A', 'H')] } }),
            link('stand', 'split-round', { phase: 'player-action', handId: 'right-hand', operationId: 'stand-op',
                details: { action: 'stand', playerCards: [card('8', 'S'), card('Q', 'D'), card('2', 'D')] } }),
            link('dealer', 'split-round', { phase: 'dealer-phase', details: { dealerPublicCards: reveal } }),
            link('hand-a-result', 'split-round', { phase: 'settlement-due', handId: 'left-hand',
                details: { handResult: 'win', handStakeCents: 1000, handGrossCents: 2000 } }),
            link('hand-b-result', 'split-round', { phase: 'settlement-due', handId: 'right-hand',
                details: { handResult: 'push', handStakeCents: 500, handGrossCents: 500 } }),
            link('due', 'split-round', { phase: 'settlement-due', operationId: 'settle-op', details: { dueCents: 2500 } }),
            link('final', 'split-round', { operationId: 'settle-op', creditRecordId: 'gross-receipt' }),
        ], balances(10000, 11000))
        const [round] = explorer.rounds
        expect(round).toMatchObject({ disposition: 'settled', acceptedStakeCents: 1500, committedGrossCents: 2500, determinedDueCents: null })
        expect(round.timeline.find(entry => entry.eventId === 'due').details.dueCents).toBe(2500)
        expect(round.timeline.map(entry => [entry.eventId, entry.sequence, entry.phase])).toEqual([
            ['requested', 2, 'requested'], ['admitted', 3, 'admitted'], ['debit', 4, 'accepted-start'],
            ['split', 5, 'player-action'], ['double', 6, 'player-action'], ['stand', 7, 'player-action'],
            ['dealer', 8, 'dealer-phase'], ['hand-a-result', 9, 'settlement-due'],
            ['hand-b-result', 10, 'settlement-due'], ['due', 11, 'settlement-due'], ['final', 12, 'committed-terminal'],
        ])
        expect(round.timeline[0].clockProvenance).toEqual(clock(900))
        expect(round.timeline[4]).toMatchObject({ handId: 'left-hand', operationId: 'double-op',
            clockProvenance: clock(30), details: { action: 'double' } })
        expect(round.timeline[6].details.dealerPublicCards).toEqual(reveal)
        expect(round.timeline.slice(7, 9)).toMatchObject([
            { handId: 'left-hand', details: { handResult: 'win', handStakeCents: 1000, handGrossCents: 2000 } },
            { handId: 'right-hand', details: { handResult: 'push', handStakeCents: 500, handGrossCents: 500 } },
        ])
        expect(round.timeline.at(-1)).toMatchObject({ creditRecordId: 'gross-receipt', operationId: 'settle-op' })
        expect(round.diagnosticTiming).toEqual([{ eventId: 'late-render-block', operationId: 'render-op',
            phase: 'blocked', clockProvenance: clock(14) }])
        expect(explorer.reconciliation).toMatchObject({ status: 'balanced', expectedClosingCents: 11000, residualCents: 0,
            totals: { acceptedDebitCents: 1500, committedGrossCents: 2500 } })
    })

    it.each([
        { action: 'insurance-accept', stake: 1500, sideStake: 500, sideGross: 1500, close: 10000 },
        { action: 'insurance-decline', stake: 1000, sideStake: 0, sideGross: 0, close: 9000 },
    ])('keeps the $action side fact separate from the losing main hand and the aggregate wallet', ({
        action, stake, sideStake, sideGross, close,
    }) => {
        const explorer = project([
            accept('debit', 'insured-round', stake), stage('side-choice', 2), stage('reveal', 3),
            settle('final', 'insured-round', stake, sideGross, 4),
        ], [
            link('side-choice', 'insured-round', { phase: 'player-action', operationId: 'side-op',
                details: { action, sideStakeCents: sideStake, dealerPublicCards: [card('A', 'H')] } }),
            link('reveal', 'insured-round', { phase: 'dealer-phase', details: { dealerPublicCards: [card('A', 'H'), card('K', 'S')] } }),
            link('final', 'insured-round', { handId: 'main-hand', details: { handResult: 'loss', handStakeCents: 1000,
                handGrossCents: 0, sideStakeCents: sideStake, sideGrossCents: sideGross } }),
        ], balances(10000, close))
        const [round] = explorer.rounds
        expect(round).toMatchObject({ acceptedStakeCents: stake, committedGrossCents: sideGross, disposition: 'settled' })
        expect(round.timeline[1]).toMatchObject({ operationId: 'side-op', details: { action, sideStakeCents: sideStake } })
        expect(round.timeline.at(-1)).toMatchObject({ handId: 'main-hand', details: {
            handResult: 'loss', handGrossCents: 0, sideStakeCents: sideStake, sideGrossCents: sideGross,
        } })
        expect(explorer.reconciliation).toMatchObject({ expectedClosingCents: close, residualCents: 0,
            totals: { acceptedDebitCents: stake, committedGrossCents: sideGross } })
    })

    it('does not join a coincident legacy row, an unnamed authority round, or an epoch-null fact', () => {
        const coincidentClock = { kind: 'legacy-wall', timestampMs: 50 }
        const accepted = { ...accept('same', 'named-round', 500), clockProvenance: coincidentClock }
        const events = [accepted,
            event('legacy-wallet', 'same', { rowId: 'same', amountCents: -500 }, { coverage: 'unknown', clockProvenance: coincidentClock }),
            event('legacy-game', 'same', { rowId: 'same', gameId: 'blackjack', stakeCents: 500, netCents: 0 },
                { coverage: 'stale', clockProvenance: coincidentClock }),
            settle('other-final', 'unnamed-round', 500, 500, 2),
            authority('unscoped-unknown', { kind: 'unknown' }, null, { epoch: null }), diagnostic('timing-only', 50),
        ]
        const explorer = project(events, [link('same', 'named-round'),
            link('timing-only', 'unnamed-round', { source: 'diagnostic', phase: 'settlement-due' })])
        expect(explorer.rounds.find(round => round.roundId === 'named-round')).toMatchObject({
            disposition: 'unknown', acceptedStakeCents: 500, committedGrossCents: null, determinedDueCents: null,
            timeline: [{ eventId: 'same', phase: 'accepted-start' }],
        })
        expect(explorer.rounds.some(round => round.timeline.some(entry => entry.eventId === 'other-final'))).toBe(false)
        expect(explorer.unlinkedAuthority).toMatchObject([
            { eventId: 'other-final', epoch, payload: { milestone: 'settled-result', grossCents: 500 } },
            { eventId: 'unscoped-unknown', epoch: null, payload: { kind: 'unknown' } },
        ])
        expect(explorer.legacyStatus).toBe('legacy-unjoined')
        expect(explorer.reconciliation).toMatchObject({ status: 'incomplete', totals: null, residualCents: null })
        expect(codes(classifyIntegrityIncidents({ explorer }))).toContain('COVERAGE_GAP')
    })

    it.each([
        ['a foreign epoch', link('debit', 'actual-round', { epoch: 'replacement' })],
        ['a stale cut revision', link('debit', 'actual-round', { cutRevision: 19 })],
        ['a different round', link('debit', 'different-round')],
        ['an unknown event', link('missing-event', 'actual-round')],
        ['the wrong stream', link('diagnostic-only', 'actual-round')],
        ['an epoch-null source', link('unscoped-result', 'actual-round')],
    ])('fails closed on an annotation citing %s', (_, annotation) => {
        const events = [accept('debit', 'actual-round', 500), diagnostic('diagnostic-only', 50),
            authority('unscoped-result', { kind: 'unknown' }, null, { epoch: null })]
        expect(() => project(events, [annotation])).toThrow(TypeError)
    })

    it('sorts explicitly nominated rounds by identity and keeps other round milestones unlinked', () => {
        const explorer = project([
            accept('z-debit', 'z-round', 225), settle('z-final', 'z-round', 225, 450),
            accept('other-debit', 'other-round', 90, 3), accept('a-debit', 'a-round', 325, 4),
        ], [link('z-final', 'z-round'), link('a-debit', 'a-round')], balances(10000, 9810))
        expect(explorer.rounds.map(round => [round.roundId, round.timeline.map(entry => entry.eventId)])).toEqual([
            ['a-round', ['a-debit']], ['z-round', ['z-debit', 'z-final']],
        ])
        expect(explorer.unlinkedAuthority.map(entry => entry.eventId)).toEqual(['other-debit'])
        expect(explorer.reconciliation).toMatchObject({ status: 'balanced', expectedClosingCents: 9810,
            totals: { acceptedDebitCents: 640, committedGrossCents: 450 } })
    })

    it.each([
        ['a seed', { activeSeed: 'fixture-private-marker' }],
        ['a hole-card field', { dealerHoleCard: card('A', 'C') }],
        ['an extra card field', { playerCards: [{ rank: '8', suit: 'H', privateId: 'fixture-private-marker' }] }],
        ['a second dealer card before reveal', { dealerPublicCards: [card('6', 'H'), card('Q', 'C')] }],
    ])('rejects %s without echoing private values', (_, details) => {
        const read = () => project([stage('action', 1)], [link('action', 'round-1', { phase: 'player-action', details })])
        expect(read).toThrow(TypeError)
        expect(read).not.toThrow(/fixture-private-marker|activeSeed|dealerHoleCard|privateId/)
    })

    it('does not disclose dealer cards on a purported reveal before durable acceptance', () => {
        const events = [stage('first', 1), accept('debit', 'round-1', 500, 2)]
        for (const phase of ['dealer-phase', 'settlement-due']) {
            expect(() => project(events, [link('first', 'round-1', { phase, details: {
                dealerPublicCards: [card('6', 'H'), card('Q', 'C')],
            } })])).toThrow(/dealer cards are not public/i)
        }
    })

    it('rejects accessors without reading their values', () => {
        let reads = 0
        const details = { get playerCards() { reads++; return [card('A', 'S')] } }
        expect(() => project([stage('action', 1)], [link('action', 'round-1', { phase: 'player-action', details })])).toThrow(TypeError)
        expect(reads).toBe(0)
    })

    it('preserves synthetic parity with observation off, on, and after recreating the same delivered fixture', () => {
        // Fixed retained facts and a bounded counter, not a deal, RNG call, or product replay.
        const fixture = {
            wallet: balances(10000, 11500), rngCounter: 48,
            events: [accept('take', 'natural-round', 1000), stage('shown', 2), settle('return', 'natural-round', 1000, 2500, 3)],
            annotations: [link('shown', 'natural-round', { phase: 'dealer-phase', details: {
                playerCards: [card('A', 'H'), card('Q', 'D')], dealerPublicCards: [card('9', 'C'), card('7', 'S')],
                rules: { decks: 2, dealerHitsSoft17: false },
            } }), link('return', 'natural-round', { operationId: 'finish-op', creditRecordId: 'receipt-1',
                details: { handResult: 'natural', handStakeCents: 1000, handGrossCents: 2500 } })],
        }
        const off = structuredClone(fixture)
        const observer = ({ events, annotations, wallet }) => {
            const explorer = project(events, annotations, wallet)
            return { explorer, incidents: classifyIntegrityIncidents({ explorer }) }
        }
        const on = observer(fixture)
        const recreated = JSON.parse(JSON.stringify(off))
        recreated.events = [...recreated.events.toReversed(), structuredClone(off.events[2])]
        recreated.annotations = [...recreated.annotations.toReversed(), structuredClone(off.annotations[1])]
        expect(observer(recreated)).toEqual(on)
        expect(fixture).toEqual(off)
        expect(fixture.rngCounter).toBe(48)
        expect(on.explorer.reconciliation).toMatchObject({ openingCents: 10000, closingCents: 11500, residualCents: 0,
            totals: { acceptedDebitCents: 1000, committedGrossCents: 2500 } })
        const [round] = on.explorer.rounds
        expect(round).toMatchObject({ disposition: 'settled', replayStatus: 'unavailable', timeline: [
            { eventId: 'take', phase: 'accepted-start' },
            { eventId: 'shown', details: { playerCards: [{ rank: 'A', suit: 'H' }, { rank: 'Q', suit: 'D' }],
                dealerPublicCards: [{ rank: '9', suit: 'C' }, { rank: '7', suit: 'S' }], rules: { decks: 2, dealerHitsSoft17: false } } },
            { eventId: 'return', phase: 'committed-terminal', creditRecordId: 'receipt-1',
                details: { handResult: 'natural', handGrossCents: 2500 } },
        ] })
        expect(on.incidents).toEqual([])
        fixture.annotations[0].details.playerCards[0].rank = '2'
        expect(round.timeline[1].details.playerCards[0].rank).toBe('A')
        expect(Object.isFrozen(round.timeline[1].details.playerCards[0])).toBe(true)
        expect(Object.isFrozen(round.timeline)).toBe(true)
        expect(Object.isFrozen(on.explorer.rounds)).toBe(true)
    })
})

describe('Read-only integrity incidents over the same Blackjack cut', () => {
    it('separates a never-accepted quota refusal from known blocked liability after quota failure', () => {
        const explorer = project([
            authority('quota-refused', { kind: 'not-admitted' }), accept('debit', 'blocked-round', 700, 2),
            stage('blocked', 3), diagnostic('renderer-due', 25),
        ], [
            link('quota-refused', 'refused-round', { operationId: 'open-op' }),
            link('blocked', 'blocked-round', { phase: 'blocked', operationId: 'finish-op' }),
            link('renderer-due', 'blocked-round', { source: 'diagnostic', phase: 'settlement-due' }),
        ], balances(10000, 9300))
        expect(explorer.rounds).toMatchObject([
            { roundId: 'blocked-round', disposition: 'blocked', acceptedStakeCents: 700, committedGrossCents: null,
                determinedDueCents: null, timeline: [{ phase: 'accepted-start' }, { phase: 'blocked' }] },
            { roundId: 'refused-round', disposition: 'unknown', acceptedStakeCents: null, committedGrossCents: null,
                determinedDueCents: null, timeline: [{ phase: 'not-admitted' }] },
        ])
        expect(explorer.reconciliation).toMatchObject({ status: 'balanced', residualCents: 0, expectedClosingCents: 9300,
            totals: { acceptedDebitCents: 700, committedGrossCents: 0, authorizedReversalCents: 0 } })
        const incidents = classifyIntegrityIncidents({ explorer, signals: [
            fault('storage-failure', 'quota-before', { roundId: 'refused-round', operationId: 'open-op', certainty: 'attempt' }),
            fault('storage-failure', 'quota-after', { roundId: 'blocked-round', operationId: 'finish-op' }),
            fault('mandatory-draw-missing', 'short-dealer-draw', { roundId: 'blocked-round', operationId: 'finish-op' }),
        ] })
        expect(incidents).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'STORAGE_FAILURE', certainty: 'confirmed', roundId: 'blocked-round',
                obligation: { disposition: 'blocked', acceptedStakeCents: 700, committedGrossCents: null, determinedDueCents: null } }),
            expect.objectContaining({ code: 'STORAGE_FAILURE', certainty: 'attempt', roundId: 'refused-round' }),
            expect.objectContaining({ code: 'MANDATORY_DRAW_EXHAUSTED', certainty: 'confirmed', roundId: 'blocked-round',
                obligation: expect.objectContaining({ acceptedStakeCents: 700, committedGrossCents: null }) }),
        ]))
    })

    it('reports missing completion with known open liability, without borrowing scope for an unlinked callback', () => {
        const explorer = project([
            accept('debit', 'interrupted-round', 501), authority('missing-callback', { kind: 'unknown' }),
            authority('unlinked-callback', { kind: 'unknown' }, null, { epoch: null }),
        ], [link('missing-callback', 'interrupted-round', { operationId: 'finish-op' })], balances(10000, 9499))
        expect(explorer.rounds[0]).toMatchObject({ disposition: 'unknown', acceptedStakeCents: 501, committedGrossCents: null,
            determinedDueCents: null, timeline: [{ phase: 'accepted-start' }, { phase: 'unknown', sequence: null, revision: null }] })
        const incidents = classifyIntegrityIncidents({ explorer, nowMs: 1000, naturalFinishThresholdMs: 0 })
        expect(incidents.filter(incident => incident.code === 'UNKNOWN_COMPLETION')).toEqual(expect.arrayContaining([
            expect.objectContaining({ roundId: 'interrupted-round', operationId: 'finish-op', firstSeenMs: null, ageMs: null,
                obligation: { disposition: 'unknown', acceptedStakeCents: 501, committedGrossCents: null, determinedDueCents: null } }),
            expect.objectContaining({ roundId: null, operationId: null, obligation: null }),
        ]))
        expect(codes(incidents)).toContain('COVERAGE_GAP')
        expect(codes(incidents)).not.toContain('RECONCILIATION_DIFF')
        expect(codes(incidents)).not.toContain('NATURAL_FINISH_OVERDUE')
    })

    it('does not report routine rejection, abort, or stale/superseded delivery as an integrity violation', () => {
        const explorer = project([
            accept('taken', 'settled-round', 1000), settle('finished', 'settled-round', 1000, 2500, 3),
            authority('rejected', { kind: 'rejected' }, 2), authority('aborted', { kind: 'aborted' }),
            authority('not-admitted', { kind: 'not-admitted' }), authority('superseded', { kind: 'superseded' }),
        ], [link('finished', 'settled-round'), link('superseded', 'settled-round', { operationId: 'old-callback' }),
            link('rejected', 'settled-round'), link('aborted', 'settled-round'), link('not-admitted', 'settled-round')], balances(10000, 11500))
        const [round] = explorer.rounds
        expect(round.timeline.map(entry => entry.phase)).toEqual([
            'accepted-start', 'rejected', 'committed-terminal', 'aborted', 'not-admitted', 'superseded',
        ])
        expect(round).toMatchObject({ disposition: 'settled', acceptedStakeCents: 1000, committedGrossCents: 2500 })
        expect(classifyIntegrityIncidents({ explorer })).toEqual([])
        expect(classifyIntegrityIncidents({ explorer, signals: [fault('illegal-transition', 'stale-advance-attempt', {
            roundId: 'settled-round', operationId: 'old-callback', certainty: 'attempt',
        })] })).toMatchObject([{ code: 'ILLEGAL_TRANSITION', certainty: 'attempt', operationId: 'old-callback',
            obligation: { disposition: 'settled', acceptedStakeCents: 1000, committedGrossCents: 2500, determinedDueCents: null } }])
    })

    it('distinguishes an exact terminal delivery and a rejected retrigger from a separately witnessed settlement conflict', () => {
        const terminal = settle('finished', 'settled-round', 1000, 2500)
        const explorer = project([terminal, accept('taken', 'settled-round', 1000), structuredClone(terminal)],
            [link('finished', 'settled-round', { operationId: 'settle-op' })], balances(10000, 11500))
        expect(explorer.rounds[0].timeline.filter(entry => entry.phase === 'committed-terminal').map(entry => entry.eventId)).toEqual(['finished'])
        expect(classifyIntegrityIncidents({ explorer })).toEqual([])
        const context = { roundId: 'settled-round', operationId: 'settle-op' }
        const attempt = fault('settlement-conflict', 'refused-retrigger', { ...context, certainty: 'attempt', observedAtMs: 100 })
        const distinctTerminalWitness = fault('settlement-conflict', 'second-finish-witness', { ...context, observedAtMs: 150 })
        const classify = signals => classifyIntegrityIncidents({ explorer, signals, nowMs: 200 })
        const [initial] = classify([attempt])
        expect(initial).toMatchObject({ code: 'DUPLICATE_SETTLEMENT', certainty: 'attempt', firstSeenMs: 100, lastSeenMs: 100 })
        const [confirmed] = classify([distinctTerminalWitness, attempt])
        expect(confirmed).toMatchObject({ incidentId: initial.incidentId, code: 'DUPLICATE_SETTLEMENT', certainty: 'confirmed',
            firstSeenMs: 100, lastSeenMs: 150, ageMs: 100, obligation: {
                disposition: 'settled', acceptedStakeCents: 1000, committedGrossCents: 2500, determinedDueCents: null,
            } })
        expect(confirmed.evidence.filter(row => row.source === 'signal')).toEqual(expect.arrayContaining([
            expect.objectContaining({ factId: 'refused-retrigger', certainty: 'attempt', observedAtMs: 100 }),
            expect.objectContaining({ factId: 'second-finish-witness', certainty: 'confirmed', observedAtMs: 150 }),
        ]))
        expect(classify([attempt, structuredClone(distinctTerminalWitness), distinctTerminalWitness])).toEqual([confirmed])
        expect(explorer.reconciliation).toMatchObject({ residualCents: 0, totals: { acceptedDebitCents: 1000, committedGrossCents: 2500 } })
    })

    it('reports only a proven nonzero residual as a confirmed reconciliation difference', () => {
        const events = [accept('debit', 'loss', 1000), settle('zero-return', 'loss', 1000, 0)]
        const annotations = [link('zero-return', 'loss')]
        const completeCut = project(events, annotations, balances(10000, 9023))
        expect(completeCut.reconciliation).toMatchObject({ status: 'unexplained', expectedClosingCents: 9000, residualCents: 23 })
        expect(classifyIntegrityIncidents({ explorer: completeCut })).toMatchObject([
            { code: 'RECONCILIATION_DIFF', certainty: 'confirmed', roundId: null, operationId: null, obligation: null },
        ])
        for (const reconciliation of [balances(10000, null), { ...balances(10000, 9023), coverage: 'stale' }]) {
            const explorer = project(events, annotations, reconciliation)
            expect(explorer.reconciliation.residualCents).toBeNull()
            const incidents = classifyIntegrityIncidents({ explorer })
            expect(codes(incidents)).toContain('COVERAGE_GAP')
            expect(codes(incidents)).not.toContain('RECONCILIATION_DIFF')
        }
    })

    it('retains trace and blocked liability for arithmetic failure without inventing a balance or residual', () => {
        const explorer = project([
            accept('debit', 'range-round', 100, 1), stage('blocked', 2),
            accept('other-debit', 'other-round', Number.MAX_SAFE_INTEGER, 3),
        ], [link('blocked', 'range-round', { phase: 'blocked', operationId: 'unsafe-op' })], balances(10000, 9900))
        expect(explorer.reconciliation).toBeNull()
        expect(explorer.reconciliationArithmeticRange).toBe(true)
        expect(explorer.rounds[0]).toMatchObject({ disposition: 'blocked', acceptedStakeCents: 100,
            committedGrossCents: null, determinedDueCents: null })
        const incidents = classifyIntegrityIncidents({ explorer, signals: [fault('unsafe-arithmetic', 'range-refusal', {
            roundId: 'range-round', operationId: 'unsafe-op', certainty: 'attempt',
        })] })
        expect(incidents).toContainEqual(expect.objectContaining({ code: 'ARITHMETIC_RANGE', certainty: 'attempt',
            roundId: 'range-round', operationId: 'unsafe-op', obligation: expect.objectContaining({
                disposition: 'blocked', acceptedStakeCents: 100, committedGrossCents: null,
            }) }))
        expect(codes(incidents)).toContain('COVERAGE_GAP')
        expect(codes(incidents)).not.toContain('RECONCILIATION_DIFF')
    })

    it('requires explicit coverage and replay fault witnesses rather than interpreting global sequence holes or unavailable replay', () => {
        const explorer = project([accept('debit', 'sparse-round', 225, 1), settle('final', 'sparse-round', 225, 450, 15)],
            [link('final', 'sparse-round')], balances(10000, 10225))
        expect(classifyIntegrityIncidents({ explorer })).toEqual([])
        const incidents = classifyIntegrityIncidents({ explorer, signals: [fault('sequence-gap', 'gap-witness'),
            fault('replay-conflict', 'replay-witness', { roundId: 'sparse-round', operationId: 'settle-op' })] })
        expect(incidents).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'COVERAGE_GAP', certainty: 'confirmed', roundId: null }),
            expect.objectContaining({ code: 'REPLAY_MISMATCH', certainty: 'confirmed', roundId: 'sparse-round', operationId: 'settle-op' }),
        ]))
    })

    it('alerts at the opt-in natural deadline, never treating due cents as a committed gross', () => {
        const explorer = naturalDue({}, { clockProvenance: clock(1000) })
        expect(explorer.rounds[0]).toMatchObject({ disposition: 'pending', acceptedStakeCents: 1000,
            committedGrossCents: null, determinedDueCents: 2500 })
        expect(explorer.reconciliation).toMatchObject({ status: 'balanced', expectedClosingCents: 9000,
            totals: { acceptedDebitCents: 1000, committedGrossCents: 0 } })
        expect(classifyIntegrityIncidents({ explorer, nowMs: 1319, naturalFinishThresholdMs: 320 })).toEqual([])
        expect(classifyIntegrityIncidents({ explorer, naturalFinishThresholdMs: 320 })).toEqual([])
        expect(classifyIntegrityIncidents({ explorer, nowMs: 5000 })).toEqual([])
        expect(classifyIntegrityIncidents({ explorer, nowMs: 1320, naturalFinishThresholdMs: 320 })).toMatchObject([
            { code: 'NATURAL_FINISH_OVERDUE', roundId: 'natural-round', operationId: 'finish-natural', obligation: {
                disposition: 'pending', acceptedStakeCents: 1000, committedGrossCents: null, determinedDueCents: 2500,
            } },
        ])
    })

    it('does not infer natural latency from missing clocks, legacy wall time, diagnostic phases or an already committed final', () => {
        const options = { nowMs: 2000, naturalFinishThresholdMs: 320 }
        expect(classifyIntegrityIncidents({ explorer: naturalDue(), ...options })).toEqual([])
        expect(classifyIntegrityIncidents({ explorer: naturalDue({}, {
            clockProvenance: { kind: 'legacy-wall', timestampMs: 1000 },
        }), ...options })).toEqual([])
        const annotation = link('due', 'round-1', { phase: 'settlement-due', details: { natural: true, dueCents: 2500 } })
        const paid = project([accept('debit', 'round-1', 1000), stage('due', 2, { clockProvenance: clock(1000) }),
            settle('paid', 'round-1', 1000, 2500, 3)], [annotation], balances(10000, 11500))
        expect(classifyIntegrityIncidents({ explorer: paid, ...options })).toEqual([])
        const diagnosticOnly = project([accept('debit', 'round-1', 1000), diagnostic('due', 1000)], [
            link('debit', 'round-1'), link('due', 'round-1', { source: 'diagnostic', phase: 'settlement-due',
                details: { natural: true, dueCents: 2500 } }),
        ], balances(10000, 9000))
        expect(diagnosticOnly.rounds[0]).toMatchObject({ disposition: 'unknown', determinedDueCents: null })
        expect(classifyIntegrityIncidents({ explorer: diagnosticOnly, ...options })).toEqual([])
    })

    it('does not start a natural deadline before durable acceptance', () => {
        const explorer = project([
            stage('early', 1, { clockProvenance: clock(1000) }), accept('debit', 'round-1', 1000, 2),
            stage('later', 3, { clockProvenance: clock(1100) }), stage('blocked', 4),
        ], [
            link('early', 'round-1', { phase: 'settlement-due', operationId: 'early-op', details: { natural: true, dueCents: 2500 } }),
            link('later', 'round-1', { phase: 'settlement-due', operationId: 'later-op', details: { natural: false, dueCents: 2000 } }),
            link('blocked', 'round-1', { phase: 'blocked', operationId: 'later-op' }),
        ], balances(10000, 9000))
        expect(explorer.rounds[0]).toMatchObject({ disposition: 'blocked', acceptedStakeCents: 1000, committedGrossCents: null })
        expect(classifyIntegrityIncidents({ explorer, nowMs: 2000, naturalFinishThresholdMs: 320 })).toEqual([])
    })

    it('does not attribute accepted liability to contradictory or multi-round operation references', () => {
        const explorer = project([
            accept('debit-a', 'round-a', 300, 1), stage('a-shared', 2), stage('a-specific', 3),
            accept('debit-b', 'round-b', 700, 4), stage('b-shared', 5),
        ], [
            link('a-shared', 'round-a', { phase: 'blocked', operationId: 'shared-op' }),
            link('b-shared', 'round-b', { phase: 'blocked', operationId: 'shared-op' }),
            link('a-specific', 'round-a', { phase: 'blocked', operationId: 'exclusive-a-op' }),
        ], balances(10000, 9000))
        const incidents = classifyIntegrityIncidents({ explorer, signals: [
            fault('storage-failure', 'ambiguous-op', { operationId: 'shared-op' }),
            fault('storage-failure', 'contradictory-op', { roundId: 'round-b', operationId: 'exclusive-a-op' }),
        ] })
        expect(incidents).toEqual(expect.arrayContaining([
            expect.objectContaining({ operationId: 'shared-op', obligation: null }),
            expect.objectContaining({ operationId: 'exclusive-a-op', obligation: null }),
        ]))
    })

    it('keeps incident identity, observed times, triage and evidence without changing the obligation', () => {
        const explorer = settledRound()
        const witness = fault('storage-failure', 'early-fault', { roundId: 'settled-round', operationId: 'settle-op', observedAtMs: 100 })
        const original = classifyIntegrityIncidents({ explorer, signals: [witness, structuredClone(witness)], nowMs: 120 })
        expect(original).toMatchObject([{ code: 'STORAGE_FAILURE', epoch, roundId: 'settled-round', operationId: 'settle-op',
            state: 'active', firstSeenMs: 100, lastSeenMs: 100, ageMs: 20,
            incidentId: expect.any(String), severity: expect.any(String), owner: expect.any(String), resolutionCondition: expect.any(String),
        }])
        const [incident] = original
        const next = project([accept('taken', 'settled-round', 1000), settle('finished', 'settled-round', 1000, 2500)],
            [link('finished', 'settled-round', { operationId: 'settle-op', cutRevision: 21 })], balances(10000, 11500), { cutRevision: 21 })
        const later = { ...witness, factId: 'later-fault', observedAtMs: 310, cutRevision: 21 }
        const triage = [{ incidentId: incident.incidentId, state: 'acknowledged' }]
        const acknowledged = classifyIntegrityIncidents({ explorer: next, prior: original, signals: [later], triage, nowMs: 500 })
        expect(acknowledged).toMatchObject([{ incidentId: incident.incidentId, state: 'acknowledged', firstSeenMs: 100,
            lastSeenMs: 310, ageMs: 400, obligation: { disposition: 'settled', acceptedStakeCents: 1000, committedGrossCents: 2500 } }])
        expect(acknowledged[0].evidence).toEqual(expect.arrayContaining([
            expect.objectContaining({ source: 'signal', cutRevision: 20, factId: 'early-fault' }),
            expect.objectContaining({ source: 'signal', cutRevision: 21, factId: 'later-fault' }),
        ]))
        const resolved = classifyIntegrityIncidents({ explorer: next, prior: acknowledged,
            triage: [{ incidentId: incident.incidentId, state: 'resolved' }] })
        expect(resolved).toMatchObject([{ incidentId: incident.incidentId, state: 'resolved', ageMs: null,
            firstSeenMs: 100, lastSeenMs: 310, obligation: acknowledged[0].obligation }])
        expect(original[0].state).toBe('active')
        expect(triage).toEqual([{ incidentId: incident.incidentId, state: 'acknowledged' }])
        expect(next.rounds[0]).toMatchObject({ disposition: 'settled', acceptedStakeCents: 1000, committedGrossCents: 2500 })
        expect(Object.isFrozen(acknowledged)).toBe(true)
        expect(Object.isFrozen(acknowledged[0])).toBe(true)
        expect(Object.isFrozen(acknowledged[0].evidence)).toBe(true)
        expect(Object.isFrozen(acknowledged[0].obligation)).toBe(true)
    })

    it('does not carry fault observations across cut revisions or reuse prior incidents in a replacement epoch', () => {
        const explorer = settledRound()
        const witness = fault('storage-failure', 'quota-fault', { roundId: 'settled-round', operationId: 'settle-op' })
        const prior = classifyIntegrityIncidents({ explorer, signals: [witness] })
        expect(prior).toMatchObject([{ code: 'STORAGE_FAILURE' }])
        const replacement = 'replacement'
        const newCut = project([
            { ...accept('taken', 'settled-round', 500), epoch: replacement },
            { ...settle('finished', 'settled-round', 500, 0), epoch: replacement },
        ], [link('finished', 'settled-round', { epoch: replacement, operationId: 'settle-op' })], balances(10000, 9500), { epoch: replacement })
        expect(classifyIntegrityIncidents({ explorer: newCut, prior, signals: [witness] })).toEqual([])
        expect(classifyIntegrityIncidents({ explorer, signals: [{ ...witness, cutRevision: 19 }] })).toEqual([])
    })

    it('keeps unscoped completion and triage separate from same-epoch completion', () => {
        const explorer = project([
            authority('current', { kind: 'unknown' }, null, { clockProvenance: clock(150) }),
            authority('unscoped', { kind: 'unknown' }, null, { epoch: null, clockProvenance: clock(100) }),
        ])
        const read = options => classifyIntegrityIncidents({ explorer, nowMs: 200, ...options })
        const unknown = read().filter(incident => incident.code === 'UNKNOWN_COMPLETION')
        expect(unknown).toHaveLength(2)
        const scoped = unknown.find(incident => incident.epoch === epoch)
        const unscoped = unknown.find(incident => incident.epoch === null)
        expect(scoped).toMatchObject({ firstSeenMs: 150, ageMs: 50, evidence: [{ eventId: 'current', epoch }] })
        expect(unscoped).toMatchObject({ firstSeenMs: null, ageMs: null, evidence: [{ eventId: 'unscoped', epoch: null }] })
        expect(read({ triage: [{ incidentId: scoped.incidentId, state: 'acknowledged' }] })).toEqual(expect.arrayContaining([
            expect.objectContaining({ incidentId: scoped.incidentId, state: 'acknowledged' }),
            expect.objectContaining({ incidentId: unscoped.incidentId, state: 'active' }),
        ]))
    })

    it('reattributes a previously unlinked same-epoch completion once a retained link is supplied', () => {
        const events = [accept('debit', 'round-1', 500), authority('unknown', { kind: 'unknown' })]
        const scope = balances(10000, 9500)
        const prior = classifyIntegrityIncidents({ explorer: project(events, [], scope) })
        const explorer = project(events, [link('unknown', 'round-1', { operationId: 'finish' })], scope)
        expect(classifyIntegrityIncidents({ explorer, prior }).filter(({ code }) => code === 'UNKNOWN_COMPLETION')).toMatchObject([
            { epoch, roundId: 'round-1', operationId: 'finish', evidence: [{ eventId: 'unknown' }],
                obligation: { acceptedStakeCents: 500, committedGrossCents: null } },
        ])
    })

    it('does not reuse unscoped triage in a replacement epoch even when an event ID repeats', () => {
        const events = [authority('unknown', { kind: 'unknown' }, null, { epoch: null })]
        const old = findCode(classifyIntegrityIncidents({ explorer: project(events) }), 'UNKNOWN_COMPLETION')
        const explorer = project(events, [], {}, { epoch: 'replacement' })
        const current = findCode(classifyIntegrityIncidents({ explorer,
            triage: [{ incidentId: old.incidentId, state: 'resolved' }], prior: [old] }), 'UNKNOWN_COMPLETION')
        expect(current).toMatchObject({ epoch: null, state: 'active', evidence: [{ eventId: 'unknown' }] })
        expect(current.incidentId).not.toBe(old.incidentId)
    })

    it('rejects conflicting history on the same cut regardless of delivery order', () => {
        const explorer = settledRound()
        const [seed] = classifyIntegrityIncidents({ explorer, signals: [fault('storage-failure', 'quota', { observedAtMs: 100 })] })
        const redate = (revision, time) => ({ ...seed, evidence: [{ ...seed.evidence[0], cutRevision: revision, observedAtMs: time }] })
        const older = redate(19, 100)
        const a = redate(20, 110)
        const b = redate(20, 120)
        for (const prior of [[older, a, b], [a, b, older]]) {
            expect(() => classifyIntegrityIncidents({ explorer, prior })).toThrow(/conflicting.*source reference/i)
        }
    })

    it('does not promote an incomplete historical residual to a confirmed difference', () => {
        const events = [accept('debit', 'loss', 1000), settle('zero-return', 'loss', 1000, 0)]
        const annotations = [link('zero-return', 'loss')]
        const [diff] = classifyIntegrityIncidents({ explorer: project(events, annotations, balances(10000, 9023)) })
        const partial = { ...diff, evidence: [{ ...diff.evidence[0], coverage: 'partial' }] }
        const attempt = { ...diff, certainty: 'attempt', evidence: [{ ...diff.evidence[0], certainty: 'attempt' }] }
        const explorer = project(events, annotations, { ...balances(10000, 9023), coverage: 'partial' })
        expect(codes(classifyIntegrityIncidents({ explorer, prior: [partial, attempt] }))).toEqual(['COVERAGE_GAP'])
    })

    it('fails closed without echoing unsanitized fault data', () => {
        const explorer = settledRound()
        const read = () => classifyIntegrityIncidents({ explorer, signals: [{
            ...fault('storage-failure', 'quota-fault'), rawError: 'fixture-private-marker',
        }] })
        expect(read).toThrow(TypeError)
        expect(read).not.toThrow(/fixture-private-marker|rawError/)
    })
})
